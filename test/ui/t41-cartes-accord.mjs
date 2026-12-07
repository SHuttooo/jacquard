// Suite 41 (01/12 soir) — cartes d'accord : résumé en français clair sous la commande. (en-tête repris de t41) Au niveau Jacquard (Conversation principale), le panneau « Fils » liste TOUS ses N-1, même inactifs
// et même s'il ne se passe rien (demande de l’utilisateur, capture du panneau « Threads » de Claude Code). Données RÉELLES du
// serveur (pas d'instantané simulé) sur une COPIE isolée : fils directs créés par l'API, un sous-fil (N-2) et un fil d'un
// autre projet qui ne doivent pas apparaître ; un fil « vieux » de 9 jours (date réécrite en base) qui doit apparaître.
// Usage : node test/ui/t41-fils-jacquard.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'cartes-accord'); mkdirSync(OUT, { recursive: true });
const MOCK = 7951, PORT = 7952, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t41';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t41-'));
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
  const ctx = await br.newContext({ viewport: { width: 1600, height: 1000 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const C = (await api('/api/projects/jacquard')).j.coordinateur.id;
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${F}`, 'PATCH', { title: 'Idée cadeau pour Léa' });
  await sleep(300);
  // Deux accords différés réels (comme ceux déposés par le serveur) : une lecture sur le PC (la carte Q102 de l’utilisateur) et une suppression.
  const db = new DatabaseSync(join(DATA, 'jacquard.db'));
  const dos = 'C:\\Users\\Camille\\Documents\\Projets\\test';
  const lect = 'Get-ChildItem -Path "C:\\Users\\Camille\\Downloads" -Filter *.zip | Select-Object -First 5';
  const suppr = 'Remove-Item -Recurse -Force "C:\\Users\\Camille\\AppData\\Local\\Temp\\wa-extrait"';
  const ins = db.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, vivante) VALUES (?, ?, 'proprio', 'jacquard', ?, ?, ?, ?, ?, 0)`);
  for (const [k, type, cmd, desc] of [['a1', 'permission', lect, 'Trouver l’export de la discussion WhatsApp'], ['a2', 'suppression', suppr, null]])
    ins.run(`accord:${k}`, type, F, type === 'suppression' ? 'haute' : 'normale', `Sur ton PC, dans ${dos} : ${cmd}`, JSON.stringify({ differee: 1, outil: 'executer_sur_pc', input: { commande: cmd, dossier: dos, ...(desc ? { description: desc } : {}) }, raisons: ['commande à lancer sur le PC'], cible: `Sur ton PC, dans ${dos} : ${cmd}` }), new Date().toISOString());
  db.close();
  await page.goto(`${B}/#/p/jacquard/t/${C}`); await page.waitForSelector('#right-body .dq', { timeout: 15000 }); await sleep(1200);
  const cartes = await page.$$eval('#right-body .dq', l => l.map(c => ({ code: c.querySelector('.dq-titre')?.className, cmd: c.querySelector('.dq-titre')?.innerText, clair: c.querySelector('.dq-clair')?.innerText || '', faits: [...c.querySelectorAll('.dq-faits li')].map(x => x.innerText), selon: c.querySelector('.dq-selon')?.innerText || '', y1: c.querySelector('.dq-titre')?.getBoundingClientRect().top, y2: c.querySelector('.dq-clair')?.getBoundingClientRect().top })));
  const L = cartes.find(c => /Get-ChildItem/.test(c.cmd)), S2 = cartes.find(c => /Remove-Item/.test(c.cmd));
  check('Deux cartes d’accord dans « T’attend »', !!L && !!S2, JSON.stringify(cartes));
  check('La commande elle-même en police code (sans « Sur ton PC, dans … »), puis le résumé en français juste DESSOUS', /dq-code/.test(L.code) && /^Get-ChildItem/.test(L.cmd) && L.y2 > L.y1, JSON.stringify(L));
  check('Lecture : « Lecture seule sur ton PC … ; n’écrit rien, ne supprime rien »', /^Lecture seule sur ton PC/.test(L.clair) && /n'écrit rien, ne supprime rien/.test(L.clair), L.clair);
  check('Intention de l’agent à part (« Selon l’agent »)', /Selon l’agent : « Trouver l’export/.test(L.selon), L.selon);
  check('Suppression : dite en clair (SUPPRIME), le fait en rouge', /SUPPRIME/.test(S2.clair), JSON.stringify(S2));
  await page.$('#right').then(r => r.screenshot({ path: join(OUT, 'cartes-accord.png') }));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[cartes-accord-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
