// Message écrit pendant que l'agent travaille : pris en compte dans le tour en cours (comme Claude Code), pas après.
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-inject-'));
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
  const { writeFileSync } = await import('node:fs');
  for (const n of ['a', 'b', 'c', 'd']) writeFileSync(join(dir, 'projets', pr.id, `${n}.txt`), `Fichier ${n} : ${'ligne '.repeat(40)}`);
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Lis a.txt, b.txt, c.txt et d.txt un par un avec Read (quatre appels séparés), puis résume-les en une phrase.', sel: 'claude:haiku' } });
  await new Promise(r => setTimeout(r, 6000));
  const inj = await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Ajout : termine ta réponse par le mot BANANE.', sel: 'claude:haiku' } });
  let d;
  for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) break; }
  await new Promise(r => setTimeout(r, 3000)); d = await f(`/api/threads/${t.id}`);
  check('Message ajouté en cours de tour (pas mis en attente)', inj.en_attente === 0, JSON.stringify(inj));
  const m = d.messages.filter(x => x.role === 'assistant').at(-1);
  check('Pris en compte dans la même réponse', /BANANE/.test(m?.content || '') && !/Erreur/.test(m?.content || '') && d.messages.filter(x => x.role === 'assistant').length === 1, JSON.stringify(d.messages.map(x => [x.role, x.content.slice(0, 80)])));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
