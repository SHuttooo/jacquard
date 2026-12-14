// Non-régression : un Pilote ne s'arrête plus tant que son plan n'est pas fini (fiche 4395978fc337).
// Couvre (exigences de la fiche) :
//  1. Plan ouvert, zéro fil, aucun rappel, une carte ancienne ouverte → réveillé avec « Étape suivante du plan : … »
//     après 5 min ; pas avant (délai) ; le plan d'un Pilote n'est plus vidé en fin de tour (cloreTour).
//  2. Pilote en pause demandée par l’utilisateur (pause, « stop ») → pas réveillé.
//  3. Pilote qui attend la réponse de l’utilisateur (question en fin de réponse) → UNE seule relance douce.
//  4. 3 réveils sans progrès → pause signalée dans le fil, plus de 4e réveil ; un progrès (étape cochée) relance la boucle.
//  5. 2 sous-fils en attente d'un rappel + une étape sans dépendance → réveil immédiat « Tâches faisables maintenant ».
//  6. 2 sous-fils en attente d'un rappel + toutes les étapes restantes en attente → rien avant le rappel.
//  7. Résumé du contexte (fin de compaction), plan ouvert, zéro fil → réveillé avec l'étape suivante.
//  8. plan_du_fil garde le champ « attend » ; « (attend: poste) » dans le texte est lu.
// Troisième passe (relecture croisée) : T1 directeur sous-orchestrateur ; T2 objectif ouvert sans plan ; T3 « j'attends ton
// accord » sans « ? » ; T4 vieille carte + rappels ; T5 décocher / archiver ≠ progrès ; T6 arreter() coupe la veille ;
// T7 « Reprendre » relance ; T8 commentaires sans donnée privée ; T9 pause levée quand le plan est fini ; T10 progrès après
// la relance douce → réveil ordinaire.
// Usage : node --no-warnings scripts/test-veille-pilote.mjs
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-veille-pilote-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createPlanFil, normaliser } = await imp('plan-fil.mjs');
const { initReveils } = await imp('reveils.mjs');
const { createFileMessages } = await imp('file-messages.mjs');
const { createChienDeGarde } = await imp('chien-de-garde.mjs');
const { createOrchestration } = await imp('orchestration.mjs');
const veille = await imp('veille-pilote.mjs').catch(() => ({}));

