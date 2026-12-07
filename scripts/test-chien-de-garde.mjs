// Chien de garde (01/12, server/chien-de-garde.mjs) — sans aucun appel de modèle (base temporaire, faux moteur) :
//  1. un fil au repos avec du travail prévu (plan pas fini, messages en file, message sans réponse) est relancé sur son
//     élément suivant ; un fil délégué repasse par la file de l'orchestration ; une tâche lancée restée « à faire » repart ;
//  2. pas de relance s'il travaille, s'il attend l’utilisateur (demande ouverte, question), s'il est mis de côté ou attend un réveil ;
//  3. pas de relance s'il a été arrêté (« Tout arrêter » : aussi les fils au repos avec du travail ; arrêt d'arbre ; Échap),
//     même après un « redémarrage » du chien, tant que l’utilisateur n'y a pas écrit ;
//  4. borne anti-boucle : au plus N relances sans progrès, puis « bloqué » (carte « Reprendre ») ; un progrès remet à zéro ;
//  5. liste des bloqués (échecs répétés, pause, réveil pas parti) dans le point du matin ; compte rendu de sous-fil jamais repris ;
//  6. statut : un fil dont le plan n'est pas fini n'est pas « résolu ».
// Usage : node --no-warnings scripts/test-chien-de-garde.mjs
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-chien-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createPlanFil } = await imp('plan-fil.mjs');
const { initReveils } = await imp('reveils.mjs');
const { createFileMessages } = await imp('file-messages.mjs');
const { createChienDeGarde, etapeSuivante, consigneRelance } = await imp('chien-de-garde.mjs');
const { raisonsNonResolu } = await imp('cycle-fil.mjs');
const { createOrchestration } = await imp('orchestration.mjs');
const { createArretArbre } = await imp('arret-arbre.mjs');

