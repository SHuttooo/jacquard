// Suite 14 : clic droit propre à Jacquard et barre de gauche modifiable (demande de l’utilisateur du 27/11 : « le clic droit
// doit donner des options personnalisées », « il faut pouvoir déplacer les onglets, les fils et cetera »).
// Copie isolée de Jacquard, faux modèle, Chromium. Aucune boîte native ne doit s'ouvrir.
// Usage : node test/ui/t14-clic-droit.mjs [dossier du code] ; CAPTURES=<dossier> pour enregistrer des captures.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const MOCK = 7983, PORT = 7984, B = `http://127.0.0.1:${PORT}`;
const CAPT = process.env.CAPTURES || null;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 300) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-clic-droit-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [], boitesNatives = [];
try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: CAPT ? 2 : 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('dialog', d => { boitesNatives.push(d.type() + ' ' + d.message()); d.dismiss().catch(() => {}); });
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const api = (p, method = 'GET', body) => page.evaluate(async ([p, method, body]) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [p, method, body]);
  const fil = async (titre, pid = 'jacquard') => { const r = (await api('/api/threads', 'POST', { project_id: pid })).j; await api(`/api/threads/${r.id}`, 'PATCH', { title: titre }); return r.id; };
  const projet = async (name, parent_id = 'jacquard') => (await api('/api/projects', 'POST', { name, parent_id, rediger: false })).j.project.id;
  const A = await fil('Fil A'), Bt = await fil('Fil B'), C = await fil('Fil C');
  const P1 = await projet('Projet Un'), P2 = await projet('Projet Deux'), P3 = await projet('Projet Trois');
  const aller = async (h) => { await page.goto(`${B}/${h}`); await page.waitForSelector('#input'); await sleep(800); };
  const menu = () => page.$$eval('#ctxmenu .cm-item', l => l.filter(b => !b.hidden).map(b => b.querySelector('.cm-t').textContent));
  const choisir = async t => { await page.locator('#ctxmenu .cm-item', { hasText: t }).first().click(); await sleep(400); };
  const ordreFils = () => page.$$eval('#threads > [data-thread] .lbl', l => l.map(x => x.textContent));
  const ordreProjets = () => page.$$eval('#children > [data-go] .lbl', l => l.map(x => x.textContent));

  // ---------- Clic droit sur un message ----------
  await aller(`#/p/jacquard/t/${A}`);
  await page.fill('#input', 'bonjour Jacquard'); await page.press('#input', 'Enter');
  await page.waitForSelector('#view .m-bot .m-body', { timeout: 15000 }); await sleep(600);
  await page.click('#view .m-bot .m-body', { button: 'right' }); await sleep(200);
  let m = await menu();
  check('Clic droit sur une réponse : menu de Jacquard (copier, citer, répondre)', ['Copier le message', 'Citer dans ma réponse', 'Répondre à ce message'].every(x => m.includes(x)), m.join(', '));
  if (CAPT) await page.screenshot({ path: join(CAPT, 'menu-message.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await choisir('Copier le message');
  check('« Copier le message » met le texte dans le presse-papiers', (await page.evaluate(() => navigator.clipboard.readText())) === 'pong', await page.evaluate(() => navigator.clipboard.readText()));
  await page.click('#view .m-bot .m-body', { button: 'right' }); await choisir('Citer dans ma réponse');
  check('« Citer » met « > pong » dans la zone de saisie', (await page.$eval('#input', i => i.value)).startsWith('> pong'), await page.$eval('#input', i => i.value));
  await page.fill('#input', '');
  // Sélection de texte puis clic droit : « Copier » copie la sélection (le cas de la capture de l’utilisateur).
  await page.evaluate(() => { const u = document.querySelector('#view .m-user'); const r = document.createRange(); r.setStart(u.firstChild, 0); r.setEnd(u.firstChild, 7); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  const bx = await page.$eval('#view .m-user', u => { const r = u.getBoundingClientRect(); return { x: r.left + 12, y: r.top + r.height / 2 }; });
  await page.mouse.click(bx.x, bx.y, { button: 'right' }); await sleep(200);
  m = await menu();
  check('Texte sélectionné + clic droit : « Copier » en premier', m[0] === 'Copier', m.join(', '));
  if (CAPT) await page.screenshot({ path: join(CAPT, 'menu-selection.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await choisir('Copier');
  check('« Copier » copie exactement la sélection', (await page.evaluate(() => navigator.clipboard.readText())) === 'bonjour', await page.evaluate(() => navigator.clipboard.readText()));
  // Clic droit dans la zone de saisie.
  await page.fill('#input', 'texte à couper'); await page.$eval('#input', i => i.setSelectionRange(0, 5));
  await page.click('#input', { button: 'right', position: { x: 20, y: 10 } }); await sleep(200);
  m = await menu();
  check('Clic droit dans la saisie : Couper, Copier, Coller, Tout sélectionner', ['Couper', 'Copier', 'Coller', 'Tout sélectionner'].every(x => m.includes(x)), m.join(', '));
  await page.keyboard.press('Escape'); await sleep(150);
  check('Échap ferme le menu', !(await page.$('#ctxmenu')));
  await page.fill('#input', '');
  // Clic droit sur un bloc de code (réponse simulée dans l'affichage).
  await page.evaluate(() => { const b = document.createElement('div'); b.className = 'm-bot'; b.innerHTML = '<div class="m-body"><pre><code>npm test</code></pre></div>'; document.querySelector('#view .conv, #view')?.append(b); });
  await page.click('#view pre code >> nth=-1', { button: 'right' }); await sleep(200);
  m = await menu();
  check('Clic droit sur du code : « Copier le code »', m.includes('Copier le code'), m.join(', '));
  await choisir('Copier le code');
  check('« Copier le code » copie le bloc', (await page.evaluate(() => navigator.clipboard.readText())) === 'npm test');

  // ---------- Clic droit dans la barre de gauche ----------
  await page.click(`#threads [data-thread="${Bt}"]`, { button: 'right' }); await sleep(200);
  m = await menu();
  check('Clic droit sur un fil : ouvrir, renommer, déplacer, monter, archiver', ['Ouvrir', 'Renommer…', 'Déplacer vers un projet…', 'Monter', 'Copier le lien', 'Archiver ce fil'].every(x => m.includes(x)), m.join(', '));
  if (CAPT) await page.screenshot({ path: join(CAPT, 'menu-fil.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await choisir('Renommer…');
  await page.waitForSelector('#boite .boite-i'); await page.fill('#boite .boite-i', 'Fil B renommé'); await page.press('#boite .boite-i', 'Enter'); await sleep(800);
  check('Renommer un fil (boîte de Jacquard, pas native)', (await ordreFils()).includes('Fil B renommé'), (await ordreFils()).join(' | '));
  await page.click(`#children [data-go="${P2}"]`, { button: 'right' }); await sleep(200);
  m = await menu();
  check('Clic droit sur un projet : nouveau fil, réglages, ranger dans…, monter', ['Nouveau fil dans ce projet', 'Réglages du projet', 'Ranger dans un autre projet…', 'Monter'].every(x => m.includes(x)), m.join(', '));
  const avantMonter = (await ordreProjets()).indexOf('Projet Deux');
  await choisir('Monter');
  check('« Monter » un projet le remonte d’un cran', (await ordreProjets()).indexOf('Projet Deux') === avantMonter - 1, (await ordreProjets()).join(' | '));
  // Journal est rangé dans le menu « … » de la barre : on l'ouvre puis clic droit sur l'entrée Journal.
  await page.click('#tabs [data-onglets-plus]'); await sleep(150);
  await page.click('#tabs .op-menu [data-tab="journal"]', { button: 'right' }); await sleep(200);
  m = await menu();
  check('Clic droit sur un onglet : déplacer à gauche / à droite', m.includes('Déplacer à gauche') && m.includes('Déplacer à droite'), m.join(', '));
  await page.keyboard.press('Escape');
  // Sous-menu « Déplacer vers un projet… »
  await page.click(`#threads [data-thread="${C}"]`, { button: 'right' }); await sleep(150);
  await page.locator('#ctxmenu .cm-item', { hasText: 'Déplacer vers un projet…' }).click(); await sleep(200);
  m = await menu();
  check('Sous-menu : la liste des projets', m.includes('Jacquard › Projet Un') && m[0] === 'Retour', m.join(', '));
  await choisir('Jacquard › Projet Un');
  check('Fil déplacé dans un projet par le menu', (await api(`/api/threads/${C}`)).j.thread.project_id === P1);

  // ---------- Glisser-déposer ----------
  const glisser = async (de, vers, { pos = 'milieu' } = {}) => {
    const a = await page.locator(de).first().boundingBox(), b = await page.locator(vers).first().boundingBox();
    const y = pos === 'haut' ? b.y + 3 : pos === 'bas' ? b.y + b.height - 3 : b.y + b.height / 2;
    const x = pos === 'gauche' ? b.x + 4 : pos === 'droite' ? b.x + b.width - 4 : b.x + b.width / 2;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 8, { steps: 3 });
    await page.mouse.move(x, y, { steps: 10 }); await sleep(120);
    return async () => { await page.mouse.up(); await sleep(700); };
  };
  await aller('#/p/jacquard');
  const avant = await ordreFils();
  let lacher = await glisser(`#threads [data-thread="${A}"]`, `#threads [data-thread="${Bt}"]`, { pos: 'haut' });
  if (CAPT) await page.screenshot({ path: join(CAPT, 'glisser-fil.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await lacher();
  let apres = await ordreFils();
  check('Glisser un fil au-dessus d’un autre change l’ordre', apres.indexOf('Fil A') === apres.indexOf('Fil B renommé') - 1 && apres.join() !== avant.join(), `${avant.join(' | ')} → ${apres.join(' | ')}`);
  check('Le glisser n’a pas ouvert le fil', !(await page.evaluate(() => location.hash)).includes('/t/'), await page.evaluate(() => location.hash));
  const srv = (await api('/api/moi/ordre')).j;
  check('Ordre enregistré sur le serveur (même ordre sur tous les appareils)', srv.ordre?.fils?.jacquard?.[0] === A || srv.ordre?.fils?.jacquard?.indexOf(A) === srv.ordre?.fils?.jacquard?.indexOf(Bt) - 1, JSON.stringify(srv));
  await page.evaluate(() => localStorage.removeItem('jacquard.ordre'));
  await aller('#/p/jacquard');
  check('Après rechargement (et sans mémoire locale) : ordre gardé', (await ordreFils()).join() === apres.join(), (await ordreFils()).join(' | '));
  // Fil lâché SUR un projet : il y est déplacé.
  lacher = await glisser(`#threads [data-thread="${A}"]`, `#children [data-go="${P3}"]`);
  const indic = await page.$eval('.glisse-fantome', f => f.dataset.action || '').catch(() => '');
  check('Au-dessus d’un projet : « Déplacer dans « Projet Trois » » s’affiche', /Projet Trois/.test(indic), indic);
  if (CAPT) await page.screenshot({ path: join(CAPT, 'glisser-dans-projet.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } });
  await lacher();
  check('Fil lâché sur un projet : déplacé dedans', (await api(`/api/threads/${A}`)).j.thread.project_id === P3);
  // Projet lâché au milieu d'un autre : confirmation de Jacquard, puis rangé dedans.
  lacher = await glisser(`#children [data-go="${P1}"]`, `#children [data-go="${P3}"]`);
  await lacher();
  await page.waitForSelector('#boite [data-oui]', { timeout: 3000 }).catch(() => {});
  check('Ranger un projet dans un autre demande confirmation (boîte de Jacquard)', !!(await page.$('#boite [data-oui]')));
  await page.click('#boite [data-oui]').catch(() => {}); await sleep(900);
  check('Projet rangé dans l’autre', (await api(`/api/projects/${P1}`)).j.project?.parent_id === P3, JSON.stringify((await api(`/api/projects/${P1}`)).j.project?.parent_id));
  // Projets : réordonner en lâchant sur le bord (pas au milieu).
  const avP = await ordreProjets();
  lacher = await glisser(`#children [data-go="${P3}"]`, `#children >> nth=0`, { pos: 'haut' });
  await lacher();
  check('Glisser un projet sur le bord d’un autre : nouvel ordre, pas de déplacement', (await ordreProjets())[0] === 'Projet Trois' && (await api(`/api/projects/${P3}`)).j.project?.parent_id === 'jacquard', `${avP.join(' | ')} → ${(await ordreProjets()).join(' | ')}`);
  // Onglets.
  // Journal (rangé dans le menu « … ») glissé devant Conversation : il passe en tête DE LA BARRE, l'ordre choisi est respecté.
  await page.click('#tabs [data-onglets-plus]'); await sleep(150);
  lacher = await glisser('#tabs .op-menu [data-tab="journal"]', '#tabs > [data-tab="conv"]', { pos: 'gauche' });
  await lacher();
  const onglets = await page.$$eval('#tabs > [data-tab]', l => l.map(b => b.dataset.tab));
  check('Glisser un onglet : Journal passe en premier', onglets[0] === 'journal', onglets.join(', '));
  const menuOnglets = await page.$$eval('#tabs .op-menu [data-tab]', l => l.map(b => b.dataset.tab));
  // Les 7 onglets (Archives compris) exactement, chacun une fois ; le 4e de l'ordre (le 3e d'avant) est dans le menu.
  const SEPT = ['archives', 'contexte', 'conv', 'donnees', 'historique', 'journal', 'taches'];
  const tous = [...new Set([...onglets, ...menuOnglets])].sort();
  const quatrieme = (await page.evaluate(() => JSON.parse(localStorage.getItem('jacquard.ordre') || '{}').onglets || []))[3];
  check('Le 4e onglet de l’ordre passe dans « … » (aucun onglet perdu, aucun en double)', onglets.length === 3 && !menuOnglets.includes('journal') && JSON.stringify(tous) === JSON.stringify(SEPT) && !!quatrieme && !onglets.includes(quatrieme) && menuOnglets.includes(quatrieme), `${onglets.join(', ')} | menu : ${menuOnglets.join(', ')} | 4e : ${quatrieme}`);
  await page.evaluate(() => localStorage.removeItem('jacquard.ordre'));
  await aller('#/p/jacquard');
  const onglets2 = await page.$$eval('#tabs > [data-tab]', l => l.map(b => b.dataset.tab));
  check('Après rechargement : Journal toujours en tête de la barre', onglets2[0] === 'journal', onglets2.join(', '));
  // Déposer sur la DERNIÈRE entrée du menu (loin sous la barre) : accepté comme cible.
  if (await page.$('#tabs .op-menu[hidden]')) await page.click('#tabs [data-onglets-plus]');
  await page.waitForSelector('#tabs .op-menu:not([hidden])', { timeout: 3000 }); await sleep(150);
  const derniere = await page.$$eval('#tabs .op-menu [data-tab]', l => l.filter(b => b.offsetParent).at(-1)?.dataset.tab);
  // Source : le premier onglet VISIBLE de la barre (en barre étroite, les 2e et 3e sont rangés dans le menu).
  const src = await page.$$eval('#tabs > [data-tab]', l => l.find(b => b.offsetParent)?.dataset.tab);
  lacher = await glisser(`#tabs > [data-tab="${src}"]`, `#tabs .op-menu [data-tab="${derniere}"]`, { pos: 'haut' });
  await lacher();
  const ordreApres = await page.evaluate(() => JSON.parse(localStorage.getItem('jacquard.ordre') || '{}').onglets || []);
  check('Onglet lâché sur la dernière entrée du menu « … » : placé juste avant elle', ordreApres.indexOf(src) === ordreApres.indexOf(derniere) - 1 && !(await page.$$eval('#tabs > [data-tab]', l => l.map(b => b.dataset.tab))).includes(src), `${src} → ${derniere} | ${ordreApres.join(', ')}`);
  // Entrées du haut (Manager, Architecture…) ; « Récents » (masqué sur grand écran depuis le 30/11) ne compte pas : on lit les entrées visibles.
  // Menu en liste (01/12) : on glisse une entrée épinglée (Candidatures) au-dessus d'Agents en cours.
  lacher = await glisser('.side-nav [data-nav="candidatures"]', '.side-nav [data-nav="manager"]', { pos: 'haut' });
  await lacher();
  const nav = await page.$$eval('.side-nav > [data-nav]', l => l.filter(b => b.offsetParent).map(b => b.dataset.nav));
  check('Glisser « Candidatures » en tête du menu', nav[0] === 'candidatures', nav.join(', '));
  if (CAPT) { await page.click(`#children [data-go="${P3}"]`, { button: 'right' }); await sleep(200); await page.screenshot({ path: join(CAPT, 'menu-projet.png'), clip: { x: 0, y: 0, width: 1440, height: 900 } }); await page.keyboard.press('Escape'); }

  // ---------- Garde-fous du serveur ----------
  check('Serveur : un projet ne va pas dans son propre sous-projet', (await api(`/api/projects/${P3}/deplacer`, 'POST', { parent_id: P1 })).status === 400);
  check('Serveur : Jacquard reste tout en haut', (await api('/api/projects/jacquard/deplacer', 'POST', { parent_id: P2 })).status === 400);
  check('Serveur : ordre mal formé nettoyé', JSON.stringify((await api('/api/moi/ordre', 'PUT', { fils: { 'x y': ['<b>'] }, nav: ['ok', 3, 'ok'] })).j.ordre) === JSON.stringify({ nav: ['ok'], onglets: [], epingles: [], projets: {}, fils: {} }));

  // ---------- Thèmes ----------
  if (CAPT) for (const th of ['titane', 'amethyste', 'cuivre']) {
    await page.evaluate(t => { document.documentElement.dataset.palette = t; }, th);
    await page.click(`#threads [data-thread] >> nth=1`, { button: 'right' }); await sleep(200);
    await page.screenshot({ path: join(CAPT, `menu-${th}.png`), clip: { x: 0, y: 0, width: 760, height: 600 } }); await page.keyboard.press('Escape');
  }
  check('Aucune boîte native (alert, confirm, prompt)', !boitesNatives.length, boitesNatives.join(' | '));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, 'erreurs JS : ' + erreurs.join(' | ') + ' | ' + String(e.message).split('\n')[0]); }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[clic-droit] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
