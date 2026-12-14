import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as git from './chantier-codex-nas.mjs';

function fixture(t) {
  const commun = realpathSync(mkdtempSync(join(tmpdir(), 'git-tour-')));
  t.after(() => rmSync(commun, { recursive: true, force: true }));
  const admin = join(commun, 'worktrees', 'a');
  const refs = join(commun, 'refs', 'heads', 'chantier');
  for (const dir of [admin, refs]) mkdirSync(dir, {recursive:true});
  const verrou = join(admin, 'index.lock');
  const branche = join(refs, 'a.lock');
  const voisin = join(refs, 'b.lock');
  writeFileSync(voisin, 'actif');
  return { plan: {commun, admin, branche:'chantier/a'}, verrou, branche, voisin };
}

test('Arrêter A conserve le verrou de B et libère seulement A', t => {
  const {plan, verrou, branche, voisin} = fixture(t);
  for (const p of [verrou, branche]) writeFileSync(p, '');
  git.nettoyerVerrous(plan);
  assert.ok(existsSync(voisin));
  assert.ok(!existsSync(verrou) && !existsSync(branche));
});

test('Un verrou antérieur interdit le démarrage sans toucher au fichier', t => {
  const {plan, verrou, branche} = fixture(t);
  git.verifierVerrous(plan);
  for (const p of [verrou, branche]) {
    writeFileSync(p, '');
    assert.throws(() => git.verifierVerrous(plan), /verrou/i);
    assert.ok(existsSync(p));
    rmSync(p);
  }
});

test('Aucun nettoyage Git sans arrêt confirmé du conteneur lancé', async t => {
  const {plan, verrou} = fixture(t);
  writeFileSync(verrou, '');
  await assert.rejects(git.arreterTourGit(plan, true, async () => { throw Error('docker indisponible'); }), /docker/);
  assert.ok(existsSync(verrou));
  await git.arreterTourGit(plan, false, async () => {});
  assert.ok(existsSync(verrou));
  await git.arreterTourGit(plan, true, async () => {});
  assert.ok(!existsSync(verrou));
});
