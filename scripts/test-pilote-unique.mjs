// Fiche 10 (07/12/2026) — Jamais deux pilotes actifs sur le même travail (registre « qui pilote quoi ») :
//   - un registre persistant en base SQLite (pilotes_actifs) associe un projet ou un livrable à un seul fil pilote actif ;
//   - cas réel expose-article-ia : pilote A (« Mener l'exposé v3 », 251a8427) et pilote B (« Faire la présentation v4
//     complète », 9503577a) sur le même livrable → le 2e est refusé avec un message clair qui nomme le pilote actif ;
//   - au passage de main A → B, A est retiré du registre et ne peut plus lancer de travail sur ce livrable ;
//   - le pilote actif (et ses descendants) peut déléguer ses propres sous-tâches sans perdre sa place ;
//   - un pilote fini, arrêté ou mort (inactif au-delà du TTL) libère automatiquement sa place.
// Usage : node --no-warnings scripts/test-pilote-unique.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { normLivrable, familleLivrable, clesLivrable } from '../server/pilotes-registre.mjs';
import { createPlanFil } from '../server/plan-fil.mjs';

const dir = mkdtempSync(join(tmpdir(), 'jacquard-pilote-unique-'));
mkdirSync(dir, { recursive: true });
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK   ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 500)); }
};
const pause = ms => new Promise(r => setTimeout(r, ms));

function fauxRunner(db, planFil) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), stops = [], activite = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  return {
    bus, running, tours, stops, activite, planFil, emit,
    logActivity: a => {
      activite.push(a);
      try { db.raw.prepare(`INSERT INTO activity(project_id, thread_id, agent, texte, niveau, at) VALUES (?, ?, ?, ?, ?, ?)`).run(a.project_id ?? null, a.thread_id ?? null, a.agent ?? null, a.texte, a.niveau || 'info', new Date().toISOString()); } catch {}
    },
    stop: id => { stops.push(id); tours.get(id)?.interrompre(); },
    clearQueue: () => {},
    runTurn({ thread, text, author = 'jacquard' }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author, content: text });
      return new Promise((res, rej) => {
        tours.set(thread.id, {
          finir: (contenu = 'Travail terminé.\n\nStatut : TERMINÉ') => {
            const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu });
            running.delete(thread.id); tours.delete(thread.id);
            emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
            emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
            res({ message: m });
          },
          interrompre: () => {
            const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: '⏹ Interrompu.' });
            running.delete(thread.id); tours.delete(thread.id);
            emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
            emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
            res({ message: m });
          },
          echouer: msg => {
            running.delete(thread.id); tours.delete(thread.id);
            emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
            rej(new Error(msg));
          },
        });
      });
    },
  };
}

