// Mise en service seule « si vert » (P2, 02/12/2026 ; COMMIT NOYAU SÉPARÉ, actif seulement si l’utilisateur écrit
// accord_deploiement.mode: auto_si_vert dans config/protege.yaml — lecture seule dans le conteneur).
//
// À chaque passage (toutes les 5 min), si le mode est actif : faits rassemblés ici (fichiers et commits de next absents
// de la version en service, lots livrés par le Pilote et leurs vérifications, mises en service seules des dernières 24 h,
// heure de Paris, verrou des charges lourdes, suite de la nuit, dernier message de l’utilisateur, santé), décision PURE par
// verifierAuto (server/accord-deploiement.mjs, noyau). Si tout est vert : promo.appliquer sur le commit de next — le MÊME
// chemin que deployer_next (tests, essai de démarrage, mise en service hors noyau, contrôle de santé, retour arrière
// automatique ; maj.sh sur l'hôte contrôle /api/sante/profonde). Aucun nouveau chemin de déploiement.
//
// Après coup (au passage suivant, souvent après le redémarrage) : résumé dans « Évolution — mises en service » (ce qui est
// parti, comment revenir en arrière). Retour arrière constaté (la version en service ne contient plus le commit) : fiche
// « bloquant » et PAUSE du mode jusqu'à ce que l’utilisateur écrive « ok auto » en première ligne dans ce fil.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { reglagesAccord, verifierAuto, normaliser, packageSeulementTests } from './accord-deploiement.mjs';
import { motifsNoyau, separerNoyau } from './mises-a-jour.mjs';

export const PROJET = 'jacquard-next';
export const PHRASE_REPRISE = 'ok auto';
const RE_WEB = /^web\//;

/** Un lot livré est-il vert de bout en bout ? → null (oui) ou la raison. Pur. */
export function lotNonVert(l) {
  const j = x => { try { return typeof x === 'string' ? JSON.parse(x) : x; } catch { return null; } };
  const t = j(l.tests), e = j(l.essai), a = j(l.audit), b = j(l.banc), f = j(l.fichiers) || [];
  if (l.etat !== 'livre') return `état « ${l.etat} »`;
  if (!t?.resultats?.length || t.resultats.some(x => !x.ok)) return 'tests ciblés et suite du garde pas tous verts';
  if (e?.ok !== true) return 'essai de démarrage pas fait ou pas bon';
  if (a?.verdict !== 'ok') return 'relecture de l’Auditeur sans « VERDICT : OK »';
  // Relecture réellement faite par Codex (03/12) : un repli (Sonnet, « auto ») ou un modèle inconnu ne vaut pas feu vert seul.
  if (a?.repli || !/^codex:/.test(String(a?.modele_reel || ''))) return `relecture pas faite par Codex (modèle réel : ${a?.modele_reel || 'inconnu'}${a?.repli ? ', repli' : ''}) : « ok next »`;
  if (f.some(x => RE_WEB.test(x)) && b?.statut !== 'ok') return 'interface touchée sans banc vert';
  return null;
}
export const dateParis = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
export const heureParisDecimale = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(t)).map(x => [x.type, x.value])); return (parseInt(p.hour, 10) % 24) + parseInt(p.minute, 10) / 60; };

