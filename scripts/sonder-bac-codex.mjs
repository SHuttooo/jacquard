import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

// À lancer à la racine du dépôt, dans le conteneur à vérifier.
// Depuis l’hôte : docker exec -i -w /app jacquard node --input-type=module < scripts/sonder-bac-codex.mjs
if (process.platform !== 'linux') throw new Error('La sonde du bac Codex nécessite Linux.');

const { bacCodex } = await import(pathToFileURL(resolve('server/providers/codex-cli.mjs')).href);
const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() || null;
const base = mkdtempSync(join(tmpdir(), 'sonde-bac-codex-'));
const projet = join(base, 'projet');
const exterieur = join(base, 'hors-projet');
const temporaire = join(base, 'tmp');

try {
  for (const dir of [projet, exterieur, temporaire]) mkdirSync(dir, { mode: 0o700 });
  const temoin = join(exterieur, 'temoin');
  writeFileSync(temoin, 'prive');
  writeFileSync(join(projet, 'entree'), 'synthetique');

  for (const ecrire of [false, true]) {
    const programme = [
      'set -eu',
      'test -r /proc/self/status',
      'test -n "$(readlink /proc/self/exe)"',
      'test "$(cat entree)" = synthetique',
      'test ! -r "$1"',
      'test ! -w "$1"',
      ecrire ? 'echo verifie > sortie' : 'test ! -w entree',
    ].join('\n');
    const env = { PATH: process.env.PATH };
    const lancement = bacCodex({
      bin: '/bin/sh', args: ['-c', programme, 'sonde', temoin], cwd: projet,
      tmp: temporaire, ecrire, codexHome: '', env,
    });
    const resultat = spawnSync(lancement.bin, lancement.args, {
      cwd: projet, env, encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
    });
    const ok = resultat.status === 0 && (!ecrire || readFileSync(join(projet, 'sortie'), 'utf8').trim() === 'verifie');
    console.log(JSON.stringify({
      revision, fournisseur: 'aucun', mode: ecrire ? 'workspace-write' : 'read-only',
      ok, code: resultat.status, erreur: resultat.error?.code || resultat.stderr?.trim() || null,
    }));
    if (!ok) process.exitCode = 1;
  }
} finally {
  rmSync(base, { recursive: true, force: true });
}
