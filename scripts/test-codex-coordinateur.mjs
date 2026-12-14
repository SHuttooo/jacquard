// Le coordinateur doit conserver jacquard sans exiger d'outil fichier interdit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serveursMcpCodex, argsMcpCodex } from '../server/providers/codex-cli.mjs';

const script = fileURLToPath(new URL('../server/mcp.mjs', import.meta.url));
const mcpConfig = { mcpServers: { jacquard: { command: process.execPath, args: [script] } } };
for (const [tools, dir, attendu] of [
  [['WebSearch', 'WebFetch'], '.', []], [[], '.', []], [['Read'], '', []],
  [['Read'], '.', ['lire_fichier']], [['Glob'], '.', ['lister_fichiers']],
  [['Grep'], '.', ['chercher']], [['Edit'], '.', ['modifier_fichier']],
  [['Write'], '.', ['ecrire_fichier']], [['Bash'], '.', ['commande']],
]) {
  const agent = { mcpConfig, tools, env: { JACQUARD_DIRS: dir } };
  const { serveurs, env } = serveursMcpCodex(agent);
  const p = spawnSync(process.execPath, [script.replace(/mcp\.mjs$/, 'mcp-fichiers.mjs')], {
    input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', encoding: 'utf8',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, timeout: 10000,
  });
  assert.equal(p.status, 0, String(p.error || p.stderr));
  assert.deepEqual(JSON.parse(p.stdout).result.tools.map(t => t.name), attendu);
  assert.deepEqual(serveurs.map(s => s.nom), attendu.length ? ['jacquard', 'jacquard-fichiers'] : ['jacquard'], tools.join(','));
  assert.equal(argsMcpCodex(agent).args.some(a => a.startsWith('mcp_servers.jacquard-fichiers.')), !!attendu.length);
  console.log('OK', tools.join(','), dir, attendu);
}

