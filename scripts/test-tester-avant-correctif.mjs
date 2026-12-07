// Test ciblé : scripts/tester-avant-correctif.mjs (03/12/2026, noté par Évolution : prouver qu'un test échoue avant le
// correctif sans retour arrière git, que le garde refuse dans le chantier). Dépôt git jetable : le dépôt n'est jamais
// modifié (index, copie de travail, branches), la base est testée avec la version ACTUELLE du test.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { lireArguments, verdict } from './tester-avant-correctif.mjs';

const ICI = dirname(fileURLToPath(import.meta.url));
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, String(info).slice(0, 500)); } };

console.log('Arguments et verdict');
t('test et base lus', JSON.stringify(lireArguments(['scripts/test-a.mjs', '--base', 'HEAD~1'])) === JSON.stringify({ base: 'HEAD~1', tests: ['scripts/test-a.mjs'] }));
t('base par défaut : HEAD (le code commité, avant le correctif non commité)', lireArguments(['scripts/test-a.mjs']).base === 'HEAD');
t('test d’interface accepté', !lireArguments(['test/ui/t1.mjs']).erreur);
t('pas un fichier de test → refus', /n'est pas un fichier de test/.test(lireArguments(['server/index.mjs']).erreur || ''));
t('chemin qui remonte → refus', !!lireArguments(['scripts/../server/x.mjs']).erreur);
t('base qui ressemble à une option → refus', /base illisible/.test(lireArguments(['scripts/test-a.mjs', '--base', '--output=x']).erreur || ''));
t('base avec espace ou point-virgule → refus', !!lireArguments(['scripts/test-a.mjs', '--base', 'HEAD; rm -rf x']).erreur);
t('aucun test → refus', !!lireArguments([]).erreur);
t('verdict : tous échouent avant → preuve faite (0)', verdict([{ test: 'a', code: 1 }]).code === 0);
t('verdict : un test passe déjà avant → 1', verdict([{ test: 'a', code: 1 }, { test: 'b', code: 0 }]).code === 1);

console.log('Dépôt jetable');
const repo = mkdtempSync(join(tmpdir(), 'avant-correctif-test-'));
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  g('init', '-q', '-b', 'chantier'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
  mkdirSync(join(repo, 'scripts')); mkdirSync(join(repo, 'server'));
  copyFileSync(join(ICI, 'tester-avant-correctif.mjs'), join(repo, 'scripts', 'tester-avant-correctif.mjs'));
  writeFileSync(join(repo, 'server', 'calcul.mjs'), 'export const double = x => x + x + 1; // bogue\n');
  writeFileSync(join(repo, 'scripts', 'test-ancien.mjs'), 'console.log("ok"); process.exit(0);\n');
  g('add', '-A'); g('commit', '-q', '-m', 'base');
  // Le fil écrit le correctif et son test, sans commit.
  writeFileSync(join(repo, 'server', 'calcul.mjs'), 'export const double = x => x * 2;\n');
  writeFileSync(join(repo, 'scripts', 'test-calcul.mjs'), "import { double } from '../server/calcul.mjs';\nif (double(2) !== 4) { console.log('ÉCHEC double(2) =', double(2)); process.exit(1); }\nconsole.log('ok');\n");
  const statutAvant = g('status', '--porcelain'), headAvant = g('rev-parse', 'HEAD'), indexAvant = readFileSync(join(repo, '.git', 'index')).toString('base64');
  const lancer = (...a) => spawnSync(process.execPath, ['scripts/tester-avant-correctif.mjs', ...a], { cwd: repo, encoding: 'utf8', windowsHide: true, timeout: 120000 });
  const r1 = lancer('scripts/test-calcul.mjs');
  t('le nouveau test échoue sur la base → code 0, « Preuve faite »', r1.status === 0 && /Preuve faite/.test(r1.stdout) && /double\(2\) = 5/.test(r1.stdout), r1.stdout + r1.stderr);
  t('… et le test passe bien sur la copie de travail (correctif)', spawnSync(process.execPath, ['scripts/test-calcul.mjs'], { cwd: repo, encoding: 'utf8' }).status === 0);
  t('dépôt intact : statut, HEAD et index inchangés, correctif toujours là', g('status', '--porcelain') === statutAvant && g('rev-parse', 'HEAD') === headAvant
    && readFileSync(join(repo, '.git', 'index')).toString('base64') === indexAvant && /x \* 2/.test(readFileSync(join(repo, 'server', 'calcul.mjs'), 'utf8')), g('status', '--porcelain'));
  const r2 = lancer('scripts/test-ancien.mjs');
  t('un test qui passe déjà sur la base → code 1, « ne prouve pas »', r2.status === 1 && /ne prouve pas le correctif/.test(r2.stdout), r2.stdout + r2.stderr);
  const r3 = lancer('scripts/test-calcul.mjs', '--base', 'inexistante');
  t('base introuvable → code 2', r3.status === 2 && /base introuvable/.test(r3.stderr), r3.stderr);
  const r4 = lancer('server/calcul.mjs');
  t('autre chose qu’un test → code 2, rien lancé', r4.status === 2, r4.stderr);
} finally { try { rmSync(repo, { recursive: true, force: true }); } catch {} }

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
