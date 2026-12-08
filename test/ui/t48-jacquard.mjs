// Suite 48 (06/12/2026, V1 visuelle de Jacquard) : nom affiché « Jacquard », un seul logo partout (onglet, barre
// latérale, appli), pastilles de notification petites et discrètes. Sur une COPIE isolée, données fictives, captures.
// Usage : node test/ui/t48-jacquard.mjs [dossier du code]   AVANT=1 : captures seulement.  CAPT=<dossier> : captures.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const AVANT = process.env.AVANT === '1';
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'jacquard'); mkdirSync(OUT, { recursive: true });
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t48';
const res = [];
const check = (nom, ok, detail = '') => { if (AVANT) return true; res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t48-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
// Données fictives : projets épinglés d'exemple (jamais les vrais projets).
writeFileSync(join(app, 'config', 'projets-epingles.yaml'), YAML.stringify({ epingles: [{ id: 'carnet-voyage', nom: 'Carnet de voyage' }, { id: 'potager', nom: 'Potager' }, { id: 'appli-meteo', nom: 'Appli météo' }], rattachements: [], groupes: [] }));
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body, headers]);
const visibleJacquard = () => page.evaluate(() => {
  const t = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, e = n.parentElement; if (/Jacquard/.test(n.textContent) && e?.checkVisibility?.()) t.push(n.textContent.trim().slice(0, 80)); }
  for (const e of document.querySelectorAll('[title],[placeholder],[aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) { const v = e.getAttribute(a); if (v && /Jacquard/.test(v) && e.checkVisibility?.()) t.push(`${e.outerHTML.slice(0, 160)} ${a}=${v.slice(0, 80)}`); }
  return t;
});

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Préparer la semaine' });
  for (const t of ['Comparer trois offres de vélo', 'Résumer le cours de robotique', 'Trier les photos de vacances']) { const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: t }); }
  for (const [name, but] of [['Cours', 'Notes et rendus de cours (exemple fictif).'], ['Maison', 'Factures, travaux et rendez-vous (exemple fictif).'], ['Site perso', 'Pages, blog, déploiement (exemple fictif).']]) await api('/api/projects', 'POST', { name, but, parent_id: 'jacquard' });
  for (const titre of ['Quel créneau pour le rendez-vous ?', 'Garder la version courte du résumé ?', 'Lancer le tri des photos ce soir ?']) await api('/api/agent/demander_a_utilisateur', 'POST', { _project: 'jacquard', _thread: A, type: 'question', titre }, { 'x-jacquard-token': JETON });

  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(2500);
  await page.screenshot({ path: join(OUT, 'bureau.png') });
  const side = await page.$('#side, aside, nav'); if (side) await side.screenshot({ path: join(OUT, 'barre-laterale.png') });

  const cartes = await page.$$eval('#view textarea[placeholder^="Ta réponse"]', l => l.map(t => { let e = t, o = 1, cl = ''; while (e && e.id !== 'view') { const op = +getComputedStyle(e).opacity; if (op < 1) { o *= op; cl += e.className + '@' + op + ' '; } e = e.parentElement; } return { o, cl, carte: t.closest('[class*="dq"],[class*="aq"]')?.className }; }));
  check('Cartes de question du fil : pleinement lisibles (pas estompées)', cartes.length && cartes.every(c => c.o === 1), JSON.stringify(cartes));
  const titre = await page.title();
  check('Onglet du navigateur : « Jacquard »', /Jacquard/.test(titre) && !/Jacquard/.test(titre), titre);
  const icone = await page.$eval('link[rel="icon"]', l => l.href);
  const svg = readFileSync(join(SRC, 'web', 'icon.svg'), 'utf8');
  check('Favicon = logo Jacquard (icon.svg)', /icon\.svg/.test(icone) && /aria-label="Jacquard"/.test(svg), icone);
  const vis = await visibleJacquard();
  check('Plus aucun « Jacquard » visible sur l’écran principal', !vis.length, vis.join(' | '));
  const logos = await page.$$eval('.logo', l => l.filter(x => x.checkVisibility()).map(x => x.getAttribute('data-logo') || ''));
  check('Logo de la barre latérale = Jacquard', logos.length >= 1 && logos.every(x => x === 'jacquard'), JSON.stringify(logos));
  const pastilles = await page.$$eval('.badge, .rc-badge, .attente-btn b', l => l.filter(x => x.checkVisibility()).map(x => { const r = x.getBoundingClientRect(); return { h: Math.round(r.height), t: x.textContent.trim() }; }));
  check('Pastilles de compteur : 16 px de haut au plus', pastilles.every(p => p.h <= 16), JSON.stringify(pastilles));
  const manifeste = await (await fetch(B + '/manifest.webmanifest')).json().catch(() => ({}));
  check('Manifeste : nom Jacquard', manifeste.name === 'Jacquard' && manifeste.short_name === 'Jacquard', JSON.stringify({ n: manifeste.name, s: manifeste.short_name }));

  // Le thème Sombre reste le défaut ; le logo garde son dégradé d'origine partout ; thèmes Jacquard en option.
  check('Thème par défaut : Sombre (inchangé)', await page.evaluate(() => document.documentElement.dataset.palette) === 'sombre');
  const nuances = {};
  for (const th of ['sombre', 'clair', 'sable', 'jacquard', 'jacquard-clair']) {
    await page.evaluate(t => { localStorage.setItem('jacquard.palette', JSON.stringify(t)); localStorage.removeItem('jacquard.themeEtat'); }, th);
    await page.reload(); await page.waitForSelector('#input'); await sleep(1500);
    nuances[th] = await page.evaluate(() => [...document.querySelectorAll('#jq-logo stop')].map(s => getComputedStyle(s).stopColor).join(' → '));
    await page.screenshot({ path: join(OUT, `theme-${th}.png`) });
  }
  check('Logo : dégradé indigo → pervenche (#5b53d6 → #7f9cf5) dans tous les thèmes', new Set(Object.values(nuances)).size === 1 && /91, 83, 214.*127, 156, 245/.test(nuances.sombre), JSON.stringify(nuances));
  await page.evaluate(() => { localStorage.setItem('jacquard.palette', JSON.stringify('sombre')); localStorage.removeItem('jacquard.themeEtat'); }); await page.reload(); await page.waitForSelector('#input'); await sleep(1200);
  // Téléphone
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(1200);
  await page.screenshot({ path: join(OUT, 'telephone.png') });
  // Onglet du navigateur simulé : favicon 16 et 32 px sur une barre sombre
  const p2 = await ctx.newPage(); await p2.setViewportSize({ width: 420, height: 120 });
  await p2.setContent(`<body style="margin:0;background:#202124;display:flex;gap:18px;align-items:center;padding:22px;font:13px system-ui;color:#e8eaed">
    <span style="display:flex;gap:8px;align-items:center;background:#35363a;padding:8px 14px;border-radius:8px 8px 0 0"><img src="${B}/favicon-32.png" width="16" height="16">${titre}</span>
    <img src="${B}/icon-192.png" width="48" height="48" style="border-radius:10px"></body>`); await sleep(500);
  await p2.screenshot({ path: join(OUT, 'onglet.png') });
  // Barre de titre de l'appli de bureau (07/12) : absente dans un navigateur ; avec le pont de l'appli, une seule barre
  // façon onglet Chrome (logo une fois, onglet au nom du fil, « + », zone de glisser, place pour les boutons du système).
  check('Navigateur ordinaire : pas de barre de titre ajoutée', !(await page.$('#barre-appli')));
  const ctxA = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  await ctxA.addInitScript(() => { window.__couleurs = []; window.jacquardDesktop = { barreTitre: c => window.__couleurs.push(c) }; });
  const pa = await ctxA.newPage(); pa.on('pageerror', e => erreurs.push('appli: ' + e.message));
  await pa.goto(B + '/offline.html');
  await pa.evaluate(async l => fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }), LOGIN);
  await pa.goto(`${B}/#/p/jacquard/t/${A}`); await pa.waitForSelector('#input'); await sleep(2500);
  await pa.screenshot({ path: join(OUT, 'appli-barre.png') });
  await pa.screenshot({ path: join(OUT, 'appli-barre-haut.png'), clip: { x: 0, y: 0, width: 1440, height: 120 } });
  const ba = await pa.evaluate(() => {
    const b = document.getElementById('barre-appli'); if (!b) return null; const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
    const app = document.getElementById('app')?.getBoundingClientRect();
    return { h: Math.round(r.height), top: Math.round(r.top), droite: parseFloat(cs.paddingRight), drag: cs.webkitAppRegion || cs.getPropertyValue('-webkit-app-region'),
      plusNoDrag: getComputedStyle(b.querySelector('.ba-plus')).getPropertyValue('-webkit-app-region'),
      titre: b.querySelector('.ba-titre')?.textContent, appTop: Math.round(app?.top ?? -1), appBas: Math.round(app?.bottom ?? -1),
      logos: [...document.querySelectorAll('.logo')].filter(x => x.checkVisibility() && x.getBoundingClientRect().width > 0 && !x.closest('#side .tree, #side .arbre, [data-go]:not(.brand):not(.ba-logo)')).map(x => (x.parentElement?.className || x.parentElement?.id) + '@' + Math.round(x.getBoundingClientRect().top)).join(','), couleurs: window.__couleurs };
  });
  check('Appli : barre de titre présente, 36 px, tout en haut', ba && ba.h === 36 && ba.top === 0, JSON.stringify(ba));
  check('Appli : un seul logo visible (plus de doublon)', ba?.logos && !ba.logos.includes(','), JSON.stringify(ba));
  check('Appli : onglet au nom du fil ouvert', /Préparer la semaine/.test(ba?.titre || ''), ba?.titre);
  check('Appli : la barre glisse la fenêtre, les boutons non', ba?.drag === 'drag' && ba?.plusNoDrag === 'no-drag', JSON.stringify(ba));
  check('Appli : place à droite pour réduire / agrandir / fermer', ba?.droite >= 120, JSON.stringify(ba));
  check('Appli : contenu sous la barre, page sans débordement', ba?.appTop === 36 && ba?.appBas <= 900, JSON.stringify(ba));
  check('Appli : couleurs des boutons système envoyées au thème', ba?.couleurs?.length >= 1 && /rgb/.test(ba.couleurs.at(-1).couleur), JSON.stringify(ba?.couleurs));
  const logoBa = await pa.$eval('#barre-appli .ba-logo', b => ({ t: b.textContent.trim(), w: Math.round(b.querySelector('.logo').getBoundingClientRect().width), go: b.dataset.go }));
  check('Appli : logo plus gros avec « Jacquard » à côté, clic = conversation Jacquard', logoBa.t === 'Jacquard' && logoBa.w >= 22 && logoBa.go === 'jacquard', JSON.stringify(logoBa));
  // Onglets multiples
  const ong = () => pa.evaluate(() => ({ n: document.querySelectorAll('#barre-appli .ba-onglet').length, actif: [...document.querySelectorAll('#barre-appli .ba-onglet')].findIndex(o => o.classList.contains('actif')), titres: [...document.querySelectorAll('#barre-appli .ba-titre')].map(t => t.textContent), hash: location.hash }));
  const existe = async id => (await api(`/api/threads/${id}`)).status === 200;
  const tidDe = h => (/\/t\/([\w-]+)/.exec(h) || [])[1];
  await pa.click('#barre-appli .ba-plus'); await sleep(1500);
  let o = await ong(); const N1 = tidDe(o.hash);
  check('Onglets : « + » ouvre un nouvel onglet avec un nouveau fil', o.n === 2 && o.actif === 1 && N1 && N1 !== A, JSON.stringify(o));
  await pa.click('#barre-appli .ba-onglet[data-i="0"]'); await sleep(1500);
  o = await ong();
  check('Onglets : clic sur le 1er onglet = retour au fil d’avant, le nouveau fil reste ouvert dans son onglet', o.actif === 0 && tidDe(o.hash) === A && await existe(N1), JSON.stringify(o));
  await pa.click('#barre-appli .ba-x[data-fermer="1"]', { force: true }); await sleep(1200);
  o = await ong();
  check('Onglets : fermer l’onglet d’un fil vide = le fil n’existe plus', o.n === 1 && !(await existe(N1)), JSON.stringify(o));
  const lien = t => pa.locator('#side').getByText(t, { exact: false }).first();
  await lien('Comparer trois offres').click({ modifiers: ['Control'] }); await sleep(1000);
  o = await ong();
  check('Onglets : Ctrl+clic sur un fil = nouvel onglet en arrière-plan', o.n === 2 && o.actif === 0 && tidDe(o.hash) === A && /Comparer trois offres/.test(o.titres[1] || ''), JSON.stringify(o));
  await pa.click('#barre-appli .ba-onglet[data-i="1"]'); await sleep(1500);
  o = await ong(); const V = tidDe(o.hash);
  check('Onglets : clic sur l’onglet = ce fil s’affiche', o.actif === 1 && V && V !== A && /Comparer trois offres/.test(o.titres[1]), JSON.stringify(o));
  await lien('Résumer le cours').click(); await sleep(1500);
  o = await ong();
  check('Onglets : clic ordinaire sur un fil = l’onglet courant change (pas de nouvel onglet)', o.n === 2 && o.actif === 1 && tidDe(o.hash) !== V && /Résumer le cours/.test(o.titres[1]), JSON.stringify(o));
  // Fil vide quitté sans rien écrire (même onglet) : effacé ; avec un brouillon : gardé.
  const avantN = (await ong()).n;
  await pa.keyboard.press('Control+n'); await sleep(1500);
  o = await ong(); const N2 = tidDe(o.hash);
  check('Onglets : Ctrl+N = nouveau fil dans un NOUVEL onglet', o.n === avantN + 1 && o.actif === 2 && N2 && N2 !== V, JSON.stringify(o));
  const nMenu = o.n;
  await pa.click('#side .nav-fixe[data-act="new-thread"]'); await sleep(1500);
  o = await ong(); const N4 = tidDe(o.hash);
  check('Onglets : « Nouveau fil » du menu = nouvel onglet aussi', o.n === nMenu + 1 && N4 && N4 !== N2, JSON.stringify(o));
  await pa.click('#barre-appli .ba-onglet[data-i="2"]'); await sleep(1500);
  await lien('Trier les photos').click(); await sleep(1800);
  check('Fil vide : ouvert puis quitté sans écrire = effacé', N2 && !(await existe(N2)), N2);
  await pa.keyboard.press('Control+n'); await sleep(1500);
  const N3 = tidDe((await ong()).hash);
  await pa.fill('#input', 'idée à garder'); await sleep(500);
  await lien('Comparer trois offres').click(); await sleep(1800);
  check('Fil vide avec du texte tapé (brouillon) : gardé', N3 && await existe(N3), N3);
  await pa.screenshot({ path: join(OUT, 'appli-onglets.png') });
  await pa.screenshot({ path: join(OUT, 'appli-onglets-haut.png'), clip: { x: 0, y: 0, width: 1440, height: 110 } });
  await pa.reload(); await pa.waitForSelector('#input'); await sleep(2000);
  o = await ong();
  const nAvant = o.n;
  check('Onglets : gardés après relance de l’appli', o.n >= 4, JSON.stringify(o));
  await pa.keyboard.press('Control+w'); await sleep(1200);
  o = await ong();
  check('Onglets : Ctrl+W ferme l’onglet courant', o.n === nAvant - 1, JSON.stringify(o));
  await pa.keyboard.press('Control+Shift+t'); await sleep(1200);
  o = await ong();
  check('Onglets : Ctrl+Maj+T rouvre l’onglet fermé', o.n === nAvant, JSON.stringify(o));
  await ctxA.close();
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { console.error(e); res.push({ nom: 'exception', ok: false }); }
finally { await br?.close(); await arreter(); mock.close(); }
const ko = res.filter(r => !r.ok);
console.log(`\n[jacquard] ${AVANT ? 'captures (avant)' : `${res.length - ko.length}/${res.length} OK`} → ${OUT}`);
process.exit(AVANT ? 0 : ko.length ? 1 : 0);
