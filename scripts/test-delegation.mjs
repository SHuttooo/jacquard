// Délégation : Jacquard lance un fil dans un projet ; quand ce fil a fini, Jacquard est prévenu et reprend tout seul. Vrai agent Claude (haiku).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-deleg-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Recherche', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: `Délègue : avec l'outil lancer_fil, lance dans le projet ${pr.id} un fil dont la consigne est « Réponds seulement : pong ». Puis réponds-moi juste « lancé ».`, sel: 'claude:haiku' } });
  let d, fils;
  for (let i = 0; i < 180; i++) {
    await new Promise(r => setTimeout(r, 1000));
    d = await f(`/api/threads/${t.id}`);
    if (d.messages.some(m => /Le fil « .* a répondu/.test(m.content)) && !d.occupe && d.messages.filter(m => m.role === 'assistant').length >= 2) break;
  }
  const p = await f(`/api/projects/${pr.id}`);
  fils = (p.fils || []).filter(x => x.kind !== 'coordinateur');
  check('Fil lancé dans le projet', fils.length === 1, JSON.stringify(fils.map(x => x.title)));
  check('Jacquard prévenu quand le fil a fini', d.messages.some(m => m.role === 'user' && /Le fil « .* a répondu/.test(m.content) && /pong/i.test(m.content)), JSON.stringify(d.messages.map(m => [m.role, m.content.slice(0, 60)])));
  check('Jacquard a repris tout seul après le retour', d.messages.filter(m => m.role === 'assistant').length >= 2 && !/Erreur/.test(d.messages.at(-1).content), d.messages.at(-1)?.content.slice(0, 200));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
