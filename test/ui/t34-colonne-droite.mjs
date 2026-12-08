// Suite 34 : panneau de droite en COLONNE, comme Claude Code (01/12), sur une COPIE isolée de Jacquard.
// À 2090, 1440 et 1280 px (et 1000 : ≥ 1000 px) : la colonne pousse la conversation (boîtes de #right et de la conversation / la saisie
// disjointes), ouverte par défaut (localStorage vide), fermée puis rouverte par le bouton, la croix du panneau et Ctrl+.,
// état gardé après rechargement, pas de défilement horizontal, conversation lisible (texte ≤ 820 px), bouton
// « Navigateur partagé » dans la barre du haut, jamais par-dessus le contenu. À 768 px (761-999) : fermée par défaut,
// pas de colonne (la saisie n'y tiendrait pas), panneau plein écran à la demande. À 390 px (téléphone) : pas de colonne,
// panneau plein écran à la demande. Livrables : les fichiers techniques (memoire-fil-*, journal-*) n'y sont pas.
// Usage : node test/ui/t34-colonne-droite.mjs [dossier du code] [capture 2090 px (.png)] [capture 1393 px (.png)]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const CAPTURE = process.argv[3] || '';
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'colonne-droite'); mkdirSync(OUT, { recursive: true });
const MOCK = 7961, PORT = 7962, B = `http://127.0.0.1:${PORT}`;
const TAILLES = [[2090, 1600], [1440, 900], [1280, 800], [1000, 800], [768, 1024], [390, 844]];
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 500) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-col-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };
const attendre = async (fn, maxS = 20, pas = 300) => { for (let i = 0; i < maxS * 1000 / pas; i++) { const v = await fn().catch(() => null); if (v) return v; await sleep(pas); } return null; };
// Cherche le dossier « donnees » du projet créé (data/projets/…).
const dossierDonnees = () => { const pile = [join(data, 'projets')]; while (pile.length) { const d = pile.pop(); let l = []; try { l = readdirSync(d); } catch { continue; } for (const n of l) { const p = join(d, n); try { if (!statSync(p).isDirectory()) continue; } catch { continue; } if (n === 'donnees') return p; pile.push(p); } } return null; };

