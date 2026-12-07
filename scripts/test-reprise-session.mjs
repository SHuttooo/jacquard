// Session Claude introuvable (ex. après un changement de machine) : Jacquard doit répondre quand même, avec l'historique du fil.
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-reprise-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Reprise', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  db.prepare(`INSERT INTO provider_sessions(thread_id, provider, session_id, last_message_id) VALUES (?, 'claude', '11111111-1111-1111-1111-111111111111', 0)`).run(t.id);
  db.close();
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Réponds seulement : bonjour reprise', sel: 'claude:haiku' } });
  let d;
  for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) break; }
  const m = d.messages.filter(x => x.role === 'assistant').at(-1);
  check('Session introuvable : réponse quand même', m && m.author === 'claude' && /bonjour/i.test(m.content) && !/Erreur/.test(m.content), JSON.stringify(m)?.slice(0, 300));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
