import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classerErreur } from '../server/fiabilite.mjs';
import { collecterPreuves } from '../server/preuve.mjs';
import { runLines } from '../server/providers/proc.mjs';

const bac = mkdtempSync(join(tmpdir(), 'jacquard-preuve-processus-'));
try {
  const git = (cwd, ...args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: join(bac, 'config-git'), GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
  const creerDepot = (nom, contenu) => {
    const cwd = join(bac, nom);
    mkdirSync(cwd);
    git(cwd, 'init', '-q', '-b', 'master');
    git(cwd, 'config', 'user.name', 'Fixture');
    git(cwd, 'config', 'user.email', 'fixture@example.invalid');
    writeFileSync(join(cwd, 'travail.txt'), contenu);
    git(cwd, 'add', 'travail.txt');
    git(cwd, 'commit', '-qm', contenu);
    return cwd;
  };
  const service = creerDepot('service', 'Version en service');
  const chantier = creerDepot('chantier', 'Correctif présent dans le dépôt du fil');
  const hash = git(chantier, 'rev-parse', 'HEAD'), actif = git(service, 'rev-parse', 'HEAD');
  assert.throws(() => git(service, 'cat-file', '-e', hash), /Command failed/);
  const preuves = collecterPreuves({
    dossierGit: chantier, racine: service, texte: `Commits ${hash}, ${actif} et deadbeef12345678.`,
  });
  assert.match(preuves, new RegExp(`${hash} « Correctif présent dans le dépôt du fil » : existe, pas en service`));
  assert.match(preuves, new RegExp(`${actif} « Version en service » : existe, EN SERVICE`));
  assert.match(preuves, /deadbeef12345678 : INTROUVABLE/);

  const lancer = options => runLines(process.execPath, ['-e', 'console.log("prêt"); setInterval(() => {}, 1000)'], options);
  let enfant;
  await assert.rejects(async () => {
    for await (const ligne of lancer({ onChild: p => { enfant = p; } })) {
      assert.equal(ligne, 'prêt');
      assert.ok(enfant.kill('SIGTERM'));
    }
  }, e => {
    assert.equal(e.code_sortie, null);
    assert.equal(e.signal_sortie, 'SIGTERM');
    assert.match(e.message, /signal SIGTERM/);
    assert.equal(classerErreur(e.message), 'cli_crash');
    return true;
  });
  await assert.rejects(async () => {
    for await (const _ of runLines(process.execPath, ['-e', 'process.exitCode = 7'])) {}
  }, e => e.code_sortie === 7 && !e.signal_sortie && /a quitté avec le code 7/.test(e.message));
  const arret = new AbortController();
  for await (const _ of lancer({ signal: arret.signal })) arret.abort();
  console.log('Preuve multi-dépôts, vrai signal SIGTERM, code numérique et arrêt volontaire vérifiés.');
} finally {
  rmSync(bac, { recursive: true, force: true });
}
