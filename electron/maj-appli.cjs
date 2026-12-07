// Mise à jour automatique de l'appli PC Jacquard depuis le NAS (03/12, point 11).
//  - Vérifie au démarrage (après une minute) puis toutes les 6 h : GET <Jacquard>/api/appli/maj/latest.yml (Windows) ou
//    latest-linux.yml (Linux), avec la session de l'appli (route réservée aux clients connectés, server/appli-maj.mjs).
//  - Version plus récente : le latest*.yml doit être SIGNÉ (Ed25519, <latest*.yml>.sig) par la clé privée de l’utilisateur,
//    vérifiée avec la clé publique embarquée (electron/maj-cle-publique.cjs). Sans clé publique configurée, la mise à
//    jour automatique est désactivée ; signature absente ou invalide : rien n'est téléchargé (journal + état « erreur »).
//    Puis téléchargement EN SILENCE dans <userData>/maj-appli/ (délai maximum), taille + sha512 vérifiés ; un fichier
//    qui ne correspond pas (ou un téléchargement interrompu) est effacé, jamais lancé.
//  - Avant d'installer, latest*.yml et sa signature sont RELUS sur le NAS : la version prête (pret.json) doit toujours
//    être celle du latest signé du moment, sinon elle est effacée (une version retirée du NAS n'est jamais installée).
//  - Windows : installe à la FERMETURE de l'appli (Quitter), ou au démarrage suivant si l'appli a été coupée avant
//    (installeur NSIS silencieux /S lancé après la fin du processus de l'appli, code de sortie noté au journal, puis
//    l'appli relancée comme elle l'était : cachée si elle était cachée). Linux
//    (AppImage) : le fichier de l'AppImage est remplacé d'un bloc (l'ancienne gardée en .precedente), la nouvelle
//    version sert à la prochaine ouverture ; la version appliquée est notée (applique.json) : pas de re-téléchargement.
//  - Amélioration future : vérifier aussi la signature Authenticode de l'installeur Windows (certificat de code).
//  - Mode jeu (electron/mode-jeu.cjs) : rien ne se télécharge ni ne s'installe tant qu'il joue (nouvel essai 30 min
//    plus tard). Jamais de fenêtre, jamais de redémarrage forcé. Arrêt de Windows : rien n'est lancé.
//  - Coupable par réglage (case du menu de l'icône, gardée dans <userData>/maj-appli.json, ou JACQUARD_MAJ_APPLI=0).
//  - Toute erreur est notée dans le journal (<logs>/maj-appli.log) et l'appli continue normalement.
// Aucune dépendance à Electron : testé par scripts/test-maj-appli.mjs.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { comparerVersions, lireLatest, sha512Fichier, nomSur, FICHIERS_LATEST, SUFFIXE_SIGNATURE, lireClePublique, verifierSignature } = require('./maj-format.cjs');

const SIX_HEURES = 6 * 3600e3;
const MAX_TENTATIVES = 2; // une version qui ne s'installe pas après 2 essais n'est plus relancée (journal + état « erreur »)
const DELAI_LATEST_MS = 30e3; // lecture de latest*.yml + signature
const DELAI_TELECHARGEMENT_MS = 30 * 60e3; // téléchargement complet de l'installeur
const CLE_ABSENTE = 'clé publique de signature non configurée dans l’appli (electron/maj-cle-publique.cjs) : mise à jour automatique désactivée';

function cleEmbarquee() { try { return require('./maj-cle-publique.cjs').CLE_PUBLIQUE || null; } catch { return null; } }

/**
 * o = { version, plateforme, origin, recuperer(url, { signal }) → Promise<Response>, dossier, reglageFichier, journalFichier,
 *       jeuEnCours() → bool, notifier(etat), appimage (chemin, Linux), lancer (spawn), executable, pid (processus à
 *       attendre avant l'installeur), maintenant, intervalle_ms, delai_ms, report_jeu_ms, delai_latest_ms,
 *       delai_telechargement_ms, clePublique (PEM ; défaut : electron/maj-cle-publique.cjs), ouvrirEcriture (tests),
 *       desactive (bool) }
 */
