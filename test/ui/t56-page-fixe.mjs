// Suite 56 : la page de l'appli ne défile jamais ; seuls ses panneaux défilent.
//  Après Réglages (chaque section, molette dans la fenêtre et sur le fond), puis de retour dans un fil, la molette
//  n'emmène pas toute la page (plus de grand vide sous la barre latérale et la saisie) ; un scrollIntoView ou un
//  scrollTo qui toucherait la racine est ramené à 0.
// Usage : node test/ui/t56-page-fixe.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`;
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t56-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-de-test-t56', JACQUARD_ATTENTE_AUTO: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '', br;
const erreurs = [];
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(SRC, 'server', 'index.mjs')], { env, cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error(log.slice(-1500));
    try { await fetch(B + '/api/login/etat'); if (proc.exitCode === null) return; } catch { await sleep(200); }
  }
  throw new Error(log.slice(-1500));
}

try {
  await demarrer();
  br = await chromium.launch({ ...(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {}) });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body]);

  await page.goto(B + '/offline.html');
  // Identité AVANT toute écriture : notre processus vit, il a créé sa propre instance et la base qui répond est vierge ;
  // un autre serveur resté sur ce port ne passe pas.
  const etat0 = (await api('/api/login/etat')).j;
  if (proc.exitCode !== null || /EADDRINUSE/.test(log) || !existsSync(join(DATA, 'instance.json')) || etat0?.comptes !== 0 || etat0?.connecte) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(etat0)}`);
  await api('/api/login', 'POST', LOGIN);
  const inst = (await api('/api/instance')).j, attendu = JSON.parse(readFileSync(join(DATA, 'instance.json'), 'utf8'));
  if (!inst?.id || inst.id !== attendu.id || proc.exitCode !== null) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(inst)} ≠ ${attendu.id}`);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  check('Fil de test créé', !!F);
  await page.goto(`${B}/#/p/jacquard/t/${F}`);
  await page.waitForSelector('#input:not([hidden])', { timeout: 20000 }); await sleep(800);
  const racine = () => page.evaluate(() => ({ top: document.scrollingElement.scrollTop, left: document.scrollingElement.scrollLeft, sh: document.scrollingElement.scrollHeight, h: innerHeight }));
  // Réglages : chaque section, avec la molette dans la fenêtre et sur le fond.
  await page.evaluate(() => document.querySelector('[data-act="settings"]')?.click());
  await page.waitForSelector('#modal .reg-global', { timeout: 8000 });
  const secs = await page.$$eval('#modal .reg-menu [data-sec]', l => l.map(b => b.dataset.sec));
  const fautives = [];
  for (const s of secs) {
    await page.click(`#modal .reg-menu [data-sec="${s}"]`); await sleep(500);
    await page.mouse.move(700, 450); await page.mouse.wheel(0, 3000); await sleep(150);
    await page.mouse.move(10, 890); await page.mouse.wheel(0, 3000); await sleep(150);
    const r = await racine(); if (r.top || r.left) fautives.push(`${s}:${r.top}/${r.left}/${r.sh}>${r.h}`);
  }
  check(`Réglages (${secs.length} sections) : la page ne défile jamais`, secs.length > 3 && !fautives.length, fautives.join(' '));
  await page.keyboard.press('Escape'); await sleep(400);
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await sleep(800);
  for (const [x, y] of [[700, 450], [130, 600], [700, 880], [1300, 500]]) { await page.mouse.move(x, y); await page.mouse.wheel(0, 4000); await sleep(150); }
  let r = await racine();
  check('Retour au fil : la molette ne fait pas défiler la page', r.top === 0 && r.left === 0, JSON.stringify(r));
  // Défilement forcé de la racine (scrollIntoView d'un élément, focus) : ramené à 0 aussitôt.
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 't56-bas'; d.style.cssText = 'height:10px'; document.body.append(d); d.scrollIntoView(); window.scrollTo(0, 500); });
  await sleep(300);
  r = await racine();
  check('scrollIntoView / scrollTo sur la racine : la page revient en haut', r.top === 0 && r.left === 0, JSON.stringify(r));
  const st = await page.evaluate(() => ({ html: getComputedStyle(document.documentElement).overflow, body: getComputedStyle(document.body).overflow }));
  check('html et body ne défilent pas (overflow)', /hidden|clip/.test(st.html) && /hidden|clip/.test(st.body), JSON.stringify(st));
  check('Aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack, log.slice(-800));
} finally {
  try { await br?.close(); } catch {}
  try { proc?.kill('SIGTERM'); } catch {}
  await sleep(300);
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
