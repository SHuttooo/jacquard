// Suite 32 : choix du micro de la dictée (web/micro.js), sur une instance isolée (port 7794, base jetable, faux whisper).
// Chromium avec faux périphériques (--use-fake-device-for-media-stream, --use-fake-ui-for-media-stream).
// Vérifie : la liste des micros (flèche ▾ et clic droit), le choix, la persistance (localStorage), le micro retrouvé
// par son libellé quand son identifiant change, le retour au défaut + toast quand il est débranché (devicechange),
// la ligne « Autoriser le micro pour voir les noms » sans permission, Réglages › Dictée (liste + vumètre), et que
// TOUTES les captures de la dictée (clic, Ctrl+Espace, raccourci de l'appli de bureau) passent le micro choisi
// à getUserMedia (espion sur getUserMedia, contrainte deviceId.exact).
// Usage : node test/ui/t32-choix-micro.mjs   (captures dans test/resultats/choix-micro)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';
import { sleep } from './lib.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const PORT = 7794, WH = 7795, B = `http://127.0.0.1:${PORT}`;
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-t32-'));
const OUT = join(ROOT, 'test', 'resultats', 'choix-micro'); mkdirSync(OUT, { recursive: true });
let ok = 0, ko = 0, srv, nav, faux, slog = '', nWhisper = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK   ', nom, info ? '— ' + info : ''); } else { ko++; console.log('ÉCHEC', nom, info ? '— ' + info : ''); } return !!cond; };
function navigateur() {
  if (process.env.CHROME) return process.env.CHROME;
  try { if (existsSync(chromium.executablePath())) return undefined; } catch {}
  const pw = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const v = existsSync(pw) ? readdirSync(pw).filter(d => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of v) { const f = join(pw, d, 'chrome-win64', 'chrome.exe'); if (existsSync(f)) return f; }
  return ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
}
const attendre = async (fn, maxMs = 5000, pas = 100) => { for (let t = 0; t < maxMs; t += pas) { const v = await fn().catch(() => null); if (v) return v; await sleep(pas); } return null; };

// Espions installés avant le chargement de la page : chaque appel à getUserMedia (contraintes + micro obtenu),
// et une liste de micros « débranchés » que enumerateDevices ne montre plus.
const ESPIONS = () => {
  window.__gum = []; window.__debranches = [];
  const md = navigator.mediaDevices;
  const gum = md.getUserMedia.bind(md), en = md.enumerateDevices.bind(md);
  md.getUserMedia = async c => { const e = { c: JSON.parse(JSON.stringify(c)) }; window.__gum.push(e); const s = await gum(c); window.__sansNoms = false; e.label = s.getAudioTracks()[0]?.label || ''; e.id = s.getAudioTracks()[0]?.getSettings().deviceId || ''; return s; };
  // __sansNoms : comme un navigateur à qui la permission n'a pas encore été donnée (une entrée muette, sans identifiant
  // ni nom) ; le premier getUserMedia accordé lève ce masque. (Le drapeau --use-fake-ui-for-media-stream donne sinon les noms.)
  md.enumerateDevices = async () => window.__sansNoms ? [{ kind: 'audioinput', deviceId: '', groupId: '', label: '' }] : (await en()).filter(d => !window.__debranches.includes(d.label));
};

async function menuMicros(page, comment = 'fleche') {
  if (comment === 'fleche') await page.click('#mic-choix'); else await page.click('#mic', { button: 'right' });
  await page.waitForSelector('#popover:not([hidden]) .micro-pop', { timeout: 4000 });
  await sleep(150);
  return page.evaluate(() => [...document.querySelectorAll('#popover .pop-item')].map(b => ({ v: b.dataset.v, nom: b.querySelector('span')?.firstChild?.textContent || b.textContent, coche: !!b.querySelector('.chk') })));
}
const fermerMenu = page => page.keyboard.press('Escape');
const choix = page => page.evaluate(() => JSON.parse(localStorage.getItem('jacquard.micro') || 'null'));
async function dicter(page, comment = 'clic') {
  const n = await page.evaluate(() => window.__gum.length);
  if (comment === 'clic') await page.click('#mic');
  else if (comment === 'ctrl') { await page.focus('#input'); await page.keyboard.press('Control+Space'); }
  await page.waitForSelector('#rec:not([hidden])', { timeout: 6000 });
  await sleep(400);
  if (comment === 'clic') await page.click('#mic'); else await page.keyboard.press('Control+Space');
  await page.waitForSelector('#rec', { state: 'hidden', timeout: 6000 }).catch(() => {});
  await sleep(200);
  return page.evaluate(n => window.__gum.slice(n), n);
}