function creerMajAppli(o = {}) {
  const maintenant = o.maintenant || Date.now;
  const lancer = o.lancer || spawn;
  const plateforme = o.plateforme || process.platform;
  const nomLatest = FICHIERS_LATEST[plateforme];
  const dossier = o.dossier;
  const clePublique = o.clePublique !== undefined ? o.clePublique : cleEmbarquee();
  const cleOk = !!lireClePublique(clePublique);
  const ouvrirEcriture = o.ouvrirEcriture || (f => fs.createWriteStream(f));
  const fPret = () => path.join(dossier, 'pret.json');
  const fApplique = () => path.join(dossier, 'applique.json');
  let etat = { statut: 'inactif', version: o.version, version_dispo: null, erreur: null, verifie_le: null };
  let minuteur = null, enCours = null, cleSignalee = false;

  const journal = (texte, extra = {}) => {
    try { if (o.journalFichier) { fs.mkdirSync(path.dirname(o.journalFichier), { recursive: true }); fs.appendFileSync(o.journalFichier, JSON.stringify({ at: new Date(maintenant()).toISOString(), texte, ...extra }) + '\n'); } } catch {}
  };
  const changer = e => { const avant = etat.statut; etat = { ...etat, ...e }; if (etat.statut !== avant) { try { o.notifier?.({ ...etat }); } catch {} } };
  const jeu = () => { try { return !!o.jeuEnCours?.(); } catch { return false; } };
  const effacer = f => { try { fs.rmSync(f, { force: true }); } catch {} };

  // Réglage « mises à jour automatiques » (actif par défaut).
  const actif = () => {
    if (o.desactive || process.env.JACQUARD_MAJ_APPLI === '0') return false;
    try { return JSON.parse(fs.readFileSync(o.reglageFichier, 'utf8')).actif !== false; } catch { return true; }
  };
  function regler(a) {
    try { fs.writeFileSync(o.reglageFichier, JSON.stringify({ actif: !!a, le: new Date(maintenant()).toISOString() })); } catch {}
    journal(a ? 'mises à jour automatiques activées' : 'mises à jour automatiques coupées');
    if (!a) changer({ statut: 'coupe' }); else if (etat.statut === 'coupe') changer({ statut: cleOk ? 'inactif' : 'non_configure' });
    return actif();
  }

  const lirePret = () => { try { const p = JSON.parse(fs.readFileSync(fPret(), 'utf8')); return p && p.version && p.fichier ? p : null; } catch { return null; } };
  const ecrirePret = p => fs.writeFileSync(fPret(), JSON.stringify(p));
  function oublierPret(raison) {
    const p = lirePret();
    if (p) { try { if (path.resolve(p.fichier).startsWith(path.resolve(dossier) + path.sep)) effacer(p.fichier); } catch {} }
    effacer(fPret());
    if (raison) journal(raison, { version: p?.version });
  }
  // Linux : version déjà appliquée (AppImage remplacée), en attente de la prochaine ouverture.
  const lireApplique = () => { try { const a = JSON.parse(fs.readFileSync(fApplique(), 'utf8')); return a && a.version ? a : null; } catch { return null; } };
  function applique() {
    const a = lireApplique(); if (!a) return null;
    if (comparerVersions(a.version, o.version) !== 1) { effacer(fApplique()); return null; }
    return a;
  }

  /** Une mise à jour téléchargée, vérifiée et plus récente que la version actuelle : { version, fichier, sha512 } ou null. */
  function pret() {
    const p = lirePret(); if (!p) return null;
    if (comparerVersions(p.version, o.version) !== 1) { oublierPret(`version ${p.version} installée (appli en ${o.version}) : fichier retiré`); return null; }
    if (!fs.existsSync(p.fichier)) { oublierPret('fichier de mise à jour disparu'); return null; }
    return p;
  }

  /** Promesse bornée dans le temps : au-delà, l'AbortController est coupé et la promesse rejetée. */
  function avecDelai(travail, ms, ctrl, quoi) {
    let t;
    const delai = new Promise((_, ko) => { t = setTimeout(() => { try { ctrl?.abort(); } catch {} ko(new Error(`${quoi} : délai dépassé (${Math.round(ms / 1000)} s)`)); }, ms); });
    travail.catch(() => {});
    return Promise.race([travail, delai]).finally(() => clearTimeout(t));
  }
  const base = () => `${String(o.origin).replace(/\/$/, '')}/api/appli/maj/`;

  /** Lit latest*.yml sur le NAS ; avec signe=true, exige aussi sa signature valide. Rend { info, texte }. Lève une erreur lisible. */
  async function lireNas({ signe, delai = o.delai_latest_ms || DELAI_LATEST_MS } = {}) {
    const ctrl = new AbortController();
    return avecDelai((async () => {
      const r = await o.recuperer(base() + nomLatest, { signal: ctrl.signal });
      if (!r || !r.ok) throw new Error(`${nomLatest} : HTTP ${r?.status}${r?.status === 401 ? ' (appli pas connectée à Jacquard)' : ''}`);
      const texte = await r.text();
      const info = lireLatest(texte);
      if (!info) throw new Error(`${nomLatest} illisible`);
      if (signe) await controlerSignature(texte, ctrl);
      return { info, texte };
    })(), delai, ctrl, nomLatest);
  }
  /** Vérifie la signature Ed25519 du texte exact de latest*.yml (fichier <latest>.sig du NAS). Lève si absente ou invalide. */
  async function controlerSignature(texte, ctrl) {
    const r = await o.recuperer(base() + nomLatest + SUFFIXE_SIGNATURE, { signal: ctrl?.signal });
    const sig = r && r.ok ? await r.text() : '';
    if (r && !r.ok && r.status !== 404) throw new Error(`${nomLatest}${SUFFIXE_SIGNATURE} : HTTP ${r.status}`);
    const v = verifierSignature(nomLatest, texte, sig, clePublique);
    if (!v.ok) throw new Error(`${nomLatest} : ${v.raison} — mise à jour refusée (rien n'est téléchargé ni installé)`);
  }

  async function telecharger(info, url) {
    fs.mkdirSync(dossier, { recursive: true });
    const final = path.join(dossier, info.path), part = final + '.part';
    const ctrl = new AbortController();
    let sortie = null, corps = null;
    const travail = (async () => {
      const r = await o.recuperer(url, { signal: ctrl.signal });
      if (!r || !r.ok) throw new Error(`téléchargement : HTTP ${r?.status}`);
      corps = r.body; if (!corps) throw new Error('téléchargement : réponse vide');
      const h = crypto.createHash('sha512'); let taille = 0;
      sortie = ouvrirEcriture(part);
      let erreurEcriture = null;
      sortie.on('error', e => { erreurEcriture = erreurEcriture || e; }); // disque plein, droits… : jamais d'exception non gérée
      const ecrire = b => new Promise((ok, ko) => { if (erreurEcriture) return ko(erreurEcriture); sortie.write(b, e => (e || erreurEcriture) ? ko(e || erreurEcriture) : ok()); });
      for await (const morceau of corps) {
        if (ctrl.signal.aborted) throw new Error('téléchargement interrompu');
        const b = Buffer.from(morceau); h.update(b); taille += b.length;
        if (taille > info.size) throw new Error(`taille dépassée (${taille} > ${info.size} octets)`);
        await ecrire(b);
      }
      await new Promise((ok, ko) => { if (erreurEcriture) return ko(erreurEcriture); sortie.end(e => (e || erreurEcriture) ? ko(e || erreurEcriture) : ok()); });
      return { sha: h.digest('base64'), taille };
    })();
    let res;
    try { res = await avecDelai(travail, o.delai_telechargement_ms || DELAI_TELECHARGEMENT_MS, ctrl, 'téléchargement'); }
    catch (e) {
      // Échec, délai ou erreur d'écriture : flux fermé (attente de sa fermeture réelle), fichier partiel effacé.
      try { ctrl.abort(); } catch {}
      try { corps?.cancel?.().catch?.(() => {}); } catch {}
      if (sortie) { try { sortie.destroy(); } catch {} await new Promise(ok => { if (sortie.closed) return ok(); sortie.once('close', ok); setTimeout(ok, 2000); }); }
      effacer(part);
      throw e;
    }
    if (res.sha !== info.sha512 || res.taille !== info.size) {
      effacer(part);
      throw new Error(`fichier refusé : empreinte sha512 ${res.sha === info.sha512 ? 'conforme' : 'différente'}, taille ${res.taille}/${info.size} — rien n'est installé`);
    }
    fs.renameSync(part, final);
    return { fichier: final, sha512: res.sha, taille: res.taille };
  }

  /** Une vérification. Rend l'état. Ne lève jamais d'erreur (l'appli continue normalement). */
  async function verifier({ origine = 'minuteur' } = {}) {
    if (enCours) return enCours;
    enCours = (async () => {
      if (!actif()) { changer({ statut: 'coupe' }); return etat; }
      if (!cleOk) { if (!cleSignalee) { cleSignalee = true; journal(CLE_ABSENTE, { origine }); } changer({ statut: 'non_configure', erreur: CLE_ABSENTE }); return etat; }
      if (!nomLatest || !o.origin || !o.recuperer) { changer({ statut: 'inactif', erreur: 'plateforme ou serveur non pris en charge' }); return etat; }
      if (jeu()) { changer({ statut: 'reporte_jeu' }); journal('vérification reportée : mode jeu', { origine }); return etat; }
      try {
        // latest*.yml est TOUJOURS relu (une version prête ne court-circuite jamais le NAS).
        const { info, texte } = await lireNas({ signe: false });
        etat.verifie_le = new Date(maintenant()).toISOString();
        if (comparerVersions(info.version, o.version) !== 1) {
          if (lirePret()) oublierPret(`version prête retirée du NAS (publiée : ${info.version}) : effacée`);
          applique(); // note Linux d'une version déjà en service : effacée
          changer({ statut: 'a_jour', version_dispo: info.version, erreur: null }); return etat;
        }
        const ctrl = new AbortController();
        await avecDelai(controlerSignature(texte, ctrl), o.delai_latest_ms || DELAI_LATEST_MS, ctrl, `${nomLatest}${SUFFIXE_SIGNATURE}`);
        if (!info.size) throw new Error(`${nomLatest} : taille de l'installeur absente`);
        if (!nomSur(info.path)) throw new Error('nom de fichier refusé');
        const p = pret();
        if (p) {
          if (p.version === info.version && p.sha512 === info.sha512) {
            if ((p.tentatives || 0) >= MAX_TENTATIVES) { changer({ statut: 'erreur', version_dispo: info.version, erreur: `la version ${p.version} ne s'installe pas (${p.tentatives} essais) : attente d'une version suivante` }); return etat; }
            changer({ statut: 'prete', version_dispo: info.version, erreur: null }); return etat;
          }
          oublierPret(`version prête ${p.version} remplacée par la version ${info.version} signée du NAS`);
        }
        const a = applique();
        if (a && a.version === info.version && a.sha512 === info.sha512) { changer({ statut: 'prete', version_dispo: info.version, erreur: null }); return etat; }
        if (jeu()) { changer({ statut: 'reporte_jeu' }); return etat; }
        changer({ statut: 'telechargement', version_dispo: info.version, erreur: null });
        journal(`version ${info.version} disponible et signée (appli en ${o.version}) : téléchargement`, { fichier: info.path });
        const t = await telecharger(info, base() + encodeURIComponent(info.path));
        ecrirePret({ version: info.version, fichier: t.fichier, sha512: t.sha512, taille: t.taille, tentatives: 0, le: new Date(maintenant()).toISOString() });
        journal(`version ${info.version} téléchargée et vérifiée (signature + sha512) : appliquée à la prochaine ouverture`, { taille: t.taille });
        if (plateforme === 'linux') remplacerAppImage();
        changer({ statut: 'prete', version_dispo: info.version });
      } catch (e) {
        journal(`vérification impossible : ${e.message}`, { origine });
        changer({ statut: 'erreur', erreur: e.message });
      }
      return etat;
    })().finally(() => { enCours = null; });
    return enCours;
  }

  // Linux : l'AppImage en service est remplacée d'un bloc (copie à côté puis renommage ; l'ancienne gardée en
  // <AppImage>.precedente) ; l'appli ouverte continue. La version appliquée est notée : pas de re-téléchargement.
  function remplacerAppImage() {
    const p = lirePret(); if (!p) return { ok: false, raison: 'rien à appliquer' };
    if (!o.appimage || !fs.existsSync(o.appimage)) { journal('Linux : appli lancée hors AppImage, mise à jour à installer à la main', { fichier: p.fichier }); return { ok: false, raison: 'pas une AppImage' }; }
    const tmp = o.appimage + '.maj', prec = o.appimage + '.precedente';
    try {
      fs.copyFileSync(p.fichier, tmp); fs.chmodSync(tmp, 0o755);
      effacer(prec); fs.renameSync(o.appimage, prec);
      try { fs.renameSync(tmp, o.appimage); } catch (e) { try { fs.renameSync(prec, o.appimage); } catch {} throw e; }
      fs.writeFileSync(fApplique(), JSON.stringify({ version: p.version, sha512: p.sha512, le: new Date(maintenant()).toISOString() }));
      journal(`AppImage remplacée par la version ${p.version} (prochaine ouverture ; ancienne gardée : ${path.basename(prec)})`);
      oublierPret(); return { ok: true, version: p.version };
    } catch (e) { effacer(tmp); journal(`remplacement de l'AppImage impossible : ${e.message}`); return { ok: false, raison: e.message }; }
  }

  /**
   * Applique la mise à jour prête. { moment: 'fermeture'|'demarrage', relancer, cachee, finSession }.
   * latest*.yml et sa signature sont relus sur le NAS juste avant : la version prête doit être celle du latest signé.
   * Rend { ok, raison } ; ok = l'installeur est lancé (Windows) ou l'AppImage remplacée (Linux). L'appelant quitte ensuite.
   */
  async function appliquer({ moment = 'fermeture', relancer = false, cachee = true, finSession = false } = {}) {
    if (!actif()) return { ok: false, raison: 'mises à jour coupées' };
    if (!cleOk) return { ok: false, raison: 'clé publique non configurée' };
    if (finSession) return { ok: false, raison: 'arrêt de Windows : rien n\'est lancé' };
    if (jeu()) { journal(`installation reportée (${moment}) : mode jeu`); return { ok: false, raison: 'mode jeu' }; }
    const p = pret(); if (!p) return { ok: false, raison: 'rien à appliquer' };
    if (plateforme !== 'win32' && plateforme !== 'linux') return { ok: false, raison: 'plateforme non prise en charge' };
    if (plateforme === 'win32' && (p.tentatives || 0) >= MAX_TENTATIVES) { changer({ statut: 'erreur', erreur: `la version ${p.version} ne s'installe pas (${p.tentatives} essais)` }); return { ok: false, raison: 'trop de tentatives' }; }
    // Revérification du latest signé : NAS injoignable, signature absente/invalide → rien n'est installé maintenant.
    let info;
    try { ({ info } = await lireNas({ signe: true, delai: o.delai_latest_ms || 15e3 })); }
    catch (e) { journal(`installation (${moment}) non lancée : ${e.message}`, { version: p.version }); return { ok: false, raison: 'verification' }; }
    if (info.version !== p.version || info.sha512 !== p.sha512) {
      oublierPret(`version prête ${p.version} différente du latest signé du NAS (${info.version}) : effacée, pas installée`);
      changer({ statut: 'inactif', version_dispo: info.version });
      return { ok: false, raison: 'ne correspond plus' };
    }
    // L'empreinte est revérifiée juste avant de lancer : un fichier modifié depuis le téléchargement n'est jamais lancé.
    let sha = null; try { sha = await sha512Fichier(p.fichier); } catch {}
    if (sha !== p.sha512) { oublierPret('fichier modifié depuis le téléchargement (sha512) : effacé, pas installé'); changer({ statut: 'erreur', erreur: 'fichier de mise à jour modifié' }); return { ok: false, raison: 'empreinte' }; }
    if (plateforme === 'linux') return remplacerAppImage();
    ecrirePret({ ...p, tentatives: (p.tentatives || 0) + 1 });
    // PowerShell caché : attend la FIN du processus de l'appli (PID), lance l'installeur NSIS silencieux (/S), attend sa
    // fin et note son code de sortie dans le journal, puis (au démarrage) relance l'appli comme elle l'était (--cache =
    // cachée). Chemins passés par l'environnement : aucune mise entre guillemets à risque.
    const script = [
      "$ErrorActionPreference='SilentlyContinue'",
      "function Noter($t, $c) { if ($env:JACQUARD_MAJ_JOURNAL) { $l = ConvertTo-Json -Compress @{ at = (Get-Date).ToUniversalTime().ToString('o'); texte = $t; code = $c; version = $env:JACQUARD_MAJ_VERSION }; [IO.File]::AppendAllText($env:JACQUARD_MAJ_JOURNAL, $l + [char]10, (New-Object System.Text.UTF8Encoding $false)) } }",
      "if ($env:JACQUARD_MAJ_PID) { Wait-Process -Id ([int]$env:JACQUARD_MAJ_PID) -Timeout 120; if (Get-Process -Id ([int]$env:JACQUARD_MAJ_PID)) { Noter 'appli toujours ouverte après 120 s : installeur non lancé' $null; exit 1 } }",
      "$p = Start-Process -FilePath $env:JACQUARD_MAJ_INSTALLEUR -ArgumentList '/S' -WindowStyle Hidden -PassThru",
      "if (-not $p) { Noter 'installeur non lancé' $null } else { $null = $p.Handle; if (-not $p.WaitForExit(900000)) { Noter 'installeur toujours en cours après 15 min' $null } elseif ($p.ExitCode -eq 0) { Noter 'installeur terminé' 0 } else { Noter 'installeur en échec' $p.ExitCode } }",
      "if ($env:JACQUARD_MAJ_RELANCER -eq '1') { if ($env:JACQUARD_MAJ_CACHEE -eq '1') { Start-Process -FilePath $env:JACQUARD_MAJ_APPLI -ArgumentList '--cache' } else { Start-Process -FilePath $env:JACQUARD_MAJ_APPLI } }",
    ].join('; ');
    try {
      const c = lancer('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], {
        detached: true, windowsHide: true, stdio: 'ignore',
        env: { ...process.env, JACQUARD_MAJ_INSTALLEUR: p.fichier, JACQUARD_MAJ_APPLI: o.executable || process.execPath, JACQUARD_MAJ_RELANCER: relancer ? '1' : '0', JACQUARD_MAJ_CACHEE: cachee ? '1' : '0',
          JACQUARD_MAJ_PID: String(o.pid ?? process.pid), JACQUARD_MAJ_JOURNAL: o.journalFichier || '', JACQUARD_MAJ_VERSION: p.version } });
      c.on?.('error', e => journal(`installeur non lancé : ${e.message}`));
      c.unref?.();
    } catch (e) { journal(`installeur non lancé : ${e.message}`); return { ok: false, raison: e.message }; }
    journal(`installation de la version ${p.version} lancée (${moment}${relancer ? ', relance' : ''}) : attend la fermeture de l'appli`);
    return { ok: true, version: p.version };
  }

  function demarrer() {
    if (minuteur) return;
    const tour = (ms) => { minuteur = setTimeout(() => { verifier().finally(() => tour(etat.statut === 'reporte_jeu' ? (o.report_jeu_ms || 30 * 60e3) : (o.intervalle_ms || SIX_HEURES))); }, ms); minuteur.unref?.(); };
    tour(o.delai_ms ?? 60e3);
  }
  function arreter() { clearTimeout(minuteur); minuteur = null; }

  if (!actif()) etat.statut = 'coupe';
  else if (!cleOk) etat = { ...etat, statut: 'non_configure', erreur: CLE_ABSENTE };
  return { verifier, appliquer, pret, actif, regler, signatureConfiguree: () => cleOk, etat: () => ({ ...etat, actif: actif() }), demarrer, arreter, journal };
}

module.exports = { creerMajAppli, MAX_TENTATIVES, SIX_HEURES, CLE_ABSENTE };
