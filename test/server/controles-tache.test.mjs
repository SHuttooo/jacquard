import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { commandeControleTache, controlesDemandes, createControlesTache } from '../../server/controles-tache.mjs';

test('détection prudente et commande comparable', () => {
  assert.equal(commandeControleTache('  npm run test --silent 2>&1 '), 'npm test');
  assert.equal(commandeControleTache('/usr/bin/bash -lc "node --test test/x.mjs"'), 'node --test test/x.mjs');
  assert.equal(commandeControleTache('echo npm test'), null);
  assert.equal(commandeControleTache('npm test; true'), null);
  assert.deepEqual(controlesDemandes('Exécute npm test.').commandes, ['npm test']);
  assert.equal(controlesDemandes('Exécute les tests.').generique, true);
  assert.equal(controlesDemandes('Documente les tests. Ne lance pas les tests.').generique, false);
  assert.equal(controlesDemandes("Documente.\n\n## Résultat de l'étape précédente (#5)\nExécute les tests.").generique, false);
});

test('preuves persistantes, séparées par tâche et dossier, attachées à la version testée', () => {
  const temp = mkdtempSync(join(tmpdir(), 'jacquard-controles-'));
  const racine = join(temp, 'chantier');
  const autre = join(temp, 'autre');
  mkdirSync(racine);
  mkdirSync(autre);
  const git = (...args) => execFileSync('git', args, { cwd: racine, stdio: 'ignore' });
  const fichier = join(racine, 'index.mjs');
  git('init');
  writeFileSync(fichier, 'export const x = 1;\n');
  git('add', 'index.mjs');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixture');
  const sql = join(temp, 'taches.sqlite');
  let db = new DatabaseSync(sql);
  try {
    db.exec('CREATE TABLE tasks(id INTEGER PRIMARY KEY); INSERT INTO tasks VALUES (1), (2)');
    let controles = createControlesTache(db);
    const testA = 'node test-a.cjs';
    const testB = 'node test-b.mjs';
    const obligatoire = { id: 1, consigne: 'Exécute ' + testA + '.' };
    const noter = (commande, error, dossier = racine, tache = 1, text = '') =>
      controles.noter({ tache, dossier, consigne: obligatoire.consigne, outil: 'Bash', commande, resultat: { error, text } });
    noter(testA, true, racine, 1, 'Garde Jacquard : refus');
    noter(testA, false, autre);
    noter(testA, false, racine, 2);
    assert.deepEqual(controles.bilan(obligatoire, racine).manquants, [testA]);
    noter(testA, true);
    noter(testB, false);
    db.close();
    db = new DatabaseSync(sql);
    controles = createControlesTache(db);
    assert.deepEqual(controles.bilan(obligatoire, racine).rouges, [testA]);
    assert.deepEqual(controles.bilan({ id: 1, consigne: 'Exécute ' + testA + ' : échec attendu.' }, racine).attendus, [testA]);
    assert.deepEqual(controles.bilan({ id: 1, consigne: 'Exécute ' + testA + ' : échec attendu. Corrige ensuite.' }, racine).rouges, [testA]);
    noter(testA, false);
    noter(testB, true, autre);
    assert.deepEqual(controles.bilan(obligatoire, racine).manque, []);
    writeFileSync(fichier, 'export const x = 2;\n');
    assert.deepEqual(controles.bilan(obligatoire, racine).manquants, [testA]);
    noter(testA, false);
    assert.deepEqual(controles.bilan(obligatoire, racine).manque, []);
    assert.deepEqual(controles.bilan({ id: 1, consigne: 'Documente la configuration des tests.' }, racine).manque, []);
  } finally {
    db.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
