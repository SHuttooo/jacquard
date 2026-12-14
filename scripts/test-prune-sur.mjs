// Prune des worktrees sans risque (incident du 13/12) : refusé quand il retirerait beaucoup de worktrees d'un coup.
import assert from 'node:assert/strict';
import { mkdtempSync, renameSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { pruneSur, entreesPrune } from '../server/git-prune-sur.mjs';

const g = (args, cwd) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const R = mkdtempSync(join(tmpdir(), 'prune-')), D = join(R, 'd');
g(['init', '-q', D]); g(['commit', '-q', '--allow-empty', '-m', 'x'], D);
for (let i = 0; i < 6; i++) g(['worktree', 'add', '-q', '-b', 'b' + i, join(R, 'w' + i)], D);
const nb = () => g(['worktree', 'list', '--porcelain'], D).split('\n').filter(l => l.startsWith('worktree ')).length;

assert.equal(entreesPrune('Removing worktrees/a: x\nRemoving worktrees/b: y\n'), 2);
assert.deepEqual(pruneSur({ cwd: D }), { ok: true, retirees: 0 }, 'rien à retirer');
renameSync(join(R, 'w0'), join(R, 'w0-parti'));
assert.equal(pruneSur({ cwd: D }).retirees, 1, 'un worktree vraiment parti : retiré');
assert.equal(nb(), 6);
for (let i = 1; i < 6; i++) renameSync(join(R, 'w' + i), join(R, 'w' + i + '-cache')); // comme un dossier data non monté
let journal = '';
const r = pruneSur({ cwd: D, journal: m => { journal = m; } });
assert.equal(r.ok, false, 'cinq worktrees invisibles d’un coup : refusé'); assert.match(journal, /refusé/);
assert.equal(nb(), 6, 'aucun dossier d’administration effacé');
assert.equal(pruneSur({ cwd: join(R, 'nulle-part') }).ok, false, 'aperçu impossible : pas de prune');

for (const f of ['server/chantiers.mjs', 'server/pilote-evolution.mjs', 'server/recalage-file.mjs'])
  assert.doesNotMatch(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /\['worktree', 'prune'\]/, f + ' : plus de prune direct');
console.log('Prune sans risque : 8 cas OK');
