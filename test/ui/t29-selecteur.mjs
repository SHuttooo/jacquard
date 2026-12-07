// RETIRÉ de npm run test:ui le 01/12/2026 : l’utilisateur a demandé une barre Récents par DATE, sans pastilles (« le truc rangé par état doit être à droite »). Le sélecteur par état ne vit plus que dans « Tout voir », vérifié par t22 (5) et t35.
// Suite 29 (30/11 soir) : sélecteur de Récents, dans un vrai navigateur (Chromium de l'image), sur une COPIE isolée de
// Jacquard remplie d'une structure réaliste sans contenu personnel (5 projets épinglés de test, des fils dans chaque état).
// Retour de l’utilisateur : trop de longueur, l'ordre pas forcément le bon, et pas de tableau à plusieurs colonnes (trois
// listes à la fois, « l'enfer ») : 4 pastilles, une seule liste à la fois, deux au plus en combinant.
// Vérifie : pastilles À toi N · En cours N · Échecs N · Finis ; un clic = seulement cette liste ; Ctrl+clic (appui long
// au doigt) combine deux pastilles, jamais trois ; une ligne par fil (projet et motif au survol), 6 lignes au plus
// puis « + N » ; « À toi » par défaut s'il y a quelque chose, sinon le dernier choix gardé ; Épinglés visibles sans
// défiler à 900 px de haut quelle que soit la pastille ; Relancer au survol et au clic droit ; « Tout voir » = le même
// sélecteur en grand sans limite ; téléphone ; aucune erreur JavaScript.
// Captures : test/resultats/selecteur/.
// Usage : node test/ui/t29-selecteur.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'selecteur'); mkdirSync(OUT, { recursive: true });
const MOCK = 7983, PORT = 7984, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-selecteur-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
// 5 projets épinglés de test (comme la barre réelle de l’utilisateur).
const EPINGLES = [['robotique', 'Robotique'], ['humanoide', 'Humanoïde'], ['bras', 'Bras articulé'], ['veille', 'Veille'], ['domotique', 'Domotique']];
writeFileSync(join(app, 'config', 'projets-epingles.yaml'), YAML.stringify({ epingles: EPINGLES.map(([id, nom]) => ({ id, nom })) }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

// ---------- Structure réaliste, sans contenu personnel ----------
const ids = {};
async function remplir() {
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(data, 'jacquard.db'));
  const R = db.raw;
  const NOW = Date.now(), il_y_a = min => new Date(NOW - min * 60e3).toISOString();
  R.prepare(`UPDATE projects SET owner_id = 'proprio'`).run();
  const msg = (t, role, author, content, min, meta = null) => { const m = db.addMessage({ thread_id: t.id, role, author, content, meta }); R.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(il_y_a(min), m.id); R.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(il_y_a(min), t.id); return m; };
  const conv = (pid, titre, min, { rep = 'C’est fait.', meta = null } = {}) => {
    const t = db.createThread({ project_id: pid, title: titre, kind: 'fil' });
    msg(t, 'user', 'proprio', 'Consigne de test.', min + 1); msg(t, 'assistant', 'jacquard', rep, min, meta); return t;
  };
  const P = EPINGLES.map(([id]) => id);
  for (const id of P) if (!db.getProject(id)) throw new Error('projet épinglé absent : ' + id);
  // À toi (2) : fins de tour sur une question.
  ids.question = conv(P[2], 'Choisir le réducteur', 3, { rep: 'Deux options.\n\nTu préfères le planétaire ou le cycloïdal ?' }).id;
  ids.question2 = conv(P[0], 'Valider le plan du cours', 9, { rep: 'Voici le plan. Je le garde tel quel ?' }).id;
  // Échecs (4).
  ids.echec = conv(P[0], 'Compiler le firmware', 8, { rep: '⚠️ Aucun modèle n’a pu répondre.', meta: { echec: true } }).id;
  conv(P[1], 'Simulation de marche', 40, { rep: '⚠️ Erreur (lmstudio)', meta: { echec: true } });
  conv(P[4], 'Relevé des capteurs', 90, { rep: '⚠️ Erreur (lmstudio)', meta: { echec: true } });
  conv('jacquard', 'Fiche de révision', 200, { rep: '⚠️ Aucun modèle n’a pu répondre.', meta: { echec: true } });
  // Finis : une vingtaine.
  const sujets = ['Dimensionner la hanche', 'Comparer deux bibliothèques', 'Tri des téléchargements', 'Plan de la semaine', 'Script de sauvegarde', 'Résumé d’article', 'Calcul de couple', 'Schéma électrique'];
  for (let i = 0; i < 20; i++) conv(i % 3 ? P[i % 5] : 'jacquard', `${sujets[i % sujets.length]} ${i + 1}`, 12 + i * 55);
  ids.P = P;
  db.raw.close?.();
}

let br, page;
const erreurs = [];
const cap = (n, p = page) => p.screenshot({ path: join(OUT, n + '.png') });
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const texte = (sel, p = page) => p.$eval(sel, e => e.innerText).catch(() => '');
const choisies = (p = page, z = '#recents') => p.$$eval(`${z} [data-rc-pil].on`, l => l.map(b => b.dataset.rcPil).join(','));
const etats = (p = page, z = '#recents') => p.$$eval(`${z} .rc-l`, l => l.map(x => [...x.classList].find(c => c.startsWith('e-')).slice(2)));
const pil = async (k, opt = {}, p = page) => { await p.click(`#recents [data-rc-pil="${k}"]`, opt); await sleep(200); };
// Épinglés visibles sans défiler : chaque projet épinglé est dans la zone visible de la barre, sans défilement.
const epinglesVisibles = (p = page) => p.evaluate(() => {
  const s = document.querySelector('.side-scroll'), r = s.getBoundingClientRect();
  const items = [...document.querySelectorAll('#epingles .item')];
  return { n: items.length, haut: s.scrollTop, ok: items.length === 5 && s.scrollTop === 0 && items.every(i => { const b = i.getBoundingClientRect(); return b.top >= r.top && b.bottom <= r.bottom + 1; }), bas: Math.round(items.at(-1)?.getBoundingClientRect().bottom || 0), fin: Math.round(r.bottom) };
});
let mock;
try {
  mock = await fauxModele(MOCK);
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg');
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  await remplir();

  // ===== (1) Pastilles et liste =====
  await page.goto(B + '/');
  await page.waitForSelector('#recents [data-rc-pil]', { timeout: 20000 });
  await page.waitForSelector('#epingles .item', { timeout: 10000 }).catch(() => {});
  await sleep(600);
  const noms = await page.$$eval('#recents [data-rc-pil]', l => l.map(b => [b.querySelector('.rc-pn')?.innerText, b.querySelector('.rc-pc')?.innerText].filter(Boolean).join(' ')));
  check('4 pastilles : À toi N · En cours · Échecs N · Finis', noms.join(' | ') === 'À toi 2 | En cours | Échecs 4 | Finis', noms.join(' | '));
  check('Pastilles lisibles en entier dans la barre (aucun libellé coupé)', await page.$$eval('#recents [data-rc-pil] .rc-pn', l => l.length === 4 && l.every(x => x.scrollWidth <= x.clientWidth + 1)));
  check('Par défaut : « À toi » (il y a des fils qui attendent)', (await choisies()) === 'attend', await choisies());
  check('« À toi » : seulement les fils qui attendent', JSON.stringify(await etats()) === '["attend","attend"]', await etats());
  const lignes = await page.$$eval('#recents .rc-l', l => l.map(x => ({ h: x.getBoundingClientRect().height, titre: x.title, d: !!x.querySelector('.rc-d'), pt: !!x.querySelector('.rc-pt') })));
  check('Une ligne par fil (≤ 32 px) : pastille, titre, temps', lignes.every(l => l.h <= 32 && l.d && l.pt), JSON.stringify(lignes.map(l => l.h)));
  check('Projet et motif au survol (info-bulle)', /Bras articulé · Te pose une question|Bras articulé · /.test(lignes[0]?.titre || ''), lignes[0]?.titre);
  let ep = await epinglesVisibles();
  check('Épinglés : les 5 projets visibles sans défiler à 900 px (« À toi »)', ep.ok, JSON.stringify(ep));
  await cap('1-barre-a-toi');
  await pil('echec');
  check('Clic sur « Échecs » : seulement les échecs', (await choisies()) === 'echec' && (await etats()).length === 4 && (await etats()).every(e => e === 'echec'), await etats());
  check('… pastille marquée (aria-pressed)', (await page.getAttribute('#recents [data-rc-pil="echec"]', 'aria-pressed')) === 'true' && (await page.getAttribute('#recents [data-rc-pil="attend"]', 'aria-pressed')) === 'false');
  const rowE = `#recents [data-rc-ouvrir$="${ids.echec}"]`;
  check('Relancer caché sans survol', !(await page.isVisible(`${rowE} .rc-relancer`)));
  await page.hover(rowE); await sleep(100);
  check('Relancer visible au survol (à la place du temps)', await page.isVisible(`${rowE} .rc-relancer`) && !(await page.isVisible(`${rowE} .rc-d`)));
  check('Motif au survol d’un échec', /Robotique · Échec/.test(await page.getAttribute(rowE, 'title')));
  await cap('2-barre-echecs-survol');
  await page.click(rowE, { button: 'right' }); await sleep(250);
  const menu = await texte('#ctxmenu');
  check('Clic droit sur un fil en échec : « Ouvrir le fil » et « Relancer »', /Ouvrir le fil/.test(menu) && /Relancer/.test(menu), menu);
  await cap('3-barre-clic-droit');
  await page.keyboard.press('Escape'); await page.mouse.click(800, 400); await sleep(150);
  await pil('fini');
  const nF = (await etats()).length;
  check('« Finis » : 6 lignes au plus, puis « + N » vers « Tout voir »', nF === 6 && /^\+ \d+$/.test((await texte('#recents .rc-plus')).trim()) && (await page.getAttribute('#recents .rc-plus', 'href')) === '#/recents', `${nF} ${await texte('#recents .rc-plus')}`);
  ep = await epinglesVisibles();
  check('Épinglés visibles sans défiler avec 6 lignes et « + N »', ep.ok, JSON.stringify(ep));

  // ===== (2) Combiner deux pastilles =====
  await pil('echec', { modifiers: ['Control'] });
  const mix = await etats();
  check('Ctrl+clic : « Finis » et « Échecs » combinés', (await choisies()) === 'echec,fini' && mix.includes('echec') && mix.includes('fini'), `${await choisies()} ${mix}`);
  check('… échecs d’abord, 6 lignes au plus', mix.length === 6 && mix.slice(0, 4).every(e => e === 'echec'), mix);
  ep = await epinglesVisibles();
  check('Épinglés visibles sans défiler avec deux pastilles combinées', ep.ok, JSON.stringify(ep));
  await cap('4-barre-combinee');
  await pil('attend', { modifiers: ['Meta'] });
  check('Cmd+clic sur une troisième : jamais plus de deux pastilles', (await choisies()).split(',').length === 2 && (await choisies()).includes('attend'), await choisies());
  await pil('attend', { modifiers: ['Control'] });
  check('Ctrl+clic sur une pastille déjà choisie : elle se retire', (await choisies()).split(',').length === 1 && !(await choisies()).includes('attend'), await choisies());
  await pil('attend', { modifiers: ['Control'] }); await pil('attend', { modifiers: ['Control'] });
  check('… mais la dernière reste (jamais aucune)', (await choisies()).split(',').length >= 1);
  await pil('en_cours');
  check('Clic simple après une combinaison : une seule liste', (await choisies()) === 'en_cours' && /Aucun agent ne travaille/.test(await texte('#recents .rc-vide')), await texte('#recents'));

  // ===== (3) Mémoire du choix =====
  await pil('echec');
  check('Choix gardé sur l’appareil (localStorage)', (await page.evaluate(() => localStorage.getItem('jacquard.recents-filtre'))) === '["echec"]');
  await page.reload(); await page.waitForSelector('#recents [data-rc-pil]', { timeout: 10000 }); await sleep(600);
  check('Au rechargement : « À toi » d’abord tant qu’il y a quelque chose', (await choisies()) === 'attend', await choisies());
  // l’utilisateur répond aux deux questions : plus rien n'attend → le dernier choix revient.
  for (const id of [ids.question, ids.question2]) await api(page, `/api/threads/${id}/messages`, { method: 'POST', body: { text: 'Le premier.', sel: 'auto' } });
  for (let i = 0; i < 40; i++) { const r = await api(page, '/api/recents?limite=15'); if (!r.j.compteurs?.attend && !r.j.compteurs?.en_cours) break; await sleep(300); }
  await page.evaluate(() => localStorage.setItem('jacquard.recents-filtre', '["echec","fini"]'));
  await page.reload(); await page.waitForSelector('#recents [data-rc-pil]', { timeout: 10000 }); await sleep(600);
  check('« À toi » vide : le dernier choix (même combiné) revient', (await choisies()) === 'echec,fini', await choisies());
  check('… et « À toi » n’affiche plus de nombre', (await texte('#recents [data-rc-pil="attend"]')).trim() === 'À toi');
  check('Badge « attend ta réponse » caché quand rien n’attend', !(await page.isVisible('#rc-attn')));

  // ===== (4) Tout voir =====
  await page.click('#sec-recents .rc-tout');
  await page.waitForSelector('#rcp-sel [data-rc-pil]', { timeout: 10000 }); await sleep(800);
  check('« Tout voir » : le même sélecteur, même choix', (await choisies(page, '#rcp-sel')) === 'echec,fini', await choisies(page, '#rcp-sel'));
  const nT = (await etats(page, '#rcp-liste')).length;
  check('« Tout voir » : sans limite de 6 lignes', nT >= 24, nT);
  const hT = await page.$eval('#rcp-liste .rc-l', l => l.getBoundingClientRect().height);
  const hP = await page.$eval('#rcp-sel [data-rc-pil]', b => b.getBoundingClientRect().height);
  check('« Tout voir » : en plus grand (lignes ≥ 40 px, pastilles ≥ 32 px)', hT >= 40 && hP >= 32, `${hT} ${hP}`);
  await page.click('#rcp-sel [data-rc-pil="echec"]'); await sleep(300);
  check('« Tout voir » : un clic = une seule liste, et la barre suit', (await choisies(page, '#rcp-sel')) === 'echec' && (await choisies()) === 'echec' && (await etats(page, '#rcp-liste')).every(e => e === 'echec'));
  check('« Tout voir » n’ouvre pas de tableau en colonnes', !(await page.$('#tb, [data-tb-col]')) && /#\/recents$/.test(page.url()));
  await cap('5-tout-voir');
  // Clic sur une ligne = ouvre le fil.
  await page.click(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"]`);
  await page.waitForFunction(id => location.hash.includes(id), ids.echec, { timeout: 8000 }).catch(() => {});
  check('Clic sur une ligne : le fil s’ouvre', page.url().includes(ids.echec));

  // ===== (5) Téléphone 390 px =====
  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const tel = await tctx.newPage(); tel.on('pageerror', e => erreurs.push('téléphone : ' + e.message));
  await tel.goto(B + '/offline.html'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.evaluate(() => localStorage.setItem('jacquard.recents-filtre', '["fini"]'));
  await tel.goto(B + '/'); await tel.waitForSelector('#rc-menu-n', { state: 'attached', timeout: 15000 }); await sleep(1000);
  await tel.click('[data-act="toggle-side"].mobile-only'); await sleep(600);
  check('Téléphone : le dernier choix (« Finis ») dans le tiroir', (await choisies(tel)) === 'fini', await choisies(tel));
  const geo = await tel.evaluate(() => { const s = document.querySelector('#side').getBoundingClientRect(); const p = [...document.querySelectorAll('#recents [data-rc-pil]')].map(b => b.getBoundingClientRect()); const l = [...document.querySelectorAll('#recents .rc-l')].map(b => b.getBoundingClientRect()); return { pOk: p.length === 4 && p.every(b => b.right <= s.right + 1 && b.height >= 36), lOk: l.length > 0 && l.length <= 6 && l.every(b => b.height >= 44 && b.right <= s.right + 1) }; });
  check('Téléphone : pastilles dans le tiroir (≥ 36 px), lignes ≥ 44 px, sans débordement', geo.pOk && geo.lOk, JSON.stringify(geo));
  // Appui long sur « Échecs » : combine.
  await tel.evaluate(async () => {
    const b = document.querySelector('#recents [data-rc-pil="echec"]'), r = b.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, clientX: r.left + 10, clientY: r.top + 10 };
    b.dispatchEvent(new PointerEvent('pointerdown', o));
    await new Promise(ok => setTimeout(ok, 650));
    b.dispatchEvent(new PointerEvent('pointerup', o));
    b.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: o.clientX, clientY: o.clientY }));
  });
  await sleep(300);
  check('Téléphone : appui long sur une pastille = combiner', (await choisies(tel)) === 'echec,fini', await choisies(tel));
  await cap('6-telephone-combine', tel);
  await tel.tap('#recents [data-rc-pil="echec"]'); await sleep(300);
  check('Téléphone : toucher une pastille = une seule liste', (await choisies(tel)) === 'echec', await choisies(tel));
  check('Téléphone : pas de menu du clic droit sur les pastilles', !(await tel.$('#ctxmenu')));
  await cap('7-telephone-tiroir', tel);
  await tel.goto(B + '/#/recents'); await tel.waitForSelector('#rcp-liste .rc-l', { timeout: 10000 }).catch(() => {}); await sleep(500);
  check('Téléphone : « Tout voir » sans défilement horizontal', !(await tel.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await cap('8-telephone-tout-voir', tel);

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock?.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt29-selecteur : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
