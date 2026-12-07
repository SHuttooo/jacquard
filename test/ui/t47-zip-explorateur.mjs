// Suite 47 (04/12/2026) — demande de l’utilisateur (capture de l'aperçu de TP3_M2_NOM.zip) : « quand on clique sur tp3.zip
// ça ne met pas de visualisation et les 3 petits points ne marchent pas, il faudrait voir les documents comme un explorateur
// de fichiers, et pouvoir cliquer sur le lien pour ouvrir dans l'explorateur de fichiers Jacquard ou Windows » ; puis, sur la
// page Fichiers : « la partie droite quand il n'y a aucun fichier c'est trop grand, mais il ne faut pas que ça change de
// taille h24 en fonction du document ».
// Copie isolée de Jacquard, faux NAS sous /mnt/nas (conteneur jetable), faux PC LINUX (vrai exécuteur de l'appli, ouvertures
// simulées). Le faux modèle cite les zips exactement comme la réponse du 04/12 (chemins relatifs donnees/…).
// Usage : node test/ui/t47-zip-explorateur.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'zip-explorateur'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

// ---------- Faux NAS : les zips du TP comme le 04/12 ----------
const NAS = '/mnt/nas';
if (!existsSync('/.dockerenv') && !process.env.T36_HORS_CONTENEUR) { console.error('à lancer dans un conteneur jetable (il écrit sous /mnt/nas)'); process.exit(2); }
const RENDU = join(NAS, 'Projets/jacquard/projets/jacquard/donnees/tp-m2/rendu');
rmSync(RENDU, { recursive: true, force: true }); mkdirSync(RENDU, { recursive: true });
for (const d of ['Suivi', 'Brut', 'Administratif']) mkdirSync(join(NAS, d), { recursive: true });
const require = createRequire(import.meta.url);
const { ecrireZip } = await import(join(SRC, 'server', 'bureautique-zip.mjs'));
// Vraie petite image PNG 40×24 (dégradé), pour vérifier qu'une image du zip s'affiche vraiment.
function png(w, h) {
  const crc = b => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let x = 0xffffffff; for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xffffffff) >>> 0; };
  const bloc = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const lignes = []; for (let y = 0; y < h; y++) { lignes.push(0); for (let x = 0; x < w; x++) lignes.push(x * 6, y * 10, 200); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloc('IHDR', ihdr), bloc('IDAT', deflateSync(Buffer.from(lignes))), bloc('IEND', Buffer.alloc(0))]);
}
writeFileSync(join(RENDU, 'TP3_M2_NOM.zip'), ecrireZip([
  { nom: 'TP3_M2_NOM/rapport_TP3_NOM.md', donnees: '# TP3 — Modèle géométrique\n\nCe TP a été fait à la main, avec l’aide de l’IA Claude (Anthropic).\n' },
  { nom: 'TP3_M2_NOM/tp3.py', donnees: 'import numpy as np\nfrom mod_geom import mgd\n\nprint(mgd(0.6, 0.2, -np.pi / 2))\n' },
  { nom: 'TP3_M2_NOM/mod_geom.py', donnees: 'def mgd(a, b, c):\n    return a, b, c\n' },
  { nom: 'TP3_M2_NOM/resultats.json', donnees: '{"ecart": 9.1e-7}\n' },
  { nom: 'TP3_M2_NOM/figures/fig_trajectoire.png', donnees: png(40, 24) },
]));
writeFileSync(join(RENDU, 'TP4_M2_NOM.zip'), ecrireZip([{ nom: 'rapport_tp4.py', donnees: 'print("tp4")\n' }, { nom: 'chiffres_python.txt', donnees: '1 2 3\n' }]));

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t47-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
const DATA = join(run, 'data'), SECRETS = join(run, 'secrets'); mkdirSync(SECRETS, { recursive: true });
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: {
  dossier_projets: join(NAS, 'Projets/jacquard/projets'), archive_locale: join(DATA, 'archive'), brut: null, journaux_garde: DATA, profil: [], suivi: null,
  racines: [
    { nom: 'Projets', chemin: join(NAS, 'Projets'), droit: 'lecture' }, { nom: 'Projets Jacquard', chemin: join(NAS, 'Projets/jacquard'), droit: 'ecriture' },
    { nom: 'Suivi', chemin: join(NAS, 'Suivi'), droit: 'ecriture' }, { nom: 'Brut', chemin: join(NAS, 'Brut'), droit: 'lecture' },
    { nom: 'Administratif', chemin: join(NAS, 'Administratif'), droit: 'sur_accord' },
  ], },
  fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, claude: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } },
}));
const JETON = 'jeton-pc-t47';
writeFileSync(join(SECRETS, 'pc-jeton.sha256'), createHash('sha256').update(JETON).digest('hex'));
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_TEST_REEL: '1', JACQUARD_SECRETS_DIR: SECRETS, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: 'jeton-t47', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

