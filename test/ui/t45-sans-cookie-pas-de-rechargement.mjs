// Suite 45 (03/12) — page ouverte SANS cookie (écran de connexion) : aucun rechargement pendant 10 s.
// Défaut corrigé : le navigateur partagé (web/app.js, installerNavigateur) démarrait avant la connexion, /api/controle
// répondait 401 et api() rechargeait la page sur tout 401 : la page de connexion bouclait.
// Déroulé réel sur une COPIE isolée du serveur (base neuve, aucun compte connecté), Chromium sans cookie.
// Usage : node test/ui/t45-sans-cookie-pas-de-rechargement.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const PORT = 7954, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t45-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
const NM = [join(RACINE, 'node_modules'), '/app/node_modules'].find(p => existsSync(join(p, 'playwright')) || existsSync(p));
symlinkSync(NM, join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { actif: false }, claude: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' };
delete env.JACQUARD_TEST_TOKEN; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;

let proc, log = '';
proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] });
proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
let pret = false;
for (let i = 0; i < 300 && !pret; i++) { try { await fetch(B + '/api/login/etat'); pret = true; } catch { await sleep(200); } }
let br;
try {
  if (!check('serveur de test démarré', pret, log.slice(-400))) throw new Error('serveur');
  const etat = await (await fetch(B + '/api/login/etat')).json();
  check('sans cookie : non connecté', etat && !etat.connecte, JSON.stringify(etat));
  const ctrl = await fetch(B + '/api/controle');
  check('sans cookie : /api/controle répond 401 (cause du bouclage)', ctrl.status === 401, ctrl.status);

  br = await chromium.launch();
  const ctx = await br.newContext(); // aucun cookie
  const page = await ctx.newPage();
  let chargements = 0, appels401 = 0;
  page.on('load', () => chargements++);
  page.on('response', r => { if (r.status() === 401 && !r.url().includes('/api/login')) appels401++; });
  await page.goto(B + '/', { waitUntil: 'load' });
  await sleep(10_000);
  check('aucun rechargement pendant 10 s (1 seul chargement)', chargements === 1, `${chargements} chargements`);
  check('aucun appel API refusé (401) avant la connexion', appels401 === 0, `${appels401} réponses 401`);
  check('écran de connexion toujours affiché', await page.locator('input[type=password]').count() > 0);
} catch (e) { if (e.message !== 'serveur') check('déroulé sans exception', false, e.stack); }
finally { await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); }

const ko = res.filter(r => !r.ok).length;
console.log(`\nt45-sans-cookie : ${res.length - ko} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
