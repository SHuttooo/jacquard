// Réactivité des boutons (30/11, « Incognito met 5 s à s'enlever et 5 s à se remettre ») :
//  1. durée de la route PATCH /api/threads/<id> sur une instance isolée (doit rester < 200 ms, médiane de 5 essais) ;
//  2. le front ne doit pas attendre cette réponse pour changer l'état du bouton Incognito (mise à jour optimiste).
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-react-'));
const PORT = '7796', B = `http://127.0.0.1:${PORT}`;
let ok = 0, ko = 0, cookie = '';
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT }, stdio: 'ignore' });
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const mesures = [];
  for (let i = 0; i < 6; i++) {
    const t0 = performance.now();
    const t = await f(`/api/threads/${coord.id}`, { method: 'PATCH', body: { incognito: i % 2 === 0 } });
    mesures.push(Math.round(performance.now() - t0));
    if (i === 0) check('PATCH incognito : rend le fil à jour', t.incognito === 1 || t.incognito === true, JSON.stringify(t).slice(0, 200));
  }
  mesures.sort((a, b) => a - b);
  console.log('durées PATCH (ms, triées) :', mesures.join(' '));
  // Avant correctif : 130 à 570 ms (deux commits SQLite, chacun avec fsync) ; après : ~5 ms.
  check('Route PATCH fil : médiane < 50 ms', mesures[3] < 50, String(mesures[3]));
} finally { srv.kill(); await new Promise(r => setTimeout(r, 700)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }

// Front : toggleIncognito doit changer le bouton AVANT d'attendre le serveur.
const src = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
const corps = src.match(/async function toggleIncognito\(\) \{([\s\S]*?)\n\}/)?.[1] || '';
const iPatch = corps.indexOf('await api('), iRender = corps.indexOf('renderComposer()');
check('Incognito optimiste : le bouton est redessiné avant l’await de la route', iRender >= 0 && iPatch >= 0 && iRender < iPatch, corps);
const dbSrc = readFileSync(join(ROOT, 'server', 'db.mjs'), 'utf8');
check('Base : PRAGMA synchronous = NORMAL (WAL) pour ne pas payer un fsync par écriture', /PRAGMA synchronous = NORMAL/.test(dbSrc));
check('updateThread : un seul UPDATE par appel', (dbSrc.match(/updateThread\(id, f\) \{[\s\S]*?\n    \},/)?.[0].match(/run\(/g) || []).length === 1);
check('Incognito optimiste : retour arrière si la route échoue', /catch/.test(corps));
console.log(`\n${ok} OK, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
