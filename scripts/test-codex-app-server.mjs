import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { tourAppServer } from '../server/providers/codex-app-server.mjs';
import { createCodexCli, modeleConfigCodex, modelesCompteCodex } from '../server/providers/codex-cli.mjs';
import { lireQuotas, notePlanEvent } from '../server/quota.mjs';

const profils = {
  'test-compte-a': { planType: 'plus', primary: { usedPercent: 19, resetsAt: 4070908800 } },
  'test-compte-b': { planType: 'pro', primary: { usedPercent: 84, resetsAt: 4070912400 } },
};

// Le même processus Node sert de pair JSON-RPC local et de banc, sans modèle ni compte.
if (process.argv[2] === '--pair') {
  const { createInterface } = await import('node:readline');
  const mode = process.argv[3];
  // Le pair ne lit aucun fichier du profil. Le nom reçu via l'environnement détermine ses réponses synthétiques.
  const profil = mode === 'profil' ? basename(process.env.CODEX_HOME) : null;
  if (profil) assert.ok(Object.hasOwn(profils, profil));
  const fil = profil || (mode === 'resume' ? 'ancien' : 'nouveau');
  const envoyer = message => process.stdout.write(JSON.stringify(message) + '\n');
  const note = (method, params) => envoyer({ method, params });
  const val = (id, result) => envoyer({ id, result });
  for await (const ligne of createInterface({ input: process.stdin })) {
    const { method, params, id, error } = JSON.parse(ligne);
    if (method === 'initialize') val(id, { userAgent: 'fixture' });
    else if (method === 'account/read') val(id, { account: { type: mode === 'cleApi' ? 'apiKey' : 'chatgpt' } });
    else if (method === 'thread/start' || method === 'thread/resume') {
      assert.equal(params.approvalPolicy, 'never');
      assert.equal(params.sandbox, 'read-only');
      assert.equal(params.model, profil || 'model-test');
      val(id, { model: 'model-servi', thread: { id: params.threadId || fil } });
    } else if (method === 'mcpServerStatus/list') {
      val(id, { data: [{ name: params.serverName, tools: mode === 'absent' ? {} : { echo: {} } }] });
    } else if (method === 'turn/start') {
      assert.equal(params.input[0].text, 'question');
      const p = { threadId: params.threadId, turnId: 'tour' };
      note('item/started', { ...p, item: { id: 'm', type: 'mcpToolCall', server: 'jacquard', tool: 'echo', arguments: { valeur: 'OK' } } });
      val(id, { turn: { id: 'tour' } });
      if (profil) note('account/rateLimits/updated', { rateLimits: profils[profil] });
      if (mode === 'silence') process.exit(0);
      if (mode === 'abort') continue;
      envoyer({ id: 99, method: 'item/commandExecution/requestApproval', params: p });
    } else if (id === 99) {
      assert.ok(error);
      const p = { threadId: fil, turnId: 'tour' };
      note('item/completed', { ...p, threadId: 'autre', item: { type: 'agentMessage', text: 'hors fil' } });
      note('item/completed', { ...p, item: { id: 'm', type: 'mcpToolCall', server: 'jacquard', tool: 'echo', status: 'completed', result: { content: [{ type: 'text', text: 'OK' }] } } });
      note('item/completed', { ...p, item: { id: 'x', type: 'commandExecution', command: 'echo KO', exitCode: 1, aggregatedOutput: 'KO', status: 'failed' } });
      note('item/completed', { ...p, item: { id: 'a', type: 'agentMessage', text: 'réponse' } });
      note('turn/completed', { threadId: p.threadId, turn: { id: 'tour', status: mode === 'echec' ? 'failed' : 'completed', error: { message: 'panne de tour' } } });
    }
  }
} else {
  async function scenario(mode) {
    const controller = new AbortController();
    const evenements = [];
    let pid;
    const appel = tourAppServer({ bin: process.execPath, args: [process.argv[1], '--pair', mode],
      cwd: process.cwd(), env: {}, signal: controller.signal, model: 'model-test', sandbox: 'read-only',
      sessionId: mode === 'resume' ? 'ancien' : null, serveurs: ['jacquard'],
      input: [{ type: 'text', text: 'question' }], noterPid: p => { pid = p; } });
    try {
      for await (const ev of appel) {
        evenements.push(ev);
        if (mode === 'abort' && ev.type === 'tool') controller.abort();
      }
    } finally {
      assert.ok(pid);
      assert.throws(() => process.kill(pid, 0), e => e.code === 'ESRCH');
    }
    return evenements;
  }
  for (const mode of ['nouveau', 'resume']) {
    const ev = await scenario(mode);
    assert.equal(ev[0].id, mode === 'resume' ? 'ancien' : 'nouveau');
    assert.deepEqual(ev.map(e => e.type), ['session', 'tool', 'tool_result', 'tool', 'tool_result', 'text', 'done']);
    assert.equal(ev[1].id, ev[2].id);
    assert.equal(ev[2].text, 'OK');
    assert.equal(ev[4].error, true);
    assert.equal(ev.at(-1).usage.modele_exact, 'model-servi');
  }
  await assert.rejects(scenario('cleApi'), /abonnement ChatGPT/);
  await assert.rejects(scenario('absent'), /Aucun outil/);
  await assert.rejects(scenario('silence'), /interrompu/);
  await assert.rejects(scenario('echec'), /panne de tour/);
  await assert.rejects(scenario('abort'), { name: 'AbortError' });
  console.log('Sept scénarios Codex app-server vérifiés.');
  const racine = mkdtempSync(join(tmpdir(), 'jacquard-profils-codex-'));
  const avant = process.env.CODEX_HOME;
  try {
    const lireCompte = async nom => {
      const [quota] = await lireQuotas({ fournisseurs: [{ id: 'codex', type: 'codex-cli' }] },
        { codex: { trouver: () => { throw new Error('Binaire indisponible dans le test.'); } } });
      assert.equal(quota.plan, profils[nom].planType);
      assert.equal(quota.fenetres[0].usedPct, profils[nom].primary.usedPercent);
      assert.equal(quota.fenetres[0].resetsAt, new Date(profils[nom].primary.resetsAt * 1000).toISOString());
      assert.equal(quota.fenetres[0].source, 'codex app-server');
    };
    const connexions = [];
    const fournisseur = createCodexCli({ commande: process.execPath, isolement: false }, {
      etatConnexion: async (_bin, _args, _delai, profil) => {
        connexions.push(profil);
        return { out: 'Logged in using ChatGPT' };
      },
      tourServeur: options => tourAppServer({ ...options, args: [process.argv[1], '--pair', 'profil'] }),
    });
    const tours = [];
    for (const nom of Object.keys(profils)) {
      process.env.CODEX_HOME = join(racine, nom);
      mkdirSync(process.env.CODEX_HOME);
      writeFileSync(join(process.env.CODEX_HOME, 'models_cache.json'), JSON.stringify({ models: [{ slug: nom }] }));
      const config = join(process.env.CODEX_HOME, 'config.toml');
      writeFileSync(config, 'model = "' + nom + '"');
      assert.equal(modeleConfigCodex(), nom);
      assert.equal(modelesCompteCodex()[0].slug, nom);
      unlinkSync(config);
      assert.deepEqual((await fournisseur.status()).models, [nom]);
      const tour = fournisseur.chat({ cwd: racine, prompt: 'question' });
      assert.deepEqual((await tour.next()).value, { type: 'session', id: nom });
      tours.push(tour);
    }
    // B a déjà démarré lorsque A émet ses jauges. L'environnement courant reste celui de B.
    for (const tour of tours.reverse()) {
      let termine = false;
      for await (const ev of tour) {
        if (ev.type === 'quota') {
          assert.ok(!JSON.stringify(ev.data).includes('test-compte-'));
          notePlanEvent('codex', ev.data);
        }
        if (ev.type === 'done') termine = true;
      }
      assert.equal(termine, true);
      await lireCompte('test-compte-b');
    }
    process.env.CODEX_HOME = join(racine, 'test-compte-a');
    // Relire A avant que le prochain fil n'ait fourni de mesure.
    await lireCompte('test-compte-a');
    assert.deepEqual((await fournisseur.status()).models, ['test-compte-a']);
    assert.deepEqual(connexions.map(p => basename(p)), ['test-compte-a', 'test-compte-b']);
    const retour = [];
    for await (const ev of fournisseur.chat({ cwd: racine, prompt: 'question' })) retour.push(ev);
    assert.equal(retour.find(e => e.type === 'session').id, 'test-compte-a');
    console.log('Trois fils A/B/A vérifiés, dont deux simultanés : modèle, statut, quota et échéance par profil.');
  } finally {
    if (avant === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = avant;
    rmSync(racine, { recursive: true, force: true });
  }
}
