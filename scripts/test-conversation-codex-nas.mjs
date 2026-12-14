import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { createCodexCli } from '../server/providers/codex-cli.mjs';
import { superviseurNasPresent } from '../server/providers/client-codex-nas.mjs';

const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && ['--reel', '--lecture'].includes(args[0])));
const reel = args[0] === '--reel';
const lecture = args[0] === '--lecture';
const prompt = 'Lis le plan de ce fil avec plan_du_fil en action voir, puis indique si le plan est vide.';
const modele = 'gpt-6.2-sol';
const cwd = mkdtempSync(join(tmpdir(), 'conversation-nas-'));
const temoin = join(cwd, 'appel.json');
const outil = { name: 'plan_du_fil', description: 'Lire le plan du fil synthétique.', inputSchema: {
  type: 'object', properties: { action: { type: 'string', enum: ['voir'] } }, required: ['action'], additionalProperties: false,
} };

// Serveur MCP de ce seul fil. L'identifiant de requête et le résultat réellement servi sont enregistrés une fois.
function servir(nom, chemin) {
  const repondre = (id, contenu) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...contenu }) + '\n');
  createInterface({ input: process.stdin }).on('line', ligne => {
    const m = JSON.parse(ligne);
    if (m.id == null) return;
    if (m.method === 'initialize') return repondre(m.id, { result: { protocolVersion: m.params.protocolVersion,
      capabilities: { tools: {} }, serverInfo: { name: 'jacquard-synthetique', version: '1' } } });
    if (m.method === 'tools/list') return repondre(m.id, { result: { tools: [nom] } });
    if (m.method === 'ping') return repondre(m.id, { result: {} });
    if (m.method === 'tools/call' && m.params?.name === nom.name && m.params.arguments?.action === 'voir' &&
        Object.keys(m.params.arguments).length === 1) {
      const plan = { ok: true, plan: null };
      try {
        writeFileSync(chemin, JSON.stringify({ id: m.id, outil: nom.name, arguments: m.params.arguments, plan }), { flag: 'wx' });
      } catch {
        return repondre(m.id, { error: { code: -32001, message: 'Lecture déjà effectuée' } });
      }
      return repondre(m.id, { result: { content: [{ type: 'text', text: JSON.stringify(plan) }] } });
    }
    repondre(m.id, { error: { code: -32601, message: 'Outil synthétique indisponible' } });
  });
}

// S'arrête dès la découverte du véritable outil par Codex. Aucun turn/start dans ce mode.
async function* prevol({ bin, args, cwd, signal, model, sandbox, serveurs }) {
  assert.deepEqual(serveurs, lecture ? ['jacquard', 'jacquard-fichiers'] : ['jacquard']);
  assert.ok(args[0].endsWith('/client-codex-nas.mjs'), 'Le fournisseur utilise le superviseur de production');
  const enfant = spawn(bin, args, { cwd, env: { PATH: process.env.PATH }, signal, stdio: ['pipe', 'pipe', 'inherit'] });
  const fin = once(enfant, 'close');
  fin.catch(() => {});
  enfant.stdin.on('error', () => {});
  const lignes = createInterface({ input: enfant.stdout });
  const lignesRpc = lignes[Symbol.asyncIterator]();
  async function rpc(id, method, params) {
    enfant.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    for (;;) {
      const { done, value } = await lignesRpc.next();
      assert.ok(!done, method + ' interrompu');
      const reponse = JSON.parse(value);
      if (reponse.id !== id) continue;
      assert.ok(!reponse.error, method + ' refusé : ' + reponse.error?.message);
      return reponse.result;
    }
  }
  try {
    assert.ok((await rpc(1, 'initialize', { clientInfo: { name: 'jacquard_prevol', version: '1' }, capabilities: {} })).userAgent);
    enfant.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
    assert.equal((await rpc(2, 'account/read', { refreshToken: false })).account?.type, 'chatgpt');
    const fil = await rpc(3, 'thread/start', { model, cwd, sandbox, approvalPolicy: 'never', modelProvider: 'openai' });
    assert.ok(fil.thread?.id);
    const liste = await rpc(4, 'mcpServerStatus/list', { threadId: fil.thread.id, serverName: 'jacquard' });
    const mcp = liste.data.find(s => s.name === 'jacquard');
    assert.deepEqual(Object.keys(mcp?.tools || {}), ['plan_du_fil']);
    assert.ok(!mcp.toolsError);
    if (lecture) {
      const fichiers = await rpc(5, 'mcpServerStatus/list', { threadId: fil.thread.id, serverName: 'jacquard-fichiers' });
      const service = fichiers.data.find(s => s.name === 'jacquard-fichiers');
      assert.deepEqual(Object.keys(service?.tools || {}), ['lire_fichier']);
      assert.ok(!service.toolsError);
    }
    yield { type: 'done' };
  } finally {
    enfant.kill();
    await fin;
  }
}

