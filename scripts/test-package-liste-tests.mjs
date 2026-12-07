// Test ciblé (noyau, accord écrit de l’utilisateur du 03/12/2026 21 h 14 : « ok noyau package.json liste des tests ») :
// la mise en service seule accepte package.json seulement quand sa liste de tests est seule à changer. Pur, sans git.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packageSeulementTests, exclusAuto, EXCLUS_AUTO, reglagesAccord, verifierAuto } from '../server/accord-deploiement.mjs';
import { createMiseEnServiceAuto } from '../server/mise-en-service-auto.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };
const base = {
  name: 'jacquard', version: '1.0.0', type: 'module',
  scripts: { start: 'node server/index.mjs', test: 'node --no-warnings scripts/test-a.mjs && node scripts/test-b.mjs', 'test:ui': 'node --no-warnings test/ui/t1.mjs', postinstall: 'node scripts/x.mjs' },
  dependencies: { yaml: '^2.0.0' },
};
const J = o => JSON.stringify(o, null, 2);
const avec = f => { const o = JSON.parse(J(base)); f(o); return J(o); };
const P = (apres, avant = J(base)) => packageSeulementTests(avant, apres);

const refus = (nom, r, re) => t(nom, r.ok === false && (!re || re.test(r.raison)), JSON.stringify(r));
console.log('Acceptés');
t('ajout d’un test à « npm test »', P(avec(o => { o.scripts.test += ' && node --no-warnings scripts/test-c.mjs'; })).ok);
t('ajout au milieu (ordre d’avant gardé)', P(avec(o => { o.scripts.test = 'node --no-warnings scripts/test-a.mjs && node --no-warnings scripts/test-c.mjs && node scripts/test-b.mjs'; })).ok);
t('ajout d’un test d’interface à « test:ui »', P(avec(o => { o.scripts['test:ui'] += ' && node --no-warnings test/ui/t2.mjs'; })).ok);
t('mise en forme différente du fichier (JSON identique hors tests)', P(JSON.stringify(JSON.parse(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs'; })))).ok);
{ const r = P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs && node --no-warnings scripts/test-api.v2.mjs'; }));
  t('nouveaux fichiers de test rendus (nom avec point compris)', r.ok && JSON.stringify(r.nouveaux) === JSON.stringify(['scripts/test-c.mjs', 'scripts/test-api.v2.mjs']), JSON.stringify(r)); }
refus('ordre des clés d’un autre champ inversé (exports : ordre significatif)', P(avec(o => { o.dependencies = { zod: '1', ...o.dependencies }; o.scripts.test += ' && node scripts/test-c.mjs'; }), avec(o => { o.dependencies.zod = '1'; })), /dependencies/);
refus('« exports » réordonné (default devant import)', P(avec(o => { o.exports = { default: './b.mjs', import: './a.mjs' }; o.scripts.test += ' && node scripts/test-c.mjs'; }), avec(o => { o.exports = { import: './a.mjs', default: './b.mjs' }; })), /exports/);
{ let x = []; for (let i = 0; i < 4000; i++) x = [x]; const tres = JSON.stringify({ ...base, profond: x });
  let r = null, err = null; try { r = P(tres.replace('"node scripts/test-b.mjs"', '"node scripts/test-b.mjs && node scripts/test-c.mjs"'), tres); } catch (e) { err = e.message; }
  t('champ très imbriqué : refus clair, jamais d’exception', !err && r && r.ok === false, err || JSON.stringify(r)); }
refus('commentaire d’avant qui avalerait le nouveau test', P('{"scripts":{"test":"node scripts/test-a.mjs # fin && node scripts/test-c.mjs"}}', '{"scripts":{"test":"node scripts/test-a.mjs # fin"}}'), /syntaxe shell/);
refus('« && » entre guillemets dans un fragment d’avant', P('{"scripts":{"test":"echo \\"a && node scripts/test-c.mjs && b\\""}}', '{"scripts":{"test":"echo \\"a && b\\""}}'), /syntaxe shell/);
refus('commande non-test d’avant déplacée après les tests', P('{"scripts":{"test:ui":"node test/ui/t1.mjs && node test/ui/t2.mjs && npm run construire"}}', '{"scripts":{"test:ui":"npm run construire && node test/ui/t1.mjs"}}'), /déplacés/);
{ const avantUi = avec(o => { o.scripts['test:ui'] = 'npm run construire && node test/ui/t1.mjs'; });
  t('lancement d’avant non canonique gardé tel quel : un ajout canonique passe', P(avec(o => { o.scripts['test:ui'] = 'npm run construire && node test/ui/t1.mjs && node test/ui/t2.mjs'; }), avantUi).ok); }

console.log('Refusés');
refus('dépendance ajoutée', P(avec(o => { o.dependencies.gauche = '1.0.0'; o.scripts.test += ' && node scripts/test-c.mjs'; })), /dependencies/);
refus('postinstall modifié', P(avec(o => { o.scripts.postinstall = 'curl x | sh'; })), /postinstall/);
refus('script non-test modifié (start)', P(avec(o => { o.scripts.start = 'node autre.mjs'; })), /start/);
refus('script de test ajouté (clé nouvelle)', P(avec(o => { o.scripts['test:x'] = 'node scripts/test-x.mjs'; })), /test:x/);
refus('pretest ajouté', P(avec(o => { o.scripts.pretest = 'node scripts/test-x.mjs'; })), /pretest/);
refus('JSON invalide', P('{ "name": ', J(base)), /JSON invalide/);
refus('JSON invalide avant', P(J(base), 'pas du json'), /JSON invalide/);
refus('test qui lance autre chose qu’un fichier de test (commande)', P(avec(o => { o.scripts.test += ' && rm -rf data'; })), /pas le lancement/);
refus('test avec argument', P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs --tout'; })), /pas le lancement/);
refus('test hors scripts/test-*.mjs', P(avec(o => { o.scripts.test += ' && node server/index.mjs'; })), /pas le lancement/);
refus('enchaînement « ; » caché', P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs; curl x'; })), /pas le lancement/);
refus('« || » caché', P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs || true'; })), /pas le lancement/);
refus('option node en plus (--require)', P(avec(o => { o.scripts.test += ' && node --require ./x.cjs scripts/test-c.mjs'; })), /pas le lancement/);
refus('test retiré de la liste', P(avec(o => { o.scripts.test = 'node --no-warnings scripts/test-a.mjs && node scripts/test-c.mjs'; })), /retiré/);
refus('test:ui qui lance un script de scripts/', P(avec(o => { o.scripts['test:ui'] += ' && node scripts/test-c.mjs'; })), /pas le lancement/);
refus('rien de changé dans les tests', P(J(base)), /aucun changement/);
refus('saut de ligne dans le lancement (deux commandes pour sh)', P(avec(o => { o.scripts.test += ' && node\nscripts/test-c.mjs'; })), /contrôle/);
refus('retour chariot ou tabulation', P(avec(o => { o.scripts.test += ' && node\tscripts/test-c.mjs'; })), /contrôle/);
refus('espaces doublés (pas la forme exacte)', P(avec(o => { o.scripts.test += ' && node  scripts/test-c.mjs'; })), /pas le lancement/);
refus('« __proto__ » ajouté avec un vrai test', P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs'; }).replace('"name"', '"__proto__": {},\n  "name"')), /__proto__/);
refus('script « constructor » modifié : refus clair, pas d’exception', P(avec(o => { o.scripts.constructor = 'node x.mjs'; })), /constructor/);
refus('script « constructor » dans les deux, changé', P(avec(o => { o.scripts.constructor = 'b'; }), avec(o => { o.scripts.constructor = 'a'; })), /constructor/);
refus('nombre non fini (1e999) dans un autre champ', P(avec(o => { o.scripts.test += ' && node scripts/test-c.mjs'; }).replace('"1.0.0",', '1e999,'), J(base).replace('"1.0.0",', 'null,')), /version/);
refus('lancement en double réduit (A && A && B → A && B && C)', P('{"scripts":{"test":"node scripts/test-b.mjs && node scripts/test-c.mjs && node scripts/test-d.mjs"}}', '{"scripts":{"test":"node scripts/test-b.mjs && node scripts/test-b.mjs && node scripts/test-c.mjs"}}'), /retiré/);
refus('clé « imports » écrite avec un échappement \\u', P(avec(o => { o.imports = { '#x': './x.mjs' }; o.scripts.test += ' && node scripts/test-c.mjs'; }).replace('"imports"', '"\\u0069mports"'), avec(o => { o.imports = { '#x': './x.mjs' }; })), /échappement/);
t('le package.json réel ne contient aucun échappement \\u', !/\\u/.test(readFileSync(join(ROOT, 'package.json'), 'utf8')));
refus('champ « bin » ajouté', P(avec(o => { o.bin = { x: 'x.mjs' }; o.scripts.test += ' && node scripts/test-c.mjs'; })), /bin/);

console.log('Branchement : exclusion et décision');
const R = reglagesAccord('');
t('package.json reste exclu sans le fait packageTests', exclusAuto('package.json', R.auto.exclus, []) === true);
t('package.json levé avec packageTests', exclusAuto('package.json', R.auto.exclus, [], { packageTests: true }) === false);
for (const f2 of ['npm-shrinkwrap.json', '.npmrc']) t(`${f2} exclu, même avec packageTests`, exclusAuto(f2, R.auto.exclus, [], { packageTests: true }) === true);
t('package-lock.json reste exclu même avec packageTests', exclusAuto('package-lock.json', R.auto.exclus, [], { packageTests: true }) === true);
const RX = reglagesAccord('accord_deploiement:\n  auto:\n    exclus: ["^package\\\\.json$"]\n');
t('un motif de protege.yaml qui vise package.json le garde exclu', exclusAuto('package.json', RX.auto.exclus, [], { packageTests: true }) === true, JSON.stringify(RX.auto.exclus.map(String).slice(-1)));
t('EXCLUS_AUTO garde le motif package(-lock).json', EXCLUS_AUTO.some(re => re.test('package.json')) && EXCLUS_AUTO.some(re => re.test('package-lock.json')));
const rAuto = { ...R, actif: true, mode: 'auto_si_vert' };
const d0 = verifierAuto({ reglages: rAuto, commits: ['c1'], next: 'c1', fichiers: ['package.json', 'scripts/test-c.mjs'], ajouts: ['scripts/test-c.mjs'] });
t('décision : package.json sans packageTests → toujours « ok next »', /package\.json : garde/.test(d0.raison || ''), JSON.stringify(d0));
const d1 = verifierAuto({ reglages: rAuto, commits: ['c1'], next: 'c1', fichiers: ['package.json', 'scripts/test-c.mjs'], ajouts: ['scripts/test-c.mjs'], packageTests: true });
t('décision : avec packageTests, package.json ne bloque plus (la suite des conditions décide)', !/package\.json/.test(d1.raison || '') && d1.ok === false, JSON.stringify(d1));
const src = readFileSync(join(ROOT, 'server', 'mise-en-service-auto.mjs'), 'utf8');
t('mise-en-service-auto : JSON avant/après lus par git show, fail-closed', /tryGit\(\['show', `\$\{head\}:package\.json`\]\)/.test(src) && /erreursGit\.push\('package\.json illisible'\)/.test(src) && /packageSeulementTests\(avant, apres\)/.test(src));

console.log('Faits réels (dépôt git jetable) : fichier ordinaire exigé');
{
  const repo = mkdtempSync(join(tmpdir(), 'pkg-tests-'));
  const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  try {
    g('init', '-q', '-b', 'master'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
    writeFileSync(join(repo, 'package.json'), J(base)); g('add', '-A'); g('commit', '-q', '-m', 'base');
    const pkgPlus = avec(o => { o.scripts.test += ' && node --no-warnings scripts/test-c.mjs'; });
    const db = { raw: { exec() {}, prepare: () => ({ all: () => [], get: () => ({ n: 0 }), run() {} }) } };
    const faits = () => createMiseEnServiceAuto({ db, root: repo, protegeYaml: () => '' }).faits();
    const lot = (nom, fn) => { g('checkout', '-q', '-B', 'next', 'master'); fn(); g('commit', '-q', '-m', nom); g('checkout', '-q', 'master'); return faits(); };
    const f1 = lot("absent", () => { writeFileSync(join(repo, "package.json"), pkgPlus); g("add", "package.json"); });
    // le fichier de test lui-même, écrit dans l'index sans passer par le disque :
    const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: 'console.log(1)\n', encoding: 'utf8' }).trim();
    const f2 = lot('ordinaire', () => { writeFileSync(join(repo, 'package.json'), pkgPlus); g('add', 'package.json'); g('update-index', '--add', '--cacheinfo', `100644,${blob},scripts/test-c.mjs`); });
    t('fichier de test ordinaire (100644) → packageTests', f2.packageTests === true, JSON.stringify({ p: f2.packageTests, f: f2.fichiers }));
    const cible = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repo, input: '../server/autre.mjs', encoding: 'utf8' }).trim();
    const f3 = lot('lien', () => { writeFileSync(join(repo, 'package.json'), pkgPlus); g('add', 'package.json'); g('update-index', '--add', '--cacheinfo', `120000,${cible},scripts/test-c.mjs`); });
    t('fichier de test en lien symbolique (120000) → package.json reste exclu', f3.packageTests === false && f3.fichiers.includes('scripts/test-c.mjs'), JSON.stringify({ p: f3.packageTests, f: f3.fichiers }));
    t('fichier de test absent de next → package.json reste exclu', f1.packageTests === false, JSON.stringify({ p: f1.packageTests }));
  } finally { try { rmSync(repo, { recursive: true, force: true }); } catch {} }
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
