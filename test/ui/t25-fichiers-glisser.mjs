// Suite 23 (30/11) : les fichiers affichés dans les conversations se comportent comme de VRAIS fichiers (demande de
// l’utilisateur : « quand j'appuie longtemps sur une pastille de fichier, ça sélectionne le texte ; je veux pouvoir la
// sélectionner et la déplacer comme un fichier que je récupère dans un dossier, pour le coller sur WhatsApp, Discord »).
// Copie isolée de Jacquard, faux modèle, Chromium. Trois « appareils » : navigateur de bureau (glisser = DownloadURL),
// appli de bureau SIMULÉE (window.jacquardDesktop avec les nouvelles commandes) et téléphone (appui long = menu, partage).
// Usage : node test/ui/t25-fichiers-glisser.mjs [dossier du code] ; CAPTURES=<dossier> pour enregistrer des captures.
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
const MOCK = 7985, PORT = 7986, B = `http://127.0.0.1:${PORT}`;
const CAPT = process.env.CAPTURES || null;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const UA_APPLI = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Jacquard/0.1.0 Chrome/140.0.0.0 Electron/45.5.0 Safari/537.36';
const UA_TEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';
const NOM = '2026-001_2026-11-30.html', REL = 'donnees/' + NOM, HTML = '<h1>Facture 2026-001</h1><p>du 30 novembre</p>';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-fichiers-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br;
const erreurs = [], boitesNatives = [];
const cap = (page, n) => CAPT ? page.screenshot({ path: join(CAPT, n + '.png') }) : null;
const menu = page => page.$$eval('#ctxmenu .cm-item', l => l.filter(b => !b.hidden).map(b => b.querySelector('.cm-t').textContent));
const choisir = async (page, t) => { await page.locator('#ctxmenu .cm-item', { hasText: t }).first().click(); await sleep(300); };
const apiDe = page => (p, method = 'GET', body) => page.evaluate(async ([p, method, body]) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [p, method, body]);

// Appli de bureau simulée : les trois nouvelles commandes enregistrent leurs appels.
const APPLI = () => {
  window.__appels = [];
  window.jacquardDesktop = {
    preparerFichier: async (pid, rel) => { window.__appels.push(['preparer', pid, rel]); await new Promise(r => setTimeout(r, 60)); return true; },
    glisserFichier: (pid, rel) => { window.__appels.push(['glisser', pid, rel]); },
    copierFichier: async (pid, rel) => { window.__appels.push(['copier', pid, rel]); return 'powershell'; },
    associerPC: async () => true, etatPC: async () => ({ actif: false, associe: true, racine: 'C:\\x', capacites: [] }), badge: () => {}, onDictee: () => () => {}, transcrire: async () => '', version: '45.5.0',
  };
};
// Téléphone : partage simulé (Android sait partager un fichier).
const TEL = () => {
  window.__partages = [];
  navigator.canShare = d => !!d && Array.isArray(d.files) && d.files.length > 0;
  navigator.share = async d => { window.__partages.push({ files: (d.files || []).map(f => ({ name: f.name, size: f.size, type: f.type })), url: d.url || null, title: d.title || null }); };
};

