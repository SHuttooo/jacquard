// Mesure de l'efficience : tokens par appel (neufs, relus du cache, sortie) sur des scénarios fixes, instance isolée.
// Usage : node --no-warnings scripts/mesure-tokens.mjs [étiquette]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const etiquette = process.argv[2] || new Date().toISOString().slice(0, 16);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-mesure-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const attendre = async tid => { for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 1000)); const d = await f(`/api/threads/${tid}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) return d; } };
const lignes = [];
const runsDe = (filtre) => { const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true }); const r = db.prepare(`SELECT kind, model, input_tokens i, cache_tokens c, output_tokens o FROM runs WHERE ${filtre}`).all(); db.close(); return r; };
const somme = rs => rs.reduce((a, r) => ({ appels: a.appels + 1, neufs: a.neufs + (r.i - (r.c || 0)), cache: a.cache + (r.c || 0), sortie: a.sortie + r.o }), { appels: 0, neufs: 0, cache: 0, sortie: 0 });
const noter = (nom, s) => { lignes.push({ nom, ...s }); console.log(nom.padEnd(44), `appels ${s.appels}  neufs ${s.neufs}  cache ${s.cache}  sortie ${s.sortie}`); };

try {
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  // Référence : Claude Code tout seul, sans outil ni connecteur.
  const ref = spawnSync('claude', ['-p', '--model', 'haiku', '--output-format', 'json', '--tools', 'Read', '--strict-mcp-config', '--no-session-persistence'], { input: 'Réponds seulement : ok', encoding: 'utf8', cwd: dir, shell: process.platform === 'win32' });
  try { const u = JSON.parse(ref.stdout).usage; noter('Référence : claude -p nu (Haiku)', { appels: 1, neufs: u.input_tokens + (u.cache_creation_input_tokens || 0), cache: u.cache_read_input_tokens || 0, sortie: u.output_tokens }); } catch { console.log('référence illisible'); }
  // 1. Jacquard (fil principal, patron)
  let t = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Réponds seulement : ok', sel: 'claude:haiku' } }); await attendre(t.id);
  noter('Jacquard, fil principal : « ok »', somme(runsDe(`thread_id = '${t.id}'`)));
  // 2. Un projet ordinaire
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Mesure', rediger: false, niveau: 'edition' } })).project;
  t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Réponds seulement : ok', sel: 'claude:haiku' } }); await attendre(t.id);
  noter('Projet ordinaire : « ok »', somme(runsDe(`thread_id = '${t.id}'`)));
  // 3. Une petite tâche vérifiée (agent + vérificateur + leçon)
  const tk = await f('/api/tasks', { method: 'POST', body: { project_id: pr.id, titre: 'Trois puces', consigne: 'Crée notes.md avec exactement 3 puces sur les avantages du vélo.', lancer: true, sel: 'claude:haiku' } });
  for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 1500)); const x = (await f(`/api/tasks?project=${pr.id}`)).find(y => y.id === tk.id); if (['fait', 'bloque', 'alerte'].includes(x?.etat)) break; }
  noter('Petite tâche vérifiée (tout compris)', somme(runsDe(`task_id = ${tk.id} OR (project_id = '${pr.id}' AND kind != 'chat')`)));
} catch (e) { console.log('ERREUR', e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  mkdirSync(join(ROOT, 'docs'), { recursive: true });
  appendFileSync(join(ROOT, 'data', 'mesures-tokens.jsonl'), JSON.stringify({ at: new Date().toISOString(), etiquette, lignes }) + '\n');
  process.exit(0);
}
