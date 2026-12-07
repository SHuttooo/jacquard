// Suite 17 : suggestion de prochain message dans la saisie (29/11), sur une COPIE isolée de Jacquard, avec captures :
// texte grisé quand la saisie est vide et le fil au repos ; Tab l'insère ; toute frappe l'efface ; saisie revidée (après
// Tab ou une frappe) : elle REVIENT (01/12, demande de l’utilisateur, comme Claude Code) ; Échap la masque (et ne revient pas) ; désactivable dans Réglages › Général (plus aucun appel) ; téléphone : pastille cliquable, Envoyer visible.
// La route réelle est aussi interrogée (réponse bien formée, coupée en instance de test). Le modèle est simulé par page.route.
// Usage : node test/ui/t17-suggestion.mjs [dossier du code]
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
const OUT = join(RACINE, 'test', 'resultats', 'suggestion'); mkdirSync(OUT, { recursive: true });
const MOCK = 7971, PORT = 7972, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const SUGG = 'Lance les tests et dis-moi ce qui échoue.';

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-sug-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
let appels = 0, reelle = null;
const etat = () => page.evaluate(() => { const i = document.querySelector('#input'), h = document.querySelector('#sugg-hint'); return { val: i.value, ph: i.placeholder, hint: !!h && !h.hidden, focus: document.activeElement === i, grise: i.classList.contains('a-sugg') }; });
const ouvrir = async () => { await page.evaluate(() => { const i = document.querySelector('#input'); if (i) { i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); } }).catch(() => {}); await sleep(450); await page.goto(B + '/#/jacquard'); await page.reload(); await page.waitForSelector('#input'); await sleep(900); };
try {
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);

  // Route réelle (non simulée) : bien formée ; coupée en instance de test.
  await page.route('**/api/threads/*/suggestion', async r => { const x = await r.fetch(); reelle = { status: x.status(), json: await x.json().catch(() => null) }; appels++; r.fulfill({ response: x }); });
  await ouvrir();
  check('route réelle : GET /api/threads/:id/suggestion répond 200 avec { suggestion, raison } (coupée en instance de test)', reelle?.status === 200 && reelle.json && reelle.json.suggestion === null && /désactivée/.test(reelle.json.raison || ''), JSON.stringify(reelle));
  await page.unroute('**/api/threads/*/suggestion');

  // Modèle simulé
  await page.route('**/api/threads/*/suggestion', r => { appels++; r.fulfill({ json: { suggestion: SUGG, raison: null, cache: false } }); });
  appels = 0;
  await ouvrir();
  let e = await etat();
  await cap('bureau-suggestion');
  check('saisie vide, fil au repos : la suggestion apparaît en grisé (placeholder) avec la pastille Tab', e.val === '' && e.ph === SUGG && e.hint && e.grise && appels >= 1, JSON.stringify(e));
  const lisible = await page.evaluate(() => { const i = document.querySelector('#input'), h = document.querySelector('#sugg-hint').getBoundingClientRect(), r = i.getBoundingClientRect(), c = getComputedStyle(i, '::placeholder').color; return { dedans: h.left >= r.left && h.right <= innerWidth && h.top >= r.top - 4, c }; });
  check('la pastille Tab est dans la saisie, visible', lisible.dedans, JSON.stringify(lisible));

  // Tab accepte
  await page.focus('#input'); await page.keyboard.press('Tab'); await sleep(200);
  e = await etat();
  await cap('bureau-apres-tab');
  check('Tab : la suggestion est insérée dans la saisie (modifiable), la pastille disparaît, le focus reste', e.val === SUGG && !e.hint && !e.grise && e.focus && e.ph !== SUGG, JSON.stringify(e));
  await page.keyboard.press('Tab'); await sleep(100);
  check('un second Tab ne réinsère rien', (await etat()).val === SUGG);
  await page.focus('#input'); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace'); await sleep(200); e = await etat();
  await cap('bureau-tab-puis-efface');
  check('Tab puis tout effacé : la suggestion est reproposée (grisée, pastille Tab)', e.val === '' && e.hint && e.grise && e.ph === SUGG, JSON.stringify(e));
  await page.keyboard.press('Tab'); await sleep(150);
  check('… et Tab la réinsère', (await etat()).val === SUGG);

  // Frappe efface
  await ouvrir(); e = await etat();
  check('retour sur le fil : la suggestion revient', e.hint && e.ph === SUGG, JSON.stringify(e));
  await page.focus('#input'); await page.keyboard.type('b'); await sleep(150); e = await etat();
  check('une frappe fait disparaître la suggestion (et rien d’inséré hors la frappe)', e.val === 'b' && !e.hint && !e.grise && e.ph !== SUGG, JSON.stringify(e));
  await page.keyboard.press('Backspace'); await sleep(200); e = await etat();
  check('saisie revidée à la main : la suggestion revient', e.val === '' && e.hint && e.ph === SUGG, JSON.stringify(e));

  // Échap masque
  await ouvrir(); await page.focus('#input'); e = await etat();
  check('(avant Échap) suggestion visible', e.hint);
  await page.keyboard.press('Escape'); await sleep(200); e = await etat();
  check('Échap : la suggestion est masquée, la saisie reste vide', e.val === '' && !e.hint && !e.grise && e.ph !== SUGG, JSON.stringify(e));
  await page.keyboard.press('Tab'); await sleep(100);
  check('après Échap, Tab n’insère rien', !(await etat()).val || (await etat()).val === '');

  // Désactivable dans Réglages › Général
  await page.click('[data-act="settings"]'); await page.waitForSelector('#modal .reg-menu'); await page.click('#modal .reg-menu [data-sec="general"]');
  await page.waitForSelector('[data-sugg-toggle]', { timeout: 8000 });
  const txt = await page.evaluate(() => document.querySelector('#reg-b').innerText);
  await cap('reglages-general-suggestions');
  check('Réglages › Général : case « Suggestions dans la saisie », cochée par défaut', /Suggestions dans la saisie/.test(txt) && await page.isChecked('[data-sugg-toggle]'));
  await page.uncheck('[data-sugg-toggle]'); await sleep(200);
  await page.keyboard.press('Escape'); await sleep(300);
  appels = 0; await ouvrir(); e = await etat();
  check('désactivée : aucune suggestion et aucun appel au serveur', !e.hint && e.ph !== SUGG && appels === 0, JSON.stringify({ ...e, appels }));
  await page.evaluate(() => localStorage.removeItem('jacquard.suggestions'));

  // Téléphone
  await page.setViewportSize({ width: 390, height: 800 });
  await ouvrir(); e = await etat();
  const tel = await page.evaluate(() => { const g = s => document.querySelector(s).getBoundingClientRect(); const h = g('#sugg-hint'), s = g('#send'); return { hint: h.right <= innerWidth && h.width > 20, send: s.right <= innerWidth && s.width > 0, defil: document.documentElement.scrollWidth <= innerWidth + 1 }; });
  await cap('telephone-suggestion');
  check('téléphone (390 px) : suggestion affichée, pastille cliquable dans l’écran, Envoyer visible, pas de défilement horizontal', e.hint && e.ph === SUGG && tel.hint && tel.send && tel.defil, JSON.stringify({ e, tel }));
  await page.click('#sugg-hint'); await sleep(200); e = await etat();
  await cap('telephone-apres-insertion');
  check('téléphone : toucher la pastille insère la suggestion', e.val === SUGG && !e.hint, JSON.stringify(e));
  // #100 (30/11) : une suggestion longue n'est plus coupée au milieu d'une phrase (la saisie prend sa hauteur), au
  // téléphone comme au bureau ; la saisie revient à une ligne quand la suggestion part.
  const LONGUE = 'Lance les tests ciblés du lot, puis vérifie à l’écran la page des agents en cours et dis-moi ce qui reste à corriger avant ce soir.';
  await page.unroute('**/api/threads/*/suggestion');
  await page.route('**/api/threads/*/suggestion', r => { appels++; r.fulfill({ json: { suggestion: LONGUE, raison: null, cache: false } }); });
  const entiere = () => page.evaluate(() => { const i = document.querySelector('#input'), c = i.cloneNode(); c.value = i.placeholder; c.style.height = 'auto'; i.parentNode.appendChild(c); const besoin = c.scrollHeight; c.remove(); const h = document.querySelector('#sugg-hint').getBoundingClientRect(), r = i.getBoundingClientRect(); return { besoin, a: i.clientHeight, ph: i.placeholder.length, hint: !document.querySelector('#sugg-hint').hidden, hintDedans: h.top >= r.top - 4 && h.right <= innerWidth }; });
  for (const [nom, w, hgt] of [['téléphone', 390, 800], ['bureau', 1500, 900]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await ouvrir(); const m = await entiere();
    await cap(`${nom === 'téléphone' ? 'telephone' : 'bureau'}-suggestion-longue`);
    check(`${nom} : suggestion longue affichée en entier (la saisie prend sa hauteur, rien de coupé)`, m.hint && m.ph === LONGUE.length && m.a >= m.besoin - 2 && m.hintDedans, JSON.stringify(m));
  }
  await page.focus('#input'); await page.keyboard.press('Escape'); await sleep(200);
  const apres = await page.evaluate(() => { const i = document.querySelector('#input'); return { h: i.clientHeight, lh: parseFloat(getComputedStyle(i).lineHeight) }; });
  check('suggestion masquée : la saisie revient à une ligne', apres.h <= apres.lh * 1.6, JSON.stringify(apres));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t17-suggestion.json'), JSON.stringify({ suite: 'suggestion', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[suggestion-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
