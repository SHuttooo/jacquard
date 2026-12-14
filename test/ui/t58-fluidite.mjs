// Suite 58 : le fil reste fluide pendant que l'agent écrit, et un long fil s'ouvre sans à-coups.
//  1. En bas : la vue suit le texte jusqu'au bout.
//  2. Remonté : le message lu ne bouge pas d'un pixel pendant toute la réponse ; « Jacquard écrit… » ramène en bas.
//  3. Images et pages intégrées dans la réponse en cours : jamais recréées ni rechargées (pas de clignotement).
//  4. Mesures (affichées, et bornes de régression) : tâches longues (> 50 ms), images sautées (> 50 ms entre deux images),
//     décalages de mise en page (CLS), taille du DOM, ouverture d'un long fil, passage d'un fil à l'autre.
// La réponse « s'écrit » par les vrais événements du flux (stream_start, delta, message, busy) remis au client tel que le
// serveur les envoie, morceau par morceau : rendu réel de Jacquard, cadence maîtrisée. Usage : node test/ui/t58-fluidite.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`;
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };
const NL = String.fromCharCode(10), F3 = '`'.repeat(3);

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 500) : ''); }
  return !!cond;
};
const mesures = {};

// Réponse riche écrite morceau par morceau : texte, image, page intégrée, code, tableau, puis beaucoup de texte.
const para = i => `Paragraphe ${i} : la réponse continue de s'écrire pendant que tu lis plus haut, avec assez de mots pour remplir une ligne entière et un peu plus.`;
const REPONSE = [
  'Voici le bilan demandé.', '', '![Courbe](img/courbe.png)', '', '![Démo](pages/demo.page.html)', '',
  F3 + 'js', 'const total = lignes.reduce((a, b) => a + b, 0);', F3, '',
  '| Poste | Montant |', '| --- | --- |', '| Loyer | 700 |', '| Courses | 300 |', '',
  ...Array.from({ length: 40 }, (_, i) => para(i) + NL),
].join(NL);
const MORCEAU = 18, PAS_MS = 30;
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t58-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-de-test-t58', JACQUARD_ATTENTE_AUTO: '0' };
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

