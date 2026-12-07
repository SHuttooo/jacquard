// Mises à jour de Jacquard, côté HÔTE du NAS (lancé par deploy/nas/maj.sh dans un conteneur jetable où le code est
// inscriptible, garde compris). Code de sortie 10 = « redémarre le conteneur jacquard ».
//   node scripts/maj.mjs etat
//   node scripts/maj.mjs cle                      (phrase sur l'entrée standard → clé du noyau sur la sortie)
//   node scripts/maj.mjs noyau --cle <fichier>    applique les changements du noyau validés (signés) par la phrase
//   node scripts/maj.mjs surveiller --cle <f> [--sante-ko]   noyau validé + retour arrière si un déploiement ne démarre pas
//   node scripts/maj.mjs revenir [--base]         retour à la version d'avant le dernier déploiement
//   node scripts/maj.mjs deployer <ref> --oui     déploiement manuel (premier déploiement de la porte, secours)
//   node scripts/maj.mjs auto-plan [--demarre <iso>] [--forcer]   redémarrage automatique : décision (code 20 = redémarrer)
//   node scripts/maj.mjs auto-sauvegarde <ts>     copie cohérente de la base avant le redémarrage automatique
//   node scripts/maj.mjs auto-fin --ok|--echec|--abandon [--ts <ts>] [--duree <s>] [--raison <texte>]
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { createMisesAJour } from '../server/mises-a-jour.mjs';
import { createPromotion, cleNoyau, motifsNoyau, separerNoyau } from '../server/promotion.mjs';
import { sauvegarderBase } from '../server/mises-a-jour.mjs';
import { reglagesAccord, createAccords, verifierAccordHote, messageDeLAccord } from '../server/accord-deploiement.mjs';
import { decider, resumeCommits, lireJson, ecrireJson, publier, retourArriere, fichiersAuto } from './maj-auto.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const arg = process.argv.slice(2);
const cmd = arg[0];
const opt = n => { const i = arg.indexOf(n); return i >= 0 ? (arg[i + 1] && !arg[i + 1].startsWith('--') ? arg[i + 1] : true) : null; };
const y = f => { try { return YAML.parse(readFileSync(join(ROOT, 'config', f), 'utf8')) || {}; } catch { return {}; } };
const conf = { ...y('jacquard.yaml'), ...(y('local.yaml').jacquard || {}) };
const abs = p => (isAbsolute(p) ? p : join(ROOT, p));
const dbPath = abs(conf.base || 'data/jacquard.db');
const journal = t => console.log(t);
const maj = createMisesAJour({ root: ROOT, dataDir: join(ROOT, 'data'), dbPath, getConfig: () => conf, journal });
const promo = createPromotion({ maj, root: ROOT, dataDir: join(ROOT, 'data'), dbPath, journal });
const lireCle = () => { const f = opt('--cle'); if (!f || f === true || !existsSync(f)) throw new Error('clé du noyau absente : lance d\'abord « maj.sh installer-cle »'); return readFileSync(f, 'utf8').trim(); };

