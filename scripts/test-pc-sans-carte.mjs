// Commandes PC sans carte en Exécution (07/12 soir) : server/pc-sans-carte.mjs.
import assert from 'node:assert/strict';
import { cartePC, raisonCartePC } from '../server/pc-sans-carte.mjs';
const code = { kind: 'code' }, gen = { kind: 'general' };
const libre = ['git branch -a --list "*lot74*" -v; git ls-remote --heads origin "*lot74*"',
  'git merge-base --is-ancestor HEAD origin/essai/lot74; "ancetre=$LASTEXITCODE"; git merge --no-ff origin/essai/lot74 -m "Integ lot 74"; git lfs pull',
  'Get-ChildItem -Recurse Source | Select-Object -First 20', 'git log --format=%H -5', '& "C:\\UE\\Build.bat" AstrolabEditor Win64 Development'];
for (const c of libre) assert.equal(cartePC({ cmd: c, projet: code, niveau: 'execution' }).carte, false, c);
const graves = ['Remove-Item -Recurse x', 'git push origin main', 'git reset --hard HEAD~1', 'git clean -fdx', 'rm -rf build',
  'Invoke-WebRequest -Uri https://x -Method Post -Body $b', 'curl -X POST https://x', 'npm publish', 'shutdown /r', 'Stop-Process -Name UnrealEditor', 'git branch -D essai', 'iex $s'];
for (const c of graves) assert.ok(raisonCartePC(c), c);
assert.equal(cartePC({ cmd: 'git merge origin/x', projet: gen, niveau: 'edition' }).carte, true);
assert.equal(cartePC({ cmd: 'git status', projet: gen, niveau: 'execution' }).carte, false);
assert.equal(cartePC({ cmd: 'git status', projet: code, niveau: 'edition' }).carte, false);
assert.equal(cartePC({ cmd: 'git status', projet: { kind: 'code', sensible: 1 }, niveau: 'execution' }).carte, true);
assert.equal(cartePC({ cmd: 'git merge origin/x', projet: code, niveau: 'execution', permissions: 'plan' }).carte, true);
console.log('test-pc-sans-carte : OK');
// « Toujours pour ce projet »
import { reglePC, couvertParRegle } from '../server/pc-sans-carte.mjs';
assert.deepEqual(reglePC('git merge --no-ff origin/x', 'astrolab'), { outil: 'executer_sur_pc', prefixe: 'git merge', projet: 'astrolab' });
assert.equal(reglePC('git push origin main', 'astrolab'), null);
assert.equal(reglePC('Remove-Item x', 'astrolab'), null);
assert.equal(reglePC('git status; rm x', 'astrolab'), null);
assert.equal(reglePC('$a=1', 'astrolab'), null);
const R = [{ outil: 'executer_sur_pc', prefixe: 'git merge', projet: 'astrolab' }];
assert.ok(couvertParRegle('git merge origin/y', 'astrolab', R));
assert.ok(!couvertParRegle('git merge origin/y', 'autre', R));
assert.equal(cartePC({ cmd: 'git merge origin/y', projet: { id: 'astrolab', kind: 'general' }, niveau: 'lecture', regles: R }).carte, false);
console.log('test-pc-sans-carte (toujours) : OK');
// Modes Demander / Classique / Turbo (07/12)
assert.equal(cartePC({ cmd: 'git merge origin/x', projet: code, niveau: 'execution', permissions: 'demander' }).carte, true);
assert.equal(cartePC({ cmd: 'git merge origin/y', projet: { id: 'astrolab', kind: 'code' }, niveau: 'execution', permissions: 'demander', regles: R }).carte, false);
assert.equal(cartePC({ cmd: 'git status', projet: code, niveau: 'execution', permissions: 'auto' }).carte, false);
assert.equal(cartePC({ cmd: 'Stop-Process -Name UnrealEditor', projet: gen, niveau: 'lecture', permissions: 'turbo' }).carte, false);
assert.equal(cartePC({ cmd: 'git status', projet: gen, niveau: 'edition', permissions: 'turbo' }).carte, false);
for (const c of ['Remove-Item -Recurse x', 'git push origin main', 'curl -X POST https://x', 'npm publish', 'scp a b:c', 'git reset --hard HEAD~1'])
  assert.equal(cartePC({ cmd: c, projet: code, niveau: 'execution', permissions: 'turbo' }).carte, true, c);
