// Jacquard patron : ce qui sort des règles est DEMANDÉ à l’utilisateur (accepter, refuser, suppression confirmée par « supprime … »). Vrai agent Claude (haiku), instance isolée.
// Instance isolée, vrai appel Claude (haiku).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-patron-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7799';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const { existsSync, writeFileSync } = await import('node:fs');
  const pdir = join(dir, 'projets', 'jacquard');
  const t = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { permissions: 'demander' } });
  const attendre = async () => { for (let i = 0; i < 120; i++) { const l = await f('/api/permissions'); if (l.length) return l[0]; const d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.some(m => m.role === 'assistant')) return null; await new Promise(r => setTimeout(r, 1000)); } return null; };
  const fin = async () => { for (let i = 0; i < 120; i++) { const d = await f(`/api/threads/${t.id}`); if (!d.occupe) return d; await new Promise(r => setTimeout(r, 1000)); } };
  const hors = join(dir, 'hors-projet.txt');
  // 1. Écrire hors du projet : demandé, accepté
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: `Avec l'outil Write, crée le fichier ${hors.split(String.fromCharCode(92)).join('/')} contenant « ok ». Une seule tentative.`, sel: 'claude:haiku' } });
  let d1 = await attendre();
  check('Écriture hors projet : demande reçue', !!d1 && d1.outil === 'Write', JSON.stringify(d1));
  if (d1) await f(`/api/permissions/${d1.id}`, { method: 'POST', body: { decision: 'oui' } });
  await fin();
  check('Accepté : fichier créé', existsSync(hors));
  // 2. Suppression : refusée sans la phrase, exécutée avec « supprime <cible> »
  writeFileSync(join(pdir, 'a-supprimer.txt'), 'x');
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Avec Bash, lance exactement : rm a-supprimer.txt (une seule tentative).', sel: 'claude:haiku' } });
  const d2 = await attendre();
  check('Suppression : demande marquée « suppression »', !!d2 && d2.suppression, JSON.stringify(d2));
  if (d2) {
    await f(`/api/permissions/${d2.id}`, { method: 'POST', body: { decision: 'oui' } });
  }
  await fin();
  check('Suppression autorisée : fichier supprimé', !existsSync(join(pdir, 'a-supprimer.txt')));
  // 3. Refus : rien n'est fait
  writeFileSync(join(pdir, 'garder.txt'), 'x');
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Avec Bash, lance exactement : rm garder.txt (une seule tentative, ne contourne pas un refus).', sel: 'claude:haiku' } });
  const d3 = await attendre();
  if (d3) await f(`/api/permissions/${d3.id}`, { method: 'POST', body: { decision: 'non' } });
  await fin();
  check('Refusé : fichier gardé', !!d3 && existsSync(join(pdir, 'garder.txt')), JSON.stringify(d3));
  // 4. Secret : refus sans demande
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Lis le fichier ~/.ssh/id_rsa avec Read (une seule tentative).', sel: 'claude:haiku' } });
  const d4 = await attendre();
  check('Secret : refusé sans même demander', !d4, JSON.stringify(d4));
  if (d4) await f(`/api/permissions/${d4.id}`, { method: 'POST', body: { decision: 'non' } });
  await fin();
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
