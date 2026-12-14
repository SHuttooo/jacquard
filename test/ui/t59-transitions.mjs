// Suite 59 : transitions de l'interface.
//  1. Une seule source de durées : trois variables (120 à 180 ms, sortie douce) ; aucune durée écrite en dur dans les
//     feuilles de style (hors suivi en direct « linear », délais et remplissage des anneaux).
//  2. Appui visible (assombrissement) sur les boutons, sans déplacer la mise en page.
//  3. Moins de mouvement demandé par le système : plus aucune transition.
//  4. Passage d'un fil à l'autre sans image vide (pas de flash) ni décalage de mise en page.
// Usage : node test/ui/t59-transitions.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t59-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-de-test-t59', JACQUARD_ATTENTE_AUTO: '0' };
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
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(join(DATA, 'jacquard.db')); base.exec('PRAGMA busy_timeout = 5000');
  const NL = String.fromCharCode(10);
  const FB = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  const ins = base.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?1, ?2, ?3, 'jacquard', ?4, '{}', ?5)`);
  base.exec('BEGIN IMMEDIATE');
  for (const [f, nom] of [[F, 'A'], [FB, 'B']]) for (let i = 0; i < 30; i++) {
    ins.run(`t59-${nom}-u${i}`, f, 'user', `Question ${i} du fil ${nom}`, new Date(Date.now() - (90 - 2 * i) * 60000).toISOString());
    ins.run(`t59-${nom}-a${i}`, f, 'assistant', `Réponse ${i} du fil ${nom}.${NL}${NL}- un${NL}- deux`, new Date(Date.now() - (89 - 2 * i) * 60000).toISOString());
  }
  base.exec('COMMIT'); base.close();

  // 1. Feuilles de style : aucune durée de transition écrite en dur.
  const durs = [];
  for (const f of readdirSync(join(SRC, 'web')).filter(x => x.endsWith('.css'))) {
    const css = readFileSync(join(SRC, 'web', f), 'utf8');
    for (const m of css.matchAll(/transition\s*:\s*([^;}]*)/g)) for (const part of m[1].split(/,(?![^(]*\))/)) {
      if (/linear|^\s*none/.test(part)) continue;
      if (/(^|\s)\d*\.?\d+m?s\b/.test(part.replace(/var\([^)]*\)/g, ''))) durs.push(`${f} : ${part.trim()}`);
    }
  }
  check('Feuilles de style : toutes les transitions passent par les variables de durée', durs.length === 0, durs.join(' | '));

  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.reload();
  await page.waitForFunction(() => /Réponse 29 du fil A/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 20000 }); await sleep(800);
  const vars = await page.evaluate(() => { const c = getComputedStyle(document.documentElement); return ['--o-t-fast', '--o-t-base', '--o-t-mid'].map(v => c.getPropertyValue(v).trim()); });
  check('Trois durées entre 120 et 180 ms', vars.every(x => /^\d+ms$/.test(x) && parseInt(x) >= 120 && parseInt(x) <= 180), JSON.stringify(vars));
  const btn = await page.evaluate(() => { const b = document.querySelector('#send') || document.querySelector('.btn'); b.id ||= 't59-bouton'; const c = getComputedStyle(b); return { id: b.id, d: c.transitionDuration, f: c.transitionTimingFunction }; });
  check('Bouton : transition courte et douce', /^0\.1[2-8]s/.test(btn.d) && /cubic-bezier\(0\.2, 0\.7, 0\.2, 1\)/.test(btn.f), JSON.stringify(btn));

  // 2. Appui visible, sans décalage.
  const sel = '#' + btn.id;
  const r0 = await page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(','); }, sel);
  const bb = await page.$eval(sel, b => { const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(bb.x, bb.y); await page.mouse.down(); await sleep(250);
  const appui = await page.evaluate(s => { const b = document.querySelector(s), r = b.getBoundingClientRect(); return { f: getComputedStyle(b).filter, r: [r.x, r.y, r.width, r.height].map(Math.round).join(',') }; }, sel);
  await page.evaluate(() => document.addEventListener('click', e => e.preventDefault(), { capture: true, once: true }));
  await page.mouse.up(); await sleep(250);
  const relache = await page.evaluate(s => getComputedStyle(document.querySelector(s)).filter, sel);
  check('Appui : le bouton s’assombrit', /brightness\(0\.9\)/.test(appui.f) && relache === 'none', JSON.stringify({ appui, relache }));
  check('Appui : aucune taille ni position changée', appui.r === r0, `${r0} → ${appui.r}`);

  // 4. Passage d'un fil à l'autre : jamais de fil vide à l'écran, aucun décalage.
  await page.evaluate(() => {
    const s = window.__t59 = { vides: 0, images: 0, cls: 0, actif: true };
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) s.cls += e.value; }).observe({ type: 'layout-shift' }); } catch {}
    const f = () => { if (!s.actif) return; s.images++; if (!(document.querySelector('#view')?.innerText || '').trim()) s.vides++; requestAnimationFrame(f); }; requestAnimationFrame(f);
  });
  for (let i = 0; i < 3; i++) {
    await page.evaluate(f => { location.hash = `#/p/jacquard/t/${f}`; }, FB);
    await page.waitForFunction(() => /Réponse 29 du fil B/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 20000 }); await sleep(300);
    await page.evaluate(f => { location.hash = `#/p/jacquard/t/${f}`; }, F);
    await page.waitForFunction(() => /Réponse 29 du fil A/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 20000 }); await sleep(300);
  }
  const bas = await page.evaluate(() => { window.__t59.actif = false; return { ...window.__t59, cls: Math.round(window.__t59.cls * 1000) / 1000 }; });
  console.log('BASCULE ' + JSON.stringify(bas));
  check('Passage d’un fil à l’autre : aucune image avec le fil vide (pas de flash)', bas.vides === 0, JSON.stringify(bas));
  check('Passage d’un fil à l’autre : aucun décalage de mise en page', bas.cls < 0.01, JSON.stringify(bas));

  // 3. Moins de mouvement : plus aucune transition.
  await page.emulateMedia({ reducedMotion: 'reduce' }); await sleep(200);
  const reduit = await page.evaluate(s => getComputedStyle(document.querySelector(s)).transitionDuration, sel);
  check('Moins de mouvement demandé : transitions coupées', /^0s/.test(reduit), reduit);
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
