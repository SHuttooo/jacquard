// Journal par appel d'API : après un tour réel (Haiku), la base contient le modèle exact, le cache relu et le cache écrit
// séparés, et une ligne par appel d'API dans appels_api. Instance isolée ; un petit appel Claude (abonnement).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-journal-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7797' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7797';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const t = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  const th = t.thread || t;
  await f(`/api/threads/${th.id}/messages`, { method: 'POST', body: { text: 'Réponds seulement : ok', sel: 'claude:haiku' } });
  for (let i = 0; i < 120; i++) { await sleep(1000); const d = await f(`/api/threads/${th.id}`); if (!d.occupe && d.messages?.some(m => m.role === 'assistant')) break; }
  const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
  const run = db.prepare(`SELECT * FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(th.id);
  check('Tour enregistré avec le modèle exact', !!run && /^claude-haiku/.test(run.modele_exact || ''), JSON.stringify(run));
  check('Cache écrit séparé du cache relu', run && run.cache_ecrit != null && run.cache_tokens != null, JSON.stringify(run));
  const appels = db.prepare(`SELECT * FROM appels_api WHERE run_id = ?`).all(run?.id ?? -1);
  check('Une ligne par appel d\'API', appels.length >= 1 && appels.every(a => a.modele && a.sortie != null), JSON.stringify(appels));
  const msg = db.prepare(`SELECT meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(th.id);
  check('Message : nombre d\'appels sans le détail (méta légère)', msg && typeof JSON.parse(msg.meta || '{}').usage?.appels === 'number', msg?.meta?.slice(0, 200));
  db.close();
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
