// Suite 11 : onglet « En cours » du panneau de droite, sur une COPIE isolée de Jacquard, dans un vrai navigateur.
// Un faux serveur de test est lancé « par un agent » (JACQUARD_FIL dans son environnement) puis oublié : l'onglet doit
// le montrer avec son port, marqué orphelin, et le bouton Stop doit l'arrêter (port libéré) et l'écrire au journal d'audit.
// Usage : node test/ui/t11-en-cours.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = join(RACINE, 'test', 'resultats', 'en-cours'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`;
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
let ok = 0, ko = 0;
const check = (nom, c, d = '') => { if (c) ok++; else ko++; console.log(`${c ? 'OK   ' : 'ÉCHEC'} ${nom}${!c && d ? ' — ' + String(d).slice(0, 300) : ''}`); };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-encours-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
const enfants = [];
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const vivant = pid => { try { const st = readFileSync(`/proc/${pid}/stat`, 'utf8'); return st.slice(st.lastIndexOf(')') + 2)[0] !== 'Z'; } catch { return false; } };

const mock = await fauxModele(MOCK);
let br;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Ferme de maman', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  await f(`/api/threads/${fil.id}`, { method: 'PATCH', body: { title: 'Refonte du site de la ferme' } });
  // Un tour fini (pour la ligne repliée « Finis 24 h »)
  await f(`/api/threads/${fil.id}/messages`, { method: 'POST', body: { text: 'bonjour', sel: 'lmstudio:faux-modele' } });
  for (let i = 0; i < 40; i++) { const t = await f(`/api/threads/${fil.id}`); if (!t.occupe && (t.messages || []).some(m => m.role === 'assistant')) break; await sleep(250); }

  // Le serveur oublié : lancé comme par l'agent du fil, qui a fini depuis.
  const code = `require('http').createServer((q,r)=>r.end('ferme')).listen(0,'127.0.0.1',function(){console.log(this.address().port)}); setInterval(()=>{},1e6)`;
  const srv = spawn('sh', ['-c', `node -e "${code}"`], { env: { ...process.env, JACQUARD_FIL: fil.id, JACQUARD_PROJET: proj.id }, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
  enfants.push(srv);
  const port = await new Promise(r => srv.stdout.once('data', d => r(Number(String(d).trim()))));
  check('le faux serveur répond', (await (await fetch(`http://127.0.0.1:${port}`)).text()) === 'ferme');

  const e = await f('/api/en-cours');
  check('API : le serveur est listé, avec son port et orphelin', e.processus?.some(p => p.fil === fil.id && p.origine === 'orphelin' && p.ports.some(x => x.port === port)), JSON.stringify(e.processus));
  check('API : le tour fini est compté', e.compte_finis >= 1, e.compte_finis);

  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  for (const [nom, vp] of [['bureau', { width: 1700, height: 950 }], ['colonne', { width: 1280, height: 860 }]]) {
    const ctx = await br.newContext({ viewport: vp, deviceScaleFactor: 2, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on('pageerror', err => erreurs.push(err.message));
    await page.goto(B + '/offline.html');
    await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
    await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input');
    // 01/12 : à 1280 px aussi, le panneau de droite est une colonne ouverte par défaut (plus de tiroir à ouvrir).
    // Plus d'onglets (30/11) : « En cours » est une section du flux du panneau de droite (web/panneau-droit.js).
    await page.waitForSelector('.pd-l.orphelin', { timeout: 8000 }).catch(() => null);
    const ligne = await page.$('.pd-l.orphelin');
    check(`${nom} : la ligne orpheline est visible`, !!ligne && await ligne.isVisible());
    const txt = ligne ? await ligne.innerText() : '';
    check(`${nom} : elle montre le port et le fil d’origine`, txt.includes(`:${port}`) && /Refonte du site/.test(txt), txt);
    check(`${nom} : compteur sur la section « En cours »`, ((await page.textContent('#right-body .pd-sec-encours .pd-n').catch(() => '')) || '').trim() !== '');
    const debord = await page.evaluate(() => { const b = document.querySelector('#right-body'); return [...b.querySelectorAll('.pd-l')].some(l => l.getBoundingClientRect().right > b.getBoundingClientRect().right + 1) || document.documentElement.scrollWidth > innerWidth + 1; });
    check(`${nom} : rien ne déborde`, !debord);
    await page.click('.ec-finis summary').catch(() => {});
    await sleep(200);
    await page.screenshot({ path: join(OUT, `en-cours-${nom}.png`) });
    if (nom === 'colonne') {
      await page.click('.pd-l.orphelin .ec-stop');
      await page.waitForSelector('.pd-l.orphelin', { state: 'detached', timeout: 10000 }).catch(() => null);
      await sleep(300);
      check('Stop : la ligne disparaît', !(await page.$('.pd-l.orphelin')));
      let libre = false; try { await fetch(`http://127.0.0.1:${port}`); } catch { libre = true; }
      check('Stop : le serveur et son shell sont arrêtés (port libéré)', libre && !vivant(srv.pid));
      await page.screenshot({ path: join(OUT, `en-cours-apres-stop.png`) });
      const aud = join(data, 'secrets', 'audit');
      const lignes = existsSync(aud) ? readdirSync(aud).flatMap(x => readFileSync(join(aud, x), 'utf8').trim().split('\n')).map(l => JSON.parse(l)) : [];
      const a = lignes.find(l => l.action === 'arret-processus');
      check('Stop : écrit au journal d’audit chaîné (commande, port, fil)', a && a.ports?.includes(port) && a.fil === fil.id && a.prev, JSON.stringify(a));
    }
    await ctx.close();
  }
  check('aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (err) { ko++; console.log('ÉCHEC banc :', err.stack || err.message, log.slice(-800)); }
finally {
  for (const c of enfants) { try { process.kill(-c.pid, 'SIGKILL'); } catch {} }
  await br?.close().catch(() => {});
  if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); }
  mock.close();
}
console.log(`\n${ok} OK, ${ko} échec(s) — captures : ${OUT}`);
process.exit(ko ? 1 : 0);