try {
  const fixture = join(cwd, 'mcp.mjs');
  writeFileSync(fixture, '#!' + process.execPath + '\n' +
    "import { createInterface } from 'node:readline';\nimport { writeFileSync } from 'node:fs';\n" +
    servir.toString() + '\nservir(' + JSON.stringify(outil) + ',' + JSON.stringify(temoin) + ');\n', { mode: 0o700 });
  // La sonde qualifie la route avant que l'hôte ne pose son interrupteur : elle ne dépend que du superviseur.
  const fournisseur = createCodexCli({ commande: 'codex' }, { routeNas: superviseurNasPresent, ...(reel ? {} : { tourServeur: prevol }) });
  assert.equal(fournisseur.fullTranscriptEachTurn, true, 'Superviseur de production absent pour ce profil');
  const appels = new Map(), resultats = [], texte = [];
  let fin = 0;
  if (lecture) writeFileSync(join(cwd, 'mcp-fichiers.mjs'),
    'import ' + JSON.stringify(new URL('../server/mcp-fichiers.mjs', import.meta.url).href) + ';\n');
  const agent = { code: false, sandbox: 'workspace-write', effort: 'low',
    tools: lecture ? ['Read'] : ['WebSearch', 'WebFetch'], env: { JACQUARD_DIRS: cwd },
    mcpConfig: { mcpServers: { jacquard: { command: process.execPath, args: [fixture] } } } };
  for await (const ev of fournisseur.chat({ prompt, model: modele, cwd, agent, signal: AbortSignal.timeout(180000) })) {
    if (ev.type === 'tool') appels.set(ev.id, ev);
    if (ev.type === 'tool_result') resultats.push(ev);
    if (ev.type === 'text') texte.push(ev.text);
    if (ev.type === 'done') {
      fin++;
      if (reel) assert.equal(ev.usage?.modele_exact, modele);
    }
  }
  assert.equal(fin, 1);
  if (reel) {
    const preuve = JSON.parse(readFileSync(temoin, 'utf8'));
    assert.equal(preuve.outil, 'plan_du_fil');
    assert.deepEqual(preuve.arguments, { action: 'voir' });
    assert.deepEqual(preuve.plan, { ok: true, plan: null });
    const lectures = [...appels.values()].filter(ev => ev.name === 'mcp__jacquard__plan_du_fil');
    assert.equal(lectures.length, 1, 'Une lecture exacte dans la trace fournisseur');
    const [lecture] = lectures;
    assert.deepEqual(typeof lecture.input === 'string' ? JSON.parse(lecture.input) : lecture.input, preuve.arguments);
    const retour = resultats.filter(ev => ev.id === lecture.id);
    assert.equal(retour.length, 1);
    assert.equal(retour[0].error, false);
    assert.deepEqual(JSON.parse(retour[0].text), preuve.plan);
    assert.match(texte.join(''), /vide|aucun|pas d[’']étape/i);
    console.log(JSON.stringify({ ok: true, fournisseur: 'Codex réel', modele, appelsModele: 1,
      requeteMcp: preuve.id, appelCodex: lecture.id, resultatCorrele: true, planVide: true }));
  } else {
    assert.equal(existsSync(temoin), false);
    console.log(JSON.stringify({ ok: true, fournisseur: 'app-server réel', appelsModele: 0, outilDecouvert: outil.name, lecture }));
  }
} finally {
  rmSync(cwd, { force: true, recursive: true });
}