assert.equal(cartePC({ cmd: 'git status', projet: { kind: 'code', sensible: 1 }, niveau: 'execution', permissions: 'turbo' }).carte, true);
console.log('test-pc-sans-carte (modes) : OK');
// Lecture pure : jamais de carte, quel que soit le mode ou le niveau (07/12, Q253)
import { lecturePC } from '../server/pc-sans-carte.mjs';
for (const c of ['Get-Content Saved\\compilation.log -Tail 50 | Select-String error', 'Select-String -Path Saved\\Logs\\*.log -Pattern "error" -Context 1,3',
  'Get-Content x.log -Encoding Unicode | Select-Object -Last 40', 'git status; git log -3', 'git branch -a --list "*lot74*" -v', 'git remote -v', 'git stash list', 'git config --get user.name', 'git ls-remote origin', 'git ls-remote --heads origin "lot/*"']) {
  assert.ok(lecturePC(c), c);
  for (const [permissions, niveau] of [['plan', 'lecture'], ['demander', 'lecture'], ['auto', 'edition'], [null, null]])
    assert.equal(cartePC({ cmd: c, projet: gen, niveau, permissions }).carte, false, `${c} / ${permissions} / ${niveau}`);
}
for (const c of ['git stash', 'git branch nouveau', 'git tag v1', 'git branch -D x', 'git config user.name x', 'cat a > b', 'Remove-Item x', 'git ls-remote https://exemple.com/x.git', 'git ls-remote --heads http://100.64.0.10:3030/proprio/astrolab', '"ancetre=$LASTEXITCODE"', 'Get-ChildItem | ForEach-Object { $_.Delete() }'])
  assert.ok(!lecturePC(c), c);
assert.equal(cartePC({ cmd: 'Get-Content a.txt', projet: { kind: 'code', sensible: 1 }, niveau: 'execution' }).carte, true);
console.log('test-pc-sans-carte (lectures) : OK');
// Push vers une branche de travail : « Toujours » possible pour CE remote et CETTE branche (07/12, Q254)
{
  const q254 = 'git push origin proto/socle 2>&1 | Out-String; git status -s';
  assert.deepEqual(reglePC(q254, 'astrolab'), { outil: 'executer_sur_pc', prefixe: 'git push origin proto/socle', projet: 'astrolab' });
  for (const c of ['git push origin main', 'git push -f origin x', 'git push --force origin x', 'git push origin +x', 'git push origin x:main', 'git push origin --delete x', 'git push --mirror origin', 'git push origin x; git push origin y', 'git push origin refs/heads/main', 'git push origin heads/master', 'git push origin origin/main', 'git push origin HEAD', 'git push origin a..b'])
    assert.equal(reglePC(c, 'astrolab'), null, c);
  const RP = [{ outil: 'executer_sur_pc', prefixe: 'git push origin proto/socle', projet: 'astrolab' }];
  const oro = { id: 'astrolab', kind: 'code' };
  assert.equal(cartePC({ cmd: q254, projet: oro, niveau: 'execution', regles: RP }).carte, false);
  // 08/12-c (Q282) : une branche de travail n'a plus de carte d'office ; le garde du PC vérifie que le remote est la forge.
  assert.equal(cartePC({ cmd: 'git push origin autre', projet: oro, niveau: 'execution', regles: RP }).carte, false);
  assert.equal(cartePC({ cmd: 'git push origin main', projet: oro, niveau: 'execution', regles: RP }).carte, true);
  assert.equal(cartePC({ cmd: 'git push origin proto/socle; Remove-Item x', projet: oro, niveau: 'execution', regles: RP }).carte, true);
  assert.equal(cartePC({ cmd: 'git push -f origin proto/socle', projet: oro, niveau: 'execution', regles: RP }).carte, true);
  console.log('test-pc-sans-carte (push branche) : OK');
}
