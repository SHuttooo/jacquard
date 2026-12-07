// Outils de coordination et fiabilité (audit du 29/11) : lister_fils, ids complets de etat_chantiers et lire_fil par
// préfixe, validation des arguments des outils MCP (les deux serveurs), motif absolu de lister_fichiers. Sans modèle.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { validerArguments } from '../server/valider-args.mjs';
import { resoudreFil, enrichirChantiers } from '../server/fils-ids.mjs';
import { createSurveillanceMuet } from '../server/fil-muet.mjs';
import { niveauHerite } from '../server/heritage.mjs';
import { createAccords } from '../server/accords.mjs';
import { createRoutines, retardMinutes, passagesManques } from '../server/routines.mjs';
import { createRemontees, empreinteBug } from '../server/remontees.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-coord-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// Faux moteur : chaque tour attend qu'on le termine à la main (comme test-orchestration).
function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), activite = [], stops = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  return {
    bus, running, emit, activite, tours, stops,
    logActivity: a => { activite.push(a); db.raw.prepare(`INSERT INTO activity(project_id, thread_id, agent, texte, niveau, at) VALUES (?, ?, ?, ?, ?, ?)`).run(a.project_id ?? null, a.thread_id ?? null, a.agent ?? null, a.texte, a.niveau || 'info', new Date().toISOString()); },
    stop: (id, raison) => { stops.push([id, raison]); tours.get(id)?.finir('⏹ Interrompu.'); },
    runTurn({ thread, text }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author: 'jacquard', content: text });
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
}

// Client JSON-RPC minimal vers un serveur MCP (processus enfant).
function clientMcp(fichier, env, cwd = ROOT) {
  const p = spawn(process.execPath, [join(ROOT, 'server', fichier)], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; const att = new Map(); let n = 0;
  p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const rpc = (method, params) => new Promise(r => { const id = ++n; att.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); setTimeout(() => r({ timeout: true }), 15000); });
  return { rpc, call: async (name, a) => (await rpc('tools/call', { name, arguments: a })).result, fin: () => p.kill() };
}

