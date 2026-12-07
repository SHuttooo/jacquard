// Suite 37 (01/12/2026) : brouillon de gros projet, sur une COPIE isolée de Jacquard, avec captures.
//  1. l'agent écrit un brouillon (outil « brouillon », route /api/agent/brouillon) : une carte cliquable dans le fil ;
//  2. la carte ouvre le panneau Brouillon dans la colonne de droite : onglets Plan, Carte mentale, Blocs, Dessin, brouillon.md ;
//  3. une retouche (état d'un bloc) est enregistrée et comptée « retouche depuis sa dernière lecture » ;
//  4. Dessin : Excalidraw servi par Jacquard (aucun CDN), « Jacquard pose le brouillon », dessin gardé avec le fil ;
//  5. « Faire relire » envoie un message avec les retouches ; « Valider » fait du brouillon le plan du fil ;
//  6. retour au panneau d'activité (ligne « Brouillon du fil »), et au téléphone : tiroir plein écran avec « Fil ».
// Usage : node test/ui/t37-brouillon.mjs [dossier du code]   (node_modules doit contenir @excalidraw/excalidraw, react, react-dom)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'brouillon'); mkdirSync(OUT, { recursive: true });
const MOCK = 7997, PORT = 7998, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-t37';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t37-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: JETON, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
const trouverBase = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { const r = trouverBase(p); if (r) return r; } else if (e.name === 'jacquard.db') return p; } return null; };

const BROUILLON = `# Refaire la messagerie de Jacquard
> But : lire et trier Gmail perso et pro dans Jacquard, répondre par brouillons validés, puis ajouter Discord.

## Lire Gmail perso et pro {#lire décidé}
Pourquoi : c'est la base : sans lecture, rien à trier ni à résumer.

### Brancher le compte pro {#pro décidé}
Pourquoi : seul le perso est branché aujourd'hui.

## Trier et résumer chaque matin {#tri à trancher}
Pourquoi : tu veux voir l'essentiel en 2 minutes.
Dépend de : #lire
> Jacquard : résumé dans le fil du matin ou dans une vue à part ? Je conseille le fil.

## Répondre par brouillons validés {#repondre décidé}
Pourquoi : jamais d'envoi sans ton accord explicite.
Dépend de : #lire

## Ajouter Discord {#discord à trancher}
Pourquoi : seul un bot est autorisé.
Dépend de : #repondre
> Jacquard : un bot en lecture seule d'abord ?

## Archiver toutes les conversations {#archive idée}
Pourquoi : la base de vie doit garder chaque échange.
Dépend de : #lire, #discord
`;
const NB = 6;

