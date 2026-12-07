// Réveils programmés (épreuve E11) : Jacquard programme un rappel, il apparaît, se déclenche à l'heure dite dans le fil. Vrai agent (haiku).
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-rappel-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  await f(`/api/threads/${coord.id}/messages`, { method: 'POST', body: { text: "Rappelle-moi dans 1 minute de boire un verre d'eau (outil programmer_rappel, quand = « dans 1 minute »). Réponds juste « noté ».", sel: 'claude:haiku' } });
  let d;
  for (let i = 0; i < 90; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${coord.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) break; }
  const l = await f('/api/rappels');
  check('Réveil programmé et visible', l.length === 1 && /eau/i.test(l[0].texte), JSON.stringify(l));
  for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${coord.id}`); if (d.messages.some(m => /^⏰ Rappel/.test(m.content))) break; }
  check('Déclenché à l’heure dans le fil', d.messages.some(m => /^⏰ Rappel/.test(m.content)));
  check('Plus dans la liste après déclenchement', (await f('/api/rappels')).length === 0);
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
