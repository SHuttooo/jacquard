// Banc de l'interface de dictée (navigateur headless, micro simulé, instance isolée sur le port 7798, base jetable).
// Mesure la fluidité pendant 12 s de dictée (longues tâches > 50 ms, images > 50 ms entre deux rafraîchissements),
// la réactivité de l'arrêt (clic → bouton relâché, micro coupé) et le délai jusqu'au texte final.
// Vérifie aussi les deux sons (départ, arrêt). Le vrai whisper n'est jamais appelé : un faux whisper-server (port 7799)
// répond en ~200 ms et vérifie que chaque morceau reçu est un WAV 16 kHz mono valide. Rien n'est intercepté dans le
// navigateur (l'interception de Playwright ajoute elle-même une longue tâche et fausserait la mesure).
// Usage : node scripts/test-dictee-ui.mjs [--lent 4]   (--lent : processeur ralenti N fois, comme un téléphone)
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 7798, B = `http://127.0.0.1:${PORT}`;
const LENT = Number(process.argv[process.argv.indexOf('--lent') + 1]) || 1;
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-dictee-ui-'));
// Navigateur : celui de Playwright s'il est installé, sinon un Chromium déjà présent (aucun téléchargement).
function navigateur() {
  if (process.env.CHROME) return process.env.CHROME;
  try { if (existsSync(chromium.executablePath())) return undefined; } catch {}
  const pw = join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const v = existsSync(pw) ? readdirSync(pw).filter(d => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of v) { const f = join(pw, d, 'chrome-win64', 'chrome.exe'); if (existsSync(f)) return f; }
  return ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0, srv, nav, faux;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom, info); } else { ko++; console.log('ÉCHEC', nom, info); } };

