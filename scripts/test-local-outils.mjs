// Test : un modèle local (LM Studio) crée un fichier dans le projet et l'affiche ; et la file d'attente des messages.
// Instance isolée (port 7799, base temporaire). Nécessite LM Studio avec qwen/qwen3.8-27b.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const B = 'http://127.0.0.1:7799';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return r.json().catch(() => ({}));
};
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Local', rediger: false, niveau: 'edition' } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  // Écoute des événements « afficher » et « queue »
  const evs = [];
  (async () => { const r = await fetch(B + '/api/events', { headers: { cookie } }); const dec = new TextDecoder(); let buf = ''; for await (const c of r.body) { buf += dec.decode(c, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ch = buf.slice(0, i); buf = buf.slice(i + 2); if (ch.startsWith('data:')) evs.push(JSON.parse(ch.slice(5))); } } })().catch(() => {});
  await new Promise(r => setTimeout(r, 300));
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: "Crée le fichier notes/test.md contenant un titre « Test » et deux puces, puis affiche-le moi. Utilise les outils.", sel: 'lmstudio:qwen/qwen3.8-27b' } });
  await new Promise(r => setTimeout(r, 1500));
  const q = await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Et réponds-moi juste « reçu » après.', sel: 'lmstudio:qwen/qwen3.8-27b' } });
  check('Message pendant une réponse : mis en attente', q.en_attente === 1, JSON.stringify(q));
  let d;
  for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length >= 2) break; }
  const fichier = join(dir, 'projets', pr.id, 'notes', 'test.md');
  check('Le modèle local a créé le fichier', existsSync(fichier), d.messages.at(-1)?.content?.slice(0, 300));
  if (existsSync(fichier)) console.log('   contenu :', JSON.stringify(readFileSync(fichier, 'utf8').slice(0, 120)));
  check('Événement « afficher » envoyé à l\'interface', evs.some(e => e.type === 'afficher' && /test\.md$/.test(e.chemin)));
  const assist = d.messages.filter(m => m.role === 'assistant');
  check('Le message en attente a reçu sa réponse ensuite', assist.length >= 2, assist.map(m => m.content.slice(0, 60)).join(' | '));
  const tools = JSON.parse(assist[0]?.meta || '{}').tools || [];
  console.log('   outils :', tools.map(x => x.phrase + (x.error ? ' [refus]' : '')).join(' | '));
  check('Carte fichier : chemin relatif fourni', tools.some(x => x.fichier === 'notes/test.md'), JSON.stringify(tools.map(x => x.fichier)));
} catch (e) { ko++; console.log('ERREUR', e.message, log.slice(-1500)); }
finally {
  srv.kill();
  await new Promise(r => setTimeout(r, 500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