const mock = await fauxModele(MOCK);
let br, page, A;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const agent = async (outil, corps) => { const r = await fetch(`${B}/api/agent/${outil}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify({ _project: 'jacquard', _thread: A, ...corps }) }); return { status: r.status, j: await r.json().catch(() => ({})) }; };
const messagesUser = () => page.$$eval('#view .m-user', l => l.map(x => x.innerText));

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const externes = [];
  page.on('request', r => { const u = r.url(); if (!u.startsWith(B) && !u.startsWith('data:') && !u.startsWith('blob:')) externes.push(u); });
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Refaire la messagerie' });

  // ---------- 1. L'agent propose un brouillon ----------
  const base = trouverBase(DATA);
  const db = new DatabaseSync(base);
  db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('t37-1', ?, 'user', 'proprio', 'Refais la messagerie de Jacquard.', ?)`).run(A, new Date(Date.now() - 60e3).toISOString());
  let r = await agent('brouillon', { action: 'ecrire', md: BROUILLON });
  check('Outil « brouillon » : écriture acceptée', r.status === 200 && /6 blocs · 2 à trancher/.test(r.j.resume || ''), JSON.stringify(r));
  db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('t37-2', ?, 'assistant', 'claude', 'C’est un gros projet : je te propose un brouillon. 2 points à trancher, avec ma recommandation en commentaire.', ?)`).run(A, new Date(Date.now() + 1000).toISOString());
  db.close();
  r = await agent('brouillon', { action: 'lire' });
  check('Outil « brouillon » : lecture (aucune retouche)', r.status === 200 && r.j.existe && r.j.changements.length === 0, JSON.stringify(r).slice(0, 300));

  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(2000);
  const carte = await page.$eval('#view .bro-lien', e => e.innerText).catch(() => '');
  check('Fil : carte cliquable du brouillon (titre, blocs, à trancher)', /Refaire la messagerie de Jacquard/.test(carte) && /6 blocs · 2 à trancher/.test(carte), carte);
  const ordre = await page.evaluate(() => { const c = [...document.querySelector('#view .conv').children]; const i = c.findIndex(x => x.querySelector?.('.bro-lien') || x.matches?.('.bro-lien')); const a = c.findIndex(x => /gros projet/.test(x.innerText || '')); return { i, a }; });
  check('Fil : la carte suit la réponse de l’agent qui l’a proposé', ordre.i > ordre.a && ordre.a >= 0, JSON.stringify(ordre));
  await page.screenshot({ path: join(OUT, '1-carte-fil.png') });

  // ---------- 2. Panneau Brouillon ----------
  await page.click('#view .bro-lien'); await page.waitForSelector('#right .bro', { timeout: 5000 }); await sleep(600);
  const p = await page.evaluate(() => ({ onglets: [...document.querySelectorAll('#right .bro-onglet')].map(o => o.innerText), titre: document.querySelector('#right .bro-titre')?.innerText, lignes: document.querySelectorAll('#right .bro-ligne-b').length, large: document.getElementById('right').getBoundingClientRect().width, entete: document.querySelector('#right .right-titre')?.textContent }));
  check('Panneau : cinq onglets (Plan, Carte mentale, Blocs, Dessin, brouillon.md)', p.onglets.join('|') === 'Plan|Carte mentale|Blocs|Dessin|brouillon.md', p.onglets.join('|'));
  check('Panneau : titre et 6 lignes dans le Plan', p.titre === 'Refaire la messagerie de Jacquard' && p.lignes === NB, JSON.stringify(p));
  check('Panneau : colonne fixe élargie (≥ 420 px), en-tête « Brouillon »', p.large >= 420 && p.entete === 'Brouillon', JSON.stringify(p));
  await page.$('#right').then(x => x?.screenshot({ path: join(OUT, '2-plan.png') }));

  // ---------- 3. Une retouche ----------
  await page.click('#right .bro-ligne-b[data-id="tri"] .bro-etat'); await sleep(1500);
  r = await api(`/api/fils/${A}/brouillon`);
  check('Retouche : état changé et enregistré dans brouillon.md', r.j.brouillon?.blocs.find(b => b.id === 'tri')?.etat === 'idee' && r.j.changements.length === 1, JSON.stringify(r.j.changements));
  const resumeChg = await page.$eval('#bro-chg-r', e => e.innerText).catch(() => '');
  check('Retouche : « 1 retouche depuis sa dernière lecture »', /1 retouche depuis sa dernière lecture/.test(resumeChg), resumeChg);

  // ---------- Carte mentale, Blocs, brouillon.md ----------
  await page.click('#right .bro-onglet[data-vue="carte"]'); await sleep(400);
  check('Carte mentale : un nœud par bloc', await page.$$eval('#right .bro-noeud', l => l.length) === NB + 1);
  await page.click('#right .bro-onglet[data-vue="blocs"]'); await sleep(500);
  const blocs = await page.$$eval('#right .bro-bloc', l => l.length), fl = await page.$$eval('#right .bro-fleches path[marker-end]', l => l.length);
  check('Blocs : 6 blocs et les flèches de dépendance', blocs === NB && fl === 5, `${blocs} blocs, ${fl} flèches`);
  await page.$('#right').then(x => x?.screenshot({ path: join(OUT, '3-blocs.png') }));
  await page.click('#right .bro-onglet[data-vue="texte"]'); await sleep(300);
  const src = await page.$eval('#right .bro-source', t => t.value).catch(() => '');
  check('brouillon.md : le texte brut', /## Trier et résumer chaque matin \{#tri idée/.test(src), src.slice(0, 200));

  // ---------- 4. Dessin (Excalidraw local) ----------
  await page.click('#right .bro-onglet[data-vue="dessin"]');
  const charge = await page.waitForSelector('#right .excalidraw', { timeout: 30000 }).then(() => true).catch(() => false);
  check('Dessin : Excalidraw chargé depuis Jacquard', charge, log.slice(-300));
  await sleep(2500);
  const dessin = await page.evaluate(() => ({ theme: document.querySelector('#right .excalidraw')?.classList.contains('theme--dark'), bouton: !document.querySelector('#right .bro-outils button')?.disabled }));
  check('Dessin : thème sombre, « Jacquard pose le brouillon » disponible', dessin.theme && dessin.bouton, JSON.stringify(dessin));
  await page.$('#right').then(x => x?.screenshot({ path: join(OUT, '4-dessin.png') }));
  r = await api(`/api/fils/${A}/brouillon/dessin`);
  check('Dessin : posé et gardé avec le fil (blocs + flèches)', Array.isArray(r.j.elements) && r.j.elements.filter(e => e.type === 'rectangle').length === NB && r.j.elements.some(e => e.type === 'arrow'), JSON.stringify(r.j).slice(0, 200));
  check('Aucune ressource hors de Jacquard (pas de CDN)', !externes.length, externes.join(' '));

  // ---------- 5. Faire relire, Valider ----------
  await page.click('#bro-relire'); await sleep(2500);
  let u = await messagesUser();
  check('Faire relire : message à Jacquard avec la retouche', u.some(t => /Relis mon brouillon/.test(t) && /à trancher → idée/.test(t)), u.slice(-2).join(' ¦ '));
  await sleep(3000);
  await page.click('#bro-valider'); await sleep(3000);
  u = await messagesUser();
  check('Valider : message « Je valide le brouillon »', u.some(t => /Je valide le brouillon/.test(t)), u.slice(-2).join(' ¦ '));
  const plan = await page.$$eval('#view .plan-fil .pf-i', l => l.map(x => x.innerText)).catch(() => []);
  r = await api(`/api/threads/${A}?vu=0`);
  check('Valider : le brouillon devient le plan du fil (ordre des dépendances)', r.j.plan?.items?.length === NB && r.j.plan.source === 'brouillon' && /^1 Lire Gmail/.test(r.j.plan.items[0].texte), JSON.stringify(r.j.plan?.items?.map(i => i.texte)));
  check('Valider : plan affiché dans le fil', plan.length >= 1, plan.join(' | '));
  await page.screenshot({ path: join(OUT, '5-valide.png') });

  // ---------- 6. Retour à l'activité, puis téléphone ----------
  await page.click('#right .bro-barre button'); await sleep(500);
  const act = await page.evaluate(() => ({ bro: !!document.querySelector('#right .bro'), ligne: document.querySelector('#right .bro-ligne')?.innerText || '' }));
  check('« ← Activité » : retour au panneau, ligne « Brouillon du fil »', !act.bro && /Brouillon du fil/.test(act.ligne), JSON.stringify(act));
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(600);
  await page.$eval('#view .bro-lien', e => e.scrollIntoView({ block: 'center' })); await page.click('#view .bro-lien'); await sleep(800);
  const tel = await page.evaluate(() => { const r = document.getElementById('right').getBoundingClientRect(); const f = document.querySelector('#right .bro-tel'); return { ouvert: document.body.classList.contains('right-open'), plein: r.width >= 380, fil: !!f && getComputedStyle(f).display !== 'none', defil: document.documentElement.scrollWidth <= innerWidth + 1 }; });
  check('Téléphone : brouillon en plein écran, bouton « Fil »', tel.ouvert && tel.plein && tel.fil && tel.defil, JSON.stringify(tel));
  await page.screenshot({ path: join(OUT, '6-telephone.png') });
  await page.click('#right .bro-tel'); await sleep(500);
  check('Téléphone : « Fil » ramène à la conversation', await page.evaluate(() => !document.body.classList.contains('right-open')));

  check('Aucune erreur dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Banc sans exception', false, e.stack || e.message);
} finally {
  await br?.close().catch(() => {});
  await arreter();
  mock.close?.();
}
const ko = res.filter(x => !x.ok).length;
console.log(`\n${res.length - ko} OK, ${ko} échec(s) — captures : ${OUT}`);
process.exit(ko ? 1 : 0);