// ---------- Redémarrages automatiques hors noyau (maj.sh auto) ----------
// État côté hôte : /hote-auto/etat.json (dossier hote/auto, hors de portée des agents) ; résumé publié pour l'interface.
function auto() {
  const F = fichiersAuto(join(ROOT, 'data'));
  const ETAT = String(opt('--etat') && opt('--etat') !== true ? opt('--etat') : '/hote-auto/etat.json');
  const etat = lireJson(ETAT, {}) || {};
  const local = y('local.yaml');
  const actif = ['actif', 'oui', true].includes(local.redemarrage_auto);
  // Règle des lots, réglable dans config/local.yaml :
  //   redemarrage_auto_lot: { fusions_min: 3, stable_min: 10, attente_max_min: 45, fusions_max: 8 }
  const L = local.redemarrage_auto_lot && typeof local.redemarrage_auto_lot === 'object' ? local.redemarrage_auto_lot : {};
  const num = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);
  const reglages = Object.fromEntries(Object.entries({ fusions_min: num(L.fusions_min), stable_s: num(L.stable_min) && num(L.stable_min) * 60,
    attente_max_s: num(L.attente_max_min) && num(L.attente_max_min) * 60, fusions_max: num(L.fusions_max) }).filter(([, v]) => v !== undefined));
  const head = maj.git(['rev-parse', 'HEAD']);
  const ts = opt('--ts') && opt('--ts') !== true ? String(opt('--ts')) : new Date().toISOString().replace(/\D/g, '').slice(0, 14);

  if (cmd === 'auto-sauvegarde') {
    const dest = join(ROOT, 'data', 'dumps', `jacquard-avant-auto-${arg[1] || ts}.db`);
    sauvegarderBase(dbPath, dest);
    console.log(dest);
    return 0;
  }

  if (cmd === 'auto-fin') {
    const ph = etat.phase || {};
    const a = etat.annonce || lireJson(F.annonce, null) || {};
    const sauvegarde = opt('--sauvegarde') && opt('--sauvegarde') !== true ? String(opt('--sauvegarde')) : null;
    const base = { le: new Date().toISOString(), type: 'redemarrage', de: ph.de || null, vers: ph.head || head, resume: a.resume || null, force: !!a.force, duree_s: Number(opt('--duree')) || null, sauvegarde };
    let ev, annonce, msg;
    if (opt('--ok')) {
      ev = { ...base, resultat: 'ok' }; annonce = { ...a, etat: 'fini', fini_le: base.le };
      msg = `redémarré vers ${String(base.vers).slice(0, 8)}${base.duree_s ? ` en ${base.duree_s} s` : ''}`;
      Object.assign(etat, { phase: null, annonce: null, attente_calme_depuis: null, echec_head: null, head_vu: base.vers, depuis: null });
    } else if (opt('--echec')) {
      const fait = ph.de ? retourArriere({ git: maj.git, dataDir: join(ROOT, 'data'), sauvegarde, de: ph.de, head, ts }) : ['commit d’avant inconnu : rien défait'];
      ev = { ...base, resultat: 'echec', vers: head, retour: fait }; annonce = { ...a, etat: 'echec', fini_le: base.le, raison: fait.join(' ; ') };
      msg = `ÉCHEC du redémarrage vers ${head.slice(0, 8)} : ${fait.join(' ; ')}`;
      Object.assign(etat, { phase: null, annonce: null, attente_calme_depuis: null, echec_head: head, head_vu: null, depuis: null });
    } else {
      const raison = String(opt('--raison') || 'abandonné');
      ev = { ...base, resultat: 'abandon', raison }; annonce = { ...a, etat: 'annulee', raison };
      msg = `redémarrage abandonné : ${raison}`;
      Object.assign(etat, { phase: null, annonce: null });
    }
    etat.dernier_message = msg;
    ecrireJson(ETAT, etat);
    if (annonce.id) ecrireJson(F.annonce, annonce);
    publier(F.publie, { actif, action: ev.resultat === 'ok' ? 'rien' : 'bloque', raison: msg, enService: opt('--ok') ? base.vers : base.de, head: maj.git(['rev-parse', 'HEAD']), annonce: annonce.id ? annonce : null, evenement: ev });
    console.log(`${new Date().toISOString()} ${msg}`);
    return 0;
  }

  // auto-plan
  const dem = lireJson(F.demarre, null);
  const depuisConteneur = opt('--demarre') && opt('--demarre') !== true ? new Date(String(opt('--demarre'))).getTime() : NaN;
  let enService = dem?.commit || null;
  // demarre.json d'un démarrage plus ancien que le conteneur actuel : pas fiable.
  if (enService && Number.isFinite(depuisConteneur) && dem.le && new Date(dem.le).getTime() < depuisConteneur - 60000) enService = null;
  if (enService) { try { maj.git(['cat-file', '-e', `${enService}^{commit}`]); } catch { enService = null; } }
  let ancetre = false, noyau = [], resume = '', besoin = false, lot = { n: 0 };
  if (enService && enService !== head) {
    try { maj.git(['merge-base', '--is-ancestor', enService, head]); ancetre = true; } catch {}
    const fichiers = maj.tryGit(['diff', '--name-only', enService, head]).split('\n').filter(Boolean);
    // Noyau = liste de la version en service ET de la nouvelle (la plus stricte des deux).
    const motifs = [...motifsNoyau(maj.tryGit(['show', `${enService}:config/protege.yaml`])), ...motifsNoyau(maj.tryGit(['show', `${head}:config/protege.yaml`]))];
    noyau = separerNoyau(fichiers, motifs).noyau;
    // Lot : fusions (premier niveau) qui demandent un redémarrage ; web/, docs, tests ne comptent pas.
    besoin = maj.classer(enService, head).decision === 'redemarrage';
    const comptees = [];
    for (const l of maj.tryGit(['log', '--first-parent', '--format=%H %ct %s', `${enService}..${head}`]).split('\n').filter(Boolean)) {
      const [h, ct, ...suj] = l.split(' ');
      if (maj.classer(`${h}^1`, h).decision === 'redemarrage') comptees.push({ h, ms: Number(ct) * 1000, s: suj.join(' ') });
    }
    lot = { n: comptees.length, plus_ancien: comptees.length ? Math.min(...comptees.map(x => x.ms)) : null, head: Number(maj.tryGit(['log', '-1', '--format=%ct', head])) * 1000 || null };
    resume = resumeCommits(comptees.map(x => `${x.h.slice(0, 8)} ${x.s}`));
  }
  const act = lireJson(F.activite, null);
  let activiteAge = act?.le ? (Date.now() - new Date(act.le).getTime()) / 1000 : null;
  if (activiteAge != null && Number.isFinite(depuisConteneur) && new Date(act.le).getTime() < depuisConteneur) activiteAge = null;
  const occupe = act && Number.isFinite(act.occupe) ? act.occupe : null;
  // Même verrou que l'interface : Appliquer, file d'intégration (moins de 2 h : au-delà, une file restée « en cours »
  // après un arrêt du serveur ne bloque plus), contrôle de santé d'un déploiement.
  const tache = lireJson(join(maj.dir, 'tache.json'), null), essai = lireJson(join(maj.dir, 'en_essai.json'), null), file = lireJson(join(maj.dir, 'file.json'), null);
  const recent = d => d && Date.now() - new Date(d).getTime() < 2 * 3600e3;
  const promotionEnCours = tache?.statut === 'en_cours' ? 'Appliquer' : file?.statut === 'en_cours' && recent(file.debut) ? 'file d’intégration'
    : essai && !['sain', 'echec', 'abandon'].includes(essai.statut) ? `contrôle de santé ${essai.id}` : null;

  let d;
  if (opt('--forcer')) {
    // Lancé à la main par l’utilisateur (SSH) : tout de suite, sans regroupement ni annonce ; sauvegarde et santé gardées.
    if (!enService) enService = etat.phase?.de || null;
    if (head === enService) d = { action: 'rien', raison: 'déjà à jour', etat };
    else {
      const a = { id: `auto-${Date.now()}`, etat: 'redemarrage', le: new Date().toISOString(), a: new Date().toISOString(), de: enService, head, force: true, resume: resume || 'mise à jour', raison: 'lancé à la main par l’utilisateur (maj.sh auto --forcer)' };
      d = { action: 'redemarrer', raison: `redémarrage forcé à la main vers ${head.slice(0, 8)}${noyau.length ? ` (noyau : ${noyau.join(', ')})` : ''}`, etat: { ...etat, echec_head: null, bloque: null, annonce: a, phase: { nom: 'redemarrage', le: Date.now(), head, de: enService, annonce: a.id } }, annonce: a };
    }
  } else d = decider({ maintenant: Date.now(), actif, enService, head, ancetre, noyau, besoin, lot, occupe, activiteAge, promotionEnCours, resume, etat, conf: reglages });

  const change = d.raison !== etat.dernier_message || ['annoncer', 'annuler', 'redemarrer'].includes(d.action);
  d.etat.dernier_message = d.raison;
  ecrireJson(ETAT, d.etat);
  if (d.annonce) ecrireJson(F.annonce, d.annonce);
  publier(F.publie, { actif, action: d.action, raison: d.raison, enService, head, annonce: d.annonce || null,
    evenement: d.action === 'annuler' ? { le: new Date().toISOString(), type: 'annonce', resultat: 'annulee', vers: d.annonce?.head || head, raison: d.raison } : null });
  if (change) console.log(`${new Date().toISOString()} ${d.action} : ${d.raison}`);
  return d.action === 'redemarrer' ? 20 : 0;
}

