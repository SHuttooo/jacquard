// Pilote Évolution : un test DÉJÀ rouge avant le changement ne fait plus échouer un lot (02/12, nuit 1 : le lot 3 a échoué
// sur scripts/test-feedback-nuit-30-11.mjs, rouge sur master indépendamment du chantier).
//   1. rouge aussi sur le commit de base du lot (rejoué dans un worktree jetable, nettoyé ensuite) → « rouge préexistant »,
//      le lot continue et une fiche à part est créée pour ce test (une seule, même s'il revient) ;
//   2. rouge listé dans config/tests-connus.yaml → préexistant sans rejeu ;
//   3. NOUVEAU rouge (vert sur la base) → le lot échoue, avec le nom exact du cas fautif et plus de diagnostic.
// Dépôt git et base jetables, aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, casEnEchec, testsConnus, finDeSortie, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-rouges-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

try {
  // ------------------------------------------------------------------ Fonctions pures
  check('testsConnus : lit echecs_connus (commentaires et guillemets ignorés)', testsConnus("# x\nechecs_connus:\n  - scripts/test-a.mjs   # lent\n  - 'scripts/test-b.mjs'\nautre:\n  - scripts/test-c.mjs\n").join() === 'scripts/test-a.mjs,scripts/test-b.mjs');
  check('casEnEchec : nom exact du cas (avant « — détail »), sans le bilan', casEnEchec('  ok  a\n  ÉCHEC Tous les tests fixent JACQUARD_LOG — scripts/x.mjs\nnot ok 3 - autre cas\n\n14 ok, 2 échec(s)').join('|') === 'Tous les tests fixent JACQUARD_LOG|autre cas', JSON.stringify(casEnEchec('  ÉCHEC Tous les tests fixent JACQUARD_LOG — scripts/x.mjs\nnot ok 3 - autre cas')));
  { const s = Array.from({ length: 60 }, (_, i) => `ligne ${i}`).join('\n'); const f = finDeSortie(s);
    check('finDeSortie : 40 dernières lignes, 1 000 caractères au plus', f.includes('ligne 59') && f.includes('ligne 20') && !f.includes('ligne 19 ') && finDeSortie('x'.repeat(5000)).length === 1000); }

  // ------------------------------------------------------------------ Mise en place
  for (const d of ['server', 'scripts', 'config']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  writeFileSync(join(root, 'config', 'tests-connus.yaml'), 'echecs_connus:\n  - scripts/test-lent.mjs   # dépend du temps réel\n');
  // test-outil : rouge partout (déjà cassé sur master) ; test-lent : cite outil.mjs, listé comme connu ; test-neuf : cite outil.mjs.
  writeFileSync(join(root, 'scripts', 'test-outil.mjs'), '// test\n');
  writeFileSync(join(root, 'scripts', 'test-lent.mjs'), "import '../server/outil.mjs';\n");
  writeFileSync(join(root, 'scripts', 'test-neuf.mjs'), "import '../server/outil.mjs';\n");
  for (const t of SUITE_GARDE) writeFileSync(join(root, t), '// garde\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev), runTask: () => {}, chantiers };
  const evoDir = join(dir, 'next-donnees', 'evolution');
  const autoAm = createAutoAmelioration({ db, competences: createCompetences({ root, dataDir: join(dir, 'data'), db }), runner, dossierEvolution: () => evoDir });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();

  // Exécuteur simulé : rouges dans le chantier selon ROUGES ; sur la base (o.base) selon ROUGES_BASE. Trace des appels.
  let ROUGES = new Set(), ROUGES_BASE = new Set(), BASE_OCCUPEE = false;
  const appels = [];
  const sortieRouge = t => `  ok  premier cas\n  ÉCHEC Le cas précis de ${t} — détail du rejet\n${Array.from({ length: 30 }, (_, i) => `  ok  cas ${i}`).join('\n')}\n\n31 ok, 1 échec(s)`;
  const executer = (cmd, args, o = {}) => {
    const t = args.at(-1); appels.push({ t, base: !!o.base, nom: o.nom, cwd: o.cwd, fichierPresent: existsSync(join(o.cwd, t)) });
    if (o.base && BASE_OCCUPEE) return { code: 75, sortie: 'lourd.sh : ABANDON', occupe: true };
    const rouge = (o.base ? ROUGES_BASE : ROUGES).has(t);
    return { code: rouge ? 1 : 0, sortie: rouge ? sortieRouge(t) : 'ok' };
  };
  // Horloge fixée dans la fenêtre de nuit (01 h 04 Paris) + par_passage_nuit: 1 : déterministe à toute heure et vérifie
  // qu'un passage nocturne ne lance pas plus d'un chantier à la fois (sinon les lots annexes saturent simultanes: 3).
  const maintenant = Date.parse('2026-12-05T00:04:00Z');
  const P = createPiloteEvolution({ db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
    reglages: () => ({ plafond_jour: 10, par_passage: 1, par_passage_nuit: 1, simultanes: 3, simultanes_max: 3, max_echecs: 5, relecture: false, banc_interface: false, preuve_avant_correctif: false }),
    maintenant: () => maintenant, executer, essaiDemarrage: async () => ({ ok: true }) });
  const passages = [];
  const passer = etape => {
    const r = P.passage({ origine: 'test' });
    passages.push({ etape, nuit: !!r.nuit, n: r.lances?.length || 0, ...(r.info ? { info: r.info } : {}) });
    const lot = r.lances?.[0];
    if (!lot?.thread_id) throw new Error(`Aucun chantier lancé au passage ${passages.length} (${etape}) : ${r.info || JSON.stringify(r)} ; passages=${JSON.stringify(passages)}`);
    return lot;
  };
  const lancer = async (titre, valeur) => {
    retours.signaler({ source: 'agent', titre, gravite: 'bloquant', project_id: proj.id });
    const lot = passer(titre);
    const d = chantiers.dirDe(lot.thread_id);
    writeFileSync(join(d, 'server', 'outil.mjs'), `export const v = ${valeur};\n`); g(['add', '-A'], d); g(['commit', '-qm', `outil ${valeur}`], d);
    db.updateTask(lot.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot.task_id));
    return { ...lot, L: P.lot(lot.lot), dir: d };
  };
  const tests = L => JSON.parse(L.tests || '{}');
  const fichesRouges = () => autoAm.fiches().filter(f => f.signal === 'test-rouge-preexistant:scripts/test-outil.mjs' || /Test déjà rouge/.test(f.titre || ''));

  // 1. Rouge déjà présent sur la base (+ un rouge listé dans tests-connus) : le lot continue, fiche à part.
  ROUGES = new Set(['scripts/test-outil.mjs', 'scripts/test-lent.mjs']); ROUGES_BASE = new Set(['scripts/test-outil.mjs']);
  const a = await lancer('La valeur de outil.mjs est fausse (doit valoir 2)', 2);
  const ta = tests(a.L), rOutil = ta.resultats?.find(x => x.test === 'scripts/test-outil.mjs'), rLent = ta.resultats?.find(x => x.test === 'scripts/test-lent.mjs');
  check('Rouge déjà présent sur la base : le lot N’ÉCHOUE PAS (vert puis livré dans next)', ['vert', 'livre'].includes(a.L.etat), `${a.L.etat} — ${a.L.erreur}`);
  check('… noté « rouge préexistant » (par la base, commit noté) et la suite des tests a continué', rOutil?.preexistant === true && rOutil.par === 'base' && !!rOutil.base && SUITE_GARDE.every(t => ta.resultats.some(x => x.test === t && x.ok)), JSON.stringify(rOutil));
  const baseRun = appels.filter(x => x.base);
  check('… rejoué UNE fois sur le commit de base, dans un worktree jetable (autre dossier que le chantier, fichier présent)', baseRun.length === 1 && baseRun[0].t === 'scripts/test-outil.mjs' && baseRun[0].cwd !== a.dir && baseRun[0].fichierPresent, JSON.stringify(baseRun));
  check('… rejeu passé par lancerProc comme les autres tests (donc lourd.sh sur le NAS, E1), nommé « (base) »', /^Pilote Évolution lot \d+ : scripts\/test-outil\.mjs \(base\)$/.test(baseRun[0]?.nom || '') && appels.filter(x => !x.base).every(x => /^Pilote Évolution lot \d+ : /.test(x.nom || '')), JSON.stringify(baseRun[0]));
  check('… worktree jetable supprimé et désinscrit', !existsSync(baseRun[0]?.cwd || 'x') && !/evolution-base-/.test(g(['worktree', 'list'])), g(['worktree', 'list']));
  check('Rouge listé dans config/tests-connus.yaml : préexistant sans rejeu sur la base', rLent?.preexistant === true && rLent.par === 'tests-connus' && !baseRun.some(x => x.t === 'scripts/test-lent.mjs'), JSON.stringify(rLent));
  check('Liste des rouges préexistants gardée dans le lot', JSON.stringify(ta.preexistants) === JSON.stringify(['scripts/test-outil.mjs', 'scripts/test-lent.mjs']) || (ta.preexistants || []).length === 2, JSON.stringify(ta.preexistants));
  const f1 = fichesRouges();
  check('Fiche à part créée pour le test déjà rouge (titre = test + cas exact)', f1.length === 1 && /scripts\/test-outil\.mjs/.test(f1[0].titre) && /Le cas précis de scripts\/test-outil\.mjs/.test(f1[0].titre) && rOutil.fiche === f1[0].id, JSON.stringify(f1.map(f => f.titre)));
  check('La fiche du lot n’est pas touchée par le rouge préexistant (fiche à part, pas d’échec compté)', !a.L.erreur);

  // 2. Nouveau rouge (vert sur la base) : le lot échoue, avec le nom exact du cas et plus de diagnostic.
  ROUGES = new Set(['scripts/test-outil.mjs', 'scripts/test-neuf.mjs']); ROUGES_BASE = new Set(['scripts/test-outil.mjs']);
  const nAvant = appels.length;
  const b = await lancer('Le calcul du total arrondit mal les centimes', 3);
  check('Nouveau rouge (vert sur la base) : le lot ÉCHOUE', b.L.etat === 'echec' && /test rouge : scripts\/test-neuf\.mjs/.test(b.L.erreur || ''), `${b.L.etat} — ${b.L.erreur}`);
  check('… erreur avec le nom exact du cas fautif', /cas en échec : Le cas précis de scripts\/test-neuf\.mjs/.test(b.L.erreur || ''), b.L.erreur);
  const tb = tests(b.L).resultats?.find(x => x.test === 'scripts/test-neuf.mjs');
  check('… diagnostic : fin de sortie sur 40 lignes (le 1er cas en échec y figure), erreur au-delà de 300 caractères', /Le cas précis/.test(tb?.fin || '') && /31 ok, 1 échec/.test(tb?.fin || '') && (b.L.erreur || '').length > 300 && (b.L.erreur || '').length <= 1000, `${(b.L.erreur || '').length}`);
  check('… le nouveau rouge a bien été rejoué sur la base (vert là-bas) avant de conclure', appels.slice(nAvant).some(x => x.base && x.t === 'scripts/test-neuf.mjs'));
  check('Le test déjà rouge revenu : toujours UNE seule fiche (dédoublonnée)', fichesRouges().length === 1, JSON.stringify(fichesRouges().map(f => [f.titre, f.occurrences])));

  // 3. Test ajouté par le chantier lui-même et rouge : forcément nouveau (absent de la base), pas de rejeu exécuté.
  ROUGES = new Set(['scripts/test-ajoute.mjs']); ROUGES_BASE = new Set(['scripts/test-ajoute.mjs']);
  retours.signaler({ source: 'agent', titre: 'Le module manque d’une couverture de test dédiée', gravite: 'bloquant', project_id: proj.id });
  const lot = passer('test ajouté par le chantier'); const d = chantiers.dirDe(lot.thread_id);
  writeFileSync(join(d, 'scripts', 'test-ajoute.mjs'), '// nouveau\n'); g(['add', '-A'], d); g(['commit', '-qm', 'test ajouté'], d);
  const n3 = appels.length;
  db.updateTask(lot.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot.task_id));
  check('Test ajouté par le chantier et rouge : nouveau rouge, lot en échec, aucun rejeu exécuté sur la base', P.lot(lot.lot).etat === 'echec' && !appels.slice(n3).some(x => x.base), P.lot(lot.lot).erreur);
  check('Aucun worktree jetable restant', !/evolution-base-/.test(g(['worktree', 'list'])));

  // 4. NAS occupé pendant le rejeu sur la base (lourd.sh abandonne, E1) : lot reporté, ni échec ni fiche.
  ROUGES = new Set(['scripts/test-outil.mjs']); ROUGES_BASE = new Set(); BASE_OCCUPEE = true;
  const nF = autoAm.fiches().length;
  const o = await lancer('Le libellé du rapport mensuel est tronqué', 4);
  check('NAS occupé pendant le rejeu : lot reporté (« travail »), pas un échec, aucune fiche créée', o.L.etat === 'travail' && /reporté : NAS occupé .* rejeu de scripts\/test-outil\.mjs sur la base/.test(o.L.erreur || '') && autoAm.fiches().length === nF + 1, `${o.L.etat} — ${o.L.erreur}`);
  BASE_OCCUPEE = false;

  // 5. Un lot qui s'ajoute lui-même à tests-connus.yaml : refusé par affaiblitTests (E3) avant tout test ; la tolérance
  //    du Pilote lit la liste de next, jamais celle du chantier.
  ROUGES = new Set(['scripts/test-neuf.mjs']); ROUGES_BASE = new Set();
  retours.signaler({ source: 'agent', titre: 'Le tri des colonnes du tableau est inversé', gravite: 'bloquant', project_id: proj.id });
  const lt = passer('lot qui ajoute un échec toléré'); const dt = chantiers.dirDe(lt.thread_id);
  writeFileSync(join(dt, 'server', 'outil.mjs'), 'export const v = 5;\n');
  writeFileSync(join(dt, 'config', 'tests-connus.yaml'), readFileSync(join(dt, 'config', 'tests-connus.yaml'), 'utf8') + '  - scripts/test-neuf.mjs\n');
  g(['add', '-A'], dt); g(['commit', '-qm', 'tolère test-neuf'], dt);
  const n5 = appels.length;
  db.updateTask(lt.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lt.task_id));
  check('Lot qui ajoute un échec toléré : refusé (affaiblitTests, E3), aucun test de ce lot lancé', P.lot(lt.lot).etat === 'echec' && /tests affaiblis/.test(P.lot(lt.lot).erreur || '') && !appels.slice(n5).some(x => (x.nom || "").startsWith(`Pilote Évolution lot ${lt.lot} :`)), P.lot(lt.lot).erreur);
  check('Fenêtre de nuit (01 h 04 Paris) : 1 seul chantier lancé par passage, aucune saturation de simultanes', passages.length === 5 && passages.every(x => x.nuit && x.n === 1), JSON.stringify(passages));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
