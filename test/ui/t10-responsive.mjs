// Suite 10 : interface RESPONSIVE aux largeurs intermédiaires (fenêtre étroite de l'appli bureau, tablette, téléphone),
// sur une COPIE isolée de Jacquard. Pour chaque largeur de 360 à 2560 : pas de défilement horizontal de la page,
// barre du haut sans élément coupé (onglets dans leur bande, rond de quota toujours visible et sa fenêtre dans l'écran),
// panneau de droite en COLONNE qui pousse la conversation dès 761 px (01/12, comme Claude Code ; ouverte par défaut,
// Ctrl+. la ferme et la rouvre), barre latérale en rail d'icônes (761-1199), téléphone (≤ 760) : pas de colonne,
// zone de saisie qui tient.
// Usage : npm run test:ui (ou node test/ui/t10-responsive.mjs [dossier du code], par défaut ce dépôt) [suffixe des captures]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const SUFFIXE = process.argv[3] || '';
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'responsive'); mkdirSync(OUT, { recursive: true });
const MOCK = 7951, PORT = 7952, B = `http://127.0.0.1:${PORT}`;
const SANS_TOAST = ['--disable-features=NativeNotifications,SystemNotifications'];
const LARGEURS = [360, 375, 768, 1024, 1280, 1440, 1500, 1600, 1920, 2560];
const res = [], preuves = {};
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-resp-'));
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
let cookie = '';
const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const attendre = async (fn, maxS = 20, pas = 300) => { for (let i = 0; i < maxS * 1000 / pas; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(pas); } return null; };

// Pire cas du rond de quota : trois forfaits mesurés, dont une limite presque atteinte, et un contexte à 92 %.
const PIRE_CAS = () => {
  window.dispatchEvent(new Event('resize'));
};

