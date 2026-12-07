// LM Studio injoignable écarté de l'Auto (audit du 29/11/2026, B8). Avant : « bascule automatique sur LM Studio »
// annoncée alors que le PC était éteint, et une sonde de 2,5 s à chaque tour. Ici : faux LM Studio qu'on éteint et
// rallume, faux Claude et faux Antigravity en panne ; paliers de mise à l'écart raccourcis (8 s, 12 s, 20 s : assez longs pour un NAS chargé).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-lmko-'));
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
let allume = false, sondes = 0;
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/models')) {
    sondes++;
    if (!allume) { res.writeHead(503); return res.end('éteint'); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] }));
  }
  if (!allume) { res.writeHead(503); return res.end('éteint'); }
  const j = JSON.parse(b || '{}');
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'pong local' } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong local' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
}).listen(P.modele, '127.0.0.1');
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude en panne" >&2\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const fa = join(dir, 'agy'); writeFileSync(fa, '#!/bin/sh\necho "agy en panne" >&2\nexit 1\n'); chmodSync(fa, 0o755);
const HOME = join(dir, 'home'); mkdirSync(HOME);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_AGY: fa, JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_TEST_PALIERS_KO_MS: '8000,12000,20000', JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
const B = `http://127.0.0.1:${P.srv}`;
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 240; i++) { m = ((await f(`/api/threads/${tid}`)).messages || []).filter(x => x.role === 'assistant'); if (m.length >= n && !(await f(`/api/threads/${tid}`)).occupe) break; await pause(250); } return m; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'LM KO', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });

  // 1. Chaîne Auto (Claude puis LM Studio), tout est en panne : LM Studio sondé une fois, puis mis à l'écart.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'auto' } });
  let m = await reponses(t.id, 1);
  const s1 = sondes;
  check('1er tour : LM Studio éteint est sondé, puis signalé indisponible', s1 >= 1 && /LM Studio/.test(m[0]?.content || '') && /indisponible/.test(m[0]?.content || ''), `${s1} ${m[0]?.content}`);
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Encore', sel: 'auto' } });
  m = await reponses(t.id, 2);
  check('2e tour aussitôt : LM Studio n\'est PAS re-sondé (mis à l\'écart)', sondes === s1, `${s1} → ${sondes}`);
  check('2e tour : la raison dit « mis à l\'écart, nouvelle sonde dans … s »', /mis à l'écart, nouvelle sonde dans \d+ s/.test(m[1]?.content || ''), m[1]?.content);

  // 2. Bascule après une panne d'Antigravity : jamais annoncée vers LM Studio éteint.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Avec Gemini', sel: 'antigravity:gemini-4-argon' } });
  m = await reponses(t.id, 3);
  const act = (await f(`/api/activity?project=${pr.id}&thread=${t.id}`));
  const lignes = Object.entries(act).filter(([k]) => /^\d+$/.test(k)).map(([, a]) => a.texte || '');
  check('Bascule : jamais « bascule automatique sur LM Studio » quand il est éteint', lignes.length > 0 && !lignes.some(l => /bascule automatique sur LM Studio/.test(l)), lignes.join(' | '));
  check('Bascule : l\'activité dit qu\'aucun secours ne répond (ou nomme un secours vivant)', lignes.some(l => /n'a pas pu répondre .*: (aucun modèle de secours ne répond|bascule automatique sur (?!LM Studio))/.test(l)), lignes.slice(0, 8).join(' | '));

  // 3. LM Studio rallumé : après le palier, il est re-sondé et répond.
  allume = true;
  await pause(8500);
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Et maintenant ?', sel: 'auto' } });
  m = await reponses(t.id, 4);
  check('Rallumé : re-sondé après le palier et c\'est LM Studio qui répond', /pong local/.test(m.at(-1)?.content || ''), m.at(-1)?.content);
  allume = false;
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Re-éteint', sel: 'auto' } });
  m = await reponses(t.id, 5);
  check('Réussite = compteur remis à zéro : nouvelle panne → premier palier (court)', /nouvelle sonde dans [1-8] s|indisponible/.test(m.at(-1)?.content || ''), m.at(-1)?.content);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); modele.close(); modele.closeAllConnections?.();
  await pause(800);
  if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
