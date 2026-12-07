// Banc de l'interface Bourse v2 : instance isolée (port 7797, base jetable), navigateur headless.
// Parcourt les onglets, ajoute des convictions, une opération et un titre surveillé, vérifie l'aperçu envoyé à l'IA
// (aucun montant) et qu'aucune erreur JavaScript n'apparaît. Ghostfolio n'est pas branché ici (carnet local). La recherche
// de titres et le radar interrogent Yahoo, Nasdaq et l'ISO pour de vrai (gratuit, sans clé) : BOURSE_HORS_LIGNE=1 les saute.
// Captures : $CAPTURES (sinon dossier temporaire effacé). Usage : node scripts/test-bourse-ui.mjs
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 7797, B = `http://127.0.0.1:${PORT}`;
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-bourse-ui-'));
const CAP = process.env.CAPTURES || join(TDIR, 'captures'); mkdirSync(CAP, { recursive: true });
const HORS_LIGNE = process.env.BOURSE_HORS_LIGNE === '1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0, ko = 0, srv, nav;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const navigateur = () => process.env.CHROME || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);

try {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')],
    { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_TEST_SUIVI: join(TDIR, 'Suivi'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: randomBytes(8).toString('hex'), JACQUARD_GHOSTFOLIO_URL: '' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let exe; try { exe = existsSync(chromium.executablePath()) ? undefined : navigateur(); } catch { exe = navigateur(); }
  nav = await chromium.launch({ executablePath: exe });
  for (const [nomVue, vp] of [['bureau', { width: 1280, height: 860 }], ['mobile', { width: 390, height: 844 }]]) {
    const ctx = await nav.newContext({ viewport: vp });
    const r = await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    check(`${nomVue} : connexion`, r.ok(), String(r.status()));
    const page = await ctx.newPage();
    const erreurs = [];
    page.on('pageerror', e => erreurs.push(e.message + ' @' + String(e.stack || '').split('\n').slice(1, 2).join('').trim()));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|net::|Failed to load resource/.test(m.text())) erreurs.push(m.text()); });
    await page.goto(B + '/#/bourse');
    await page.waitForSelector('[data-onglet="portefeuille"]', { timeout: 15000 });
    await page.waitForSelector('#b-corps .bw-cadre', { timeout: 15000 });
    const premier = await page.$eval('[role=tablist] [data-onglet]', b => [b.dataset.onglet, b.textContent, b.classList.contains('on')]);
    check(`${nomVue} : Portefeuille = premier onglet, sélectionné`, premier.join() === 'portefeuille,Portefeuille,true', premier.join());
    const cadre = await page.$eval('#b-corps .bw-cadre', f => ({ src: f.src, h: f.getBoundingClientRect().height, bord: getComputedStyle(f).borderTopWidth }));
    check(`${nomVue} : Wealthfolio en plein cadre (url de modules-externes, sans bordure)`, cadre.src.includes(':8446') && cadre.h >= 400 && cadre.bord === '0px', JSON.stringify(cadre));
    // v2 (01/12 soir) : plus de ligne d'aide ; navigation de Wealthfolio en petits boutons à droite de la barre d'onglets.
    const navWf = await page.$$eval('.b-tete .bw-nav [data-wf]', bs => bs.map(b => b.dataset.wf + (b.classList.contains('on') ? '*' : '')).join());
    check(`${nomVue} : boutons de navigation Wealthfolio (vraies routes) dans la barre d'onglets, Tableau de bord par défaut`, navWf === '/dashboard*,/holdings,/activities,/insights,/goals,/import,/settings' && cadre.src.endsWith(':8446/dashboard'), navWf + ' ' + cadre.src);
    check(`${nomVue} : icône « ouvrir à part » dans la barre, plus de ligne d'aide`, await page.evaluate(() => !!document.querySelector('.b-tete .bw-apart[target=_blank]') && !document.querySelector('.bw-barre') && !document.querySelector('#b-corps').textContent.includes('Pour ajouter tes positions')));
    // Pleine largeur, pleine hauteur, un seul défilement (celui du cadre).
    const geo = await page.evaluate(() => { const v = document.querySelector('#view'), f = document.querySelector('.bw-cadre'), rv = v.getBoundingClientRect(), rf = f.getBoundingClientRect(); return { vue: v.classList.contains('vue-cadre'), of: getComputedStyle(v).overflowY, defile: v.scrollHeight - v.clientHeight, gauche: Math.round(rf.left - rv.left), droite: Math.round(rv.right - rf.right), bas: Math.round(rv.bottom - rf.bottom), h: Math.round(rf.height) }; });
    check(`${nomVue} : Wealthfolio de bord à bord et jusqu'en bas, la page Jacquard ne défile pas`, geo.vue && geo.of === 'hidden' && geo.defile <= 0 && Math.abs(geo.gauche) <= 1 && Math.abs(geo.droite) <= 1 && Math.abs(geo.bas) <= 1 && geo.h >= 400, JSON.stringify(geo));
    await page.click('.bw-nav [data-wf="/import"]');
    const imp = await page.evaluate(() => ({ src: document.querySelector('.bw-cadre').src, on: document.querySelector('.bw-nav .on')?.dataset.wf, apart: document.querySelector('.bw-apart').href, memo: sessionStorage.getItem('bourse-wf') }));
    check(`${nomVue} : « Importer » change l'adresse du cadre (et du lien à part), gardé pour la visite suivante`, imp.src.endsWith(':8446/import') && imp.on === '/import' && imp.apart.endsWith('/import') && imp.memo === '/import', JSON.stringify(imp));
    await page.click('[data-onglet="radar"]'); await page.waitForSelector('[data-onglet="radar"].on');
    const autre = await page.evaluate(() => ({ vue: document.querySelector('#view').classList.contains('vue-cadre'), mw: getComputedStyle(document.querySelector('#view .pane')).maxWidth }));
    check(`${nomVue} : les autres onglets gardent leur mise en page (largeur max, défilement normal)`, !autre.vue && autre.mw === '860px', JSON.stringify(autre));
    await page.click('[data-onglet="portefeuille"]'); await page.waitForSelector('#b-corps .bw-cadre');
    check(`${nomVue} : retour sur Portefeuille, Wealthfolio rouvert sur la dernière page`, (await page.$eval('.bw-cadre', f => f.src)).endsWith('/import'));
    await page.evaluate(() => sessionStorage.removeItem('bourse-wf'));
    await page.evaluate(() => { location.hash = '#/messagerie'; }); await page.waitForFunction(() => /Messagerie/.test(document.querySelector('#view')?.innerText || ''), null, { timeout: 10000 }).catch(() => {}); await sleep(1500); // laisser la messagerie finir de se charger (sinon son rendu tardif peut écraser la vue suivante)
    check(`${nomVue} : en quittant Bourse, la vue suivante repart sans le plein cadre`, await page.evaluate(() => !document.querySelector('#view').classList.contains('vue-cadre')));
    await page.evaluate(() => { location.hash = '#/bourse'; }); await page.waitForSelector('#b-corps .bw-cadre', { timeout: 15000 }).catch(async e => { console.log('DIAG', page.url(), await page.evaluate(() => (document.querySelector('#view')?.innerText || '').slice(0, 200))); throw e; });
    const barre = await page.$$eval('[role=tablist] [data-onglet]', bs => bs.map(b => b.dataset.onglet).join());
    check(`${nomVue} : onglets (Carnet Jacquard en dernier, plus d'« Ajouter des positions »)`, barre === 'portefeuille,surveilles,convictions,radar,conseils,carnet', barre);
    check(`${nomVue} : plus de bandeau Ghostfolio`, !(await page.textContent('body')).includes('pas encore relié'));
    if (nomVue === 'bureau') {
      await page.screenshot({ path: join(CAP, 'bureau-0-portefeuille-wealthfolio.png') });
      await page.click('[data-onglet="carnet"]');
      await page.waitForSelector('[data-sous="ajouter"]');
      check('carnet vide expliqué', (await page.textContent('#b-corps')).includes('Aucune position'));
      await page.screenshot({ path: join(CAP, 'bureau-1-carnet-vide.png'), fullPage: true });
      await page.click('[data-onglet="convictions"]');
      await page.waitForSelector('#f-conv');
      await page.fill('#f-conv [name=theme]', 'Intelligence artificielle');
      await page.selectOption('#f-conv [name=force]', '3');
      await page.fill('#f-conv [name=horizon]', '10 ans');
      await page.fill('#f-conv [name=texte]', "L'IA va transformer tous les métiers");
      await page.click('#f-conv [type=submit]');
      await page.waitForSelector('[data-modif]', { timeout: 5000 });
      await page.fill('#f-conv [name=theme]', 'Énergie');
      await page.click('#f-conv [type=submit]');
      await page.waitForFunction(() => document.querySelectorAll('[data-modif]').length === 2, null, { timeout: 5000 });
      check('convictions ajoutées et affichées', (await page.textContent('#b-corps')).includes('Intelligence artificielle'));
      await page.screenshot({ path: join(CAP, 'bureau-2-convictions.png'), fullPage: true });
      await page.click('[data-onglet="carnet"]');
      await page.waitForSelector('[data-sous="ajouter"]');
      await page.click('[data-sous="ajouter"]');
      await page.waitForSelector('#f-op');
      await page.fill('#f-op [name=symbole]', 'AIR.PA');
      await page.fill('#f-op [name=nom]', 'Michelin');
      await page.fill('#f-op [name=quantite]', '10');
      await page.fill('#f-op [name=prix]', '150');
      await page.click('#f-op [type=submit]');
      await page.waitForSelector('[data-del]', { timeout: 5000 });
      check('opération ajoutée au carnet', (await page.textContent('#b-corps')).includes('Michelin'));
      await page.screenshot({ path: join(CAP, 'bureau-3-ajouter.png'), fullPage: true });
      if (!HORS_LIGNE) {
        await page.click('[data-onglet="surveilles"]');
        await page.waitForSelector('#r-q');
        await page.fill('#r-q', 'nvidia');
        const trouve = await page.waitForSelector('#r-res [data-i]', { timeout: 15000 }).then(() => true).catch(() => false);
        check('recherche de titre (Yahoo, en vrai)', trouve);
        if (trouve) {
          await page.click('#r-res [data-i="0"]');
          await page.waitForSelector('[data-retirer]', { timeout: 15000 });
          check('titre surveillé avec son cours', /\d/.test(await page.textContent('table')));
        }
        await page.screenshot({ path: join(CAP, 'bureau-4-surveilles.png'), fullPage: true });
        await page.click('[data-onglet="radar"]');
        await page.waitForSelector('#rad-maj', { timeout: 20000 });
        await page.click('#rad-maj');
        await page.waitForFunction(() => /IPO récentes \([1-9]/.test(document.querySelector('#b-corps')?.textContent || ''), null, { timeout: 90000 }).catch(() => {});
        const txt = await page.textContent('#b-corps');
        check('radar rempli (IPO Nasdaq)', /IPO récentes \([1-9]/.test(txt), txt.slice(0, 300));
        await page.screenshot({ path: join(CAP, 'bureau-5-radar.png'), fullPage: true });
      }
      await page.click('[data-onglet="conseils"]');
      await page.waitForSelector('#voir-envoi');
      await page.click('#voir-envoi');
      await page.waitForSelector('#b-apercu-ia pre');
      const ap = await page.textContent('#b-apercu-ia pre');
      check('aperçu IA : conviction et poids, aucun montant', ap.includes('Intelligence artificielle') && ap.includes('% du portefeuille') && !/\b150\b|€|quantit/i.test(ap), ap.slice(0, 400));
      await page.screenshot({ path: join(CAP, 'bureau-6-conseils.png'), fullPage: true });
      await page.click('[data-onglet="carnet"]');
      await page.waitForSelector('table', { timeout: 10000 });
      check('carnet : la position apparaît', (await page.textContent('#b-corps')).includes('Michelin'));
      await page.screenshot({ path: join(CAP, 'bureau-7-portefeuille.png'), fullPage: true });
    } else {
      const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
      check('mobile : pas de défilement horizontal de la page', largeur <= 400, String(largeur));
      await page.screenshot({ path: join(CAP, 'mobile-1-portefeuille.png'), fullPage: true });
      await page.click('[data-onglet="convictions"]');
      await page.waitForSelector('#f-conv');
      await page.screenshot({ path: join(CAP, 'mobile-2-convictions.png'), fullPage: true });
    }
    check(`${nomVue} : aucune erreur JavaScript`, !erreurs.length, erreurs.join(' | '));
    await ctx.close();
  }
} catch (e) { ko++; console.log('ÉCHEC', 'banc interrompu', e.message); }
finally {
  await nav?.close().catch(() => {});
  srv?.kill();
  await sleep(300);
  if (!process.env.CAPTURES) rmSync(TDIR, { recursive: true, force: true });
  console.log(`\n${ok} OK, ${ko} échec(s)${process.env.CAPTURES ? ` ; captures dans ${CAP}` : ''}`);
  process.exit(ko ? 1 : 0);
}
