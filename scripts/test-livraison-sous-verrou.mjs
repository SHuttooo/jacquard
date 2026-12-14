// Régression 556613f2dce7 : deux livraisons concurrentes pendant une chaîne.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';

const root = mkdtempSync(join(tmpdir(), 'jacquard-livraison-verrou-'));
const git = (args, cwd = root) => execFileSync('git', args, {
  cwd, env: { ...process.env, ...ENV_GIT_AGENT }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
try {
  git(['init', '-q', '-b', 'master']);
  writeFileSync(join(root, '.gitignore'), 'data/\n');
  git(['add', '.gitignore']);
  git(['commit', '-qm', 'base']);
  const base = git(['rev-parse', 'HEAD']);
  const next = join(root, 'data', 'jacquard-next');
  mkdirSync(join(root, 'data'));
  git(['worktree', 'add', '-qb', 'next', next]);
  const chantiers = createChantiers({ root, repriseLivraisonMs: 20 });
  const preparer = (id, fichier) => {
    const { dir } = chantiers.assurer(id);
    writeFileSync(join(dir, fichier), 'livraison\n');
    git(['add', fichier], dir);
    git(['commit', '-qm', fichier], dir);
    return git(['rev-parse', 'HEAD'], dir);
  };
  const manuel = preparer('manuel', 'manuel.txt');
  const auto = preparer('auto', 'auto.txt');
  const verrou = join(root, 'data', 'integration-next.lock');
  writeFileSync(verrou, 'chaîne de test');
  let retourManuel;
  const reprise = new Promise(resolve => { retourManuel = resolve; });
  const optionManuelle = { apresReport: retourManuel };
  const optionAuto = { attendreIntegration: () => null, base };
  const [m, a] = await Promise.all([
    chantiers.livrer('manuel', optionManuelle),
    chantiers.livrer('auto', optionAuto),
  ]);
  assert.equal(git(['rev-parse', 'next']), base, 'next reste stable pendant la chaîne');
  assert.equal(m.en_file, true);
  assert.equal(a.reporte, true);
  assert.equal((await chantiers.livrer('manuel', optionManuelle)).en_file, true);
  assert.equal(git(['rev-parse', 'next']), base);
  unlinkSync(verrou);
  let delai;
  try {
    const r = await Promise.race([reprise, new Promise((_, reject) => {
      delai = setTimeout(() => reject(new Error('livraison manuelle jamais reprise')), 3000);
    })]);
    assert.equal(r.ok, true, JSON.stringify(r));
  } finally { clearTimeout(delai); }
  git(['merge-base', '--is-ancestor', manuel, 'next']);

  // Le Pilote conserve le lot vert et le représente. Un verrou périmé ne le retient pas.
  writeFileSync(verrou, 'chaîne ancienne');
  const ancien = new Date(Date.now() - 4 * 3600e3);
  utimesSync(verrou, ancien, ancien);
  const r = await chantiers.livrer('auto', optionAuto);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.recalage.pointe, auto);
  assert.equal(git(['show', 'next:auto.txt']), 'livraison');

  if (process.platform !== 'win32' && spawnSync('flock', ['--version'], { stdio: 'ignore' }).status === 0) {
    mkdirSync(join(root, 'scripts'));
    copyFileSync(new URL('./lourd.sh', import.meta.url), join(root, 'scripts', 'lourd.sh'));
    const chemin = join(root, 'data', 'lourd.lock');
    const precedent = process.env.LOURD_VERROU;
    process.env.LOURD_VERROU = chemin;
    const commit = preparer('lourd', 'lourd.txt');
    const avant = git(['rev-parse', 'next']);
    const charge = spawn('flock', ['-n', chemin, 'sh', '-c', 'echo verrouille; read -r fin'], { stdio: ['pipe', 'pipe', 'inherit'] });
    const sortie = once(charge, 'close');
    let fin = setTimeout(() => charge.kill(), 3000);
    try {
      const pret = await Promise.race([once(charge.stdout, 'data'), sortie]);
      assert.match(String(pret[0]), /verrouille/);
      let notifier;
      const repriseLourde = new Promise(resolve => { notifier = resolve; });
      assert.equal((await chantiers.livrer('lourd', { apresReport: notifier })).en_file, true);
      assert.equal(git(['rev-parse', 'next']), avant);
      charge.stdin.end('fin\n');
      assert.equal((await sortie)[0], 0);
      clearTimeout(fin);
      const fusion = await Promise.race([repriseLourde, new Promise((_, reject) => {
        fin = setTimeout(() => reject(new Error('livraison jamais reprise après lourd.sh')), 3000);
      })]);
      assert.equal(fusion.ok, true, JSON.stringify(fusion));
      git(['merge-base', '--is-ancestor', commit, 'next']);
    } finally {
      clearTimeout(fin);
      if (charge.exitCode === null && charge.signalCode === null) charge.kill();
      if (precedent === undefined) delete process.env.LOURD_VERROU;
      else process.env.LOURD_VERROU = precedent;
    }
  }
  console.log('Livraisons concurrentes : next stable sous verrou, puis livraisons après libération.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
