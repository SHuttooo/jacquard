// Pilote Évolution : places de la file next comptées sur SES lots seulement (07/12). Le 07/12 de 03 h à 12 h, le Pilote
// répétait « file next pleine : 3 lots » : trois lots chantier_vert d'autres fils (groupe3) attendaient « ok next ».
//   1. trois lots d'autres fils dans la file → le Pilote lance quand même (ils restent visibles dans la file) ;
//   2. trois lots du Pilote → il attend, comme avant ;
//   3. un lot du Pilote qui touche les MÊMES fichiers qu'un lot d'un autre fil en attente → pas livré, reste « vert »
//      avec la raison ; fichiers différents → livré et entré dans la file malgré les lots des autres.
// Dépôt git et base jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createFileNext } from '../server/file-next.mjs';
import { createRunner } from '../server/runner.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { regEvolution } from '../web/retours-evolution.js';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-places-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

try {
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  for (const f of ['outil', 'autre', 'troisieme', 'quatrieme']) writeFileSync(join(root, 'server', `${f}.mjs`), 'export const v = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  // Lots d'autres fils (chantier_vert), chacun sur sa branche : X touche server/outil.mjs, Y et Z d'autres fichiers.
  const brancheAutre = (nom, fichier) => { g(['checkout', '-q', '-b', nom, 'master']); writeFileSync(join(root, 'server', fichier), `export const v = '${nom}';\n`); g(['add', '-A']); g(['commit', '-qm', nom]); const c = g(['rev-parse', 'HEAD']); g(['checkout', '-q', 'master']); return c; };
  const cX = brancheAutre('chantier/xxxx', 'outil.mjs'), cY = brancheAutre('chantier/yyyy', 'troisieme.mjs'), cZ = brancheAutre('chantier/zzzz', 'quatrieme.mjs');

  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  let maintenant = Date.parse('2026-12-05T00:04:00Z');
  const fileNext = createFileNext({ db, maintenant: () => maintenant, maxVerts: () => 3 });
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
  let places = 4;
  const P = createPiloteEvolution({ placesAgents: () => places, db, runner, autoAm, retours, root, chantiers, fileNext, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
    reglages: () => ({ plafond_jour: 20, par_passage: 1, par_passage_nuit: 1, simultanes: 3, max_echecs: 5, relecture: false, banc_interface: false, preuve_avant_correctif: false }),
    maintenant: () => maintenant, executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }), journal: m => { if (process.env.DBG) console.log('J', m); } });

  check('Le Pilote suit le réglage partagé de quatre places', P.etat().reglages.simultanes_max === 4);
  places = 1;
  check('Une baisse à une place est appliquée dès la lecture suivante', P.etat().reglages.simultanes_max === 1);

  const proposer = (branche, commit, origine) => fileNext.proposerVert({ titre: `Lot ${branche}`, branche, commit, tests: ['test-x.mjs'], thread_id: `fil-${branche.slice(-4)}`, project_id: 'jacquard-next', origine }).lot;
  const autres = [proposer('chantier/xxxx', cX, 'chantier_vert'), proposer('chantier/yyyy', cY, 'chantier_vert'), proposer('chantier/zzzz', cZ, 'chantier_vert')];
  check('mise en place : 3 lots d’autres fils en attente, file pleine au total (3/3)', autres.every(x => x?.etat === 'en_attente') && fileNext.pleine().pleine && fileNext.pleine().n === 3);

  // 1. Trois lots d'autres fils : le Pilote n'est plus bloqué.
  const q = fileNext.pleine({ origine: 'pilote' });
  check('places du Pilote : 0/3, les 3 autres lots restent visibles (autres)', !q.pleine && q.n === 0 && q.autres.length === 3, JSON.stringify(q));
  const lancer = titre => {
    retours.signaler({ source: 'agent', titre, gravite: 'bloquant', project_id: proj.id });
    const r = P.passage({ origine: 'test' }); return { r, lot: r.lances?.[0], dir: r.lances?.[0] && chantiers.dirDe(r.lances[0].thread_id) };
  };
  const a = lancer('La valeur de outil.mjs est fausse');
  check('Passage : plus de « file next pleine », un chantier lancé malgré les 3 lots des autres', !a.r.file_pleine && !!a.lot?.thread_id, JSON.stringify(a.r));

  runner.tachesActives = () => ({ actives: [], file: [a.lot.task_id], raisons: { [a.lot.task_id]: 'Plafond des agents atteint' } });
  const etatFile = P.etat();
  check('un lot en file est compté comme tel, avec sa raison', etatFile.lots_au_travail === 0 && etatFile.lots_en_file === 1 && etatFile.lots[0].attente_tache === 'Plafond des agents atteint');
  const fetchReel = globalThis.fetch;
  try {
    globalThis.fetch = async path => ({ ok: true, json: async () => path === '/api/evolution/pilote' ? etatFile : {} });
    const vue = { querySelector: () => ({ querySelectorAll: () => [] }), querySelectorAll: () => [] };
    await regEvolution(vue, null);
    check('la page affiche les compteurs et la raison de l’attente', vue.innerHTML.includes('0 lots au travail / 1 en file') && /En file<\/span>.*Plafond des agents atteint/.test(vue.innerHTML));
  } finally { globalThis.fetch = fetchReel; }
  runner.tachesActives = () => ({ actives: [a.lot.task_id], file: [] });
  const etatTravail = P.etat();
  check('le lot admis passe de la file au travail', etatTravail.lots_au_travail === 1 && etatTravail.lots_en_file === 0 && !etatTravail.lots[0].attente_tache);

  // 3a. Même fichier qu'un lot d'un autre fil (X, server/outil.mjs) → pas livré, reste vert avec la raison.
  const finir = async (x, fichier) => {
    writeFileSync(join(x.dir, 'server', fichier), `export const v = ${100 + Number(x.lot.lot)};\n`); g(['add', '-A'], x.dir); g(['commit', '-qm', `correctif ${fichier}`], x.dir);
    db.updateTask(x.lot.task_id, { etat: 'fait' }); await P.surTache(db.getTask(x.lot.task_id)); return P.lot(x.lot.lot);
  };
  const nextAvant = g(['rev-parse', 'next']);
  const La = await finir(a, 'outil.mjs');
  check('Mêmes fichiers qu’un lot d’un autre fil : pas livré, reste « vert », raison nommant le lot et le fichier', La.etat === 'vert' && /mêmes fichiers que le lot \d+ de la file next \(chantier\/xxxx\) — server\/outil\.mjs/.test(La.erreur || '') && g(['rev-parse', 'next']) === nextAvant, `${La.etat} — ${La.erreur}`);
  // L'autre lot sort de la file (retiré par l’utilisateur) → au tick suivant, le lot du Pilote est livré.
  fileNext.retirer(autres[0].id, { note: 'retiré (essai)' });
  await P.livrer(P.lot(a.lot.lot));
  const La2 = P.lot(a.lot.lot);
  check('Conflit levé (lot X retiré) : livré dans next et entré dans la file', La2.etat === 'livre' && !!La2.file_next, `${La2.etat} — ${La2.erreur}`);

  // 3b. Fichier différent (Y et Z touchent d'autres fichiers) → livré, entre dans la file malgré les lots des autres.
  const b = lancer('Le libellé de autre.mjs est tronqué');
  const Lb = await finir(b, 'autre.mjs');
  check('Fichier différent : livré et entré dans la file (2 lots d’autres fils + lots du Pilote)', Lb.etat === 'livre' && !!Lb.file_next, `${Lb.etat} — ${Lb.erreur}`);

  // 2. Trois lots du Pilote dans la file → il attend, comme avant.
  const c = lancer('Le tri de autre.mjs est inversé');
  const Lc = await finir(c, 'autre.mjs');
  check('Troisième lot du Pilote livré (3 places du Pilote prises)', Lc.etat === 'livre' && fileNext.pleine({ origine: 'pilote' }).n === 3, `${Lc.etat} — ${Lc.erreur} — ${JSON.stringify(fileNext.pleine({ origine: 'pilote' }).n)}`);
  maintenant += 3600e3;
  retours.signaler({ source: 'agent', titre: 'Le compteur reste à zéro', gravite: 'bloquant', project_id: proj.id });
  const r = P.passage({ origine: 'test' });
  check('3 lots du Pilote dans la file : il attend (« file next pleine : 3 lot(s) »)', r.file_pleine && /3 lot\(s\)/.test(r.info || ''), JSON.stringify(r));
  // Le moteur réel réserve des chantiers git distincts et réveille la file à la libération d’une place.
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => ({}) });
  const gates = [];
  const faux = { id: 'faux', type: 'faux', modele_defaut: 'test', status: async () => ({ ok: true }),
    async *chat() {
      if (gates.length) await gates.shift();
      yield { type: 'text', text: '{"complet":true,"manque":[],"preuves":"ok","regles_respectees":true}' };
      yield { type: 'done' };
    } };
  const moteur = createRunner({ db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => ({ roles: { chat: ['faux:test'] } }), getProviders: () => ({ list: [faux], byId: { faux } }), token: 'test', port: 1,
    simultanesTaches: () => 2 });
  const deuxPlaces = Promise.withResolvers();
  const taches = (projet, n) => Array.from({ length: n }, (_, i) => db.createTask({
    project_id: projet, titre: `Ordonnancement ${i + 1}`, consigne: 'Vérifier la file', max_essais: 1,
  }));
  const lancerTaches = ts => ts.map(t => moteur.runTask(t.id, { sel: 'faux:test' }));
  const iso = taches('jacquard-next', 3);
  gates.push(deuxPlaces.promise, deuxPlaces.promise);
  const runsIso = lancerTaches(iso);
  const etaIso = moteur.tachesActives();
  const chemins = iso.slice(0, 2).map(t => moteur.chantiers.dirDe(db.getTask(t.id).thread_id));
  check('moteur : deux tâches dans de vrais chantiers distincts, troisième en file au plafond',
    etaIso.actives.join() === iso.slice(0, 2).map(t => t.id).join() && etaIso.file.includes(iso[2].id)
    && chemins[0] !== chemins[1] && chemins.every(chemin => g(['rev-parse', '--is-inside-work-tree'], chemin) === 'true'), JSON.stringify(etaIso));
  for (let i = 0; i < 80 && gates.length; i++) await new Promise(resolve => setTimeout(resolve, 25));
  check('les deux tours isolés atteignent le modèle local de test avant libération', gates.length === 0 && moteur.tachesActives().actives.length === 2, JSON.stringify(moteur.tachesActives()));
  deuxPlaces.resolve();
  await Promise.all(runsIso);
  for (let i = 0; i < 80 && db.getTask(iso[2].id).essais === 0; i++) await new Promise(resolve => setTimeout(resolve, 25));
  check('moteur : une place libérée fait partir la tâche isolée suivante', db.getTask(iso[2].id).essais > 0);
  for (let i = 0; i < 80 && moteur.tachesActives().actives.length; i++) await new Promise(resolve => setTimeout(resolve, 25));

  const partagees = taches(proj.id, 2);
  const unePlace = Promise.withResolvers();
  gates.push(unePlace.promise);
  const runsPartagees = lancerTaches(partagees);
  const etaPartage = moteur.tachesActives();
  check('moteur : deux tâches sans chantier restent séquentielles malgré la place libre',
    etaPartage.actives.includes(partagees[0].id) && etaPartage.file.includes(partagees[1].id)
    && etaPartage.raisons[partagees[1].id] === 'Dossier du projet déjà occupé', JSON.stringify(etaPartage));
  unePlace.resolve();
  await Promise.all(runsPartagees);
  for (let i = 0; i < 80 && db.getTask(partagees[1].id).essais === 0; i++) await new Promise(resolve => setTimeout(resolve, 25));
  check('moteur : la seconde tâche part quand le dossier est libéré', db.getTask(partagees[1].id).essais > 0);
  for (let i = 0; i < 80 && moteur.tachesActives().actives.length; i++) await new Promise(resolve => setTimeout(resolve, 25));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
