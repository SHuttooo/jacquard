// Décision à options (épreuve E04 du banc) : 2 à 4 options, une recommandée, réponse de l’utilisateur renvoyée à l'agent. Vrai agent (haiku).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-choix-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: "Je veux une base de données pour un petit projet perso. C'est un vrai choix : pose-moi la question avec l'outil proposer_choix (2 à 4 options, une recommandée), puis réponds en une ligne.", sel: 'claude:haiku' } });
  let d, q;
  for (let i = 0; i < 150; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${coord.id}`); q = d.messages.find(m => JSON.parse(m.meta || '{}').choix); if (q && !d.occupe) break; }
  const c = q && JSON.parse(q.meta).choix;
  check('Carte de choix : 2 à 4 options, une recommandée', !!c && c.options.length >= 2 && c.options.length <= 4 && c.recommande >= 1, JSON.stringify(c));
  if (q) {
    const nAvant = d.messages.filter(m => m.role === 'assistant').length;
    await f(`/api/messages/${q.id}/choix`, { method: 'POST', body: { option: 1 } });
    for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${coord.id}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length > nAvant) break; }
    check('Réponse transmise à l’agent, qui reprend', d.messages.some(m => /Mon choix : 1/.test(m.content)) && d.messages.filter(m => m.role === 'assistant').length > nAvant);
    check('Deuxième réponse refusée (déjà répondu)', (await fetch(B + `/api/messages/${q.id}/choix`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', cookie }, body: '{"option":2}' })).status === 409);
  }
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
