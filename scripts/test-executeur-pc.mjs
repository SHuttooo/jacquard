// Exécuteur PC : association (jeton montré une fois, gardé haché), relais du travail autorisé, jeton invalide refusé.
// Instance isolée, aucun modèle appelé, rien n'est exécuté sur le PC (on simule l'appli).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pc-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7792', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
const B = 'http://127.0.0.1:7792';
let cookie = '', ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  check('Pas de PC associé au départ', (await f('/api/pc')).j.associe === false);
  const a = await f('/api/pc/associer', { method: 'POST' });
  const jeton = a.j.jeton;
  check('Association : un jeton est donné', a.status === 200 && /^[\w-]{30,}$/.test(jeton || ''), JSON.stringify(a));
  const sans = cookie; cookie = '';
  check('Jeton invalide refusé', (await f('/api/pc/travail', { headers: { 'x-pc-jeton': 'faux' } })).status === 403);
  check('Le PC demande du travail : rien en attente', JSON.stringify((await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton } })).j) === '{}');
  cookie = sans;
  check('PC vu en ligne', (await f('/api/pc')).j.en_ligne === true);
  // Un travail autorisé (inséré comme après la carte d'accord) est relayé puis son résultat enregistré.
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const id = db.prepare(`INSERT INTO pc_travaux(owner, project_id, commande, dossier, cree_le) VALUES ('proprio', 'jacquard', 'Get-Date', 'C:\\Users\\Camille\\Documents\\Projets', ?)`).run(new Date().toISOString()).lastInsertRowid;
  cookie = '';
  const t = (await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton } })).j;
  check('Le PC reçoit le travail autorisé', t.id === Number(id) && t.commande === 'Get-Date', JSON.stringify(t));
  await f(`/api/pc/travail/${id}`, { method: 'POST', headers: { 'x-pc-jeton': jeton }, body: { sortie: 'mercredi', code: 0 } });
  const fin = db.prepare('SELECT statut, sortie, code FROM pc_travaux WHERE id = ?').get(id);
  check('Résultat enregistré', fin.statut === 'fini' && fin.sortie === 'mercredi' && fin.code === 0, JSON.stringify(fin));
  cookie = sans;
  await f('/api/pc', { method: 'DELETE' });
  cookie = '';
  check('Après dissociation, le jeton ne marche plus', (await f('/api/pc/travail', { headers: { 'x-pc-jeton': jeton } })).status === 403);
  db.close();
} catch (e) { ko++; console.log('ERREUR', e.message); }
finally { srv.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
