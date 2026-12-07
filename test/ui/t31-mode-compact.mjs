// Suite 31 (30/11 soir) : menu « Mode » compact de la barre de saisie, dans un vrai navigateur (Chromium de l'image), sur
// une COPIE isolée de Jacquard. Retour de l’utilisateur : « trop lourd et moche » (grand panneau, paragraphes de 5 lignes) ;
// il veut le style du sélecteur de modèle / des permissions de Claude Code, et gérer les accès au même endroit.
// Vérifie : titre + demi-ligne + coche, détails en info-bulle ; Mode Auto ✓ / Lecture seule ; Accès au PC en 4 choix
// (Aucun, Projets seulement par défaut, Tout le PC sauf zones dangereuses avec son avertissement d'une ligne,
// Personnalisé… = feuille dans le menu : ajout par saisie ou dossier connu, retrait) ; NAS en lecture avec pastilles ;
// repli « Toujours protégé » ; Réglages › PC réduit à l'association + lien vers le menu ; téléphone ; aucune erreur JS.
// Captures : test/resultats/mode-compact/ (T31_SORTIE pour un autre sous-dossier, ex. « avant » sur l'ancien code).
// Usage : node test/ui/t31-mode-compact.mjs [dossier du code]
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
const OUT = join(RACINE, 'test', 'resultats', process.env.T31_SORTIE || 'mode-compact'); mkdirSync(OUT, { recursive: true });
const MOCK = 7985, PORT = 7986, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-mode-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
const data = join(run, 'data');
// Racines du NAS de test (montrées en lecture seule sous « NAS »), sur des dossiers temporaires.
const nas = n => { const d = join(run, 'nas', n); mkdirSync(d, { recursive: true }); return d; };
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({
  jacquard: { racines: [{ nom: 'Projets', chemin: nas('Projets'), droit: 'ecriture' }, { nom: 'Suivi', chemin: nas('Suivi'), droit: 'ecriture' }, { nom: 'Brut', chemin: nas('Brut'), droit: 'lecture' }, { nom: 'Administratif', chemin: nas('Administratif'), droit: 'sur_accord' }],
    profil: [], dossier_projets: join(data, 'projets'), archive_locale: join(data, 'archive'), journaux_garde: data, brut: null, suivi: null },
  fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_TEST_REEL: '1', JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
mkdirSync(data, { recursive: true });
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

let br, page;
const erreurs = [];
const cap = (n, p = page) => p.screenshot({ path: join(OUT, n + '.png') });
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const ouvrir = async (p = page) => { if (!(await p.$('#popover:not([hidden]) .mode-pop'))) { await p.click('#pick-level'); } await p.waitForSelector('#popover:not([hidden])', { timeout: 5000 }); await p.waitForSelector('#popover [data-acc]', { timeout: 5000 }).catch(() => {}); await sleep(250); };
const coche = (p = page, sel = '[data-acc]') => p.$$eval(`#popover ${sel}`, l => l.filter(b => b.querySelector('.chk')).map(b => b.dataset.acc || b.dataset.v).join(','));
let mock;
try {
  mock = await fauxModele(MOCK);
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg');
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  await page.goto(B + '/');
  await page.waitForSelector('#pick-level', { timeout: 20000 }); await sleep(800);

  // ===== (1) Menu compact =====
  await page.click('#pick-level'); await page.waitForSelector('#popover:not([hidden])', { timeout: 5000 }); await sleep(700);
  await cap('1-menu-mode');
  const compact = await page.evaluate(() => {
    const p = document.querySelector('#popover'), r = p.getBoundingClientRect();
    const lignes = [...p.querySelectorAll('.ma-l')].map(x => ({ h: Math.round(x.getBoundingClientRect().height), s: x.querySelector('.ma-s') ? x.querySelector('.ma-s').scrollWidth <= x.querySelector('.ma-s').clientWidth + 1 || getComputedStyle(x.querySelector('.ma-s')).textOverflow === 'ellipsis' : true }));
    const paragraphes = [...p.querySelectorAll('.sub, p')].filter(x => x.getBoundingClientRect().height > 20).length;
    return { mode: !!p.querySelector('.mode-pop'), largeur: Math.round(r.width), hauteur: Math.round(r.height), lignes, paragraphes, bas: Math.round(r.bottom), haut: Math.round(r.top) };
  });
  check('Menu compact (.mode-pop) ouvert depuis le bouton Mode de la barre', compact.mode, JSON.stringify(compact));
  check('Une ligne par option (≤ 34 px), sous-titre sur une demi-ligne', compact.lignes.length >= 8 && compact.lignes.every(l => l.h <= 34 && l.s), JSON.stringify(compact.lignes));
  check('Plus aucun paragraphe de plusieurs lignes dans le menu', compact.paragraphes === 0, compact.paragraphes);
  check('Même gabarit que le sélecteur de modèle (≤ 380 px de large), tient dans la fenêtre', compact.largeur <= 380 && compact.haut >= 0, JSON.stringify(compact));
  const titres = await page.$$eval('#popover .ma-l[data-v], #popover [data-acc]', l => l.map(b => ({ k: b.dataset.v || b.dataset.acc, t: b.title, s: b.querySelector('.ma-s')?.innerText || '' })));
  check('Détails en info-bulle (title) plus longs que le sous-titre, pour chaque mode et chaque accès', titres.length === 6 && titres.every(x => x.t.length > x.s.length + 10), JSON.stringify(titres));
  check('Section Mode : Auto ✓ / Lecture seule', (await coche(page, '.ma-l[data-v]')) === 'auto' && (await page.$$eval('#popover .ma-l[data-v] .ma-n', l => l.map(x => x.innerText).join('|'))) === 'Auto|Lecture seule');
  const presets = await page.$$eval('#popover [data-acc] .ma-n', l => l.map(x => x.innerText));
  check('Section Accès au PC : Aucun / Projets seulement / Tout le PC / Personnalisé…', presets.join('|') === 'Aucun accès au PC|Projets seulement|Tout le PC|Personnalisé…', presets.join('|'));
  check('Par défaut : « Projets seulement » coché (Documents\\Projets)', (await coche()) === 'projets' && /Documents\\Projets/.test(await page.$eval('#popover [data-acc="projets"] .ma-s', x => x.innerText)));
  const nasL = await page.$$eval('#popover .ma-ro', l => l.map(x => [x.querySelector('.ma-n').innerText, x.querySelector('.ma-p')?.innerText].join(':')));
  check('NAS en lecture seule, avec pastille du droit (écriture / lecture / sur accord)', nasL.join('|') === 'Projets:écriture|Suivi:écriture|Brut:lecture|Administratif:sur accord', nasL.join('|'));
  check('Lignes du NAS sans interrupteur ni bouton', (await page.$$('#popover .ma-ro button, #popover .ma-ro input')).length === 0);
  const envL = await page.$eval('#popover .ma-env', x => ({ t: x.innerText, title: x.title, h: Math.round(x.getBoundingClientRect().height) })).catch(() => null);
  check('Environnement du fil sur une ligne (Standard), détail en info-bulle, lien vers Réglages', !!envL && /Environnement : Standard/.test(envL.t) && /Réglages/.test(envL.t) && envL.h <= 34 && /Plafond/.test(envL.title), JSON.stringify(envL));
  await page.click('#popover .ma-prot summary'); await sleep(200);
  const prot = await page.$$eval('#popover .ma-prot li', l => l.map(x => x.innerText));
  check('Repli « Toujours protégé » : clés, identifiants, navigateurs, coffre, sauvegardes, Windows, Program Files', prot.length >= 7 && ['.ssh', 'Credentials', 'Navigateurs', 'Vaultwarden', 'Sauvegardes', 'Windows', 'Program Files'].every(m => prot.some(z => z.includes(m))), prot.join(' | '));
  check('Le menu reste ouvert après avoir déplié le repli', !!(await page.$('#popover:not([hidden]) .mode-pop')));
  await cap('2-toujours-protege');

  // ===== (2) Mode =====
  await page.click('#popover .ma-l[data-v="plan"]'); await sleep(600);
  check('Choisir « Lecture seule » ferme le menu et change le bouton', (await page.$eval('#popover', p => p.hidden)) && /Lecture seule/.test(await page.$eval('#pick-level', b => b.innerText)), await page.$eval('#pick-level', b => b.innerText));
  await ouvrir();
  check('Lecture seule cochée à la réouverture', (await coche(page, '.ma-l[data-v]')) === 'plan');
  await page.keyboard.press('Escape'); await sleep(150); await page.focus('#input');
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift'); await sleep(500);
  check('Maj+Tab repasse en Auto', /Auto/.test(await page.$eval('#pick-level', b => b.innerText)), await page.$eval('#pick-level', b => b.innerText));

  // ===== (3) Accès : Tout le PC =====
  await ouvrir();
  await page.click('#popover [data-acc="tout"]'); await sleep(600);
  check('Choisir un accès garde le menu ouvert (la coche bouge tout de suite)', !!(await page.$('#popover:not([hidden]) .mode-pop')) && (await coche()) === 'tout', await coche());
  const avert = await page.evaluate(() => { const w = document.querySelector('#popover .ma-warn'); return w ? { t: w.innerText, h: Math.round(w.getBoundingClientRect().height), nowrap: getComputedStyle(w).whiteSpace === 'nowrap' } : null; });
  check('« Tout le PC » : avertissement d’une ligne', !!avert && avert.h <= 24 && avert.nowrap && /zones protégées/.test(avert.t), JSON.stringify(avert));
  check('Le serveur a enregistré « tout »', (await api(page, '/api/acces')).j.preset === 'tout');
  await cap('3-tout-le-pc');
  await page.click('#popover [data-acc="aucun"]'); await sleep(500);
  check('« Aucun accès » : coché, avertissement retiré', (await coche()) === 'aucun' && !(await page.$('#popover .ma-warn')));

  // ===== (4) Personnalisé : ajout et retrait =====
  await page.click('#popover [data-acc="perso"]'); await sleep(500);
  check('« Personnalisé… » ouvre une feuille dans le menu', !!(await page.$('#popover .ma-feuille #ma-chemin')));
  await page.fill('#ma-chemin', 'D:\\Jeux\\Blender'); await page.press('#ma-chemin', 'Enter'); await sleep(600);
  let dos = await page.$$eval('#popover .ma-dos .ma-s', l => l.map(x => x.innerText));
  check('Ajout par saisie du chemin (Entrée)', dos.includes('D:\\Jeux\\Blender'), dos.join('|'));
  check('Le menu reste ouvert pendant l’ajout', !!(await page.$('#popover:not([hidden]) .ma-feuille')));
  await page.click('#popover [data-ajouter*="Downloads"]'); await sleep(600);
  dos = await page.$$eval('#popover .ma-dos .ma-s', l => l.map(x => x.innerText));
  check('Ajout d’un dossier connu (Téléchargements) en un clic', dos.some(d => /Downloads$/.test(d)) && dos.length === 2, dos.join('|'));
  check('Le dossier ajouté porte la pastille « sur accord » (chaque commande est confirmée)', (await page.$$eval('#popover .ma-dos .ma-p', l => l.map(x => x.innerText))).every(t => t === 'sur accord'));
  await page.fill('#ma-chemin', 'C:\\Windows\\System32'); await page.press('#ma-chemin', 'Enter'); await sleep(500);
  check('Zone toujours protégée refusée à l’ajout, message dans la feuille', /zone toujours protégée/.test(await page.$eval('#popover .ma-err', x => x.innerText).catch(() => '')));
  await page.fill('#ma-chemin', 'C:\\Users\\Camille\\.ssh'); await page.press('#ma-chemin', 'Enter'); await sleep(500);
  check('.ssh refusé même en le tapant', /zone toujours protégée/.test(await page.$eval('#popover .ma-err', x => x.innerText).catch(() => '')));
  await cap('4-personnalise');
  const avantRetrait = (await api(page, '/api/acces')).j;
  check('Ajouter un dossier = « Personnalisé » choisi (serveur)', avantRetrait.preset === 'perso' && avantRetrait.dossiers.length === 2, JSON.stringify(avantRetrait).slice(0, 200));
  await page.click('#popover [data-retirer="D:\\\\Jeux\\\\Blender"]'); await sleep(600);
  dos = await page.$$eval('#popover .ma-dos .ma-s', l => l.map(x => x.innerText));
  check('Retrait d’un dossier (×) : disparaît de la feuille', !dos.includes('D:\\Jeux\\Blender') && dos.length === 1, dos.join('|'));
  check('Retrait effectif côté serveur', (await api(page, '/api/acces')).j.dossiers.every(d => d.chemin !== 'D:\\Jeux\\Blender'));
  await page.click('#popover [data-retour]'); await sleep(400);
  check('Retour au menu : Personnalisé coché, « 1 dossier »', (await coche()) === 'perso' && /1 dossier/.test(await page.$eval('#popover [data-acc="perso"] .ma-s', x => x.innerText)));
  await cap('5-retour-menu');
  await page.click('#popover [data-acc="projets"]'); await sleep(500);
  check('Retour à « Projets seulement »', (await coche()) === 'projets' && (await api(page, '/api/acces')).j.preset === 'projets');
  await page.mouse.click(700, 300); await sleep(300);
  check('Clic à côté : le menu se ferme', await page.$eval('#popover', p => p.hidden));

  // ===== (5) Réglages › PC =====
  await page.goto(B + '/#/reglages/pc'); await sleep(1500);
  const regPC = await page.evaluate(() => ({ acces: document.querySelector('#pc-acces')?.innerText || '', bouton: !!document.querySelector('#pc-menu-mode'), vieux: /jamais dans Téléchargements/.test(document.body.innerText) }));
  check('Réglages › PC : association + « Dossiers permis » en une ligne et lien vers le menu Mode', regPC.bouton && /Projets seulement/.test(regPC.acces) && !regPC.vieux, JSON.stringify(regPC));
  await cap('6-reglages-pc');
  if (regPC.bouton) {
    await page.click('#pc-menu-mode'); await sleep(800);
    check('Le lien ouvre le menu Mode', !!(await page.$('#popover:not([hidden]) .mode-pop')));
    await page.keyboard.press('Escape');
  }

  // ===== (5b) Environnements =====
  await page.goto(B + '/'); await page.waitForSelector('#pick-level', { timeout: 20000 }); await sleep(600);
  await ouvrir(); await sleep(300);
  await page.click('#popover .ma-env'); await sleep(1200);
  const regEnv = await page.evaluate(() => ({ titre: document.querySelector('#modal h3')?.innerText || '', plafonds: document.querySelectorAll('#modal [data-plafond]').length, perso: !!document.querySelector('#modal #env-reseau') }));
  check('La ligne Environnement ouvre Réglages › Environnements (Personnalisé + plafond par projet)', regEnv.titre === 'Environnements' && regEnv.perso && regEnv.plafonds >= 1, JSON.stringify(regEnv));
  if (regEnv.perso) {
    await page.selectOption('#modal #env-reseau', 'liste'); await sleep(150);
    await page.fill('#modal #env-domaines', 'pypi.org, github.com'); await page.click('#modal #env-save'); await sleep(700);
    const pe = (await api(page, '/api/environnements')).j.perso;
    check('« Personnalisé » enregistré depuis les Réglages (liste de sites)', pe.reseau === 'liste' && pe.domaines.join() === 'pypi.org,github.com', JSON.stringify(pe));
    await page.selectOption('#modal [data-plafond="jacquard"]', 'perso'); await sleep(800);
    check('Plafond du projet Jacquard réglé à Personnalisé', (await api(page, '/api/environnements')).j.projets.find(p => p.id === 'jacquard')?.plafond === 'perso');
    await cap('6b-reglages-environnements');
    await page.selectOption('#modal [data-plafond="jacquard"]', 'standard'); await sleep(600);
  }
  await page.keyboard.press('Escape'); await sleep(300);

  // ===== (6) Téléphone =====
  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const tel = await tctx.newPage(); tel.on('pageerror', e => erreurs.push('tel: ' + e.message));
  await tel.goto(B + '/offline.html'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.goto(B + '/'); await tel.waitForSelector('#pick-model', { timeout: 20000 }); await sleep(800);
  const barre = await tel.evaluate(() => { const s = document.querySelector('#send').getBoundingClientRect(); return { modeCache: !document.querySelector('#pick-level').offsetWidth, envoi: Math.round(s.right), w: innerWidth }; });
  check('Téléphone : barre de saisie inchangée (bouton Mode caché faute de place, Envoyer dans l’écran)', barre.envoi <= barre.w, JSON.stringify(barre));
  if (barre.modeCache) {
    await tel.tap('#pick-model'); await tel.waitForSelector('#popover:not([hidden]) .pm-mode', { timeout: 5000 }).catch(() => {}); await sleep(400);
    check('Téléphone : ligne « Mode et accès › » en bas du sélecteur de modèle', /Mode et accès/.test(await tel.$eval('#popover .pm-mode', x => x.innerText).catch(() => '')));
    await cap('7a-telephone-modele', tel);
    await tel.tap('#popover .pm-mode'); await sleep(800);
  } else { await tel.tap('#pick-level'); await sleep(800); }
  await tel.waitForSelector('#popover:not([hidden]) .mode-pop', { timeout: 5000 }).catch(() => {}); await sleep(300);
  const t = await tel.evaluate(() => { const p = document.querySelector('#popover'), r = p.getBoundingClientRect(); return { mode: !!p.querySelector('.mode-pop'), bas: Math.round(r.bottom), h: innerHeight, gauche: Math.round(r.left), droite: Math.round(r.right), w: innerWidth, deborde: document.documentElement.scrollWidth > innerWidth + 1, cibles: [...p.querySelectorAll('.ma-l[data-v], [data-acc]')].map(x => Math.round(x.getBoundingClientRect().height)) }; });
  check('Téléphone : menu en feuille du bas, pleine largeur', t.mode && Math.abs(t.bas - t.h) <= 2 && t.gauche <= 1 && t.droite >= t.w - 1, JSON.stringify(t));
  check('Téléphone : cibles tactiles ≥ 40 px', t.cibles.length === 6 && t.cibles.every(h => h >= 40), JSON.stringify(t.cibles));
  check('Téléphone : aucun défilement horizontal', !t.deborde);
  await cap('7-telephone', tel);
  await tel.tap('#popover [data-acc="perso"]'); await sleep(500);
  check('Téléphone : feuille Personnalisé', !!(await tel.$('#popover .ma-feuille #ma-chemin')));
  await cap('8-telephone-personnalise', tel);

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); try { await cap('erreur'); } catch {} }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock?.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt31-mode-compact : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
