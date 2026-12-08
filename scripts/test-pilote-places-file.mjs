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
  const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, fileNext, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
    reglages: () => ({ plafond_jour: 20, par_passage: 1, par_passage_nuit: 1, simultanes: 3, max_echecs: 5, relecture: false, banc_interface: false, preuve_avant_correctif: false }),
    maintenant: () => maintenant, executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }), journal: m => { if (process.env.DBG) console.log('J', m); } });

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
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
