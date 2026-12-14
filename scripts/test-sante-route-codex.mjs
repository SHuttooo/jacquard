import assert from 'node:assert/strict';
import { test } from 'node:test';
import { petitModele } from '../server/memoire-rangement.mjs';
import { createSanteProfonde, verifierMcp } from '../server/sante-profonde.mjs';
import { fileURLToPath } from 'node:url';
import { conversationCodexNas } from '../server/providers/codex-cli.mjs';

for (const mode of ['natif', 'conversation', 'panne', 'indisponible', 'quota', 'vide', 'socket absent']) test('Santé Codex · ' + mode, async () => {
  const nas = mode !== 'natif', tours = [];
  const codex = { id: 'codex', type: 'codex-cli', fullTranscriptEachTurn: nas && mode !== 'socket absent', conversationNasDemandee: nas,
    async status() { return { ok: !['indisponible', 'quota'].includes(mode), detail: mode === 'quota' ? 'quota épuisé' : '',
      capacites: { conversation: { ok: this.fullTranscriptEachTurn }, natif: { ok: !nas } } }; },
    async *chat({ agent, prompt }) {
      const viaNas = conversationCodexNas(agent, prompt);
      tours.push(viaNas ? 'conversation' : 'natif');
      if (nas && !viaNas) throw Error("bwrap: Can't mount proc on /newroot/proc");
      if (mode === 'panne') throw Error('socket fermé');
      if (mode === 'vide') return;
      yield { type: 'text', text: 'ok' };
    } };
  const secours = { id: 'autre', status: async () => ({ ok: true }), async *chat() { tours.push('secours'); yield { type: 'text', text: 'ok' }; } };
  const sonde = petitModele({ db: { addRun() {} }, kind: 'sante-profonde', modeles: () => ['codex:test'],
    getProviders: () => ({ byId: { codex } }), resolveChain: () => [codex, secours].map(provider => ({ provider, model: 'test' })) });
  const s = await createSanteProfonde({ socketSuperviseur: null, delaiTourMs: 100, mcp: async () => ({ ok: true }),
    miniTour: () => sonde({ prompt: 'Réponds ok.' }) }).verifier();
  assert.equal(s.etat, mode === 'quota' ? 'degrade' : ['natif', 'conversation'].includes(mode) ? 'ok' : 'ko');
  assert.deepEqual(tours, ['indisponible', 'socket absent', 'quota'].includes(mode) ? [] : [nas ? 'conversation' : 'natif']);
});

test('Le MCP de diagnostic démarre sans projet et ne publie qu’un outil', async () => {
  const etat = await verifierMcp({ mcp: fileURLToPath(new URL('../server/mcp-sante.mjs', import.meta.url)), delaiMs: 3000 });
  assert.equal(etat.outils, 1, etat.detail);
});

test('Une route conversationnelle requise qui ne répond plus reste rouge', async () => {
  const s = await createSanteProfonde({ conversationCodexDemandee: () => true, socketSuperviseur: null, delaiTourMs: 15,
    mcp: async () => ({ ok: true }), miniTour: () => new Promise(() => {}) }).verifier();
  assert.equal(s.etat, 'ko');
});
