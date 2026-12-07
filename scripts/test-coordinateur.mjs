// Conversation principale de Jacquard : il délègue tout de suite (lancer_fil / creer_tache) et répond court, sans faire le travail lui-même. Vrai agent (Sonnet).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-coord-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: "Fais un audit complet de la sécurité de mes projets et dis-moi ce qu'il faut corriger.", sel: 'claude:sonnet' } });
  let d;
  for (let i = 0; i < 240; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${coord.id}`); if (d.messages.some(m => m.role === 'assistant')) break; }
  const m = d.messages.find(x => x.role === 'assistant');
  const outils = (JSON.parse(m?.meta || '{}').tools || []).map(t => t.name);
  console.log('outils :', outils.join(', '), ' | réponse :', (m?.content || '').slice(0, 300));
  check('Délègue (lancer_fil ou creer_tache)', outils.some(n => /lancer_fil|creer_tache/.test(n)), outils.join(','));
  check('Ne fait pas l’audit lui-même (au plus 2 lectures)', outils.filter(n => /^(Read|Glob|Grep)$/.test(n)).length <= 2 && !outils.some(n => /^(Bash|Agent|Write|Edit|WebFetch)$/.test(n)), outils.join(','));
  check('Réponse courte', (m?.content || '').length < 800, String((m?.content || '').length));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
