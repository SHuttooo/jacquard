// Suite 37 (01/12/2026, « le navigateur de Jacquard doit être comme Claude ») sur une COPIE isolée, vrai Chromium de session :
//  1. le navigateur s'ouvre DANS la colonne de droite, en panneau encadré aux coins arrondis (plus de carte flottante) ;
//  2. onglets, précédent / suivant / recharger, barre d'adresse ; nouvel onglet ; l'écran suit l'onglet choisi ;
//  3. curseur de l'agent visible ; cliquer dans la page sans avoir la main → invitation à prendre la main ;
//  4. compte Google tapé dans la barre : bloqué ; ARRÊT ; téléphone : plein écran.
// Captures dans test/resultats/navigateur-panneau/ (version d'essai à montrer à l’utilisateur).
// Usage : node test/ui/t37-navigateur-panneau.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'navigateur-panneau'); mkdirSync(OUT, { recursive: true });
const MOCK = 7993, PORT = 7994, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t37-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const JETON = 'jeton-banc-t37-' + Date.now();
const env = { ...process.env, JACQUARD_TEST_TOKEN: JETON, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

// Petit site local (le conteneur de test n'a pas Internet) : deux pages lisibles pour les captures.
const PAGES = {
  '/recettes': `<title>Recettes de saison</title><style>body{font:16px/1.55 Georgia,serif;margin:0;color:#222;background:#fbf8f2}header{background:#2f5d50;color:#fff;padding:18px 28px;font:600 20px system-ui}main{max-width:720px;margin:24px auto;padding:0 20px}article{background:#fff;border-radius:10px;padding:16px 20px;margin:0 0 14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}h2{margin:0 0 6px;font:600 18px system-ui}a{color:#2f5d50}</style>
    <header>Recettes de saison</header><main><p>Trois idées pour cette semaine, prêtes en 30 minutes.</p>
    <article><h2>Velouté de potimarron</h2><p>Potimarron, oignon, bouillon, crème. Mixer, poivrer, servir chaud.</p><a href="/potimarron">Voir la recette</a></article>
    <article><h2>Gratin de chou-fleur</h2><p>Béchamel légère, comté râpé, 25 minutes au four.</p><a href="/gratin">Voir la recette</a></article>
    <article><h2>Tarte fine aux pommes</h2><p>Pâte feuilletée, pommes en lamelles, beurre, sucre.</p><a href="/tarte">Voir la recette</a></article></main>`,
  '/meteo': `<title>Météo · Lyon</title><style>body{font:16px system-ui;margin:0;background:linear-gradient(#5b8fd6,#9cc3f0);color:#fff;min-height:100vh}main{padding:40px}h1{font-size:64px;margin:0}</style><main><p>Lyon, aujourd'hui</p><h1>7°</h1><p>Nuageux, éclaircies l'après-midi. Vent faible.</p></main>`,
};
const site = createServer((q, s) => { const h = PAGES[q.url] || `<title>${q.url.slice(1)}</title><body style="font:16px system-ui;padding:30px"><h1>${q.url.slice(1)}</h1><a href="/recettes">Retour</a>`; s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(h); });
await new Promise(r => site.listen(0, '127.0.0.1', r)); const SITE = `http://127.0.0.1:${site.address().port}`;

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const attendre = async (f, n = 40) => { for (let i = 0; i < n; i++) { const v = await f().catch(() => null); if (v) return v; await sleep(250); } return null; };
const adresse = async u => { await page.click('#nav-pane .np-adresse input'); await page.fill('#nav-pane .np-adresse input', u); await page.press('#nav-pane .np-adresse input', 'Enter'); };
const ongletActif = () => page.$eval('#nav-pane .np-tab.on .np-t', e => e.textContent).catch(() => '');
try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1600, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage(); page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html'); await api('/api/login', 'POST', LOGIN);
  const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${id}`, 'PATCH', { title: 'Idées de repas de la semaine' });
  await page.goto(`${B}/#/p/jacquard/t/${id}`); await page.reload(); await page.waitForSelector('#input'); await page.waitForSelector('#nav-direct-btn', { timeout: 8000 });

  // ---------- 1. Panneau fermé : dans la colonne de droite, encadré ----------
  await page.click('#nav-direct-btn'); await sleep(500);
  const g0 = await page.evaluate(() => { const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(), c = getComputedStyle(e); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), rad: c.borderTopLeftRadius, bord: c.borderTopWidth, pos: c.position }; };
    return { pane: r('#nav-pane'), main: r('#main'), right: r('#right'), dansDroite: !!document.querySelector('#right > #nav-pane'), flottant: !!document.getElementById('nav-direct'), w: innerWidth, h: innerHeight, defile: document.documentElement.scrollWidth > innerWidth }; });
  await page.screenshot({ path: join(OUT, '1-ferme.png') });
  check('Le navigateur s’ouvre dans la colonne de droite (plus de carte flottante)', g0.dansDroite && !g0.flottant && g0.pane && g0.pane.pos !== 'fixed', JSON.stringify(g0));
  check('… en panneau encadré aux coins arrondis, à droite du chat, avec une marge', g0.pane && parseFloat(g0.pane.rad) >= 10 && parseFloat(g0.pane.bord) >= 1 && g0.pane.l >= g0.main.r && g0.w - g0.pane.r >= 8 && g0.pane.t >= 8 && !g0.defile, JSON.stringify(g0));
  check('… assez large pour une vraie page (≥ 460 px), le chat garde de la place (≥ 380 px)', g0.pane?.w >= 460 && g0.main?.r - g0.main?.l >= 380, JSON.stringify(g0));
  check('Fermé : bouton « Ouvrir pour ce fil » et les règles (rien envoyé sans toi, Google par les connecteurs)', await page.$eval('#nav-pane .np-vide', e => /Ouvrir pour ce fil/.test(e.innerText) && /connecteurs/.test(e.innerText) && /sans ton clic/.test(e.innerText)).catch(() => false));

  // ---------- 2. Ouvrir, naviguer, onglets ----------
  await page.click('#nav-pane .np-ouvrir');
  const img = await attendre(() => page.$eval('#nav-pane .np-ecran img', e => !e.hidden && e.naturalWidth > 0), 60);
  check('Session ouverte : l’écran en direct s’affiche dans le panneau', !!img, log.slice(-300));
  await adresse(SITE.replace('http://', '') + '/recettes');
  const t1 = await attendre(async () => /Recettes/.test(await ongletActif()) && await ongletActif());
  check('Barre d’adresse (sans « http:// ») : la page s’ouvre, l’onglet prend son titre', !!t1, await ongletActif());
  const ecranW = await page.$eval('#nav-pane .np-ecran', e => e.clientWidth);
  const largeurPage = await attendre(async () => { const t = await page.evaluate(() => fetch('/api/controle/onglets').then(r => r.json())); return t; });
  await sleep(800);
  const nat = await page.$eval('#nav-pane .np-ecran img', e => e.naturalWidth);
  check('La page a la largeur du panneau (comme un navigateur ancré à droite)', Math.abs(nat - ecranW) <= 24, `image ${nat} px / panneau ${ecranW} px ${JSON.stringify(largeurPage).slice(0, 80)}`);
  await page.screenshot({ path: join(OUT, '2-page.png') });
  await adresse(`${SITE}/potimarron`);
  await attendre(async () => /potimarron/.test(await ongletActif()));
  const retourActif = await attendre(() => page.$eval('#nav-pane [data-nav=retour]', b => !b.disabled));
  await page.click('#nav-pane [data-nav=retour]');
  const t2 = await attendre(async () => /Recettes/.test(await ongletActif()));
  const avancerActif = await attendre(() => page.$eval('#nav-pane [data-nav=avancer]', b => !b.disabled));
  check('Précédent : revient à la page d’avant ; « suivant » devient possible', !!retourActif && !!t2 && !!avancerActif);
  await page.click('#nav-pane .np-nouvel'); await sleep(600);
  await adresse(`${SITE}/meteo`);
  const n2 = await attendre(async () => (await page.$$('#nav-pane .np-tab[data-onglet]')).length === 2 && /Météo/.test(await ongletActif()));
  check('Nouvel onglet : deux onglets, le nouveau est affiché', !!n2, await ongletActif());
  await page.screenshot({ path: join(OUT, '3-deux-onglets.png') });
  await page.click('#nav-pane .np-tab:not(.on)');
  const t3 = await attendre(async () => /Recettes/.test(await ongletActif()));
  const urlBarre = await page.$eval('#nav-pane .np-adresse input', i => i.value);
  check('Clic sur l’autre onglet : l’écran et la barre d’adresse le suivent', !!t3 && /\/recettes$/.test(urlBarre), urlBarre);

  // ---------- 2 bis. Outils de l'agent par la VRAIE route (essai du 01/12 : HTTP 503, outil jamais branché) ----------
  const agent = (outil, b = {}) => fetch(`${B}/api/agent/${outil}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify({ ...b, _project: 'jacquard', _thread: id }) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  const av = await agent('navigateur_voir');
  check('navigateur_voir de l’agent du fil : la page ouverte (plus de 503)', av.status === 200 && /recettes/.test(av.j.url || '') && /Velouté/.test(av.j.texte || ''), JSON.stringify(av).slice(0, 300));
  const aa = await agent('navigateur_aller', { url: `${SITE}/gratin` });
  check('navigateur_aller de l’agent : la page change dans le panneau', aa.status === 200 && /gratin/.test(aa.j.url || '') && !!(await attendre(async () => /gratin/.test(await ongletActif()))), JSON.stringify(aa).slice(0, 300));
  await page.click('#nav-pane [data-nav=retour]'); await attendre(async () => /Recettes/.test(await ongletActif()));

  // ---------- 3. L'agent agit : curseur visible ; l’utilisateur ne clique pas sans prendre la main ----------
  const pages = await (await fetch('http://127.0.0.1:9333/json/list')).json().catch(() => []);
  const suivie = pages.find(p => p.type === 'page' && /recettes/.test(p.url));
  if (suivie) {
    const ws = new WebSocket(suivie.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
    let n = 0; const tx = (method, params) => ws.send(JSON.stringify({ id: ++n, method, params }));
    for (const [x, y] of [[120, 200], [200, 260], [300, 330], [360, 360]]) { tx('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await sleep(160); }
    tx('Input.dispatchMouseEvent', { type: 'mousePressed', x: 360, y: 360, button: 'left', clickCount: 1 }); tx('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 360, y: 360, button: 'left', clickCount: 1 });
    await sleep(500);
    const cur = await page.$eval('#nav-pane .np-curseur', e => !e.hidden && parseFloat(e.style.left) > 0);
    const pied = await page.$eval('#nav-pane .np-etat', e => e.textContent);
    await page.screenshot({ path: join(OUT, '4-agent-agit.png') });
    check('L’agent agit : son curseur est visible sur l’écran, le pied dit « L’agent agit »', cur && /L’agent agit/.test(pied), pied);
    ws.close();
  } else check('Onglet de l’agent trouvé par CDP', false, JSON.stringify(pages).slice(0, 300));
  await page.click('#nav-pane .np-ecran img', { position: { x: 200, y: 200 } });
  const voile = await page.$eval('#nav-pane .np-voile', e => !e.hidden);
  await page.screenshot({ path: join(OUT, '5-prendre-la-main.png') });
  check('Clic dans la page sans avoir la main : invitation « Prendre la main » (rien n’est cliqué)', voile);
  await page.click('#nav-pane .np-barre .np-main');
  const main = await attendre(() => page.$eval('#nav-pane', e => e.classList.contains('main')));
  await page.screenshot({ path: join(OUT, '6-main.png') });
  check('Prendre la main : cadre vert, le pied le dit', !!main && /Tu as la main/.test(await page.$eval('#nav-pane .np-etat', e => e.textContent)));
  await page.click('#nav-pane .np-barre .np-main'); await attendre(() => page.$eval('#nav-pane', e => !e.classList.contains('main')));

  // ---------- 4. Google bloqué, téléphone, arrêt ----------
  const avant = await page.$eval('#nav-pane .np-adresse input', i => i.value);
  await adresse('accounts.google.com');
  const toast = await attendre(() => page.$eval('#toasts', e => /bloqué/.test(e.innerText) && e.innerText));
  await page.screenshot({ path: join(OUT, '7-google-bloque.png') });
  await sleep(800);
  check('accounts.google.com tapé dans la barre : bloqué, message clair, la page ne change pas', !!toast && /connecteurs/.test(toast) && /recettes/.test(await page.evaluate(() => fetch('/api/controle/onglets').then(r => r.json()).then(o => o.onglets.find(x => x.suivi)?.url || ''))), `${toast} | ${avant}`);
  await page.setViewportSize({ width: 1180, height: 900 }); await sleep(600);
  const g1 = await page.evaluate(() => { const b = document.querySelector('#nav-pane').getBoundingClientRect(), m = document.querySelector('#main').getBoundingClientRect(); return { pane: Math.round(b.width), chat: Math.round(m.width), defile: document.documentElement.scrollWidth > innerWidth }; });
  await page.screenshot({ path: join(OUT, '8-fenetre-1180.png') });
  check('Fenêtre 1180 px : chat ≥ 380 px, navigateur ≥ 420 px, sans défilement horizontal', g1.chat >= 380 && g1.pane >= 420 && !g1.defile, JSON.stringify(g1));
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(700);
  // En changeant de largeur, les tiroirs se referment (règle de l'appli) : on rouvre par le bouton, comme au téléphone.
  if (await page.$eval('#right', e => getComputedStyle(e).display === 'none')) { await page.click('#nav-direct-btn'); await sleep(600); }
  const g2 = await page.evaluate(() => { const b = document.querySelector('#nav-pane').getBoundingClientRect(); return { l: Math.round(b.left), w: Math.round(b.width), vis: getComputedStyle(document.querySelector('#right')).display }; });
  await page.screenshot({ path: join(OUT, '9-telephone.png') });
  check('Téléphone : le navigateur prend tout l’écran', g2.vis !== 'none' && g2.l <= 1 && g2.w >= 385, JSON.stringify(g2));
  await page.setViewportSize({ width: 1600, height: 950 }); await sleep(600);
  if (!(await page.$eval('body', b => b.classList.contains('nav-on')))) await page.click('#nav-direct-btn');
  await page.click('#nav-pane .np-arret');
  const ferme = await attendre(() => page.$eval('#nav-pane', e => e.classList.contains('ferme')));
  const etat = (await api('/api/controle')).j;
  check('ARRÊT : session fermée, le panneau revient à l’état fermé', !!ferme && !etat.ouverte, JSON.stringify(etat));
  await page.click('#nav-pane .np-cacher'); await sleep(300);
  check('Replier : la colonne de droite revient à l’Activité', await page.evaluate(() => !document.body.classList.contains('nav-on') && getComputedStyle(document.querySelector('#right-body')).display !== 'none'));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack + ' | ' + log.slice(-300)); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  try { await api('/api/controle/arreter', 'POST', {}); } catch {}
  await br?.close().catch(() => {}); await arreter(); mock.close(); site.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[navigateur-panneau-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
