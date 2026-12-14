// Pilote Évolution, lot 12 du 07/12 : deux causes d'échec corrigées hors noyau.
//   1. Un chantier du Pilote n'est JAMAIS remis à jour sur next à la reprise (sansResynchro) ; sa base (pointe de next au
//      lancement) est notée et le diff du lot se mesure base..branche. Une fusion dans le chantier, ou une base sortie de
//      next (next refait), est refusée : le lot embarquerait des commits qui ne sont pas les siens.
//   2. Preuve « échoue sans le correctif » imposée : les tests ajoutés/modifiés par le lot sont rejoués sur sa base par
//      scripts/tester-avant-correctif.mjs ; aucun test, ou un test qui passe déjà sur la base → lot refusé.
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

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-base-preuve-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

try {
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'server', 'garde.mjs'), 'export const g = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  writeFileSync(join(root, 'scripts', 'tester-avant-correctif.mjs'), '// simulé par l’exécuteur du test\n');
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']);
  const nextDir = join(root, 'data', 'jacquard-next');
  g(['worktree', 'add', '-q', nextDir, 'next']);
  const avancerNext = (fichier, contenu, msg) => { writeFileSync(join(nextDir, fichier), contenu); g(['add', '-A'], nextDir); g(['commit', '-qm', msg], nextDir); return g(['rev-parse', 'HEAD'], nextDir); };

  // ------------------------------------------------------------------ 1. chantiers.mjs : sansResynchro
  {
    const ch = createChantiers({ root, dossier: join(dir, 'ch-unit'), sansResynchro: th => th === 'fil-fige' });
    const dF = ch.assurer('fil-fige').dir, dL = ch.assurer('fil-libre').dir;
    for (const d of [dF, dL]) { writeFileSync(join(d, 'server', 'outil.mjs'), 'export const v = 9;\n'); g(['add', '-A'], d); g(['commit', '-qm', 'travail'], d); }
    const pointeF = g(['rev-parse', 'HEAD'], dF);
    avancerNext('server/garde.mjs', 'export const g = 2;\n', 'groupe en test (noyau)');
    ch.assurer('fil-fige'); ch.assurer('fil-libre');
    check('Chantier figé (lot du Pilote) : pas remis à jour sur next à la reprise (pointe inchangée, aucune fusion)', g(['rev-parse', 'HEAD'], dF) === pointeF && !g(['rev-list', '--merges', 'HEAD'], dF));
    check('Chantier ordinaire : toujours remis à jour sur next (fusion), comportement inchangé', !!g(['rev-list', '--merges', 'HEAD'], dL));
  }

  // ------------------------------------------------------------------ 2. Pilote
  const db = openDb(join(dir, 'u.db'));
  // Même branchement que server/runner.mjs : un fil qui porte un lot d'Évolution n'est jamais resynchronisé.
  const chantiers = createChantiers({ root, sansResynchro: th => { try { return !!db.raw.prepare(`SELECT 1 x FROM evolution_lots WHERE thread_id = ? LIMIT 1`).get(th); } catch { return false; } } });
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { planFil: { lire: () => ({ items: [{ texte: 'E1 Valeur attendue' }] }) }, bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();

  // Exécuteur simulé : tous les tests verts ; la preuve (tester-avant-correctif) rend PREUVE (0 = échoue sur la base).
  let PREUVE = 0; const preuves = [];
  const executer = (cmd, args, o = {}) => {
    if (args.includes('scripts/tester-avant-correctif.mjs')) { preuves.push({ args, cwd: o.cwd }); return { code: PREUVE, sortie: PREUVE === 0 ? 'Preuve : tous les tests échouent sur la base' : 'scripts/test-x.mjs PASSE déjà sur la base' }; }
    return { code: 0, sortie: 'ok' };
  };
  const maintenant = Date.parse('2026-12-05T00:04:00Z');
  const P = createPiloteEvolution({ integration: null /* le banc fait bouger next lui-même (garde du 07/12 testée à part) */, db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
    reglages: () => ({ plafond_jour: 20, par_passage: 1, par_passage_nuit: 1, simultanes: 3, max_echecs: 5, relecture: false, banc_interface: false }),
    maintenant: () => maintenant, executer, essaiDemarrage: async () => ({ ok: true }) });
  const lancer = titre => {
    retours.signaler({ source: 'agent', titre, gravite: 'bloquant', project_id: proj.id });
    const r = P.passage({ origine: 'test' }); const lot = r.lances?.[0];
    if (!lot?.thread_id) throw new Error(`aucun chantier lancé (${titre}) : ${r.info || JSON.stringify(r)}`);
    return { ...lot, dir: chantiers.dirDe(lot.thread_id) };
  };
  const travailler = (lot, { valeur, test = true }) => {
    writeFileSync(join(lot.dir, 'server', 'outil.mjs'), `export const v = ${valeur};\n`);
    const autoRelecture = Array.from({ length: 6 }, (_, i) => 'A' + (i + 1) + ' : valeur constante sans effet externe').join('\n');
    db.addMessage({ thread_id: lot.thread_id, role: 'assistant', author: 'codeur', content: `E1 : FAIT — server/outil.mjs:1 scripts/test-outil-${valeur}.mjs\n${autoRelecture}` });
    if (test) writeFileSync(join(lot.dir, 'scripts', `test-outil-${valeur}.mjs`), `import { v } from '../server/outil.mjs';\nif (v !== ${valeur}) process.exit(1);\n`);
    g(['add', '-A'], lot.dir); g(['commit', '-qm', `outil ${valeur}`], lot.dir);
  };
  const finir = async lot => { db.updateTask(lot.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot.task_id)); return P.lot(lot.lot); };
  const tests = L => JSON.parse(L.tests || '{}');

  // 2a. Base notée + preuve rejouée et réussie → lot livré, même si next a avancé (noyau) pendant le travail.
  {
    const nextAvant = g(['rev-parse', 'next']);
    const a = lancer('La valeur de outil.mjs est fausse (doit valoir 2)');
    check('Base du lot notée au lancement = pointe de next', P.lot(a.lot).base === nextAvant, `${P.lot(a.lot).base} / ${nextAvant}`);
    check('La consigne du chantier impose la preuve, base comprise', /OBLIGATOIRE : ton test doit ÉCHOUER sans ton correctif/.test(db.getTask(a.task_id)?.prompt || db.getTask(a.task_id)?.consigne || JSON.stringify(db.getTask(a.task_id))) && JSON.stringify(db.getTask(a.task_id)).includes(`--base ${nextAvant}`));
    travailler(a, { valeur: 2 });
    avancerNext('server/garde.mjs', 'export const g = 3;\n', 'autre lot dans next (noyau)');
    chantiers.assurer(a.thread_id);
    check('Reprise du chantier d’un lot : aucune fusion de next', !g(['rev-list', '--merges', `${nextAvant}..HEAD`], a.dir));
    PREUVE = 0; const n = preuves.length;
    const L = await finir(a); const pr = tests(L).preuve;
    check('Lot prouvé (test rouge sur la base, vert avec) : livré, pas « noyau » malgré garde.mjs changé dans next', L.etat === 'livre' && !/noyau/.test(L.erreur || ''), `${L.etat} — ${L.erreur}`);
    check('… preuve rejouée par Jacquard sur la base notée, avec le test du lot', preuves.length === n + 1 && preuves.at(-1).args.includes('scripts/test-outil-2.mjs') && preuves.at(-1).args.at(-1) === nextAvant && preuves.at(-1).cwd === a.dir, JSON.stringify(preuves.at(-1)));
    check('… preuve gardée dans le lot (ok, base, tests)', pr?.ok === true && pr.base === nextAvant.slice(0, 12) && pr.tests?.join() === 'scripts/test-outil-2.mjs', JSON.stringify(pr));
  }

  // 2b. Aucun test ajouté ou modifié → refusé.
  {
    const b = lancer('Le calcul du total arrondit mal les centimes');
    travailler(b, { valeur: 3, test: false });
    const L = await finir(b);
    check('Lot sans test : refusé (« aucun test ajouté »)', L.etat === 'echec' && /aucun test ajouté ou modifié/.test(L.erreur || ''), `${L.etat} — ${L.erreur}`);
  }

  // 2c. Test qui passe déjà sur la base → refusé.
  {
    const c = lancer('Le libellé du rapport mensuel est tronqué');
    travailler(c, { valeur: 4 });
    PREUVE = 1;
    const L = await finir(c);
    check('Test qui passe déjà sans le correctif : refusé, raison claire', L.etat === 'echec' && /passe déjà sans le correctif/.test(L.erreur || '') && tests(L).preuve?.ok === false, `${L.etat} — ${L.erreur}`);
    PREUVE = 0;
  }

  // 2c bis. Nouveau test + test existant seulement ajusté (fixture) : la preuve porte sur le NOUVEAU test seul.
  {
    const c = lancer('Le compteur de la page Fichiers reste à zéro');
    writeFileSync(join(c.dir, SUITE_GARDE[0]), '// garde, fixture ajustée\n');
    travailler(c, { valeur: 7 });
    const n = preuves.length;
    const L = await finir(c);
    const p = preuves.at(-1);
    check('Test existant ajusté + test neuf : preuve sur le seul test neuf, lot livré', L.etat === 'livre' && preuves.length === n + 1 && p.args.includes('scripts/test-outil-7.mjs') && !p.args.includes(SUITE_GARDE[0]), `${L.etat} — ${L.erreur} — ${JSON.stringify(p?.args)}`);
  }

  // 2d. Fusion dans le chantier (next fusionné à la main) → refusé.
  {
    const d = lancer('Le tri des colonnes du tableau est inversé');
    travailler(d, { valeur: 5 });
    avancerNext('server/garde.mjs', 'export const g = 4;\n', 'groupe en test');
    g(['merge', '-q', '--no-edit', 'next'], d.dir);
    const L = await finir(d);
    check('Chantier qui contient une fusion : refusé, à refaire sur un chantier neuf', L.etat === 'echec' && /contient 1 fusion/.test(L.erreur || ''), `${L.etat} — ${L.erreur}`);
  }

  // 2e. next refait pendant le codage : rejouer seulement les commits du lot.
  {
    const avant = g(['rev-parse', 'next']);
    avancerNext('server/garde.mjs', 'export const g = 5;\n', 'groupe en test, retiré ensuite');
    const e = lancer('Le bouton Exporter ne fait rien');
    travailler(e, { valeur: 6 });
    g(['reset', '-q', '--hard', avant], nextDir); // groupe retiré : next refait sans lui
    const source = g(['rev-parse', 'HEAD'], e.dir);
    const L = await finir(e);
    const livraison = JSON.parse(L.livraison || '{}');
    check('Recalage tracé et branche d’origine conservée', livraison.recalage?.de === P.lot(e.lot).base
      && livraison.recalage.a === avant && g(['rev-parse', 'HEAD'], e.dir) === source
      && g(['rev-parse', livraison.branche]) === livraison.recalage.commit, JSON.stringify(livraison));
    check('Base sortie de next : seul le correctif est rejoué et livré', L.etat === 'livre' && g(['show', 'next:server/outil.mjs']).includes('6') && g(['show', 'next:server/garde.mjs']) === g(['show', avant + ':server/garde.mjs']), `${L.etat} — ${L.erreur}`);
  }
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
