// Coût d'un changement de modèle en cours de fil : un fil de 14 messages déjà écrits, repris par un modèle qui n'a pas
// de session (cas d'un changement de fournisseur ou de session compactée). Instance isolée, Haiku.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-chg-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799'; let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Chg', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const now = new Date().toISOString(), long = 'Paragraphe de discussion détaillé sur le projet, avec des explications. '.repeat(25);
  for (let i = 0; i < 14; i++) db.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run('s' + i, t.id, i % 2 ? 'assistant' : 'user', i % 2 ? 'codex' : 'proprio', null, `${i} — ${long}`, now);
  db.close();
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Réponds seulement : ok', sel: 'claude:haiku' } });
  for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); const d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant' && m.author === 'claude')) break; }
  const db2 = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
  const r = db2.prepare(`SELECT input_tokens i, cache_tokens c FROM runs WHERE thread_id = ?`).get(t.id); db2.close();
  console.log(`${process.env.JACQUARD_TRANSCRIPT_COMPLET ? 'AVANT (historique complet)' : 'APRÈS (historique résumé)'} : ${r.i} tokens d'entrée`);
} catch (e) { console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} process.exit(0); }
