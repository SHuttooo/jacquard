// Le superviseur exige un serveur MCP pour un tour conversationnel. Cette sonde ne connaît aucun projet.
import { createInterface } from 'node:readline';

for await (const ligne of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(ligne);
  if (id == null) continue;
  let result;
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sante', version: '1' } };
  if (method === 'tools/list') result = { tools: [{ name: 'ping', description: 'Vérifier la connexion', inputSchema: { type: 'object', properties: {} } }] };
  if (method === 'tools/call' && params.name === 'ping') result = { content: [{ type: 'text', text: 'ok' }] };
  if (method === 'ping') result = {};
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'Méthode inconnue' } }) }));
}