try {
  const db = openDb(join(dir, 'u.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const runner = fauxRunner(db);
  const O = createOrchestration({ db, runner, getRegles: () => ({ orchestration: { profondeur_max: 3, fils_simultanes: 1 } }), machine: 'NAS' });
  const code = db.createProject({ name: 'Banc coordination', kind: 'code', niveau: 'edition' });
  const autre = db.createProject({ name: 'Autre banc', kind: 'general', niveau: 'edition' });
  const racine = db.coordinatorThread('jacquard');
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Fais deux choses' });

  // ======================= 1. lister_fils =======================
  const a = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Analyse A', consigne: 'x' });
  const b = O.lancer({ from: 'jacquard', th: racine.id, cible: autre, titre: 'Analyse B', consigne: 'y' });
  runner.logActivity({ project_id: code.id, thread_id: a.fil, agent: 'claude', texte: 'Lit server/index.mjs' });
  let l = O.listerFils();
  const la = l.fils.find(x => x.id === a.fil), lb = l.fils.find(x => x.id === b.fil);
  check('lister_fils : id complet, titre, état, dernière activité, en cours depuis', la && la.id.length > 8 && la.titre === 'Analyse A' && la.etat === 'en_cours' && la.etat_lib === 'travaille' && !!la.derniere_activite && /Lit server/.test(la.derniere_action || '') && !!la.en_cours_depuis && la.parent === racine.id, JSON.stringify(la));
  check('lister_fils : le fil en file d’attente avec sa position', lb && lb.etat === 'file' && lb.position_file === 1, JSON.stringify(lb));
  check('lister_fils : le fil racine (L’utilisateur) est listé aussi, les actifs en premier', l.fils.some(x => x.id === racine.id) && ['en_cours', 'file'].includes(l.fils[0].etat), JSON.stringify(l.fils.map(x => x.etat)));
  check('lister_fils : filtre par projet', O.listerFils(() => true, { projet: autre.id }).fils.every(x => x.projet === autre.id) && O.listerFils(() => true, { projet: autre.id }).total === 1);
  check('lister_fils : filtre « actifs » et par libellé', O.listerFils(() => true, { etat: 'actifs' }).total === 2 && O.listerFils(() => true, { etat: 'travaille' }).fils.map(x => x.id).join() === a.fil);
  check('lister_fils : visibilité (autre compte masqué)', !O.listerFils(pid => pid !== autre.id).fils.some(x => x.id === b.fil));
  runner.tours.get(a.fil).finir('résultat A');
  for (let i = 0; i < 40 && !runner.running.has(b.fil); i++) await pause(50); // la file repart après un court délai
  l = O.listerFils();
  check('lister_fils : après réponse, A « à relire » et B démarré', l.fils.find(x => x.id === a.fil)?.etat === 'a_relire' && l.fils.find(x => x.id === b.fil)?.etat === 'en_cours', JSON.stringify(l.fils.map(x => [x.titre, x.etat])));
  runner.tours.get(b.fil)?.finir('résultat B');

  // Plafond d'agents par projet (fils délégués + sous-agents internes), paramétrable (orchestration.fils_par_projet).
  {
    // Base à part : la file (orch_file) est partagée par toutes les orchestrations d'une même base.
    const db2 = openDb(join(dir, 'plafond.db'));
    db2.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
    db2.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
    const db = db2, code = db2.createProject({ name: 'Plafond A', kind: 'code', niveau: 'edition' }), autre = db2.createProject({ name: 'Plafond B', kind: 'code', niveau: 'edition' }), racine = db2.coordinatorThread('jacquard');
    const RP = fauxRunner(db2), live = new Map();
    const OP = createOrchestration({ db: db2, runner: RP, getRegles: () => ({ orchestration: { profondeur_max: 5, fils_simultanes: 10, fils_par_projet: 2 } }), getLive: id => live.get(id) || null });
    const p1 = OP.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'P1', consigne: 'x' });
    live.set(p1.fil, { tools: [{ id: 's1', name: 'Agent' }] }); // P1 lance un sous-agent interne
    const p2 = OP.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'P2', consigne: 'x' });
    const p3 = OP.lancer({ from: 'jacquard', th: racine.id, cible: autre, titre: 'P3 autre projet', consigne: 'x' });
    check('Plafond par projet : 2 agents (P1 + son sous-agent) → P2 attend, un autre projet passe', !p1.en_file && p2.en_file && !p3.en_file && RP.running.has(p3.fil), JSON.stringify([p1, p2, p3].map(x => x.en_file)));
    live.set(p1.fil, { tools: [{ id: 's1', name: 'Agent', result: 'fini' }] });
    RP.emit({ type: 'tool_result', thread_id: p1.fil, id: 's1' });
    for (let i = 0; i < 40 && !RP.running.has(p2.fil); i++) await pause(50);
    check('Plafond par projet : le sous-agent fini libère la place, P2 démarre', RP.running.has(p2.fil), JSON.stringify({ file: OP.enFile().map(r => r.thread_id === p2.fil ? 'P2' : r.thread_id), running: [...RP.running.keys()].map(id => db.getThread(id)?.title) }));
    for (const f of [p1, p2, p3]) RP.tours.get(f.fil)?.finir('ok');
    await pause(60);
  }

  // ======================= 2. ids de fils : préfixe unique, etat_chantiers enrichi =======================
  const t1 = db.createThread({ project_id: code.id, title: 'Chantier un' });
  check('resoudreFil : id complet', resoudreFil(db, t1.id)?.thread?.id === t1.id);
  check('resoudreFil : préfixe de 8 caractères unique', resoudreFil(db, t1.id.slice(0, 8))?.thread?.id === t1.id);
  check('resoudreFil : préfixe trop court refusé avec un message clair', /trop court/.test(resoudreFil(db, t1.id.slice(0, 5))?.erreur || ''));
  db.raw.prepare(`INSERT INTO threads(id, project_id, title, kind, created_at, updated_at, permissions) VALUES (?, ?, 'Jumeau 1', 'fil', ?, ?, 'auto'), (?, ?, 'Jumeau 2', 'fil', ?, ?, 'auto')`)
    .run('abcdef12-aaaa', code.id, new Date().toISOString(), new Date().toISOString(), 'abcdef12-bbbb', code.id, new Date().toISOString(), new Date().toISOString());
  const amb = resoudreFil(db, 'abcdef12');
  check('resoudreFil : préfixe ambigu → erreur et candidats (ids complets)', /ambigu/.test(amb?.erreur || '') && amb.candidats?.length === 2 && amb.candidats.every(c => c.id.length > 8));
  check('resoudreFil : filtre (autre compte) lève l’ambiguïté', resoudreFil(db, 'abcdef12', { filtre: t => t.title === 'Jumeau 2' })?.thread?.id === 'abcdef12-bbbb');
  check('resoudreFil : inconnu → null', resoudreFil(db, 'zzzzzzzzzz') === null);
  const e = enrichirChantiers(db, { chantiers: [{ fil: t1.id.slice(0, 8), branche: 'chantier/x' }, { fil: 'ffffffff' }] });
  check('etat_chantiers : fil_id complet et titre ajoutés', e.chantiers[0].fil_id === t1.id && e.chantiers[0].titre === 'Chantier un' && e.chantiers[1].fil_id === null, JSON.stringify(e.chantiers));

  // ======================= 5. Fil muet (B8) =======================
  {
    let horloge = Date.parse('2026-11-29T10:00:00Z');
    const rm = fauxRunner(db);
    rm.signesDeVie = new Map(); rm.outilsEnCours = new Map();
    const reprises = [];
    const S = createSurveillanceMuet({ db, runner: rm, maintenant: () => horloge, reprendre: (t, texte) => reprises.push([t.id, texte]) });
    const parent = db.createThread({ project_id: code.id, title: 'Parent muet' });
    const fm = db.createThread({ project_id: code.id, title: 'Fil silencieux' });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, fm.id);
    rm.running.set(fm.id, true); rm.signesDeVie.set(fm.id, horloge);
    const min = n => { horloge += n * 60e3; };
    min(3); check('Fil muet : 3 min de silence → rien', S.verifier().length === 0);
    rm.outilsEnCours.set(fm.id, [{ id: 'o1', name: 'Bash' }]);
    min(4); check('Fil muet : 7 min mais un outil en cours → rien', S.verifier().length === 0);
    rm.outilsEnCours.set(fm.id, [{ id: 'o1', name: 'Bash', result: 'ok' }]);
    db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, statut, cree_le) VALUES ('q-muet', 'permission', ?, 'accord', 'ouverte', ?)`).run(fm.id, new Date().toISOString());
    check('Fil muet : accord en attente → rien', S.verifier().length === 0);
    db.raw.prepare(`UPDATE demandes SET statut = 'validee' WHERE cle = 'q-muet'`).run();
    let f = S.verifier();
    const ligne = db.listMessages(parent.id).at(-1);
    check('Fil muet : 1er constat → alerte dans l’activité et ligne dans le fil parent', f.length === 1 && f[0].action === 'alerte' && rm.activite.some(a => a.niveau === 'alerte' && /Fil muet : aucune sortie depuis 7 min/.test(a.texte)) && ligne?.role === 'evenement' && /ne donne plus signe de vie/.test(ligne.content), JSON.stringify(f));
    rm.signesDeVie.set(fm.id, horloge); min(1);
    check('Fil muet : une sortie entre-temps → compteur remis à zéro', S.verifier().length === 0 && !S.etats.has(fm.id));
    min(6); S.verifier(); min(1); f = S.verifier();
    check('Fil muet : 2e constat → arrêt (raison « muet »)', f.some(x => x.action === 'arret') && rm.stops.some(([id, r]) => id === fm.id && r === 'muet'), JSON.stringify(f));
    rm.running.delete(fm.id); min(1); f = S.verifier();
    check('Fil muet : reprise unique une fois le fil libre', f.some(x => x.action === 'reprise') && reprises.length === 1 && /signe de vie/.test(reprises[0][1]));
    rm.running.set(fm.id, true); min(6); S.verifier(); min(1); S.verifier();
    check('Fil muet : pas de second arrêt après la reprise', rm.stops.filter(([id]) => id === fm.id).length === 1 && reprises.length === 1);
    min(4); f = S.verifier();
    check('Fil muet : aucune réponse 10 min après la reprise → alerte', f.some(x => x.action === 'alerte_reprise') && rm.activite.some(a => /toujours aucune réponse 10 min après la reprise/.test(a.texte)), JSON.stringify(f));
  }

  // ======================= 6. Héritage du niveau, doublons d'accords (B3) =======================
  check('niveauHerite : min(parent, cible), null si le parent ne restreint rien', niveauHerite('lecture', 'edition') === 'lecture' && niveauHerite('edition', 'execution') === 'edition' && niveauHerite('execution', 'edition') === null && niveauHerite('edition', 'edition') === null && niveauHerite(null, 'execution') === null && niveauHerite('bizarre', 'edition') === 'lecture');
  {
    const lecteur = db.createProject({ name: 'Projet lecture', kind: 'general', niveau: 'lecture' });
    const pl = db.createThread({ project_id: lecteur.id, title: 'Parent en lecture' });
    const RH = fauxRunner(db);
    const OH = createOrchestration({ db, runner: RH, getRegles: () => ({ orchestration: { profondeur_max: 5, fils_simultanes: 0 } }) });
    const h1 = OH.lancer({ from: lecteur.id, th: pl.id, cible: code, titre: 'Enfant', consigne: 'x' });
    check('lancer_fil : un parent en Lecture ne crée pas un fil en Édition (niveau lecture enregistré)', db.getThread(h1.fil).niveau === 'lecture' && db.getThread(h1.fil).parent_thread_id === pl.id, JSON.stringify(db.getThread(h1.fil)));
    RH.niveauDe = () => 'execution';
    const h2 = OH.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Enfant de Jacquard', consigne: 'x' });
    check('lancer_fil : parent en Exécution → le fil suit le plafond de son projet (rien d’enregistré)', db.getThread(h2.fil).niveau == null);
    RH.niveauDe = () => 'edition';
    const h3 = OH.lancer({ from: 'jacquard', th: racine.id, cible: db.createProject({ name: 'Projet exec', kind: 'code', niveau: 'execution' }), titre: 'Enfant plafonné', consigne: 'x' });
    check('lancer_fil : parent en Édition, projet en Exécution → Édition', db.getThread(h3.fil).niveau === 'edition');
    db.raw.prepare(`DELETE FROM orch_file`).run();
  }
  {
    for (const c of ['vivante INTEGER', 'par_appareil TEXT']) { try { db.raw.exec(`ALTER TABLE demandes ADD COLUMN ${c}`); } catch {} }
    const RA = fauxRunner(db); RA.enqueue = () => {};
    const A = createAccords({ db, runner: RA, root: dir });
    const fa = db.createThread({ project_id: code.id, title: 'Tâche qui écrit' });
    const d1 = A.deposer({ from: code.id, th: fa.id, outil: 'natif:Write', input: { file_path: '/x/rapport.md', content: 'v1' }, phrase: 'Écrire /x/rapport.md', cible: '/x/rapport.md' });
    const d2 = A.deposer({ from: code.id, th: fa.id, outil: 'natif:Write', input: { file_path: '/x/rapport.md', content: 'v2 (autre contenu)' }, phrase: 'Écrire /x/rapport.md', cible: '/x/rapport.md' });
    const d3 = A.deposer({ from: code.id, th: fa.id, outil: 'natif:Write', input: { file_path: '/x/autre.md', content: 'v1' }, phrase: 'Écrire /x/autre.md', cible: '/x/autre.md' });
    check('Accords : même outil + même cible dans le même fil → même numéro (contenu différent)', d2.deja && d2.id === d1.id, JSON.stringify([d1.id, d2]));
    check('Accords : autre cible → nouvelle demande', !d3.deja && d3.id !== d1.id);
  }

  // ======================= 7. Routines : retard, passages manqués, espacement, échec =======================
  {
    const now = { jour: 'lundi', date: '2026-11-30', hm: '10:30', heure: '10', jourMois: 30 };
    check('Routines : retard calculé (prévue 08:00, lancée 10:30 → 150 min)', retardMinutes('tous les jours 08:00', now) === 150 && retardMinutes('toutes les heures :10', now) === 20 && retardMinutes('lundi 10:20', now) === 10);
    check('Routines : passages manqués depuis le dernier passage (quotidien, hebdomadaire)', passagesManques('tous les jours 08:00', '2026-11-27', now).join() === '2026-11-28,2026-11-29' && passagesManques('samedi 09:00', '2026-11-20', now).join() === '2026-11-21,2026-11-28' && passagesManques('toutes les heures', '2026-11-20', now).length === 0);
    const rootR = join(dir, 'routines'); mkdirSync(join(rootR, 'config'), { recursive: true });
    writeFileSync(join(rootR, 'config', 'routines.yaml'), 'routines:\n  - id: r1\n    nom: Un\n    quand: tous les jours 08:00\n    consigne: x\n  - id: r2\n    nom: Deux\n    quand: tous les jours 08:00\n    consigne: y\n  - id: r3\n    nom: Trois\n    quand: tous les jours 08:00\n    type: sante_archives\n');
    const RR = fauxRunner(db); const notifs = [];
    RR.runTask = () => {};
    const avant = process.env.JACQUARD_TEST_DIR; process.env.JACQUARD_TEST_DIR = dir;
    const nowP = { jour: 'lundi', date: '2026-11-30', hm: '10:30', heure: '10', jourMois: 30 };
    const Rt = createRoutines({ root: rootR, db, runner: RR, contexte: { journal: () => {} }, createProject: () => null, notifier: n => notifs.push(n), heureParis: () => nowP });
    if (avant === undefined) delete process.env.JACQUARD_TEST_DIR; else process.env.JACQUARD_TEST_DIR = avant;
    const t0 = Date.parse('2026-11-30T09:30:00Z');

    let l1 = Rt.tick(t0, nowP);
    await pause(100);
    check('Routines : une seule routine confiée à un agent par passage (r1), la routine sans agent part aussi (r3 en échec : pas de brut)', l1.join() === 'r1,r3', l1.join());
    check('Routines : « lancée avec 2.5 h de retard » dans l’activité', RR.activite.some(a => /Routine « Un » lancée avec 2\.5 h de retard/.test(a.texte)), JSON.stringify(RR.activite.map(a => a.texte)));
    const r3 = db.raw.prepare(`SELECT statut, erreur FROM routine_runs WHERE routine = 'r3'`).get();
    check('Routines : un échec est noté « echec » (pas comme fait) et notifié', r3?.statut === 'echec' && notifs.some(n => /Routine en échec : Trois/.test(n.titre)) && RR.activite.some(a => /Routine « Trois » en échec/.test(a.texte)), JSON.stringify(r3));
    check('Routines : passage réussi noté « ok » avec son retard', (x => x?.statut === 'ok' && x.retard_min === 150)(db.raw.prepare(`SELECT statut, retard_min FROM routine_runs WHERE routine = 'r1'`).get()));
    check('Routines : 1 min plus tard, r2 attend encore (espacement de 2 min)', Rt.tick(t0 + 60e3, nowP).length === 0);
    check('Routines : 2 min plus tard, r2 part', Rt.tick(t0 + 120e3, nowP).join() === 'r2');
    db.raw.prepare(`UPDATE routine_runs SET jour = '2026-11-27', at = '2026-11-27T07:00:00Z' WHERE routine = 'r1'`).run();
    db.raw.prepare(`DELETE FROM routine_runs WHERE routine IN ('r2', 'r3')`).run();
    const mq = Rt.signalerManques(nowP);
    check('Routines : au démarrage, passages manqués signalés', mq.length === 1 && mq[0].manques.join() === '2026-11-28,2026-11-29' && RR.activite.some(a => /Routine « Un » : 2 passage\(s\) manqué\(s\)/.test(a.texte)), JSON.stringify(mq));
  }

  // ======================= 8. Remontée des bugs du harnais =======================
  {
    db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
    const dRem = join(dir, 'remontees');
    const Rm = createRemontees({ db, dossier: () => dRem });
    const coordNext = db.coordinatorThread('jacquard-next'), avantMsg = db.listMessages(coordNext.id).length;
    const x1 = Rm.remonter({ outil: 'lire_fil', erreur: 'Cannot read properties of undefined (fil 3f2a9c1e-77aa-4b2c)', arguments: { fil: 'abc', _project: 'p', jeton_token: 'secret' }, from: code.id, th: 'fil-1' });
    const x2 = Rm.remonter({ outil: 'lire_fil', erreur: 'Cannot read properties of undefined (fil 9b8c7d6e-1234-4b2c)', from: code.id, th: 'fil-2' });
    const x3 = Rm.remonter({ outil: 'etat_chantiers', erreur: 'git introuvable', source: 'serveur' });
    const fiche = JSON.parse(readFileSync(x1.fichier, 'utf8'));
    check('Remontée : fiche écrite dans donnees/remontees, secrets masqués', x1.ok && !x1.deja && existsSync(x1.fichier) && fiche.arguments.jeton_token === '[masqué]' && !('_project' in fiche.arguments), JSON.stringify(fiche));
    check('Remontée : même bug (ids différents) → même empreinte, compteur incrémenté', x2.deja && x2.empreinte === x1.empreinte && JSON.parse(readFileSync(x1.fichier, 'utf8')).occurrences === 2);
    const boite = db.inbox('jacquard-next');
    check('Remontée : un message par bug dans la boîte de jacquard-next, sans réveil du coordinateur', boite.length === 2 && boite.some(m => /lire_fil/.test(m.texte)) && boite.some(m => /erreur 500 automatique/.test(m.texte)) && db.listMessages(coordNext.id).length === avantMsg && x3.empreinte !== x1.empreinte, JSON.stringify(boite.map(m => m.texte)));
    check('Remontée : erreur vide refusée', !Rm.remonter({ outil: 'x', erreur: ' ' }).ok);
    check('Remontée : empreinte stable malgré nombres et ids', empreinteBug('a', 'échec 12 sur fil 0123456789abcdef') === empreinteBug('a', 'échec 7 sur fil fedcba9876543210'));
  }

  // ======================= 3. Validation des arguments =======================
  const sch = { type: 'object', properties: { motif: { type: 'string' }, dossier: { type: 'string' }, max: { type: 'number' }, mode: { type: 'string', enum: ['a', 'b'] }, tout: { type: 'boolean' } }, required: ['motif'] };
  let v = validerArguments(sch, {}, { outil: 'lister_fichiers' });
  check('Validation : requis absent → « paramètre manquant : motif ; attendus : … ; reçu : … »', !v.ok && /paramètre manquant : motif/.test(v.erreur) && /attendus : motif\* \(texte\), dossier/.test(v.erreur) && /reçu : aucun paramètre/.test(v.erreur), v.erreur);
  v = validerArguments(sch, { motif: '   ' });
  check('Validation : requis vide refusé', !v.ok && /manquant : motif/.test(v.erreur));
  v = validerArguments({ type: 'object', properties: { question: { type: 'string' }, projet: { type: 'string' } }, required: ['question'] }, { mot_cle: 'x' }, { outil: 'chercher_archive' });
  // (query, requete, recherche sont devenus des alias de question le 03/12, fiche 1211a36aea81 : on prend un nom vraiment inconnu.)
  check('Validation : nom faux (mot_cle au lieu de question) → inconnu + indice', !v.ok && /inconnu : mot_cle/.test(v.erreur) && /voulais-tu dire question/.test(v.erreur) && /reçu : mot_cle/.test(v.erreur), v.erreur);
  v = validerArguments(sch, { motif: 'x', max: '12', tout: 'true' });
  check('Validation : conversions évidentes (« 12 » → 12, « true » → true)', v.ok && v.args.max === 12 && v.args.tout === true);
  v = validerArguments(sch, { motif: 'x', max: 'beaucoup' });
  check('Validation : type faux refusé', !v.ok && /« max » doit être/.test(v.erreur));
  v = validerArguments(sch, { motif: 'x', mode: 'c' });
  check('Validation : valeur hors liste refusée', !v.ok && /« mode » doit valoir/.test(v.erreur));
  check('Validation : null facultatif ignoré', validerArguments(sch, { motif: 'x', dossier: null }).ok);
  check('Validation : propriétés inconnues ignorables (demander_permission)', validerArguments({ type: 'object', properties: { tool_name: { type: 'string' } }, required: ['tool_name'] }, { tool_name: 'Bash', autre: 1 }, { inconnues: 'ignorer' }).ok);

  // Serveur MCP « jacquard » : l'erreur part AVANT tout appel au serveur Jacquard (aucun serveur ici).
  const mj = clientMcp('mcp.mjs', { JACQUARD_URL: 'http://127.0.0.1:9', JACQUARD_ROLE: 'coordination', JACQUARD_OUTILS_MODE: 'complet' });
  await mj.rpc('initialize', {});
  const outilsCoord = (await mj.rpc('tools/list', {})).result?.tools?.map(t => t.name) || [];
  let r = await mj.call('chercher_archive', { mot_cle: 'facture' });
  check('MCP jacquard : chercher_archive avec mot_cle → erreur claire (plus de [] muet)', r?.isError && /paramètre manquant : question/.test(r.content[0].text) && /inconnu : mot_cle/.test(r.content[0].text), JSON.stringify(r));
  r = await mj.call('lire_fil', {});
  check('MCP jacquard : lire_fil sans fil → paramètre manquant', r?.isError && /manquant : fil/.test(r.content[0].text), JSON.stringify(r));
  check('lister_fils donné à la coordination', outilsCoord.includes('lister_fils'));
  mj.fin();
  const roles = {};
  for (const role of ['pilote', 'plan', 'auditeur', 'fil']) {
    const c = clientMcp('mcp.mjs', { JACQUARD_ROLE: role, JACQUARD_OUTILS_MODE: 'complet' }); await c.rpc('initialize', {});
    roles[role] = (await c.rpc('tools/list', {})).result?.tools?.map(t => t.name) || []; c.fin();
  }
  check('lister_fils donné aux rôles pilote, plan, auditeur (pas aux simples fils)', roles.pilote.includes('lister_fils') && roles.plan.includes('lister_fils') && roles.auditeur.includes('lister_fils') && !roles.fil.includes('lister_fils'));

  // Serveur MCP « jacquard-fichiers » (garde réel) : motif manquant, motif absolu, racines dans les descriptions.
  const w = join(dir, 'travail'); mkdirSync(join(w, 'docs', 'sous'), { recursive: true });
  writeFileSync(join(w, 'docs', 'a.md'), 'bonjour\n'); writeFileSync(join(w, 'docs', 'sous', 'b.md'), 'salut\n'); writeFileSync(join(w, 'c.txt'), 'x\n');
  const mf = clientMcp('mcp-fichiers.mjs', { JACQUARD_DIRS: w, JACQUARD_READ_DIRS: '/lecture/seule', JACQUARD_TMP_DIR: '', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_OUTILS: 'Read,Glob,Grep', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '' }, w);
  await mf.rpc('initialize', {});
  const desc = (await mf.rpc('tools/list', {})).result?.tools || [];
  check('jacquard-fichiers : racines lisibles dans les descriptions de lister_fichiers et chercher', ['lister_fichiers', 'chercher'].every(n => (desc.find(t => t.name === n)?.description || '').includes(w) && desc.find(t => t.name === n).description.includes('/lecture/seule')));
  r = await mf.call('lister_fichiers', {});
  check('jacquard-fichiers : lister_fichiers sans motif → erreur (plus de « (aucun fichier) »)', r?.isError && /paramètre manquant : motif/.test(r.content[0].text), JSON.stringify(r));
  r = await mf.call('chercher', { dossier: '.' });
  check('jacquard-fichiers : chercher sans motif → erreur (ne rend plus tout)', r?.isError && /manquant : motif/.test(r.content[0].text), JSON.stringify(r));
  r = await mf.call('lister_fichiers', { motif: `${w}/docs/**/*.md`.split('\\').join('/') });
  check('jacquard-fichiers : motif absolu coupé en dossier + motif relatif', !r?.isError && /sous\/b\.md/.test(r.content[0].text) && !/c\.txt/.test(r.content[0].text), JSON.stringify(r));
  r = await mf.call('lister_fichiers', { motif: '**/*.md' });
  check('jacquard-fichiers : motif relatif inchangé', !r?.isError && /docs\/a\.md/.test(r.content[0].text), JSON.stringify(r));
  r = await mf.call('chercher', { motif: 'sal(ut' });
  check('jacquard-fichiers : expression régulière illisible → erreur claire', r?.isError && /motif illisible/.test(r.content[0].text));
  mf.fin();
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