// Sondes posées avant le chargement de Jacquard : tâches longues, décalages de mise en page, images et cadres recréés
// ou rechargés, temps entre deux images. Chaque phase remet les compteurs à zéro (__sonde.zero()).
const SONDE = () => {
  const ES = window.EventSource; window.__es = []; window.EventSource = class extends ES { constructor(...a) { super(...a); window.__es.push(this); } };
  window.__emettre = ev => window.__es.at(-1)?.onmessage?.(new MessageEvent('message', { data: JSON.stringify(ev) }));
  const s = window.__sonde = { lt: [], cls: 0, retires: 0, cadresCharges: 0, gaps: [], actif: false };
  s.zero = () => { s.lt = []; s.cls = 0; s.retires = 0; s.cadresCharges = 0; s.gaps = []; s.journal = []; };
  s.journal = [];
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) s.lt.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) s.cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  document.addEventListener('load', e => { if (e.target?.tagName === 'IFRAME' && e.target.closest?.('#view')) { s.cadresCharges++; s.journal.push('charge ' + (e.target.closest('[data-cle]')?.dataset.cle || '?') + ' ' + Math.round(performance.now())); } }, true);
  new MutationObserver(ms => {
    for (const m of ms) for (const n of m.removedNodes) {
      if (n.nodeType !== 1 || !m.target.isConnected || !m.target.closest?.('#view')) continue;
      if (/^(IMG|IFRAME)$/.test(n.tagName) || n.querySelector?.('img, iframe')) { s.retires++; s.journal.push('retire ' + n.tagName + ' de ' + (m.target.closest('[data-cle]')?.dataset.cle || m.target.id || m.target.className) + ' ' + Math.round(performance.now())); }
    }
  }).observe(document, { childList: true, subtree: true });
  let t0 = 0; const boucle = t => { if (s.actif && t0) s.gaps.push(t - t0); t0 = t; requestAnimationFrame(boucle); }; requestAnimationFrame(boucle);
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PAGE_DEMO = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;font:14px sans-serif}.b{height:240px;background:linear-gradient(#9fb2ff,#ffd59f)}</style></head><body><div class="b">Démo intégrée</div></body></html>';

try {
  await demarrer();
  br = await chromium.launch({ ...(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {}) });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  await ctx.addInitScript(SONDE);
  const page = await ctx.newPage();
  page.on('pageerror', e => { if (!/serviceWorker.*sandboxed/.test(e.message)) erreurs.push(e.message); });
  const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body]);

  await page.goto(B + '/offline.html');
  // Identité AVANT toute écriture : notre processus vit, il a créé sa propre instance et la base qui répond est vierge.
  const etat0 = (await api('/api/login/etat')).j;
  if (proc.exitCode !== null || /EADDRINUSE/.test(log) || !existsSync(join(DATA, 'instance.json')) || etat0?.comptes !== 0 || etat0?.connecte) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(etat0)}`);
  await api('/api/login', 'POST', LOGIN);
  const inst = (await api('/api/instance')).j, attendu = JSON.parse(readFileSync(join(DATA, 'instance.json'), 'utf8'));
  if (!inst?.id || inst.id !== attendu.id || proc.exitCode !== null) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(inst)} ≠ ${attendu.id}`);
  const FA = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  const FB = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  check('Fils de test créés', !!FA && !!FB);

  const base = new DatabaseSync(join(DATA, 'jacquard.db')); base.exec('PRAGMA busy_timeout = 5000');
  const dossier = join(run, 'projet'); mkdirSync(join(dossier, 'img'), { recursive: true }); mkdirSync(join(dossier, 'pages'), { recursive: true });
  writeFileSync(join(dossier, 'img', 'courbe.png'), PNG); writeFileSync(join(dossier, 'pages', 'demo.page.html'), PAGE_DEMO);
  base.prepare(`UPDATE projects SET dossier = ?1 WHERE id = 'jacquard'`).run(dossier);
  // Deux longs fils (300 messages : texte, listes, code, tableaux).
  const riche = i => [`Réponse ${i}.`, '', '- point un', '- point deux', '', F3 + 'js', `const x${i} = ${i};`, F3, '', '| a | b |', '| --- | --- |', `| ${i} | ${i * 2} |`, '', para(i)].join(NL);
  base.exec('BEGIN IMMEDIATE');
  const ins = base.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?1, ?2, ?3, 'jacquard', ?4, '{}', ?5)`);
  for (const F of [FA, FB]) for (let i = 0; i < 150; i++) {
    ins.run(`t58-${F}-u${i}`, F, 'user', `Question ${i} du fil`, new Date(Date.now() - (300 - 2 * i) * 60000).toISOString());
    ins.run(`t58-${F}-a${i}`, F, 'assistant', riche(i), new Date(Date.now() - (299 - 2 * i) * 60000).toISOString());
  }
  base.exec('COMMIT'); base.close();

  const sonde = () => page.evaluate(() => { const s = window.__sonde; const g = s.gaps; return { lt: s.lt.length, ltMax: Math.max(0, ...s.lt), ltTotal: s.lt.reduce((a, b) => a + b, 0), cls: Math.round(s.cls * 1000) / 1000, retires: s.retires, cadresCharges: s.cadresCharges, sautees: g.filter(x => x > 50).length, gapMax: Math.round(Math.max(0, ...g)), images: g.length, journal: s.journal.slice(0, 12) }; });
  const zero = actif => page.evaluate(a => { window.__sonde.zero(); window.__sonde.actif = a; }, actif);
  const dernierCharge = F => page.waitForFunction(f => document.querySelector(`#view .conv[data-tid="${f}"]`) && /Réponse 149\./.test(document.querySelector('#view')?.innerText || ''), F, { timeout: 30000 });

  // 1. Ouverture d'un long fil (premier dessin complet).
  await page.goto(`${B}/#/p/jacquard`); await page.waitForSelector('#view', { timeout: 20000 }); await sleep(1500);
  await zero(true);
  let t0 = Date.now();
  await page.evaluate(f => { location.hash = `#/p/jacquard/t/${f}`; }, FA);
  await dernierCharge(FA);
  const ouverture = Date.now() - t0; await sleep(1500);
  mesures.ouverture = { ms: ouverture, ...(await sonde()), dom: await page.evaluate(() => document.querySelectorAll('*').length), messages: await page.evaluate(() => document.querySelectorAll('#view .conv > [data-cle]').length) };

  // 2. Passage d'un fil à l'autre (aller-retour).
  await zero(true); t0 = Date.now();
  await page.evaluate(f => { location.hash = `#/p/jacquard/t/${f}`; }, FB); await dernierCharge(FB);
  await page.evaluate(f => { location.hash = `#/p/jacquard/t/${f}`; }, FA); await dernierCharge(FA);
  mesures.bascule = { ms_aller_retour: Date.now() - t0, ...(await sonde()) };
  await sleep(1000);

  const v = () => page.evaluate(() => { const x = document.querySelector('#view'); return { top: Math.round(x.scrollTop), bas: Math.round(x.scrollHeight - x.scrollTop - x.clientHeight) }; });
  // Une réponse complète : début du flux, morceaux de texte à cadence fixe, puis le message enregistré et la fin du tour.
  let nRep = 0;
  const envoyer = async F => {
    const n = ++nRep, uid = `t58-rep-${n}`;
    await page.evaluate(f => { window.__emettre({ type: 'busy', busy: true, thread_id: f }); window.__emettre({ type: 'stream_start', thread_id: f, provider: 'lmstudio', model: 'faux-modele' }); }, F);
    await page.evaluate(([f, texte, m, pas]) => new Promise(fin => { let i = 0; const t = () => { if (i >= texte.length) return fin(); window.__emettre({ type: 'delta', thread_id: f, text: texte.slice(i, i + m) }); i += m; setTimeout(t, pas); }; t(); }), [F, REPONSE, MORCEAU, PAS_MS]);
    const b2 = new DatabaseSync(join(DATA, 'jacquard.db')); b2.exec('PRAGMA busy_timeout = 5000');
    b2.exec('BEGIN IMMEDIATE'); b2.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?1, ?2, 'assistant', 'lmstudio', ?3, '{}', ?4)`).run(uid, F, REPONSE, new Date().toISOString()); b2.exec('COMMIT'); b2.close();
    const msg = (await api(`/api/threads/${F}`)).j.messages.find(m => m.uid === uid) || (await api(`/api/threads/${F}`)).j.messages.at(-1);
    await page.evaluate(([f, m]) => { window.__emettre({ type: 'message', thread_id: f, message: m }); window.__emettre({ type: 'busy', busy: false, thread_id: f }); }, [F, msg]);
  };

  // 3. En bas pendant toute la réponse : la vue suit ; images et cadres jamais recréés.
  check('Départ en bas du fil', (await v()).bas <= 2, JSON.stringify(await v()));
  await zero(true);
  let fini = false;
  const p3 = envoyer(FA).then(() => { fini = true; });
  const basPendant = []; let vuImage = false, vuCadre = false;
  while (!fini) {
    basPendant.push((await v()).bas);
    const lv = await page.evaluate(() => ({ img: !!document.querySelector('#view #conv-live img'), cadre: !!document.querySelector('#view #conv-live iframe') }));
    vuImage ||= lv.img; vuCadre ||= lv.cadre;
    await sleep(100);
  }
  await p3; await sleep(1500);
  check('Réponse en cours : l’image et la page intégrée s’affichent pendant l’écriture', vuImage && vuCadre, JSON.stringify({ vuImage, vuCadre }));
  const s3 = await sonde();
  mesures.flux_en_bas = s3;
  const fin3 = await v();
  check('En bas : la vue a suivi le texte jusqu’au bout', fin3.bas <= 2 && basPendant.filter(b => b > 60).length <= 2, JSON.stringify({ fin3, loin: basPendant.filter(b => b > 60) }));
  check('Réponse en cours : aucune image ni page intégrée recréée (pas de clignotement)', s3.retires === 0, JSON.stringify(s3));
  check('Réponse en cours : la page intégrée n’est chargée qu’une fois', s3.cadresCharges <= 1, JSON.stringify(s3));
  check('Fin de la réponse : une seule page intégrée dans le fil', await page.evaluate(() => document.querySelectorAll('#view iframe.md-page-f[src*="demo.page.html"]').length === 1), '');

  // 4. Remonté pendant une deuxième réponse : le message lu ne bouge pas ; « Jacquard écrit… » ramène en bas.
  await page.mouse.move(700, 400);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -500); await sleep(120); }
  await sleep(600);
  const cible = await page.evaluate(() => {
    const vv = document.querySelector('#view'), r0 = vv.getBoundingClientRect();
    const el = [...vv.querySelectorAll('.conv > [data-cle]')].find(e => e.getBoundingClientRect().top >= r0.top + 40);
    return el ? { cle: el.dataset.cle, y: el.getBoundingClientRect().top } : null;
  });
  check('Remonté : un message de référence est à l’écran', !!cible, '');
  await zero(true);
  const top0 = (await v()).top;
  let fini4 = false;
  const p4 = envoyer(FA).then(() => { fini4 = true; });
  let derive = 0, vu = false, bouton = false;
  while (!fini4) {
    const r = await page.evaluate(c => { const el = document.querySelector(`#view .conv > [data-cle="${c}"]`); return { y: el ? el.getBoundingClientRect().top : null, live: !!document.querySelector('#view #conv-live')?.textContent.trim(), b: document.getElementById('vers-bas')?.textContent || '' }; }, cible.cle);
    if (r.y != null) derive = Math.max(derive, Math.abs(r.y - cible.y));
    if (r.live) vu = true; if (/Jacquard écrit/.test(r.b)) bouton = true;
    await sleep(100);
  }
  await p4; await sleep(1500);
  const s4 = await sonde();
  mesures.flux_remonte = { ...s4, derive_px: Math.round(derive * 10) / 10 };
  check('Remonté : la réponse a bien été écrite pendant la lecture', vu);
  check('Remonté : le message lu n’a pas bougé (moins d’un pixel)', derive < 1, `dérive ${derive} px, scrollTop ${top0} → ${(await v()).top}`);
  check('Remonté : bouton « Jacquard écrit… » proposé', bouton);
  check('Remonté : aucune image ni page intégrée recréée', s4.retires === 0, JSON.stringify(s4));
  const b = await page.$('#vers-bas');
  if (b) { await b.click(); await sleep(700); }
  check('« Jacquard écrit… » / « Nouveaux messages » : retour tout en bas', (await v()).bas <= 2, JSON.stringify(await v()));

  // 5. Réponse qui travaille : 30 outils (chaque résultat redessine tout le fil), au rythme d'un agent rapide.
  await zero(true);
  await page.evaluate(async f => {
    const e = window.__emettre, att = ms => new Promise(r => setTimeout(r, ms));
    e({ type: 'busy', busy: true, thread_id: f }); e({ type: 'stream_start', thread_id: f, provider: 'lmstudio', model: 'faux-modele' });
    for (let i = 0; i < 30; i++) {
      e({ type: 'tool', thread_id: f, tool: { id: 'o' + i, name: 'Read', input: { file_path: `notes/n${i}.md` }, phrase: `Lit notes/n${i}.md` } }); await att(40);
      e({ type: 'tool_result', thread_id: f, id: 'o' + i, text: 'contenu ' + i, error: false }); await att(60);
    }
    e({ type: 'busy', busy: false, thread_id: f });
  }, FA);
  await sleep(1000);
  mesures.outils = await sonde();
  console.log('MESURES ' + JSON.stringify(mesures));
  // Bornes de régression (machine de test lente : larges, mais un rendu complet du fil à chaque morceau les dépasse).
  check('Flux : aucune tâche longue de plus de 250 ms', mesures.flux_en_bas.ltMax <= 250 && mesures.flux_remonte.ltMax <= 250, JSON.stringify(mesures));
  check('Flux : décalages de mise en page négligeables (CLS < 0,05)', mesures.flux_remonte.cls < 0.05, JSON.stringify(mesures.flux_remonte));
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
