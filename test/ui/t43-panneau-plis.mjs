// Suite 43 (01/12 soir) — panneau « Fils » : retours de l’utilisateur sur sa capture.
//  - chaque section (Livrables, T'attend, En cours, Inactifs) se replie et se déplie, choix retenu ;
//  - « jusqu'où va la liste » des inactifs (10 / 25 / 50 derniers, 24 h, 7 jours, tous) ;
//  - les livrables d'un fil passent SOUS sa ligne : le titre n'est plus coupé (« C… ») ;
//  - sous-fil ouvert à droite : son titre est un bouton qui emmène dans le fil ; « Consigne ## But » lisible ;
//    une action en erreur dit laquelle.
// Données RÉELLES du serveur sur une COPIE isolée. Usage : node test/ui/t43-panneau-plis.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'panneau-plis'); mkdirSync(OUT, { recursive: true });
const MOCK = 7931, PORT = 7932, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t43';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t43-'));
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
  page.on('pageerror', e => { if (!/serviceWorker.*sandboxed/.test(e.message)) erreurs.push(e.message); });
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const C = (await api('/api/projects/jacquard')).j.coordinateur?.id;
  const fil = async titre => { const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: titre }); return id; };
  const ids = [];
  for (let i = 0; i < 14; i++) ids.push(await fil(`Fil d’essai numéro ${i + 1}`));
  const CHATEAU = await fil('Créer animation château d’eau Gemini avec un titre assez long');
  await sleep(300);
  const db = new DatabaseSync(join(DATA, 'jacquard.db'));
  const ins = db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const t0 = Date.now();
  ins.run('c1', CHATEAU, 'user', 'projet:jacquard', '## But\nCréer une animation du château d’eau, autonome.\n\n## Contraintes\n- une seule page', JSON.stringify({}), new Date(t0 - 60e3).toISOString());
  ins.run('c2', CHATEAU, 'assistant', 'lmstudio', 'Page faite : donnees/chateau.page.html et donnees/notes-chateau.md', JSON.stringify({ tools: [
    { id: 't1', name: 'lire_skill', phrase: 'Utilise l’outil « lire skill »', result: 'ok' },
    { id: 't2', name: 'lister_fichiers', phrase: 'Utilise l’outil « lister fichiers »', error: true, result: 'Error: dossier introuvable : img/chateau' }] }), new Date(t0 - 30e3).toISOString());
  // Fils anciens : 3 de plus de 2 jours, pour la borne « 24 h ».
  for (const [i, id] of ids.slice(0, 3).entries()) db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(new Date(t0 - (2 + i) * 86400e3).toISOString(), id);
  db.close();

  await page.goto(`${B}/#/p/jacquard/t/${C}`); await page.waitForSelector('#right-body .pd-sec-inactifs', { timeout: 15000 }); await sleep(2500);
  const nVus = () => page.$$eval('#right-body .pd-sec-inactifs > .pd-l', l => l.filter(x => x.checkVisibility()).length);
  check('Inactifs : une section repliable (titre cliquable), ouverte au départ', await page.$eval('#right-body .pd-sec-inactifs', d => d.tagName === 'DETAILS' && d.open));
  await page.click('#right-body .pd-sec-inactifs > summary'); await sleep(400);
  check('Clic sur « Inactifs » : repliée, les lignes disparaissent, le compteur reste', (await nVus()) === 0 && /15/.test(await page.textContent('#right-body .pd-sec-inactifs > summary')));
  await page.reload(); await page.waitForSelector('#right-body .pd-sec-inactifs', { timeout: 15000 }); await sleep(2500);
  check('Repli retenu après rechargement', !(await page.$eval('#right-body .pd-sec-inactifs', d => d.open)));
  await page.click('#right-body .pd-sec-inactifs > summary'); await sleep(400);
  const lv = await page.$('#right-body details.pd-liv');
  if (lv) { await page.click('#right-body details.pd-liv > summary'); await sleep(300); check('Livrables : repliable aussi', !(await page.$eval('#right-body details.pd-liv', d => d.open))); }
  check('Tous visibles par défaut (25 derniers ≥ 15)', (await nVus()) === 15, String(await nVus()));
  await page.selectOption('#right-body [data-pd-borne]', '10'); await sleep(600);
  const plus = await page.$eval('#right-body .pd-sec-inactifs .pd-plus > summary', x => x.innerText).catch(() => '');
  check('« 10 derniers » : 10 lignes en vue, « 5 de plus » replié dessous', (await nVus()) === 10 && /5 de plus/.test(plus), `${await nVus()} | ${plus}`);
  await page.selectOption('#right-body [data-pd-borne]', '24h'); await sleep(600);
  const plus2 = await page.$eval('#right-body .pd-sec-inactifs .pd-plus > summary', x => x.innerText).catch(() => '');
  check('« Dernières 24 h » : les 3 vieux fils repliés (« 3 plus anciens »)', (await nVus()) === 12 && /3 plus anciens/.test(plus2), `${await nVus()} | ${plus2}`);
  await page.reload(); await page.waitForSelector('#right-body [data-pd-borne]', { timeout: 15000 }); await sleep(2000);
  check('Choix de longueur retenu', await page.$eval('#right-body [data-pd-borne]', s => s.value) === '24h');
  await page.selectOption('#right-body [data-pd-borne]', '25'); await sleep(600);
  // Titre d'abord : livrables sous la ligne.
  const g = await page.evaluate(id => { const l = document.querySelector(`#right-body .pd-l[data-pd-k="f:${id}"]`); if (!l) return null; const t = l.querySelector('.pd-t'), v = l.querySelector('.pd-fl-liv'); return { titre: t.scrollWidth <= t.clientWidth + 1 || t.clientWidth > 180, sous: v ? v.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1 : null, larg: t.clientWidth }; }, CHATEAU);
  check('Livrables du fil SOUS sa ligne, le titre garde sa largeur', g && g.sous === true && g.larg > 180, JSON.stringify(g));
  await page.$('#right').then(r => r.screenshot({ path: join(OUT, 'panneau-plis.png') }));
  // Sous-fil ouvert à droite : le titre emmène dans le fil.
  await page.click(`#right-body .pd-l[data-pd-k="f:${CHATEAU}"] .pd-o`); await sleep(1500);
  check('Le titre du sous-fil ouvert à droite est un bouton', await page.$eval('#sous-fil .sf-t', b => b.tagName === 'BUTTON').catch(() => false));
  await page.click('#sous-fil .sf-t'); await sleep(1500);
  check('Clic sur le titre : on est DANS le fil', page.url().includes(CHATEAU) && !(await page.$('#sous-fil')), page.url());
  // Double-clic sur une ligne du panneau : le fil s'ouvre au milieu, pas à droite.
  await page.goto(`${B}/#/p/jacquard/t/${C}`); await page.waitForSelector(`#right-body .pd-l[data-pd-k="f:${ids[5]}"]`, { timeout: 15000 }); await sleep(1500);
  await page.dblclick(`#right-body .pd-l[data-pd-k="f:${ids[5]}"] .pd-o`); await sleep(1500);
  check('Double-clic sur un fil du panneau : ouvert au milieu (pas d’aperçu à droite)', page.url().includes(ids[5]) && !(await page.$('#sous-fil')), page.url() + ' attendu ' + ids[5] + ' panneau=' + !!(await page.$('#sous-fil')));
  await page.goto(`${B}/#/p/jacquard/t/${CHATEAU}`); await sleep(1500);
  await page.waitForSelector('#view .m-int', { timeout: 10000 }).catch(() => {});
  const cons = await page.$eval('#view .m-int .m-int-t', x => x.innerText).catch(() => '');
  check('Consigne lisible : « But : Créer une animation… », plus de « ## »', /^But : Créer une animation/.test(cons) && !/#/.test(cons), cons);
  await page.click('#view .steps-pli > summary').catch(() => {}); await sleep(300);
  const err = await page.$$eval('#view .step.err summary', l => l.map(x => x.innerText)).catch(() => []);
  check('Action en erreur : sa raison sur la ligne (« dossier introuvable : img/chateau »)', err.some(t => /dossier introuvable : img\/chateau/.test(t)), JSON.stringify(err));
  await page.screenshot({ path: join(OUT, 'fil-consigne-erreur.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[panneau-plis-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
