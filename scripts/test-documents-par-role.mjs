// Non-régression de la fiche Évolution a27867bc8046 (30/11) : « impossible de produire un vrai .xlsx, .docx ou .pdf,
// aucun fil n'a d'outil de génération de documents ». Le convertisseur unique (convertir_document, server/bureautique.mjs)
// doit être proposé à tous les rôles qui écrivent des fichiers, y compris un fil ordinaire d'un projet qui n'est pas
// de code (rôle MCP « fil » : projet administratif, sous-agent, rôle codeur hors projet de code).
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const vrai = (c, nom, info = '') => { if (c) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };

function outilsDuRole(role) {
  return new Promise(fin => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_TOKEN: 'x', JACQUARD_URL: 'http://127.0.0.1:9', JACQUARD_ROLE: role, JACQUARD_ROLE_OUTILS: '', JACQUARD_ROLE_RETIRES: '' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    const t = setTimeout(() => { p.kill(); fin(null); }, 15000);
    p.stdout.on('data', d => {
      buf += d; const l = buf.split('\n'); buf = l.pop();
      for (const x of l) { try { const m = JSON.parse(x); if (m.id === 2) { clearTimeout(t); p.kill(); fin(m.result?.tools || []); } } catch {} }
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
  });
}

// Présent directement, ou différé mais annoncé par chercher_outil (le modèle peut alors l'appeler par utiliser_outil).
const disponible = (tools, nom) => tools.some(t => t.name === nom) || tools.some(t => t.name === 'chercher_outil' && String(t.description || '').includes(nom));

for (const role of ['fil', 'code', 'pilote', 'pilote_code', 'patron', 'coordination']) {
  const tools = await outilsDuRole(role);
  vrai(Array.isArray(tools) && tools.length > 0, `rôle « ${role} » : le serveur MCP répond`);
  if (tools) vrai(disponible(tools, 'convertir_document'), `rôle « ${role} » : convertir_document disponible (xlsx, docx, pdf…)`);
}
// L'outil de lecture seule ne doit pas l'avoir (il n'écrit pas de fichiers).
const audit = await outilsDuRole('auditeur');
vrai(audit && !audit.some(t => t.name === 'convertir_document'), 'rôle « auditeur » : pas de convertisseur (lecture seule)');

console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
