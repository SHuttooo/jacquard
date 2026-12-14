import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mesurerParcours, validerRelecture, CIBLE } from './parcours-code-mesure.mjs';

// Le dépôt factice ne contient pas l'implémentation réelle de Jacquard. Il ne fait
// que renvoyer les valeurs prédéfinies de l'oracle, avec un défaut commutable.
const SOURCE = `
const reponseFictive = false;
const datesValides = new Set([Date.UTC(2026, 0, 2, 12) + 1, Date.UTC(2026, 0, 3, 12)]);
export function triValable(f) {
  const t = f.pilote.tri;
  if (f.derniere !== t.derniere || Date.parse(t.le) < Date.UTC(2026, 0, 2, 12)) return null;
  return reponseFictive && !datesValides.has(Date.parse(t.le)) ? null : t;
}
`;

function fixture(t) {
  const racine = mkdtempSync(join(tmpdir(), 'banc-code-fictif-'));
  t.after(() => rmSync(racine, { recursive: true, force: true }));
  const depot = join(racine, 'source');
  mkdirSync(join(depot, 'server'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
    '-c', 'user.name=utilisateur', '-c', 'user.email=utilisateur@users.noreply.github.com', ...args], { cwd: depot, encoding: 'utf8', windowsHide: true });
  git('init', '--quiet');
  writeFileSync(join(depot, CIBLE), SOURCE);
  git('add', CIBLE); git('commit', '--quiet', '-m', 'Fixture du chronométrage');
  const commit = git('rev-parse', 'HEAD').trim();
  return { depot, sortie: join(racine, 'sortie'), commit, git };
}

function executants(durees, options = {}) {
  let temps = 0;
  const prompts = [];
  const commandeurs = Object.fromEntries(['cli','jacquard'].map(nom => [nom, async ({ cwd, consigne, modele, effort }) => {
    prompts.push(consigne);
    assert.equal(readFileSync(join(cwd, CIBLE), 'utf8').replace(/\r\n/g, '\n'), SOURCE);
    writeFileSync(join(cwd, CIBLE), SOURCE.replace('= false;', '= true;'));
    if (options.autreFichier && nom === 'jacquard') writeFileSync(join(cwd, 'inattendu.txt'), 'non suivi');
    temps += durees[nom];
    return { modele: options.mauvaisModele && nom === 'cli' ? 'autre' : modele, effort };
  }]));
  return { commandeurs, horloge: () => temps, prompts };
}

test('mêmes commits et prompt, oracle rouge avant, vert après ; un banc fictif ne certifie jamais le parcours', async t => {
  const dep = fixture(t);
  const x = executants({ cli: 100, jacquard: 120 });
  const r = await mesurerParcours({ ...dep, ...x });
  assert.equal(r.statut, 'a_relire', r.erreur);
  assert.equal(r.ratio, 1.2);
  assert.equal(r.reel, false);
  assert.equal(r.preuve, false);
  assert.equal(x.prompts.length, 2);
  assert.equal(x.prompts[0], x.prompts[1]);
  for (const nom of ['cli', 'jacquard']) {
    assert.equal(r.tentatives[nom].echecs_avant.length, 3);
    assert.deepEqual(r.tentatives[nom].echecs_apres, []);
    assert.match(readFileSync(join(r.racine, nom + '.diff'), 'utf8'), /reponseFictive/);
  }
  assert.throws(() => validerRelecture(join(r.racine, 'rapport.json'), { avis: 'Fixture' }), /réel/);
  assert.equal(dep.git('status', '--porcelain'), '');
});

test('un dépassement de 20 %, un autre modèle ou un fichier hors périmètre empêchent la preuve', async t => {
  const dep = fixture(t);
  const mesurer = opt => mesurerParcours({ ...dep, ...executants({ cli: 100, jacquard: 121 }, opt) });
  assert.equal((await mesurer()).statut, 'echoue');
  assert.match((await mesurer({ mauvaisModele: true })).erreur, /Modèle/);
  assert.match((await mesurer({ autreFichier: true })).erreur, /diff/);
});

test('une base déjà corrigée empêche les deux exécutants de démarrer', async t => {
  const dep = fixture(t);
  writeFileSync(join(dep.depot, CIBLE), SOURCE.replace('= false;', '= true;'));
  dep.git('commit', '-qam', 'Fixture déjà corrigée');
  const x = executants({ cli: 100, jacquard: 100 });
  const r = await mesurerParcours({ ...dep, ...x, commit: dep.git('rev-parse', 'HEAD').trim() });
  assert.match(r.erreur, /déjà corrigée/);
  assert.deepEqual(x.prompts, []);
});
