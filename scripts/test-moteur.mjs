// Tests du moteur sur une instance isolée : reprise des tâches orphelines après redémarrage (sans appeler de modèle).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-'));
const B = 'http://127.0.0.1:7787';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const demarrer = () => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7787' }, stdio: 'ignore' });
const attendre = async () => { await attendreServeur(B + '/api/login/etat'); return; };
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };

let srv = demarrer();
try {
  await attendre();
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Moteur', rediger: false } })).project;
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  // Une tâche « en cours » et une « vérification » restées orphelines (serveur arrêté en plein travail)
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO tasks(project_id, titre, consigne, etat, essais, created_at, updated_at) VALUES (?, 'orpheline 1', 'x', 'en_cours', 2, ?, ?)`).run(pr.id, now, now);
  db.prepare(`INSERT INTO tasks(project_id, titre, consigne, etat, essais, created_at, updated_at) VALUES (?, 'orpheline 2', 'x', 'verification', 1, ?, ?)`).run(pr.id, now, now);
  db.close();
  srv = demarrer();
  await attendre();
  await new Promise(r => setTimeout(r, 1000));
  const db2 = new DatabaseSync(join(dir, 'jacquard.db'));
  const t = db2.prepare(`SELECT titre, etat, essais FROM tasks ORDER BY id`).all();
  db2.close();
  check('Tâches orphelines remises « à faire » au redémarrage', t.every(x => x.etat === 'a_faire'), JSON.stringify(t));
  check('Essai interrompu non compté', t[0].essais === 1 && t[1].essais === 0, JSON.stringify(t));
  const journal = readFileSync(join(dir, 'projets', pr.id, 'journal.md'), 'utf8');
  check('Reprise notée au journal du projet', /reprise après un redémarrage/.test(journal));
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