try {
  // 1. Normalisation et clés de livrable
  check('normLivrable supprime accents et numéros de version (v3 / v4 / finale)',
    normLivrable('donnees/expose_v3.pptx') === normLivrable('donnees/expose-v4-finale.pptx')
    && normLivrable('Présentation v4 complète') === 'presentation');
  check('familleLivrable unifie « exposé v3 » et « présentation v4 complète »',
    familleLivrable("Mener l'exposé v3")?.cle === 'presentation'
    && familleLivrable('Faire la présentation v4 complète')?.cle === 'presentation');

  const cA = clesLivrable({ projectId: 'expose-article-ia', titre: "Mener l'exposé v3" });
  const cB = clesLivrable({ projectId: 'expose-article-ia', titre: 'Faire la présentation v4 complète' });
  check('clesLivrable produit la même clé pour « Mener l’exposé v3 » et « Faire la présentation v4 complète »',
    cA.length === 1 && cB.length === 1 && cA[0].cle === cB[0].cle && cA[0].cle === 'livrable:expose-article-ia:presentation',
    JSON.stringify({ cA, cB }));

  const cTP3 = clesLivrable({ projectId: 'etudes-m2', livrable: 'TP3 MATLAB' });
  const cTP4 = clesLivrable({ projectId: 'etudes-m2', livrable: 'TP4 MATLAB' });
  check('Deux livrables distincts (TP3 vs TP4) produisent des clés distinctes',
    cTP3[0].cle !== cTP4[0].cle, JSON.stringify({ cTP3, cTP4 }));

  // Base, horloge contrôlée et orchestration
  const db = openDb(join(dir, 'pilote-unique.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS rappels (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, project_id TEXT NOT NULL, owner TEXT, quand TEXT NOT NULL, texte TEXT NOT NULL, condition TEXT, de_cote INTEGER DEFAULT 0, cree_le TEXT NOT NULL, fait INTEGER DEFAULT 0)`);
  const planFil = createPlanFil({ db });

  let horloge = Date.now();
  const runner = fauxRunner(db, planFil);
  const O = createOrchestration({
    db, runner,
    getRegles: () => ({ orchestration: { profondeur_max: 4, fils_simultanes: 4 } }),
    maintenant: () => horloge,
    ttlPiloteMs: 30 * 60e3, // 30 min pour tester la libération d'un pilote mort
    dossierEtat: dir,
  });

  // =========================================================================
  // 2. Cas réel expose-article-ia : pilote A (251a8427) puis pilote B (9503577a)
  // =========================================================================
  const etudes = db.createProject({ name: 'Études M2', kind: 'general', niveau: 'edition' });
  const expose = db.createProject({ name: 'expose-article-ia', parent_id: etudes.id, kind: 'general', niveau: 'edition' });
  const filParent73 = db.createThread({ project_id: etudes.id, title: 'Exposé article IA (73e39b31)' });
  const coordExpose03 = db.coordinatorThread(expose.id);

  // Pilote A (« Mener l'exposé v3 » — rôle du fil 251a8427) lancé par 73e39b31 dans expose-article-ia
  const pilA = O.lancer({
    from: etudes.id, th: filParent73.id, cible: expose,
    titre: "Mener l'exposé v3 (251a8427)",
    but: "Produire les diapos de l'exposé v3 sur l'article IA",
    consigne: 'Construis la présentation v3 complète.',
  });
  check('Cas expose-article-ia : Pilote A (251a8427) lancé et inscrit au registre pilotes_actifs',
    runner.running.has(pilA.fil)
    && O.pilotes.lister().some(p => p.fil === pilA.fil && p.cle === `livrable:${expose.id}:presentation`),
    JSON.stringify(O.pilotes.lister()));

  // listerFils expose pilotes_actifs pour qu'un nouveau pilote sache qui pilote quoi
  const vue = O.listerFils(() => true, { projet: expose.id });
  check('listerFils expose pilotes_actifs avec Pilote A',
    Array.isArray(vue.pilotes_actifs) && vue.pilotes_actifs.some(p => p.fil === pilA.fil),
    JSON.stringify(vue.pilotes_actifs));

  // Un autre pilote (coordExpose03 = 032acf78) tente de lancer Pilote B (« Faire la présentation v4 complète », 9503577a)
  let errB = null;
  try {
    O.lancer({
      from: expose.id, th: coordExpose03.id, cible: expose,
      titre: 'Faire la présentation v4 complète (9503577a)',
      but: 'Faire une nouvelle présentation v4 de 33 diapos',
      consigne: 'Crée la présentation v4 complète.',
    });
  } catch (e) { errB = e; }
  check('Cas expose-article-ia : 2e pilote concurrent (9503577a) REFUSÉ (409) en nommant Pilote A',
    errB instanceof O.Refus
    && errB.status === 409
    && errB.pilote_actif?.id === pilA.fil
    && errB.message.includes(pilA.fil)
    && /Mener l'exposé v3/.test(errB.message)
    && /ecrire_a_un_fil/.test(errB.message),
    errB ? `${errB.status} ${errB.message}` : 'AUCUN REFUS');

  // Pilote A lui-même peut lancer un sous-fil de relecture sans conflit et reste titulaire
  const relA = O.lancer({
    from: expose.id, th: pilA.fil, cible: expose,
    titre: 'Relire le plan v3 comme un étudiant',
    consigne: 'Relis la présentation v3.',
  });
  check('Le pilote actif A peut déléguer ses propres sous-tâches et reste le titulaire',
    runner.running.has(relA.fil)
    && O.pilotes.lister().some(p => p.fil === pilA.fil && p.cle === `livrable:${expose.id}:presentation`));

  // Même si Pilote A finit son tour en attendant son sous-fil `relA` encore en cours, A reste ACTIF → B toujours refusé
  runner.tours.get(pilA.fil).finir('J’attends la relecture avant de finaliser.\n\nStatut : PAS FINI');
  await pause(30);
  let errBAttente = null;
  try {
    O.lancer({
      from: etudes.id, th: filParent73.id, cible: expose,
      titre: 'Faire la présentation v4 complète (9503577a)',
      consigne: 'Fais la v4 pendant que la relecture tourne.',
    });
  } catch (e) { errBAttente = e; }
  check('Pilote A en attente de son sous-fil reste actif : lancement concurrent toujours refusé',
    errBAttente instanceof O.Refus && errBAttente.status === 409 && errBAttente.pilote_actif?.id === pilA.fil,
    errBAttente ? errBAttente.message : 'AUCUN REFUS');

  // =========================================================================
  // 3. Passage de main A → B : A retiré du registre, A ne peut plus lancer
  // =========================================================================
  // A passe la main à un nouveau pilote B (9503577a) via lancer_fil (passer_la_main: true)
  const pilB = O.lancer({
    from: expose.id, th: pilA.fil, cible: expose,
    titre: 'Piloter la présentation v4 (9503577a)',
    but: 'Reprendre le pilotage de la présentation',
    consigne: 'Je te passe la main sur la présentation.',
    passer_la_main: true,
  });
  const regApresPassage = O.pilotes.lister();
  check('Passage de main A → B : B devient pilote actif et A est retiré du registre (ancien = A)',
    runner.running.has(pilB.fil)
    && !regApresPassage.some(p => p.fil === pilA.fil)
    && regApresPassage.some(p => p.fil === pilB.fil && p.ancien === pilA.fil),
    JSON.stringify(regApresPassage));

  // A (ancien pilote) tente de lancer un nouveau travail sur ce livrable → REFUSÉ !
  let errApresPassage = null;
  try {
    O.lancer({
      from: expose.id, th: pilA.fil, cible: expose,
      titre: 'Refaire les diapos v3 bis',
      consigne: 'Je continue quand même la v3.',
    });
  } catch (e) { errApresPassage = e; }
  check('Après passage de main A → B : A ne peut plus lancer sur ce livrable (refus 409 nommant B)',
    errApresPassage instanceof O.Refus
    && errApresPassage.status === 409
    && errApresPassage.raison === 'passage_de_main_cede'
    && errApresPassage.pilote_actif?.id === pilB.fil
    && errApresPassage.message.includes(pilB.fil)
    && /passé la main/.test(errApresPassage.message),
    errApresPassage ? `${errApresPassage.raison}: ${errApresPassage.message}` : 'AUCUN REFUS');

  // Même un lancement générique par A dans expose-article-ia est refusé tant que B est actif
  let errAGenerique = null;
  try {
    O.lancer({
      from: expose.id, th: pilA.fil, cible: expose,
      titre: 'Préparer les notes de l’oral',
      consigne: 'Écris les notes.',
    });
  } catch (e) { errAGenerique = e; }
  check('Après passage de main A → B : A ne peut plus lancer de travail concurrent dans le projet cédé',
    errAGenerique instanceof O.Refus && errAGenerique.status === 409 && errAGenerique.pilote_actif?.id === pilB.fil,
    errAGenerique ? errAGenerique.message : 'AUCUN REFUS');

  // B (nouveau pilote actif) peut déléguer normalement
  const sousFilB = O.lancer({
    from: expose.id, th: pilB.fil, cible: expose,
    titre: 'Vérifier les citations de la présentation',
    consigne: 'Vérifie les références.',
  });
  check('Le nouveau pilote B peut déléguer librement ses propres sous-tâches', runner.running.has(sousFilB.fil));

  // Terminons les sous-fils accessoires avant les tests de libération
  runner.tours.get(relA.fil)?.finir('Relecture finie.');
  runner.tours.get(sousFilB.fil)?.finir('Citations vérifiées.');
  await pause(40);

  // =========================================================================
  // 4. Libération : pilote arrêté, fini, ou mort
  // =========================================================================
  // 4a. Pilote B ARRÊTÉ → sa place est immédiatement libérée → Pilote C peut prendre la main
  O.arreterFil(pilB.fil, { par: 'L’utilisateur', raison: 'arrêt test' });
  await pause(30);
  check('Pilote arrêté : place libérée immédiatement dans le registre',
    !O.pilotes.lister().some(p => p.fil === pilB.fil), JSON.stringify(O.pilotes.lister()));

  const pilC = O.lancer({
    from: expose.id, th: coordExpose03.id, cible: expose,
    titre: 'Finaliser la présentation v5',
    consigne: 'Finalise les diapos.',
    pilote: true,
  });
  check('Après arrêt de B : un nouveau pilote C peut lancer sur le même livrable et projet',
    runner.running.has(pilC.fil)
    && O.pilotes.lister().some(p => p.fil === pilC.fil && p.portee === 'projet')
    && O.pilotes.lister().some(p => p.fil === pilC.fil && p.cle === `livrable:${expose.id}:presentation`),
    JSON.stringify(O.pilotes.lister()));

  // 4b. Pilote C FINI → place libérée automatiquement → Pilote D peut reprendre
  runner.tours.get(pilC.fil).finir('Présentation v5 prête.\n\nStatut : TERMINÉ');
  await pause(40);
  check('Pilote fini : place libérée automatiquement dans le registre',
    !O.pilotes.lister().some(p => p.fil === pilC.fil), JSON.stringify(O.pilotes.lister()));

  const pilD = O.lancer({
    from: expose.id, th: coordExpose03.id, cible: expose,
    titre: 'Reprendre l’exposé pour soutenance',
    consigne: 'Adapte les diapos.',
  });
  // Donne un plan inachevé à pilD puis le laisse au repos (PAS FINI) : actif avant TTL, mort après TTL
  planFil.remplacer(pilD.fil, [{ texte: 'Étape 1', etat: 'fait' }, { texte: 'Étape 2', etat: 'a_faire' }]);
  runner.tours.get(pilD.fil).finir('Étape 1 faite.\n\nStatut : PAS FINI');
  await pause(30);
  check('Pilote D au repos avec plan inachevé récent reste actif (bloque un concurrent)',
    O.pilotes.estPiloteActif(pilD.fil) === true);

  // Avance l'horloge au-delà de ttlPiloteMs (35 min > 30 min) → pilote D considéré MORT → place libérée !
  horloge += 35 * 60e3;
  const pilE = O.lancer({
    from: etudes.id, th: filParent73.id, cible: expose,
    titre: 'Reprendre la présentation après abandon',
    consigne: 'Prends le relais.',
  });
  check('Pilote mort (inactif au-delà du TTL) libère sa place : un nouveau pilote E peut lancer',
    runner.running.has(pilE.fil)
    && !O.pilotes.lister().some(p => p.fil === pilD.fil)
    && O.pilotes.lister().some(p => p.fil === pilE.fil),
    JSON.stringify(O.pilotes.lister()));

  // 5. Passage de main direct via orchestration.passerLaMain (sans sous-fil en cours)
  const cibleF = db.createThread({ project_id: expose.id, title: 'Pilote F (direct)' });
  runner.running.set(cibleF.id, true);
  const tr = O.passerLaMain(pilE.fil, cibleF.id, { cibleProjet: expose.id, texte: 'Je te passe la main sur la présentation.' });
  check('orchestration.passerLaMain transfère la place même sans sous-fil en cours',
    tr.transferes.length >= 1 && O.pilotes.lister().some(p => p.fil === cibleF.id && p.ancien === pilE.fil),
    JSON.stringify({ tr, reg: O.pilotes.lister() }));

  let errE = null;
  try {
    O.lancer({ from: expose.id, th: pilE.fil, cible: expose, titre: 'Relancer les diapos', consigne: 'x' });
  } catch (e) { errE = e; }
  check('Après orchestration.passerLaMain(E → F) : E ne peut plus lancer',
    errE instanceof O.Refus && errE.status === 409 && errE.pilote_actif?.id === cibleF.id,
    errE ? errE.message : 'AUCUN REFUS');

  // 6. Non-régression : deux livrables différents en parallèle dans le même projet passent sans blocage
  const lab = db.createProject({ name: 'TPs M2', kind: 'general', niveau: 'edition' });
  const coordLab = db.coordinatorThread(lab.id);
  const tp3 = O.lancer({ from: lab.id, th: coordLab.id, cible: lab, titre: 'Rédiger TP3', livrable: 'TP3 MATLAB', consigne: 'Fais le TP3.' });
  const tp4 = O.lancer({ from: lab.id, th: coordLab.id, cible: lab, titre: 'Rédiger TP4', livrable: 'TP4 MATLAB', consigne: 'Fais le TP4.' });
  check('Non-régression : deux livrables distincts (TP3 et TP4) tournent en parallèle sans blocage',
    runner.running.has(tp3.fil) && runner.running.has(tp4.fil));

  runner.tours.get(tp3.fil)?.finir('ok');
  runner.tours.get(tp4.fil)?.finir('ok');
  runner.tours.get(pilE.fil)?.finir('ok');
  runner.running.delete(cibleF.id);
  await pause(30);
} catch (e) {
  ko++;
  console.error('ERREUR', e?.stack || e);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\nPilote unique (fiche 10) : ${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
}
