// Banc hors production. Le superviseur lance exactement un tour par conteneur PID privé.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { bacCodex, findCodex } from '../server/providers/codex-cli.mjs';

assert.ok(existsSync('/.dockerenv') && process.env.JACQUARD_ESSAI_TOUR === '1');
const [mode, duree] = process.argv.slice(2);
assert.ok(['read-only', 'workspace-write'].includes(mode));
assert.ok(['court', 'attendre'].includes(duree));
const projet = '/tmp/projet', compte = '/tmp/compte', travail = '/tmp/travail';
for (const dir of [projet, compte, travail]) mkdirSync(dir, { mode: 0o700 });
writeFileSync(projet + '/temoin', 'local');
const programme = [
  'set -eu',
  'test -r /proc/self/status',
  'test -n "$(readlink /proc/self/exe)"',
  'test "$(cat temoin)" = local',
  mode === 'workspace-write' ? 'echo ok > resultat' : 'test ! -w temoin',
  'echo PRET',
  ...(duree === 'attendre' ? ['setsid sleep 280 &', 'wait'] : []),
].join('\n');
const binaire = await findCodex('auto');
assert.ok(binaire);
function dansConteneur(args) {
  const lancement = bacCodex({
    bin: binaire, cwd: projet, tmp: travail, codexHome: compte, ecrire: mode === 'workspace-write',
    env: { PATH: process.env.PATH, HOME: compte, CODEX_HOME: compte },
    args,
  });
  // Docker crée l'espace PID avant le montage de proc. Cette adaptation reste confinée au banc.
  const i = lancement.args.indexOf('--unshare-pid');
  assert.ok(i >= 0);
  lancement.args.splice(i, 1);
  return lancement;
}
if (duree === 'court') {
  const rpc = dansConteneur(['app-server', '--listen', 'stdio://']);
  const enfant = spawn(rpc.bin, rpc.args, { cwd: projet, stdio: ['pipe', 'pipe', 'inherit'] });
  const fin = once(enfant, 'close');
  const lignes = createInterface({ input: enfant.stdout });
  const limite = setTimeout(() => enfant.kill(), 15000);
  try {
    enfant.stdin.write(JSON.stringify({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'jacquard_recette', version: '1' }, capabilities: {},
    } }) + '\n');
    let identifie = false;
    for await (const ligne of lignes) {
      const reponse = JSON.parse(ligne);
      if (reponse.id !== 1) continue;
      assert.ok(reponse.result?.userAgent);
      identifie = true;
      break;
    }
    assert.ok(identifie, 'réponse initialize du vrai app-server');
    console.log('App-server : initialize corrélé, sans génération.');
  } finally {
    clearTimeout(limite);
    enfant.stdin.end();
    enfant.kill();
    await fin;
  }
}
const lancement = dansConteneur(['sandbox', '-c', 'sandbox_mode="' + mode + '"',
  '-c', 'sandbox_workspace_write.exclude_slash_tmp=true', '--', '/bin/sh', '-c', programme]);
console.log('Espace du conteneur', readlinkSync('/proc/self/ns/pid'), 'mode', mode);
const r = spawnSync(lancement.bin, lancement.args, { cwd: projet, stdio: 'inherit', timeout: 300000 });
if (r.error) throw r.error;
assert.equal(r.status, 0, 'shell Codex');
if (mode === 'workspace-write') assert.equal(readFileSync(projet + '/resultat', 'utf8').trim(), 'ok');
else assert.ok(!existsSync(projet + '/resultat'));
