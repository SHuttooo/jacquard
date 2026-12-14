// Contrôle des fils (lot F, 30/11/2026, défauts remontés par Camille) :
//   #70 « Arrête tous les fils » du premier coup : arrêt d'un arbre entier (fil + descendants, tours, file, tâches,
//       commandes PC) et « Tout arrêter » ; rien ne repart seul (relais, réveils, tours automatiques refusés) ;
//   #69 priorité aux demandes directes de Camille sur le fond (file des fils délégués et file des tâches) ;
//   #74 une tâche coupée par le délai du tour reprend seule, une fois d'affilée ;
//   #68 l'Architecture n'affiche plus « t'attend » pour des tâches bloquées périmées, tranchées ou sans décision à prendre ;
//   #92 archivage automatique des fils finis depuis longtemps, réversible.
// Sans appel de modèle réel : faux moteur pour l'orchestration, faux modèle local pour l'instance isolée.
// Lancer : node --no-warnings scripts/test-controle-fils.mjs
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { attendreServeur } from './lib-test-serveur.mjs';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { createArretArbre } from '../server/arret-arbre.mjs';
import { createCarte } from '../server/carte.mjs';
import { createArchivageAuto } from '../server/archivage-auto.mjs';
import { estFondTache, placeLibreTache, ordreFileTaches } from '../server/runner.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-controle-fils-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// Faux moteur : chaque tour attend qu'on le termine ; stop() le termine en « ⏹ Interrompu. » ; garde d'arrêt comme le vrai.
function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), stops = [], activite = [], gardes = [], refus = [], file = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  const R = {
    bus, running, emit, stops, activite, tours, refus, file,
    ajouterGardeArret: fn => gardes.push(fn),
    retirerTachesFile: (f = () => true) => { const pris = file.filter(f); for (const id of pris) file.splice(file.indexOf(id), 1); return pris; },
    logActivity: a => { activite.push(a); db.raw.prepare(`INSERT INTO activity(project_id, thread_id, agent, texte, niveau, at) VALUES (?, ?, ?, ?, ?, ?)`).run(a.project_id ?? null, a.thread_id ?? null, a.agent ?? null, a.texte, a.niveau || 'info', new Date().toISOString()); },
    stop: id => { stops.push(id); tours.get(id)?.finir('⏹ Interrompu.'); },
    clearQueue: () => ({ ok: true }),
    runTurn({ thread, text, author = 'jacquard' }) {
      if (gardes.some(g => g(thread.id, author))) { refus.push({ id: thread.id, author }); const e = new Error('fil arrêté'); e.arrete = true; return Promise.reject(e); }
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author, content: text });
      return new Promise(res => {
        tours.set(thread.id, { finir: (contenu = 'fait') => {
          const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu });
          running.delete(thread.id); tours.delete(thread.id);
          emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
          emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
          res({ message: m });
        } });
      });
    },
  };
  return R;
}
const tables = db => {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, commande TEXT, statut TEXT, arret INTEGER, fini_le TEXT, cree_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS messages_attente (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, texte TEXT, author TEXT, etat TEXT)`);
};

try {
  // ======================= 1. #70 Arrêt d'un arbre et « Tout arrêter » (module, base réelle, faux moteur) =======================
  console.log('1. #70 Arrêt d’un arbre, Tout arrêter');
  const db = openDb(join(dir, 'a.db')); tables(db);
  const runner = fauxRunner(db);
  const notes = [];
  let regles = { orchestration: { profondeur_max: 4, fils_simultanes: 3, fenetre_relais_s: 1 } };
  const O = createOrchestration({ db, runner, getRegles: () => regles, notifier: (th, t) => { notes.push(th); return runner.runTurn({ thread: db.getThread(th), text: t, author: 'jacquard' }).catch(() => {}); }, machine: 'NAS' });
  const executeurs = { travaux: [{ id: 'w1', fil: null }], arretes: [], enCours() { return this.travaux; }, arreter(id) { this.arretes.push(id); return true; } };
  const A = createArretArbre({ db, runner, orchestration: O, executeurs });
  const code = db.createProject({ name: 'Banc F', kind: 'code', niveau: 'edition' });
  const racine = db.createThread({ project_id: 'jacquard', title: 'Demande de Camille' });
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Deux TP en parallèle' });
  const a1 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'TP A', consigne: 'x' });
  const a2 = O.lancer({ from: code.id, th: a1.fil, cible: code, titre: 'TP A · partie 1', consigne: 'x' });
  const a3 = O.lancer({ from: code.id, th: a2.fil, cible: code, titre: 'TP A · partie 1 · essai', consigne: 'x' });
  const a4 = O.lancer({ from: code.id, th: a1.fil, cible: code, titre: 'TP A · partie 2', consigne: 'x' });
  check('arbre lancé : 3 au travail, 1 en file', [a1, a2, a3].every(x => runner.running.has(x.fil)) && a4.en_file, JSON.stringify([a1, a2, a3, a4].map(x => x.en_file)));
  // Une tâche et des commandes PC dans l'arbre.
  const tk = db.createTask({ project_id: code.id, titre: 'Tâche du sous-fil', consigne: 'x', thread_id: a2.fil, origine: 'agent:x' });
  db.raw.prepare(`INSERT INTO pc_travaux(thread_id, commande, statut, cree_le) VALUES (?, 'dir', 'pret', ?), (?, 'build', 'en_cours', ?)`).run(a3.fil, new Date().toISOString(), a2.fil, new Date().toISOString());
  executeurs.travaux.push({ id: 'w2', fil: a3.fil });
  const r = A.arreterArbre(a1.fil, { par: 'Camille' });
  await pause(50);
  check('arrêt de l’arbre : plus rien ne tourne (fil + sous-fils + petit-fils)', [a1, a2, a3].every(x => !runner.running.has(x.fil)), [...runner.running.keys()]);
  check('…le sous-fil en file en sort', !O.enFile().length, O.enFile());
  check('…les 4 fils marqués « arrêté »', [a1, a2, a3, a4].every(x => db.getThread(x.fil).etat_orch === 'arrete'));
  check('…compte rendu : 4 fils, 3 en cours, 1 en file', r.ids.length === 4 && r.en_cours === 3 && r.en_file === 1, { ids: r.ids.length, en_cours: r.en_cours, en_file: r.en_file });
  check('…sa tâche annulée', db.getTask(tk.id).etat === 'annule' && r.taches.includes(tk.id), db.getTask(tk.id).etat);
  const pcs = db.raw.prepare(`SELECT statut, arret FROM pc_travaux ORDER BY id`).all();
  check('…commande PC pas partie annulée, commande en cours : arrêt demandé au PC', pcs[0].statut === 'annule' && pcs[1].arret === 1, pcs);
  check('…travail d’exécuteur du sous-fil arrêté (et pas celui d’un autre fil)', executeurs.arretes.join() === 'w2', executeurs.arretes);
  await pause(1500); // fenêtre de relais (1 s) dépassée
  check('le parent (fil de Camille) n’est PAS réveillé par les comptes rendus des fils arrêtés', !notes.includes(racine.id) && !runner.running.has(racine.id), notes);
  check('le message d’arrêt est dans le fil arrêté', db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(a1.fil).content.startsWith('⏹ Arrêté par Camille'));
  // Rien ne repart seul : un tour automatique (relance, suite, réveil) du fil arrêté est refusé ; un message de Camille passe.
  const refuse = await runner.runTurn({ thread: db.getThread(a2.fil), text: 'suite automatique', author: 'jacquard' }).then(() => false, e => !!e.arrete);
  check('tour automatique d’un sous-fil arrêté : refusé (garde du moteur)', refuse && !runner.running.has(a2.fil));
  O.pomper();
  check('la file ne relance rien', !runner.running.size, [...runner.running.keys()]);
  const p = runner.runTurn({ thread: db.getThread(a1.fil), text: 'reprends', author: 'proprio' });
  check('message de Camille dans le fil arrêté : il repart (et lève l’arrêt de ses sous-fils)', runner.running.has(a1.fil) && !O.estBloque(a2.fil));
  runner.tours.get(a1.fil).finir('ok'); await p;

  // Tout arrêter : deux demandes de Camille, chacune avec des sous-fils, plus une tâche de fond en file dans le moteur.
  const r1 = db.createThread({ project_id: 'jacquard', title: 'Demande 1' }); db.addMessage({ thread_id: r1.id, role: 'user', author: 'proprio', content: 'x' });
  const r2 = db.createThread({ project_id: 'jacquard', title: 'Demande 2' }); db.addMessage({ thread_id: r2.id, role: 'user', author: 'proprio', content: 'x' });
  runner.runTurn({ thread: r1, text: 'go', author: 'proprio' }).catch(() => {});
  const b1 = O.lancer({ from: 'jacquard', th: r1.id, cible: code, titre: 'Fil 1', consigne: 'x' });
  const b2 = O.lancer({ from: code.id, th: b1.fil, cible: code, titre: 'Fil 1 · sous', consigne: 'x' });
  const c1 = O.lancer({ from: 'jacquard', th: r2.id, cible: code, titre: 'Fil 2', consigne: 'x' });
  const c2 = O.lancer({ from: code.id, th: c1.fil, cible: code, titre: 'Fil 2 · sous', consigne: 'x' });
  const tf = db.createTask({ project_id: code.id, titre: 'Routine', consigne: 'x', origine: 'routine:r' }); runner.file.push(tf.id);
  check('avant : 4 au travail (racine 1 + 3 fils), 1 en file', runner.running.size === 4 && O.enFile().length === 1, { running: runner.running.size, file: O.enFile().length });
  const T = A.toutArreter({ par: 'Camille', raison: 'Tout arrêter' });
  await pause(1200);
  check('Tout arrêter : plus aucun tour en cours', !runner.running.size, [...runner.running.keys()]);
  check('…plus rien en file (fils et tâches)', !O.enFile().length && !runner.file.length && db.getTask(tf.id).etat === 'annule');
  check('…les deux arbres arrêtés (6 fils)', T.arbres === 2 && [r1.id, b1.fil, b2.fil, c1.fil, c2.fil, r2.id].every(id => T.fils.includes(id)), T);
  const nNotes = notes.length;
  await pause(1500);
  check('…et une seconde plus tard, rien n’a redémarré (aucun réveil de parent)', !runner.running.size && notes.length === nNotes);
  // L'agent principal qui fait « Tout arrêter » : il n'est pas interrompu lui-même (il finit son tour pour rendre compte).
  const pr = db.createThread({ project_id: 'jacquard', title: 'Principal' }); db.addMessage({ thread_id: pr.id, role: 'user', author: 'proprio', content: 'arrête tous les fils' });
  runner.runTurn({ thread: pr, text: 'arrête tous les fils', author: 'proprio' }).catch(() => {});
  const d1 = O.lancer({ from: 'jacquard', th: pr.id, cible: code, titre: 'Fil D', consigne: 'x' });
  const TA = A.toutArreter({ par: 'Jacquard', sauf: pr.id });
  check('tous: true depuis la conversation principale : ses fils arrêtés, elle continue son tour', runner.running.has(pr.id) && !runner.running.has(d1.fil) && TA.arretes.some(x => x.id === d1.fil));
  runner.tours.get(pr.id).finir('2 fils arrêtés');

  // ======================= 2. #69 Priorité aux demandes directes =======================
  console.log('2. #69 Priorité');
  const db2 = openDb(join(dir, 'b.db')); tables(db2);
  const run2 = fauxRunner(db2);
  regles = { orchestration: { profondeur_max: 3, fils_simultanes: 2, fils_par_projet: 0 } };
  const O2 = createOrchestration({ db: db2, runner: run2, getRegles: () => regles, notifier: () => {} });
  const pj = db2.createProject({ name: 'P', kind: 'code', niveau: 'edition' });
  const fond = db2.createThread({ project_id: 'jacquard', title: 'Évolution · lot' }); // aucun message de Camille : fond
  db2.createTask({ project_id: 'jacquard', titre: 'Évolution', consigne: 'x', thread_id: fond.id, origine: 'pilote-evolution:f1' });
  const dm = db2.createThread({ project_id: 'jacquard', title: 'Camille' }); db2.addMessage({ thread_id: dm.id, role: 'user', author: 'proprio', content: 'urgent' });
  const g1 = O2.lancer({ from: 'jacquard', th: fond.id, cible: pj, titre: 'fond 1', consigne: 'x' });
  const g2 = O2.lancer({ from: 'jacquard', th: fond.id, cible: pj, titre: 'fond 2', consigne: 'x' });
  const g3 = O2.lancer({ from: 'jacquard', th: fond.id, cible: pj, titre: 'fond 3', consigne: 'x' });
  check('le fond prend les 2 places, le 3e attend', !g1.en_file && !g2.en_file && g3.en_file);
  check('un fil de fond est reconnu comme fond, une demande de Camille non', O2.estFondFil(g1.fil) && !O2.estFondFil(dm.id));
  const h1 = O2.lancer({ from: 'jacquard', th: dm.id, cible: pj, titre: 'demande directe', consigne: 'x' });
  check('demande directe de Camille : démarre tout de suite (une place de plus quand le fond occupe tout)', !h1.en_file && run2.running.has(h1.fil), h1);
  const h2 = O2.lancer({ from: 'jacquard', th: dm.id, cible: pj, titre: 'demande directe 2', consigne: 'x' });
  check('…pas plus d’une place en plus : la 2e attend', h2.en_file);
  check('…et passe DEVANT le fond déjà en file', O2.enFile().map(x => x.thread_id).join() === [g3.fil, h2.fil].join() && O2.estFondFil(g3.fil));
  run2.tours.get(g1.fil).finir('ok'); await pause(80);
  check('une place libérée : la demande directe part avant le fond arrivé plus tôt', run2.running.has(h2.fil) && !run2.running.has(g3.fil), [...run2.running.keys()]);
  // File des tâches du moteur (fonctions pures)
  const taches = { 1: { id: 1, project_id: 'a', origine: 'routine:x' }, 2: { id: 2, project_id: 'b', origine: 'pilote-evolution:y' }, 3: { id: 3, project_id: 'c', origine: 'proprio' }, 4: { id: 4, project_id: 'd', origine: 'agent:jacquard' }, 5: { id: 5, project_id: 'e', origine: 'role:auditeur:x' } };
  const gt = id => taches[id];
  check('tâches de fond reconnues (routine, Évolution, audit), directes non', estFondTache(taches[1]) && estFondTache(taches[2]) && estFondTache(taches[5]) && !estFondTache(taches[3]) && !estFondTache(taches[4]));
  check('file des tâches : les directes d’abord, ordre d’arrivée gardé', ordreFileTaches([{ id: 1 }, { id: 3 }, { id: 2 }, { id: 4 }], gt).map(o => o.x.id).join() === '3,4,1,2');
  const act = new Map([[1, 'a'], [2, 'b']]);
  check('le plafond reste strict, même pour une tâche directe', !placeLibreTache(taches[3], { actives: act, max: 2, getTask: gt }));
  const iso = { actives: new Map([[1, 'a']]), chantiers: new Map([[1, '/chantier/1']]), max: 2 };
  check('deux chantiers distincts du même projet passent', placeLibreTache({ project_id: 'a' }, { ...iso, chantier: '/chantier/2' }));
  check('un chantier déjà occupé reste verrouillé', !placeLibreTache({ project_id: 'a' }, { ...iso, chantier: '/chantier/1' }));
  check('une tâche partagée peut côtoyer un chantier isolé', placeLibreTache({ project_id: 'a' }, iso));
  check('un chantier distinct reste soumis au plafond global', !placeLibreTache({ project_id: 'a' }, { ...iso, max: 1, chantier: '/chantier/2' }));
  check('deux tâches dans le dossier partagé restent séquentielles', !placeLibreTache({ project_id: 'a' }, { ...iso, chantiers: new Map() }));
  check('…une tâche de fond, non', !placeLibreTache(taches[5], { actives: act, max: 2, getTask: gt }));
  check('…jamais deux tâches dans le même projet', !placeLibreTache({ id: 9, project_id: 'a', origine: 'proprio' }, { actives: act, max: 2, getTask: gt }));
  const lots = { actives: new Map([[20, 'jacquard-next']]), chantiers: new Map([[20, '/chantier/20']]), max: 2 };
  const lotSuivant = { id: 21, project_id: 'jacquard-next', origine: 'pilote-evolution:z' };
  check('lots Évolution : plusieurs à la fois dans le même projet (chantier à chacun)', placeLibreTache(lotSuivant, { ...lots, chantier: '/chantier/21' }));
  check('lots Évolution : comptés dans le plafond des tâches', !placeLibreTache(taches[1], { ...lots, max: 1 }));
  check('tâche ordinaire sans chantier : une seule dans le dossier du projet', !placeLibreTache({ id: 9, project_id: 'a', origine: 'proprio' }, { actives: new Map([[1, 'a']]), max: 2 }));
  check('…places pleines de tâches directes : pas de place en plus', !placeLibreTache(taches[4], { actives: new Map([[3, 'c'], [9, 'z']]), max: 2, getTask: id => taches[id] || { origine: 'proprio' } }));

  // ======================= 3. #68 Architecture : « t'attend » seulement à raison =======================
  console.log('3. #68 Architecture');
  const db3 = openDb(join(dir, 'c.db')); tables(db3);
  db3.raw.exec(`ALTER TABLE threads ADD COLUMN etat_orch TEXT`);
  db3.raw.exec(`CREATE TABLE IF NOT EXISTS attente_taches_effacees (task_id INTEGER PRIMARY KEY, updated_at TEXT, efface_le TEXT)`);
  db3.raw.prepare(`UPDATE projects SET owner_id = 'proprio'`).run();
  const pid3 = db3.createProject({ name: 'Évolution', kind: 'projet' }).id;
  db3.raw.prepare(`UPDATE projects SET owner_id = 'proprio'`).run();
  const tache = (titre, { verdict = { complet: false, manque: ['il manque le test'] }, age_h = 1, apres = null, effacee = false, arrete = false } = {}) => {
    const th = db3.createThread({ project_id: pid3, title: titre, kind: 'tache' });
    const t = db3.createTask({ project_id: pid3, titre, consigne: 'x', thread_id: th.id, origine: 'pilote-evolution:x' });
    const quand = new Date(Date.now() - age_h * 3600e3).toISOString();
    db3.raw.prepare(`UPDATE tasks SET etat = 'bloque', verdict = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(verdict), quand, t.id);
    if (apres) { const mm = db3.addMessage({ thread_id: th.id, role: 'user', author: 'proprio', content: apres }); db3.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(new Date(Date.now() - (age_h - 0.5) * 3600e3).toISOString(), mm.id); }
    if (effacee) db3.raw.prepare(`INSERT INTO attente_taches_effacees(task_id, updated_at, efface_le) VALUES (?, ?, ?)`).run(t.id, quand, new Date().toISOString());
    if (arrete) db3.raw.prepare(`UPDATE threads SET etat_orch = 'arrete' WHERE id = ?`).run(th.id);
    return { th, t };
  };
  const vrai = tache('Vraie attente');
  const vieille = tache('Vieille de 3 jours', { age_h: 72 });
  const tranchee = tache('Camille a dit stop', { apres: 'arrête cet audit' });
  const verif = tache('Vérificateur planté', { verdict: { complet: false, manque: ["le vérificateur n'a pas pu conclure"] } });
  const eff = tache('Effacée de En attente', { effacee: true });
  const arr = tache('Arbre arrêté', { arrete: true });
  const C = createCarte({ db: db3, running: new Map() }).etat('proprio');
  const st = id => C.fils.find(f => f.id === id)?.stade, stT = id => C.taches.find(t => t.id === id)?.stade;
  check('tâche bloquée récente, montrée dans « En attente de toi » : t’attend (fil et tâche)', st(vrai.th.id) === 'attend' && stT(vrai.t.id) === 'attend', [st(vrai.th.id), stT(vrai.t.id)]);
  check('tâche bloquée de plus de 48 h : plus « t’attend » (échouée)', st(vieille.th.id) === 'echoue' && stT(vieille.t.id) === 'echoue', [st(vieille.th.id), stT(vieille.t.id)]);
  check('Camille a écrit dans le fil depuis : plus « t’attend »', st(tranchee.th.id) !== 'attend' && stT(tranchee.t.id) === 'fait', [st(tranchee.th.id), stT(tranchee.t.id)]);
  check('vérificateur qui n’a pas pu conclure : échec à relancer, pas une décision de Camille', st(verif.th.id) === 'echoue' && /vérificateur/.test(C.fils.find(f => f.id === verif.th.id).detail), C.fils.find(f => f.id === verif.th.id));
  check('effacée de « En attente de toi » : plus « t’attend »', st(eff.th.id) === 'echoue');
  check('fil arrêté avec son arbre : plus « t’attend »', st(arr.th.id) === 'echoue');
  check('compte « t’attend » de la vue : 1 seul (la vraie)', C.fils.filter(f => f.stade === 'attend').length === 1, C.fils.filter(f => f.stade === 'attend').map(f => f.title));

  // ======================= 4. #92 Archivage automatique =======================
  console.log('4. #92 Archivage automatique');
  const db4 = openDb(join(dir, 'd.db')); tables(db4);
  db4.raw.exec(`CREATE TABLE IF NOT EXISTS orch_file (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL UNIQUE)`);
  db4.raw.exec(`CREATE TABLE IF NOT EXISTS roles_permanents (role TEXT PRIMARY KEY, project_id TEXT NOT NULL, thread_id TEXT, cree_le TEXT NOT NULL)`);
  const run4 = fauxRunner(db4);
  const AR = createArchivageAuto({ db: db4, runner: run4, heures: 48, intervalleMs: 0 });
  const vieux = (titre, h = 72, o = {}) => {
    const t = db4.createThread({ project_id: 'jacquard', title: titre, ...o });
    const q = new Date(Date.now() - h * 3600e3).toISOString();
    const mm = db4.addMessage({ thread_id: t.id, role: 'assistant', author: 'claude', content: 'fini' }); db4.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(q, mm.id);
    db4.raw.prepare(`UPDATE threads SET created_at = ?, updated_at = ? WHERE id = ?`).run(q, q, t.id);
    return t;
  };
  const fini = vieux('Fini depuis 3 jours');
  const recent = vieux('Fini hier', 20);
  const demande = vieux('Attend un accord'); db4.raw.prepare(`INSERT INTO demandes(type, thread_id, titre, cree_le) VALUES ('accord', ?, 'ok ?', ?)`).run(demande.id, new Date().toISOString());
  const tacheA = vieux('Tâche en file'); db4.createTask({ project_id: 'jacquard', titre: 'x', consigne: 'x', thread_id: tacheA.id });
  const parent = vieux('Parent d’un fil actif'); const enfant = vieux('Enfant récent', 2); db4.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, enfant.id);
  const coord = db4.coordinatorThread('jacquard'); db4.raw.prepare(`UPDATE threads SET updated_at = '2026-01-01T00:00:00Z' WHERE id = ?`).run(coord.id);
  const pause4 = vieux('En pause (budget)'); db4.raw.prepare(`UPDATE threads SET etat = 'budget_atteint' WHERE id = ?`).run(pause4.id);
  const tourne = vieux('Tourne encore'); run4.running.set(tourne.id, true);
  const faits = AR.passer();
  const arch = id => db4.getThread(id).archive === 1;
  check('fil fini depuis plus de 48 h, rien d’ouvert : archivé', arch(fini.id) && faits.includes(fini.id));
  check('fil fini depuis 20 h : gardé', !arch(recent.id));
  check('demande ouverte, tâche active, pause, tour en cours : gardés', ![demande, tacheA, pause4, tourne].some(t => arch(t.id)));
  check('parent d’un sous-fil récent : gardé ; conversation principale jamais archivée', !arch(parent.id) && !arch(coord.id));
  check('liste des fils archivés automatiquement', AR.lister().fils.some(t => t.id === fini.id && t.archive_auto));
  AR.desarchiver(fini.id);
  check('Désarchiver : le fil revient', !arch(fini.id) && !AR.lister().fils.some(t => t.id === fini.id));
  AR.passer();
  check('…et n’est pas réarchivé au passage suivant (sans nouvelle activité)', !arch(fini.id));
  const autre = vieux('Autre vieux fil'); AR.passer();
  check('un autre vieux fil est archivé', arch(autre.id));
  run4.emit({ type: 'message', thread_id: autre.id, message: { id: 1 } });
  check('un nouveau message dans un fil archivé automatiquement le fait revenir', !arch(autre.id));

  // ======================= 5. Instance isolée : tâche coupée par le délai (#74) et Tout arrêter (#70) =======================
  console.log('5. Instance isolée (délai 3 s, faux modèle)');
  const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
  const P = { srv: await portLibre(), modele: await portLibre() };
  const modele = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
    const repondre = txt => {
      if (JSON.parse(b || '{}').stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: txt } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: txt } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    };
    const msgs = JSON.parse(b || '{}').messages || [], dernier = String(msgs.at(-1)?.content || '');
    if (/TACHE-T/.test(b) && /Suite automatique : ton tour précédent a été coupé/.test(dernier)) return repondre('Reprise faite. Rapport de preuve : TACHE-T terminée.');
    // Premier tour d'une tâche, conversation « HANG », suite de TACHE-U : ne répond jamais (coupé par le délai). Le reste
    // (vérificateur, résumés) : verdict complet.
    if (/^# Tâche #\d+ : TACHE-[TU]/.test(dernier) || /^HANG/.test(dernier) ||
        (/TACHE-U/.test(b) && /^\(Suite automatique/.test(dernier))) {
      // LM Studio ouvre le flux avant de produire le premier jeton. Laisser ce flux ouvert
      // exerce la coupure du modèle sans dépendre de l'attente des en-têtes HTTP.
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      return;
    }
    return repondre('{"complet": true, "manque": [], "preuves": "ok", "regles_respectees": true}');
  }).listen(P.modele, '127.0.0.1');
  const B = `http://127.0.0.1:${P.srv}`;
  const HOME = join(dir, 'home'); mkdirSync(HOME);
  const bin = join(dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "pas de claude ici" >&2\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
  const sdir = join(dir, 'srv'); mkdirSync(sdir);
  // Le faux modèle n'appelle aucun outil. Le délai testé ne doit pas dépendre du démarrage des ponts MCP.
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_TEST_DELAI_TOUR_MS: '3000', JACQUARD_TEST_SANS_PONTS_LOCAUX: '1', JACQUARD_ACCORDS_RELANCER: '0' },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
  const msgsDe = async tid => ((await f(`/api/threads/${tid}`)).messages || []);
  const tacheDe = async id => (await f('/api/tasks')).find?.(x => x.id === id) || ((await f('/api/tasks')).taches || []).find(x => x.id === id);
  try {
    await attendreServeur(B + '/api/login/etat');
    await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const prj = (await f('/api/projects', { method: 'POST', body: { name: 'Contrôle', rediger: false } })).project;
    // #74 : tâche coupée par le délai → une reprise automatique dans le même fil, sans essai compté.
    const T1 = await f('/api/tasks', { method: 'POST', body: { project_id: prj.id, titre: 'TACHE-T', consigne: 'TACHE-T : fais le travail.', lancer: true, sel: 'lmstudio:faux' } });
    let th = null, m = [];
    for (let i = 0; i < 80; i++) { await pause(250); const t = (await f(`/api/projects/${prj.id}`)).taches?.find(x => x.id === T1.id); th = t?.thread_id; if (th) { m = await msgsDe(th); if (m.some(x => /Reprise faite/.test(x.content))) break; } }
    const iCoupe = m.findIndex(x => x.role === 'assistant' && /⏹ Arrêté : délai/.test(x.content));
    const iSuite = m.findIndex(x => /^\(Suite automatique : ton tour précédent a été coupé/.test(x.content));
    check('#74 tâche coupée par le délai : la suite automatique part toute seule dans le même fil', iCoupe >= 0 && iSuite > iCoupe && m.some((x, i) => i > iSuite && /Reprise faite/.test(x.content)), JSON.stringify(m.map(x => [x.role, x.content.slice(0, 60)])));
    // Le vérificateur peut remettre le compteur à zéro. Lire les numéros d’essai au démarrage des deux tours.
    const activite = await f(`/api/activity?project=${prj.id}&thread=${th}&limit=50`);
    const essais = Object.values(activite).flatMap(a => a?.texte?.match(new RegExp(`^Tâche #${T1.id} : essai (\\d+) sur `))?.[1] || []);
    check('…premier tour et reprise automatique comptent pour un seul essai', essais.length === 2 && essais.every(n => n === '1'), essais);
    // La vérification garde le dossier partagé occupé. Attendre sa fin avant de chronométrer le scénario suivant.
    let tt;
    const finVerification = Date.now() + 45000;
    do {
      tt = (await f(`/api/projects/${prj.id}`)).taches?.find(x => x.id === T1.id);
      if (tt && !['en_cours', 'verification'].includes(tt.etat)) break;
      await pause(250);
    } while (Date.now() < finVerification);
    if (!tt || ['en_cours', 'verification'].includes(tt.etat)) throw new Error('La première tâche occupe encore le dossier après 45 s.');
    // Deux coupures d'affilée : une seule reprise, puis arrêt clair.
    const T2 = await f('/api/tasks', { method: 'POST', body: { project_id: prj.id, titre: 'TACHE-U', consigne: 'TACHE-U : long travail.', lancer: true, sel: 'lmstudio:faux' } });
    let t2 = null;
    for (let i = 0; i < 80; i++) { await pause(250); t2 = (await f(`/api/projects/${prj.id}`)).taches?.find(x => x.id === T2.id); if (t2?.etat === 'a_faire' && t2.thread_id && (await msgsDe(t2.thread_id)).filter(x => /⏹ Arrêté : délai/.test(x.content)).length >= 2) break; }
    const m2 = t2?.thread_id ? await msgsDe(t2.thread_id) : [];
    check('#74 coupée deux fois d’affilée : UNE seule reprise, puis elle s’arrête (« à faire »)', t2?.etat === 'a_faire' && m2.filter(x => /^\(Suite automatique/.test(x.content)).length === 1 && m2.filter(x => /⏹ Arrêté : délai/.test(x.content)).length === 2, JSON.stringify({ etat: t2?.etat, m: m2.map(x => x.content.slice(0, 40)) }));
    // #70 Tout arrêter sur la vraie instance : une conversation de Camille et une tâche qui travaillent.
    const c = await f('/api/threads', { method: 'POST', body: { project_id: prj.id } });
    await f(`/api/threads/${c.id}/messages`, { method: 'POST', body: { text: 'HANG : long travail', sel: 'lmstudio:faux' } });
    const T3 = await f('/api/tasks', { method: 'POST', body: { project_id: 'jacquard', titre: 'TACHE-U bis', consigne: 'TACHE-U : encore.', lancer: true, sel: 'lmstudio:faux' } });
    await pause(1200);
    const avant = await f('/api/en-cours');
    const ta = await f('/api/tout-arreter', { method: 'POST' });
    await pause(5000); // plus que le délai du tour (3 s) : aucune reprise automatique ne doit partir
    const apres = await f('/api/en-cours');
    const t3 = (await f('/api/projects/jacquard')).taches?.find(x => x.id === T3.id);
    // Le panneau montre aussi les fils qui attendent Camille, sans travail ni tour en file.
    const auTravail = agents => (agents || []).filter(a => a.etat === 'en_cours' || a.etat === 'file');
    check('#70 Tout arrêter (instance réelle) : il y avait du travail, plus rien ne tourne 5 s après', auTravail(avant.agents).length >= 2 && ta.status === 200 && Array.isArray(apres.agents) && !auTravail(apres.agents).length, JSON.stringify({ avant: avant.agents, apres: apres.agents, ta }));
    check('…la tâche est annulée (pas « bloquée », pas relancée)', t3?.etat === 'annule', t3);
    const mc = await msgsDe(c.id);
    check('…la conversation arrêtée n’a pas repris seule (aucune suite automatique)', !mc.some(x => /Suite automatique/.test(x.content)) && /⏹/.test(mc.filter(x => x.role === 'assistant').at(-1)?.content || ''), JSON.stringify(mc.map(x => x.content.slice(0, 50))));
    // Arrêt d'un arbre par la route (fil sans sous-fil) et Fils archivés (route)
    const ra = await f(`/api/fils/${c.id}/arreter-arbre`, { method: 'POST' });
    check('route arreter-arbre : répond avec la liste des fils', ra.status === 200 && ra.ids?.includes(c.id), ra);
    const fa = await f('/api/fils-archives');
    check('route fils-archives : répond (liste)', fa.status === 200 && Array.isArray(fa.fils), fa);
  } finally {
    srv.kill(); modele.close(); modele.closeAllConnections?.();
    await pause(500);
    if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
