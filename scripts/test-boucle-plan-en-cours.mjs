// Non-régression : boucle de relances sur un plan resté « en cours » (fiches 37ddcdc1ae42 et 2ec55b7e1f29).
// Couvre :
//  1. Fil terminé (résumé « Statut : TERMINÉ », « Statut : FINI », meta.fin.statut = termine, resolu_le) avec étape en_cours : jamais relancé ;
//     contrôle négatif : une étape faite en cours de route ou « Statut : PAS FINI » / preuve refusée continue d'être relancée.
//  2. Plafond strict de relances sans progrès puis passage en bloqué :
//     - au plus relances_max relances puis bloqué + sortie de en_cours ;
//     - après « Reprendre » puis 2e blocage sans progrès : pas de boucle 3 relances / 1 pause (nouvelle carte, ancienne carte « repondue » ignorée) ;
//     - réécrire le plan sans augmenter le nombre d'étapes faites ne remet pas le compteur à zéro.
//  3. Arrêt par « stop » (message « stop » / « arrête » de l’utilisateur dans le fil, arreterArbre, toutArreter) :
//     passe les étapes en_cours hors en_cours (source = arret) et empêche toute relance, même sans clic sur un bouton,
//     jusqu'à un nouveau message normal de l’utilisateur.
// Usage : node --no-warnings scripts/test-boucle-plan-en-cours.mjs
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-boucle-plan-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createPlanFil } = await imp('plan-fil.mjs');
const { initReveils } = await imp('reveils.mjs');
const { createFileMessages } = await imp('file-messages.mjs');
const { createChienDeGarde } = await imp('chien-de-garde.mjs');
const { createOrchestration } = await imp('orchestration.mjs');
const { createArretArbre } = await imp('arret-arbre.mjs');