try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));

  // ---------- 1. Navigateur de bureau ----------
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  page.on('dialog', d => { boitesNatives.push(d.type() + ' ' + d.message()); d.dismiss().catch(() => {}); });
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const api = apiDe(page);
  // Fichiers de Jacquard (projet « jacquard ») : le dossier du projet est celui de l'instance d'essai.
  const dossierProjet = join(run, 'data', 'projets', 'jacquard');
  for (const d of ['donnees', 'donnees/_prive', 'Brut']) mkdirSync(join(dossierProjet, d), { recursive: true });
  writeFileSync(join(dossierProjet, REL), HTML); writeFileSync(join(dossierProjet, 'donnees', 'photo.png'), PNG);
  writeFileSync(join(dossierProjet, 'donnees', '_prive', 'x.txt'), 'privé'); writeFileSync(join(dossierProjet, 'Brut', 'b.txt'), 'brut'); writeFileSync(join(dossierProjet, '.env'), 'K=1');
  const fil = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${fil}`, 'PATCH', { title: 'Fil fichiers' });
  const aller = async (p, h) => { await p.goto(`${B}/${h}`); await p.waitForSelector('#input'); await sleep(800); };
  const envoyer = async p => {
    await p.fill('#input', `Voici les fichiers\n\n[Pièces jointes, dans le dossier du projet : ${REL}, donnees/photo.png. Lis-les avec Read si besoin.]`); await p.press('#input', 'Enter');
    await p.waitForSelector('#view .m-bot .m-body', { timeout: 20000 }); await sleep(500);
  };
  await aller(page, `#/p/jacquard/t/${fil}`);
  await envoyer(page);
  const pastille = page.locator('#view .m-pj .fcard', { hasText: NOM }).first();
  check('La pièce jointe s’affiche comme une pastille de fichier avec son nom exact', await pastille.count() === 1);
  check('L’image jointe s’affiche aussi (vignette)', await page.locator('#view .m-pj .m-pj-img').count() === 1);

  console.log('— 1. Plus de sélection de texte');
  const us = await pastille.evaluate(e => { const c = getComputedStyle(e), n = getComputedStyle(e.querySelector('.n')); return [c.userSelect, c.webkitUserSelect, c.getPropertyValue('-webkit-touch-callout'), n.userSelect]; });
  check('Pastille : user-select none (et pas de menu de sélection tactile)', us[0] === 'none' && us[1] === 'none', JSON.stringify(us));
  const box = await pastille.boundingBox();
  await page.mouse.move(box.x + 30, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width - 6, box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
  check('Glisser la souris sur la pastille ne sélectionne aucun texte', (await page.evaluate(() => getSelection().toString())).trim() === '', await page.evaluate(() => getSelection().toString()));
  await pastille.dblclick({ position: { x: 50, y: box.height / 2 } }); await sleep(200);
  const dbl = await page.evaluate(() => { const s = getSelection(); const p = document.querySelector('#view .m-pj .fcard'); return { texte: s.toString().trim(), dansPastille: !!s.rangeCount && !s.isCollapsed && s.containsNode(p, true) }; }); check('Double-clic sur le nom : le nom du fichier n’est pas sélectionné', !dbl.dansPastille, JSON.stringify(dbl));
  await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelector('#apercu') && document.querySelector('#apercu').hidden === false && document.querySelector('#ap-close')?.click()); await sleep(200);
  const texteMsg = await page.$eval('#view .m-bot .m-body', e => getComputedStyle(e).userSelect);
  check('Le texte des réponses reste sélectionnable', texteMsg !== 'none', texteMsg);

  console.log('— 2. Navigateur de bureau : glisser = vrai fichier (DownloadURL)');
  await pastille.hover(); await sleep(250);
  check('La pastille devient glissable au survol', await pastille.getAttribute('draggable') === 'true');
  const dt = await pastille.evaluate((e) => { const d = new DataTransfer(); const ev = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: d }); e.dispatchEvent(ev); return { dl: d.getData('DownloadURL'), uri: d.getData('text/uri-list'), effet: d.effectAllowed, annule: ev.defaultPrevented }; });
  const attendu = `${B}/api/projects/jacquard/telecharger?chemin=${encodeURIComponent(REL)}`;
  check('DownloadURL = « type:nom:adresse » avec le vrai nom du fichier', dt.dl === `text/html:${NOM}:${attendu}`, dt.dl);
  check('text/uri-list en secours', dt.uri === attendu, JSON.stringify(dt));
  const lu = await page.evaluate(async u => { const r = await fetch(u); return { s: r.status, t: await r.text(), cd: r.headers.get('content-disposition') }; }, attendu);
  check('L’adresse donnée au système rend bien le fichier (session de l’utilisateur)', lu.s === 200 && lu.t === HTML && /attachment/.test(lu.cd), JSON.stringify(lu));
  // Vrai glisser à la souris : l'événement dragstart réel porte les mêmes données.
  await page.evaluate(() => { window.__drag = null; window.addEventListener('dragstart', e => { window.__drag = { dl: e.dataTransfer.getData('DownloadURL'), effet: e.dataTransfer.effectAllowed, uri: e.dataTransfer.getData('text/uri-list') }; }, false); });
  await page.mouse.move(box.x + 40, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 200, box.y + 120, { steps: 8 }); await sleep(150);
  const vrai = await page.evaluate(() => window.__drag); await page.mouse.up(); await sleep(150);
  check('Vrai glisser à la souris : dragstart avec DownloadURL, text/uri-list, en copie', !!vrai && vrai.dl === `text/html:${NOM}:${attendu}` && vrai.uri === attendu && vrai.effet === 'copy', JSON.stringify(vrai));
  const img = page.locator('#view .m-pj .m-pj-img').first();
  await img.hover(); await sleep(150);
  const dti = await img.evaluate(e => { const d = new DataTransfer(); e.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: d })); return d.getData('DownloadURL'); });
  check('Image jointe : même chose (image/png:photo.png:…)', dti === `image/png:photo.png:${B}/api/projects/jacquard/telecharger?chemin=${encodeURIComponent('donnees/photo.png')}`, dti);
  // Un lien de fichier dans une phrase n'est PAS glissable (la phrase reste sélectionnable).
  await page.evaluate(() => { const p = document.createElement('p'); p.id = 'essai-lien'; p.innerHTML = 'Voir <a class="lien-f" data-fichier="donnees/note.md"><code>donnees/note.md</code></a> maintenant'; document.querySelector('#view .m-bot .m-body').append(p); });
  await page.hover('#essai-lien .lien-f'); await sleep(150);
  check('Un chemin cliquable dans une phrase n’est ni glissable ni non-sélectionnable', await page.getAttribute('#essai-lien .lien-f', 'draggable') !== 'true' && (await page.$eval('#essai-lien .lien-f', e => getComputedStyle(e).userSelect)) !== 'none');
  await cap(page, '1-pastille-bureau');

  console.log('— 3. Menu clic droit');
  await pastille.click({ button: 'right' }); await sleep(250);
  let m = await menu(page);
  check('Clic droit sur la pastille : Ouvrir, Télécharger, Copier le nom', ['Ouvrir l’aperçu', 'Télécharger', 'Copier le nom'].every(x => m.includes(x)), m.join(', '));
  check('Navigateur : pas de « Copier le fichier » (le web ne peut pas) ni de « Partager » sur PC', !m.includes('Copier le fichier') && !m.includes('Partager…'), m.join(', '));
  await cap(page, '2-menu-bureau');
  await choisir(page, 'Copier le nom');
  check('« Copier le nom » copie le nom exact', (await page.evaluate(() => navigator.clipboard.readText())) === NOM);
  await img.click({ button: 'right' }); await sleep(250); m = await menu(page);
  check('Clic droit sur l’image jointe : copier l’image + options du fichier', m.includes('Télécharger') && m.includes('Copier l’image'), m.join(', '));
  await page.keyboard.press('Escape');
  const [tel] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), (async () => { await pastille.click({ button: 'right' }); await sleep(200); await choisir(page, 'Télécharger'); })()]);
  check('« Télécharger » récupère le fichier sous son nom', !!tel && tel.suggestedFilename() === NOM, tel?.suggestedFilename());
  await pastille.click(); await sleep(600);
  check('Un clic simple ouvre toujours l’aperçu', await page.$eval('#apercu', e => !e.hidden).catch(() => false));
  await page.keyboard.press('Escape'); await sleep(200);

  console.log('— 4. Appli de bureau (nouvelle version simulée)');
  const ctxA = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', userAgent: UA_APPLI });
  await ctxA.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  await ctxA.addInitScript(APPLI);
  const pa = await ctxA.newPage();
  pa.on('pageerror', e => erreurs.push(e.message));
  await pa.goto(B + '/offline.html');
  await pa.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await aller(pa, `#/p/jacquard/t/${fil}`);
  await pa.waitForSelector('#view .m-pj .fcard', { timeout: 15000 });
  const fa = pa.locator('#view .m-pj .fcard', { hasText: NOM }).first();
  // Glisser tout de suite, avant que le fichier soit prêt : repli sur le glisser du navigateur.
  await sleep(1500); await pa.evaluate(() => { window.__appels.length = 0; });
  const tot = await fa.evaluate(e => { const d = new DataTransfer(); const ev = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: d }); e.dispatchEvent(ev); return { dl: d.getData('DownloadURL'), annule: ev.defaultPrevented, appels: window.__appels.length }; });
  check('Fichier pas encore préparé : repli sur DownloadURL, aucun glisser natif', !tot.annule && /^text\/html:/.test(tot.dl) && tot.appels === 0, JSON.stringify(tot));
  await fa.hover(); await sleep(700);
  let ap = await pa.evaluate(() => window.__appels);
  check('Souris sur la pastille : l’appli prépare le fichier (projet, chemin relatif seulement)', ap.some(a => a[0] === 'preparer' && a[1] === 'jacquard' && a[2] === REL), JSON.stringify(ap));
  const natif = await fa.evaluate(e => { const d = new DataTransfer(); const ev = new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: d }); e.dispatchEvent(ev); return { annule: ev.defaultPrevented, dl: d.getData('DownloadURL'), appels: window.__appels.filter(a => a[0] === 'glisser') }; });
  check('Fichier prêt : glisser NATIF demandé (le navigateur ne glisse plus rien lui-même)', natif.annule && natif.dl === '' && natif.appels.length === 1 && natif.appels[0][1] === 'jacquard' && natif.appels[0][2] === REL, JSON.stringify(natif));
  check('Aucune commande ne reçoit un chemin du PC ou une adresse', (await pa.evaluate(() => window.__appels)).every(a => a.length === 3 && !/[\\:]/.test(a[2]) && !/^https?:/.test(a[2])));
  await fa.click({ button: 'right' }); await sleep(250);
  m = await menu(pa);
  check('Menu dans l’appli : « Copier le fichier » en plus', m.includes('Copier le fichier') && m.includes('Télécharger') && m.includes('Copier le nom'), m.join(', '));
  await cap(pa, '3-menu-appli');
  await choisir(pa, 'Copier le fichier');
  ap = await pa.evaluate(() => window.__appels.filter(a => a[0] === 'copier'));
  check('« Copier le fichier » appelle l’appli (projet, chemin relatif)', ap.length === 1 && ap[0][1] === 'jacquard' && ap[0][2] === REL, JSON.stringify(ap));
  await ctxA.close();

  console.log('— 5. Téléphone');
  const ctxT = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', userAgent: UA_TEL, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await ctxT.addInitScript(TEL);
  const pt = await ctxT.newPage();
  pt.on('pageerror', e => erreurs.push(e.message));
  await pt.goto(B + '/offline.html');
  await pt.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await aller(pt, `#/p/jacquard/t/${fil}`);
  await pt.waitForSelector('#view .m-pj .fcard', { timeout: 15000 });
  const ft = pt.locator('#view .m-pj .fcard', { hasText: NOM }).first();
  await ft.scrollIntoViewIfNeeded();
  const tb = await ft.boundingBox();
  // Appui long réel (événements tactiles du navigateur) ; sinon un contextmenu tactile.
  const cdp = await ctxT.newCDPSession(pt);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 }] });
  await sleep(900);
  let ouvert = !!(await pt.$('#ctxmenu'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(250);
  ouvert = ouvert || !!(await pt.$('#ctxmenu'));
  if (!ouvert) {
    await ft.evaluate(e => { const r = e.getBoundingClientRect(); e.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 10, pointerType: 'touch' })); });
    await sleep(250); console.log('(appui long : contextmenu tactile simulé)');
  }
  check('Appui long sur la pastille : le menu du fichier s’ouvre (pas celui de la sélection)', !!(await pt.$('#ctxmenu')));
  check('… sans aucun texte sélectionné', (await pt.evaluate(() => getSelection().toString())).trim() === '');
  m = await menu(pt);
  check('Menu téléphone : Partager, Télécharger, Copier le nom', ['Partager…', 'Télécharger', 'Copier le nom'].every(x => m.includes(x)) && !m.includes('Copier le fichier'), m.join(', '));
  await cap(pt, '4-menu-telephone');
  await choisir(pt, 'Partager');
  const part = await pt.evaluate(() => window.__partages);
  check('« Partager… » partage le FICHIER lui-même (nom, type, taille)', part.length === 1 && part[0].files.length === 1 && part[0].files[0].name === NOM && part[0].files[0].type === 'text/html' && part[0].files[0].size === Buffer.byteLength(HTML), JSON.stringify(part));
  const ustel = await ft.evaluate(e => getComputedStyle(e).userSelect);
  check('Sur téléphone aussi : aucune sélection de texte sur la pastille', ustel === 'none', ustel);
  check('Au doigt, la pastille n’est jamais rendue glissable (l’appui long y ouvre le menu)', await ft.getAttribute('draggable') !== 'true');
  await pt.keyboard.press('Escape');
  await ctxT.close();

  console.log('— 6. Route : refus hors droits');
  const refus = async c => (await api(`/api/projects/jacquard/telecharger?chemin=${encodeURIComponent(c)}`)).status;
  check('Dossier privé, Brut, fichier secret, remontée de dossier : 403', (await Promise.all(['donnees/_prive/x.txt', 'Brut/b.txt', '.env', '../../etc/passwd'].map(refus))).every(s => s === 403));
  check('Fichier inexistant : 404', (await refus('donnees/rien.txt')) === 404);
  const sans = await fetch(attendu, { headers: { 'x-jacquard-client': '1' } });
  check('Sans session (ce qu’un agent ou un inconnu aurait) : 401', sans.status === 401, sans.status);
  check('Aucune boîte native (alert, confirm, prompt)', !boitesNatives.length, boitesNatives.join(' | '));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, 'erreurs JS : ' + erreurs.join(' | ') + ' | ' + String(e.stack || e.message).split('\n').slice(0, 3).join(' / ')); }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[fichiers-glisser] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
