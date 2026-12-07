// Suite 35 (01/12/2026) : galerie « Livrables » et pages interactives, dans un vrai navigateur (Chromium de l'image),
// sur une COPIE isolée de Jacquard (faux modèle, base à part). Vérifie : bouton « Livrables » dans la barre, cartes de tous
// les projets (jamais d'un projet sensible), filtres par type et recherche, clic = aperçu à côté, page interactive
// exécutée dans le cadre isolé (son script tourne, aucun réseau), téléphone 390 px sans débordement, aucune erreur JS.
// Captures : test/resultats/livrables/. Usage : node test/ui/t35-livrables.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'livrables'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-livrables-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'modeles']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const data = join(run, 'data');
const TOKEN = 'jeton-de-test-livrables-0123456789abcdef';
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: TOKEN }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);

const PAGE = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quiz</title>
<style>:root{--fond:#f6f7f9;--texte:#1d2129;--accent:#1f4e79}@media (prefers-color-scheme:dark){:root{--fond:#12151b;--texte:#e8ebf0;--accent:#7fa2ff}}body{background:var(--fond);color:var(--texte);font:16px system-ui;margin:0;padding:16px}button{background:var(--accent);color:#fff;border:0;border-radius:6px;padding:8px 14px}</style></head>
<body><h1>Quiz robotique</h1><p id="score">Score : 0</p><button id="b">Bonne réponse</button>
<script>let s=0;document.getElementById('score').textContent='Score : 0 (script lancé)';document.getElementById('b').onclick=()=>{s++;document.getElementById('score').textContent='Score : '+s};
try{fetch('https://exemple.invalid/fuite').catch(()=>{document.body.dataset.reseau='bloque'})}catch(e){document.body.dataset.reseau='bloque'}</script></body></html>`;

async function remplir() {
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(data, 'jacquard.db'));
  const R = db.raw;
  R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const proj = (name, dossier, o = {}) => { const p = db.createProject({ name, parent_id: 'jacquard', sensible: !!o.sensible }); R.prepare(`UPDATE projects SET owner_id = 'proprio', dossier = ? WHERE id = ?`).run(dossier, p.id); return p; };
  const dA = join(run, 'robotique'), dB = join(run, 'budget'), dS = join(run, 'sante');
  for (const d of [dA, join(dA, 'livrables'), dB, dS]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dA, 'livrables', 'quiz.page.html'), PAGE);
  writeFileSync(join(dA, 'rapport.docx'), 'pas un vrai docx');
  // Mini-appli qui utilise le pont : thème de Jacquard, état gardé, message dans le fil.
  writeFileSync(join(dA, 'livrables', 'appli.page.html'), `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Appli</title>
<style>:root{--fond:var(--j-fond,#ffffff);--texte:var(--j-texte,#111111)}body{background:var(--fond);color:var(--texte);font:16px system-ui;margin:0;padding:16px}</style></head>
<body><h1>Brouillon</h1><p id="etat">aucun état</p><button id="garder">Garder</button><button id="relire">Faire relire par Jacquard</button>
<script>
const p=document.getElementById('etat');
(async()=>{ if(!window.jacquard) return; const e=await jacquard.etat.lire(); if(e) p.textContent='état : '+JSON.stringify(e); })();
document.getElementById('garder').onclick=async()=>{ const r=await jacquard.etat.ecrire({ blocs: ['Lire Gmail', 'Trier'], coche: 1 }); p.textContent='gardé '+r.taille; };
document.getElementById('relire').onclick=async()=>{ try { await jacquard.envoyer('Relis le brouillon et propose la suite'); p.textContent='envoyé'; } catch(e) { p.textContent='refusé : '+e.message; } };
</script></body></html>`);
  writeFileSync(join(dA, 'index.html'), '<p>code</p>');
  writeFileSync(join(dB, 'budget.xlsx'), 'pas un vrai xlsx');
  writeFileSync(join(dS, 'analyses.pdf'), '%PDF-1.4');
  const pA = proj('Cours robotique', dA); proj('Budget', dB); proj('Santé', dS, { sensible: true });
  // Un fil du projet où l'agent montre sa page DANS son message.
  const t = db.createThread({ project_id: pA.id, title: 'Quiz', kind: 'fil' });
  db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: 'Fais-moi un quiz.' });
  db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: 'Le voici :\n\n![Quiz de robotique](livrables/quiz.page.html)\n\nRappel : $E = mc^2$ et\n\n$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$' });
  return { pid: pA.id, tid: t.id, dossier: dA };
}

let br, page; const erreurs = [];
let mock;
try {
  mock = await fauxModele(MOCK);
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg');
  const anon = await api(page, '/api/livrables');
  check('Route /api/livrables : refusée sans session', anon.status === 401 || anon.status === 403, anon.status);
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  const fil = await remplir();

  await page.goto(B + '/');
  await page.waitForSelector('.side-nav [data-nav="livrables"]', { timeout: 20000 });
  check('Bouton « Livrables » dans la barre de gauche', await page.isVisible('.side-nav [data-nav="livrables"]'));
  await page.click('.side-nav [data-nav="livrables"]');
  await page.waitForSelector('#lvp-liste .lvp-c', { timeout: 15000 });
  await sleep(300);
  const noms = await page.$$eval('#lvp-liste .lvp-c b', l => l.map(x => x.textContent));
  check('Cartes de tous les projets (page, document, classeur), titre de la page sans « .page.html »', noms.length === 4 && noms.includes('quiz') && noms.includes('appli') && noms.includes('rapport.docx') && noms.includes('budget.xlsx'), noms.join(', '));
  check('Jamais un fichier d’un projet sensible, ni un index.html de code', !noms.some(n => /analyses|index/.test(n)), noms.join(', '));
  check('Fil d’Ariane « Livrables »', /Livrables/.test(await page.textContent('#crumbs')));
  await page.screenshot({ path: join(OUT, '1-galerie.png') });

  await page.click('[data-lv-type="page"]'); await sleep(500);
  check('Filtre « Pages » : seulement les pages', (await page.$$('#lvp-liste .lvp-c')).length === 2);
  await page.click('[data-lv-type=""]'); await sleep(400);
  await page.fill('#lvp-q', 'budget'); await sleep(700);
  check('Recherche « budget »', (await page.$$eval('#lvp-liste .lvp-c b', l => l.map(x => x.textContent))).join() === 'budget.xlsx');
  await page.fill('#lvp-q', ''); await sleep(700);

  await page.click('[data-lv-ouvrir$="|livrables/quiz.page.html"]');
  await page.waitForFunction(() => document.querySelector('#ap-nom')?.textContent === 'quiz.page.html', null, { timeout: 10000 });
  check('Clic : aperçu ouvert à côté', true);
  let cadre = null;
  for (let i = 0; i < 40 && !cadre; i++) { cadre = page.frames().find(f => /rendu=1/.test(f.url())); if (!cadre) await sleep(250); }
  check('Page servie dans un cadre isolé (rendu=1)', !!cadre, page.frames().map(f => f.url()).join(' | '));
  if (cadre) {
    await cadre.waitForSelector('#score', { timeout: 10000 });
    check('Le script de la page tourne', /script lancé/.test(await cadre.textContent('#score')));
    await cadre.click('#b'); await sleep(200);
    check('La page réagit au clic', /Score : 1/.test(await cadre.textContent('#score')));
    await sleep(500);
    check('Aucun accès réseau depuis la page (requête bloquée)', (await cadre.evaluate(() => document.body.dataset.reseau)) === 'bloque');
    check('Le cadre n’a pas accès à Jacquard (origine isolée)', await cadre.evaluate(() => { try { return !window.parent.document; } catch { return true; } }));
  }
  await page.screenshot({ path: join(OUT, '2-apercu-page.png') });

  // Page DANS le message de l'agent, qui se recharge sur place quand elle est réaffichée.
  await page.goto(B + `/#/p/${encodeURIComponent(fil.pid)}/t/${fil.tid}`);
  await page.waitForSelector('.md-page iframe.md-page-f', { timeout: 15000 }).catch(() => {});
  check('Page affichée dans le message de l’agent', !!(await page.$('.md-page iframe.md-page-f')));
  let dansMsg = null;
  for (let i = 0; i < 40 && !dansMsg; i++) { dansMsg = page.frames().find(f => /quiz\.page\.html&rendu=1/.test(f.url()) && f.parentFrame() === page.mainFrame() && f !== cadre); if (!dansMsg) await sleep(250); }
  if (dansMsg) { await dansMsg.waitForSelector('#score', { timeout: 10000 }).catch(() => {}); check('Son script tourne dans le message', /script lancé/.test(await dansMsg.textContent('#score').catch(() => ''))); }
  else check('Son script tourne dans le message', false, page.frames().map(f => f.url()).join(' | '));
  await page.waitForSelector('.md-math-b[data-rendu] .katex-display', { timeout: 10000 }).catch(() => {});
  check('Formules LaTeX dessinées dans le message (en ligne et en bloc)', await page.evaluate(() => !!document.querySelector('.md-math[data-rendu] .katex') && !!document.querySelector('.md-math-b[data-rendu] .katex-display .mfrac')));
  const avantSrc = await page.$eval('.md-page iframe', i => i.src);
  // L'agent réaffiche sa page (outil afficher_fichier, route des agents avec le jeton de test).
  const r = await fetch(`${B}/api/agent/afficher_fichier`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ _project: fil.pid, _thread: fil.tid, chemin: 'livrables/quiz.page.html' }) });
  check('Outil afficher_fichier accepté', r.ok, r.status);
  await page.waitForFunction(s => document.querySelector('.md-page iframe')?.src !== s, avantSrc, { timeout: 5000 }).catch(() => {});
  const apresSrc = await page.$eval('.md-page iframe', i => i.src);
  check('Réaffichée : rechargée sur place (nouvelle version)', apresSrc !== avantSrc && /&v=\d+$/.test(apresSrc), `${avantSrc} → ${apresSrc}`);
  await page.screenshot({ path: join(OUT, '4-page-dans-le-message.png') });

  // Mini-appli : thème de Jacquard, état gardé à côté de la page, message dans le fil après accord, versions.
  const ag = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ _project: fil.pid, _thread: fil.tid, ...body }) });
  await ag('afficher_fichier', { chemin: 'livrables/appli.page.html' });
  let appli = null;
  for (let i = 0; i < 40 && !appli; i++) { appli = page.frames().find(f => /appli\.page\.html/.test(f.url())); if (!appli) await sleep(250); }
  check('Mini-appli ouverte dans l’aperçu', !!appli);
  if (appli) {
    await appli.waitForSelector('#garder', { timeout: 10000 });
    await sleep(500);
    const couleurs = await appli.evaluate(() => ({ fond: getComputedStyle(document.body).backgroundColor, theme: document.documentElement.dataset.jacquardTheme }));
    const fondJacquard = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = getComputedStyle(document.documentElement).getPropertyValue('--o-bg'); document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
    check('La page prend le thème de Jacquard (fond identique)', couleurs.fond === fondJacquard && !!couleurs.theme, `${couleurs.fond} / ${fondJacquard} / ${couleurs.theme}`);
    await appli.click('#garder'); await appli.waitForFunction(() => /gardé \d+/.test(document.getElementById('etat').textContent), null, { timeout: 8000 }).catch(() => {});
    const { readFileSync: lire, existsSync: existe } = await import('node:fs');
    const fEtat = join(fil.dossier, 'livrables', 'appli.page.etat.json');
    check('État gardé à côté de la page (lisible par l’agent)', existe(fEtat) && JSON.parse(lire(fEtat, 'utf8')).coche === 1);
    await appli.click('#relire');
    await page.waitForSelector('#boite [data-oui]', { timeout: 8000 }).catch(() => {});
    const texteBoite = await page.textContent('#boite .boite-t').catch(() => '');
    check('Envoi depuis la page : Jacquard demande l’accord en montrant le message', /veut envoyer ce message/.test(texteBoite) && /Relis le brouillon/.test(texteBoite), texteBoite);
    await page.click('#boite [data-oui]').catch(() => {});
    await appli.waitForFunction(() => document.getElementById('etat').textContent === 'envoyé', null, { timeout: 10000 }).catch(() => {});
    await page.waitForFunction(() => /Depuis la page « livrables\/appli\.page\.html »/.test(document.querySelector('#view')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
    const vue = await page.textContent('#view').catch(() => '');
    check('Le message de la page arrive dans le fil, signé de la page', /Depuis la page « livrables\/appli\.page\.html »/.test(vue) && /Relis le brouillon/.test(vue), vue.slice(-300));
    // Nouvelle version affichée par l'agent : « Version 2 sur 2 », et l'ancienne reste consultable.
    writeFileSync(join(fil.dossier, 'livrables', 'appli.page.html'), lire(join(fil.dossier, 'livrables', 'appli.page.html'), 'utf8').replace('<h1>Brouillon</h1>', '<h1>Brouillon v2</h1>'));
    await ag('afficher_fichier', { chemin: 'livrables/appli.page.html' });
    await page.waitForSelector('.ap-versions', { timeout: 10000 }).catch(() => {});
    check('Aperçu : « Version 2 sur 2 »', /Version 2 sur 2/.test(await page.textContent('.ap-versions').catch(() => '')));
    await page.click('.ap-versions [data-v="-1"]').catch(() => {});
    await sleep(800);
    const v1 = page.frames().find(f => /page-version\?chemin=livrables%2Fappli\.page\.html&v=1/.test(f.url()));
    check('Version 1 consultable (titre d’origine)', !!v1 && /^Brouillon$/.test((await v1.textContent('h1').catch(() => '')).trim()));
    await page.screenshot({ path: join(OUT, '5-mini-appli.png') });
  }

  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const tel = await tctx.newPage();
  tel.on('pageerror', e => erreurs.push(e.message));
  await tel.goto(B + '/icon.svg'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.goto(B + '/#/livrables'); await tel.waitForSelector('#lvp-liste .lvp-c', { timeout: 15000 }); await sleep(500);
  const deb = await tel.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  check('Téléphone 390 px : pas de débordement en largeur', deb.sw <= deb.cw + 1, JSON.stringify(deb));
  await tel.screenshot({ path: join(OUT, '3-telephone.png') });

  check('Aucune erreur JavaScript dans Jacquard', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock?.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt35-livrables : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
