import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routesAgents } from '../server/routes-agents.mjs';

async function demander(type, titre) {
  const cartes = [];
  const res = { end() {} };
  const reponse = await routesAgents({
    TOKEN: 'test',
    readBody: async () => ({ _project: 'etudes', type, titre }),
    ownerOf: () => 'proprio',
    runner: { logActivity() {} },
    rolesPermanents: { roleDuFil: () => null },
    attente: { deposer: carte => { cartes.push(carte); return { numero: 'Q1' }; } },
    json: (_res, code, corps) => ({ code, ...corps }),
  }, { headers: { 'x-jacquard-token': 'test' } }, res, { p: '/api/agent/demander_a_utilisateur' });
  return { reponse, cartes };
}

test('redirige les créations de projet et de tâche vers leur outil sans déposer de carte', async () => {
  for (const [type, titre, outil] of [
    ['question', 'Peux-tu créer le sous-projet « Estimation de profondeur » ?', 'creer_projet'],
    ['geste', 'Créer un projet Études', 'creer_projet'],
    ['geste', 'Créer une tâche pour préparer l’oral', 'creer_tache'],
  ]) {
    const { reponse, cartes } = await demander(type, titre);
    assert.equal(reponse.code, 400, titre);
    assert.equal(reponse.outil, outil);
    assert.match(reponse.error, /délègue/);
    assert.deepEqual(cartes, []);
  }
});

test('accepte les questions de décision et les gestes qui exigent l’utilisateur', async () => {
  for (const [type, titre] of [
    ['question', 'Quel nom préfères-tu pour le sous-projet ?'],
    ['question', 'Peux-tu te connecter pour créer le sous-projet ensuite ?'],
    ['relecture', 'Créer un sous-projet : relire la procédure'],
    ['accord', 'Créer un sous-projet pour ce sujet ?'],
  ]) {
    const { reponse, cartes } = await demander(type, titre);
    assert.equal(reponse.code, 200, titre);
    assert.equal(cartes.length, 1);
  }
});
