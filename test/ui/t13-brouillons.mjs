// Suite 13 : brouillon gardé par fil (demande de l’utilisateur du 26/11). Ce qui est tapé dans la zone de saisie reste attaché
// au fil quand on change de fil ou de vue, revient au retour, et s'efface à l'envoi. Copie isolée de Jacquard, faux modèle.
// Usage : node test/ui/t13-brouillons.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 300) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-brouillons-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const fil = () => page.evaluate(async () => (await (await fetch('/api/threads', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ project_id: 'jacquard' }) })).json()).id);
  const A = await fil(), Bt = await fil();
  const aller = async tid => { await page.goto(`${B}/#/p/jacquard/t/${tid}`); await page.waitForSelector('#input'); await sleep(700); };
  const valeur = () => page.$eval('#input', i => i.value);
  await aller(A);
  await page.fill('#input', 'brouillon du fil A, pas encore envoyé');
  await sleep(500);
  await aller(Bt);
  check('Autre fil : la zone de saisie est vide (le brouillon de A ne le suit pas)', (await valeur()) === '', await valeur());
  await page.fill('#input', 'brouillon du fil B');
  await sleep(500);
  await aller(A);
  check('Retour au fil A : son brouillon est revenu', (await valeur()) === 'brouillon du fil A, pas encore envoyé', await valeur());
  await page.goto(`${B}/#/usage`); await sleep(900);
  await aller(Bt);
  check('Après une autre vue : le brouillon de B est revenu', (await valeur()) === 'brouillon du fil B', await valeur());
  await page.reload(); await page.waitForSelector('#input'); await sleep(900);
  check('Après rechargement de la page : brouillon gardé', (await valeur()) === 'brouillon du fil B', await valeur());
  await page.press('#input', 'Enter'); await sleep(900);
  await aller(A); await aller(Bt);
  check('Après envoi : le brouillon de B est effacé', (await valeur()) === '', await valeur());
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, 'erreurs JS : ' + erreurs.join(' | ') + ' | ' + await page?.evaluate(() => location.hash + ' composer caché=' + document.querySelector('#composer')?.hidden + ' ' + document.body.className).catch(() => '') + ' | ' + String(e.message).split('\n')[0]); }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[brouillons] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
