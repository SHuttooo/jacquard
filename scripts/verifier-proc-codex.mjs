import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bacCodex, findCodex } from '../server/providers/codex-cli.mjs';

// Aucune session ni requête au modèle. Utilise le même lanceur que les tours.
const binaire = await findCodex('auto');
if (!binaire || process.platform !== 'linux') throw new Error('Sonde du bac : Linux et Codex sont requis.');
const temp = mkdtempSync(join(tmpdir(), 'jacquard-proc-'));
try {
  const projet = join(temp, 'projet');
  const travail = join(temp, 'tmp');
  const compte = join(temp, 'compte');
  for (const dir of [projet, travail, compte]) mkdirSync(dir, { mode: 0o700 });
  const exterieur = join(temp, 'hors-projet');
  mkdirSync(exterieur, { mode: 0o700 });
  const prive = join(exterieur, 'prive.txt');
  writeFileSync(prive, 'prive');
  writeFileSync(join(projet, 'entree.txt'), 'projet');
  const temoin = 'JACQUARD_PROC_OK';
  for (const mode of ['read-only', 'workspace-write']) {
    const ecrire = mode === 'workspace-write';
    const programme = [
      'set -eu',
      'test -r /proc/self/status',
      'readlink /proc/self/exe >/dev/null',
      'test "$(cat entree.txt)" = projet',
      'test ! -r "$1"',
      'test ! -w "$1"',
      ecrire ? 'echo verifie > sortie.txt' : 'test ! -w entree.txt',
      'echo ' + temoin,
    ].join('\n');
    const lancement = bacCodex({
      bin: binaire, cwd: projet, tmp: travail, codexHome: compte,
      ecrire,
      env: { PATH: process.env.PATH, HOME: compte, CODEX_HOME: compte },
      args: ['sandbox', '-c', 'sandbox_mode="' + mode + '"',
        '-c', 'sandbox_workspace_write.exclude_slash_tmp=true', '--', '/bin/sh', '-c',
        programme, 'verifier-bac', prive],
    });
    const r = spawnSync(lancement.bin, lancement.args, {
      cwd: projet, encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL',
    });
    if (r.error || r.status !== 0 || r.stdout.trim() !== temoin) {
      const cause = r.error?.message || r.stderr?.trim().slice(-400) || 'témoin absent';
      throw new Error('Bac Codex ' + mode + ' : ' + cause);
    }
    if (ecrire && readFileSync(join(projet, 'sortie.txt'), 'utf8').trim() !== 'verifie') {
      throw new Error('Bac Codex : écriture du témoin dans le projet non confirmée.');
    }
    console.log('Bac Codex ' + mode + ' : /proc et droits du projet vérifiés.');
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