try {
  faux = createServer((req, res) => { nWhisper++; req.resume(); req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: ' essai' })); }); }).listen(WH, '127.0.0.1');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')],
    { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: randomBytes(8).toString('hex'), JACQUARD_WHISPER_URL: `http://127.0.0.1:${WH}` }, stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', d => slog += d); srv.stderr.on('data', d => slog += d);
  for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { await sleep(200); } }

  nav = await chromium.launch({ executablePath: navigateur(), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=NativeNotifications,SystemNotifications'] });
  const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
  const r = await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  check('connexion à l’instance de test', r.ok(), String(r.status()));
  const page = await ctx.newPage();
  const erreurs = []; page.on('pageerror', e => erreurs.push(e.message));
  await page.addInitScript(ESPIONS);
  await page.goto(B + '/');
  await page.waitForSelector('#mic', { state: 'visible', timeout: 15000 });
  await sleep(2500);

  // --- 1. Flèche ▾ à côté du micro, menu compact ---
  const geo = await page.evaluate(() => { const a = document.querySelector('#mic').getBoundingClientRect(), b = document.querySelector('#mic-choix').getBoundingClientRect(); return { a: [a.left, a.right, a.top], b: [b.left, b.right, b.top, b.width] }; });
  check('flèche ▾ collée à droite du micro', geo.b[0] >= geo.a[1] - 8 && geo.b[0] <= geo.a[1] + 4 && geo.b[3] <= 20, JSON.stringify(geo));
  const LISTE = pg => pg.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && !['default', 'communications', ''].includes(d.deviceId)).map(d => ({ id: d.deviceId, label: d.label })));
  let vrais = await LISTE(page);
  // L'identifiant d'un micro peut changer d'un chargement à l'autre (Chromium de test : à chaque rechargement) :
  // après chaque rechargement, on relit les identifiants et on retrouve le micro visé par son libellé.
  const relire = async () => { vrais = await LISTE(page); cible = vrais.find(v => v.label === cible.label) || cible; };
  console.log('      micros simulés :', vrais.map(m => m.label).join(' | '));
  let m = await menuMicros(page);
  await page.screenshot({ path: join(OUT, '1-menu-micros.png'), clip: await page.evaluate(() => { const r = document.querySelector('#popover').getBoundingClientRect(), c = document.querySelector('#composer').getBoundingClientRect(); return { x: Math.max(0, Math.min(r.left, c.left) - 10), y: Math.max(0, r.top - 10), width: Math.max(r.right, c.right) - Math.min(r.left, c.left) + 20, height: c.bottom - r.top + 20 }; }) });
  check('menu : « Par défaut du système » en tête, coché au départ', m[0]?.v === '' && /Par défaut du système/.test(m[0]?.nom) && m[0].coche, JSON.stringify(m[0]));
  check('menu : un élément par micro, avec son nom', vrais.length >= 1 && vrais.every(v => m.some(x => x.v === v.id && x.nom === v.label)), JSON.stringify(m.map(x => x.nom)));
  check('menu : pas de ligne « Autoriser » quand les noms sont visibles', !m.some(x => x.v === '__autoriser'));
  await fermerMenu(page); await sleep(150);
  check('Échap referme le menu', await page.evaluate(() => document.querySelector('#popover').hidden));

  // --- 2. Clic droit sur le micro : le même menu (pas le menu contextuel général) ---
  m = await menuMicros(page, 'clic-droit');
  check('clic droit sur le micro : menu des micros', m.length === vrais.length + 1 && !(await page.evaluate(() => !!document.querySelector('#ctxmenu:not([hidden])'))), String(m.length));

  // --- 3. Choix d'un micro ---
  let cible = vrais.at(-1);
  await page.click(`#popover .pop-item[data-v="${cible.id}"]`);
  await sleep(200);
  let c = await choix(page);
  check('choix gardé dans localStorage (identifiant + libellé)', c?.id === cible.id && c?.label === cible.label, JSON.stringify(c));
  m = await menuMicros(page);
  check('menu : le micro choisi est coché, plus le défaut', m.find(x => x.v === cible.id)?.coche && !m[0].coche);
  await fermerMenu(page);
  check('titre de la flèche : le micro choisi', (await page.getAttribute('#mic-choix', 'title')).includes(cible.label));

  // --- 4. La dictée utilise le micro choisi : clic, Ctrl+Espace, raccourci de l'appli de bureau ---
  let g = await dicter(page, 'clic');
  check('dictée (clic) : getUserMedia avec deviceId.exact du micro choisi', g.length === 1 && g[0].c.audio?.deviceId?.exact === cible.id, JSON.stringify(g.map(x => x.c)));
  check('dictée (clic) : réglages de la dictée gardés (mono, écho, bruit)', g[0]?.c.audio?.channelCount === 1 && g[0]?.c.audio?.echoCancellation === true && g[0]?.c.audio?.noiseSuppression === true);
  check('dictée (clic) : le flux obtenu vient bien de ce micro', g[0]?.id === cible.id, `${g[0]?.label} / ${g[0]?.id?.slice(0, 8)}`);
  g = await dicter(page, 'ctrl');
  check('dictée (Ctrl+Espace) : micro choisi', g.length === 1 && g[0].c.audio?.deviceId?.exact === cible.id, JSON.stringify(g.map(x => x.c)));
  // Appli de bureau : Ctrl+Alt+D → preload « jacquardDesktop.onDictee » → startRec (même chemin) ; vérifié par le code :
  const src = await (await fetch(B + '/app.js')).text();
  check('aucune capture de la dictée n’appelle getUserMedia en direct (tout passe par ouvrirMicro)', !/mediaDevices\.getUserMedia\(/.test(src) && /REC\.stream = await ouvrirMicro\(/.test(src) && /onDictee\?\.\(\(\) => \{[^}]*startRec\(\)/.test(src));

  // --- 5. Persistance après rechargement ---
  await page.reload(); await page.waitForSelector('#mic', { state: 'visible' }); await sleep(1500); await relire();
  c = await choix(page);
  check('persistance : choix toujours dans localStorage après rechargement', c?.label === cible.label, JSON.stringify(c));
  m = await menuMicros(page); await fermerMenu(page);
  check('persistance : micro choisi coché après rechargement', m.find(x => x.v === cible.id)?.coche);

  // --- 6. Identifiant changé : retrouvé par le libellé ---
  await page.evaluate(l => localStorage.setItem('jacquard.micro', JSON.stringify({ id: 'ancien-identifiant-xyz', label: l })), cible.label);
  await page.reload(); await page.waitForSelector('#mic', { state: 'visible' }); await sleep(1500); await relire();
  m = await menuMicros(page); await fermerMenu(page);
  c = await choix(page);
  check('identifiant changé : micro retrouvé par son libellé (coché)', m.find(x => x.v === cible.id)?.coche, JSON.stringify(m));
  check('identifiant changé : nouvel identifiant enregistré', c?.id === cible.id, JSON.stringify(c));
  g = await dicter(page, 'clic');
  check('identifiant changé : la dictée prend le bon micro', g[0]?.c.audio?.deviceId?.exact === cible.id);

  // --- 7. Micro débranché : retour au défaut + toast discret (devicechange) ---
  await page.evaluate(l => { window.__debranches.push(l); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); }, cible.label);
  const toast = await attendre(() => page.evaluate(() => [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent).find(t => /débranché/.test(t))), 4000);
  c = await choix(page);
  check('débranché : toast discret', !!toast && !(await page.evaluate(() => !!document.querySelector('#toasts .toast.bad'))), toast || '');
  await page.screenshot({ path: join(OUT, '3-debranche-toast.png') });
  check('débranché : retour à « Par défaut » (choix effacé)', c === null, JSON.stringify(c));
  m = await menuMicros(page); await fermerMenu(page);
  check('débranché : menu sans ce micro, défaut coché', m[0].coche && !m.some(x => x.v === cible.id), JSON.stringify(m.map(x => x.nom)));
  g = await dicter(page, 'clic');
  check('débranché : dictée sur le micro par défaut (sans deviceId)', g.length === 1 && !g[0].c.audio?.deviceId, JSON.stringify(g.map(x => x.c)));
  // Rebranché : il revient dans la liste
  await page.evaluate(() => { window.__debranches = []; navigator.mediaDevices.dispatchEvent(new Event('devicechange')); }); await sleep(500);
  m = await menuMicros(page); await fermerMenu(page);
  check('rebranché : de nouveau dans la liste', m.some(x => x.v === cible.id));

  // --- 8. Identifiant gardé mais refusé par le navigateur (OverconstrainedError) : repli sur le défaut ---
  await page.evaluate(() => localStorage.setItem('jacquard.micro', JSON.stringify({ id: 'inconnu-123', label: '' })));
  g = await dicter(page, 'clic');
  check('micro introuvable : dictée tout de même lancée sur le défaut', g.length >= 1 && !g.at(-1).c.audio?.deviceId, JSON.stringify(g.map(x => x.c)));
  check('micro introuvable : choix effacé', (await choix(page)) === null);

  // --- 9. Réglages › Dictée : même choix + vumètre de test ---
  await page.evaluate(() => localStorage.removeItem('jacquard.micro'));
  await page.click('[data-act="settings"]'); await page.waitForSelector('#modal .reg-menu');
  await page.click('#modal .reg-menu [data-sec="dictee"]');
  await page.waitForSelector('#micro-sel option', { state: 'attached', timeout: 8000 });
  await sleep(500);
  const opts = await page.evaluate(() => [...document.querySelectorAll('#micro-sel option')].map(o => ({ v: o.value, t: o.textContent })));
  check('Réglages : la liste des micros (défaut + chaque micro)', opts[0]?.v === '' && vrais.every(v => opts.some(o => o.v === v.id && o.t === v.label)), JSON.stringify(opts.map(o => o.t)));
  check('Réglages : le lexique reste affiché dessous', await attendre(() => page.evaluate(() => !!document.querySelector('#dictee .lx-ajout')), 5000));
  await page.selectOption('#micro-sel', cible.id); await sleep(200);
  check('Réglages : choisir dans la liste mémorise le micro', (await choix(page))?.id === cible.id);
  const n0 = await page.evaluate(() => window.__gum.length), w0 = nWhisper;
  await page.click('#micro-test');
  const niveau = await attendre(() => page.evaluate(() => parseFloat(document.querySelector('.micro-vu i').style.width) > 0 && document.querySelector('.micro-vu i').style.width), 4000);
  check('Réglages : le vumètre bouge pendant le test', !!niveau, String(niveau));
  const gt = await page.evaluate(n => window.__gum.slice(n), n0);
  check('Réglages : le test écoute le micro choisi', gt[0]?.c.audio?.deviceId?.exact === cible.id);
  await page.screenshot({ path: join(OUT, '2-reglages-dictee.png'), clip: await page.evaluate(() => { const r = document.querySelector('#reg-b').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(360, r.height) }; }) });
  await sleep(1200);
  check('Réglages : rien n’est enregistré ni envoyé (aucune requête de transcription pendant le test)', nWhisper === w0, `${nWhisper - w0} requête(s)`);
  await page.click('#micro-test'); await sleep(200);
  check('Réglages : « Arrêter le test » coupe le micro', await page.evaluate(() => document.querySelector('#micro-test').textContent === 'Tester' && document.querySelector('.micro-vu i').style.width === '0%'));
  await page.keyboard.press('Escape');

  // --- 10. Sans permission : les noms sont vides → ligne « Autoriser le micro pour voir les noms » ---
  const ctx2 = await nav.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx2.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p2 = await ctx2.newPage(); p2.on('pageerror', e => erreurs.push(e.message));
  await p2.addInitScript(ESPIONS);
  await p2.addInitScript(() => { window.__sansNoms = true; });
  await p2.goto(B + '/'); await p2.waitForSelector('#mic', { state: 'visible', timeout: 15000 }); await sleep(1500);
  const sansNoms = await p2.evaluate(async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput').every(d => !d.label));
  if (sansNoms) {
    m = await menuMicros(p2);
    check('sans permission : ligne « Autoriser le micro pour voir les noms »', m.some(x => x.v === '__autoriser' && /Autoriser le micro pour voir les noms/.test(x.nom)), JSON.stringify(m));
    await p2.screenshot({ path: join(OUT, '4-autoriser.png'), clip: await p2.evaluate(() => { const r = document.querySelector('#popover').getBoundingClientRect(); return { x: Math.max(0, r.left - 10), y: Math.max(0, r.top - 10), width: r.width + 20, height: r.height + 70 }; }) });
    await ctx2.grantPermissions(['microphone']);
    await p2.click('#popover .pop-item[data-v="__autoriser"]');
    await p2.waitForSelector('#popover:not([hidden]) .micro-pop', { timeout: 4000 }); await sleep(300);
    m = await p2.evaluate(() => [...document.querySelectorAll('#popover .pop-item')].map(b => ({ v: b.dataset.v, nom: b.querySelector('span')?.firstChild?.textContent })));
    check('après « Autoriser » : les noms apparaissent, la ligne disparaît', !m.some(x => x.v === '__autoriser') && vrais.every(v => m.some(x => x.nom === v.label)), JSON.stringify(m.map(x => x.nom)));
    check('« Autoriser » : le micro de la demande est rendu aussitôt (rien n’est gardé)', await p2.evaluate(() => window.__gum.length === 1));
  } else check('sans permission : noms vides (navigateur de test)', false, 'les noms sont déjà visibles sans permission');
  await ctx2.close();

  // --- 11. Téléphone : la flèche tient dans la barre de saisie (375 px) ; à 360 px elle laisse la place, l'appui long reste ---
  await page.setViewportSize({ width: 375, height: 740 }); await sleep(600);
  const mesureTel = () => page.evaluate(() => { const e = document.querySelector('#mic-choix'), b = e.getBoundingClientRect(), s = document.querySelector('#send').getBoundingClientRect(), bar = document.querySelector('#composer .comp-bar'); return { vis: getComputedStyle(e).display !== 'none', b: [Math.round(b.left), Math.round(b.right)], send: [Math.round(s.left), Math.round(s.right)], w: innerWidth, ov: document.documentElement.scrollWidth > innerWidth || bar.scrollWidth > bar.clientWidth + 1 }; });
  let tel = await mesureTel();
  check('téléphone (375 px) : flèche et Envoyer visibles, barre sans débordement', tel.vis && tel.b[1] <= tel.send[0] + 1 && tel.send[1] <= tel.w && !tel.ov, JSON.stringify(tel));
  await page.screenshot({ path: join(OUT, '5-telephone-375.png'), clip: await page.evaluate(() => { const r = document.querySelector('#composer').getBoundingClientRect(); return { x: 0, y: r.top - 6, width: innerWidth, height: r.height + 12 }; }) });
  await page.setViewportSize({ width: 360, height: 740 }); await sleep(600);
  tel = await mesureTel();
  check('téléphone (360 px) : barre sans débordement (flèche masquée)', !tel.vis && !tel.ov, JSON.stringify(tel));
  await page.dispatchEvent('#mic', 'contextmenu');
  check('téléphone (360 px) : appui long (menu contextuel) sur le micro → menu des micros', !!(await page.waitForSelector('#popover:not([hidden]) .micro-pop', { timeout: 3000 }).catch(() => null)));
  await fermerMenu(page);

  check('aucune erreur JavaScript dans la page', erreurs.length === 0, erreurs.join(' | '));
} catch (e) { ko++; console.log('ÉCHEC', e.stack || e.message); console.log(slog.slice(-1500)); }
finally {
  await nav?.close().catch(() => {});
  faux?.close();
  if (srv) { srv.kill(); await new Promise(r => srv.once('exit', r)); }
  try { rmSync(TDIR, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} OK, ${ko} échec(s) ; captures : ${OUT}`);
  process.exit(ko ? 1 : 0);
}