try {
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'b.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  try { db.raw.exec(`ALTER TABLE threads ADD COLUMN resolu_le TEXT`); } catch {}
  initReveils(db);
  const bus = new EventEmitter();
  const tours = [], activite = [], gardes = [], demandesOuvertes = [];
  const runner = {
    bus, running: new Map(), signesDeVie: new Map(), outilsEnCours: new Map(),
    emit: ev => bus.emit('ev', ev), logActivity: a => activite.push(a), stop: () => {}, clearQueue: () => {},
    ajouterGardeArret: fn => gardes.push(fn),
    runTurn: async ({ thread, author, text }) => {
      if (gardes.some(g => g(thread.id, author))) { const er = new Error('fil arrêté'); er.arrete = true; throw er; }
      tours.push({ fil: thread.id, author, text });
      return { message: { content: 'ok' } };
    },
    runTask: () => {}, tachesActives: () => ({ actives: [], file: [] }), relancerFile: () => true,
  };
  const planFil = createPlanFil({ db });
  runner.planFil = planFil;
  createFileMessages({ db, emit: () => {} });
  const orchestration = createOrchestration({ db, runner, getRegles: () => ({}), dossierEtat: process.env.JACQUARD_TEST_DIR });
  let horloge = Date.now() + 10 * 60e3;
  const ouvrirDemande = (cle, o) => {
    demandesOuvertes.push({ cle, ...o });
    db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(cle, o.type, o.project_id, o.thread_id, o.titre, new Date(horloge).toISOString());
  };
  const nouveauChien = () => createChienDeGarde({ db, runner, orchestration, planFil, reglages: () => ({ max_par_passage: 20 }), maintenant: () => horloge, ouvrirDemande });
  let chien = nouveauChien();
  const arret = createArretArbre({ db, runner, orchestration, chien, planFil });
  const proj = db.createProject({ name: 'Essai boucle plan', niveau: 'edition' });
  const relancesDe = id => tours.filter(x => x.fil === id);
  const creerFilPlanEnCours = (titre, reponse, meta = null) => {
    const t = db.createThread({ project_id: proj.id, title: titre });
    db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: `${titre} : fais le travail.` });
    if (reponse != null) db.addMessage({ thread_id: t.id, role: 'assistant', author: 'antigravity', content: reponse, ...(meta ? { meta } : {}) });
    planFil.remplacer(t.id, [
      { texte: 'Analyser', etat: 'fait' },
      { texte: 'Écrire la page', etat: 'fait' },
      { texte: 'Contrôler le rendu', etat: 'en_cours', actif: 'Contrôle le rendu' },
      { texte: 'Rendre compte', etat: 'a_faire' },
    ], 'plan_du_fil');
    return t;
  };

  // ---------------------------------------------------------------- 1. Fil terminé avec étape en_cours : non relancé
  const F1 = creerFilPlanEnCours('Fil F1 (Statut : TERMINÉ)', "Le livrable est prêt et vérifié.\n\nBilan :\n- Tout est fait.\n\nStatut : TERMINÉ");
  const F2 = creerFilPlanEnCours('Fil F2 (Statut : FINI)', "Rapport livré.\n\n**Statut : FINI**");
  const F3 = creerFilPlanEnCours('Fil F3 (meta.fin.statut termine)', "Travail achevé.", { fin: { statut: 'termine' } });
  const F4 = creerFilPlanEnCours('Fil F4 (resolu_le posé)', "Voilà le résultat.");
  db.raw.prepare(`UPDATE threads SET resolu_le = ? WHERE id = ?`).run(new Date(horloge - 60e3).toISOString(), F4.id);
  // Contrôles négatifs : un fil en cours de route ou PAS FINI ou preuve refusée DOIT rester relançable.
  const EnCours = creerFilPlanEnCours('Fil EnCours (étape intermédiaire)', 'Étape 2 faite, je continue ensuite.');
  const PasFini = creerFilPlanEnCours('Fil PasFini (Statut : PAS FINI)', "L'étape reste incomplète.\n\nStatut : PAS FINI");
  const NonVerif = creerFilPlanEnCours('Fil NonVerif (preuve refusée)', "Livrable prêt.\n\nStatut : TERMINÉ\n\n> ⚠ Non vérifié par Jacquard : preuve absente.");

  horloge += 10 * 60e3;
  chien.passage();
  check('Fil terminé (Statut : TERMINÉ) avec étape en_cours → pas relancé', relancesDe(F1.id).length === 0, JSON.stringify(relancesDe(F1.id)));
  check('Fil terminé (**Statut : FINI**) avec étape en_cours → pas relancé', relancesDe(F2.id).length === 0, JSON.stringify(relancesDe(F2.id)));
  check('Fil terminé (meta.fin.statut=termine) avec étape en_cours → pas relancé', relancesDe(F3.id).length === 0, JSON.stringify(relancesDe(F3.id)));
  check('Fil résolu (resolu_le) avec étape en_cours → pas relancé', relancesDe(F4.id).length === 0, JSON.stringify(relancesDe(F4.id)));
  check('filsAvecTravail n’inclut pas un fil terminé (Statut : TERMINÉ)', !chien.filsAvecTravail().includes(F1.id));
  check('Contrôle négatif : fil intermédiaire / PAS FINI / Non vérifié toujours relancé', relancesDe(EnCours.id).length === 1 && relancesDe(PasFini.id).length === 1 && relancesDe(NonVerif.id).length === 1,
    `EnCours=${relancesDe(EnCours.id).length}, PasFini=${relancesDe(PasFini.id).length}, NonVerif=${relancesDe(NonVerif.id).length}`);
  // Nouveau message de l’utilisateur sur F1 (après TERMINÉ) : relancé sur le message.
  db.addMessage({ thread_id: F1.id, role: 'user', author: 'proprio', content: 'Ajoute aussi la variante B.' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Nouveau message de l’utilisateur après TERMINÉ → relancé sur le message', relancesDe(F1.id).length === 1 && /dernier message de l’utilisateur/.test(relancesDe(F1.id)[0]?.text || ''));
  // Marquer EnCours, PasFini, NonVerif et F1 terminés pour la suite des tests.
  for (const x of [F1, EnCours, PasFini, NonVerif]) planFil.remplacer(x.id, [{ texte: 'Clos', etat: 'fait' }], 'plan_du_fil');

  // ---------------------------------------------------------------- 2. Plafond strict de relances sans progrès puis bloqué (y compris 2e blocage après Reprendre)
  const P = creerFilPlanEnCours('Fil P (boucle sans progrès)', 'Je regarde le problème.');
  for (let i = 1; i <= 3; i++) {
    horloge += 10 * 60e3;
    chien.passage();
    db.addMessage({ thread_id: P.id, role: 'user', author: 'jacquard', content: `relance ${i}` });
    db.addMessage({ thread_id: P.id, role: 'assistant', author: 'antigravity', content: `Essai ${i} : tentative différente n°${i}.` });
  }
  check('Plafond : exactement 3 relances sans progrès', relancesDe(P.id).length === 3, `relances=${relancesDe(P.id).length}`);
  // Tentative de contournement : l'agent ajoute une étape au plan sans augmenter « faits » (toujours 2 faits).
  planFil.remplacer(P.id, [
    { texte: 'Analyser', etat: 'fait' },
    { texte: 'Écrire la page', etat: 'fait' },
    { texte: 'Contrôler le rendu', etat: 'en_cours' },
    { texte: 'Étape bonus', etat: 'a_faire' },
    { texte: 'Rendre compte', etat: 'a_faire' },
  ], 'plan_du_fil');
  horloge += 10 * 60e3;
  let r = chien.passage();
  check('Plafond : réécrire le plan sans augmenter « faits » ne remet pas le compteur à zéro → bloqué', relancesDe(P.id).length === 3 && r.bloques.some(b => b.fil === P.id && b.raison === 'sans_progres'), JSON.stringify({ n: relancesDe(P.id).length, bloques: r.bloques }));
  check('Plafond : l’étape en_cours est sortie de en_cours au blocage', planFil.lire(P.id)?.en_cours === 0, JSON.stringify(planFil.lire(P.id)));

  // Reproduction de la boucle nocturne (~120 relances) sur un fil dédié P2 :
  // 1er blocage (3 relances → bloqué + carte), l’utilisateur clique « Reprendre » (carte → repondue), puis 3 nouvelles relances sans progrès → 2e blocage.
  // Avant correctif : au passage suivant, l'ancienne carte « repondue » débloquait le fil et repartait pour 3 relances en boucle infinie !
  const P2 = creerFilPlanEnCours('Fil P2 (re-blocage après Reprendre)', 'Début du travail.');
  for (let i = 1; i <= 3; i++) {
    horloge += 10 * 60e3;
    chien.passage();
    db.addMessage({ thread_id: P2.id, role: 'user', author: 'jacquard', content: `relance ${i}` });
    db.addMessage({ thread_id: P2.id, role: 'assistant', author: 'antigravity', content: `Tentative initiale ${i} différente.` });
  }
  horloge += 10 * 60e3;
  r = chien.passage();
  check('P2 1er blocage : bloqué après 3 relances', relancesDe(P2.id).length === 3 && r.bloques.some(b => b.fil === P2.id && b.raison === 'sans_progres'), JSON.stringify({ n: relancesDe(P2.id).length, bloques: r.bloques }));
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue', reponse = 'reprendre', repondu_le = ? WHERE cle LIKE ?`).run(new Date(horloge + 1000).toISOString(), `pause:${P2.id}%`);
  for (let i = 4; i <= 6; i++) {
    horloge += 10 * 60e3;
    chien.passage();
    db.addMessage({ thread_id: P2.id, role: 'user', author: 'jacquard', content: `relance ${i}` });
    db.addMessage({ thread_id: P2.id, role: 'assistant', author: 'antigravity', content: `Nouvelle tentative ${i} après reprise.` });
  }
  horloge += 10 * 60e3;
  r = chien.passage();
  check('2e blocage après « Reprendre » : passe bien en bloqué (6 relances au total)', relancesDe(P2.id).length === 6 && r.bloques.some(b => b.fil === P2.id && b.raison === 'sans_progres'), JSON.stringify({ n: relancesDe(P2.id).length, bloques: r.bloques }));
  // 6 passages suivants (simule 30+ minutes de nuit) : 0 relance supplémentaire !
  for (let i = 0; i < 6; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('2e blocage : l’ancienne carte « repondue » ne débloque pas le fil (0 relance sur 6 passages)', relancesDe(P2.id).length === 6 && chien.bloquesListe().some(b => b.fil === P2.id), `relances=${relancesDe(P2.id).length}, bloques=${JSON.stringify(chien.bloquesListe())}`);

  // ---------------------------------------------------------------- 3. Arrêt par « stop » (message stop, arreterArbre, toutArreter)
  // 3a. Message « stop » de l’utilisateur dans le fil (cas exact 7fedff49 : suivi de « Arrêté. » par l'agent)
  const S1 = creerFilPlanEnCours('Fil S1 (message stop + Arrêté.)', "L'étape reste bloquée.\n\nStatut : PAS FINI");
  db.addMessage({ thread_id: S1.id, role: 'user', author: 'proprio', content: 'stop' });
  db.addMessage({ thread_id: S1.id, role: 'assistant', author: 'antigravity', content: 'Arrêté.' });
  // 3b. Message « stop » de l’utilisateur sans réponse encore (et variante « Arrête ! »)
  const S2 = creerFilPlanEnCours('Fil S2 (message stop seul)', "En cours de traitement.");
  db.addMessage({ thread_id: S2.id, role: 'user', author: 'proprio', content: 'Stop !' });
  const S3 = creerFilPlanEnCours('Fil S3 (message arrête-toi)', "En cours.");
  db.addMessage({ thread_id: S3.id, role: 'user', author: 'proprio', content: 'arrête-toi' });
  // 3c. Un fil déjà bloqué où l’utilisateur écrit « stop » : ne doit PAS débloquer ni relancer !
  db.addMessage({ thread_id: P.id, role: 'user', author: 'proprio', content: 'stop' });

  for (let i = 0; i < 4; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('« stop » de l’utilisateur (+ Arrêté.) : 0 relance sur 4 passages', relancesDe(S1.id).length === 0, JSON.stringify(relancesDe(S1.id)));
  check('« stop » de l’utilisateur (+ Arrêté.) : étape en_cours passée à l’arrêt (en_cours = 0)', planFil.lire(S1.id)?.en_cours === 0 && planFil.lire(S1.id)?.source === 'arret', JSON.stringify(planFil.lire(S1.id)));
  check('« Stop ! » seul de l’utilisateur : ni relance plan ni relance message, étape en_cours arrêtée', relancesDe(S2.id).length === 0 && planFil.lire(S2.id)?.en_cours === 0, JSON.stringify({ n: relancesDe(S2.id).length, plan: planFil.lire(S2.id) }));
  check('« arrête-toi » de l’utilisateur : 0 relance, étape en_cours arrêtée', relancesDe(S3.id).length === 0 && planFil.lire(S3.id)?.en_cours === 0, JSON.stringify({ n: relancesDe(S3.id).length, plan: planFil.lire(S3.id) }));
  check('« stop » sur un fil déjà bloqué : ne débloque pas et 0 relance', relancesDe(P.id).length === 3, `relances=${relancesDe(P.id).length}`);

  // 3d. arretArbre.arreterArbre et toutArreter : passent aussi les étapes en_cours à l'arrêt et bloquent toute relance
  const A1 = creerFilPlanEnCours('Fil A1 (arreterArbre)', 'Étape 2 faite.');
  const A2 = creerFilPlanEnCours('Fil A2 (sous-fil arreterArbre)', 'Étape 2 faite.');
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(A1.id, A2.id);
  const A3 = creerFilPlanEnCours('Fil A3 (toutArreter)', 'Étape 2 faite.');
  const ra = arret.arreterArbre(A1.id, { par: 'L’utilisateur' });
  check('arreterArbre : passe les étapes en_cours du fil et de son sous-fil à l’arrêt', planFil.lire(A1.id)?.en_cours === 0 && planFil.lire(A2.id)?.en_cours === 0 && planFil.lire(A1.id)?.source === 'arret' && planFil.lire(A2.id)?.source === 'arret' && ra.plans >= 2, JSON.stringify({ p1: planFil.lire(A1.id), p2: planFil.lire(A2.id), ra }));
  const rt = arret.toutArreter({ par: 'L’utilisateur', raison: 'Tout arrêter' });
  check('toutArreter : passe aussi les étapes en_cours des fils au repos à l’arrêt', planFil.lire(A3.id)?.en_cours === 0 && planFil.lire(A3.id)?.source === 'arret', JSON.stringify({ p3: planFil.lire(A3.id), rt }));

  // Même après redémarrage (mémoire d'orchestration vidée, nouveau chien), aucune relance.
  orchestration.lever(A1.id); orchestration.lever(A2.id); orchestration.lever(A3.id);
  chien = nouveauChien();
  horloge += 10 * 60e3;
  chien.passage();
  check('Après redémarrage : 0 relance sur S1, S2, S3, A1, A2, A3', [S1, S2, S3, A1, A2, A3].every(x => relancesDe(x.id).length === 0));

  // Reprise volontaire par l’utilisateur après « stop » : un vrai message relance le fil.
  db.addMessage({ thread_id: S1.id, role: 'user', author: 'proprio', content: 'Reprends à partir de l’étape 3.' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Reprise volontaire de l’utilisateur après « stop » → relancé sur son nouveau message', relancesDe(S1.id).length === 1 && /dernier message de l’utilisateur/.test(relancesDe(S1.id)[0]?.text || ''));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\nBoucle plan en cours : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
