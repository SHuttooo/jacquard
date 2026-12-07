// Jacquard without Claude Code, on a real isolated instance: Claude is NOT on the PATH, Codex and Antigravity are fake CLIs
// (no model is called). Auto must answer with the installed engine, and the main engine chosen in Settings goes first.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-moteurs-'));
const HOME = join(dir, 'home');
const PORT = 7794, B = `http://127.0.0.1:${PORT}`;
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

const fauxCodex = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === 'login') { process.stderr.write('Logged in using ChatGPT\\n'); process.exit(0); }
if (a[0] === '--version') { console.log('codex 0.0.0-faux'); process.exit(0); }
let stdin = ''; process.stdin.on('data', d => stdin += d); process.stdin.on('end', () => {
  const ev = o => console.log(JSON.stringify(o));
  ev({ type: 'thread.started', thread_id: 'th-faux' });
  ev({ type: 'item.completed', item: { type: 'agent_message', text: 'réponse codex' } });
  ev({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 5 } });
});
`;
const fauxAgy = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('1.2.3'); process.exit(0); }
if (a[0] === 'models') { console.log('gemini-4-neon-low\\tGemini 4 Neon (Low)'); process.exit(0); }
console.log(JSON.stringify({ conversation_id: 'c2', status: 'SUCCESS', response: 'réponse gemini', usage: {} }));
`;
const fc = join(dir, 'codex'), fa = join(dir, 'agy');
writeFileSync(fc, fauxCodex); writeFileSync(fa, fauxAgy); chmodSync(fc, 0o755); chmodSync(fa, 0o755);

// PATH without any `claude`: Claude Code is "not installed".
const PATH = String(process.env.PATH || '').split(delimiter).filter(d => d && !existsSync(join(d, 'claude')) && !existsSync(join(d, 'claude.exe')) && !existsSync(join(d, 'claude.cmd'))).join(delimiter);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, PATH, HOME, USERPROFILE: HOME, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_CODEX: fc, JACQUARD_TEST_AGY: fa, JACQUARD_TEST_MOTEURS: '1', JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch { j = { brut: t }; }
  return Array.isArray(j) ? j : { status: r.status, ...j };
};
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 200; i++) { m = ((await f(`/api/threads/${tid}`)).messages || []).filter(x => x.role === 'assistant'); if (m.length >= n) break; await pause(200); } return m; };

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });

  let e = await f('/api/moteur-principal');
  const claude = (e.moteurs || []).find(x => x.id === 'claude');
  check('Claude Code absent : vu « non installé »', claude && claude.installe === false, JSON.stringify(e));
  check('Auto sans Claude : Codex est le moteur effectif', e.choix === 'auto' && e.effectif === 'codex', JSON.stringify(e));

  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Sans Claude', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'auto' } });
  let m = await reponses(t.id, 1);
  check('Message en Auto sans Claude : réponse de Codex', /réponse codex/.test(m.at(-1)?.content || ''), JSON.stringify(m.at(-1) || {}).slice(0, 300));

  e = await f('/api/moteur-principal', { method: 'POST', body: { id: 'antigravity' } });
  check('Antigravity choisi comme moteur principal', e.status === 200 && e.choix === 'antigravity' && e.effectif === 'antigravity', JSON.stringify(e));
  check('Choix écrit dans le local.yaml de l’instance (jamais celui du code)', /moteur_principal: antigravity/.test(readFileSync(join(dir, 'local.yaml'), 'utf8')) && !(existsSync(join(ROOT, 'config', 'local.yaml')) && /moteur_principal: antigravity/.test(readFileSync(join(ROOT, 'config', 'local.yaml'), 'utf8'))));
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Et maintenant ?', sel: 'auto' } });
  m = await reponses(t.id, 2);
  check('Message suivant en Auto : réponse d’Antigravity (moteur principal en tête)', /réponse gemini/.test(m.at(-1)?.content || ''), JSON.stringify(m.at(-1) || {}).slice(0, 300));

  e = await f('/api/moteur-principal', { method: 'POST', body: { id: 'nimporte' } });
  check('Moteur inconnu refusé (400)', e.status === 400, JSON.stringify(e));
} catch (err) {
  ko++; console.log('ÉCHEC exception', err.stack || err.message);
} finally {
  srv.kill();
  await pause(300);
  if (ko && errSrv) console.log(errSrv.slice(-1500));
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
