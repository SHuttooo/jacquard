// Les tests d'un chantier Codex trouvent les dépendances du dépôt principal, en lecture seule (13/12).
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dependancesDepot } from './chantier-codex-nas.mjs';

const racine = realpathSync(mkdtempSync(join(tmpdir(), 'deps-')));
const depot = join(racine, 'code'); mkdirSync(join(depot, '.git'), { recursive: true });
assert.equal(dependancesDepot(join(depot, '.git'), '/app/.git'), null, 'sans node_modules : rien à monter');
mkdirSync(join(depot, 'node_modules'));
assert.deepEqual(dependancesDepot(join(depot, '.git'), '/app/.git'), { hote: join(depot, 'node_modules'), service: '/app/node_modules' });
assert.equal(dependancesDepot(join(depot, '.git'), '/app/depot.git'), null, 'dépôt nu : pas de dossier de travail');
const autre = join(racine, 'autre'); mkdirSync(join(autre, '.git'), { recursive: true }); mkdirSync(join(racine, 'ailleurs'));
try { symlinkSync(join(racine, 'ailleurs'), join(autre, 'node_modules'), 'junction');
  assert.equal(dependancesDepot(join(autre, '.git'), '/app/.git'), null, 'lien redirigé : refusé'); } catch (e) { if (e.code !== 'EPERM') throw e; }
console.log('Dépendances du chantier : 4 cas OK');
