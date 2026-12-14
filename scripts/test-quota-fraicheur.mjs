import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { lireQuotas, notePlanEvent, REFUS_A_REVERIFIER_MS } from '../server/quota.mjs';
import { quotaEpuisePerime } from '../server/quota-fraicheur.mjs';

const futur = Math.floor(Date.now() / 1000) + 3600;
const ancien = new Date(Date.now() - REFUS_A_REVERIFIER_MS - 1000).toISOString();
const lireClaude = async () => (await lireQuotas({ fournisseurs: [{ id: 'claude', type: 'claude-cli' }], abonnements: {} }))[0];

test('Le redémarrage conserve la date du refus Claude et une réussite retire le blocage', async () => {
  const refus = { status: 'rejected', rateLimitType: 'five_hour', resetsAt: futur };
  notePlanEvent('claude', { at: ancien, rate_limit_info: refus });
  let fenetre = (await lireClaude()).fenetres.find(f => f.id === 'five_hour');
  assert.equal(fenetre.usedPct, null);
  assert.equal(fenetre.observedAt, ancien);
  notePlanEvent('claude', refus);
  fenetre = (await lireClaude()).fenetres.find(f => f.id === 'five_hour');
  assert.equal(fenetre.usedPct, 100);
  assert.equal(quotaEpuisePerime(fenetre, Date.parse(fenetre.observedAt) + REFUS_A_REVERIFIER_MS), true);
  notePlanEvent('claude', { status: 'allowed', rateLimitType: 'five_hour' });
  assert.equal((await lireClaude()).fenetres.find(f => f.id === 'five_hour').usedPct, null);
});

test('Le forfait Codex vient du compte connecté et les mesures sont isolées par CODEX_HOME', async t => {
  const racine = mkdtempSync(join(tmpdir(), 'quota-fictif-'));
  const avant = process.env.CODEX_HOME;
  t.after(() => {
    if (avant === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = avant;
    rmSync(racine, { recursive: true, force: true });
  });
  const demandes = [];
  let compte = { type: 'chatgpt', planType: 'pro', email: 'fixture@example.invalid' };
  const opts = { codex: {
    trouver: commande => { assert.equal(commande, 'codex-fixture'); return commande; },
    lancer(exe, args, options) {
      assert.equal(exe, 'codex-fixture');
      assert.deepEqual(args, ['app-server']);
      assert.equal(options.env.CODEX_HOME, process.env.CODEX_HOME);
      assert.equal(options.env.OPENAI_API_KEY, undefined);
      const enfant = new EventEmitter();
      enfant.stdout = new PassThrough();
      enfant.kill = () => enfant.stdout.end();
      enfant.stdin = new Writable({ write(chunk, _, cb) {
        const { method, id } = JSON.parse(chunk);
        demandes.push(method);
        const result = method === 'account/read' ? { account: compte }
          : method === 'account/rateLimits/read' ? { rateLimits: { primary: { usedPercent: 42, resetsAt: futur } } } : {};
        if (id) setImmediate(() => enfant.stdout.write(JSON.stringify({ id, result }) + '\n'));
        cb();
      } });
      return enfant;
    },
  } };
  const entree = { fournisseurs: [{ id: 'codex', type: 'codex-cli', commande: 'codex-fixture' }],
    abonnements: { codex: { plan: 'forfait-obsolete' } } };
  const lire = async () => (await lireQuotas(entree, opts))[0];
  process.env.CODEX_HOME = join(racine, 'a');
  const [un, deux] = await Promise.all([lire(), lire()]);
  assert.deepEqual(un, deux);
  assert.equal(un.plan, 'pro');
  assert.equal(un.fenetres[0].usedPct, 42);
  assert.doesNotMatch(JSON.stringify(un), /fixture@example|forfait-obsolete/);
  assert.deepEqual(demandes, ['initialize', 'initialized', 'account/read', 'account/rateLimits/read']);
  notePlanEvent('codex', { rateLimits: { limitId: 'codex', secondary: { usedPercent: 33 }, planType: 'pro' } });
  notePlanEvent('codex', { rateLimits: { limitId: 'model-fixture', secondary: { usedPercent: 100 } } });
  assert.equal((await lire()).fenetres.find(f => f.id === 'secondary').usedPct, 33);
  process.env.CODEX_HOME = join(racine, 'b');
  compte = { type: 'apiKey' };
  const sansForfait = await lire();
  assert.equal(sansForfait.plan, null);
  assert.deepEqual(sansForfait.fenetres, []);
  assert.equal(demandes.at(-1), 'account/read');
  process.env.CODEX_HOME = join(racine, 'c');
  mkdirSync(join(process.env.CODEX_HOME, 'sessions'), { recursive: true });
  writeFileSync(join(process.env.CODEX_HOME, 'sessions', 'rollout-fictif.jsonl'), JSON.stringify({
    timestamp: ancien, type: 'event_msg', payload: { type: 'token_count',
      rate_limits: { plan_type: 'test', primary: { used_percent: 100, resets_in_seconds: 24 * 3600 } } },
  }));
  const [horsLigne] = await lireQuotas(entree, { codex: { trouver: () => null } });
  assert.equal(horsLigne.fenetres[0].usedPct, null);
  assert.equal(horsLigne.fenetres[0].confiance, 'a_reverifier');
});
