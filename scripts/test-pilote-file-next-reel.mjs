// Pilote Évolution : file next d'après git (06/12). Bug du 05/12 11:20 au 06/12 : le Pilote répétait « file next pleine :
// 3 lot(s) attendent leur mise en service » alors que next = master — deux lots verts du 03/12 jamais repris (mises en
// service passées hors de file_next_liberer) et le lot 10 du Pilote dont le commit était sorti de next (next remis en
// arrière). Ici, avant chaque passage, la file est recalée sur le dépôt réel :
//   commit dans master → en_service ; lot du Pilote sorti de next → retiré de la file, lot « a_reproposer », fiche
//   « a_verifier » ; autre lot en retard sur master → a_reverifier (recalage) ; ni commit ni branche → retire ;
//   lot du Pilote encore dans next → gardé ; lot qui tient le verrou → jamais touché.
// Dépôt git, base et dossiers jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, heureParis, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createFileNext, decisionReelle } from '../server/file-next.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-file-reel-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const parisA = h => { const d = Date.parse('2026-12-07T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d + i * 3600e3; if (heureParis(t) === h) return t; } return d; };

try {
  // ------------------------------------------------------------------ Pur
  const L = (o = {}) => ({ id: 1, branche: 'chantier/x', etat: 'en_attente', origine: 'chantier_vert', ...o });
  check('pur : ni commit ni branche → retire', decisionReelle({ lot: L(), commit: null }).action === 'retire');
  check('pur : commit dans master → en_service', decisionReelle({ lot: L(), commit: 'a'.repeat(40), dansMaster: true }).action === 'en_service');
  check('pur : lot du Pilote absent de next → reproposer', decisionReelle({ lot: L({ origine: 'pilote' }), commit: 'a'.repeat(40), dansNext: false }).action === 'reproposer');
  check('pur : lot du Pilote dans next → garder (même si master a avancé)', decisionReelle({ lot: L({ origine: 'pilote' }), commit: 'a'.repeat(40), dansNext: true, masterDedans: false }).action === 'garder');
  check('pur : autre lot en retard sur master → a_reverifier', decisionReelle({ lot: L(), commit: 'a'.repeat(40), masterDedans: false }).action === 'a_reverifier');
  check('pur : autre lot à jour → garder', decisionReelle({ lot: L(), commit: 'a'.repeat(40), masterDedans: true }).action === 'garder');
  check('pur : lot déjà a_reverifier pas re-marqué', decisionReelle({ lot: L({ etat: 'a_reverifier' }), commit: 'a'.repeat(40), masterDedans: false }).action === 'garder');

  // ------------------------------------------------------------------ Dépôt
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  const base = g(['rev-parse', 'HEAD']);
  const brancheAvec = (nom, fichier, depuis = base) => { g(['checkout', '-q', '-b', nom, depuis]); writeFileSync(join(root, 'server', fichier), `export const x = '${nom}';\n`); g(['add', '-A']); g(['commit', '-qm', nom]); const c = g(['rev-parse', 'HEAD']); g(['checkout', '-q', 'master']); return c; };
  const cA = brancheAvec('chantier/aaaa', 'a.mjs');           // lot vert du 03/12 : jamais mis en service, master a avancé depuis
  const cB = brancheAvec('chantier/bbbb', 'b.mjs');           // mis en service hors de la file (fusion directe dans master)
  const cC = brancheAvec('chantier/cccc', 'c.mjs');           // lot du Pilote livré dans next, puis next remis en arrière
  g(['merge', '-q', '--no-edit', 'chantier/bbbb']);           // master avance (B en service)
  const master = g(['rev-parse', 'HEAD']);
  const cD = brancheAvec('chantier/dddd', 'd.mjs', master);   // lot du Pilote livré dans next et toujours dedans
  g(['branch', 'next', master]);
  g(['checkout', '-q', 'next']); g(['merge', '-q', '--no-edit', 'chantier/cccc']); g(['merge', '-q', '--no-edit', 'chantier/dddd']);
  g(['reset', '-q', '--hard', master]); g(['merge', '-q', '--no-edit', 'chantier/dddd']); g(['checkout', '-q', 'master']); // next remis en arrière : C n'y est plus
  g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  check('mise en place : C hors de next, D dans next, B dans master, A hors de master',
    (() => { const anc = (a, b) => { try { g(['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } }; return !anc(cC, 'next') && anc(cD, 'next') && anc(cB, 'master') && !anc(cA, 'master'); })());

  // ------------------------------------------------------------------ Base, file, Pilote
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  let maintenant = parisA(10), maxVerts = 10;
  const fileNext = createFileNext({ db, maintenant: () => maintenant, maxVerts: () => maxVerts });
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir, maintenant: () => maintenant });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
  const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, fileNext, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'), maintenant: () => maintenant,
    reglages: () => ({ essai: { actif: true, par_nuit: 1, par_jour: 2, simultanes: 1 }, max_echecs: 2, relecture: false, banc_interface: false }),
    executer: () => ({ code: 0, sortie: 'ok' }), essaiDemarrage: async () => ({ ok: true }) });

  const titres = ['Le total arrondit mal les centimes', 'La date du rappel est décalée d’un jour', 'Le résumé du fil coupe le dernier mot', 'L’export CSV perd les accents'];
  const fiches = titres.map(t => retours.signaler({ source: 'agent', titre: t, gravite: 'genant', project_id: proj.id })?.fiche).filter(Boolean);
  check('Quatre fiches « gênant » créées', fiches.length === 4, JSON.stringify(fiches));
  const fiche = id => autoAm.fiches().find(f => f.id === id) || {};
  const [fC, fD] = fiches;
  autoAm.suivreFiche(fC, { statut: 'fait', commit: cC.slice(0, 12), raison: 'lot livré', par: 'pilote' });
  autoAm.suivreFiche(fD, { statut: 'fait', commit: cD.slice(0, 12), raison: 'lot livré', par: 'pilote' });

  const proposer = (branche, commit, origine, ficheId = null) => fileNext.proposerVert({ titre: `Lot ${branche}`, branche, commit, fiche: ficheId, tests: ['test-x.mjs'], thread_id: `fil-${branche.slice(-4)}`, project_id: 'jacquard-next', origine });
  const fa = proposer('chantier/aaaa', cA, 'chantier_vert').lot, fb = proposer('chantier/bbbb', cB, 'chantier_vert').lot;
  const fc = proposer('chantier/cccc', cC, 'pilote', fC).lot, fd = proposer('chantier/dddd', cD, 'pilote', fD).lot;
  const fe = proposer('chantier/eeee', 'f'.repeat(40), 'chantier_vert').lot;
  check('mise en place : 5 lots en attente dans la file', [fa, fb, fc, fd, fe].every(x => x?.etat === 'en_attente'));
  const lotEvo = (branche, ficheId, fileId) => Number(db.raw.prepare(`INSERT INTO evolution_lots (fiche, titre, thread_id, etat, branche, cree_le, maj_le, file_next) VALUES (?, ?, ?, 'livre', ?, ?, ?, ?)`)
    .run(ficheId, `Lot ${branche}`, `th-${branche.slice(-4)}`, branche, new Date(maintenant - 3 * 86400e3).toISOString(), new Date(maintenant - 3 * 86400e3).toISOString(), fileId).lastInsertRowid);
  const eC = lotEvo('chantier/cccc', fC, fc.id), eD = lotEvo('chantier/dddd', fD, fd.id);
  maxVerts = 3;
  check('avant : la file se dit pleine (5/3), comme le 05/12', fileNext.pleine().pleine && fileNext.pleine().n === 5);

  // Verrou tenu sur le lot C (déploiement en cours) : il n'est pas touché.
  db.raw.prepare(`INSERT INTO file_next_verrou(id, thread_id, project_id, lot_id, pris_le, expire_le) VALUES (1, ?, 'jacquard-next', ?, ?, ?)`).run(fc.thread_id || 'fil-cccc', fc.id, new Date(maintenant).toISOString(), new Date(maintenant + 3600e3).toISOString());
  const r1 = P.reconcilierFileNext();
  const etat = id => fileNext.lots().find(x => x.id === id)?.etat;
  check('verrou tenu : le lot C n’est pas touché', etat(fc.id) === 'en_attente' && !r1.some(x => x.file === fc.id), JSON.stringify(r1));
  check('B (dans master) → en_service', etat(fb.id) === 'en_service', etat(fb.id));
  check('A (en retard sur master) → a_reverifier (recalage)', etat(fa.id) === 'a_reverifier', etat(fa.id));
  check('E (ni commit ni branche) → retire', etat(fe.id) === 'retire', etat(fe.id));
  check('D (Pilote, dans next) → gardé en attente', etat(fd.id) === 'en_attente' && P.lot(eD).etat === 'livre');
  check('notes de la file : raison écrite', /déjà dans master/.test(fileNext.lots().find(x => x.id === fb.id)?.note || ''));

  db.raw.prepare(`DELETE FROM file_next_verrou`).run();
  const r2 = P.reconcilierFileNext();
  const LC = P.lot(eC), FC = fiche(fC);
  check('C (Pilote, sorti de next) → retiré de la file avec « à reproposer »', etat(fc.id) === 'retire' && /à reproposer/.test(fileNext.lots().find(x => x.id === fc.id)?.note || ''), JSON.stringify(r2));
  check('C : lot d’Évolution « a_reproposer », plus rattaché à la file, raison écrite', LC.etat === 'a_reproposer' && LC.file_next == null && /sorti de next/.test(LC.erreur || ''), JSON.stringify(LC));
  check('C : fiche « a_verifier » (plus « fait ») avec la raison, branche gardée', FC.statut === 'a_verifier' && (FC.suivi || []).some(s => s.a === 'a_verifier' && /à reproposer/.test(s.raison || '')) && g(['rev-parse', 'chantier/cccc']) === cC, JSON.stringify(FC.suivi));
  check('second passage : rien de plus à faire sur A, B, D, E', !r2.some(x => [fa.id, fb.id, fd.id, fe.id].includes(x.file)), JSON.stringify(r2));
  check('après : la file compte seulement les vrais lots (A à revérifier + D) : 2/3, plus pleine', !fileNext.pleine().pleine && fileNext.pleine().n === 2, JSON.stringify(fileNext.pleine().lots.map(x => [x.id, x.etat])));

  // Relecture Codex (06/12) : le SHA enregistré fait foi. F a un SHA disparu et sa branche a été recréée sur master :
  // avant, la tête de branche (= master) le faisait passer « en service » alors que le correctif n'a jamais été livré.
  g(['branch', 'chantier/ffff', 'master']);
  const ff = proposer('chantier/ffff', 'e'.repeat(40), 'chantier_vert').lot;
  P.reconcilierFileNext();
  check('F (SHA disparu, branche recréée sur master) → retire, jamais en_service', etat(ff.id) === 'retire', etat(ff.id));
  // next illisible : une erreur de git n'est pas une absence ; D (Pilote, dans next) n'est pas remis à reproposer.
  g(['branch', '-m', 'next', 'next-cache']);
  const r3 = P.reconcilierFileNext();
  g(['branch', '-m', 'next-cache', 'next']);
  check('next illisible : rien n’est recalé, D gardé', r3.length === 0 && etat(fd.id) === 'en_attente' && P.lot(eD).etat === 'livre', JSON.stringify(r3));

  // Passage du Pilote : la file est recalée d'elle-même et le Pilote n'est plus bloqué par des lots fantômes.
  // Règle du 07/12 : le plafond du Pilote ne compte que SES lots (D) ; A (chantier_vert d'un autre fil) reste visible.
  maxVerts = 1;
  check('plafond 1 : D (lot du Pilote) prend sa seule place → le Pilote attend (1 lot compté, A à part)', (() => { const p = P.passage({ origine: 'test' }); const q = fileNext.pleine({ origine: 'pilote' }); return p.file_pleine && /1 lot\(s\)/.test(p.info || '') && q.autres.some(x => x.id === fa.id); })());
  maxVerts = 2;
  check('plafond 2 : file pleine au total (A + D), mais A n’est pas au Pilote : places du Pilote 1/2', fileNext.pleine().pleine && !fileNext.pleine({ origine: 'pilote' }).pleine && fileNext.pleine({ origine: 'pilote' }).n === 1);
  g(['merge', '-q', '--no-edit', 'chantier/aaaa']); // A mis en service à la main (hors file) : le passage suivant le voit
  maintenant += 3600e3;
  const p = P.passage({ origine: 'test' });
  check('A fusionné dans master hors file → en_service au passage suivant', etat(fa.id) === 'en_service', etat(fa.id));
  check('passage : plus de « file next pleine », un chantier est lancé', !p.file_pleine && (p.lances || []).length === 1, JSON.stringify(p));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
