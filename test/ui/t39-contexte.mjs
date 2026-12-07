// Suite 39 (01/12 soir) — onglet Contexte façon Claude. (en-tête repris de t39) Au niveau Jacquard (Conversation principale), le panneau « Fils » liste TOUS ses N-1, même inactifs
// et même s'il ne se passe rien (demande de l’utilisateur, capture du panneau « Threads » de Claude Code). Données RÉELLES du
// serveur (pas d'instantané simulé) sur une COPIE isolée : fils directs créés par l'API, un sous-fil (N-2) et un fil d'un
// autre projet qui ne doivent pas apparaître ; un fil « vieux » de 9 jours (date réécrite en base) qui doit apparaître.
// Usage : node test/ui/t39-fils-jacquard.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'contexte'); mkdirSync(OUT, { recursive: true });
const MOCK = 7971, PORT = 7972, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t39';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t39-'));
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
  const P = (await api('/api/projects', 'POST', { name: 'Site perso', but: 'Le site example.org : pages, blog, déploiement.', parent_id: 'jacquard' })).j;
  const pid = P.id || P.project?.id;
  const d0 = (await api(`/api/projects/${pid}`)).j.dossier;
  const C = (await api(`/api/projects/${pid}`)).j.coordinateur.id;
  // Mémoire longue de Jacquard (héritée) et du projet, un carnet de fil, des données et une source.
  const { writeFileSync: w, mkdirSync: md } = await import('node:fs');
  const dj = (await api('/api/projects/jacquard')).j.dossier;
  w(join(dj, 'memoire.md'), '# Mémoire de Jacquard\nUtilisateur préfère des résumés lisibles.');
  w(join(d0, 'memoire.md'), '# Mémoire du site\nHébergé sur le NAS.');
  w(join(d0, 'CONTEXTE.md'), '# Site perso\nToujours tester sur téléphone.');
  md(join(d0, 'fils', C.slice(0, 8)), { recursive: true }); w(join(d0, 'fils', C.slice(0, 8), 'CARNET.md'), '# Carnet\nBut : refaire la page d’accueil.');
  md(join(d0, 'donnees'), { recursive: true }); w(join(d0, 'donnees', 'maquette-accueil.pdf'), '%PDF-1.4 essai'); w(join(d0, 'donnees', 'textes.md'), '# Textes');
  md(join(d0, 'sources'), { recursive: true }); w(join(d0, 'sources', 'charte.txt'), 'charte graphique');

  await page.goto(`${B}/#/p/${pid}/v/contexte`); await page.waitForSelector('.cx-g', { timeout: 15000 }); await sleep(800);
  const g = await page.$$eval('.cx-g', l => l.map(x => ({ cle: x.dataset.cxG, open: x.open, nb: x.querySelector('.cx-nb').textContent, lignes: [...x.querySelectorAll('.cx-l')].map(b => b.innerText.replace(/\s+/g, ' ')) })));
  const G = Object.fromEntries(g.map(x => [x.cle, x]));
  check('Trois groupes ouverts, dans l’ordre : Instructions, Mémoire, Fichiers', g.map(x => x.cle).join() === 'instructions,memoire,fichiers' && g.every(x => x.open), JSON.stringify(g));
  check('Instructions : but du projet et CONTEXTE.md (extrait)', G.instructions.nb === '2' && /But du projet/.test(G.instructions.lignes[0]) && /CONTEXTE\.md.*Toujours tester/.test(G.instructions.lignes[1]), JSON.stringify(G.instructions));
  check('Mémoire : celle de Jacquard (héritée), celle du projet, le carnet du fil', G.memoire.lignes.some(l => /Mémoire longue · Jacquard.*héritée/.test(l)) && G.memoire.lignes.some(l => /Mémoire longue · Site perso/.test(l)) && G.memoire.lignes.some(l => /Carnet ·/.test(l)), JSON.stringify(G.memoire));
  check('Fichiers : les données et la source avec leur type', G.fichiers.nb === '3' && G.fichiers.lignes.some(l => /maquette-accueil\.pdf.*PDF/.test(l)) && G.fichiers.lignes.some(l => /charte\.txt.*source.*TXT/.test(l)), JSON.stringify(G.fichiers));
  check('Espace utilisé en bas', /utilisés dans le dossier du projet/.test(await page.$eval('.cx-espace', e => e.innerText)));
  check('Réglages, dossiers, harnais et CONTEXTE.md toujours là (repliés)', await page.$eval('#cx-reglages', d => !d.open && !!d.querySelector('#cx-text') && !!d.querySelector('#cx-harnais') && !!d.querySelector('#cx-dos-chemin')));
  await page.screenshot({ path: join(OUT, 'contexte.png') });
  await page.click('.cx-l[data-cx-ouvrir*="maquette-accueil.pdf"]'); await sleep(1200);
  check('Clic sur un fichier : l’aperçu s’ouvre', await page.$eval('#apercu', a => !a.hidden && /maquette-accueil\.pdf/.test(a.innerText)).catch(() => false));
  await page.goto(`${B}/#/p/${pid}/v/contexte`); await page.waitForSelector('.cx-g'); await sleep(500);
  await page.click('.cx-l[data-cx-aller="#cx-text"]'); await sleep(600);
  check('Clic sur CONTEXTE.md : les réglages s’ouvrent sur l’éditeur', await page.$eval('#cx-reglages', d => d.open) && await page.evaluate(() => document.activeElement?.id === 'cx-text'));
  await page.click('[data-cx-ajouter]'); await sleep(200);
  check('« + Ajouter du contexte » : fichier, dossier, consigne', (await page.$$eval('.cx-menu [data-cx-a]', l => l.map(b => b.dataset.cxA))).join() === 'fichier,dossier,consigne');
  await page.setInputFiles('[data-cx-fichier]', { name: 'notes-reunion.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes') }); await sleep(1500);
  check('Ajouter un fichier : il apparaît dans Fichiers', (await page.$$eval('.cx-g[data-cx-g="fichiers"] .cx-l', l => l.map(b => b.innerText))).some(t => /notes-reunion\.md/.test(t)));
  await page.click('.cx-g[data-cx-g="memoire"] > summary'); await sleep(300); await page.reload(); await page.waitForSelector('.cx-g'); await sleep(500);
  check('Repli d’un groupe gardé', !(await page.$eval('.cx-g[data-cx-g="memoire"]', d => d.open)));
  await page.setViewportSize({ width: 390, height: 800 }); await sleep(400);
  check('Téléphone : pas de défilement horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(OUT, 'contexte-telephone.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[contexte-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
