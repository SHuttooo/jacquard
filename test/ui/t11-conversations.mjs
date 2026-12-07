// Suite 11 : page « Conversations » (#/conversations) sur une COPIE isolée de Jacquard, avec un Brut SYNTHÉTIQUE
// (fixtures ChatGPT, claude.ai, Gemini, Discord + une session Claude Code) et son index de recherche.
// Bureau (1440) : liste + fil côte à côte ; filtres source/période ; recherche ; ouverture d'un fil ; outils ;
// masque N3 et sa levée (confirmation) ; lecture seule (POST refusé). Téléphone (375) : liste puis fil, bouton « Liste »,
// pas de défilement horizontal. Captures dans test/resultats/conversations.
// Usage : node test/ui/t11-conversations.mjs [dossier du code]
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
const OUT = join(RACINE, 'test', 'resultats', 'conversations'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-conv-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));

// Brut synthétique + index de recherche (dans data/ de la copie, comme sur le NAS).
const BRUT = join(run, 'Brut');
const { importer } = await import(join(app, 'server', 'importeurs', 'moteur.mjs').replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:'));
const { mettreAJourRecherche } = await import(join(app, 'server', 'recherche-conversations.mjs').replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:'));
const FX = join(SRC, 'test', 'fixtures', 'conversations');
for (const d of ['chatgpt', 'claude-ai', 'gemini', join('discord', 'paquet')]) importer(join(FX, d), { brut: BRUT, maintenant: new Date('2026-11-25T12:00:00Z') });
const CC = join(run, 'cc', 'C--Users-test-robot'); mkdirSync(CC, { recursive: true });
const sid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const lignes = [{ type: 'custom-title', customTitle: 'Robot balancier : réglage PID', sessionId: sid }];
for (let i = 0; i < 6; i++) {
  lignes.push({ type: 'user', sessionId: sid, uuid: `u${i}`, timestamp: `2026-11-20T10:0${i}:00Z`, cwd: 'C:\\Users\\test\\robot', message: { role: 'user', content: i === 3 ? 'Mon médecin dit que je dois me reposer' : `Question ${i} sur le robot balancier et https://exemple.fr/${'tres-long/'.repeat(25)}` } });
  lignes.push({ type: 'assistant', sessionId: sid, uuid: `a${i}`, timestamp: `2026-11-20T10:0${i}:30Z`, message: { role: 'assistant', model: 'claude-test', content: [{ type: 'text', text: `Réponse **${i}** :\n\n- point un\n- point deux\n\n\`\`\`python\nkp = ${i}\n\`\`\`` }, { type: 'tool_use', name: 'Read', input: { file_path: `pid${i}.py` } }] } });
}
writeFileSync(join(CC, `${sid}.jsonl`), lignes.map(x => JSON.stringify(x)).join('\n') + '\n');
importer(join(run, 'cc'), { brut: BRUT, source: 'claude-code', machine: 'pc' });
mettreAJourRecherche(BRUT, join(app, 'data', 'conversations-recherche.db'));

const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_TEST_BRUT: BRUT }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const debordement = () => document.documentElement.scrollWidth > innerWidth + 1;

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  // API
  const l = await f('/api/archives-conv?limite=100');
  check('API : liste des conversations', l._status === 200 && l.total >= 7 && l.sources.length >= 5, JSON.stringify({ s: l._status, t: l.total, e: l.error }));
  const post = await f('/api/archives-conv', { method: 'POST', body: {} });
  check('API : lecture seule (POST refusé)', post._status === 405, post._status);
  const cle = l.conversations?.find(c => c.source === 'claude-code/pc')?.cle;
  const fil = await f(`/api/archives-conv/fil?cle=${encodeURIComponent(cle)}`);
  check('API : fil avec ses messages, privé masqué', fil._status === 200 && fil.total === 12 && fil.prives_masques === 1, JSON.stringify({ s: fil._status, t: fil.total, p: fil.prives_masques, e: fil.error }));
  const inconnu = await f('/api/archives-conv/fil?cle=x%7Cinconnu');
  check('API : fil inconnu → 404', inconnu._status === 404, inconnu._status);

  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(`${B}/#/`); await page.waitForSelector('#input');
  await page.evaluate(() => { location.hash = '#/conversations'; });
  await page.waitForSelector('.ac-ligne');
  const nb = await page.locator('.ac-ligne').count();
  check('Bureau : entrée « Conversations » dans le menu, liste affichée', nb >= 7, nb);
  check('Bureau : liste et zone de lecture côte à côte', await page.evaluate(() => { const a = document.querySelector('.ac-col-liste').getBoundingClientRect(), b = document.querySelector('.ac-col-fil').getBoundingClientRect(); return a.width > 250 && b.left >= a.right - 1 && b.width > 500; }));
  await page.screenshot({ path: join(OUT, 'bureau-liste.png') });
  // Filtre source
  await page.click('.ac-sources [data-src="gemini"]'); await sleep(500);
  const srcs = await page.$$eval('.ac-ligne .ac-l2 span:first-child', e => [...new Set(e.map(x => x.textContent))]);
  check('Bureau : filtre par source (Gemini seulement)', srcs.length === 1 && srcs[0] === 'Gemini', srcs.join(','));
  await page.click('.ac-sources [data-src=""]'); await sleep(400);
  // Recherche
  await page.fill('#ac-q', 'robot balancier'); await sleep(900);
  const rech = await page.$$eval('.ac-ligne', e => e.map(x => ({ t: x.querySelector('.ac-titre').textContent, m: !!x.querySelector('mark') })));
  check('Bureau : recherche plein texte avec extraits surlignés', rech.length >= 1 && rech[0].t.includes('Robot balancier') && rech.some(r => r.m), JSON.stringify(rech));
  // Ouvrir le fil
  await page.click('.ac-ligne >> nth=0'); await page.waitForSelector('.ac-msg');
  const vue = await page.evaluate(() => ({ hash: location.hash, msgs: document.querySelectorAll('.ac-msg').length, moi: document.querySelectorAll('.ac-msg.moi').length, masque: document.querySelectorAll('.ac-masque').length, code: !!document.querySelector('.ac-msg pre code'), titre: document.querySelector('.ac-fil-titre h3').textContent, actif: !!document.querySelector('.ac-ligne.on') }));
  check('Bureau : fil ouvert (adresse, messages, Markdown, ligne active)', vue.hash.startsWith('#/conversations/') && vue.msgs === 12 && vue.moi === 6 && vue.code && vue.actif, JSON.stringify(vue));
  check('Bureau : message privé (N3) masqué par défaut', vue.masque === 1, vue.masque);
  await page.screenshot({ path: join(OUT, 'bureau-fil.png') });
  await page.click('[data-outils]'); await page.waitForSelector('.ac-outil');
  check('Bureau : bouton Outils montre les appels d\'outils', await page.locator('.ac-outil').count() >= 6);
  // Levée du masque, avec confirmation
  await page.click('[data-prive]'); await sleep(300);
  const dlg = await page.locator('#boite [data-oui]').textContent().catch(() => null);
  await page.click('#boite [data-oui]');
  await sleep(900);
  const leve = await page.evaluate(() => ({ masque: document.querySelectorAll('.ac-masque').length, texte: document.querySelector('.ac-col-fil').textContent.includes('médecin') }));
  check('Bureau : « Privé masqué » demande confirmation puis montre le privé', leve.masque === 0 && leve.texte, JSON.stringify({ leve, dlg }));
  // Retour sur une autre page puis Conversations : masque rétabli
  await page.evaluate(() => { location.hash = '#/images'; }); await sleep(500);
  await page.evaluate(() => { location.hash = '#/conversations'; }); await page.waitForSelector('.ac-ligne');
  check('Bureau : en revenant sur la page, le privé est de nouveau masqué', await page.locator('[data-prive]').textContent() === 'Privé masqué');
  check('Bureau : pas de défilement horizontal', !(await page.evaluate(debordement)));

  // Téléphone
  const tel = await br.newContext({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push(e.message));
  await p2.goto(B + '/offline.html');
  await p2.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await p2.goto(`${B}/#/conversations`); await p2.waitForSelector('.ac-ligne');
  const t1 = await p2.evaluate(() => ({ fil: getComputedStyle(document.querySelector('.ac-col-fil')).display, deb: document.documentElement.scrollWidth > innerWidth + 1 }));
  check('Téléphone : liste seule, sans débordement', t1.fil === 'none' && !t1.deb, JSON.stringify(t1));
  await p2.screenshot({ path: join(OUT, 'tel-liste.png') });
  await p2.locator('.ac-ligne', { hasText: 'Robot balancier' }).first().click(); await p2.waitForSelector('.ac-msg');
  const t2 = await p2.evaluate(() => ({ liste: getComputedStyle(document.querySelector('.ac-col-liste')).display, retour: getComputedStyle(document.querySelector('[data-retour]')).display !== 'none', deb: document.documentElement.scrollWidth > innerWidth + 1, large: [...document.querySelectorAll('.ac-msg')].every(m => m.getBoundingClientRect().right <= innerWidth + 1) }));
  check('Téléphone : fil plein écran, bouton « Liste », rien ne dépasse', t2.liste === 'none' && t2.retour && !t2.deb && t2.large, JSON.stringify(t2));
  await p2.screenshot({ path: join(OUT, 'tel-fil.png') });
  await p2.click('[data-retour]'); await p2.waitForSelector('.ac-ligne');
  check('Téléphone : « Liste » revient à la liste', await p2.evaluate(() => location.hash === '#/conversations' && getComputedStyle(document.querySelector('.ac-col-liste')).display !== 'none'));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t11-conversations.json'), JSON.stringify({ suite: 'conversations', at: new Date().toISOString(), code: SRC, ok, total: res.length, res }, null, 1));
  console.log(`\n[conversations] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
