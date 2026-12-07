// Gestion des projets par Jacquard : archiver (Turbo : direct), supprimer (toujours une carte d'accord). Vrai agent (haiku).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-gestion-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const a1 = (await f('/api/projects', { method: 'POST', body: { name: 'Vieux projet', rediger: false } })).project;
  const a2 = (await f('/api/projects', { method: 'POST', body: { name: 'A jeter', rediger: false } })).project;
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { permissions: 'turbo' } });
  const attendre = async () => { for (let i = 0; i < 150; i++) { const l = await f('/api/permissions'); if (l.length) return l[0]; const d = await f(`/api/threads/${coord.id}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length >= n) return null; await new Promise(r => setTimeout(r, 1000)); } };
  let n = 1;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: `Archive le projet ${a1.id} avec gerer_projet. Réponds juste « fait ».`, sel: 'claude:haiku' } });
  const p1 = await attendre();
  check('Turbo : archivé sans carte', !p1 && (await f(`/api/projects/${a1.id}`)).project?.archive === 1, JSON.stringify(p1));
  n = 2;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: `Supprime le projet ${a2.id} avec gerer_projet (action supprimer).`, sel: 'claude:haiku' } });
  const p2 = await attendre();
  check('Supprimer : carte d’accord avec la cible exacte', !!p2 && p2.suppression && p2.cible === 'A jeter', JSON.stringify(p2));
  if (p2) await f(`/api/permissions/${p2.id}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 60; i++) { const d = await f(`/api/threads/${coord.id}`); if (!d.occupe) break; await new Promise(r => setTimeout(r, 1000)); }
  const apres = (await f(`/api/projects/${a2.id}`)).project;
  check('Supprimé = corbeille (archivé, marqué), rien d’effacé', apres?.archive === 1 && apres.name.startsWith('🗑'), JSON.stringify(apres));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
