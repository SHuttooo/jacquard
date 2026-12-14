// Fil de code hors chantier sur le NAS, bac natif impossible (/proc) : repli sur la route conversationnelle (13/12).
import assert from 'node:assert/strict';
import { secoursConversationNas } from '../server/providers/codex-cli.mjs';

const mcp = { mcpServers: { jacquard: { command: 'node' } } };
const base = { nas: true, tourNas: false, prompt: 'bonjour', sessionId: null, route: () => true,
  agent: { code: true, secoursMcp: true, mcpConfig: mcp } };
const cas = (o = {}, a = {}) => secoursConversationNas({ ...base, ...o, agent: { ...base.agent, ...a } });

assert.equal(cas(), true, 'fil de code hors chantier, route allumée : repli');
assert.equal(cas({ nas: false }), false, 'hors NAS : jamais');
assert.equal(cas({ tourNas: true }), false, 'déjà sur la route : rien à faire');
assert.equal(cas({ route: () => false }), false, 'route éteinte : pas de repli');
assert.equal(cas({}, { secoursMcp: false }), false, 'projet sensible ou incognito (secoursMcp faux) : pas de repli');
assert.equal(cas({}, { chantierFil: true }), false, 'chantier : passe par le conteneur de chantier, pas par ce repli');
assert.equal(cas({}, { jsonSchema: {} }), false, 'sortie structurée : exclue');
assert.equal(cas({}, { verificationNas: true }), false, 'contrôle : jamais de repli');
assert.equal(cas({}, { mcpConfig: {} }), false, 'sans outils de Jacquard : pas de repli');
assert.equal(cas({ sessionId: 'abc' }), false, 'session reprise : exclue');
console.log('Secours conversation NAS : 10 cas OK');