// Mesures dans la page : débordements, éléments de la barre du haut coupés ou cachés sous un panneau.
const MESURE = () => {
  const vis = el => { if (!el) return false; const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const R = el => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
  const top = document.querySelector('#top'), main = document.querySelector('#main'), right = document.querySelector('#right'), side = document.querySelector('#side');
  const rt = top.getBoundingClientRect();
  const coupes = [];
  // Tout élément visible de la barre (hors contenu de la bande d'onglets, qui défile) doit tenir dans la barre et dans l'écran.
  const items = [...top.querySelectorAll('#crumbs, #tabs, .top-right > *, [data-act=toggle-side]')].filter(vis);
  for (const el of items) {
    const r = el.getBoundingClientRect();
    if (r.left < rt.left - 1 || r.right > rt.right + 1 || r.right > innerWidth + 1) coupes.push({ el: el.id || el.className || el.tagName, ...R(el), barre: R(top) });
  }
  // Rien de la barre ne doit passer sous le panneau de droite quand il est en colonne
  const rightCol = vis(right) && getComputedStyle(right).position !== 'fixed';
  if (rightCol && rt.right > right.getBoundingClientRect().left + 1) coupes.push({ el: '#top sous #right', top: R(top), right: R(right) });
  // Chevauchements entre les blocs de la barre
  const blocs = [...top.querySelectorAll('#crumbs, #tabs, .top-right')].filter(vis).map(e => ({ id: e.id || e.className, ...R(e) })).sort((a, b) => a.l - b.l);
  for (let i = 1; i < blocs.length; i++) if (blocs[i].l < blocs[i - 1].r - 1) coupes.push({ chevauchement: [blocs[i - 1].id, blocs[i].id], a: blocs[i - 1], b: blocs[i] });
  const tabs = document.querySelector('#tabs');
  const tabsEntiers = !vis(tabs) || tabs.scrollWidth <= tabs.clientWidth + 1;
  const tabsOk = !vis(tabs) || tabs.scrollWidth <= tabs.clientWidth + 1 || /auto|scroll/.test(getComputedStyle(tabs).overflowX);
  const rond = document.querySelector('#quota-rond');
  const bar = document.querySelector('#composer .comp-bar'), send = document.querySelector('#send');
  const debordants = [];
  // éléments qui dépassent à droite de l'écran (hors tiroirs fermés hors champ et éléments dans un conteneur qui défile)
  for (const el of document.querySelectorAll('#app *')) {
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.right <= innerWidth + 1) continue;
    let p = el.parentElement, dansDefil = false; while (p && p !== document.body) { const s = getComputedStyle(p); if (/auto|scroll|hidden|clip/.test(s.overflowX)) { const pr = p.getBoundingClientRect(); if (pr.right <= innerWidth + 1) { dansDefil = true; break; } } p = p.parentElement; }
    if (!dansDefil && vis(el)) debordants.push((el.id ? '#' + el.id : '') + '.' + String(el.className).slice(0, 40) + ' r=' + Math.round(r.right));
  }
  // Contenu de la zone centrale qui dépasse de #main (masqué par le découpage, donc illisible)
  const rm = main.getBoundingClientRect(), horsMain = [];
  for (const el of main.querySelectorAll('#view *, #composer *')) {
    const r = el.getBoundingClientRect(); if (!r.width || (r.left >= rm.left - 1 && r.right <= rm.right + 1)) continue;
    let p = el.parentElement, dansDefil = false; while (p && p !== main) { if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.getBoundingClientRect().right <= rm.right + 1 && p.getBoundingClientRect().left >= rm.left - 1) { dansDefil = true; break; } p = p.parentElement; }
    if (!dansDefil && vis(el) && getComputedStyle(el).position !== 'fixed') horsMain.push((el.id ? '#' + el.id : '') + '.' + String(el.className).slice(0, 40) + ` [${Math.round(r.left)}..${Math.round(r.right)}]`);
  }
  return {
    horsMain: horsMain.slice(0, 8),
    w: innerWidth, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth,
    coupes, tabsOk, tabsEntiers, rondVis: vis(rond), debordants: debordants.slice(0, 8),
    side: vis(side) ? { ...R(side), position: getComputedStyle(side).position } : null,
    right: vis(right) ? { ...R(right), position: getComputedStyle(right).position } : null,
    main: R(main), top: R(top),
    barOk: !bar || !vis(bar) || bar.scrollWidth <= bar.clientWidth + 1,
    sendOk: !vis(send) || send.getBoundingClientRect().right <= innerWidth - 2,
    menuTel: vis(document.querySelector('#top [data-act=toggle-side]')),
    messages: document.querySelectorAll('.conv .m-user, .conv .m-bot').length,
  };
};

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Projet au nom assez long pour la barre', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  await f(`/api/threads/${fil.id}`, { method: 'PATCH', body: { title: 'Rendre Jacquard utilisable sur téléphone et en fenêtre étroite' } });

  br = await chromium.launch({ channel: 'chrome', headless: true, args: SANS_TOAST }).catch(() => chromium.launch({ headless: true, args: SANS_TOAST })); // conteneur jetable du NAS : Chromium de l'image
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  // Pire cas du rond de quota : forfaits mesurés (dont une limite à 93 %) et contexte du fil à 92 % du seuil.
  const dans = h => new Date(Date.now() + h * 3600e3).toISOString();
  await page.route('**/api/quotas', r => r.fulfill({ json: { quotas: [
    { provider: 'claude', plan: 'max', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: 47, resetsAt: dans(70) }, { id: 'five_hour', nom: '5 heures', usedPct: 12, resetsAt: dans(3) }] },
    { provider: 'antigravity', plan: 'ai-pro', fenetres: [{ id: 'semaine-gemini', nom: 'Semaine, Gemini', usedPct: 93, resetsAt: dans(30) }, { id: 'cinq-gemini', nom: '5 heures, Gemini', usedPct: 0, confiance: 'estime' }] },
    { provider: 'codex', plan: 'plus', fenetres: [] }] } }));
  await page.route(/\/api\/threads\/[^/]+\/contexte$/, r => r.fulfill({ json: { tokens: 73600, seuil: 80000, passation: 120000, en_cours: false, compactions: [], budget: { depense: { usd: 0.4, tokens: 123400, tours: 3 }, limite: {} } } }));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input');
  // Un message très long sans espace (lien, chemin) et du code : ne doivent jamais élargir la page.
  const long = 'https://exemple.fr/' + 'chemin-tres-long/'.repeat(30) + ' et `' + 'x'.repeat(200) + '`';
  const envoi = await f(`/api/threads/${fil.id}/messages`, { method: 'POST', body: { text: long, sel: 'lmstudio:faux-modele' } });
  const rep = await attendre(async () => { const d = await f(`/api/threads/${fil.id}`); return (d.messages || []).length >= 2 && !d.occupe ? d.messages.length : null; }, 30);
  check('Fil avec un message très long (lien sans espace, code) et sa réponse', envoi._status < 300 && rep, JSON.stringify({ statut: envoi._status, rep }));
  await sleep(800);

  for (const W of LARGEURS) {
    const H = W <= 400 ? 780 : W <= 800 ? 1024 : 900;
    await page.setViewportSize({ width: W, height: H });
    await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.reload(); await page.waitForSelector('#input'); await sleep(700);
    await page.evaluate(PIRE_CAS); await sleep(250);
    const m = await page.evaluate(MESURE);
    preuves['w' + W] = m;
    await page.screenshot({ path: join(OUT, `w${String(W).padStart(4, '0')}${SUFFIXE}.png`) });
    check(`${W} px : pas de défilement horizontal de la page (fil avec message très long affiché)`, m.messages >= 2 && m.scrollW <= W && m.bodyScrollW <= W, JSON.stringify({ messages: m.messages, scrollW: m.scrollW, body: m.bodyScrollW, debordants: m.debordants }));
    check(`${W} px : rien ne dépasse de la zone centrale (message long replié)`, !m.horsMain.length, JSON.stringify(m.horsMain));
    check(`${W} px : barre du haut sans élément coupé ni caché sous un panneau`, !m.coupes.length, JSON.stringify(m.coupes));
    check(`${W} px : onglets lisibles (dans leur bande, qui défile si besoin)`, m.tabsOk);
    if (W > 760) check(`${W} px : les cinq onglets visibles en entier, sans défiler`, m.tabsEntiers);
    check(`${W} px : zone de saisie qui tient (Envoyer visible)`, m.barOk && m.sendOk, JSON.stringify({ barOk: m.barOk, sendOk: m.sendOk }));
    // Rond de quota : en bas de la barre latérale (comme l'appli Claude ; au téléphone, dans le tiroir de gauche) ; sa
    // fenêtre (limites, santé des modèles, contexte du fil, fils) tient dans l'écran et se referme par Échap.
    {
      const tel = W <= 760;
      const place = await page.evaluate(() => { const e = document.querySelector('#quota-rond'), r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return { vis: r.width > 0 && s.display !== 'none' && s.visibility !== 'hidden' && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1, enBas: r.top > innerHeight * 0.6, dansBarre: !!e.closest('#composer .comp-bar'), aGaucheDeJoindre: (() => { const j = document.querySelector("#joindre").getBoundingClientRect(); return r.right <= j.left + 1 && Math.abs((r.top + r.bottom) / 2 - (j.top + j.bottom) / 2) < 3; })(), jr: JSON.stringify(document.querySelector("#joindre").getBoundingClientRect()), t: Math.round(r.top), l: Math.round(r.left) }; });
      const ok = place.vis && place.enBas && place.dansBarre && place.aGaucheDeJoindre && await (async () => {
        await page.click('#quota-rond'); await page.waitForSelector('#popover .usage-pop', { timeout: 5000 }); await sleep(250);
        const r = await page.evaluate(() => { const p = document.querySelector('#popover'), b = p.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, bas: b.bottom, h: innerHeight, txt: p.innerText }; });
        await page.screenshot({ path: join(OUT, `w${String(W).padStart(4, '0')}${SUFFIXE}-rond-quota.png`) });
        const dedans = r.l >= 0 && r.r <= W + 1 && r.t >= 0 && r.bas <= r.h + 1 && /Limites des forfaits/.test(r.txt) && /Contexte : .* avant résumé/.test(r.txt) && /Claude/.test(r.txt) && /remise à zéro/.test(r.txt);
        await page.keyboard.press('Escape'); await sleep(150);
        const ferme = await page.evaluate(() => document.querySelector('#popover').hidden);
        if (!dedans || !ferme) console.log(JSON.stringify({ ...r, ferme }));
        return dedans && ferme;
      })();
      check(`${W} px : rond de quota dans la barre de saisie, à gauche de Joindre, sa fenêtre lisible en entier dans l'écran, refermée par Échap`, ok, JSON.stringify(place));
    }
    if (W <= 760) {
      check(`${W} px : mise en page téléphone (barre latérale cachée, bouton menu)`, !m.side && m.menuTel && !m.right, JSON.stringify({ side: m.side, right: m.right, menu: m.menuTel }));
      // Tiroir : le menu est une courte liste avec noms (01/12), les projets et fils gardent l'essentiel de la hauteur.
      await page.click('#top [data-act=toggle-side]'); await sleep(350);
      const t = await page.evaluate(() => {
        const side = document.querySelector('#side').getBoundingClientRect(), nav = [...document.querySelectorAll('.side-nav > .item')].filter(e => e.getBoundingClientRect().width > 0).map(e => e.getBoundingClientRect());
        const arbre = document.querySelector('#side .side-scroll').getBoundingClientRect();
        return { n: nav.length, uneColonne: nav.every(r => Math.abs(r.left - nav[0].left) < 2), libelles: [...document.querySelectorAll('.side-nav > .item')].filter(e => e.getBoundingClientRect().width > 0).every(e => e.querySelector('.lbl') && getComputedStyle(e.querySelector('.lbl')).display !== 'none'), dedans: nav.every(r => r.left >= side.left - 1 && r.right <= side.right + 1), haut: Math.round(nav[0]?.height || 0), arbre: Math.round(arbre.height), ecran: innerHeight };
      });
      await page.screenshot({ path: join(OUT, `w${String(W).padStart(4, '0')}${SUFFIXE}-tiroir-gauche.png`) });
      await page.keyboard.press('Escape'); await sleep(200);
      check(`${W} px : tiroir de gauche, menu en liste avec noms (≥ 44 px de haut) et arbre des fils sur plus de la moitié de l'écran`, t.n >= 5 && t.uneColonne && t.libelles && t.dedans && t.haut >= 44 && t.arbre > t.ecran / 2, JSON.stringify(t));
      continue;
    }
    {
      // 01/12 : dès 1000 px, le panneau de droite est une colonne qui pousse la conversation ; en dessous, plein écran à la demande.
      if (W >= 1000) check(`${W} px : panneau de droite en colonne à côté de la conversation (jamais par-dessus)`, m.side && m.right && m.right.position !== 'fixed' && m.main.r <= m.right.l + 1 && m.right.r <= W + 1 && m.right.w >= 280, JSON.stringify({ side: m.side, right: m.right, main: m.main }));
      else check(`${W} px : pas de colonne de droite (saisie entière), panneau à la demande`, !m.right, JSON.stringify(m.right));
      if (W < 1200) {
        check(`${W} px : barre latérale en rail d'icônes`, m.side && m.side.w <= 72, JSON.stringify(m.side));
        await page.click('#side [data-act=ouvrir-rail]'); await sleep(300);
        const s = await page.evaluate(() => { const e = document.querySelector('#side'); const b = e.getBoundingClientRect(); return { w: b.width, pos: getComputedStyle(e).position, arbre: !!document.querySelector('#side .side-scroll')?.getBoundingClientRect().width, scrollW: document.documentElement.scrollWidth }; });
        await page.screenshot({ path: join(OUT, `w${String(W).padStart(4, '0')}${SUFFIXE}-rail-ouvert.png`) });
        s.voile = await page.evaluate(W => document.elementFromPoint(W - 20, 300)?.id, W);
        await page.mouse.click(W - 20, 300); await sleep(300);
        const s2 = await page.evaluate(() => document.querySelector('#side').getBoundingClientRect().width);
        check(`${W} px : le rail s'ouvre en barre complète par-dessus (projets et fils) puis se referme`, s.w >= 240 && s.pos === 'fixed' && s.voile === 'voile' && s.arbre && s.scrollW <= W && s2 <= 72, JSON.stringify({ ...s, apres: s2 }));
      } else check(`${W} px : barre latérale complète`, m.side && m.side.w >= 240, JSON.stringify(m.side));
    }
  }
  // Raccourci Ctrl+. à 1440 px : ferme la colonne de droite (la conversation reprend la place), puis la rouvre en colonne.
  await page.setViewportSize({ width: 1440, height: 900 }); await page.reload(); await page.waitForSelector('#input'); await sleep(400);
  const etatDroit = () => page.evaluate(() => { const r = document.querySelector('#right'); return { disp: getComputedStyle(r).display, pos: getComputedStyle(r).position, mainR: Math.round(document.querySelector('#main').getBoundingClientRect().right), l: Math.round(r.getBoundingClientRect().left) }; });
  const kb0 = await etatDroit();
  await page.keyboard.press('Control+.'); await sleep(250);
  const kb1 = await etatDroit();
  await page.keyboard.press('Control+.'); await sleep(250);
  const kb2 = await etatDroit();
  check('Ctrl+. à 1440 px : ferme la colonne de droite (la conversation s\'élargit), puis la rouvre en colonne', kb0.disp !== 'none' && kb1.disp === 'none' && kb1.mainR >= 1439 && kb2.disp !== 'none' && kb2.pos !== 'fixed' && kb2.mainR <= kb2.l + 1, JSON.stringify({ kb0, kb1, kb2 }));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, `zz-erreur${SUFFIXE}.png`) }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, `resultats-t10-responsive${SUFFIXE}.json`), JSON.stringify({ suite: 'responsive', at: new Date().toISOString(), code: SRC, ok, total: res.length, res, preuves }, null, 1));
  console.log(`\n[responsive] ${ok} / ${res.length} réussis`);
}
