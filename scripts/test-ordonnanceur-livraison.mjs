import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createOrdonnanceur } from '../server/ordonnanceur.mjs';

test('La prise et son reçu survivent à la perte du processus', async () => {
  const raw = new DatabaseSync(':memory:');
  const creer = () => createOrdonnanceur({ raw, maintenant: () => 10, planifier: () => 1, annuler: () => {} });
  const etats = () => raw.prepare('SELECT etat FROM echeances_livraisons ORDER BY id').all().map(row => row.etat);
  let finir, nombre = 0;
  try {
    const avant = creer();
    avant.enregistrer('test', () => { nombre++; return new Promise(resolve => { finir = resolve; }); });
    avant.programmer('r', 'test', 5);
    avant.demarrer();
    assert.deepEqual(etats(), ['en_cours']);
    avant.arreter();
    const apres = creer();
    apres.enregistrer('test', () => { nombre++; });
    apres.demarrer();
    assert.deepEqual(etats(), ['interrompue']);
    assert.equal(nombre, 1);
    finir(); await Promise.resolve();
    assert.deepEqual(etats(), ['interrompue']);
    apres.programmer('r', 'test', 5);
    apres.passer();
    assert.deepEqual(etats(), ['interrompue','livree']);
    apres.arreter();
  } finally { raw.close(); }
});
