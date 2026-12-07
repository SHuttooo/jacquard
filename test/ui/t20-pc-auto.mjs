// Suite 20 (30/11) : association AUTOMATIQUE du PC et Réglages généraux › PC, dans un vrai navigateur (Chromium de
// l'image) qui se présente comme l'appli de bureau (navigateur Electron + window.jacquardDesktop simulé, comme l'appli
// installée aujourd'hui), sur une COPIE isolée de Jacquard. Vérifie : la question « Autoriser Jacquard à lancer des commandes
// sur ce PC ? » arrive seule au démarrage, un « Oui » suffit (aucune phrase), le jeton remis à l'appli marche ; « PC »
// dans les Réglages généraux (état, dernier contact, Dissocier / Associer) ; « Non, ne plus demander » est retenu ; un
// téléphone ne voit jamais la question et ne peut pas associer ; LM Studio éteint en GRIS « éteint (normal) » avec le
// geste pour l'allumer, Ollama (optionnel, éteint) masqué. Captures : test/resultats/pc-auto/.
// Usage : node test/ui/t20-pc-auto.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'pc-auto'); mkdirSync(OUT, { recursive: true });
const PORT = 7994, ETEINT = 7995, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const UA_APPLI = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Jacquard/0.1.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';
const UA_TEL = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-pc-auto-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
// LM Studio et Ollama ÉTEINTS (rien n'écoute sur ces ports) ; les abonnements coupés (aucune sonde de CLI).
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${ETEINT}/v1`, demarrage: '' }, ollama: { url: `http://127.0.0.1:${ETEINT + 1}/v1` }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(run, 'google'), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

// L'appli de bureau installée (preload actuel) : associerPC(jeton) garde le jeton, etatPC() dit si ce PC en a un.
const APPLI_SIMULEE = () => {
  const lire = () => { try { return localStorage.getItem('__jetonPC'); } catch { return null; } };
  window.jacquardDesktop = {
    associerPC: async j => { localStorage.setItem('__jetonPC', j); return true; },
    etatPC: async () => ({ actif: !!lire(), dernier: null, erreur: null, associe: !!lire(), racine: 'C:\\Users\\Camille\\Documents\\Projets', capacites: ['analyse', 'langages', 'arret', 'partiel'] }),
    badge: () => {}, onDictee: () => () => {}, transcrire: async () => '', version: '45.5.0',
  };
};