let chienGlobal = null;
try {
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'v.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  initReveils(db);
  const bus = new EventEmitter();
  const tours = [];
  const runner = {
    bus, running: new Map(), signesDeVie: new Map(), outilsEnCours: new Map(),
    emit: ev => bus.emit('ev', ev), logActivity: () => {}, stop: () => {}, clearQueue: () => {}, ajouterGardeArret: () => {},
    echec: false,
    runTurn: async ({ thread, author, text }) => { if (runner.echec) throw new Error('lancement impossible'); tours.push({ fil: thread.id, author, text }); return { message: { content: 'ok' } }; },
    runTask: () => {}, tachesActives: () => ({ actives: [], file: [] }), relancerFile: () => true,
  };
  const planFil = createPlanFil({ db });
  runner.planFil = planFil;
  createFileMessages({ db, emit: () => {} });
  const orchestration = createOrchestration({ db, runner, getRegles: () => ({}), dossierEtat: process.env.JACQUARD_TEST_DIR });
  let horloge = Date.now();
  const externeDe = new Map(); // travail hors plan par projet (fiches Évolution ouvertes, places libres)
  const minuteurs = [], annules = [];
  const chien = createChienDeGarde({ db, runner, orchestration, planFil, reglages: () => ({ max_par_passage: 20 }), maintenant: () => horloge,
    ouvrirDemande: (cle, o) => db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(cle, o.type, o.project_id, o.thread_id, o.titre, new Date(horloge).toISOString()),
    planifier: (f, ms) => { const h = { f, ms }; minuteurs.push(h); return h; }, annuler: m => annules.push(m),
    travailExterne: t => externeDe.get(t.project_id) || [] });
  chienGlobal = chien;
  const de = id => tours.filter(x => x.fil === id);
  const PLAN = [
    { texte: 'Corriger le plantage du lot 76', etat: 'fait' },
    { texte: 'Recompiler le lot 76', etat: 'non_fait' },
    { texte: 'Prendre les 11 captures du lot 75', etat: 'non_fait' },
    { texte: 'Partie à deux, vidéo et son', etat: 'non_fait' },
  ];
  let k = 0;
  function nouveauPilote(plan = PLAN, reponse = 'Le développeur a corrigé le plantage du lot 76. Le gardien recompilera ensuite.') {
    const p = db.createProject({ name: `Jeu essai ${++k}`, niveau: 'edition' }); // sous-projet de Jacquard → son coordinateur est un Pilote
    const t = db.createThread({ project_id: p.id, title: `Pilote · Jeu essai ${k}`, kind: 'coordinateur' });
    db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: 'Fais avancer le jeu jusqu’au lot 77.' });
    db.addMessage({ thread_id: t.id, role: 'assistant', author: 'claude', content: reponse });
    planFil.remplacer(t.id, plan, 'plan_du_fil');
    return t;
  }
  function sousFil(parent, titre) {
    const c = db.createThread({ project_id: parent.project_id, title: titre });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, c.id);
    db.addMessage({ thread_id: c.id, role: 'user', author: 'jacquard', content: titre });
    db.addMessage({ thread_id: c.id, role: 'assistant', author: 'claude', content: `${titre} : en attente, rappel programmé.\n\nStatut : PAS FINI` });
    return c;
  }
  const rappel = (t, minutes) => db.raw.prepare(`INSERT INTO rappels(thread_id, texte, quand, fait, created_at) VALUES (?, ?, ?, 0, ?)`)
    .run(t.id, 'reprendre', new Date(horloge + minutes * 60e3).toISOString(), new Date(horloge).toISOString());

  const porte = nouveauPilote();
  db.addMessage({ thread_id: porte.id, role: 'assistant', author: 'verificateur', content: 'Vérification à la porte', meta: { verdict: { a_la_porte: true } } });
  const datePorte = horloge + 120000;
  for (let passage = 1; passage <= 2; passage++) {
    const decision = chien.examinerPilote(porte, { now: datePorte });
    check('À la porte : la veille refuse le réveil ' + passage, decision.action === 'rien' && /porte/.test(decision.raison), decision);
  }


  db.addMessage({ thread_id: porte.id, role: 'assistant', author: 'verificateur', content: 'Un correctif manque aussi.', meta: { verdict: { manque: ['Docker absent dans le bac', 'corriger le calcul'] } } });
  check('Le verdict mixte suivant permet de nouveau le réveil', chien.examinerPilote(porte, { now: datePorte }).action !== 'rien');
  // ---------------------------------------------------------------- 8. attend (champ et texte)
  const n8 = normaliser([{ texte: 'Captures', etat: 'a_faire', attend: 'poste' }, { texte: 'Contrat 76B', attend: 'rien' }]);
  check('plan_du_fil garde le champ « attend » (« rien » compris)', n8[0].attend === 'poste' && n8[1].attend === 'rien', JSON.stringify(n8));
  check('L4 : « attend: rien » l’emporte sur un « (attend: poste) » resté dans le texte', veille.attenteEtape?.({ texte: 'Captures (attend: poste)', etat: 'a_faire', attend: 'rien' }) === 'rien');
  check('« (attend: images) » dans le texte est lu', veille.attenteEtape?.({ texte: 'Vues Tripo de J54 (attend: images)', etat: 'a_faire' }) === 'images');

  // ---------------------------------------------------------------- 1. Arrêt P-047 : plan ouvert, zéro fil, aucun rappel, carte ancienne ouverte
  const A = nouveauPilote();
  db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, 'question', ?, ?, ?, ?)`).run('carte-ancienne', A.project_id, A.id, 'Quelle option garder pour la reconnexion ?', new Date(horloge).toISOString());
  horloge += 1 * 60e3;
  chien.passage();
  check('P-047 : pas de réveil avant le délai (1 min, délai 1 min 30)', de(A.id).length === 0, JSON.stringify(de(A.id)));
  horloge += 1 * 60e3;
  chien.passage();
  check('P-047 : plan ouvert, zéro fil, aucun rappel → Pilote réveillé', de(A.id).length === 1, JSON.stringify(de(A.id)));
  check('P-047 : le réveil donne l’étape suivante du plan', /^Étape suivante du plan : « Recompiler le lot 76 » \(2\/4\)/.test(de(A.id)[0]?.text || ''), de(A.id)[0]?.text);
  // Le plan d'un Pilote reste sa feuille de route en fin de tour (sinon plus d'étape « à faire » à lire).
  const A2 = nouveauPilote([{ texte: 'Lire', etat: 'fait' }, { texte: 'Lancer le gardien', etat: 'en_cours' }, { texte: 'Captures', etat: 'a_faire' }]);
  planFil.cloreTour(A2.id, { attend: false, pilote: true });
  const p2 = planFil.lire(A2.id);
  check('Fin de tour d’un Pilote : étapes gardées « à faire », plan non vidé', p2 && p2.items[1].etat === 'a_faire' && p2.items[2].etat === 'a_faire', JSON.stringify(p2?.items));
  planFil.remplacer(A2.id, [{ texte: 'Clos', etat: 'fait' }], 'plan_du_fil');

  // ---------------------------------------------------------------- 2. Pause demandée par l’utilisateur
  const B = nouveauPilote();
  db.raw.prepare(`UPDATE threads SET etat = 'pause' WHERE id = ?`).run(B.id);
  const B2 = nouveauPilote();
  db.addMessage({ thread_id: B2.id, role: 'user', author: 'proprio', content: 'stop' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Pilote en pause demandée par l’utilisateur → pas réveillé', de(B.id).length === 0, JSON.stringify(de(B.id)));
  check('Pilote arrêté par « stop » → pas réveillé', de(B2.id).length === 0, JSON.stringify(de(B2.id)));

  // ---------------------------------------------------------------- 3. Attend une réponse de l’utilisateur : une seule relance douce
  const Q = nouveauPilote(PLAN, 'Deux options pour la reconnexion. Je recommande que seul l’absent revienne. Tu valides ?');
  horloge += 10 * 60e3;
  chien.passage();
  check('Attend l’utilisateur (question) → une relance douce', de(Q.id).length === 1 && /^Point d’étape : tu attends la réponse de l’utilisateur/.test(de(Q.id)[0]?.text || ''), JSON.stringify(de(Q.id)));
  db.addMessage({ thread_id: Q.id, role: 'assistant', author: 'claude', content: 'J’attends ta réponse sur la reconnexion : tu valides ?' });
  for (let i = 0; i < 3; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('Attend l’utilisateur → jamais une 2e relance (pas de boucle)', de(Q.id).length === 1, JSON.stringify(de(Q.id).map(x => x.text.slice(0, 40))));

  // ---------------------------------------------------------------- 4. 3 réveils sans progrès → pause signalée
  for (let i = 0; i < 4; i++) { horloge += 10 * 60e3; chien.passage(); }
  const pause = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'evenement' AND meta LIKE '%pause_veille_pilote%'`).all(A.id);
  check('3 réveils sans progrès → plus de 4e réveil', de(A.id).length === 3, `réveils=${de(A.id).length}`);
  check('3 réveils sans progrès → pause signalée dans le fil', pause.length === 1 && /Pause de la boucle du Pilote/.test(pause[0].content), JSON.stringify(pause));
  const carte = db.raw.prepare(`SELECT cle, type, statut FROM demandes WHERE cle LIKE ?`).all(`pause:${A.id}:chien%`);
  check('3 réveils sans progrès → carte « Reprendre » ouverte', carte.length === 1 && carte[0].type === 'pause' && carte[0].statut === 'ouverte', JSON.stringify(carte));
  // Progrès (étape cochée) : la boucle repart.
  planFil.agir(A.id, { action: 'etape', numero: 2, etat: 'fait' });
  horloge += 10 * 60e3; chien.passage();
  check('Progrès (étape cochée) → la boucle repart sur l’étape suivante', de(A.id).length === 4 && /« Prendre les 11 captures du lot 75 »/.test(de(A.id)[3]?.text || ''), de(A.id)[3]?.text);

  // ---------------------------------------------------------------- 5. Fils en attente de rappel + étape faisable → réveil immédiat
  const C = nouveauPilote([
    { texte: 'Captures du lot 75', etat: 'non_fait', attend: 'poste' },
    { texte: 'Vues Tripo de J54', etat: 'non_fait', attend: 'images' },
    { texte: 'Écrire le contrat du lot 76B', etat: 'non_fait' },
  ]);
  rappel(sousFil(C, 'Gardien du PC'), 30); rappel(sousFil(C, 'Artiste technique'), 60);
  horloge += 60e3; // une minute seulement : « tout de suite »
  chien.passage();
  check('2 fils en attente de rappel + étape sans dépendance → réveil immédiat', de(C.id).length === 1, JSON.stringify(de(C.id)));
  check('Réveil immédiat : « Tâches faisables maintenant » avec l’étape libre seulement', /^Tâches faisables maintenant : « Écrire le contrat du lot 76B » \(3\)\./.test(de(C.id)[0]?.text || ''), de(C.id)[0]?.text);

  // ---------------------------------------------------------------- 6. Fils en attente de rappel, toutes les étapes en attente → rien
  const D = nouveauPilote([
    { texte: 'Captures du lot 75 (attend: poste)', etat: 'non_fait' },
    { texte: 'Vues Tripo de J54', etat: 'non_fait', attend: 'images' },
  ]);
  rappel(sousFil(D, 'Gardien du PC'), 30); rappel(sousFil(D, 'Artiste technique'), 60);
  horloge += 10 * 60e3; chien.passage();
  check('2 fils en attente de rappel, toutes les étapes en attente → aucun réveil avant le rappel', de(D.id).length === 0, JSON.stringify(de(D.id)));

  // ---------------------------------------------------------------- 7. Après un résumé du contexte : la boucle repart
  chien.demarrer(3600e3); // branche la veille sur les événements (comme le serveur) ; arrêté dans le « finally »
  // Lot 3 (09/12) : l'examen d'un Pilote est une échéance en base (« pilote:<fil> », server/ordonnanceur.mjs).
  const ORD = chien.ordonnanceur;
  const ech = id => ORD.prevue(`pilote:${id}`);
  const oublier = () => { for (const e of ORD.liste()) ORD.retirer(e.cle); };
  const tomber = id => { const e = ech(id); if (e) horloge = Math.max(horloge, e.du_le); ORD.passer(); };
  const E = nouveauPilote();
  horloge += 10 * 60e3; // ancien passage déjà fait : seule la fin de compaction le déclenche ici
  oublier();
  runner.emit({ type: 'compaction', thread_id: E.id, project_id: E.project_id, etat: 'fini' });
  check('Fin de compaction d’un Pilote → examen programmé (échéance en base)', !!ech(E.id), JSON.stringify(ORD.liste()));
  tomber(E.id);
  check('Résumé du contexte, plan ouvert, zéro fil → réveillé avec l’étape suivante', de(E.id).length === 1 && /^Étape suivante du plan : « Recompiler le lot 76 »/.test(de(E.id)[0]?.text || ''), JSON.stringify(de(E.id)));
  // Fin de tour d'un sous-fil : le Pilote parent est examiné.
  const F = nouveauPilote();
  const f1 = sousFil(F, 'Développeur');
  oublier();
  runner.emit({ type: 'busy', thread_id: f1.id, project_id: f1.project_id, busy: false });
  check('Fin de tour d’un sous-fil → son Pilote est examiné', !!ech(F.id) && !ech(f1.id), JSON.stringify(ORD.liste()));
  oublier();

  // ================================================================ Seconde passe (remarques des relecteurs)
  const tic = () => new Promise(r => setImmediate(r));
  // R3 : relance douce déjà faite, le Pilote répond SANS point d'interrogation → pas de réveil ordinaire en boucle.
  const Q2 = nouveauPilote(PLAN, 'Deux options pour la reconnexion. Tu valides ?');
  horloge += 10 * 60e3; chien.passage();
  check('R3 : relance douce envoyée', de(Q2.id).length === 1 && /^Point d’étape/.test(de(Q2.id)[0]?.text || ''), JSON.stringify(de(Q2.id)));
  db.addMessage({ thread_id: Q2.id, role: 'assistant', author: 'claude', content: 'J’attends ton accord, rien de plus à faire pour l’instant.' });
  for (let i = 0; i < 3; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('R3 : réponse sans « ? » après la relance douce → pas de réveil ordinaire en boucle', de(Q2.id).length === 1, JSON.stringify(de(Q2.id).map(x => x.text.slice(0, 40))));
  // R2 : tâche bloquée / en attente d'accord, toutes les étapes restantes sans réveil utile → relance douce, pas réveil ordinaire.
  const TB = nouveauPilote([{ texte: 'Valider le lot 76', etat: 'non_fait', attend: 'poste' }, { texte: 'Captures', etat: 'non_fait', attend: 'images' }], 'Le lot est prêt côté code.');
  db.raw.prepare(`INSERT INTO tasks(project_id, thread_id, titre, consigne, etat, created_at, updated_at) VALUES (?, ?, 'Accord', 'x', 'attend_accord', ?, ?)`).run(TB.project_id, TB.id, new Date(horloge).toISOString(), new Date(horloge).toISOString());
  horloge += 10 * 60e3; chien.passage();
  check('R2 : tâche en attente d’accord → relance douce (pas de réveil ordinaire)', de(TB.id).length === 1 && /^Point d’étape/.test(de(TB.id)[0]?.text || ''), JSON.stringify(de(TB.id)));
  for (let i = 0; i < 2; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('R2 : tâche en attente d’accord → une seule relance', de(TB.id).length === 1, JSON.stringify(de(TB.id).map(x => x.text.slice(0, 40))));
  // R4 : un lancement qui échoue (rejet asynchrone) ne compte pas et ne consomme pas la relance douce.
  const Q4 = nouveauPilote(PLAN, 'Deux options. Tu valides ?');
  runner.echec = true;
  horloge += 10 * 60e3; chien.passage(); await tic(); await tic();
  runner.echec = false;
  horloge += 10 * 60e3; chien.passage();
  check('R4 : lancement en échec → la relance douce reste due et part ensuite', de(Q4.id).length === 1 && /^Point d’étape/.test(de(Q4.id)[0]?.text || ''), JSON.stringify(de(Q4.id)));
  const Q5 = nouveauPilote();
  runner.echec = true;
  for (let i = 0; i < 4; i++) { horloge += 10 * 60e3; chien.passage(); await tic(); await tic(); }
  runner.echec = false;
  const pauseQ5 = db.raw.prepare(`SELECT 1 x FROM messages WHERE thread_id = ? AND meta LIKE '%pause_veille_pilote%'`).all(Q5.id);
  check('R4 : 4 lancements en échec → pas de pause « sans progrès » (aucun tour exécuté)', pauseQ5.length === 0, JSON.stringify(pauseQ5));
  // R5 : un minuteur armé ne réveille pas après la coupure du chien de garde.
  const M = nouveauPilote();
  horloge += 10 * 60e3; oublier();
  runner.emit({ type: 'compaction', thread_id: M.id, project_id: M.project_id, etat: 'fini' });
  chien.regler({ actif: false });
  tomber(M.id);
  check('R5 : chien de garde coupé → l’échéance déjà prévue ne réveille pas', de(M.id).length === 0, JSON.stringify(de(M.id)));
  chien.regler({ actif: true });
  // R8 : Pilote sans travail restant : un blocage ordinaire figé est levé.
  const Z = nouveauPilote([{ texte: 'Tout', etat: 'fait' }], 'Fini.');
  db.raw.prepare(`INSERT INTO chien_fils(cle, thread_id, relances, bloque_raison, bloque_detail) VALUES (?, ?, 2, 'sans_progres', 'vieux blocage')`).run(`fil:${Z.id}`, Z.id);
  horloge += 10 * 60e3; chien.passage();
  const lz = db.raw.prepare(`SELECT bloque_raison, relances FROM chien_fils WHERE cle = ?`).get(`fil:${Z.id}`);
  check('R8 : Pilote sans travail ordinaire → blocage figé levé', lz && !lz.bloque_raison && !lz.relances, JSON.stringify(lz));
  // R9 : une ancienne carte ouverte ne transforme pas l'étape en cours d'un Pilote en « attend l’utilisateur ».
  const Y = nouveauPilote([{ texte: 'Lire', etat: 'fait' }, { texte: 'Compiler', etat: 'en_cours' }, { texte: 'Captures', etat: 'a_faire' }]);
  planFil.cloreTour(Y.id, { attend: true, pilote: true });
  const py = planFil.lire(Y.id);
  check('R9 : carte ouverte en fin de tour → étape du Pilote « à faire », pas « attend »', py?.items[1].etat === 'a_faire' && veille.attenteEtape?.(py.items[1]) === 'rien', JSON.stringify(py?.items));

  // ================================================================ Troisième passe (relecture croisée du lot 29)
  const pausesDe = id => db.raw.prepare(`SELECT 1 x FROM messages WHERE thread_id = ? AND meta LIKE '%pause_veille_pilote%'`).all(id).length;
  // T1 (E4) : un directeur sous-orchestrateur (fil lancé avec un rôle qui délègue) est veillé lui-même, pas son Pilote.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS roles_fils (thread_id TEXT PRIMARY KEY, role TEXT NOT NULL, cree_le TEXT NOT NULL)`);
  const P1 = nouveauPilote([{ texte: 'Confier le jeu au directeur', etat: 'fait' }], 'Le directeur s’en charge.');
  const DIR = db.createThread({ project_id: P1.project_id, title: 'Directeur du jeu' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(P1.id, DIR.id);
  db.raw.prepare(`INSERT INTO roles_fils(thread_id, role, cree_le) VALUES (?, 'directeur-jeu', ?)`).run(DIR.id, new Date().toISOString());
  db.addMessage({ thread_id: DIR.id, role: 'user', author: 'jacquard', content: 'Mène les lots 76 et 77.' });
  db.addMessage({ thread_id: DIR.id, role: 'assistant', author: 'claude', content: 'Le contrat du lot 76 est écrit.' });
  planFil.remplacer(DIR.id, [{ texte: 'Contrat du lot 76', etat: 'fait' }, { texte: 'Lancer le développeur sur le lot 76', etat: 'a_faire' }], 'plan_du_fil');
  check('T1 : le directeur sous-orchestrateur est reconnu comme un Pilote', veille.estPilote?.(db, db.getThread(DIR.id)) === true);
  horloge += 10 * 60e3; chien.passage();
  check('T1 : directeur au repos, plan ouvert, zéro fil → c’est lui qui est réveillé', de(DIR.id).length === 1 && /^Étape suivante du plan : « Lancer le développeur sur le lot 76 »/.test(de(DIR.id)[0]?.text || ''), JSON.stringify(de(DIR.id)));
  check('T1 : le Pilote parent (plan fini) n’est pas réveillé à sa place', de(P1.id).length === 0, JSON.stringify(de(P1.id)));
  const DIR2 = db.createThread({ project_id: P1.project_id, title: 'Directeur fini' });
  db.raw.prepare(`INSERT INTO roles_fils(thread_id, role, cree_le) VALUES (?, 'orchestrateur', ?)`).run(DIR2.id, new Date().toISOString());
  db.addMessage({ thread_id: DIR2.id, role: 'assistant', author: 'claude', content: 'Tout est livré.\n\nStatut : FINI' });
  planFil.remplacer(DIR2.id, [{ texte: 'Reste noté', etat: 'a_faire' }], 'plan_du_fil');
  horloge += 10 * 60e3; chien.passage();
  check('T1 : directeur qui a rendu son compte rendu (« Statut : FINI ») → pas réveillé', de(DIR2.id).length === 0, JSON.stringify(de(DIR2.id)));

  // T2 (E5) : objectif suivi encore ouvert, plan vide ou fini → réveil sur le jalon suivant ; objectif atteint → rien.
  db.raw.exec(`CREATE TABLE IF NOT EXISTS objectifs (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE, titre TEXT NOT NULL, pourquoi TEXT, echeance TEXT, etat TEXT NOT NULL DEFAULT 'actif',
    project_id TEXT, thread_id TEXT, niveau TEXT NOT NULL DEFAULT 'N2', cree_le TEXT NOT NULL, maj_le TEXT NOT NULL, plan TEXT, plan_statut TEXT NOT NULL DEFAULT 'aucun', plan_version INTEGER NOT NULL DEFAULT 0, plan_attente INTEGER)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS objectif_jalons (id INTEGER PRIMARY KEY AUTOINCREMENT, objectif_id INTEGER NOT NULL, ordre INTEGER NOT NULL DEFAULT 0, titre TEXT NOT NULL, echeance TEXT, critere TEXT NOT NULL,
    etat TEXT NOT NULL DEFAULT 'ouvert', preuve TEXT, atteint_le TEXT, cree_le TEXT NOT NULL)`);
  const G = nouveauPilote([{ texte: 'Premier jalon', etat: 'fait' }], 'Premier jalon atteint.');
  const iso0 = new Date().toISOString();
  const og = db.raw.prepare(`INSERT INTO objectifs(titre, etat, project_id, thread_id, cree_le, maj_le) VALUES ('Sortir la démo jouable', 'actif', ?, ?, ?, ?)`).run(G.project_id, G.id, iso0, iso0).lastInsertRowid;
  db.raw.prepare(`INSERT INTO objectif_jalons(objectif_id, ordre, titre, critere, etat, cree_le) VALUES (?, 1, 'Premier jalon', 'x', 'atteint', ?), (?, 2, 'Partie à deux sans plantage', 'x', 'ouvert', ?)`).run(og, iso0, og, iso0);
  const G2 = nouveauPilote([{ texte: 'Tout', etat: 'fait' }], 'Fini.');
  db.raw.prepare(`INSERT INTO objectifs(titre, etat, project_id, thread_id, cree_le, maj_le) VALUES ('But atteint', 'atteint', ?, ?, ?, ?)`).run(G2.project_id, G2.id, iso0, iso0);
  horloge += 10 * 60e3; chien.passage();
  check('T2 : objectif ouvert sans plan inachevé → réveil sur le jalon suivant', de(G.id).length === 1 && /^Objectif encore ouvert, étape suivante : « Partie à deux sans plantage \(objectif « Sortir la démo jouable/.test(de(G.id)[0]?.text || ''), de(G.id)[0]?.text);
  check('T2 : objectif atteint, plan fini → pas de réveil', de(G2.id).length === 0, JSON.stringify(de(G2.id)));

  // T3 (E2) : « J’attends ton accord » sans « ? », sans carte ni étape marquée → UNE relance douce, puis rien.
  const W = nouveauPilote(PLAN, 'Le lot 77 est prêt à partir. J’attends ton accord pour lancer le développeur.');
  for (let i = 0; i < 4; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('T3 : « j’attends ton accord » sans « ? » → une seule relance, et c’est la douce', de(W.id).length === 1 && /^Point d’étape : tu attends la réponse de l’utilisateur/.test(de(W.id)[0]?.text || ''), JSON.stringify(de(W.id).map(x => x.text.slice(0, 50))));
  check('T3 : phrases d’attente reconnues, pas les autres', veille.attendUtilisateurTexte?.('Je reste en attente de ta validation.') && veille.attendUtilisateurTexte?.('Dis-moi si on garde la caméra fixe.')
    && !veille.attendUtilisateurTexte?.('Le gardien attend la fin de la compilation.') && !veille.attendUtilisateurTexte?.('Lot 76 recompilé.'));

  // T4 (E6) : vieille carte ouverte + toutes les étapes en attente d'un rappel déjà programmé → aucun réveil (même pas doux).
  const VC = nouveauPilote([{ texte: 'Captures du lot 75', etat: 'a_faire', attend: 'poste' }, { texte: 'Vues Tripo', etat: 'a_faire', attend: 'images' }], 'Les deux fils attendent leur rappel.');
  db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, 'question', ?, ?, 'Ancienne question', ?)`).run(`vieille:${VC.id}`, VC.project_id, VC.id, new Date(horloge - 86400e3).toISOString());
  rappel(sousFil(VC, 'Gardien du PC'), 120); rappel(sousFil(VC, 'Artiste'), 180);
  for (let i = 0; i < 3; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('T4 : vieille carte + étapes qui attendent un rappel programmé → aucun réveil', de(VC.id).length === 0, JSON.stringify(de(VC.id).map(x => x.text.slice(0, 50))));

  // T5 (E3) : décocher une étape ou archiver un sous-fil n'est pas un progrès (ni compteur remis à zéro, ni pause levée).
  const U = nouveauPilote([{ texte: 'Corriger', etat: 'fait' }, { texte: 'Recompiler', etat: 'a_faire' }, { texte: 'Captures', etat: 'a_faire' }], 'Correction faite.');
  const uf = sousFil(U, 'Développeur (fini)');
  db.addMessage({ thread_id: uf.id, role: 'assistant', author: 'claude', content: 'Fait.\n\nStatut : FINI' });
  horloge += 10 * 60e3; chien.passage(); horloge += 10 * 60e3; chien.passage();
  check('T5 : deux réveils sans progrès', de(U.id).length === 2, `réveils=${de(U.id).length}`);
  planFil.agir(U.id, { action: 'etape', numero: 1, etat: 'a_faire' }); // décochée
  db.raw.prepare(`UPDATE threads SET archive = 1 WHERE id = ?`).run(uf.id); // sous-fil archivé
  horloge += 10 * 60e3; chien.passage(); horloge += 10 * 60e3; chien.passage();
  check('T5 : décocher + archiver ne remettent pas le compteur à zéro (3 réveils puis pause)', de(U.id).length === 3 && pausesDe(U.id) === 1, `réveils=${de(U.id).length} pauses=${pausesDe(U.id)}`);
  planFil.agir(U.id, { action: 'etape', numero: 2, etat: 'a_faire' });
  horloge += 10 * 60e3; chien.passage();
  check('T5 : décocher pendant la pause ne la lève pas', de(U.id).length === 3, `réveils=${de(U.id).length}`);

  // T7 : la carte de pause porte le fil (bouton « Reprendre » de l'interface : type pause + thread_id) et « Reprendre » relance la boucle.
  const cu = db.raw.prepare(`SELECT id, type, thread_id, statut FROM demandes WHERE cle LIKE ? ORDER BY id DESC LIMIT 1`).get(`pause:${U.id}:chien%`);
  check('T7 : carte de pause liée au Pilote (type pause, thread_id) → bouton « Reprendre »', cu && cu.type === 'pause' && cu.thread_id === U.id && cu.statut === 'ouverte', JSON.stringify(cu));
  horloge += 60e3;
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue', reponse = 'reprendre', repondu_le = ? WHERE id = ?`).run(new Date(horloge).toISOString(), cu?.id ?? -1);
  horloge += 10 * 60e3; chien.passage();
  check('T7 : « Reprendre » (carte traitée) → la boucle du Pilote repart', de(U.id).length === 4 && pausesDe(U.id) === 1, `réveils=${de(U.id).length}`);

  // T9 : Pilote en pause sans progrès qui finit ensuite son plan → la pause est levée (pas de blocage figé).
  const FP = nouveauPilote([{ texte: 'A', etat: 'fait' }, { texte: 'B', etat: 'a_faire' }], 'A fait.');
  for (let i = 0; i < 4; i++) { horloge += 10 * 60e3; chien.passage(); }
  const avantFin = db.raw.prepare(`SELECT bloque_raison FROM chien_fils WHERE cle = ?`).get(`pilote:${FP.id}`)?.bloque_raison;
  planFil.agir(FP.id, { action: 'etape', numero: 2, etat: 'fait' });
  horloge += 10 * 60e3; chien.passage();
  const apresFin = db.raw.prepare(`SELECT bloque_raison FROM chien_fils WHERE cle = ?`).get(`pilote:${FP.id}`)?.bloque_raison;
  check('T9 : pause sans progrès puis plan fini → pause levée', avantFin === 'sans_progres' && !apresFin, `avant=${avantFin} après=${apresFin}`);

  // T10 : relance douce, puis le Pilote avance sur une étape indépendante et s'arrête → réveil ordinaire (pas figé jusqu'à l’utilisateur).
  const DP = nouveauPilote([{ texte: 'Choisir la reconnexion', etat: 'a_faire', attend: 'proprio' }, { texte: 'Contrat du lot 76B', etat: 'a_faire' }, { texte: 'Captures du lot 75', etat: 'a_faire' }], 'Deux options pour la reconnexion. Tu valides ?');
  horloge += 10 * 60e3; chien.passage();
  check('T10 : relance douce d’abord', de(DP.id).length === 1 && /^Point d’étape/.test(de(DP.id)[0]?.text || ''), JSON.stringify(de(DP.id)));
  planFil.agir(DP.id, { action: 'etape', numero: 2, etat: 'fait' });
  db.addMessage({ thread_id: DP.id, role: 'assistant', author: 'claude', content: 'Contrat du lot 76B écrit.' });
  horloge += 10 * 60e3; chien.passage();
  check('T10 : progrès après la douce puis arrêt → réveil ordinaire sur l’étape suivante faisable', de(DP.id).length === 2 && /^Étape suivante du plan : « Captures du lot 75 »/.test(de(DP.id)[1]?.text || ''), de(DP.id)[1]?.text);

  // T6 : arreter() coupe aussi la veille : minuteur annulé, plus aucun examen armé par les événements.
  const S = nouveauPilote();
  horloge += 10 * 60e3; oublier(); annules.length = 0;
  runner.emit({ type: 'compaction', thread_id: S.id, project_id: S.project_id, etat: 'fini' });
  const eS = ech(S.id);
  chien.arreter();
  check('T6 : arreter() annule le minuteur (l’échéance, elle, reste en base pour le prochain démarrage)', !!eS && annules.length >= 1 && !!ech(S.id), `annulés=${annules.length}`);
  tomber(S.id);
  check('T6 : après arreter(), l’échéance ne réveille pas', de(S.id).length === 0, JSON.stringify(de(S.id)));
  runner.emit({ type: 'busy', thread_id: S.id, project_id: S.project_id, busy: false });
  check('T6 : après arreter(), un événement « busy » ne prévoit plus rien', !ech(S.id), JSON.stringify(ORD.liste()));

  // ================================================================ Quatrième passe (relecture du lot)
  chien.demarrer(3600e3); // T6 l'a arrêté : rebranche la veille sur les événements
  const isoH = ms => new Date(ms).toISOString();
  // L1 : étapes sans « attend » + tâche en attente d'accord → le Pilote attend l'utilisateur : relance douce, pas réveil ordinaire.
  const L1 = nouveauPilote(PLAN, 'Le lot est prêt côté code.');
  db.raw.prepare(`INSERT INTO tasks(project_id, thread_id, titre, consigne, etat, created_at, updated_at) VALUES (?, ?, 'Accord', 'x', 'attend_accord', ?, ?)`).run(L1.project_id, L1.id, isoH(horloge), isoH(horloge));
  horloge += 10 * 60e3; chien.passage();
  check('L1 : tâche en attente d’accord, étapes sans « attend » → relance douce', de(L1.id).length === 1 && /^Point d’étape/.test(de(L1.id)[0]?.text || ''), JSON.stringify(de(L1.id).map(x => x.text.slice(0, 50))));

  // L2 : un réveil différé perdu (redémarrage) est rattrapé par le passage régulier pour un Pilote au plan ouvert actif ces 7 jours.
  const L2a = nouveauPilote(), L2b = nouveauPilote();
  db.raw.prepare(`UPDATE threads SET updated_at = ? WHERE id = ?`).run(isoH(horloge - 3 * 86400e3), L2a.id);
  db.raw.prepare(`UPDATE threads SET updated_at = ? WHERE id = ?`).run(isoH(horloge - 10 * 86400e3), L2b.id);
  horloge += 10 * 60e3; chien.passage();
  check('L2 : Pilote au plan ouvert, inactif depuis 3 jours → réveillé par le passage', de(L2a.id).length === 1, JSON.stringify(de(L2a.id)));
  check('L2 : Pilote inactif depuis 10 jours → laissé tranquille', de(L2b.id).length === 0, JSON.stringify(de(L2b.id)));

  // L3 : objectif suivi sans plan : un jalon atteint entre deux réveils est un progrès (pas de pause « sans progrès »).
  const L3 = nouveauPilote([{ texte: 'Tout', etat: 'fait' }], 'Plan fini.');
  const iso3 = isoH(horloge);
  const o3 = db.raw.prepare(`INSERT INTO objectifs(titre, etat, project_id, thread_id, cree_le, maj_le) VALUES ('Démo jouable', 'actif', ?, ?, ?, ?)`).run(L3.project_id, L3.id, iso3, iso3).lastInsertRowid;
  for (let i = 1; i <= 4; i++) db.raw.prepare(`INSERT INTO objectif_jalons(objectif_id, ordre, titre, critere, etat, cree_le) VALUES (?, ?, ?, 'x', 'ouvert', ?)`).run(o3, i, `Jalon ${i}`, iso3);
  horloge += 10 * 60e3; chien.passage(); horloge += 10 * 60e3; chien.passage();
  db.raw.prepare(`UPDATE objectif_jalons SET etat = 'atteint', atteint_le = ? WHERE objectif_id = ? AND ordre = 1`).run(isoH(horloge), o3);
  horloge += 10 * 60e3; chien.passage(); horloge += 10 * 60e3; chien.passage();
  check('L3 : jalon atteint entre deux réveils = progrès → 4 réveils, aucune pause', de(L3.id).length === 4 && pausesDe(L3.id) === 0, `réveils=${de(L3.id).length} pauses=${pausesDe(L3.id)}`);

  // L5 : fin de tour du Pilote lui-même : examen trop tôt → réarmé, puis réveil une fois le délai passé.
  const L5 = nouveauPilote();
  db.raw.prepare(`UPDATE messages SET created_at = ? WHERE thread_id = ?`).run(isoH(horloge), L5.id);
  oublier();
  runner.emit({ type: 'busy', thread_id: L5.id, project_id: L5.project_id, busy: false });
  check('L5 : fin de tour du Pilote → examen prévu', !!ech(L5.id), JSON.stringify(ORD.liste()));
  horloge += 30e3; ORD.passer();
  const dans5 = (ech(L5.id)?.du_le ?? 0) - horloge;
  check('L5 : examen trop tôt → pas de réveil, examen reprévu pour la fin du délai', de(L5.id).length === 0 && dans5 > 0 && dans5 <= 1.5 * 60e3 + 1000, `réveils=${de(L5.id).length} ms=${dans5}`);
  tomber(L5.id);
  check('L5 : délai passé → Pilote réveillé sur l’étape suivante', de(L5.id).length === 1 && /^Étape suivante du plan/.test(de(L5.id)[0]?.text || ''), JSON.stringify(de(L5.id)));

  // L8 : un événement plus pressé remplace l'examen armé plus tard ; un plus lointain ne le remplace pas.
  const L8 = nouveauPilote();
  oublier();
  chien.veillerPilote(L8.id, 5 * 60e3);
  const lent = ech(L8.id)?.du_le;
  runner.emit({ type: 'busy', thread_id: L8.id, project_id: L8.project_id, busy: false });
  const presse = ech(L8.id)?.du_le;
  check('L8 : événement plus pressé → l’échéance avance', lent != null && presse < lent, `avant=${lent} après=${presse}`);
  chien.veillerPilote(L8.id, 10 * 60e3);
  check('L8 : examen plus lointain → l’échéance la plus proche est gardée', ech(L8.id)?.du_le === presse, `${ech(L8.id)?.du_le}`);
  check('L8 : une seule échéance pour ce Pilote (jamais deux examens)', ORD.liste().filter(e => e.thread_id === L8.id).length === 1);
  horloge += 10 * 60e3; ORD.passer();
  check('L8 : l’examen réveille le Pilote une seule fois', de(L8.id).length === 1, JSON.stringify(de(L8.id)));

  // Lot 3 (09/12) : Pilote coupé par un redémarrage. L'examen prévu est en base : une NOUVELLE instance du chien de garde
  // (même base, comme au redémarrage) le retrouve et réveille le Pilote dès son démarrage, une seule fois.
  const RC = nouveauPilote();
  oublier();
  chien.veillerPilote(RC.id, 60e3);
  chien.arreter(); // le serveur s'arrête : le minuteur part avec lui
  check('Redémarrage : l’examen du Pilote reste en base', !!ech(RC.id), JSON.stringify(ORD.liste()));
  horloge += 2 * 60e3;
  const chien2 = createChienDeGarde({ db, runner, orchestration, planFil, reglages: () => ({ max_par_passage: 20 }), maintenant: () => horloge,
    planifier: (f, ms) => { const h = { f, ms }; minuteurs.push(h); return h; }, annuler: m => annules.push(m) });
  chien2.demarrer(3600e3);
  check('Redémarrage : le nouveau chien réveille le Pilote coupé dès son démarrage', de(RC.id).length === 1 && /^Étape suivante du plan/.test(de(RC.id)[0]?.text || ''), JSON.stringify(de(RC.id)));
  chien2.ordonnanceur.passer();
  check('Redémarrage : un seul réveil (échéance prise une fois)', de(RC.id).length === 1 && !ech(RC.id), JSON.stringify(de(RC.id)));
  chien2.arreter();
  chien.demarrer(3600e3);

  // T8 : le code de la veille ne contient ni prénom cité, ni citation, ni nom de projet, ni horaire d'incident.
  const src = readFileSync(join(ROOT, 'server', 'veille-pilote.mjs'), 'utf8');
  const commentaires = src.split('\n').filter(x => /^\s*\/\//.test(x)).join('\n');
  check('T8 : commentaires sans citation, nom de projet ni horaire', !/utilisateur/.test(commentaires) && !/Astrolab|«\s*il ne faut|\b\d{1,2}\s*h\s*\d{2}\b|\b\d{1,2}:\d{2}\b|Q151/i.test(commentaires), commentaires.match(/Astrolab|l’utilisateur\s*:|«\s*il ne faut|\b\d{1,2}\s*h\s*\d{2}\b|\b\d{1,2}:\d{2}\b|Q151/i)?.[0]);
  // EG (09/12, Pilote d'Évolution sur ChatGPT Sol) : il coche tout son plan court et finit son tour alors que la file du
  // projet n'est pas vide. Avant : « plan fini ou absent », aucun réveil, relance à la main. Il doit repartir seul en < 2 min.
  {
    const EV = nouveauPilote([{ texte: 'Vérifier la file', etat: 'fait' }, { texte: 'Transmettre les preuves', etat: 'fait' }], 'Les lots 60 et 61 sont en file. Je reprends à chaque retour.');
    db.raw.prepare(`UPDATE messages SET author = 'codex' WHERE thread_id = ? AND role = 'assistant'`).run(EV.id);
    db.raw.prepare(`UPDATE messages SET created_at = ? WHERE thread_id = ?`).run(new Date(horloge).toISOString(), EV.id);
    oublier();
    runner.emit({ type: 'busy', thread_id: EV.id, project_id: EV.project_id, busy: false });
    horloge += 100e3; ORD.passer();
    check('EG boucle : plan coché, file vide → pas de réveil (témoin)', de(EV.id).length === 0, JSON.stringify(de(EV.id)));
    externeDe.set(EV.project_id, ['262 fiche(s) Évolution ouvertes à prendre, 2 place(s) libre(s) pour des lots']);
    runner.emit({ type: 'busy', thread_id: EV.id, project_id: EV.project_id, busy: false });
    const arme = ech(EV.id)?.du_le - horloge;
    horloge += 100e3; ORD.passer();
    check('EG boucle : plan coché mais file non vide → Pilote Codex réveillé seul en moins de 2 min', de(EV.id).length === 1 && (arme >= 0 && arme <= 120e3), `réveils=${de(EV.id).length} arme=${arme}`);
    check('EG boucle : la consigne dit de refaire le plan sur ce qui reste', /^Travail encore ouvert dans le projet : « 262 fiche/.test(de(EV.id)[0]?.text || ''), de(EV.id)[0]?.text);
    externeDe.delete(EV.project_id);
  }
  // Le moteur importe la veille sans conflit de nom (difficulte.mjs exporte aussi un estPilote, de signature différente).
  const charge = await imp('runner.mjs').then(() => true, e => e.message);
  check('runner.mjs se charge avec la veille des Pilotes', charge === true, charge);
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack);
} finally {
  try { chienGlobal?.arreter(); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
