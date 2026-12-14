// Prouver qu'un test échoue AVANT le correctif, sans retour arrière git (03/12/2026, noté par Évolution : le garde refuse
// git checkout / stash / reset dans le chantier, à raison). Le code de la base (HEAD par défaut, ou --base <commit>) est
// extrait dans un dossier temporaire avec un index git À PART (ni l'index, ni la copie de travail, ni les branches du
// chantier ne bougent) ; les tests donnés y sont copiés dans leur version ACTUELLE, puis lancés là. Lecture seule pour
// le dépôt.
//   node scripts/tester-avant-correctif.mjs scripts/test-x.mjs [scripts/test-y.mjs…] [--base <commit>]
// Sortie : pour chaque test, son code AVANT le correctif. Code 0 = tous échouent avant (preuve faite), 1 = au moins un
// passe déjà avant (le test ne prouve pas le correctif), 2 = usage ou base illisible.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, mkdirSync, existsSync, realpathSync, symlinkSync, rmSync, lstatSync, unlinkSync, rmdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RE_TEST = /^(scripts\/test-[\w.-]+\.mjs|test\/ui\/[\w.-]+\.mjs)$/;
const RE_BASE = /^[\w./^~@{}-]{1,80}$/;

/** Arguments → { base, tests } ou { erreur }. Pur. */
export function lireArguments(argv) {
  const tests = []; let base = 'HEAD';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') { base = argv[++i]; continue; }
    tests.push(String(argv[i]).replace(/\\/g, '/').replace(/^\.\//, ''));
  }
  if (!base || !RE_BASE.test(base) || base.startsWith('-')) return { erreur: `base illisible : « ${base} »` };
  if (!tests.length) return { erreur: 'aucun test donné (scripts/test-*.mjs ou test/ui/*.mjs)' };
  const mauvais = tests.find(t => !RE_TEST.test(t));
  if (mauvais) return { erreur: `« ${mauvais} » n'est pas un fichier de test (scripts/test-*.mjs ou test/ui/*.mjs)` };
  return { base, tests: [...new Set(tests)] };
}

/** Cas d'un nouveau fichier encore verts sur le code de base malgré un autre cas rouge. */
export function casEncoreVerts(test, sortie) {
  return [...String(sortie || '').matchAll(/^\s*(?:OK\s+|ok \d+ - |✔\s+)([^\n]+)/gm)]
    .map(m => test + ' : ' + m[1].trim().slice(0, 180));
}

/** Verdict à partir des codes de sortie. Pur. */
export function verdict(resultats) {
  const invalide = resultats.find(r => r.erreur);
  if (invalide) return { code: 2, texte: 'Mutation non vérifiable pour ' + invalide.test + ' : ' + invalide.erreur };
  const dejaVerts = resultats.flatMap(r => r.casVerts || []);
  if (dejaVerts.length) return { code: 1, texte: 'Cas déjà verts sur la base : ' + dejaVerts.join(', ') };
  const passe = resultats.filter(r => r.code === 0);
  return passe.length
    ? { code: 1, texte: `${passe.map(r => r.test).join(', ')} passe déjà AVANT le correctif : ce test ne prouve pas le correctif.` }
    : { code: 0, texte: `Preuve faite : ${resultats.length > 1 ? 'les tests échouent' : 'le test échoue'} avant le correctif.` };
}

// Retirer le lien vers node_modules SANS jamais suivre le lien (jonction Windows ou lien symbolique Linux).
function retirerLien(p) {
  try { if (!lstatSync(p).isSymbolicLink()) return false; } catch { return true; }
  try { unlinkSync(p); } catch { try { rmdirSync(p); } catch {} }
  return !existsSync(p);
}

async function main() {
  const a = lireArguments(process.argv.slice(2));
  if (a.erreur) { console.error(a.erreur); process.exit(2); }
  const git = (args, env) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim();
  let commit;
  try { commit = git(['rev-parse', '--verify', '--quiet', `${a.base}^{commit}`]); } catch { console.error(`base introuvable : ${a.base}`); process.exit(2); }
  for (const t of a.tests) if (!existsSync(join(ROOT, t))) { console.error(`test absent de la copie de travail : ${t}`); process.exit(2); }
  const dossier = mkdtempSync(join(tmpdir(), 'avant-correctif-'));
  const nm = join(dossier, 'node_modules');
  let lienPose = false;
  try {
    // Index à part : read-tree + checkout-index n'écrivent que dans le dossier temporaire.
    const index = join(dossier, '.index-avant');
    git(['read-tree', commit], { GIT_INDEX_FILE: index });
    git(['checkout-index', '-a', '-f', `--prefix=${dossier.replace(/\\/g, '/')}/`], { GIT_INDEX_FILE: index });
    for (const t of a.tests) { mkdirSync(dirname(join(dossier, t)), { recursive: true }); copyFileSync(join(ROOT, t), join(dossier, t)); }
    let parent = ROOT;
    while (!existsSync(join(parent, 'node_modules')) && dirname(parent) !== parent) parent = dirname(parent);
    if (existsSync(join(parent, 'node_modules'))) { symlinkSync(realpathSync(join(parent, 'node_modules')), nm, 'junction'); lienPose = true; }
    console.log(`Base : ${commit.slice(0, 10)} (${a.base}) extraite dans un dossier temporaire ; tests dans leur version actuelle.`);
    const resultats = [];
    for (const t of a.tests) {
      const r = spawnSync(process.execPath, ['--no-warnings', t], { cwd: dossier, encoding: 'utf8', windowsHide: true, timeout: 10 * 60e3, maxBuffer: 32 << 20 });
      const code = r.status ?? (r.signal ? 128 : 1);
      const fin = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-6).join('\n');
      const sortie = String(r.stderr || '') + String(r.stdout || '');
      const erreur = r.error?.code || r.signal || sortie.match(/ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|EADDRINUSE|Executable doesn't exist/)?.[0];
      // Un nouveau banc peut sortir en échec alors que certains de ses cas passent déjà.
      let nouveau = false;
      try { git(['cat-file', '-e', commit + ':' + t]); } catch { nouveau = true; }
      const casVerts = nouveau ? casEncoreVerts(t, r.stdout) : [];
      resultats.push({ test: t, code, erreur, casVerts });
      console.log(`\n── ${t} AVANT le correctif : ${code === 0 ? 'PASSE (code 0)' : `ÉCHOUE (code ${code})`}\n${fin}`);
    }
    const v = verdict(resultats);
    console.log(`\n${v.texte}`);
    process.exitCode = v.code;
  } finally {
    // Jamais de suppression récursive tant que le lien vers node_modules est là.
    if (!lienPose || retirerLien(nm)) { try { rmSync(dossier, { recursive: true, force: true }); } catch {} }
    else console.error(`Dossier temporaire laissé en place (lien node_modules non retiré) : ${dossier}`);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
