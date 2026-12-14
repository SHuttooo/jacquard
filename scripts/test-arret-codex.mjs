import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { bacCodex, createCodexCli } from '../server/providers/codex-cli.mjs';
import { runLines } from '../server/providers/proc.mjs';

test('arrêt d’un tour Codex synthétique', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'arret-codex-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const commande = join(dir, 'codex');
  const marque = join(dir, 'demarre');
  writeFileSync(commande, `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(marque)}, String(process.pid));
process.on('SIGTERM', () => {});
require('node:fs').writeSync(1, JSON.stringify({ type: 'thread.started', thread_id: 'synthetique' }) + '\\n');
setTimeout(() => {}, 6500);
`, { mode: 0o700 });
  const moteur = createCodexCli({ commande, isolement: false });
  const tour = signal => moteur.chat({ prompt: 'test', cwd: dir, signal });
  await t.test('un arrêt avant le lancement ne démarre aucun processus', async () => {
    const ac = new AbortController();
    ac.abort();
    for await (const _ of tour(ac.signal)) {}
    assert.equal(existsSync(marque), false);
  });
  await t.test('un arrêt en cours ferme le flux en moins de cinq secondes', async () => {
    const ac = new AbortController();
    const flux = tour(ac.signal);
    let sortie;
    do { sortie = await flux.next(); } while (!sortie.done && sortie.value.type !== 'session');
    assert.equal(sortie.done, false);
    const debut = performance.now();
    ac.abort();
    assert.equal((await flux.next()).done, true);
    const duree = performance.now() - debut;
    assert.ok(duree < 5000, `${duree} ms`);
    const pid = Number(readFileSync(marque, 'utf8'));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    t.diagnostic(`Arrêt du processus réfractaire à TERM en ${Math.round(duree)} ms`);
  });
});

test('bubblewrap contient les sessions détachées du tour', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'arret-bac-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bac = bacCodex({ bin: '/bin/sh', args: ['-c', 'setsid sh -c "echo pret; exec sleep 7" & wait'], cwd: dir,
    tmp: dir, codexHome: '', planFil: { allowWrite: [], denyRead: [], denyWrite: [] } });
  assert.ok(bac.args.includes('--unshare-pid'), 'le bac doit posséder son espace PID');
  const sonde = spawnSync('bwrap', ['--ro-bind', '/', '/', '--unshare-pid', '--proc', '/proc', '--', '/bin/true'], { encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL' });
  if (sonde.status !== 0) return t.skip(sonde.stderr?.trim() || 'bwrap indisponible');
  const ac = new AbortController();
  const garde = setTimeout(() => ac.abort(), 9000);
  t.after(() => clearTimeout(garde));
  const flux = runLines(bac.bin, bac.args, { signal: ac.signal });
  assert.equal((await flux.next()).value, 'pret');
  const debut = performance.now();
  ac.abort();
  assert.equal((await flux.next()).done, true);
  assert.ok(performance.now() - debut < 5000);
});
