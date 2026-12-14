import assert from 'node:assert/strict';
import { createRunner } from '../server/runner.mjs';
import { openDb } from '../server/db.mjs';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { choisirRelecteurs } from '../server/relecture-croisee.mjs';
import { appelerModele } from '../server/petit-modele.mjs';

const claude = { id: 'claude', nom: 'Claude', type: 'claude-cli' };
const codex = {
  id: 'codex', nom: 'Codex', type: 'codex-cli', modele_defaut: 'gpt-6.2-sol',
  async status() { return { ok: true }; },
  async *chat() { yield { type: 'text', text: 'réponse de Codex' }; },
};
const local = { id: 'local', nom: 'Local', type: 'openai-local', local: true };
let pause = false;
const getProviders = () => ({
  byId: { ...(pause ? {} : { claude }), codex, local },
  pauses: pause ? { claude: { jusqua: null } } : {},
  configures: { claude, codex, local },
});
const roles = { chat: ['claude:opus'], coordination: ['claude:opus'], code: ['claude:sonnet'],
  tri: ['claude:haiku'], juge: ['claude:haiku'], sensible: ['local'] };
const db = openDb(':memory:');
db.ancestors = id => id === 'enfant' ? [{ sensible: true }] : [];
const runner = createRunner({
  db,
  contexte: { racines: ['/central'] }, root: process.cwd(), getProviders, getRegles: () => ({ roles }),
});
const choix = (sel, role, project) => runner.resolveChain(sel, { role, project }).map(c => [c.provider.id, c.model]);
assert.deepEqual(choix('auto', 'coordination'), [['claude', 'opus']]);
pause = true;
assert.deepEqual(choix('auto', 'chat'), [['codex', 'gpt-6.2-astra']]);
assert.deepEqual(choix('auto', 'coordination'), [['codex', 'gpt-6.2-astra']]);
assert.deepEqual(choix('auto', 'code'), [['codex', 'gpt-6.2-sol']]);
assert.deepEqual(choix('auto', 'tri'), [['codex', 'gpt-6-luna']]);
assert.deepEqual(choix('auto', 'juge'), [['codex', 'gpt-6-luna']]);
assert.deepEqual(choix('claude:opus', 'chat'), [['codex', 'gpt-6.2-astra']]);
assert.deepEqual(choix('auto', 'chat', { id: 'enfant' }), [['local', '']]);
assert.deepEqual(runner.secoursPour({ id: 'perso' }).map(c => c.provider.id), ['codex']);
const fond = await appelerModele({ prompt: 'Test', modeles: ['claude:haiku'], getProviders, resolveChain: runner.resolveChain });
assert.equal(fond?.text, 'réponse de Codex');
assert.equal(fond?.modele, 'gpt-6-luna');
const relecture = choisirRelecteurs({ codeur: 'codex:gpt-6.2-sol', fournisseursActifs: ['codex'] });
assert.deepEqual(relecture.relecteurs, ['codex:gpt-6.2-astra']);
pause = false;
assert.deepEqual(choix('auto', 'coordination'), [['claude', 'opus']]);

let heure = Date.parse('2026-12-10T12:00:00Z');
const { protegerAppel, stockagePauses } = await import('../server/pause-fournisseur.mjs');
const fichier = join(mkdtempSync(join(tmpdir(), 'jacquard-pause-')), 'pauses.json');
const stockage = stockagePauses(fichier, () => heure);
const lireApresRedemarrage = stockagePauses(fichier, () => heure).lire;
const moteur = protegerAppel({ ...claude, async *chat() { yield 'début'; yield 'fin'; } }, lireApresRedemarrage);
const tour = moteur.chat({});
assert.equal((await tour.next()).value, 'début');
stockage.regler('claude', { actif: false, jusqua: '2026-12-10T12:01:00Z' });
assert.equal(lireApresRedemarrage().claude.jusqua, '2026-12-10T12:01:00.000Z');
assert.equal((await tour.next()).value, 'fin');
await assert.rejects(moteur.chat({}).next(), /temporairement désactivé/);
heure += 60_000;
assert.equal((await moteur.chat({}).next()).value, 'début');
stockage.regler('claude', { actif: false });
await assert.rejects(moteur.chat({}).next(), /temporairement désactivé/);
stockage.regler('claude', { actif: true });
assert.equal((await moteur.chat({}).next()).value, 'début');
console.log('Pause fournisseur : chaînes Auto, choix explicite, confidentialité et reprise vérifiés.');
