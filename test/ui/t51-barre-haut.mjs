// Suite 51 (fiche 570fe13d763f) — Barre du haut d'un fil : le fil d'Ariane d'abord, trois onglets au plus.
// Vrai serveur sur une COPIE isolée, faux modèle local. Fenêtres de 1100 à 2560 px de large, projet au nom long et
// fil au nom long (≥ 40 caractères) :
//  - le nom du fil courant est entièrement visible (scrollWidth <= clientWidth, et dans la barre) ;
//  - 3 onglets au plus visibles hors du menu « … » ;
//  - Journal s'ouvre depuis le menu « … » (souris puis clavier) et la vue s'affiche ; le bouton « … » prend son nom ;
//  - mêmes raccourcis (Ctrl+1 ramène à Conversation) ; aucune erreur JavaScript ; captures dans test/resultats/barre-haut.
// Usage : node test/ui/t51-barre-haut.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'barre-haut'); mkdirSync(OUT, { recursive: true });
// Ports libres tirés par le système (jamais un port fixe : un autre banc ou un vrai Jacquard peut l'occuper).
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const MOCK = await portLibre(), PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t51';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };
const NOM_PROJET = 'Robot marcheur — locomotion quadrupède apprise par renforcement profond';
// Nom très long : sur un grand écran, les trois onglets suffisaient à le couper avant le correctif (au-dessus de 960 px).
const NOM_FIL_TRES_LONG = 'Comparer les politiques PPO et SAC sur terrain accidenté, pentes à 20 %, escaliers et gravier mouillé, avec et sans bruit de capteurs';
const NOM_FIL = 'Comparer les politiques PPO et SAC sur terrain accidenté'; // 57 caractères

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t51-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { if (proc.exitCode !== null) break; try { await fetch(B + '/api/login/etat'); if (proc.exitCode === null) return; } catch { await sleep(200); } } throw new Error(`serveur de test non démarré : ${log.slice(-500)}`); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; }, [chemin, method, body]);
// État de la barre du haut, mesuré dans la page.
const barre = () => page.evaluate(() => {
  const vis = el => { if (!el) return false; const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const cur = document.querySelector('#crumbs button.cur'), cr = document.querySelector('#crumbs');
  const rc = cur?.getBoundingClientRect(), rcr = cr?.getBoundingClientRect();
  const onglets = [...document.querySelectorAll('#tabs > [data-tab]')].filter(vis).map(b => b.dataset.tab);
  const parent = [...document.querySelectorAll('#crumbs > button:not(.cur):not(.crumb-retour)')].filter(vis).at(-1);
  return { nom: cur?.textContent, sw: cur?.scrollWidth, cw: cur?.clientWidth, sh: cur?.scrollHeight, ch: cur?.clientHeight, dedans: !!(rc && rcr && rc.left >= rcr.left - 1 && rc.right <= rcr.right + 1), visible: vis(cur),
    onglets, plus: vis(document.querySelector('#tabs [data-onglets-plus]')), plusTexte: document.querySelector('#tabs [data-onglets-plus]')?.textContent.trim(),
    parentTitre: parent?.getAttribute('title'), parentCoupe: parent ? parent.scrollWidth > parent.clientWidth : null, horiz: document.documentElement.scrollWidth <= innerWidth + 1 };
});

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  // Identité AVANT toute écriture (pas même la connexion) : notre processus vit, il a créé sa propre instance dans la
  // copie isolée et la base qui répond est vierge (aucun compte) ; un autre serveur resté sur ce port ne passe pas.
  const etat0 = (await api('/api/login/etat')).j;
  if (proc.exitCode !== null || /EADDRINUSE/.test(log) || !existsSync(join(DATA, 'instance.json')) || etat0?.comptes !== 0 || etat0?.connecte) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(etat0)}`);
  await api('/api/login', 'POST', LOGIN);
  // Puis l'identifiant d'instance servi = celui de la copie isolée.
  const inst = (await api('/api/instance')).j, attendu = JSON.parse(readFileSync(join(DATA, 'instance.json'), 'utf8'));
  if (!inst?.id || inst.id !== attendu.id || proc.exitCode !== null) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(inst)} ≠ ${attendu.id}`);
  check('Serveur de test identifié avant connexion (base vierge, instance de la copie isolée, port libre)', true);
  const P = (await api('/api/projects', 'POST', { name: NOM_PROJET, parent_id: 'jacquard', rediger: false })).j;
  const pid = P.id || P.project?.id;
  const F = (await api('/api/threads', 'POST', { project_id: pid })).j.id;
  await api(`/api/threads/${F}`, 'PATCH', { title: NOM_FIL });

  for (const [nom, panneau] of [['panneau de droite ouvert', true], ['panneau de droite fermé', false]]) {
    await page.goto(`${B}/#/p/${pid}/t/${F}`); await page.waitForSelector('#crumbs button.cur'); await sleep(600);
    const ouvert = await page.evaluate(() => !document.body.classList.contains('no-right'));
    if (ouvert !== panneau) { await page.click('[data-act="toggle-right"]'); await sleep(500); }
    const b = await barre();
    check(`1366×768, ${nom} : le nom du fil courant est affiché`, b.visible && b.nom === NOM_FIL, JSON.stringify(b));
    check(`1366×768, ${nom} : nom du fil entier, ni coupé en largeur (${b.sw} <= ${b.cw}) ni en hauteur (${b.sh} <= ${b.ch})`, b.sw <= b.cw && b.sh <= b.ch + 1, JSON.stringify(b));
    check(`1366×768, ${nom} : nom du fil dans la barre, pas rogné`, b.dedans, JSON.stringify(b));
    check(`1366×768, ${nom} : 3 onglets au plus hors du menu « … »`, b.onglets.length >= 1 && b.onglets.length <= 3 && b.plus, JSON.stringify(b.onglets));
    check(`1366×768, ${nom} : projet parent visible, nom complet au survol`, (b.parentTitre || '').includes(NOM_PROJET), JSON.stringify(b));
    check(`1366×768, ${nom} : pas de défilement horizontal`, b.horiz);
    await page.screenshot({ path: join(OUT, `barre-1366-${panneau ? 'panneau' : 'sans-panneau'}.png`) });
  }

  // Au-dessus de 960 px (grand écran), nom de fil très long : jamais coupé, quelle que soit la largeur.
  const G = (await api('/api/threads', 'POST', { project_id: pid })).j.id;
  await api(`/api/threads/${G}`, 'PATCH', { title: NOM_FIL_TRES_LONG });
  for (const largeur of [1100, 1366, 1600, 1920, 2560]) {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto(`${B}/#/p/${pid}/t/${G}`); await page.waitForSelector('#crumbs button.cur'); await sleep(500);
    const b = await barre();
    check(`${largeur} px, nom de ${NOM_FIL_TRES_LONG.length} caractères : entier en largeur (${b.sw} <= ${b.cw}) et en hauteur (${b.sh} <= ${b.ch}), dans la barre`, b.visible && b.nom === NOM_FIL_TRES_LONG && b.sw <= b.cw && b.sh <= b.ch + 1 && b.dedans && b.horiz, JSON.stringify(b));
    if (largeur === 1920) await page.screenshot({ path: join(OUT, 'barre-1920-nom-tres-long.png') });
  }
  // Libellé accessible du bouton « … » = ce qu'il affiche : Tâches active, barre étroite (nom très long, 1100 px) puis large.
  for (const largeur of [1100, 2560]) {
    await page.setViewportSize({ width: largeur, height: 900 });
    await page.goto(`${B}/#/p/${pid}/t/${G}/v/taches`); await page.waitForSelector('#tabs [data-onglets-plus]'); await sleep(500);
    const e = await page.evaluate(() => { const b = document.querySelector('#tabs [data-onglets-plus]'); const n = [...b.querySelectorAll('.op-nom')].find(x => getComputedStyle(x).display !== 'none'); return { etroit: document.querySelector('#tabs').classList.contains('tabs-etroit'), affiche: n?.textContent.trim() || '', label: b.getAttribute('aria-label') }; });
    check(`${largeur} px, Tâches active : aria-label de « … » cohérent avec l'affichage (${e.etroit ? 'étroite' : 'large'})`, e.affiche ? e.label === `Autres vues (ouverte : ${e.affiche})` : e.label === 'Autres vues', JSON.stringify(e));
    if (largeur === 1100) check('1100 px, nom très long : la barre passe en mode étroit et « … » affiche Tâches', e.etroit && e.affiche === 'Tâches', JSON.stringify(e));
  }
  // Le menu « … » ouvert à la souris : focus dans le menu, Tab y reste, Échap le ferme et rend le focus au bouton.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${B}/#/p/${pid}/t/${F}`); await page.waitForSelector('#crumbs button.cur'); await sleep(500);
  await page.click('#tabs [data-onglets-plus]'); await sleep(150);
  check('Souris : le menu ouvert reçoit le focus clavier', await page.evaluate(() => !!document.activeElement?.closest('#tabs .op-menu')));
  for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
  check('Souris : Tab reste dans le menu ouvert', await page.evaluate(() => !!document.activeElement?.closest('#tabs .op-menu') && !document.querySelector('#tabs .op-menu').hidden));
  await page.keyboard.press('Escape'); await sleep(150);
  check('Souris : Échap ferme le menu et rend le focus au bouton « … »', await page.evaluate(() => document.querySelector('#tabs .op-menu').hidden && document.activeElement?.matches('[data-onglets-plus]')));
  await page.click('#tabs [data-onglets-plus]'); await sleep(100);
  await page.click('#crumbs'); await sleep(100);
  check('Clic ailleurs : menu fermé', await page.evaluate(() => document.querySelector('#tabs .op-menu').hidden));

  // Journal depuis le menu « … » (souris).
  await page.click('#tabs [data-onglets-plus]'); await page.waitForSelector('#tabs .op-menu:not([hidden])');
  await page.screenshot({ path: join(OUT, 'barre-1366-menu-ouvert.png') });
  check('Menu « … » : Contexte, Journal, Historique', await page.$$eval('#tabs .op-menu [data-tab]', l => ['contexte', 'journal', 'historique'].every(id => l.some(b => b.dataset.tab === id && b.offsetParent))));
  await page.click('#tabs .op-menu [data-tab="journal"]');
  await page.waitForSelector('#view .pane h2', { timeout: 10000 }); await sleep(400);
  check('Journal ouvert depuis le menu : la vue s’affiche', /Journal du projet/.test(await page.textContent('#view')) && /\/v\/journal$/.test(await page.evaluate(() => location.hash)));
  const bj = await barre();
  check('Journal actif : le bouton « … » porte son nom', /Journal/.test(bj.plusTexte || ''), bj.plusTexte);
  check('Journal actif : menu refermé', await page.$('#tabs .op-menu:not([hidden])') === null);
  check('Journal choisi : le focus revient au bouton « … »', await page.evaluate(() => document.activeElement?.matches('#tabs [data-onglets-plus]')));
  check('Journal actif : nom du fil toujours entier', bj.sw <= bj.cw && bj.dedans, JSON.stringify(bj));
  await page.screenshot({ path: join(OUT, 'barre-1366-journal.png') });

  // Mêmes raccourcis : Ctrl+1 → Conversation.
  await page.keyboard.press('Control+1'); await sleep(500);
  check('Ctrl+1 ramène à Conversation (raccourcis inchangés)', !/\/v\//.test(await page.evaluate(() => location.hash)));

  // Clavier : focus sur « … », Entrée ouvre et place le focus dans le menu, flèches, Entrée ouvre la vue, Échap referme.
  await page.focus('#tabs [data-onglets-plus]'); await page.keyboard.press('Enter'); await sleep(150);
  check('Clavier : Entrée ouvre le menu et y met le focus', await page.evaluate(() => !!document.activeElement?.closest('#tabs .op-menu')));
  await page.keyboard.press('Escape'); await sleep(150);
  check('Clavier : Échap referme et rend le focus au bouton « … »', await page.evaluate(() => document.querySelector('#tabs .op-menu').hidden && document.activeElement?.matches('[data-onglets-plus]')));
  await page.keyboard.press('ArrowDown'); await sleep(150);
  let essais = 0; while (essais++ < 8 && await page.evaluate(() => document.activeElement?.dataset.tab) !== 'journal') { await page.keyboard.press('ArrowDown'); await sleep(60); }
  await page.keyboard.press('Enter'); await sleep(600);
  check('Clavier : Journal ouvert depuis le menu', /\/v\/journal$/.test(await page.evaluate(() => location.hash)) && /Journal du projet/.test(await page.textContent('#view')));

  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[barre-haut-ui] ${res.length - ko} / ${res.length} réussis · captures : ${OUT}`);
process.exit(ko ? 1 : 0);
