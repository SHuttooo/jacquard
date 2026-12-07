// Suite 38 (01/12 soir) : au niveau Jacquard (Conversation principale), le panneau « Fils » liste TOUS ses N-1, même inactifs
// et même s'il ne se passe rien (demande de l’utilisateur, capture du panneau « Threads » de Claude Code). Données RÉELLES du
// serveur (pas d'instantané simulé) sur une COPIE isolée : fils directs créés par l'API, un sous-fil (N-2) et un fil d'un
// autre projet qui ne doivent pas apparaître ; un fil « vieux » de 9 jours (date réécrite en base) qui doit apparaître.
// Usage : node test/ui/t38-fils-jacquard.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'fils-jacquard'); mkdirSync(OUT, { recursive: true });
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t38';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t38-'));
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
  const ctx = await br.newContext({ viewport: { width: 1700, height: 1000 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const C = (await api('/api/projects/jacquard')).j.coordinateur?.id;
  check('Conversation principale de Jacquard trouvée', !!C);
  const fil = async (titre, pid = 'jacquard') => { const id = (await api('/api/threads', 'POST', { project_id: pid })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: titre }); return id; };
  const F = { oral: await fil('Préparer l’oral anglais stage ROB4'), resume: await fil('#37 Résumé de la journée'), cadeaux: await fil('Cadeaux de Noël 2026'), vieux: await fil('Vieux fil de novembre') };
  const autre = (await api('/api/projects', 'POST', { name: 'Brumes', parent_id: 'jacquard' })).j;
  const ailleurs = await fil('Fil d’un autre projet', autre.id || autre.project?.id);
  await sleep(300);
  // Un sous-fil (N-2) de « Préparer l’oral » et un fil vieux de 9 jours : écrits directement en base (copie de test).
  const db = new DatabaseSync(join(DATA, 'jacquard.db'));
  const sous = 'sous-' + Date.now();
  const modele = db.prepare('SELECT * FROM threads WHERE id = ?').get(F.oral);
  db.prepare(`INSERT INTO threads (${Object.keys(modele).join(',')}) VALUES (${Object.keys(modele).map(() => '?').join(',')})`).run(...Object.values({ ...modele, id: sous, title: 'Oral anglais v6 : pptx', parent_thread_id: F.oral }));
  db.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(new Date(Date.now() - 9 * 86400e3).toISOString(), F.vieux);
  db.close();

  await page.goto(`${B}/#/p/jacquard/t/${C}`); await page.waitForSelector('#input'); await sleep(3000);
  const L = await page.$$eval('#right-body .pd-l', l => l.map(x => ({ k: x.dataset.pdK, sec: x.closest('[data-pd-sec]')?.dataset.pdSec || '', vis: x.checkVisibility(), txt: x.innerText.replace(/\s+/g, ' ') })));
  const ks = L.map(l => l.k);
  const txt = await page.$eval('#right-body', b => b.innerText);
  check('Plus de « Rien en cours, rien ne t’attend » quand Jacquard a des fils', !/Rien en cours, rien ne t’attend/.test(txt), txt.slice(0, 300));
  check('Tous les fils directs de Jacquard sont listés (4), visibles', ['oral', 'resume', 'cadeaux', 'vieux'].every(k => L.find(l => l.k === 'f:' + F[k])?.vis), JSON.stringify(L));
  check('Le fil vieux de 9 jours aussi', ks.includes('f:' + F.vieux));
  check('Ni le sous-fil (N-2), ni le fil d’un autre projet, ni la Conversation principale', !ks.includes('f:' + sous) && !ks.includes('f:' + ailleurs) && !ks.includes('f:' + C), JSON.stringify(ks));
  const ordre = L.filter(l => l.sec === 'inactifs').map(l => l.k);
  check('Inactifs : le plus récent en haut, le vieux fil en bas', ordre.at(-1) === 'f:' + F.vieux && ordre.indexOf('f:' + F.cadeaux) < ordre.indexOf('f:' + F.oral), JSON.stringify(ordre));
  check('Lien « Voir aussi les fils archivés »', /Voir aussi les fils archivés/.test(txt));
  await page.screenshot({ path: join(OUT, 'jacquard-fils.png') });
  // Un clic ouvre le fil à droite (comme Claude), sans quitter la Conversation principale.
  await page.click(`#right-body .pd-l[data-pd-k="f:${F.cadeaux}"] .pd-o`); await sleep(1500);
  check('Clic sur une ligne : le fil s’ouvre à droite (« Fils › nom »)', await page.$eval('#sous-fil', p => p.checkVisibility() && /Cadeaux de Noël/.test(p.innerText)).catch(() => false));
  await page.screenshot({ path: join(OUT, 'jacquard-fil-ouvert.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[fils-jacquard-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
