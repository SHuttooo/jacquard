// Petites améliorations du 30/11 (liste de travail autonome) : délai par appel MCP, et ce qui suit dans la même série.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };

function rpc(env, msgs, attenteMs = 15000) {
  return new Promise(fin => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_TOKEN: 'x', JACQUARD_ROLE: 'fil', ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    const rep = {}; let buf = '';
    const t = setTimeout(() => { p.kill(); fin(rep); }, attenteMs);
    p.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); for (const x of l) { try { const m = JSON.parse(x); rep[m.id] = m; if (Object.keys(rep).length === msgs.length) { clearTimeout(t); p.kill(); fin(rep); } } catch {} } });
    for (const m of msgs) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  });
}

// ---------- Délai par appel MCP (revue d'architecture, recommandation 9) ----------
{
  const muet = http.createServer(() => {}); // accepte, ne répond jamais
  await new Promise(r => muet.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${muet.address().port}`;
  const t0 = Date.now();
  const r = await rpc({ JACQUARD_URL: url, JACQUARD_MCP_DELAI_S: '1' }, [{ id: 1, method: 'initialize', params: {} }, { id: 2, method: 'tools/call', params: { name: 'chercher_archive', arguments: { question: 'essai' } } }]);
  const ms = Date.now() - t0;
  const txt = r[2]?.result?.content?.[0]?.text || '';
  check('Serveur muet : l\'outil rend une erreur claire au bout du délai (1 s), sans pendre', r[2]?.result?.isError === true && /pas de réponse de Jacquard en 1 s/.test(txt) && ms < 8000, `${ms} ms ${txt}`);
  muet.closeAllConnections?.(); muet.close();
}

// ---------- Skills du dépôt de Jacquard (fiche Évolution 65e48ec8a463 : « skill inconnue » pour extraire-faits-conversation) ----------
{
  const { createCompetences } = await import('../server/competences.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const d = mkdtempSync(join(tmpdir(), 'jacquard-skills-'));
  const C = createCompetences({ root: ROOT, dataDir: d, db: { ancestors: () => [], getProject: () => null } });
  const l = C.lister(null);
  const k = l.find(x => x.nom === 'extraire-faits-conversation');
  check('lire_skill : la skill du dépôt de Jacquard citée par la routine est listée (lecture seule)', k?.portee === 'depot-jacquard' && k.modifiable === false, JSON.stringify(l.map(x => `${x.portee}:${x.nom}`)));
  let r = null; try { r = C.lire('depot-jacquard', 'extraire-faits-conversation'); } catch (e) { r = { erreur: e.message }; }
  check('… et lisible en entier', r?.corps?.length > 200 && !r.erreur, JSON.stringify(r).slice(0, 200));
  let e2 = null; try { C.ecrire('depot-jacquard', 'essai-skill', { description: 'x'.repeat(30), corps: 'y' }); } catch (e) { e2 = e.message; }
  check('… jamais modifiable par un agent', !!e2, e2);
  rmSync(d, { recursive: true, force: true });
}

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
