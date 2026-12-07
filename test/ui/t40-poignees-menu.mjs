// Suite 40 (01/12 soir) — poignées d'ajustement du menu Jacquard (Projets, Fils directs). (en-tête repris de t40) Au niveau Jacquard (Conversation principale), le panneau « Fils » liste TOUS ses N-1, même inactifs
// et même s'il ne se passe rien (demande de l’utilisateur, capture du panneau « Threads » de Claude Code). Données RÉELLES du
// serveur (pas d'instantané simulé) sur une COPIE isolée : fils directs créés par l'API, un sous-fil (N-2) et un fil d'un
// autre projet qui ne doivent pas apparaître ; un fil « vieux » de 9 jours (date réécrite en base) qui doit apparaître.
// Usage : node test/ui/t40-fils-jacquard.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'poignees-menu'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t40';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t40-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 1300 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  for (const n of ['École Démo', 'Partie basse humanoïde', 'Veille', 'Études M2', 'Site perso']) await api('/api/projects', 'POST', { name: n, parent_id: 'jacquard' });
  for (let i = 1; i <= 9; i++) { const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: `Fil direct ${i}` }); }
  const C = (await api('/api/projects/jacquard')).j.coordinateur.id;
  await page.goto(`${B}/#/p/jacquard/t/${C}`); await page.waitForSelector('#children .item'); await sleep(1500);
  const nP = () => page.$$eval('#children > .item', l => l.length);
  const nF = () => page.$$eval('#threads > .item:not(.fils-plus)', l => l.length);
  const tire = async (cle, dy) => { await page.$eval(`[data-sep="${cle}"]`, e => e.scrollIntoView({ block: "center" })); await sleep(150); const b = await (await page.$(`[data-sep="${cle}"]`)).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 6 }); await page.mouse.up(); await sleep(400); };
  // ---------- Projets ----------
  const pp = await page.$('#sec-children [data-sep="projets"]');
  const op0 = await page.$eval('[data-sep="projets"] .sp-ic', e => getComputedStyle(e).opacity);
  await page.hover('[data-sep="projets"]'); await sleep(250);
  const op1 = await page.$eval('[data-sep="projets"] .sp-ic', e => getComputedStyle(e).opacity);
  check('Projets : la ligne sous la liste est une poignée, ⇕ au survol seulement', !!pp && Number(op0) < 0.1 && Number(op1) > 0.9, `${op0} → ${op1}`);
  await page.$('#side').then(s => s.screenshot({ path: join(OUT, 'projets-survol.png') }));
  const p0 = await nP();
  await tire('projets', -31 * 3 - 8);
  const p1 = await nP();
  const plus = await page.$eval('#children', e => e.querySelector('[data-pr-tout]')?.innerText || '');
  check('Projets : glisser vers le haut en montre moins, le reste derrière « + N »', p0 >= 5 && p1 <= p0 - 3 && /^\+ \d+$/.test(plus), `${p0} → ${p1} ${plus}`);
  await tire('projets', 31 * 2 + 8);
  const p2 = await nP();
  check('Projets : glisser vers le bas en remontre', p2 >= p1 + 2, `${p1} → ${p2}`);
  // ---------- Fils directs ----------
  check('Fils directs : poignée sous la liste', !!(await page.$('#sec-threads [data-sep="fils"]')));
  const f0 = await nF();
  await tire('fils', 31 * 3 + 8);
  const f1 = await nF();
  check('Fils : glisser vers le bas montre plus de fils (au lieu de 5 fixes)', f1 >= f0 + 3, `${f0} → ${f1}`);
  await tire('fils', -31 * 5 - 8);
  const f2 = await nF();
  check('Fils : glisser vers le haut en montre moins', f2 <= f1 - 4, `${f1} → ${f2}`);
  await page.reload(); await page.waitForSelector('#children .item'); await sleep(1200);
  check('Réglages gardés après rechargement', (await nP()) === p2 && (await nF()) === f2, `${await nP()}/${p2} ${await nF()}/${f2}`);
  await page.$('#side').then(s => s.screenshot({ path: join(OUT, 'menu-jacquard-poignees.png') }));
  // Clic sans bouger : replier / déplier.
  const b = await (await page.$('[data-sep="projets"]')).boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await sleep(400);
  check('Clic sur la ligne des projets : replie à 3', (await nP()) <= 3);
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[poignees-menu-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
