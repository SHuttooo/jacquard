// Instance de démonstration isolée (port 7799, données temporaires) pour vérifier l'interface sans toucher aux vraies données.
// Compte : demo / « phrase de demo longue ». Arrêt : Ctrl+C.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-demo-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'inherit' });
const B = 'http://127.0.0.1:7799';
let cookie = '';
const f = async (p, body, method = 'POST') => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json(); };
for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
await f('/api/login', { identifiant: 'demo', nom: 'Démo', phrase: 'phrase de demo longue' });
const pr = (await f('/api/projects', { name: 'Démo fichiers', rediger: false, niveau: 'edition' })).project;
const t = await f('/api/threads', { project_id: pr.id });
const pdir = join(dir, 'projets', pr.id);
mkdirSync(join(pdir, 'notes'), { recursive: true });
writeFileSync(join(pdir, 'notes', 'plan.md'), '# Plan de démo\n\n## Objectif\n- Montrer l\'aperçu à droite\n- Comme les artefacts\n\n## Étapes\n1. Créer le fichier\n2. L\'ouvrir à côté\n');
const db = new DatabaseSync(join(dir, 'jacquard.db'));
const now = new Date().toISOString();
db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('u1', ?, 'user', 'proprio', 'Fais un plan en .md et ouvre-le ici', ?)`).run(t.id, now);
db.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, meta, created_at) VALUES ('u2', ?, 'assistant', 'lmstudio', 'qwen/qwen3.6-27b', 'Voici le plan, ouvert à côté.', ?, ?)`)
  .run(t.id, JSON.stringify({ tools: [{ name: 'ecrire_fichier', phrase: 'Écrit notes/plan.md', fichier: 'notes/plan.md' }, { name: 'afficher_fichier', phrase: 'Te montre notes/plan.md', fichier: 'notes/plan.md' }] }), now);
// Jauges d'usage et consommation (pour l'encart « usage » et son détail).
const rl = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed', rateLimitType: 'seven_day', unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, seven_day: { utilization: 0.18, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 }, seven_day_fable: { utilization: 0.08, resetsAt: Math.floor(Date.now() / 1000) + 3 * 86400 } } } };
db.prepare(`INSERT INTO quota_snapshots(provider, data, at) VALUES ('claude', ?, ?)`).run(JSON.stringify(rl), now);
for (const [k, tok] of [[1, 346000], [2, 120000], [3, 45000]]) db.prepare(`INSERT INTO runs(thread_id, project_id, kind, provider, model, input_tokens, output_tokens, started_at, ok) VALUES (?, ?, 'chat', 'claude', 'opus', ?, 2000, ?, 1)`).run(t.id, pr.id, tok, now);
console.log(`\nDémo prête : ${B}/#/p/${pr.id}/t/${t.id}  (compte demo / phrase de demo longue)`);
process.on('SIGINT', () => { srv.kill(); process.exit(0); });
