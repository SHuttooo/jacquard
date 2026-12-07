// Suite 16 : retouches d'interface du 29/11 sur une COPIE isolée de Jacquard, avec captures :
// (1) rond d'usage EN BAS de la barre latérale (bureau, rail étroit, téléphone : dans le tiroir), point rouge et
//     « Modèles : qui répond maintenant » ; (2) Réglages › Versions : commit en service + date, branches périmées à part
//     (jamais « prêtes ») ; (3) Réglages › Messagerie dans les Réglages généraux (et toujours dans ceux du projet) ;
// (4) vue #/messagerie (lot 5).
// Usage : node test/ui/t16-retouches.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'retouches'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-ret-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
// Dépôt git de la copie : master (en service) contient pret/vieille ; next est derrière ; pret/neuve est en avance.
const genv = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
const git = (args, extra = {}) => execFileSync('git', args, { cwd: app, env: { ...genv, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const vieux = '2026-11-20T10:00:00+01:00';
git(['init', '-q', '-b', 'master']); writeFileSync(join(app, '.gitignore'), 'node_modules\ndata\n');
git(['add', '-A']); git(['commit', '-q', '-m', 'Base'], { GIT_AUTHOR_DATE: vieux, GIT_COMMITTER_DATE: vieux });
git(['branch', 'next']);
git(['checkout', '-q', '-b', 'pret/vieille']); writeFileSync(join(app, 'vieille.txt'), 'x'); git(['add', 'vieille.txt']); git(['commit', '-q', '-m', 'Vieille branche déjà déployée'], { GIT_AUTHOR_DATE: vieux, GIT_COMMITTER_DATE: vieux });
git(['checkout', '-q', 'master']); git(['merge', '-q', '--no-ff', '-m', 'Déploiement en service', 'pret/vieille']);
git(['checkout', '-q', '-b', 'pret/neuve']); writeFileSync(join(app, 'neuve.txt'), 'y'); git(['add', 'neuve.txt']); git(['commit', '-q', '-m', 'Branche neuve prête']);
git(['checkout', '-q', 'master']);
const head = git(['rev-parse', '--short=8', 'HEAD']);

const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const dans = h => new Date(Date.now() + h * 3600e3).toISOString();
  await page.route('**/api/quotas', r => r.fulfill({ json: { quotas: [
    { provider: 'claude', plan: 'max', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 47, resetsAt: dans(70) }, { id: 'five_hour', nom: '5 heures', usedPct: 12, resetsAt: dans(3) }] },
    { provider: 'antigravity', plan: 'ai-pro', fenetres: [{ id: 'semaine-gemini', nom: 'Semaine, Gemini', usedPct: 93, resetsAt: dans(30) }] }] } }));
  await page.route('**/api/sante/fournisseurs', r => r.fulfill({ json: { fournisseurs: [
    { id: 'claude', nom: 'Claude', etat: 'disponible', libelle: 'Claude : disponible' },
    { id: 'antigravity', nom: 'Antigravity', etat: 'quota', jusqua: dans(5), libelle: 'Antigravity : quota épuisé' },
    { id: 'lmstudio', nom: 'LM Studio', etat: 'injoignable', local: true, jusqua: dans(0.1), libelle: 'LM Studio : ne répond pas' }] } }));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);

  // (1) Rond d'usage en bas de la barre latérale
  for (const [W, H, nom] of [[1500, 900, 'bureau'], [1000, 800, 'rail'], [390, 800, 'telephone']]) {
    await page.setViewportSize({ width: W, height: H });
    await page.goto(B + '/#/jacquard'); await page.reload(); await page.waitForSelector('#input'); await sleep(900);
    const p = await page.evaluate(() => { const e = document.querySelector('#quota-rond'), r = e.getBoundingClientRect(), j = document.querySelector('#joindre').getBoundingClientRect(); return { dansSide: !!e.closest('#composer .comp-bar') && r.right <= j.left + 1, dansTop: !!e.closest('#top'), vis: r.width > 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1, enBas: r.top > innerHeight * 0.6, hs: e.classList.contains('hs') }; });
    await cap(`${nom}-barre`);
    check(`${nom} (${W} px) : rond d'usage dans la barre de saisie à gauche de Joindre, plus dans la barre du haut, point rouge (modèle hors service)`, p.dansSide && !p.dansTop && p.vis && p.enBas && p.hs, JSON.stringify(p));
    await page.click('#quota-rond'); await page.waitForSelector('#popover .usage-pop', { timeout: 5000 }); await sleep(300);
    const q = await page.evaluate(() => { const e = document.querySelector('#popover'), r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, h: innerHeight, w: innerWidth, txt: e.innerText }; });
    await cap(`${nom}-usage`);
    check(`${nom} : fenêtre d'usage dans l'écran, avec « Modèles : qui répond maintenant »`, q.l >= 0 && q.r <= q.w + 1 && q.t >= 0 && q.b <= q.h + 1 && /Limites des forfaits/.test(q.txt) && /Modèles : qui répond maintenant/i.test(q.txt) && /quota épuisé/.test(q.txt), JSON.stringify({ ...q, txt: q.txt.slice(0, 200) }));
    await page.keyboard.press('Escape'); await sleep(200);
  }

  // (2) Réglages › Versions
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(B + '/#/jacquard'); await page.reload(); await page.waitForSelector('#input'); await sleep(600);
  await page.click('[data-act="settings"]'); await page.waitForSelector('#modal .reg-menu'); await page.click('#modal .reg-menu [data-sec="versions"]');
  await page.waitForFunction(() => /Mises à jour/.test(document.querySelector('#reg-b')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
  await sleep(800);
  const v = await page.evaluate(() => document.querySelector('#reg-b').innerText);
  await page.evaluate(() => document.querySelector('.maj-perimees')?.setAttribute('open', ''));
  await cap('reglages-versions');
  check('Versions : commit en service et sa date, plus le numéro fixe 0.1.0', v.includes(head) && /Version en service : \S+ du \d/.test(v) && !/Version en service : 0\.1\.0/.test(v), v.slice(0, 300));
  check('Versions : pret/neuve annoncée prête, pret/vieille (déjà en service) signalée périmée à part', /prête : Branche neuve prête/.test(v) && !/prête :[^\n]*Vieille/.test(v) && /Branches périmées \(1\)/.test(v), v.slice(0, 1500));

  // (3) Réglages › Messagerie dans les Réglages généraux
  const secs = await page.evaluate(() => [...document.querySelectorAll('#modal .reg-menu [data-sec]')].map(b => b.dataset.sec));
  await page.click('#modal .reg-menu [data-sec="messagerie"]').catch(() => {});
  await page.waitForFunction(() => /Comptes Google/.test(document.querySelector('#reg-b')?.innerText || ''), null, { timeout: 10000 }).catch(() => {});
  const m = await page.evaluate(() => document.querySelector('#reg-b').innerText);
  await cap('reglages-messagerie');
  check('Réglages généraux : entrée Messagerie (comptes Google, ajout d’un compte)', secs.includes('messagerie') && /Comptes Google/.test(m) && /Ajouter un compte/.test(m), JSON.stringify({ secs, m: m.slice(0, 300) }));
  await page.keyboard.press('Escape'); await sleep(300);

  // (4) Vue #/messagerie (lot 5), bureau puis téléphone
  for (const [W, H, nom] of [[1500, 900, 'bureau'], [390, 800, 'telephone']]) {
    await page.setViewportSize({ width: W, height: H });
    await page.goto(B + '/#/messagerie'); await page.reload(); await sleep(2000);
    const t = await page.evaluate(() => ({ txt: document.querySelector('#view')?.innerText || '', scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    await cap(`messagerie-${nom}`);
    check(`Vue #/messagerie (${nom}) : affichée, sans erreur ni défilement horizontal`, t.txt.length > 20 && !/Failed|Cannot|undefined/.test(t.txt) && t.scrollW <= t.w, JSON.stringify({ ...t, txt: t.txt.slice(0, 300) }));
    // « Voir un exemple » (mails simulés) : la vue remplie
    await page.click('[data-demo]').catch(() => {}); await sleep(1500);
    const d = await page.evaluate(() => ({ txt: document.querySelector('#view')?.innerText || '', scrollW: document.documentElement.scrollWidth, w: innerWidth }));
    await cap(`messagerie-${nom}-exemple`);
    check(`Vue #/messagerie (${nom}) : l'exemple s'affiche (mails simulés), sans défilement horizontal`, /Exemple/.test(d.txt) && d.txt.length > 200 && d.scrollW <= d.w, JSON.stringify({ ...d, txt: d.txt.slice(0, 300) }));
  }
  // Le lien « Réglages › Messagerie » de la vue ouvre bien la section dans les Réglages généraux (avant : retombait sur Général)
  await page.setViewportSize({ width: 1500, height: 900 });
  // (comme le lien de la vue : changement d'adresse dans la page ; la route remet l'adresse d'avant et ouvre la fenêtre)
  await page.goto(B + '/#/jacquard'); await page.reload(); await page.waitForSelector('#input'); await sleep(500);
  await page.evaluate(() => { location.hash = '#/reglages/messagerie'; });
  await page.waitForFunction(() => /Comptes Google/.test(document.querySelector('#reg-b')?.innerText || ''), null, { timeout: 25000 }).catch(() => {});
  const lien = await page.evaluate(() => ({ on: document.querySelector('#modal .reg-menu .on')?.dataset.sec, txt: (document.querySelector('#reg-b')?.innerText || '').slice(0, 80) }));
  check('#/reglages/messagerie ouvre la section Messagerie des Réglages généraux', lien.on === 'messagerie' && /Comptes Google/.test(lien.txt), JSON.stringify(lien));

  // (5) Barre latérale : pas de défilement horizontal (le coin de barre de défilement faisait un carré blanc), titres tronqués
  const longP = (await f('/api/projects', { method: 'POST', body: { name: 'Projet au nom vraiment très très long pour déborder de la barre latérale gauche', rediger: false } })).project;
  const longF = await f('/api/threads', { method: 'POST', body: { project_id: longP.id } });
  await f(`/api/threads/${longF.id}`, { method: 'PATCH', body: { title: 'Fil au titre interminable_sans_espace_' + 'x'.repeat(80) } });
  for (const schema of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: schema });
    await page.setViewportSize({ width: 1500, height: 900 });
    await page.goto(`${B}/#/p/${longP.id}/t/${longF.id}`); await page.reload(); await page.waitForSelector('#input'); await sleep(900);
    const s = await page.evaluate(() => { const e = document.querySelector('#side .side-scroll'); const coin = getComputedStyle(e, '::-webkit-scrollbar-corner').backgroundColor;
      const deb = [...e.querySelectorAll('*')].filter(x => x.getBoundingClientRect().right > e.getBoundingClientRect().right + 1 && getComputedStyle(x).display !== 'none').map(x => x.className).slice(0, 5);
      return { sw: e.scrollWidth, cw: e.clientWidth, ox: getComputedStyle(e).overflowX, deb, coin }; });
    await page.screenshot({ path: join(OUT, `barre-laterale-${schema === 'dark' ? 'sombre' : 'clair'}.png`), clip: { x: 0, y: 0, width: 420, height: 900 } });
    check(`Barre latérale (${schema === 'dark' ? 'sombre' : 'préférence claire'}) : aucun défilement horizontal, titres longs tronqués`, s.sw <= s.cw + 1 && s.ox === 'hidden' && !s.deb.length, JSON.stringify(s));
  }
  await page.emulateMedia({ colorScheme: 'dark' });

  // (6) « Agents en cours » (ex-Manager) : phrase d'explication, liste lisible d'abord, technique replié ; #/manager = alias
  await f(`/api/threads/${longF.id}/messages`, { method: 'POST', body: { text: 'LENT : travaille un moment', sel: 'lmstudio:faux-modele' } });
  for (const [W, H, nom] of [[1500, 900, 'bureau'], [390, 800, 'telephone']]) {
    await page.setViewportSize({ width: W, height: H });
    await page.goto(`${B}/#/agents`); await page.reload(); await sleep(1500);
    await page.click('[data-mg-f="tous"]').catch(() => {}); await sleep(800);
    const a = await page.evaluate(() => { const v = document.querySelector('#view'); return { txt: v.innerText, lignes: v.querySelectorAll('.ag-l').length, tech: document.querySelector('#mg-tech')?.open, nav: document.querySelector('.side-nav [data-nav="manager"] .lbl')?.textContent, scrollW: document.documentElement.scrollWidth, w: innerWidth }; });
    await cap(`agents-en-cours-${nom}`);
    check(`Agents en cours (${nom}) : titre, phrase d'explication, liste lisible, rien de technique visible par défaut`, /Agents en cours/.test(a.txt) && /Ici, tous les agents qui travaillent pour toi en ce moment/.test(a.txt) && a.lignes >= 1 && a.tech === false && !/profondeur|budget|workflow|\.yaml|Prof\./i.test(a.txt) && a.nav === 'Agents en cours' && a.scrollW <= a.w, JSON.stringify({ ...a, txt: a.txt.slice(0, 400) }));
  }
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.click('#mg-tech > summary'); await sleep(400);
  const tech = await page.evaluate(() => document.querySelector('#mg-tech').innerText);
  await cap('agents-en-cours-details-techniques');
  check('Agents en cours : « Détails techniques » replié contient profondeur, budget et workflows', /profondeur max/.test(tech) && /budget/.test(tech) && /Workflows/.test(tech), tech.slice(0, 300));
  await page.goto(`${B}/#/manager`); await sleep(1200);
  check('Ancienne adresse #/manager : même page (alias)', /Agents en cours/.test(await page.evaluate(() => document.querySelector('#view h1')?.textContent || '')));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t16-retouches.json'), JSON.stringify({ suite: 'retouches', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[retouches] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
