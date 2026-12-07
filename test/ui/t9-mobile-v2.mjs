// Suite 9 : MOBILE v2 (niveau appli Claude) sur une COPIE isolée de Jacquard : pièces jointes (bouton +, photo réduite,
// progression, refus des exécutables), message envoyé affiché tout de suite (et « Réessayer » en cas d'échec),
// partage Android, gestes (tiroir au glissé, menus en feuille), compression de l'interface, budgets de fluidité.
// Usage : npm run test:ui (ou node test/ui/t9-mobile-v2.mjs [dossier du code], par défaut ce dépôt)
import { chromium, devices } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, readFileSync, readdirSync, mkdtempSync, symlinkSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import http from 'node:http';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'mobile-v2'); mkdirSync(OUT, { recursive: true });
const MOCK = 7891, PORT = 7892, B = `http://127.0.0.1:${PORT}`;
const SANS_TOAST = ['--disable-features=NativeNotifications,SystemNotifications'];
const res = [], preuves = {};
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 600) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 300) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-mv2-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && (typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const attendre = async (fn, maxS = 20, pas = 300) => { for (let i = 0; i < maxS * 1000 / pas; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(pas); } return null; };

const mock = await fauxModele(MOCK);
let br, page, ctx;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'mobile-v2', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  await f(`/api/threads/${fil.id}`, { method: 'PATCH', body: { title: 'Essai pièces jointes' } });
  const pjDir = join(data, 'projets', proj.id, 'donnees', 'pieces-jointes');

  // ===== Serveur : type réel des pièces jointes =====
  const up = (nom, corps, fil_ = '') => f(`/api/projects/${proj.id}/pieces-jointes?nom=${encodeURIComponent(nom)}${fil_ ? '&fil=' + fil_ : ''}`, { method: 'POST', body: corps, headers: { 'content-type': 'application/octet-stream' } });
  check('Serveur : exécutable Windows renommé en .jpg refusé', (await up('vacances.jpg', new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0])))._status === 400);
  check('Serveur : script (#!) renommé en .txt refusé', (await up('notes.txt', new TextEncoder().encode('#!/bin/sh\nrm -rf ~\n')))._status === 400);
  check('Serveur : « image » qui n’en est pas une refusée', (await up('photo.png', new TextEncoder().encode('pas une image')))._status === 400);
  const pdf = await up('doc.pdf', new TextEncoder().encode('%PDF-1.4\n%test\n'), fil.id);
  check('Serveur : PDF accepté, rangé dans le dossier du fil', pdf._status === 201 && pdf.type === 'pdf' && pdf.chemin.startsWith(`donnees/pieces-jointes/${fil.id.slice(0, 8)}/`), JSON.stringify(pdf));
  // Interface compressée + ETag
  const brutHttp = (h) => new Promise(ok => http.get(B + '/app.js', { headers: h }, r => { let n = 0; r.on('data', c => n += c.length); r.on('end', () => ok({ status: r.statusCode, enc: r.headers['content-encoding'], etag: r.headers.etag, n })); }));
  const r1 = await brutHttp({ 'accept-encoding': 'br, gzip' }); const brut = statSync(join(app, 'web', 'app.js')).size;
  const r2 = await brutHttp({ 'accept-encoding': 'br, gzip', 'if-none-match': r1.etag });
  check('Interface compressée (brotli) et validée par ETag (304)', r1.enc === 'br' && r1.n < brut / 2.5 && r2.status === 304, `brut ${brut} → ${r1.n} octets sur le réseau, revalidation ${r2.status}`);
  preuves.compression = { app_js_brut: brut, app_js_reseau: r1.n };
  const man = await (await fetch(B + '/manifest.webmanifest')).json();
  check('Manifeste : cible de partage Android (texte, lien, fichiers)', man.share_target?.action === '/partage' && man.share_target.method === 'POST' && man.share_target.params?.files?.[0]?.name === 'fichiers');

  // ===== Téléphone =====
  br = await chromium.launch({ channel: 'chrome', headless: true, args: SANS_TOAST }).catch(() => chromium.launch({ headless: true, args: SANS_TOAST })); // conteneur jetable du NAS : Chromium de l'image
  ctx = await br.newContext({ ...devices['Pixel 7'] });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input');
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForSelector('#input');
  // Bouton + → feuille Appareil photo / Photos / Fichiers
  await page.click('#joindre'); await page.waitForSelector('#feuille.on', { timeout: 5000 });
  const choix = await page.$$eval('#feuille .f-item', l => l.map(x => x.textContent.trim()));
  await sleep(300); await page.screenshot({ path: join(OUT, 'v2-01-feuille-joindre.png') });
  check('Bouton + : feuille « Appareil photo / Photos / Fichiers »', ['Appareil photo', 'Photos', 'Fichiers'].every(t => choix.some(c => c.startsWith(t))), JSON.stringify(choix));
  const cam = await page.getAttribute('#pj-camera', 'capture'), acc = await page.getAttribute('#pj-photo', 'accept');
  check('Appareil photo (capture) et galerie (images, vidéos, plusieurs)', cam === 'environment' && /image\/\*/.test(acc) && await page.getAttribute('#pj-photo', 'multiple') !== null);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#feuille .f-item:has-text("Photos")')]);
  // Grande photo (4000×3000, ~ plusieurs Mo en PNG) fabriquée dans la page, puis un PDF
  const grande = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 4000; c.height = 3000; const x = c.getContext('2d'); for (let i = 0; i < 4000; i += 7) { x.fillStyle = `hsl(${i % 360} 70% 50%)`; x.fillRect(i, 0, 7, 3000); } for (let j = 0; j < 3000; j += 11) { x.fillStyle = `rgba(0,0,0,${(j % 7) / 10})`; x.fillRect(0, j, 4000, 3); } const b = await new Promise(ok => c.toBlob(ok, 'image/png')); return Array.from(new Uint8Array(await b.arrayBuffer())); });
  await chooser.setFiles([{ name: 'photo-plage.png', mimeType: 'image/png', buffer: Buffer.from(grande) }, { name: 'facture.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%facture\n') }]);
  const vus = await attendre(async () => (await page.$$eval('#pj .pj', l => l.map(x => x.className))).length === 2 ? true : null, 10);
  await page.screenshot({ path: join(OUT, 'v2-02-pieces-jointes-envoi.png') });
  const prets = await attendre(async () => { const c = await page.$$eval('#pj .pj', l => l.map(x => x.className)); return c.length === 2 && c.every(x => /\bok\b/.test(x)) ? c : null; }, 30);
  check('Deux pièces jointes ajoutées, envoyées dès l’ajout (état « ok »)', vus && prets, JSON.stringify(prets));
  const fichiers = existsSync(join(pjDir, fil.id.slice(0, 8))) ? readdirSync(join(pjDir, fil.id.slice(0, 8))) : [];
  const photo = fichiers.find(x => /photo-plage\.jpg$/.test(x));
  const dims = photo ? (() => { const b = readFileSync(join(pjDir, fil.id.slice(0, 8), photo)); let i = 2; while (i < b.length) { const m = b[i + 1], l = b.readUInt16BE(i + 2); if (m >= 0xc0 && m <= 0xc2) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), octets: b.length }; i += 2 + l; } return null; })() : null;
  check('Photo réduite sur le téléphone (JPEG, 2048 px max, plus légère que l’original)', dims && Math.max(dims.w, dims.h) <= 2048 && dims.octets < grande.length, JSON.stringify({ fichiers, dims, original: grande.length }));
  await page.fill('#input', 'Regarde ces fichiers');
  await page.keyboard.press('Enter');
  const vign = await attendre(async () => (await page.locator('.conv .m-pj img, .conv .m-pj .m-pj-f, .conv .m-pj > *').count()) >= 2 ? true : null, 15);
  await sleep(500); await page.screenshot({ path: join(OUT, 'v2-03-message-avec-vignettes.png') });
  check('Message envoyé avec vignettes des pièces jointes', vign);

  // ===== Message affiché tout de suite, même si le direct est coupé ; échec → Réessayer =====
  // (contexte sans service worker : sinon Playwright ne peut pas couper ni falsifier les requêtes)
  const pagePrincipale = page;
  const ctx2 = await br.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  page = await ctx2.newPage(); page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.route('**/api/events', r => r.abort());
  await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input'); await sleep(500);
  await page.fill('#input', 'Sans le direct');
  let t0 = Date.now(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('.conv .m-user')].some(x => x.textContent.includes('Sans le direct')), null, { timeout: 5000, polling: 'raf' });
  const imm = Date.now() - t0;
  const confirme = await attendre(async () => (await page.locator('.m-user-wrap.envoi').count()) === 0 && (await page.locator('.conv .m-user', { hasText: 'Sans le direct' }).count()) === 1 ? true : null, 10);
  check('Bug « message invisible » : bulle affichée tout de suite sans le direct, puis confirmée', imm < 500 && confirme, `${imm} ms`);
  await page.unroute('**/api/events'); await page.reload(); await page.waitForSelector('#input'); await sleep(800);
  await page.route(`**/api/threads/${fil.id}/messages`, r => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"serveur indisponible (test)"}' }) : r.continue());
  await page.fill('#input', 'Message qui échoue');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.m-user-wrap.echec [data-reessayer]', { timeout: 5000 });
  await page.screenshot({ path: join(OUT, 'v2-04-message-non-envoye.png') });
  await page.unroute(`**/api/threads/${fil.id}/messages`);
  await page.click('.m-user-wrap.echec [data-reessayer]');
  const repris = await attendre(async () => (await f(`/api/threads/${fil.id}`)).messages?.some(m => m.role === 'user' && m.content === 'Message qui échoue'), 10);
  check('Échec d’envoi : « non envoyé · Réessayer », puis envoyé au clic', !!repris && (await page.locator('.m-user-wrap.echec').count()) === 0);
  await ctx2.close(); page = pagePrincipale; await page.reload(); await page.waitForSelector('#input');

  // ===== Gestes : tiroir au glissé depuis le bord, menus en feuille =====
  const cdp = await ctx.newCDPSession(page);
  // Glissé simulé par des événements tactiles de la page (le Chrome sans fenêtre ne transmet pas les gestes CDP du bord).
  const glisse = async (x1, x2) => { await page.evaluate(([x1, x2]) => { const cible = document.elementFromPoint(Math.max(1, x1), 400) || document.body; const T = (x, y) => new Touch({ identifier: 1, target: cible, clientX: x, clientY: y }); const ev = (type, x, y, fini) => cible.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: fini ? [] : [T(x, y)], changedTouches: [T(x, y)] })); ev('touchstart', x1, 400); for (let k = 1; k <= 6; k++) ev('touchmove', x1 + (x2 - x1) * k / 6, 400 + k); ev('touchend', x2, 406, true); }, [x1, x2]); await sleep(350); };
  await glisse(8, 220);
  const ouvert = await page.evaluate(() => document.body.classList.contains('side-open'));
  await page.screenshot({ path: join(OUT, 'v2-05-tiroir-au-glisse.png') });
  await glisse(300, 40);
  const ferme = !(await page.evaluate(() => document.body.classList.contains('side-open')));
  check('Glisser depuis le bord gauche ouvre la liste des fils, glisser à gauche la ferme', ouvert && ferme);
  const envoyer = await page.evaluate(() => { const r = document.querySelector('#send:not([hidden]), #stop:not([hidden])').getBoundingClientRect(), c = document.querySelector('#composer .comp-box').getBoundingClientRect(); return { droite: Math.round(r.right), boite: Math.round(c.right), w: innerWidth, largeur: Math.round(r.width) }; });
  check('Zone de saisie : le bouton Envoyer est entièrement visible (44 px)', envoyer.droite <= envoyer.boite && envoyer.droite <= envoyer.w && envoyer.largeur >= 44, JSON.stringify(envoyer));
  await page.click('#pick-model'); await page.waitForSelector('#popover:not([hidden])'); await sleep(400);
  const pop = await page.evaluate(() => { const r = document.querySelector('#popover').getBoundingClientRect(); return { bas: Math.round(r.bottom), h: innerHeight, l: Math.round(r.width), w: innerWidth }; });
  await sleep(300); await page.screenshot({ path: join(OUT, 'v2-06-menu-en-feuille.png') });
  check('Menus en feuille en bas de l’écran (pleine largeur)', Math.abs(pop.bas - pop.h) <= 2 && pop.l >= pop.w - 2, JSON.stringify(pop));
  await page.keyboard.press('Escape'); await page.mouse.click(200, 200).catch(() => {});
  const tactile = await page.evaluate(() => getComputedStyle(document.querySelector('#send')).touchAction);
  check('Pas de délai de 300 ms (touch-action: manipulation)', tactile === 'manipulation', tactile);
  const meta = await page.getAttribute('meta[name=viewport]', 'content');
  check('Clavier : la page se redimensionne (interactive-widget=resizes-content)', /interactive-widget=resizes-content/.test(meta), meta);

  // ===== Partage Android (le service worker reçoit le POST /partage) =====
  await page.evaluate(async () => { const fd = new FormData(); fd.append('title', 'Article'); fd.append('text', 'À lire plus tard'); fd.append('url', 'https://example.com/article'); fd.append('fichiers', new File(['bonjour'], 'note.txt', { type: 'text/plain' })); await fetch('/partage', { method: 'POST', body: fd }); });
  await page.goto(B + '/#/partage');
  await page.waitForSelector('#feuille.on', { timeout: 10000 });
  const fPart = await page.$$eval('#feuille .f-item', l => l.map(x => x.textContent.trim()));
  await sleep(300); await page.screenshot({ path: join(OUT, 'v2-07-partage-choix-du-fil.png') });
  await page.click('#feuille .f-item:has-text("Nouveau fil")');
  const pre = await attendre(async () => { const v = await page.inputValue('#input'); const n = await page.locator('#pj .pj').count(); return /À lire plus tard/.test(v) && /example\.com/.test(v) && n === 1 ? { v, n } : null; }, 15);
  await sleep(500); await page.screenshot({ path: join(OUT, 'v2-08-partage-pret.png') });
  check('Partage Android : feuille « Nouveau fil / fil existant », puis texte, lien et fichier prêts dans la saisie', fPart.some(x => x.startsWith('Nouveau fil')) && fPart.some(x => /Annuler/.test(x)) && !!pre, JSON.stringify({ fPart, pre }));

  // ===== Budgets de fluidité (mesures t7-perf « apres ») =====
  const pf = join(OUT, 'perf-apres.json');
  if (!existsSync(pf)) console.log(`N/T   Budgets de fluidité : pas de mesures t7-perf dans ${pf} (3 vérifications sautées)`);
  if (existsSync(pf)) {
    const m = JSON.parse(readFileSync(pf, 'utf8')).mesures;
    check('Budget : réponse en flux ≥ 50 images/s, blocage < 200 ms', m.flux_reponse?.images_par_s >= 50 && m.flux_reponse?.tbt_ms < 200, JSON.stringify(m.flux_reponse));
    check('Budget : message envoyé visible en < 300 ms', m.envoi?.bulle_affichee_ms < 300, JSON.stringify(m.envoi));
    check('Budget : 60 messages au plus dans la page pour un fil de 220', m.premier_chargement?.messages_dans_le_dom <= 60, m.premier_chargement?.messages_dans_le_dom);
  }
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, 'v2-zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t9-mobile-v2.json'), JSON.stringify({ suite: 'mobile-v2', at: new Date().toISOString(), code: SRC, ok, total: res.length, res, preuves }, null, 1));
  console.log(`\n[mobile-v2] ${ok} / ${res.length} réussis`);
}