let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
const api = (p, chemin, { method = 'GET', body, headers = {} } = {}) => p.evaluate(async ([c, m, b, h]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body, headers]);
const texte = sel => page.$eval(sel, e => e.innerText).catch(() => '');
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', userAgent: UA_APPLI });
  await ctx.addInitScript(APPLI_SIMULEE);
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api(page, '/api/login', { method: 'POST', body: LOGIN }); // connexion DANS l'appli (navigateur Electron)

  // (1) Démarrage de l'appli : la question arrive seule, un « Oui » suffit.
  await page.goto(B + '/');
  const boite = await page.waitForSelector('.boite-pc', { timeout: 15000 }).catch(() => null);
  check('Démarrage de l’appli du PC non associé : la question arrive seule', !!boite && /Autoriser Jacquard à lancer des commandes sur ce PC/.test(await texte('.boite-pc')) && /Chaque commande te sera demandée/.test(await texte('.boite-pc')));
  check('Ni phrase à retaper ni champ de saisie dans la question', !(await page.$('.boite-pc input')));
  await cap('1-question-au-demarrage');
  await page.click('.boite-pc [data-pc="oui"]');
  await page.waitForFunction(() => !!localStorage.getItem('__jetonPC'), null, { timeout: 10000 }).catch(() => {});
  const jeton = await page.evaluate(() => localStorage.getItem('__jetonPC'));
  check('« Oui » : l’appli reçoit son jeton, sans phrase', /^[\w-]{30,}$/.test(jeton || ''), jeton);
  check('… et aucune demande de phrase ne s’est affichée', !(await page.$('#boite input[type=password], .phrase-confiance')));
  let r = await fetch(B + '/api/pc/travail', { headers: { 'x-pc-jeton': jeton || 'x', 'x-pc-capacites': 'analyse,langages,arret,partiel' } });
  check('Ce jeton est reconnu par Jacquard (l’exécuteur du PC sondera toutes les 15 s)', r.status === 200);
  await sleep(300);

  // (2) Réglages généraux › PC.
  await page.goto(B + '/#/reglages/pc'); await page.waitForSelector('#pc-etat', { timeout: 15000 });
  const menu = await page.$$eval('#modal .reg-menu button', l => l.map(b => b.innerText.trim()));
  check('« PC » figure dans les Réglages généraux', menu.includes('PC') && menu.includes('Général') && menu.includes('Modèles'), menu.join(' | '));
  let etat = await texte('#pc-etat');
  check('État : PC associé et en ligne, dernier contact', /PC associé et en ligne/.test(etat) && /dernier contact/.test(etat), etat);
  check('Bouton Dissocier', !!(await page.$('#pc-off')));
  await cap('2-reglages-generaux-pc');
  await page.click('#pc-off'); await page.click('#boite [data-oui]'); await sleep(800);
  etat = await texte('#pc-etat');
  check('Dissocier : « aucun PC associé », bouton « Associer ce PC »', /aucun PC associé/.test(etat) && !!(await page.$('#pc-on')), etat);
  r = await fetch(B + '/api/pc/travail', { headers: { 'x-pc-jeton': jeton || 'x' } });
  check('Après dissociation, l’ancien jeton est refusé', r.status === 403);
  await page.click('#pc-on'); await page.waitForSelector('.boite-pc', { timeout: 5000 });
  await page.click('.boite-pc [data-pc="oui"]'); await sleep(3800);
  etat = await texte('#pc-etat');
  check('« Associer ce PC » (Réglages) : un « Oui », associé de nouveau', /PC associé/.test(etat) && (await page.evaluate(() => localStorage.getItem('__jetonPC'))) !== jeton, etat);
  await cap('3-reassocie');

  // (3) « Non, ne plus demander » est retenu.
  await page.click('#pc-off'); await page.click('#boite [data-oui]'); await sleep(500);
  await page.evaluate(() => localStorage.removeItem('__jetonPC'));
  await page.goto(B + '/'); await page.reload();
  await page.waitForSelector('.boite-pc', { timeout: 15000 });
  await page.click('.boite-pc [data-pc="non"]'); await sleep(500);
  await page.reload(); await sleep(5000);
  check('« Non, ne plus demander » : plus de question au démarrage suivant', !(await page.$('.boite-pc')));
  check('… et toujours aucun PC associé', (await api(page, '/api/pc')).j.associe === false);

  // (4) Modèles locaux éteints : gris, « éteint (normal) », geste ; Ollama masqué.
  await page.goto(B + '/#/reglages/general');
  await page.waitForFunction(() => /éteint \(normal\)/.test(document.querySelector('[data-four="lmstudio"]')?.innerText || ''), null, { timeout: 20000 }).catch(() => {});
  const lm = await texte('[data-four="lmstudio"]');
  check('Général : LM Studio éteint → « éteint (normal) » avec le geste pour l’allumer', /éteint \(normal\)/.test(lm) && /Start Server|lms server start/.test(lm) && !/injoignable/.test(lm), lm);
  const couleurs = await page.evaluate(() => { const pt = document.querySelector('[data-four="lmstudio"] .four-pt'); const t = document.createElement('span'); t.style.color = 'var(--bad)'; document.body.append(t); const rouge = getComputedStyle(t).color; t.remove(); return { pt: pt ? getComputedStyle(pt).backgroundColor : null, rouge, classe: pt?.className }; });
  check('… point GRIS, pas rouge', couleurs.pt && couleurs.pt !== couleurs.rouge && /eteint/.test(couleurs.classe), JSON.stringify(couleurs));
  check('Ollama (optionnel, éteint) masqué', !(await page.$('[data-four="ollama"]')) && !/Ollama/.test(await texte('#reg-b')));
  await cap('4-general-locaux-gris');
  await page.click('#modal .reg-menu [data-sec="modeles"]'); await page.waitForSelector('#four-locaux', { timeout: 10000 }).catch(() => {});
  const ml = await texte('#four-locaux');
  check('Modèles : LM Studio « éteint (normal) » en gris, Ollama absent', /éteint \(normal\)/.test(ml) && !!(await page.$('#four-locaux .four-pt.eteint')) && !/Ollama/.test(ml) && !(await page.$('#four-locaux .four-pt.bad')), ml);
  await cap('5-modeles-locaux-gris');
  await page.keyboard.press('Escape');

  // (5) Téléphone : pas de question, pas d'association possible.
  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', userAgent: UA_TEL, isMobile: true, hasTouch: true });
  const tel = await tctx.newPage(); tel.on('pageerror', e => erreurs.push('téléphone : ' + e.message));
  await tel.goto(B + '/offline.html'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.goto(B + '/'); await sleep(4500);
  check('Téléphone : jamais de question d’association', !(await tel.$('.boite-pc')));
  r = await api(tel, '/api/pc/associer-appli', { method: 'POST', headers: { 'x-jacquard-appli': 'bureau' }, body: { empreinte: 'c'.repeat(64) } });
  check('Téléphone : association refusée par le serveur', r.status === 403, JSON.stringify(r));
  await tel.goto(B + '/#/reglages/pc'); await tel.waitForSelector('#pc-etat', { timeout: 15000 }).catch(() => {});
  check('Téléphone : Réglages › PC explique d’ouvrir l’appli du PC', /Ouvre l’appli Jacquard sur ton PC/.test(await tel.$eval('#reg-b', e => e.innerText).catch(() => '')));
  await tel.screenshot({ path: join(OUT, '6-telephone-pc.png') });

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt20-pc-auto : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
