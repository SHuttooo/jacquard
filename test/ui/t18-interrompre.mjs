// Suite 18 : « Interrompre » reste sur la ligne de la saisie (30/11) et jamais de bulle « envoi… » qui reste en bas.
//  1. pendant un tour long (faux modèle lent), #stop est sur la MÊME ligne que Joindre/Dicter/Envoyer, dans l'écran, sans
//     défilement horizontal : bureau 1500, rail 1000, tablette 820, téléphones 412 / 390 / 360 (captures) ;
//  2. une bulle « envoi… » de départ de file (réveil automatique de Jacquard, auteur « jacquard ») devient le message confirmé
//     dès que le vrai message arrive ; si le tour ne part pas (depart_annule) ou n'arrive jamais (délai), elle disparaît ;
//  3. une bulle d'envoi direct sans confirmation passe à « non envoyé · Réessayer » après le délai.
// COPIE isolée de Jacquard, faux modèle local. Usage : node test/ui/t18-interrompre.mjs [dossier du code]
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
const OUT = join(RACINE, 'test', 'resultats', 'interrompre'); mkdirSync(OUT, { recursive: true });
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 500) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-int-'));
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

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
const ouvrir = async () => { await page.goto(B + '/#/jacquard'); await page.reload(); await page.waitForSelector('#input'); await sleep(900); };
// Mesure de la barre de saisie : tout ce qui est visible est sur UNE ligne, dans l'écran.
const mesure = () => page.evaluate(() => {
  const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { h: e.hidden || cs.display === 'none' || b.width === 0, top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), right: Math.round(b.right), w: Math.round(b.width) }; };
  const bar = document.querySelector('#composer .comp-bar');
  const vis = [...bar.children].filter(e => { const b = e.getBoundingClientRect(); return b.width > 0 && getComputedStyle(e).display !== 'none' && !e.hidden; });
  const tops = vis.map(e => { const b = e.getBoundingClientRect(); return Math.round((b.top + b.bottom) / 2); });
  return { stop: r('#stop'), send: r('#send'), mic: r('#mic'), joindre: r('#joindre'), barH: Math.round(bar.getBoundingClientRect().height), ligne: Math.max(...tops) - Math.min(...tops), debord: vis.filter(e => e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1).map(e => e.id || e.className), defil: document.documentElement.scrollWidth - innerWidth, iw: innerWidth };
});
const TAILLES = [['bureau', 1500, 900], ['rail', 1000, 800], ['tablette', 820, 1000], ['tel412', 412, 860], ['tel390', 390, 840], ['tel360', 360, 780]];
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  // Flux d'événements pilotable : window.__ev(ev) rejoue un événement du serveur dans l'interface (app.js est un module).
  await page.addInitScript(() => { const R = window.EventSource; window.__es = null; window.EventSource = class extends R { constructor(...a) { super(...a); window.__es = this; } }; window.__ev = ev => window.__es.onmessage({ data: JSON.stringify(ev), lastEventId: '' }); });
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);

  // ---------- 1. Interrompre sur la ligne de la saisie ----------
  for (const [nom, w, h] of TAILLES) {
    await page.setViewportSize({ width: w, height: h });
    await ouvrir();
    const repos = await mesure();
    await page.fill('#input', 'LENT : réponds lentement'); await page.keyboard.press('Enter');
    await page.waitForSelector('#stop:not([hidden])', { timeout: 15000 });
    await sleep(600);
    const m = await mesure();
    await cap(`${nom}-${w}-pendant-le-tour`);
    const memeLigne = m.stop && !m.stop.h && m.send.h && m.mic && Math.abs(m.stop.top - m.mic.top) <= 3 && m.stop.left === repos.send.left;
    check(`${nom} (${w} px) : Interrompre visible, à la place exacte d'Envoyer, sur la ligne de Dicter`, memeLigne, JSON.stringify(m));
    check(`${nom} (${w} px) : une seule ligne dans la barre, rien hors de l'écran, pas de défilement horizontal`, m.ligne <= 3 && !m.debord.length && m.defil <= 1 && m.stop.right <= m.iw, JSON.stringify(m));
    check(`${nom} (${w} px) : la barre ne grandit pas pendant le tour (hauteur ${repos.barH} → ${m.barH})`, m.barH <= repos.barH + 2, JSON.stringify({ repos, m }));
    await page.click('#stop'); await page.waitForSelector('#stop', { state: 'hidden', timeout: 15000 }); await sleep(400);
    const apres = await mesure();
    check(`${nom} (${w} px) : après l'arrêt, Envoyer reprend sa place sur la même ligne`, apres.ligne <= 3 && !apres.debord.length, JSON.stringify(apres));
  }

  // ---------- 1b. Balayage de largeurs, tour simulé par l'événement « busy » (sans attendre le modèle) ----------
  {
    await page.setViewportSize({ width: 1500, height: 900 });
    await ouvrir();
    const tid0 = await page.evaluate(async () => (await (await fetch('/api/projects/jacquard')).json()).fils[0].id);
    await page.goto(B + '/#/p/jacquard/t/' + tid0); await page.reload(); await page.waitForSelector('#input'); await sleep(900);
    const largeurs = [360, 375, 390, 412, 430, 460, 500, 600, 700, 760, 761, 820, 900, 1000, 1100, 1199, 1200, 1300, 1400, 1500, 1600, 1700, 1920, 2400];
    const mauvais = [];
    for (const w of largeurs) {
      await page.setViewportSize({ width: w, height: 900 }); await sleep(250);
      await page.evaluate(t => window.__ev({ type: 'busy', thread_id: t, busy: true }), tid0); await sleep(250);
      for (const etat of ['vide', 'texte']) {
        await page.fill('#input', etat === 'texte' ? 'je précise pendant que ça travaille' : ''); await sleep(120);
        const m = await mesure();
        const bon = !m.stop.h && m.ligne <= 3 && !m.debord.length && m.defil <= 1 && m.stop.right <= m.iw && (etat === 'texte' ? !m.send.h && Math.abs(m.send.top - m.stop.top) <= 3 : m.send.h);
        if (!bon) mauvais.push(`${w}/${etat}: ${JSON.stringify(m)}`);
        if ([360, 412, 1000, 1500].includes(w)) await cap(`balayage-${w}-${etat}`);
      }
      await page.evaluate(t => window.__ev({ type: 'busy', thread_id: t, busy: false }), tid0); await sleep(200);
    }
    check(`balayage de ${largeurs.length} largeurs (360 → 2400 px), occupé saisie vide ou pleine : Interrompre sur la ligne, rien hors de l'écran`, !mauvais.length, mauvais.slice(0, 3).join(' || '));
    await page.fill('#input', '');
  }

  // ---------- 2. Bulle « envoi… » d'un réveil automatique ----------
  await page.setViewportSize({ width: 1500, height: 900 });
  await ouvrir();
  const tid = await page.evaluate(async () => (await (await fetch('/api/projects/jacquard')).json()).fils.find(f => f.kind === 'coordinateur' || true).id);
  await page.goto(B + '/#/p/jacquard/t/' + tid); await page.reload(); await page.waitForSelector('#input'); await sleep(900);
  const ev = e => page.evaluate(e => window.__ev(e), { thread_id: tid, ...e });
  const nEnvoi = () => page.evaluate(() => [...document.querySelectorAll('#view .m-user-wrap')].filter(e => /envoi…/.test(e.textContent)).length);
  const nTexte = t => page.evaluate(t => [...document.querySelectorAll('#view .m-user, #view .m-int')].filter(e => e.textContent.includes(t)).length, t);
  const TEXTE = '✓ Le fil « Mails non répondus » a répondu — [ouvrir le fil](#/p/jacquard/t/x) : Erreur de test';
  // a) départ de file confirmé par le vrai message (auteur jacquard)
  await ev({ type: 'queue', attente: [{ id: 7, texte: TEXTE, mode: 'file', envoi: 'orienter', auteur: 'jacquard' }] });
  await sleep(200);
  await ev({ type: 'queue', attente: [], depart: [TEXTE] });
  await sleep(300);
  check('départ de file : la bulle « envoi… » s\'affiche', await nEnvoi() === 1);
  await cap('reveil-envoi');
  await ev({ type: 'message', message: { id: 'srv-1', thread_id: tid, role: 'user', author: 'jacquard', content: TEXTE, meta: JSON.stringify({ automatique: true }), created_at: new Date().toISOString() } });
  await sleep(300);
  check('le vrai message (auteur « jacquard ») remplace la bulle « envoi… » (avant : jamais confirmé)', await nEnvoi() === 0 && await nTexte('Mails non répondus') === 1, JSON.stringify({ n: await nEnvoi(), t: await nTexte('Mails non répondus') }));
  await cap('reveil-confirme');
  // b) départ qui ne part pas : depart_annule
  await ev({ type: 'queue', attente: [{ id: 8, texte: 'autre texte auto', mode: 'file', envoi: 'orienter', auteur: 'jacquard' }] });
  await ev({ type: 'queue', attente: [], depart: ['autre texte auto'] });
  await sleep(300);
  const avantAnnule = await nEnvoi();
  await ev({ type: 'depart_annule', texte: 'autre texte auto', auto: true });
  await sleep(600);
  check('depart_annule : la bulle « envoi… » disparaît aussitôt', avantAnnule === 1 && await nEnvoi() === 0, JSON.stringify({ avantAnnule, apres: await nEnvoi() }));
  // c) départ jamais confirmé : disparaît après le délai (rien en base)
  await ev({ type: 'queue', attente: [{ id: 9, texte: 'zzz jamais confirmé', mode: 'file', envoi: 'orienter', auteur: 'jacquard' }] });
  await ev({ type: 'queue', attente: [], depart: ['zzz jamais confirmé'] });
  await sleep(300);
  check('(avant le délai) la bulle est là', await nEnvoi() === 1);
  await sleep(17500);
  check('délai dépassé sans confirmation : la bulle « envoi… » disparaît toute seule', await nEnvoi() === 0);
  // d) envoi direct dont le serveur ne répond jamais : « non envoyé · Réessayer »
  await page.route('**/api/threads/*/messages', () => {});
  await page.fill('#input', 'message sans confirmation'); await page.keyboard.press('Enter');
  await sleep(1000);
  check('envoi direct en attente de réponse : « envoi… » affiché', await nEnvoi() === 1);
  await sleep(52000);
  const nonEnvoye = await page.evaluate(() => [...document.querySelectorAll('#view .m-user-wrap')].some(e => /message sans confirmation/.test(e.textContent) && /non envoyé/.test(e.textContent) && e.querySelector('[data-reessayer]')));
  await cap('envoi-direct-non-confirme');
  check('envoi direct sans confirmation après 45 s : « non envoyé · Réessayer » (état clair)', nonEnvoye);
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t18-interrompre.json'), JSON.stringify({ suite: 'interrompre', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[interrompre-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