try {
  if (cmd === 'cle') {
    const phrase = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
    if (phrase.length < 10) throw new Error('phrase trop courte');
    process.stdout.write(cleNoyau(phrase) + '\n');
    process.exit(0);
  }
  if (cmd === 'etat') {
    const e = maj.etat(), p = promo.etat();
    console.log(`En service : ${e.en_service.court} ${e.en_service.sujet}`);
    if (e.precedent) console.log(`Retour arrière possible vers ${e.precedent.vers.slice(0, 8)} (${e.precedent.sujet})`);
    for (const d of p.noyau.filter(d => ['attend_phrase', 'signee'].includes(d.statut))) console.log(`Noyau ${d.id} : ${d.statut} — ${d.fichiers.join(', ')}`);
    if (p.en_essai) console.log(`Contrôle de santé : ${p.en_essai.id} ${p.en_essai.statut}`);
    process.exit(0);
  }
  if (cmd === 'reconstruit') { for (const id of arg.slice(1).filter(x => /^N\w+$/.test(x))) { try { promo.marquerReconstruit(id); console.log(`Noyau ${id} : image reconstruite`); } catch (e) { console.error(`Noyau ${id} : ${e.message}`); } } process.exit(0); }
  if (cmd === 'noyau' || cmd === 'surveiller') {
    let redemarrer = false;
    const reconstruire = [];   // demandes appliquées sur accord écrit dont l'image doit être reconstruite (code 11)
    const signees = promo.demandes().filter(d => d.statut === 'signee');
    if (signees.length) {
      const cle = lireCle();
      for (const d of signees.reverse()) {
        try { const r = promo.executerNoyau(d, cle); console.log(`Noyau ${d.id} appliqué (déploiement ${r.deploiement.id})`); if (d.reconstruire) console.log(`Image à reconstruire (${d.reconstruire.fichiers.join(', ')}) : ${d.reconstruire.commande}`); redemarrer ||= r.deploiement.redemarrer; }
        catch (e) { console.error(`Noyau ${d.id} refusé : ${e.message}`); }
      }
    } else if (cmd === 'noyau') console.log('Aucun changement du noyau validé en attente.');
    // Accord écrit de l’utilisateur dans un fil (server/accord-deploiement.mjs) : pas de signature ; l'hôte revérifie l'accord
    // (fichier serveur), le message dans la base et les réglages de la version EN SERVICE avant d'appliquer.
    const parAccord = promo.demandes().filter(d => d.statut === 'accord_fil');
    if (parAccord.length) {
      const reglages = reglagesAccord(maj.tryGit(['show', 'HEAD:config/protege.yaml']));
      const accords = createAccords({ dir: maj.dir, reglages: () => reglages });
      for (const d of parAccord.reverse()) {
        const accord = accords.lire(d.accord);
        const message = await messageDeLAccord(dbPath, accord);
        const refus = verifierAccordHote({ demande: d, accord, message, reglages });
        if (refus) { console.error(`Noyau ${d.id} (accord ${d.accord}) refusé : ${refus}`); promo.refuserNoyau(d.id); continue; }
        try {
          const r = promo.executerNoyau(d, null, { accordVerifie: true });
          console.log(`Noyau ${d.id} appliqué sur l'accord écrit ${d.accord} (déploiement ${r.deploiement.id})`);
          redemarrer ||= r.deploiement.redemarrer;
          if (d.reconstruire) { reconstruire.push(d.id); console.log(`Image à reconstruire (${d.reconstruire.fichiers.join(', ')}) : l'hôte s'en charge`); }
        } catch (e) { console.error(`Noyau ${d.id} refusé : ${e.message}`); }
      }
    }
    // Filet de l'hôte : un déploiement en observation dont le serveur ne répond plus (plantage au démarrage, avant
    // que le serveur ne puisse se surveiller lui-même) → retour à la version d'avant, sauf si cela touche le noyau.
    if (cmd === 'surveiller' && opt('--sante-ko') && existsSync(join(maj.dir, 'en_essai.json'))) {
      const e = JSON.parse(readFileSync(join(maj.dir, 'en_essai.json'), 'utf8'));
      const age = (Date.now() - new Date(e.debut).getTime()) / 1000;
      const marge = (e.delai_s || 10) * (e.essais || 6) + 90;
      if (e.statut !== 'sain' && age > marge) {
        const head = maj.git(['rev-parse', 'HEAD']);
        const touches = maj.tryGit(['diff', '--name-only', head, e.avant]).split('\n').filter(Boolean);
        const { noyau } = separerNoyau(touches, motifsNoyau(maj.tryGit(['show', `${e.avant}:config/protege.yaml`])));
        if (head !== e.apres) console.error(`Contrôle de santé : version en service ${head.slice(0, 8)} ≠ ${String(e.apres).slice(0, 8)}, rien fait`);
        else if (noyau.length) console.error(`Jacquard ne répond pas après le déploiement ${e.id}, mais revenir toucherait le noyau (${noyau.join(', ')}) : à décider par l’utilisateur (maj.sh revenir)`);
        else { const r = maj.revenir({ par: 'hôte (santé)', noyauPermis: true }); console.log(`Jacquard ne répondait plus après le déploiement ${e.id} : retour arrière ${r.id}`); redemarrer = true; }
      }
    }
    // 11 = reconstruire l'image puis recréer le conteneur (maj.sh), les ids des demandes sur la dernière ligne.
    if (reconstruire.length) { console.log(`RECONSTRUIRE ${reconstruire.join(' ')}`); process.exit(11); }
    process.exit(redemarrer ? 10 : 0);
  }
  if (cmd === 'auto-plan' || cmd === 'auto-sauvegarde' || cmd === 'auto-fin') process.exit(auto());
  if (cmd === 'revenir') { const r = maj.revenir({ par: 'hôte', base: !!opt('--base'), noyauPermis: true }); console.log(`Retour arrière ${r.id} : ${r.avant.slice(0, 8)} → ${r.apres.slice(0, 8)}`); process.exit(r.redemarrer ? 10 : 0); }
  if (cmd === 'deployer') {
    if (!opt('--oui')) throw new Error('ajoute --oui pour confirmer');
    const ref = arg[1];
    const head = maj.git(['rev-parse', 'HEAD']);
    const r = maj.deployer({ cible: ref, note: String(opt('--note') === true ? '' : opt('--note') || 'depuis l\'hôte'), par: 'hôte', relu: maj.diffSecurite(head, ref).empreinte, noyauPermis: true });
    console.log(`Déploiement ${r.id} : ${r.commits} changement(s), ${r.decision}`);
    process.exit(r.redemarrer ? 10 : 0);
  }
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 8).join('\n'));
  process.exit(cmd ? 2 : 0);
} catch (e) { console.error(`Erreur : ${e.message}`); process.exit(1); }