export function createMiseEnServiceAuto({ db, root, promo = () => null, protegeYaml, sante = () => false, autoAm = null, suiteNuit = () => null, lourdLibre = null, santeProfonde = null, maintenant = () => Date.now(), journal = () => {}, emit = () => {}, git: gitInj = null }) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const git = gitInj || ((args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim());
  const tryGit = a => { try { return git(a); } catch { return null; } };
  const ACTIFS = ['travail', 'verification', 'banc', 'relecture', 'vert'];
  const contient = (anc, desc) => { try { git(['merge-base', '--is-ancestor', anc, desc]); return true; } catch { return false; } };
  db.raw.exec(`CREATE TABLE IF NOT EXISTS evolution_etat (k TEXT PRIMARY KEY, v TEXT)`);
  const lireE = k => { try { return JSON.parse(db.raw.prepare(`SELECT v FROM evolution_etat WHERE k = ?`).get(k)?.v ?? 'null'); } catch { return null; } };
  const ecrireE = (k, v) => db.raw.prepare(`INSERT INTO evolution_etat(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(v));
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const reglages = () => reglagesAccord(protegeYaml());
  const libre = lourdLibre || (() => {
    const sh = join(root, 'scripts', 'lourd.sh');
    if (process.platform === 'win32' || !existsSync(sh)) return true;
    try { return /^libre\b/.test(execFileSync('sh', [sh, 'qui'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim()); } catch { return false; }
  });

  function fil() {
    let id = lireE('fil_mise_en_service'), t = id ? db.getThread(id) : null;
    if (!t || t.project_id !== PROJET) { t = db.createThread({ project_id: PROJET, title: 'Évolution — mises en service', kind: 'fil' }); ecrireE('fil_mise_en_service', t.id); emit({ type: 'thread', thread: t }); }
    return t;
  }
  function poster(texte, meta = {}) {
    try { const t = fil(); const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: texte, meta: { evolution_auto: meta } }); emit({ type: 'message', thread_id: t.id, project_id: PROJET, message: m }); return m; }
    catch (e) { journal(`Mise en service seule : message non posté (${e.message})`); return null; }
  }
  const historique = () => lireE('auto_deploiements') || [];
  const majHisto = (le, patch) => ecrireE('auto_deploiements', historique().map(x => (x.le === le ? { ...x, ...patch } : x)));

  // ---------- Faits pour la décision
  function faits() {
    // Fail-closed (03/12) : une commande git en échec n'est jamais lue comme « liste vide » ; elle est notée et refuse tout.
    const erreursGit = [];
    const gitOu = (a, nom) => { const r = tryGit(a); if (r == null) erreursGit.push(nom); return r || ''; };
    const head = gitOu(['rev-parse', 'HEAD'], 'rev-parse HEAD'), next = gitOu(['rev-parse', 'next'], 'rev-parse next');
    const commits = next && head ? gitOu(['rev-list', '--no-merges', `${head}..${next}`], 'rev-list').split('\n').filter(Boolean) : [];
    // Noms bruts (-z, sans guillemets ni échappement des accents) : un chemin accentué n'échappe pas aux motifs.
    // Avec le statut (03/12, nouveaux tests) et sans détection des renommages : un renommage = D ancien + A nouveau, les
    // deux chemins passent aux motifs. -z : « statut\0chemin\0 » répétés.
    const brut = next && head ? gitOu(['-c', 'core.quotePath=false', 'diff', '--name-status', '--no-renames', '-z', `${head}...${next}`], 'diff').split('\0').filter(Boolean) : [];
    if (brut.length % 2) erreursGit.push('diff illisible');
    const entrees = []; for (let i = 0; i + 1 < brut.length; i += 2) entrees.push({ statut: brut[i], chemin: brut[i + 1] });
    const fichiers = entrees.map(e => e.chemin);
    // Ajouts : statut A ET absents de la version en service (un fichier déjà en service n'est jamais « nouveau »).
    const enService = entrees.some(e => e.statut === 'A') ? new Set(gitOu(['-c', 'core.quotePath=false', 'ls-tree', '-r', '--name-only', '-z', head], 'ls-tree').split('\0').filter(Boolean)) : new Set();
    const ajouts = entrees.filter(e => e.statut === 'A' && !enService.has(e.chemin)).map(e => e.chemin);
    const { noyau } = separerNoyau(fichiers, motifsNoyau(protegeYaml()));
    // package.json (accord du 03/12, 21 h 14) : levé seulement si sa liste de tests est seule à changer (JSON parsés).
    let packageTests = false;
    if (fichiers.includes('package.json')) {
      const avant = tryGit(['show', `${head}:package.json`]), apres = tryGit(['show', `${next}:package.json`]);
      if (avant == null || apres == null) erreursGit.push('package.json illisible');
      else {
        const r = packageSeulementTests(avant, apres);
        // Relecture Codex (03/12) : package.json et chaque nouveau fichier lancé doivent être des fichiers ordinaires
        // dans next (jamais un lien symbolique, mode 120000, ni un sous-module) ; sinon package.json reste exclu.
        const ordinaire = p => /^100(644|755) blob [0-9a-f]+\t/.test(tryGit(['ls-tree', next, '--', p]) || '');
        packageTests = r.ok === true && Array.isArray(r.nouveaux) && ordinaire('package.json') && r.nouveaux.every(ordinaire);
      }
    }
    // Lots livrés dont le commit de livraison n'est pas encore en service : leurs commits couvrent-ils tout next ?
    const lots = db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat = 'livre' ORDER BY id DESC LIMIT 60`).all();
    const couverts = new Set(), lotsNonVerts = [];
    for (const l of lots) {
      let liv = null; try { liv = JSON.parse(l.livraison || 'null'); } catch {}
      if (!liv?.next_avant || !liv?.next_apres) continue;
      const cs = gitOu(['rev-list', '--no-merges', `${liv.next_avant}..${liv.next_apres}`], `rev-list du lot ${l.id}`).split('\n').filter(Boolean);
      if (!cs.some(c => commits.includes(c))) continue; // déjà en service
      cs.forEach(c => couverts.add(c));
      const r = lotNonVert(l); if (r) lotsNonVerts.push({ id: l.id, raison: r });
    }
    const commitsHorsLots = commits.filter(c => !couverts.has(c));
    const faits24h = historique().filter(x => maintenant() - Date.parse(x.le) < 86400e3).length;
    const dernierUtilisateur = db.raw.prepare(`SELECT MAX(created_at) d FROM messages WHERE role = 'user' AND author = 'proprio'`).get()?.d;
    const calmeDepuisMin = dernierUtilisateur ? (maintenant() - Date.parse(dernierUtilisateur)) / 60e3 : 1e9;
    let sn = null; try { sn = suiteNuit() || null; } catch {}
    // Lots du Pilote et tours d'agents au travail (03/12) : une lecture impossible refuse (comme git).
    let lotsEnCours = 0, toursEnCours = 0;
    try { lotsEnCours = db.raw.prepare(`SELECT COUNT(*) n FROM evolution_lots WHERE etat IN (${ACTIFS.map(() => '?').join(',')})`).get(...ACTIFS).n; } catch { erreursGit.push('lots en cours illisibles'); }
    try { toursEnCours = db.raw.prepare(`SELECT COUNT(*) n FROM tours WHERE etat = 'en_cours'`).get().n; } catch { erreursGit.push('tours en cours illisibles'); }
    // Livraison au fil de l'eau (07/12) : la suite verte est-elle passée sur un ancêtre de next ? (git, sinon non)
    let suiteAncetre = false;
    if (sn?.commit && next && /^[0-9a-f]{7,40}$/.test(String(sn.commit))) { const mb = tryGit(['merge-base', String(sn.commit), next]); suiteAncetre = !!mb && String(mb).trim().startsWith(String(sn.commit)); }
    const revenus = historique().filter(x => ['revenue', 'sante_ko'].includes(x.statut)).map(x => x.commit);
    return { head, next, commits, fichiers, ajouts, noyau, packageTests, commitsHorsLots, lotsNonVerts, faits24h, heure: heureParisDecimale(maintenant()), calmeDepuisMin,
      sante: (() => { try { return sante() === true; } catch { return false; } })(), lourdLibre: (() => { try { return !!libre(); } catch { return false; } })(),
      suiteRouges: [...(sn?.a_resoudre || []), ...(sn?.statut === 'en_cours' ? ['suite de la nuit en cours'] : [])], pause: lireE('auto_pause'),
      erreursGit, suite: sn, dateNuit: dateParis(maintenant()), dateVeille: dateParis(maintenant() - 86400e3), suiteAncetre, revenus, lotsEnCours, toursEnCours };
  }

  // ---------- Verdict de santé après la bascule (03/12)
  // 1) Si la porte d'Appliquer a redémarré Jacquard, son contrôle de santé doit avoir fini l'observation : déploiement « sain »
  //    dans l'historique de santé (en échec, elle revient en arrière seule : la suite le verra). 2) Santé profonde bonne
  //    (appel asynchrone, résultat gardé ; 3 échecs de suite ou 30 min sans verdict bon → santé pas bonne).
  let profonde = null; // { le_deploiement, en_cours, r, echecs }
  function verdictSante(d, tache) {
    let pe = null; try { pe = promo().etat?.() || null; } catch {}
    const dep = tache && tache.id === d.tache ? tache.resultat?.deploiement || null : null;
    if (tache && tache.id === d.tache && tache.statut !== 'reussi') return { attendre: 'porte' };
    if (tache && tache.id === d.tache && tache.resultat?.redemarrer) {
      if (!dep) return { attendre: 'observation' };
      const h = (pe?.sante || []).find(x => x.id === dep);
      if (!h) return { attendre: 'observation' };
      if (h.statut !== 'sain') return { ok: false, raison: `contrôle de santé du déploiement ${dep} : ${h.statut}${h.raison ? ` (${h.raison})` : ''}` };
    }
    if (typeof santeProfonde !== 'function') return { ok: false, raison: 'santé profonde indisponible' };
    if (!profonde || profonde.le_deploiement !== d.le) profonde = { le_deploiement: d.le, en_cours: false, r: null, echecs: 0, depuis: maintenant() };
    const p = profonde;
    if (p.r?.ok === true) return { ok: true, le: p.r.le || iso() };
    if (p.echecs >= 3 || maintenant() - p.depuis > 30 * 60e3) return { ok: false, raison: `santé profonde pas bonne (${p.r ? Object.entries(p.r.controles || {}).filter(([, x]) => !x.ok).map(([k]) => k).join(', ') || 'ko' : 'pas de réponse'})` };
    if (!p.en_cours) {
      const noter = r => { p.en_cours = false; p.r = r && typeof r === 'object' ? r : { ok: false }; if (p.r.ok !== true) p.echecs++; };
      let r; try { r = santeProfonde(); } catch (e) { r = { ok: false, erreur: e.message }; }
      if (r && typeof r.then === 'function') { p.en_cours = true; r.then(noter, e => noter({ ok: false, erreur: e.message })); }
      else { noter(r); if (p.r.ok === true) return { ok: true, le: p.r.le || iso() }; }
    }
    return { attendre: 'sante_profonde' };
  }

  // ---------- Après coup : résultat de la dernière mise en service seule
  function suivre() {
    const h = historique(); const d = h.find(x => x.statut === 'lancee') || h.find(x => x.statut === 'en_service' && maintenant() - Date.parse(x.le) < 6 * 3600e3);
    if (!d) return null;
    const head = tryGit(['rev-parse', 'HEAD']);
    const dedans = head && contient(d.commit, head);
    const tache = (() => { try { return promo().etatTache?.() || null; } catch { return null; } })();
    if (d.statut === 'lancee') {
      if (dedans) {
        // « En service » seulement après le verdict de santé (03/12) : observation de la porte d'Appliquer finie (« sain »)
        // puis santé PROFONDE bonne (serveur MCP, file des tours, mini-tour réel). Avant : on attend, rien n'est annoncé.
        const v = verdictSante(d, tache);
        if (v.attendre) return { statut: v.attendre };
        if (!v.ok) {
          majHisto(d.le, { statut: 'sante_ko', erreur: v.raison });
          ecrireE('auto_pause', { depuis: iso(), raison: `santé après la mise en service seule de next ${String(d.commit).slice(0, 8)} : ${v.raison}`, commit: d.commit });
          try { autoAm?.evolution?.({ titre: `Mise en service seule : santé pas bonne après le redémarrage (next ${String(d.commit).slice(0, 8)})`, gravite: 'bloquant', origine: 'serveur', prevenirFil: false, signal: `auto-sante:${d.commit}`,
            constat: `Next ${d.commit} mis en service seul le ${d.le} (lots ${d.lots.join(', ')}) : ${v.raison}. Pas annoncé « en service ».`,
            proposition: 'Vérifier /api/sante/profonde et Réglages › Versions ; revenir en arrière si besoin (maj.sh revenir), corriger, puis l’utilisateur écrit « ok auto ».' }); } catch (e) { journal(`Mise en service seule : fiche non créée (${e.message})`); }
          poster(`⛔ **Santé pas bonne** après la mise en service seule de next ${String(d.commit).slice(0, 8)} (${v.raison}) : pas annoncée en service, fiche « bloquant », mise en service seule **en pause** (« ${PHRASE_REPRISE} » ici pour la relancer). Retour arrière : Réglages › Versions ou « sh maj.sh revenir ».`, { commit: d.commit, statut: 'sante_ko' });
          journal(`Mise en service seule : santé pas bonne après next ${String(d.commit).slice(0, 8)} (${v.raison}) ; pause`);
          return { statut: 'sante_ko' };
        }
        majHisto(d.le, { statut: 'en_service', en_service_le: iso(), sante_profonde: v.le || null });
        poster([`✅ **Mis en service seul** (mode « si vert ») : next ${String(d.commit).slice(0, 8)}, ${d.commits} commit(s), lot(s) ${d.lots.join(', ') || '-'}.`,
          ...(d.fiches?.length ? [`Fiches closes : ${d.fiches.join(', ')}.`] : []),
          `Chaque lot : tests ciblés + suite du garde, essai de démarrage, relecture « OK » par Codex${d.banc ? ', banc' : ''} ; suite complète de la nuit verte sur ce commit ; observation de santé saine et santé profonde bonne après le redémarrage.`,
          `Pour revenir en arrière : Réglages › Versions › « Revenir à la version d'avant » (${String(d.avant).slice(0, 8)}), ou sur le NAS « sh maj.sh revenir ».`].join('\n'), { commit: d.commit, statut: 'en_service' });
        journal(`Mise en service seule : next ${String(d.commit).slice(0, 8)} en service`);
        return { statut: 'en_service' };
      }
      if (tache && tache.statut === 'en_cours') return { statut: 'en_cours' };
      if (tache && tache.id === d.tache && tache.statut === 'echoue') {
        majHisto(d.le, { statut: 'echouee', erreur: tache.erreur || null });
        poster(`⚠️ Mise en service seule de next ${String(d.commit).slice(0, 8)} refusée par la porte d'Appliquer (${tache.erreur || 'échec'}) : rien n'a changé. Next attend « ok next » ou la prochaine fenêtre.`, { commit: d.commit, statut: 'echouee' });
        return { statut: 'echouee' };
      }
      if (maintenant() - Date.parse(d.le) < 30 * 60e3) return { statut: 'attente' };
    } else if (dedans) return null; // en service et toujours là
    // Le commit n'est pas (ou plus) en service, sans échec de la porte : retour arrière (santé KO, maj.sh revenir).
    majHisto(d.le, { statut: 'revenue', revenue_le: iso() });
    const raison = `retour arrière après la mise en service seule de next ${String(d.commit).slice(0, 8)}`;
    ecrireE('auto_pause', { depuis: iso(), raison, commit: d.commit });
    try { autoAm?.evolution?.({ titre: `Mise en service seule revenue en arrière (next ${String(d.commit).slice(0, 8)})`, gravite: 'bloquant', origine: 'serveur', prevenirFil: false, signal: `auto-retour:${d.commit}`,
      constat: `Next ${d.commit} mis en service seul le ${d.le} (lots ${d.lots.join(', ')}), puis la version en service ne le contient plus : contrôle de santé en échec et retour arrière automatique (ou retour manuel). Voir Réglages › Versions et le journal de maj.sh.`,
      proposition: 'Rejouer l’essai de démarrage et /api/sante/profonde sur ce commit, trouver le lot fautif, le corriger ; puis l’utilisateur écrit « ok auto ».' }); } catch (e) { journal(`Mise en service seule : fiche non créée (${e.message})`); }
    poster(`⛔ **Retour arrière** : la mise en service seule de next ${String(d.commit).slice(0, 8)} n'est plus en service (santé en échec ou retour manuel). Fiche « bloquant » créée. La mise en service seule est **en pause** : écris « ${PHRASE_REPRISE} » ici pour la relancer (« ok next » reste possible à tout moment).`, { commit: d.commit, statut: 'revenue' });
    journal(`Mise en service seule : ${raison} ; pause jusqu'à « ${PHRASE_REPRISE} »`);
    return { statut: 'revenue' };
  }
  /** « ok auto » écrit par l’utilisateur dans le fil des mises en service après la pause : la pause est levée. */
  function reprise() {
    const p = lireE('auto_pause'); if (!p) return false;
    const id = lireE('fil_mise_en_service'); if (!id) return false;
    const m = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' AND author = 'proprio' AND created_at > ? ORDER BY id DESC LIMIT 20`).all(id, p.depuis)
      .find(x => normaliser(x.content) === normaliser(PHRASE_REPRISE));
    if (!m) return false;
    ecrireE('auto_pause', null);
    journal('Mise en service seule : pause levée par « ok auto » de l’utilisateur');
    poster('▶️ Mise en service seule reprise (« ok auto » de l’utilisateur).', { statut: 'reprise' });
    return true;
  }

  /** Passage : suivi de la dernière mise en service, puis décision, puis (si tout est vert) mise en service. */
  function passage() {
    const r = reglages();
    if (!r.actif || r.mode !== 'auto_si_vert') return { ok: false, raison: 'mode « ok next »' };
    try { suivre(); } catch (e) { journal(`Mise en service seule : suivi impossible (${e.message})`); }
    try { reprise(); } catch {}
    if (historique().some(x => x.statut === 'lancee')) return { ok: false, raison: 'une mise en service seule est en cours' };
    const f = faits();
    const d = verifierAuto({ reglages: r, ...f });
    ecrireE('auto_dernier', { le: iso(), ok: d.ok, raison: d.raison || null, next: f.next });
    if (!d.ok) return d;
    let t;
    try { t = promo().appliquer({ source: f.next, note: `mise en service seule (auto_si_vert) : ${f.commits.length} commit(s) vérifiés par le Pilote Évolution`, par: 'auto (mode auto_si_vert de l’utilisateur)' }); }
    catch (e) { ecrireE('auto_dernier', { le: iso(), ok: false, raison: `porte d'Appliquer : ${e.message}`, next: f.next }); journal(`Mise en service seule refusée par la porte d'Appliquer : ${e.message}`); return { ok: false, raison: e.message }; }
    const lotsIds = db.raw.prepare(`SELECT id, fiche, fichiers, livraison FROM evolution_lots WHERE etat = 'livre' ORDER BY id DESC LIMIT 60`).all()
      .filter(l => { try { const v = JSON.parse(l.livraison || 'null'); return v?.next_apres && f.commits.some(c => (tryGit(['rev-list', '--no-merges', `${v.next_avant}..${v.next_apres}`]) || '').includes(c)); } catch { return false; } });
    const rec = { le: iso(), commit: f.next, avant: f.head, tache: t?.id || null, statut: 'lancee', commits: f.commits.length, lots: lotsIds.map(l => l.id), fiches: lotsIds.map(l => l.fiche),
      banc: lotsIds.some(l => { try { return JSON.parse(l.fichiers || '[]').some(x => RE_WEB.test(x)); } catch { return false; } }) };
    ecrireE('auto_deploiements', [rec, ...historique()].slice(0, 50));
    journal(`Mise en service seule lancée : next ${String(f.next).slice(0, 8)} (${f.commits.length} commit(s), lots ${rec.lots.join(', ')}), tâche ${rec.tache}`);
    emit({ type: 'evolution' });
    return { ok: true, lance: rec };
  }
  let minuteur = null;
  const demarrer = (ms = 5 * 60e3) => { if (minuteur) return; minuteur = setInterval(() => { try { passage(); } catch (e) { journal(`Mise en service seule : ${e.message}`); } }, ms); minuteur.unref?.(); };
  const etat = () => ({ mode: reglages().mode, pause: lireE('auto_pause'), dernier: lireE('auto_dernier'), historique: historique().slice(0, 5) });
  // Livraison au fil de l'eau (07/12) : vrai si la mise en service seule partirait dès que les lots et tours en cours
  // sont finis (seul ce motif la retient). Le Pilote ne lance alors pas de nouveau lot. Toute erreur : faux.
  function attend() {
    try { const r = reglages(); if (r.mode !== 'auto_si_vert') return false; return verifierAuto({ reglages: r, ...faits(), lotsEnCours: 0, toursEnCours: 0 }).ok === true; } catch { return false; }
  }
  return { passage, suivre, reprise, faits, etat, demarrer, attend, arreter: () => { clearInterval(minuteur); minuteur = null; } };
}
