// Retour arrière : un agent modifie un fichier et en crée un autre ; « Annuler ces modifications » remet tout comme avant. Vrai agent (haiku).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-retour-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const { writeFileSync, readFileSync, existsSync } = await import('node:fs');
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Retour', rediger: false, niveau: 'edition' } })).project;
  const pdir = join(dir, 'projets', pr.id);
  writeFileSync(join(pdir, 'notes.md'), 'version 1');
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Avec Edit, remplace « version 1 » par « version 2 » dans notes.md, puis crée avec Write le fichier nouveau.md contenant « bonjour ». Réponds juste « fait ».', sel: 'claude:haiku' } });
  let d;
  for (let i = 0; i < 180; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) break; }
  check('L’agent a modifié et créé', readFileSync(join(pdir, 'notes.md'), 'utf8').includes('version 2') && existsSync(join(pdir, 'nouveau.md')));
  const m = d.messages.find(x => x.role === 'assistant');
  const r = await f(`/api/messages/${m.id}/annuler`, { method: 'POST', body: {} });
  check('Fichier modifié remis comme avant', readFileSync(join(pdir, 'notes.md'), 'utf8') === 'version 1', JSON.stringify(r));
  check('Fichier créé mis de côté (pas effacé)', !existsSync(join(pdir, 'nouveau.md')) && (await import('node:fs')).readdirSync(pdir).some(n => n.startsWith('nouveau.md.annule-')));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