// Mesures : boîtes du panneau, de la conversation, de la saisie et du bouton Navigateur partagé.
const MESURE = () => {
  const vis = el => { if (!el) return false; const s = getComputedStyle(el); if (s.display === 'none' || s.visibility === 'hidden') return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const R = el => { if (!vis(el)) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
  const inter = (a, b) => !!(a && b && a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1);
  const right = document.querySelector('#right'), main = document.querySelector('#main');
  const conv = document.querySelector('#view .conv'), comp = document.querySelector('#composer .comp-box'), saisie = document.querySelector('#composer');
  const nav = document.querySelector('#nav-direct-btn');
  const rr = R(right), rm = R(main), rc = R(conv), rs = R(saisie), rb = R(comp), rn = R(nav);
  // Le bouton Navigateur partagé ne recouvre rien : ni le panneau, ni la conversation, ni la saisie ; il est dans la barre du haut.
  // Rien de la saisie ne sort de la zone centrale (saisie entière, pas coupée sous la colonne).
  const rmm = main.getBoundingClientRect();
  const saisieHors = [...document.querySelectorAll('#composer *')].filter(e => { if (!vis(e)) return false; const r = e.getBoundingClientRect(); return r.left < rmm.left - 1 || r.right > rmm.right + 1; }).map(e => e.id || String(e.className)).slice(0, 5);
  const bar = document.querySelector('#composer .comp-bar');
  const barOk = !bar || !vis(bar) || bar.scrollWidth <= bar.clientWidth + 1;
  // Boîte VISIBLE (coupée par sa zone qui défile) : une conversation qui défile passe sous la barre du haut sans être recouverte.
  const visible = e => { const b = R(e), z = R(e.closest('#right-body, #view, #composer')); if (!b || !z) return b; const c = { l: Math.max(b.l, z.l), r: Math.min(b.r, z.r), t: Math.max(b.t, z.t), b: Math.min(b.b, z.b) }; return c.l < c.r && c.t < c.b ? c : null; };
  const sousNav = rn ? [...document.querySelectorAll('#right-body *, #view *, #composer *')].filter(e => vis(e) && inter(visible(e), rn)).map(e => e.id || e.className).slice(0, 5) : [];
  return {
    w: innerWidth, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth,
    right: rr && { ...rr, position: getComputedStyle(right).position }, main: rm, conv: rc, saisie: rs, compBox: rb,
    chevauche: { main: inter(rr, rm), conv: inter(rr, rc), saisie: inter(rr, rs) },
    nav: rn && { ...rn, position: getComputedStyle(nav).position, dansBarre: !!nav.closest('#top'), sous: sousNav },
    saisieHors, barOk, navExiste: !!nav, noRight: document.body.classList.contains('no-right'), ls: localStorage.getItem('jacquard.noRight'),
  };
};

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Projet colonne', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  await f(`/api/threads/${fil.id}`, { method: 'PATCH', body: { title: 'Panneau de droite comme Claude Code' } });
  const envoi = await f(`/api/threads/${fil.id}/messages`, { method: 'POST', body: { text: 'Bonjour, ' + 'voici un message assez long pour remplir la conversation. '.repeat(12), sel: 'lmstudio:faux-modele' } });
  const rep = await attendre(async () => { const d = await f(`/api/threads/${fil.id}`); return (d.messages || []).length >= 2 && !d.occupe ? d.messages.length : null; }, 30);
  check('Fil avec un message et sa réponse', envoi._status < 300 && rep, JSON.stringify({ statut: envoi._status, rep }));
  // Livrables : deux vrais documents, et les fichiers techniques de Jacquard qui ne doivent pas y être.
  const dd = dossierDonnees();
  if (dd) for (const n of ['rapport-final.md', 'tableau.xlsx', 'memoire-fil-7f3a.md', 'journal-2026-12-01.md', 'journal.md', 'memoire.md', 'CONTEXTE.md']) writeFileSync(join(dd, n), '# ' + n + '\n');

  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  // Capture complémentaire (4e argument) : 1393 px de CSS = écran de 2090 px affiché à 150 %, panneau ouvert par le bouton s'il est fermé.
  if (process.argv[4]) {
    const c = await br.newContext({ viewport: { width: 1393, height: 1066 }, serviceWorkers: 'block' }); const p = await c.newPage();
    await p.goto(B + '/offline.html');
    await p.evaluate(async l => { localStorage.clear(); localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
    await p.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await p.waitForSelector('#input'); await sleep(2500);
    if (!(await p.evaluate(() => { const r = document.querySelector('#right'); return getComputedStyle(r).display !== 'none' && r.getBoundingClientRect().width > 0; }))) { await p.click('#top [data-act=toggle-right]'); await sleep(500); }
    await p.screenshot({ path: process.argv[4] }); await c.close();
  }
  for (const [W, H] of TAILLES) {
    const tel = W <= 760;
    const ctx = await br.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block' });
    page = await ctx.newPage();
    page.on('pageerror', e => erreurs.push(`${W} : ${e.message}`));
    await page.goto(B + '/offline.html');
    await page.evaluate(async l => { localStorage.clear(); localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
    await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input'); await sleep(2500);
    const m = await page.evaluate(MESURE);
    if (W === 2090 && CAPTURE) { mkdirSync(dirname(CAPTURE), { recursive: true }); await page.screenshot({ path: CAPTURE }); }
    await page.screenshot({ path: join(OUT, `w${W}-1-premier-chargement.png`) });
    check(`${W} px : pas de défilement horizontal`, m.scrollW <= W && m.bodyScrollW <= W, JSON.stringify({ scrollW: m.scrollW, body: m.bodyScrollW }));
    check(`${W} px : bouton Navigateur partagé dans la barre du haut, jamais par-dessus le contenu`, !m.navExiste || !m.nav || (m.nav.dansBarre && m.nav.position !== 'fixed' && !m.nav.sous.length && (tel || !m.right || m.nav.r <= m.right.l + 1)), JSON.stringify(m.nav));
    if (!tel && W < 1000) {
      // 761-999 px : pas de colonne (la saisie n'y tiendrait pas) ; panneau plein écran à la demande, croix pour fermer.
      check(`${W} px : pas de colonne en fenêtre étroite, saisie entière`, !m.right && !m.saisieHors.length && m.barOk, JSON.stringify({ right: m.right, saisieHors: m.saisieHors, barOk: m.barOk }));
      await page.click('#top [data-act=toggle-right]'); await sleep(400);
      const e1 = await page.evaluate(MESURE);
      await page.screenshot({ path: join(OUT, `w${W}-2-panneau-plein-ecran.png`) });
      check(`${W} px : le bouton ouvre le panneau en plein écran`, e1.right && e1.right.position === 'fixed' && e1.right.l <= 1 && e1.right.w >= W - 1 && e1.scrollW <= W, JSON.stringify(e1.right));
      await page.click('#right .right-h [data-act=toggle-right]'); await sleep(400);
      const e2 = await page.evaluate(MESURE);
      check(`${W} px : la croix du panneau le referme, la saisie reste entière`, !e2.right && !e2.saisieHors.length, JSON.stringify({ right: e2.right, saisieHors: e2.saisieHors }));
    } else if (!tel) {
      check(`${W} px : colonne de droite ouverte par défaut (localStorage vide), en colonne`, m.right && m.right.position !== 'fixed' && m.right.r <= W + 1 && m.right.w >= 280 && m.right.w <= 430, JSON.stringify(m.right));
      check(`${W} px : la colonne ne recouvre ni la conversation ni la saisie (boîtes disjointes, saisie entière)`, m.right && m.main && !m.chevauche.main && !m.chevauche.conv && !m.chevauche.saisie && m.main.r <= m.right.l + 1 && !m.saisieHors.length && m.barOk, JSON.stringify({ right: m.right, main: m.main, conv: m.conv, saisie: m.saisie }));
      check(`${W} px : conversation lisible (texte ≤ 800 px × taille du texte, ≥ 380 px)`, m.conv && m.conv.w <= 800 * 1.15 + 1 && m.conv.w >= 380, JSON.stringify(m.conv));
      // Fermer par le bouton de la barre du haut
      await page.click('#top [data-act=toggle-right]'); await sleep(300);
      const f1 = await page.evaluate(MESURE);
      check(`${W} px : le bouton ferme la colonne, la conversation reprend la place`, !f1.right && f1.main.r >= W - 1 && f1.ls === 'true', JSON.stringify({ right: f1.right, main: f1.main, ls: f1.ls }));
      await page.reload(); await page.waitForSelector('#input'); await sleep(1200);
      const f2 = await page.evaluate(MESURE);
      await page.screenshot({ path: join(OUT, `w${W}-2-ferme-apres-rechargement.png`) });
      check(`${W} px : fermée, elle le reste après rechargement`, !f2.right && f2.noRight, JSON.stringify({ right: f2.right, noRight: f2.noRight }));
      check(`${W} px : fermée, pas de défilement horizontal`, f2.scrollW <= W && f2.bodyScrollW <= W, JSON.stringify({ scrollW: f2.scrollW }));
      await page.click('#top [data-act=toggle-right]'); await sleep(300);
      const o1 = await page.evaluate(MESURE);
      check(`${W} px : le bouton la rouvre en colonne, sans recouvrir la conversation`, o1.right && o1.right.position !== 'fixed' && !o1.chevauche.main && !o1.chevauche.saisie && o1.ls === 'false', JSON.stringify({ right: o1.right, main: o1.main, ls: o1.ls }));
      await page.reload(); await page.waitForSelector('#input'); await sleep(1200);
      const o2 = await page.evaluate(MESURE);
      check(`${W} px : ouverte, elle le reste après rechargement`, o2.right && !o2.noRight, JSON.stringify({ right: o2.right }));
      // Croix du panneau, puis Ctrl+.
      await page.click('#right .right-h [data-act=toggle-right]'); await sleep(300);
      const c1 = await page.evaluate(MESURE);
      await page.locator('#input').click(); await page.keyboard.press('Control+.'); await sleep(300);
      const c2 = await page.evaluate(MESURE);
      check(`${W} px : la croix du panneau la ferme, Ctrl+. la rouvre`, !c1.right && c2.right && c2.right.position !== 'fixed' && !c2.chevauche.saisie, JSON.stringify({ c1: c1.right, c2: c2.right }));
      // Pages de modules (01/12 soir) : panneau « Fils » fermé d'office, préférence des fils intacte, bouton pour le rouvrir
      // sur la page en cours seulement.
      if (W === 1440 || W === 1000) {
        const etatDroit = () => page.evaluate(() => { const r = document.querySelector('#right'); return { vis: getComputedStyle(r).display !== 'none' && r.getBoundingClientRect().width > 0, mainR: Math.round(document.querySelector('#main').getBoundingClientRect().right), ls: localStorage.getItem('jacquard.noRight') }; });
        const pagesModules = [];
        for (const h of ['messagerie', 'bourse', 'personnes', 'images', 'usage', 'livrables', 'candidatures', 'fichiers', 'recents', 'agents', 'module/inconnu']) {
          await page.evaluate(x => { location.hash = '#/' + x; }, h); await sleep(700);
          const e = await etatDroit(); if (e.vis || e.mainR < W - 1) pagesModules.push(`${h} ${JSON.stringify(e)}`);
        }
        check(`${W} px : panneau Fils fermé sur toutes les pages de modules, zone centrale pleine largeur`, !pagesModules.length, pagesModules.join(' | '));
        await page.evaluate(() => { location.hash = '#/messagerie'; }); await sleep(600);
        await page.click('#top [data-act=toggle-right]'); await sleep(300);
        const m1 = await etatDroit();
        await page.screenshot({ path: join(OUT, `w${W}-3-messagerie-panneau-rouvert.png`) });
        await page.click('#top [data-act=toggle-right]'); await sleep(300);
        const m2 = await etatDroit();
        check(`${W} px : sur une page de module, le bouton rouvre puis referme le panneau (préférence des fils inchangée)`, m1.vis && !m2.vis && m1.ls === 'false' && m2.ls === 'false', JSON.stringify({ m1, m2 }));
        await page.click('#top [data-act=toggle-right]'); await sleep(200);
        await page.goto(`${B}/#/p/${proj.id}/t/${fil.id}`); await page.waitForSelector('#input'); await sleep(900);
        const m3 = await etatDroit();
        await page.evaluate(() => { location.hash = '#/bourse'; }); await sleep(700);
        const m4 = await etatDroit();
        await page.goBack(); await page.waitForSelector('#input'); await sleep(700);
        const m5 = await etatDroit();
        check(`${W} px : de retour dans un fil, le panneau reprend la préférence (ouvert) ; rouvert à la main sur un module, il ne le reste pas sur le suivant`, m3.vis && !m4.vis && m5.vis && m5.ls === 'false', JSON.stringify({ m3, m4, m5 }));
      }
      if (W === 1440) {
        // Largeur réglable : tirer le bord gauche de la colonne, la largeur est gardée ; double-clic pour revenir.
        const p = await page.$('#right-resize'); const b = await p.boundingBox();
        await page.mouse.move(b.x + 3, b.y + 300); await page.mouse.down(); await page.mouse.move(b.x - 60, b.y + 300, { steps: 6 }); await page.mouse.up(); await sleep(200);
        const r1 = await page.evaluate(MESURE);
        await page.reload(); await page.waitForSelector('#input'); await sleep(1000);
        const r2 = await page.evaluate(MESURE);
        await page.dblclick('#right-resize'); await sleep(200);
        const r3 = await page.evaluate(MESURE);
        check('1440 px : colonne redimensionnable (bord gauche), largeur gardée, double-clic pour revenir', r1.right.w >= o2.right.w + 50 && Math.abs(r2.right.w - r1.right.w) <= 2 && Math.abs(r3.right.w - o2.right.w) <= 2 && !r1.chevauche.saisie, JSON.stringify({ avant: o2.right.w, tire: r1.right.w, recharge: r2.right.w, dbl: r3.right.w }));
      }
      if (W === 2090) {
        const liv = await page.$$eval('#right-body .pd-liv', l => l.length);
        check('Livrables : une seule rangée en tête du panneau (01/12 soir, retouches-2 : en haut, et sous le fil qui les a faits)', liv <= 1, liv);
      }
    } else {
      check(`${W} px : téléphone, pas de colonne au premier chargement`, !m.right, JSON.stringify(m.right));
      await page.click('#top [data-act=toggle-right]'); await sleep(400);
      const t1 = await page.evaluate(MESURE);
      await page.screenshot({ path: join(OUT, `w${W}-2-panneau-plein-ecran.png`) });
      check(`${W} px : le bouton ouvre le panneau en plein écran`, t1.right && t1.right.position === 'fixed' && t1.right.l <= 1 && t1.right.w >= W - 1 && t1.scrollW <= W, JSON.stringify(t1.right));
      await page.click('#right .right-h [data-act=toggle-right]'); await sleep(400);
      const t2 = await page.evaluate(MESURE);
      check(`${W} px : la croix du panneau le referme`, !t2.right, JSON.stringify(t2.right));
    }
    await ctx.close();
  }
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t34-colonne-droite.json'), JSON.stringify({ suite: 'colonne-droite', at: new Date().toISOString(), code: SRC, ok, total: res.length, res }, null, 1));
  console.log(`\n[colonne-droite] ${ok} / ${res.length} réussis`);
  process.exitCode = ok === res.length ? 0 : 1;
}
