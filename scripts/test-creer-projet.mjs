import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routesAgents } from '../server/routes-agents.mjs';
import { listeOutils } from '../server/mcp-socle.mjs';

const comptes = { jacquard: 'proprio', etudes: 'proprio', autre: 'invité', prive: 'proprio' };
const projects = Object.fromEntries(Object.keys(comptes).map(id => [id, { id, sensible: id === 'prive' }]));
async function creer(b) {
  const res = { end() {} };
  return routesAgents({
    TOKEN: 'test',
    readBody: async () => ({ _project: 'jacquard', ...b }),
    ownerOf: id => comptes[id] ?? null,
    db: { getProject: id => projects[id], ancestors: id => [projects[id]].filter(Boolean) },
    runner: { logActivity() {} },
    agentQuota: () => false,
    createProjectFlow: async ({ parent_id }) => {
      res.parent = parent_id;
      return { project: { id: 'expose' } };
    },
    json: (rep, code, corps) => ({ code, corps, parent: rep.parent }),
  }, { headers: { 'x-jacquard-token': 'test' } }, res, { p: '/api/agent/creer_projet' });
}

test('les pilotes voient directement creer_projet en mode différé', () => {
  const outils = [{ name: 'creer_projet', description: 'Crée un sous-projet.', inputSchema: { type: 'object' } }];
  for (const role of ['pilote', 'pilote_code']) {
    const liste = listeOutils(outils, { role, env: { JACQUARD_OUTILS_MODE: 'differe' } });
    assert.ok(liste.some(o => o.name === 'creer_projet'), role);
  }
});

test('crée sous le parent choisi et garde le projet courant par défaut', async () => {
  assert.equal((await creer({ parent: 'etudes' })).parent, 'etudes');
  assert.equal((await creer({ _project: 'etudes' })).parent, 'etudes');
});

test('refuse un parent inconnu ou d’un autre compte sans créer de projet', async () => {
  for (const parent of ['absent', 'autre']) {
    const r = await creer({ parent });
    assert.equal(r.code, 404);
    assert.equal(r.parent, undefined);
  }
});

test('un projet sensible ne crée pas de sous-projet dans un espace ordinaire', async () => {
  const r = await creer({ _project: 'prive', parent: 'etudes' });
  assert.equal(r.code, 403);
  assert.equal(r.parent, undefined);
});
