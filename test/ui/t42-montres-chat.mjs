// Suite 42 (01/12 soir) — tout ce que Jacquard montre est intégré DANS le fil (demande de l’utilisateur : « Que ça soit n'importe
// quoi, ça doit être intégré dans le chat », pas de barre de défilement interne, pas d'ouverture automatique, pas de lignes
// techniques). Déroulé réel sur une COPIE isolée : le faux modèle écrit une page interactive haute de 620 px et un .md avec
// les vrais outils (ecrire_fichier, afficher_fichier), pendant que le fil est ouvert dans le navigateur.
// Usage : node test/ui/t42-montres-chat.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'montres-chat'); mkdirSync(OUT, { recursive: true });
const MOCK = 7941, PORT = 7942, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t42';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t42-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fin: { bilan_explicite: false }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, claude: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif;background:var(--j-fond,#fff);color:var(--j-texte,#111)}.bloc{height:620px;background:linear-gradient(#9fb2ff,#ffd59f);padding:12px}</style></head><body><div class="bloc">Simulateur de patrimoine (essai)</div><div id="fin">fin de page</div></body></html>`;
// Page « à la Gemini » (forme du simulateur DCA du 02/12) : corps à 100vh minimum, en-tête, cartes, canevas dont la hauteur suit
// la fenêtre, réglages en bas : 1 000 px de contenu au moins.
const PAGE_GEMINI = `<!doctype html><html><head><meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;font:15px system-ui;background:#111;color:#eee;display:flex;flex-direction:column;align-items:center;padding:32px}.c{width:100%;max-width:1100px}.k{display:grid;grid-template-columns:1fr 1fr;gap:16px}.k div{height:150px;background:#222;border-radius:12px}canvas{width:100%;display:block;margin:20px 0;background:#1b2030}#bas{height:420px;background:#232323;border-radius:12px}</style></head><body><div class="c"><h1>Simulateur de bourse en DCA</h1><div class="k"><div></div><div></div><div></div><div></div></div><canvas id="cv"></canvas><div id="bas">Paramètres</div></div><script>const cv=document.getElementById('cv');function t(){cv.height=Math.max(220,Math.min(420,innerHeight*0.35));cv.style.height=cv.height+'px'}addEventListener('resize',t);t();</script></body></html>`;
const MD = '# Bilan\n\nLigne **importante** du document.\n';

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 1000 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  // (serviceWorkers: 'block' de Playwright touche navigator.serviceWorker dans chaque cadre, y compris les cadres isolés des pages : bruit du banc.)
  page.on('pageerror', e => { if (!/serviceWorker.*sandboxed/.test(e.message)) erreurs.push(e.message); });
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${F}`, 'PATCH', { title: 'Simulateur de patrimoine' });
  const libre = async () => { for (let i = 0; i < 80; i++) { await sleep(250); const d = (await api(`/api/threads/${F}`)).j; if (!d.occupe) return d; } };
  const dire = async t => { await api(`/api/threads/${F}/messages`, 'POST', { text: t, sel: 'lmstudio:faux-modele' }); await sleep(400); return libre(); };
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.waitForSelector('#input', { timeout: 15000 }); await sleep(800);
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'pages/patrimoine.page.html', contenu: PAGE }));
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'notes/bilan.md', contenu: MD }));
  await dire('OUTIL:afficher_fichier:' + JSON.stringify({ chemin: 'pages/patrimoine.page.html' }));
  await dire('OUTIL:afficher_fichier:' + JSON.stringify({ chemin: 'notes/bilan.md' }));
  // Consigne de relance pour l'agent seul : ne doit pas apparaître dans le fil.
  const db = new DatabaseSync(join(DATA, 'jacquard.db'));
  db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?, ?, 'user', 'jacquard', ?, ?, ?)`).run('t42-consigne', F, '(Compte rendu ci-dessus. Suite prévue : Synthèse globale des trois pistes)', JSON.stringify({ automatique: true }), new Date().toISOString());
  db.close();
  await sleep(1500);
  // Pendant le déroulé : l'aperçu à côté ne s'est jamais ouvert tout seul.
  const ap1 = await page.evaluate(() => ({ cache: document.querySelector('#apercu')?.hidden, on: document.body.classList.contains('ap-on') }));
  check('Pas d’ouverture automatique de l’aperçu à côté', ap1.cache !== false && !ap1.on, JSON.stringify(ap1));
  await page.reload(); await page.waitForSelector('.m-montres', { timeout: 15000 }); await sleep(2500);
  const r = await page.evaluate(() => {
    const f = [...document.querySelectorAll('#view .m-montres .md-page-f')];
    const md = [...document.querySelectorAll('#view .m-montres .m-montre-b')];
    return { pages: f.length, h: f.map(x => Math.round(x.getBoundingClientRect().height)), auto: f.map(x => x.classList.contains('md-page-auto')), resize: f.map(x => getComputedStyle(x).resize),
      md: md.map(x => x.innerText.slice(0, 200)), etapes: document.querySelector('#view')?.innerText.match(/Te montre[^\n]*/g) || [], suite: /Suite prévue|Compte rendu ci-dessus/.test(document.querySelector('#view')?.innerText || ''),
      chips: [...document.querySelectorAll('#view .fcard .n')].map(x => x.textContent), apercu: document.body.classList.contains('ap-on') };
  });
  console.log(JSON.stringify(r));
  check('La page interactive est affichée DANS la réponse', r.pages >= 1, JSON.stringify(r));
  check('Son cadre prend la hauteur réelle de la page (≥ 620 px, pas 440 px fixes)', r.h.length && r.h.every(h => h >= 620 && h <= 4000), JSON.stringify(r.h));
  check('Cadre ajusté par le pont, sans poignée de redimensionnement', r.auto.every(Boolean) && r.resize.every(x => x === 'none'), JSON.stringify(r));
  // Pas de barre de défilement interne : le document de la page ne déborde pas de son cadre.
  const fr = page.frames().find(x => /patrimoine\.page\.html/.test(x.url()));
  const dedans = fr ? await fr.evaluate(() => ({ sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight, ov: getComputedStyle(document.documentElement).overflow })) : null;
  check('Aucune barre de défilement interne (contenu = hauteur du cadre, débordement masqué)', dedans && dedans.sh <= dedans.ch + 2 && /hidden/.test(dedans.ov), JSON.stringify(dedans));
  check('Le .md montré est rendu en place dans le fil (pas seulement une pastille)', r.md.some(t => /Ligne importante du document/.test(t)), JSON.stringify(r.md));
  check('Aucune ligne « Te montre … » dans le fil', !r.etapes.length, JSON.stringify(r.etapes));
  check('La consigne « (Compte rendu ci-dessus. Suite prévue : …) » n’est pas affichée', !r.suite);
  check('Pas de pastille en double pour un fichier déjà affiché en place', !r.chips.includes('patrimoine.page.html') || r.chips.filter(x => x === 'patrimoine.page.html').length <= 1, JSON.stringify(r.chips));
  check('Après rechargement, l’aperçu à côté reste fermé', !r.apercu);
  // « Ouvrir à côté » reste possible.
  await page.click('.m-montres .md-page-o'); await sleep(1200);
  check('« Ouvrir à côté » ouvre l’aperçu sur demande', await page.evaluate(() => document.body.classList.contains('ap-on')));
  await page.evaluate(() => document.querySelector('#ap-x')?.click()); await sleep(500);
  await page.evaluate(() => document.querySelector('.m-montres')?.closest('.m-bot')?.scrollIntoView({ block: 'start' })); await sleep(600);
  await page.screenshot({ path: join(OUT, 'montres-chat.png') });
  // Cas exacts de l'essai de l’utilisateur du 02/12 00h31 (simulateur DCA et château d'eau faits par Gemini) : page CITÉE dans le
  // texte (![](x.page.html)) à la mode Gemini (body min-height:100vh, contenu haut, canevas réglé sur innerHeight), retour de
  // fil « NON VÉRIFIÉ : planche PNG jamais regardée », et les deux consignes « Suite prévue » mot pour mot.
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'pages/dca.page.html', contenu: PAGE_GEMINI }));
  const db2 = new DatabaseSync(join(DATA, 'jacquard.db'));
  const ins = db2.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const t = () => new Date().toISOString();
  ins.run('t42-relais', F, 'user', 'jacquard', '2 fils ont répondu :\n\n✓ Le fil « Simulateur DCA bourse (Gemini) » (projet Jacquard) a répondu — NON VÉRIFIÉ : planche PNG jamais regardée (l\'agent l\'admet) ; « 0 contrôle » — [ouvrir le fil](#/p/jacquard/t/x) :\n\nPage prête.', '{}', t());
  ins.run('t42-suite1', F, 'user', 'jacquard', '(Compte rendu ci-dessus. Suite prévue : Afficher la page dans le chat avec ![..](chemin).)', '{}', t());
  ins.run('t42-suite2', F, 'user', 'jacquard', '(Compte rendu ci-dessus. Suite prévue : Afficher la page à l’utilisateur dans le chat.)', '{}', t());
  ins.run('t42-cite', F, 'assistant', 'lmstudio', 'Le simulateur fait par Gemini s\'affiche juste en dessous :\n\n![Simulateur DCA (Gemini)](pages/dca.page.html)\n\nTu règles le versement mensuel.', '{}', t());
  db2.close();
  await page.reload(); await page.waitForSelector('#view .md-page-f[src*="dca.page.html"]', { timeout: 15000 }); await sleep(3000);
  const g = await page.evaluate(() => {
    const f = document.querySelector('#view .md-page-f[src*="dca.page.html"]');
    const v = document.querySelector('#view')?.innerText || '';
    return { h: Math.round(f.getBoundingClientRect().height), auto: f.classList.contains('md-page-auto'), resize: getComputedStyle(f).resize,
      suite: /Suite prévue|Compte rendu ci-dessus/.test(v), nonVerifie: /NON VÉRIFIÉ|jamais regardée/.test([...document.querySelectorAll('#view .m-int summary')].map(x => x.innerText).join('\n')),
      lignes: [...document.querySelectorAll('#view .m-int summary .m-int-t')].map(x => x.textContent) };
  });
  console.log(JSON.stringify(g));
  check('00h31 : aucune ligne « (Compte rendu ci-dessus. Suite prévue : …) » (les deux textes exacts)', !g.suite);
  check('00h31 : la ligne repliée du retour de fil ne montre plus « NON VÉRIFIÉ : planche PNG jamais regardée »', !g.nonVerifie, JSON.stringify(g.lignes));
  const fg = page.frames().find(x => /dca\.page\.html/.test(x.url()));
  const dg = fg ? await fg.evaluate(() => ({ sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight, bas: !!document.querySelector('#bas')?.getBoundingClientRect().height })) : null;
  check('00h31 : page citée à la Gemini (100vh, canevas) à sa hauteur réelle, sans barre interne ni poignée', g.auto && g.resize === 'none' && g.h >= 900 && g.h < 4000 && dg && dg.sh <= dg.ch + 2, JSON.stringify({ g, dg }));
  await page.evaluate(() => document.querySelector('#view .md-page-f[src*="dca.page.html"]')?.closest('.md-page')?.scrollIntoView({ block: 'start' })); await sleep(500);
  await page.screenshot({ path: join(OUT, 'page-gemini-00h31.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[montres-chat-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