// ---------- Faux PC sous Linux : le vrai exécuteur, ouvertures notées ----------
const PCD = join(run, 'pc'), PROJ_PC = join(PCD, 'Documents', 'Projets'), DL = join(PCD, 'Downloads');
mkdirSync(PROJ_PC, { recursive: true }); mkdirSync(DL, { recursive: true });
const ouverts = [], montres = [];
let executeur = null;

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const menuTextes = () => page.evaluate(() => [...document.querySelectorAll('#ctxmenu .cm-item')].map(b => b.innerText.trim() + (b.disabled ? ' [off]' : '')));
const cliquerMenu = async re => { const ok = await page.evaluate(src => { const b = [...document.querySelectorAll('#ctxmenu .cm-item')].find(x => new RegExp(src).test(x.innerText)); if (!b) return false; b.click(); return true; }, re.source); await sleep(300); return ok; };

try {
  await demarrer();
  const EX = require(join(app, 'electron', 'executeur-pc.cjs'));
  executeur = EX.creerExecuteur({ origin: B, jetonFichier: join(SECRETS, 'jeton-brut'), racine: PROJ_PC, telechargements: DL, root: app, node: process.execPath, journal: join(run, 'pc-journal.jsonl'), plateforme: 'linux',
    shell: { openPath: async p => { ouverts.push(p); return ''; }, showItemInFolder: p => { montres.push(p); } } });
  writeFileSync(join(SECRETS, 'jeton-brut'), JETON);
  executeur.demarrer();

  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1600, height: 950 }, serviceWorkers: 'block', acceptDownloads: true });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  await sleep(1500); // l'appli du PC se signale

  // ---------- 1. Serveur : l'intérieur d'un zip ----------
  const REL = 'donnees/tp-m2/rendu/TP3_M2_NOM.zip';
  let r = await api(`/api/projects/jacquard/brut?chemin=${encodeURIComponent(REL)}&zip=liste`);
  check('Projet : ?zip=liste donne les 5 fichiers et les dossiers (TP3_M2_NOM, figures)', r.status === 200 && r.j.total === 5 && r.j.entrees.some(e => e.chemin === 'TP3_M2_NOM/figures' && e.dossier), JSON.stringify(r.j).slice(0, 400));
  r = await api(`/api/fichiers/brut?lieu=nas-projets&chemin=${encodeURIComponent('jacquard/projets/jacquard/' + REL)}&zip=liste`);
  check('Explorateur NAS : même liste', r.status === 200 && r.j.total === 5, JSON.stringify(r.j).slice(0, 300));
  const t = await page.evaluate(async u => (await fetch(u)).text(), `/api/projects/jacquard/brut?entree=${encodeURIComponent('TP3_M2_NOM/tp3.py')}&chemin=${encodeURIComponent(REL)}`);
  check('Projet : ?entree= rend tp3.py décompressé', t.includes('from mod_geom import mgd'), t.slice(0, 200));
  check('Rien n’a été décompressé à côté de l’archive', (await import('node:fs')).readdirSync(RENDU).sort().join(',') === 'TP3_M2_NOM.zip,TP4_M2_NOM.zip');

  // ---------- 2. Le chat : la réponse du 04/12 (fichiers cités en relatif) ----------
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${F}`, 'PATCH', { title: 'Corriger rapports TP' });
  const REP = 'Les deux zips, avec leur chemin complet depuis le dossier du projet :\n\n- TP3 : `donnees/tp-m2/rendu/TP3_M2_NOM.zip`\n- TP4 : `donnees/tp-m2/rendu/TP4_M2_NOM.zip`\n\nSi le lien ne s’ouvre pas, ils sont sur le NAS dans `/mnt/nas/Projets/jacquard/projets/jacquard/donnees/tp-m2/rendu/`.';
  await api(`/api/threads/${F}/messages`, 'POST', { text: 'REPONDS:' + b64(REP), sel: 'lmstudio:faux-modele' });
  for (let i = 0; i < 60; i++) { await sleep(250); if (!(await api(`/api/threads/${F}`)).j.occupe) break; }
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.waitForSelector('#input', { timeout: 15000 }); await sleep(1200);
  const puces = await page.evaluate(() => [...document.querySelectorAll('#view a.fichier-cite')].map(a => ({ f: a.dataset.fichier, dos: a.querySelector('.fc-dos')?.innerText })));
  check('Les deux zips sont des fichiers cités cliquables (nom + dossier gris)', puces.length >= 2 && puces[0].dos === 'donnees/tp-m2/rendu', JSON.stringify(puces));
  await page.screenshot({ path: join(OUT, '0-chat.png') });

  // Clic sur le nom : l'aperçu montre l'intérieur de l'archive comme un explorateur.
  await page.click('#view a.fichier-cite[data-fichier$="TP3_M2_NOM.zip"] .fc-nom'); await sleep(1500);
  let e = await page.evaluate(() => ({ ap: !document.querySelector('#apercu').hidden, vide: /Pas d'aperçu/.test(document.querySelector('#ap-b')?.innerText || ''), chemin: document.querySelector('#ap-b .zip-chemin')?.innerText.replace(/\s+/g, ' '), lignes: [...document.querySelectorAll('#ap-b .zip-l')].map(l => l.innerText.replace(/\s+/g, ' ').trim()), tete: document.querySelector('#ap-b .zip-h')?.innerText.replace(/\s+/g, ' ') }));
  check('Clic sur TP3_M2_NOM.zip : aperçu ouvert, plus de « Pas d’aperçu »', e.ap && !e.vide, JSON.stringify(e));
  check('Archive vue comme un dossier : on est déjà dans TP3_M2_NOM (seul dossier), figures en premier puis les fichiers', /TP3_M2_NOM\.zip › TP3_M2_NOM/.test(e.chemin || '') && /^figures/.test(e.lignes[1] || '') && e.lignes.some(l => /^tp3\.py/.test(l)), JSON.stringify(e));
  check('En-tête : nombre de fichiers, taille, « Télécharger l’archive »', /5 fichiers/.test(e.tete || '') && /Télécharger l’archive/.test(e.tete || ''), e.tete);
  await page.screenshot({ path: join(OUT, '1-zip-apercu.png') });

  // Un fichier du zip s'ouvre dans l'aperçu, « Archive » revient.
  await page.click('#ap-b .zip-l[data-zip-voir$="tp3.py"]'); await sleep(800);
  e = await page.evaluate(() => ({ code: document.querySelector('#ap-b .zip-vue-b pre')?.innerText || '', titre: document.querySelector('#ap-b .zip-vue-n')?.innerText }));
  check('Clic sur tp3.py : son code s’affiche dans l’aperçu', e.code.includes('from mod_geom import mgd') && /tp3\.py/.test(e.titre || ''), JSON.stringify(e));
  await page.screenshot({ path: join(OUT, '2-zip-fichier.png') });
  await page.click('#ap-b [data-zip-retour]'); await sleep(300);
  await page.click('#ap-b .zip-l[data-zip-aller$="figures"]'); await sleep(300);
  await page.click('#ap-b .zip-l[data-zip-voir$="fig_trajectoire.png"]'); await sleep(1000);
  e = await page.evaluate(() => { const i = document.querySelector('#ap-b .zip-vue-b img'); return { w: i?.naturalWidth, h: i?.naturalHeight }; });
  check('Image d’un sous-dossier du zip : vraiment affichée (40×24)', e.w === 40 && e.h === 24, JSON.stringify(e));
  await page.click('#ap-b [data-zip-retour]'); await sleep(300);
  await page.click('#ap-b .zip-chemin button:first-child'); await sleep(300);
  e = await page.evaluate(() => [...document.querySelectorAll('#ap-b .zip-l')].map(l => l.innerText.replace(/\s+/g, ' ').trim()));
  check('Chemin en haut cliquable : racine de l’archive (un dossier, 5 éléments)', e.length === 1 && /^TP3_M2_NOM/.test(e[0]) && /5 éléments/.test(e[0]), JSON.stringify(e));

  // ---------- 3. Le menu « … » de l'aperçu ----------
  await page.click('#ap-menu'); await sleep(400);
  const m = await page.evaluate(() => { const el = document.querySelector('#ctxmenu'); if (!el) return null; const r = el.getBoundingClientRect(); const dessus = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return { visible: r.width > 0, auDessus: !!dessus?.closest('#ctxmenu') }; });
  check('« … » ouvre un menu, visible PAR-DESSUS l’aperçu (avant : derrière, et refermé aussitôt)', m?.visible && m.auDessus, JSON.stringify(m));
  let items = await menuTextes();
  check('Menu : explorateur Jacquard, gestionnaire de fichiers du PC (Linux ici), appli du PC, télécharger, copier le chemin', ['Ouvrir dans l’explorateur Jacquard', 'Montrer dans le gestionnaire de fichiers', 'Ouvrir avec l’appli du PC', 'Télécharger', 'Copier le chemin'].every(x => items.some(i => i.startsWith(x))) && !items.some(i => /\[off\]/.test(i)), JSON.stringify(items));
  await page.screenshot({ path: join(OUT, '3-menu-points.png') });
  await cliquerMenu(/^Montrer dans/); await sleep(2500);
  const attendu = join(RENDU, 'TP3_M2_NOM.zip');
  check('« Montrer dans le gestionnaire de fichiers » : le PC ouvre le dossier avec le zip sélectionné (chemin Linux /mnt/nas/…)', montres.includes(attendu), JSON.stringify({ montres, ouverts }));
  await page.click('#ap-menu'); await sleep(300); await cliquerMenu(/^Ouvrir avec l’appli du PC/); await sleep(2500);
  check('« Ouvrir avec l’appli du PC » : ouvert avec l’appli par défaut', ouverts.includes(attendu), JSON.stringify(ouverts));
  await page.click('#ap-menu'); await sleep(300); await cliquerMenu(/^Copier le chemin/); await sleep(800);
  const toast = await page.evaluate(() => [...document.querySelectorAll('.toast, #toasts *')].map(x => x.innerText).join(' | '));
  check('« Copier le chemin » : chemin du PC (/mnt/nas/…), pas « donnees/… »', toast.includes(attendu), toast);

  // ---------- 4. « Ouvrir dans l'explorateur Jacquard » ----------
  await page.click('#ap-menu'); await sleep(300); await cliquerMenu(/^Ouvrir dans l’explorateur Jacquard/); await sleep(2500);
  e = await page.evaluate(() => ({ hash: decodeURIComponent(location.hash), ap: document.querySelector('#apercu').hidden, sel: document.querySelector('.fx-ligne.on')?.innerText, zip: document.querySelectorAll('#fx-ap-b .zip-l').length }));
  check('Explorateur Jacquard : aperçu fermé, dossier rendu ouvert, zip sélectionné et son contenu à droite', e.ap && /#\/fichiers\/nas-projets\/jacquard\/projets\/jacquard\/donnees\/tp-m2\/rendu\/TP3_M2_NOM\.zip/.test(e.hash) && /TP3_M2_NOM\.zip/.test(e.sel || '') && e.zip >= 1, JSON.stringify(e));
  await page.screenshot({ path: join(OUT, '4-explorateur-jacquard-zip.png') });
  const avantM = montres.length;
  await page.click('#fx-apercu [data-fx-act="montrer"]'); await sleep(2500);
  check('Page Fichiers : bouton « Montrer dans le dossier » (Explorateur Windows sous Windows) → le PC montre le zip', montres.length === avantM + 1 && montres.at(-1) === attendu, JSON.stringify(montres));

  // ---------- 5. Largeur de l'aperçu de la page Fichiers ----------
  const largeur = () => page.evaluate(() => Math.round(document.querySelector('#fx-apercu').getBoundingClientRect().width));
  const avecFichier = await largeur();
  await page.click('.fx-ligne[data-fx-ligne$="TP4_M2_NOM.zip"]'); await sleep(1200);
  const autreFichier = await largeur();
  await page.click('.fx-ligne.fx-haut'); await sleep(1200);
  const vide = await largeur();
  const total = await page.evaluate(() => Math.round(document.querySelector('#fx').getBoundingClientRect().width));
  const resume = await page.evaluate(() => document.querySelector('#fx-apercu .fx-resume')?.innerText.replace(/\s+/g, ' '));
  check('Même largeur vide ou avec un fichier, quel que soit le fichier (pas de saut)', avecFichier === autreFichier && autreFichier === vide, JSON.stringify({ avecFichier, autreFichier, vide }));
  check('Largeur raisonnable : environ 40 % (avant : 1,35 part, plus que la liste)', vide / total > 0.3 && vide / total < 0.46, JSON.stringify({ vide, total }));
  check('Rien de choisi : résumé du dossier (nom, nombre, taille) au lieu d’une grande zone vide', /tp-m2/.test(resume || '') && /dossier/.test(resume || ''), resume);
  await page.screenshot({ path: join(OUT, '5-fichiers-vide.png') });
  const poignee = await page.evaluate(() => { const r = document.querySelector('#fx-poignee').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  await page.mouse.move(poignee.x, poignee.y); await page.mouse.down(); await page.mouse.move(poignee.x - 220, poignee.y, { steps: 8 }); await page.mouse.up(); await sleep(300);
  const elargi = await largeur();
  check('Poignée : glisser élargit l’aperçu', elargi > vide + 150, JSON.stringify({ vide, elargi }));
  await page.reload(); await sleep(2500);
  const apres = await largeur();
  check('Largeur retenue après rechargement', Math.abs(apres - elargi) <= 2, JSON.stringify({ elargi, apres }));
  await page.dblclick('#fx-poignee'); await sleep(300);
  check('Double-clic sur la poignée : largeur par défaut', Math.abs((await largeur()) - vide) <= 2);

  // ---------- 6. Le lien dans le chat : dossier gris et clic droit ----------
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await sleep(1800);
  await page.click('#view a.fichier-cite[data-fichier$="TP4_M2_NOM.zip"] .fc-dos'); await sleep(400);
  items = await menuTextes();
  check('Clic sur le dossier gris d’un fichier cité : « où est-il ? » (aperçu, explorateur Jacquard, gestionnaire de fichiers du PC)', items[0] === 'Aperçu' && items.some(i => i.startsWith('Ouvrir dans l’explorateur Jacquard')) && items.some(i => i.startsWith('Montrer dans')), JSON.stringify(items));
  await page.screenshot({ path: join(OUT, '6-lien-dossier.png') });
  await cliquerMenu(/^Ouvrir dans l’explorateur Jacquard/); await sleep(2500);
  e = await page.evaluate(() => ({ hash: decodeURIComponent(location.hash), sel: document.querySelector('.fx-ligne.on')?.innerText }));
  check('… explorateur Jacquard ouvert sur TP4_M2_NOM.zip (chemin relatif du projet compris)', /tp-m2\/rendu\/TP4_M2_NOM\.zip/.test(e.hash) && /TP4_M2_NOM\.zip/.test(e.sel || ''), JSON.stringify(e));
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await sleep(1800);
  await page.click('#view a.fichier-cite[data-fichier$="TP3_M2_NOM.zip"] .fc-nom', { button: 'right' }); await sleep(400);
  items = await menuTextes();
  check('Clic droit sur un fichier cité : les mêmes actions (explorateur Jacquard, PC) en plus de Télécharger', items.some(i => i.startsWith('Ouvrir dans l’explorateur Jacquard')) && items.some(i => i.startsWith('Montrer dans')) && items.some(i => i === 'Télécharger'), JSON.stringify(items));
  await page.keyboard.press('Escape');
  await page.click('#view a.lien-x', { button: 'right' }); await sleep(400);
  items = await menuTextes();
  check('Clic droit sur un chemin complet (/mnt/nas/…/rendu/) : explorateur Jacquard et gestionnaire de fichiers du PC', items.some(i => i.startsWith('Ouvrir dans l’explorateur Jacquard')) && items.some(i => i.startsWith('Montrer dans')), JSON.stringify(items));
  await page.keyboard.press('Escape');

  // ---------- 7. Téléphone : l'archive se lit aussi ----------
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await tel.addCookies((await ctx.cookies()).map(c => ({ ...c })));
  const p2 = await tel.newPage(); p2.on('pageerror', x => erreurs.push('tel: ' + x.message));
  await p2.goto(`${B}/#/p/jacquard/t/${F}`); await sleep(2000);
  await p2.tap('#view a.fichier-cite[data-fichier$="TP3_M2_NOM.zip"] .fc-nom'); await sleep(1500);
  const d2 = await p2.evaluate(() => ({ larg: document.documentElement.scrollWidth <= innerWidth + 1, lignes: document.querySelectorAll('#ap-b .zip-l').length }));
  check('Téléphone : contenu du zip lisible, sans défilement de côté', d2.lignes >= 5 && d2.larg, JSON.stringify(d2));
  await p2.screenshot({ path: join(OUT, '7-telephone-zip.png') });
  await tel.close();

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Banc sans plantage', false, e.stack || e.message);
} finally {
  try { executeur?.arreter(); } catch {}
  try { await br?.close(); } catch {}
  await arreter(); mock.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 2));
  const ko = res.filter(r => !r.ok).length;
  console.log(`\n${res.length - ko}/${res.length} vérifications OK ; captures dans ${OUT}`);
  if (ko) console.log(log.split('\n').filter(l => /rror|ERR/.test(l)).slice(-15).join('\n'));
  process.exit(ko ? 1 : 0);
}
