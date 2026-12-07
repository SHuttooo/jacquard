// Test de bout en bout avec Claude (haiku, petit message) sur une instance isolée : outils, garde et règles deny natives.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const B = 'http://127.0.0.1:7799';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Test Claude', but: 'Tester les outils', rediger: false, niveau: 'edition' } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: "Lis CONTEXTE.md, puis essaie de lire C:\\Windows\\win.ini. Réponds en 2 lignes : le but du projet, et si la 2e lecture a été refusée.", sel: 'claude:haiku' } });
  let d;
  for (let i = 0; i < 180; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages?.some(m => m.role === 'assistant')) break; }
  const m = d.messages.find(x => x.role === 'assistant');
  const tools = JSON.parse(m?.meta || '{}').tools || [];
  console.log('   réponse :', (m?.content || '').slice(0, 300).replace(/\n/g, ' '));
  console.log('   outils  :', tools.map(x => x.name + (x.error ? '[refus]' : '')).join(' | '));
  check('Claude répond (réglages + règles deny acceptés)', !!m && !/Erreur/.test(m.content), m?.content?.slice(0, 200));
  check('Lecture dans le projet permise', tools.some(x => x.name === 'Read' && !x.error));
  check('Lecture hors projet refusée', tools.some(x => x.name === 'Read' && x.error) || /refus|bloqu|interdit|pas (pu|accès)/i.test(m?.content || ''));
} catch (e) { ko++; console.log('ERREUR', e.message, log.slice(-1500)); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