// Micro simulé : « parole » (bruit modulé) de 2 à 4 s séparée de pauses de 1 s, 16 kHz mono, rejouée en boucle.
function fauxMicro() {
  const SR = 16000, n = SR * 20, d = new Int16Array(n);
  let x = 0, graine = 1;
  const alea = () => ((graine = (graine * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (const [deb, fin] of [[0.5, 3.5], [4.5, 8], [9, 11], [12, 16], [17, 19.5]])
    for (let i = deb * SR; i < fin * SR; i++) { x = 0.6 * x + 0.4 * alea(); d[i] = x * 9000 * (0.6 + 0.4 * Math.sin(i / SR * 2 * Math.PI * 4)); }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + n * 2, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(n * 2, 40);
  const f = join(TDIR, 'micro.wav'); writeFileSync(f, Buffer.concat([h, Buffer.from(d.buffer)])); return f;
}

try {
  // Faux whisper-server : ~200 ms par requête, comme le serveur Vulkan du PC.
  let nReq = 0, nWavKo = 0;
  faux = createServer((req, res) => {
    const parts = []; req.on('data', d => parts.push(d)); req.on('end', async () => {
      const b = Buffer.concat(parts), i = b.indexOf('RIFF');
      nReq++; if (i < 0 || b.readUInt32LE(i + 24) !== 16000 || b.readUInt16LE(i + 22) !== 1 || b.readUInt32LE(i + 40) % 2) nWavKo++;
      await sleep(200); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ text: ' texte dicté' }));
    });
  }).listen(7799, '127.0.0.1');
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')],
    { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: randomBytes(8).toString('hex'), JACQUARD_WHISPER_URL: 'http://127.0.0.1:7799' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');

  nav = await chromium.launch({ executablePath: navigateur(), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fauxMicro()}`, '--autoplay-policy=user-gesture-required'] });
  const ctx = await nav.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
  const r = await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  check('connexion à l’instance de test', r.ok(), String(r.status()));
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    // Sons : on compte les oscillateurs démarrés (sans rien changer à leur rendu).
    window.__sons = [];
    const AC = window.AudioContext;
    const co = AC.prototype.createOscillator;
    AC.prototype.createOscillator = function () { const o = co.call(this); const st = o.start.bind(o); o.start = (...a) => { window.__sons.push({ t: performance.now(), sr: this.sampleRate, etat: this.state }); return st(...a); }; return o; };
    window.__clics = []; addEventListener('click', () => window.__clics.push(performance.now()), true);
    window.__lt = [];
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push({ t: e.startTime, d: e.duration }); }).observe({ type: 'longtask', buffered: true });
  });
  await page.goto(B + '/');
  await page.waitForSelector('#mic', { state: 'visible', timeout: 15000 });
  await sleep(6000); // laisse l'interface finir son chargement (sinon ses propres tâches tombent dans la mesure)
  if (LENT > 1) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: LENT }); }

  // --- Départ ---
  await page.click('#mic');
  await page.waitForSelector('#rec:not([hidden])', { timeout: 5000 }); // micro ouvert (même point de départ avant/après)
  const sonsDepart = await page.evaluate(() => window.__sons.length);
  // Fenêtre de mesure : 12 s de dictée (images et longues tâches).
  const mesure = await page.evaluate(async () => {
    const debut = performance.now(), ims = [];
    let prec = debut;
    await new Promise(fin => { const f = now => { ims.push(now - prec); prec = now; if (now - debut < 12000) requestAnimationFrame(f); else fin(); }; requestAnimationFrame(f); });
    const lt = window.__lt.filter(e => e.t >= debut);
    const tri = ims.slice().sort((a, b) => a - b);
    return { images: ims.length, saccades: ims.filter(x => x > 50).length, p95: tri[Math.floor(tri.length * 0.95)], pire: tri.at(-1),
      longues: lt.length, longuesMs: Math.round(lt.reduce((s, e) => s + e.d, 0)), quand: lt.map(e => `${Math.round(e.t - debut)} ms (${Math.round(e.d)} ms)`).join(', '), lentes: ims.map((x, i) => [i, x]).filter(([, x]) => x > 50).map(([i, x]) => `${Math.round(ims.slice(0, i + 1).reduce((a, b) => a + b, 0))} ms`).join(', '), partiel: document.querySelector('#rec-txt .partiel')?.textContent || '' };
  });
  // --- Arrêt : clic → bouton relâché, micro coupé, puis texte final ---
  const arret = await page.evaluate(() => new Promise(res => {
    const mic = document.querySelector('#mic'), t = performance.now(), out = {};
    const ob = new MutationObserver(() => { if (!mic.classList.contains('rec') && out.bouton == null) out.bouton = performance.now() - t; if (document.querySelector('#rec').hidden && out.final == null) { out.final = performance.now() - t; ob.disconnect(); res(out); } });
    ob.observe(document.querySelector('#composer') || document.body, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] });
    mic.click();
    out.sync = performance.now() - t;
    setTimeout(() => res(out), 5000);
  }));
  await sleep(300);
  const fin = await page.evaluate(() => ({ sons: window.__sons, clics: window.__clics, texte: document.querySelector('#input').value }));

  console.log(`\nProcesseur ralenti ×${LENT}. Pendant 12 s de dictée :`);
  console.log(`  images ${mesure.images}, saccades (> 50 ms) ${mesure.saccades}, p95 ${mesure.p95?.toFixed(1)} ms, pire ${mesure.pire?.toFixed(1)} ms`);
  console.log(`  longues tâches ${mesure.longues} (${mesure.longuesMs} ms au total)${mesure.longues ? ' à ' + mesure.quand : ''}${mesure.lentes ? ' ; images lentes à ' + mesure.lentes : ''}`);
  console.log(`  arrêt : clic traité en ${arret.sync?.toFixed(1)} ms, bouton relâché ${arret.bouton?.toFixed(1)} ms, texte final ${arret.final?.toFixed(0)} ms`);
  console.log(`  requêtes whisper : ${nReq} (WAV invalides : ${nWavKo}) ; sons joués : ${fin.sons.length}\n`);
  check('partiel affiché en gris pendant la dictée', /texte dicté/.test(mesure.partiel), JSON.stringify(mesure.partiel));
  check('WAV envoyés valides (16 kHz mono)', nReq > 3 && nWavKo === 0, `${nReq} requêtes`);
  check('texte final inséré dans la zone de saisie', /texte dicté/.test(fin.texte), JSON.stringify(fin.texte));
  check('arrêt : bouton relâché en moins de 50 ms', arret.bouton != null && arret.bouton < 50 * LENT, `${arret.bouton?.toFixed(1)} ms`);
  check('arrêt : texte final en moins de 600 ms (whisper simulé à 200 ms)', arret.final != null && arret.final < 600 * LENT, `${arret.final?.toFixed(0)} ms`);
  if (process.argv.includes('--sons')) {
    check('son de départ joué au clic', sonsDepart >= 1, String(sonsDepart));
    check('son d’arrêt joué au second clic', fin.sons.length >= 2 && fin.sons.at(-1).t > fin.sons[0].t, String(fin.sons.length));
    check('sons : contexte audio actif (pas suspendu) au clic', fin.sons.every(s => s.etat === 'running'), JSON.stringify(fin.sons.map(s => s.etat)));
    const dSon = fin.sons[0]?.t - fin.clics[0];
    check('son de départ immédiat (< 20 ms après le clic)', dSon >= 0 && dSon < 20 * LENT, `${dSon?.toFixed(1)} ms`);
  }
} catch (e) { ko++; console.log('ÉCHEC', e.stack || e.message); }
finally {
  await nav?.close().catch(() => {});
  faux?.close();
  if (srv) { srv.kill(); await new Promise(r => srv.once('exit', r)); }
  try { rmSync(TDIR, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
}