try {
  // ---------------------------------------------------------------- Fonctions pures
  const e = etapeSuivante([{ texte: 'A', etat: 'fait' }, { texte: 'B', etat: 'a_faire' }, { texte: 'C', etat: 'a_faire' }]);
  check('etapeSuivante : la 2e étape (2/3, 1 faite)', e && e.texte === 'B' && e.numero === 2 && e.total === 3 && e.faits === 1, JSON.stringify(e));
  check('etapeSuivante : une étape « en cours » passe avant', etapeSuivante([{ texte: 'A', etat: 'a_faire' }, { texte: 'B', etat: 'en_cours' }])?.texte === 'B');
  check('etapeSuivante : plan fini → rien', etapeSuivante([{ texte: 'A', etat: 'fait' }]) === null);
  check('consigneRelance : « Continue : étape suivante « B » (2/3 … »', /^Continue : étape suivante « B » \(2\/3/.test(consigneRelance({ raison: 'plan', etape: e })));
  check('Statut : un plan pas fini empêche « résolu »', raisonsNonResolu({ statut: { statut: 'termine', titre: 'Terminé' }, planRestant: 2 }).some(r => /2 étape\(s\) du plan/.test(r))
    && raisonsNonResolu({ statut: { statut: 'termine', titre: 'Terminé' }, planRestant: 0 }).length === 0);

  // ---------------------------------------------------------------- Base et faux moteur
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'c.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  initReveils(db);
  const bus = new EventEmitter();
  const tours = [], taches = [], files = [], activite = [];
  const gardes = [];
  const runner = {
    bus, running: new Map(), signesDeVie: new Map(), outilsEnCours: new Map(),
    emit: ev => bus.emit('ev', ev), logActivity: a => activite.push(a), stop: () => {}, clearQueue: () => {},
    ajouterGardeArret: fn => gardes.push(fn),
    runTurn: async ({ thread, author, text }) => {
      if (gardes.some(g => g(thread.id, author))) { const er = new Error('fil arrêté'); er.arrete = true; throw er; }
      tours.push({ fil: thread.id, author, text });
      return { message: { content: 'ok' } };
    },
    runTask: id => taches.push(id),
    tachesActives: () => ({ actives: [], file: [] }),
    relancerFile: t => { files.push(t.id); return true; },
  };
  const planFil = createPlanFil({ db });
  runner.planFil = planFil;
  createFileMessages({ db, emit: () => {} });
  const orchestration = createOrchestration({ db, runner, getRegles: () => ({}), dossierEtat: process.env.JACQUARD_TEST_DIR });
  const relancesOrch = [];
  const relancerOrig = orchestration.relancer;
  orchestration.relancer = (t, c) => { relancesOrch.push({ fil: t.id, c }); return true; };
  let horloge = Date.now() + 10 * 60e3; // 10 min plus tard : tout ce qui vient d'être écrit est « au repos »
  const demandesOuvertes = [];
  const relais = [];
  let exclus = new Set();
  const reglages = { max_par_passage: 10 };
  const nouveauChien = () => createChienDeGarde({ db, runner, orchestration, planFil, reglages: () => reglages, maintenant: () => horloge,
    exclure: ({ thread }) => !!thread && exclus.has(thread.id),
    ouvrirDemande: (cle, o) => { demandesOuvertes.push({ cle, ...o }); db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(cle, o.type, o.project_id, o.thread_id, o.titre, new Date().toISOString()); },
    reveillerParent: (p, texte) => { relais.push({ p, texte }); db.addMessage({ thread_id: p, role: 'user', author: 'jacquard', content: texte }); return true; } });
  let chien = nouveauChien();
  const proj = db.createProject({ name: 'Essai chien', niveau: 'edition' });
  const filAvecPlan = (titre, faits = 1) => {
    const t = db.createThread({ project_id: proj.id, title: titre });
    db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: `${titre} : trois étapes, une par tour.` });
    db.addMessage({ thread_id: t.id, role: 'assistant', author: 'claude', content: 'Étape 1 faite.' });
    planFil.remplacer(t.id, ['Écrire un', 'Écrire deux', 'Écrire trois'].map((x, i) => ({ texte: x, etat: i < faits ? 'fait' : 'a_faire' })));
    return t;
  };
  const relancesDe = (id, l = tours) => l.filter(x => x.fil === id);

  // ---------------------------------------------------------------- 1. Relance d'un fil avec du travail restant
  const A = filAvecPlan('Fil A');
  let r = chien.passage();
  check('Relance : fil au repos avec plan pas fini → un tour automatique', relancesDe(A.id).length === 1, JSON.stringify(r));
  check('Relance : « Continue : étape suivante « Écrire deux » (2/3 …) », auteur jacquard', /^Continue : étape suivante « Écrire deux » \(2\/3/.test(relancesDe(A.id)[0]?.text || '') && relancesDe(A.id)[0]?.author === 'jacquard', relancesDe(A.id)[0]?.text);
  check('Relance : notée (journal du chien + activité)', chien.etat().relances_24h === 1 && activite.some(a => a.agent === 'chien de garde' && /Relance automatique/.test(a.texte)));
  // Pas de relance tant qu'il n'est pas de nouveau inactif (le tour vient de partir : dans le faux moteur, il « travaille »).
  runner.running.set(A.id, {});
  r = chien.passage();
  check('Pas de relance : le fil travaille', relancesDe(A.id).length === 1, JSON.stringify(r));
  runner.running.delete(A.id);
  // Progrès (étape 2 cochée) puis repos : relance sur l'étape 3, compteur sans progrès remis à zéro.
  planFil.agir(A.id, { action: 'etape', numero: 2, etat: 'fait' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Progrès : relance sur l’étape suivante (3/3)', /« Écrire trois » \(3\/3/.test(relancesDe(A.id)[1]?.text || ''), relancesDe(A.id)[1]?.text);
  check('Progrès : compteur sans progrès remis à 1', db.raw.prepare(`SELECT relances FROM chien_fils WHERE cle = ?`).get(`fil:${A.id}`)?.relances === 1);
  planFil.agir(A.id, { action: 'etape', numero: 3, etat: 'fait' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Plan fini : plus de relance', relancesDe(A.id).length === 2);

  // ---------------------------------------------------------------- 2. Pas de relance s'il attend l’utilisateur
  const B = filAvecPlan('Fil B (carte ouverte)');
  db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, 'permission', ?, ?, 'Accord ?', ?)`).run(`perm:b`, proj.id, B.id, new Date().toISOString());
  const Q = filAvecPlan('Fil Q (question)');
  db.addMessage({ thread_id: Q.id, role: 'assistant', author: 'claude', content: 'Je fais quelle variante, A ou B ?' });
  const D = filAvecPlan('Fil D (de côté)');
  db.raw.prepare(`UPDATE threads SET de_cote_jusqua = ? WHERE id = ?`).run(new Date(horloge + 3 * 86400e3).toISOString(), D.id);
  const W = filAvecPlan('Fil W (réveil programmé)');
  db.raw.prepare(`INSERT INTO rappels(owner, thread_id, quand, texte, agir, fait, created_at) VALUES ('proprio', ?, ?, 'plus tard', 1, 0, ?)`).run(W.id, new Date(horloge + 3600e3).toISOString(), new Date().toISOString());
  horloge += 10 * 60e3;
  chien.passage();
  check('Pas de relance : carte « T’attend » ouverte pour ce fil', relancesDe(B.id).length === 0);
  check('Pas de relance : sa réponse finit par une question', relancesDe(Q.id).length === 0);
  check('Pas de relance : fil mis de côté', relancesDe(D.id).length === 0);
  check('Pas de relance : fil qui attend un réveil', relancesDe(W.id).length === 0);
  // La carte traitée : il repart.
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue' WHERE cle = 'perm:b'`).run();
  horloge += 10 * 60e3;
  chien.passage();
  check('Carte traitée : le fil repart', relancesDe(B.id).length === 1);

  // ---------------------------------------------------------------- 3. Pas de relance s'il a été arrêté
  // « Tout arrêter » : le fil au repos avec du travail prévu est arrêté aussi (sinon le chien le relancerait derrière).
  orchestration.relancer = relancerOrig;
  const arret = createArretArbre({ db, runner, orchestration, chien });
  const S = filAvecPlan('Fil S (tout arrêter)');
  const Sb = filAvecPlan('Fil Sb (arrêt de son arbre)');
  const rr = arret.toutArreter({ par: 'L’utilisateur', raison: 'Tout arrêter' });
  check('« Tout arrêter » : les fils au repos avec du travail prévu sont arrêtés aussi', (rr.fils || []).includes(S.id) && rr.au_repos >= 1, JSON.stringify(rr));
  arret.arreterArbre(Sb.id, { par: 'L’utilisateur' });
  horloge += 10 * 60e3;
  chien.passage();
  check('Pas de relance : fil arrêté par « Tout arrêter »', relancesDe(S.id).length === 0);
  check('Pas de relance : fil arrêté avec son arbre', relancesDe(Sb.id).length === 0);
  // Après un redémarrage (orchestration neuve : sa mémoire des arrêts est vide), la trace du chien en base tient toujours.
  const bloquesAvant = orchestration.estBloque(S.id);
  orchestration.lever(S.id); orchestration.lever(Sb.id);
  chien = nouveauChien();
  horloge += 10 * 60e3;
  chien.passage();
  check('Après « redémarrage » : toujours pas de relance du fil arrêté (trace en base)', bloquesAvant && relancesDe(S.id).length === 0 && relancesDe(Sb.id).length === 0);
  // l’utilisateur écrit dans le fil : il peut de nouveau être relancé (ici : son message est resté sans réponse).
  db.addMessage({ thread_id: S.id, role: 'user', author: 'proprio', content: 'Reprends.' });
  horloge += 10 * 60e3;
  chien.passage();
  check('L’utilisateur a écrit dans le fil arrêté : il est de nouveau relancé (message sans réponse)', relancesDe(S.id).length === 1 && /dernier message de l’utilisateur/.test(relancesDe(S.id)[0]?.text || ''), relancesDe(S.id)[0]?.text);
  // Échap (Arrêter) : dernier tour coupé par un arrêt, rien de l’utilisateur depuis.
  const E = filAvecPlan('Fil E (Échap)');
  db.addMessage({ thread_id: E.id, role: 'assistant', author: 'claude', content: 'Je commence…\n\n⏹ Interrompu.', meta: { interrompu: 'arret' } });
  horloge += 10 * 60e3;
  chien.passage();
  check('Pas de relance : tour interrompu par Échap', relancesDe(E.id).length === 0);
  // Double protection : la garde d'arrêt du moteur refuse le tour automatique d'un fil bloqué.
  orchestration.arreterArbre(E.id, { message: false });
  let refuse = false; try { await runner.runTurn({ thread: E, author: 'jacquard', text: 'x' }); } catch (er) { refuse = !!er.arrete; }
  check('Garde du moteur : tour automatique d’un fil arrêté refusé', refuse);

  // ---------------------------------------------------------------- 4. Borne anti-boucle
  const L = filAvecPlan('Fil L (boucle)');
  for (let i = 0; i < 3; i++) { horloge += 10 * 60e3; chien.passage(); }
  check('Borne : 3 relances sans progrès', relancesDe(L.id).length === 3);
  horloge += 10 * 60e3;
  r = chien.passage();
  check('Borne : la 4e fois, plus de relance, le fil est « bloqué » (relances sans progrès)', relancesDe(L.id).length === 3 && r.bloques.some(b => b.fil === L.id && b.raison === 'sans_progres'), JSON.stringify(r));
  check('Borne : carte « Reprendre » dans « T’attend » (type pause, liée au fil)', demandesOuvertes.some(d => d.cle === `pause:${L.id}:chien` && d.type === 'pause' && d.thread_id === L.id));
  horloge += 10 * 60e3; chien.passage();
  check('Borne : toujours rien ensuite (on ne boucle pas)', relancesDe(L.id).length === 3 && demandesOuvertes.filter(d => d.cle === `pause:${L.id}:chien`).length === 1);
  // Progrès (une étape cochée par ailleurs) : débloqué. La carte reste ouverte → le fil attend l’utilisateur, donc on la ferme comme « Reprendre ».
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue' WHERE cle = ?`).run(`pause:${L.id}:chien`);
  planFil.agir(L.id, { action: 'etape', numero: 2, etat: 'fait' });
  horloge += 10 * 60e3; chien.passage();
  check('Débloqué après « Reprendre » et un progrès : relancé sur l’étape 3', relancesDe(L.id).length === 4 && /« Écrire trois »/.test(relancesDe(L.id)[3]?.text || ''));

  // ---------------------------------------------------------------- 5. Bloqués : échecs répétés, pause, réveil ; point du matin
  const F = filAvecPlan('Fil F (échecs)');
  for (let i = 0; i < 3; i++) db.raw.prepare(`INSERT INTO runs(thread_id, project_id, kind, provider, ok, started_at) VALUES (?, ?, 'chat', 'claude', 0, ?)`).run(F.id, proj.id, new Date().toISOString());
  const P = filAvecPlan('Fil P (pause du filet)');
  db.raw.prepare(`UPDATE threads SET etat = 'pause_filet' WHERE id = ?`).run(P.id);
  const Rv = db.createThread({ project_id: proj.id, title: 'Fil R (réveil)' });
  db.raw.prepare(`INSERT INTO rappels(owner, thread_id, quand, texte, agir, fait, created_at) VALUES ('proprio', ?, ?, 'relire le rapport', 1, 0, ?)`).run(Rv.id, new Date(horloge - 30 * 60e3).toISOString(), new Date().toISOString());
  const avantDem = demandesOuvertes.length;
  horloge += 10 * 60e3;
  r = chien.passage();
  check('Bloqué : échecs répétés → pas de relance', relancesDe(F.id).length === 0 && r.bloques.some(b => b.fil === F.id && b.raison === 'echecs'), JSON.stringify(r.bloques));
  check('Bloqué : pause du filet → pas de relance', relancesDe(P.id).length === 0 && r.bloques.some(b => b.fil === P.id && b.raison === 'plafond'));
  check('Bloqué : réveil dû et pas parti → noté', r.bloques.some(b => b.fil === Rv.id && b.raison === 'reveil'));
  check('Bloqués sans action possible de l’utilisateur : aucune carte de plus dans « T’attend »', demandesOuvertes.length === avantDem);
  const matin = chien.lignesMatin();
  check('Point du matin : relances et bloqués, groupés par raison', /Chien de garde : \d+ relance/.test(matin[0] || '') && matin.some(l => /échecs répétés/.test(l) && /Fil F/.test(l)) && matin.some(l => /en pause/.test(l) && /Fil P/.test(l)) && matin.some(l => /réveil pas parti/.test(l)), matin.join('\n'));
  // Pause levée : plus bloqué, relancé.
  db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ?`).run(P.id);
  horloge += 10 * 60e3; chien.passage();
  check('Pause levée : débloqué et relancé', relancesDe(P.id).length === 1 && !chien.bloquesListe().some(b => b.fil === P.id));

  // ---------------------------------------------------------------- 6. Autres travaux : file, délégué, tâche, compte rendu, exclusions
  const M = db.createThread({ project_id: proj.id, title: 'Fil M (messages en file)' });
  db.addMessage({ thread_id: M.id, role: 'assistant', author: 'claude', content: 'ok.' });
  db.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, author, etat, cree_le) VALUES (?, 'et ensuite ?', 'proprio', 'attente', ?)`).run(M.id, new Date().toISOString());
  const parent = db.createThread({ project_id: proj.id, title: 'Parent' });
  db.addMessage({ thread_id: parent.id, role: 'user', author: 'proprio', content: 'Lance un fil.' });
  db.addMessage({ thread_id: parent.id, role: 'assistant', author: 'claude', content: 'Fil lancé.' });
  const enf = filAvecPlan('Sous-fil délégué');
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, enf.id);
  orchestration.relancer = (t, c) => { relancesOrch.push({ fil: t.id, c }); return true; };
  const fini = db.createThread({ project_id: proj.id, title: 'Sous-fil fini sans relais' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, fini.id);
  db.addMessage({ thread_id: fini.id, role: 'assistant', author: 'claude', content: 'Résultat : 42.' });
  const vu = db.createThread({ project_id: proj.id, title: 'Sous-fil où l’utilisateur est allé lui-même' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, vu.id);
  db.addMessage({ thread_id: vu.id, role: 'user', author: 'proprio', content: 'Fais-moi deux images.' });
  db.addMessage({ thread_id: vu.id, role: 'assistant', author: 'claude', content: 'Voici tes deux images.' });
  const k1 = db.createTask({ project_id: proj.id, titre: 'Tâche relancée puis perdue', consigne: 'x' });
  db.raw.prepare(`UPDATE tasks SET essais = 1 WHERE id = ?`).run(k1.id);
  const k2 = db.createTask({ project_id: proj.id, titre: 'Tâche jamais lancée', consigne: 'x' });
  const X = filAvecPlan('Fil X (boucle Évolution coupée)'); exclus.add(X.id);
  horloge += 10 * 60e3;
  r = chien.passage();
  check('Messages en file non partis : ils partent (runner.relancerFile)', files.includes(M.id));
  check('Fil délégué : relancé par la file de l’orchestration (compte rendu au parent), pas en direct', relancesOrch.some(x => x.fil === enf.id && /^Continue : étape suivante/.test(x.c)) && relancesDe(enf.id).length === 0);
  check('Compte rendu d’un sous-fil fini jamais repris : rendu au parent (cite le fil)', relais.some(x => x.p === parent.id && x.texte.includes(fini.id) && /Résultat : 42/.test(x.texte)), JSON.stringify(relais).slice(0, 300));
  check('Sous-fil où l’utilisateur a écrit lui-même : sa réponse n’est pas recopiée au parent (déjà lue sur place)', !relais.some(x => x.texte.includes(vu.id)), JSON.stringify(relais).slice(0, 300));
  check('Tâche déjà lancée restée « à faire » : relancée ; jamais lancée : laissée à l’utilisateur', taches.includes(k1.id) && !taches.includes(k2.id), JSON.stringify(taches));
  check('Fil exclu (Pilote Évolution coupé) : pas relancé', relancesDe(X.id).length === 0);
  horloge += 10 * 60e3; chien.passage();
  check('Compte rendu repris une seule fois', relais.filter(x => x.texte.includes(fini.id)).length === 1);

  // ---------------------------------------------------------------- 7. Charge sobre, interrupteur
  reglages.max_par_passage = 1;
  const G1 = filAvecPlan('Fil G1'), G2 = filAvecPlan('Fil G2');
  horloge += 10 * 60e3;
  r = chien.passage();
  check('Charge sobre : au plus max_par_passage relances par passage', r.relances.length === 1, JSON.stringify(r.relances));
  reglages.max_par_passage = 10;
  chien.regler({ actif: false });
  const n0 = tours.length;
  horloge += 10 * 60e3;
  r = chien.passage();
  check('Coupé : aucun passage', tours.length === n0 && r.coupe === true);
  r = chien.passage({ forcer: true });
  check('Coupé mais « passer maintenant » : passe', r.relances.length >= 1);
  chien.regler({ actif: true });
  check('État : interrupteur, dernier passage, bloqués', chien.etat().actif === true && !!chien.etat().dernier_passage && Array.isArray(chien.etat().bloques));
  void G1; void G2;
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\nChien de garde : ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
