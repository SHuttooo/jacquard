// Défilement du fil de conversation, dans un vrai navigateur (Chromium headless, un seul) sur une instance isolée
// (port 7796, base jetable). Fil de 220 messages, flux simulé (texte qui s'écrit, outils, raisonnement), blocs
// repliables ouverts et fermés, rafraîchissements complets de la liste, nouveaux messages, « plus anciens ».
//  (a) collé en bas : la vue reste en bas à CHAQUE image affichée (mesure à chaque requestAnimationFrame) ;
//  (b) remonté : le message lu ne bouge pas (au pixel près), à chaque image.
// Bureau (1280×800) et gabarit téléphone (390×844, tactile). Lancement : node scripts/test-defilement.mjs
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 7796, B = `http://127.0.0.1:${PORT}`, TOKEN = randomBytes(8).toString('hex');
const TDIR = mkdtempSync(join(tmpdir(), 'jacquard-defilement-'));
const ETAPES = Number(process.env.ETAPES || 250);
let ok = 0, ko = 0, cookie = '', srv, nav;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };

// Le module de l'interface n'exporte rien : pour le test seulement, on lui ajoute en fin de fichier un accès à son état.
// AVANT=1 (+ AVANT_APP, AVANT_CSS) : la version de master, pour les captures « avant ».
const APP = process.env.AVANT
  ? readFileSync(process.env.AVANT_APP, 'utf8') + '\nwindow.__J = { S, renderConv, redrawLive, DEF: {}, confirmerEnvoi: () => false, loadThread };\n'
  : readFileSync(join(ROOT, 'web', 'app.js'), 'utf8') + '\nwindow.__J = { S, renderConv, redrawLive, DEF, confirmerEnvoi, loadThread, surEvenement, SSE };\n';

// Mesure APRÈS l'affichage de l'image (tâche qui suit le rendu) : c'est ce que l’utilisateur voit. Une mesure dans
// requestAnimationFrame verrait un état intermédiaire jamais affiché (corrigé par ResizeObserver avant l'image).
const INIT = () => { window.apresImage = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0))); };

// Exécuté dans la page : fabrique le fil, puis joue des événements au hasard en mesurant chaque image.
async function scenario(page, { mode, etapes, graine }) {
  return page.evaluate(async ({ mode, etapes, graine }) => {
    const { S, renderConv, redrawLive } = window.__J;
    const v = document.getElementById('view');
    let x = graine; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    const lorem = n => Array.from({ length: n }, (_, i) => ['Le', 'serveur', 'répond', 'vite', 'mais', 'la', 'base', '**doit**', 'être', '`sauvegardée`', 'avant', 'la', 'mise', 'à', 'jour.'][i % 15]).join(' ');
    const tid = S.thread.id, t0 = Date.now();
    let nId = 1;
    const msg = i => {
      const bot = i % 2 === 1, id = nId++;
      if (!bot) return { id, thread_id: tid, role: 'user', author: 'proprio', content: lorem(5 + (i * 7) % 40), created_at: new Date(t0 - 1e6 + i * 1000).toISOString() };
      const tools = i % 3 === 0 ? Array.from({ length: 1 + i % 4 }, (_, k) => ({ id: `t${id}_${k}`, name: 'Bash', phrase: `commande ${k}`, input: { command: 'ls -la ' + k }, result: 'fichier\n'.repeat(1 + k * 3) })) : [];
      return { id, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: lorem(20 + (i * 13) % 160) + (i % 5 === 0 ? '\n\n```\n' + 'ligne de code\n'.repeat(8) + '```\n\n- point un\n- point deux' : ''), thinking: i % 4 === 1 ? lorem(60) : null, meta: { tools }, created_at: new Date(t0 - 1e6 + i * 1000).toISOString() };
    };
    S.messages = Array.from({ length: 220 }, (_, i) => msg(i));
    delete S.live[tid]; S.busy.delete(tid);
    S.forceBas = true; renderConv(v);
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    await frame(); await frame();
    const bas = () => v.scrollHeight - v.scrollTop - v.clientHeight;
    const res = { mode, images: 0, pire: 0, sautsVisibles: 0, nMessages: 0, conteneurRecree: 0, detailsBasculés: 0, flux: 0, rafraichis: 0, nouveaux: 0 };

    // Mode « remonté » : vrai geste de molette (fait par Playwright avant cet appel) ; on choisit l'ancre ici.
    let ancre = null;
    const mesure = () => {
      if (mode === 'bas') return bas();
      if (!ancre || !ancre.isConnected) return 999;
      return ancre.getBoundingClientRect().top - v.getBoundingClientRect().top - ancre._dec;
    };
    if (mode === 'haut') {
      const r0 = v.getBoundingClientRect();
      ancre = [...v.querySelectorAll('.conv > [data-cle^="m"]')].find(el => el.getBoundingClientRect().top >= r0.top + 20);
      ancre._dec = ancre.getBoundingClientRect().top - r0.top;
      res.ancre = ancre.dataset.cle;
    }
    const conv0 = v.querySelector('.conv');
    // Mesure à chaque image affichée, pendant tout le scénario.
    let fini = false;
    (async () => { while (!fini) { await apresImage(); const d = Math.abs(mesure()); res.images++; res.pire = Math.max(res.pire, d); if (d > 2) res.sautsVisibles++; } })();

    let live = null;
    for (let e = 0; e < etapes; e++) {
      const a = rnd();
      if (a < 0.45) { // flux : texte, raisonnement, outils
        if (!live) { live = S.live[tid] = { provider: 'claude', model: 'opus', text: '', thinking: '', tools: [] }; S.busy.add(tid); renderConv(v); }
        const b = rnd();
        if (b < 0.6) live.text += ' ' + lorem(1 + Math.floor(rnd() * 12)) + (rnd() < 0.1 ? '\n\n## Titre\n\n' : '');
        else if (b < 0.8) live.thinking += ' ' + lorem(8);
        else live.tools.push({ id: 'L' + e, name: 'Read', phrase: 'lecture ' + e, input: { file_path: '/x/' + e } });
        if (rnd() < 0.3 && live.tools.length) live.tools.at(-1).result = 'ok';
        redrawLive(); res.flux++;
      } else if (a < 0.6) { // fin de réponse : le direct devient un message
        if (live) { S.messages.push({ ...msg(1), content: live.text || 'fin', thinking: live.thinking || null, meta: { tools: live.tools } }); delete S.live[tid]; S.busy.delete(tid); live = null; }
        else { S.messages.push(msg(S.messages.length)); }
        renderConv(v); res.nouveaux++;
      } else if (a < 0.8) { // repliable ouvert ou fermé (au hasard dans le fil affiché, y compris au-dessus et en dessous de l'ancre)
        const ds = [...v.querySelectorAll('.conv details')].filter(d => d !== ancre && !ancre?.contains(d));
        if (ds.length) { const d = ds[Math.floor(rnd() * ds.length)]; d.open = !d.open; res.detailsBasculés++; }
      } else if (a < 0.95) { // rafraîchissement de la liste (rechargement du fil, événement message_maj) : objets neufs
        S.messages = S.messages.map(m => ({ ...m, meta: m.meta && JSON.parse(JSON.stringify(m.meta)) })); renderConv(v); res.rafraichis++;
      } else { // mise à jour d'un message existant affiché (ex. résultat d'outil arrivé)
        const vis = S.messages.slice(-30).filter(m => m.role === 'assistant'); const m = vis[Math.floor(rnd() * vis.length)];
        if (m) { m.content += ' ' + lorem(30); renderConv(v); }
      }
      await frame(); if (rnd() < 0.3) await frame();
    }
    await frame(); await frame(); await frame();
    fini = true; await frame();
    res.nMessages = S.messages.length;
    res.conteneurRecree = v.querySelector('.conv') !== conv0 ? 1 : 0;
    res.colle = window.__J.DEF.colle;
    res.fin = Math.abs(mesure());
    res.bouton = !!document.getElementById('vers-bas');
    return res;
  }, { mode, etapes, graine });
}

async function essai(nomGabarit, opts) {
  const ctx = await nav.newContext(opts);
  const [nom, val] = cookie.split('=');
  await ctx.addCookies([{ name: nom, value: val, url: B }]);
  const page = await ctx.newPage();
  await page.addInitScript(INIT);
  // Filet de l’interface (toutes les 15 s, « le serveur répond-il encore ? ») : pendant les réponses SIMULÉES par le
  // test, le serveur dit « occupé » ; sinon il rechargerait le fil au milieu d’un scénario (échecs au hasard selon la
  // durée). Désactivé pendant (e), qui passe par le vrai serveur.
  let simule = true;
  await page.route(`**/api/threads/${TID}`, async r => { if (r.request().method() !== 'GET' || !simule) return r.fallback(); const res = await r.fetch(); const j = await res.json(); r.fulfill({ response: res, json: { ...j, occupe: true } }); });
  const erreurs = []; page.on('pageerror', e => erreurs.push(e.message));
  await page.route('**/app.js', r => r.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: APP }));
  if (process.env.AVANT) await page.route('**/style.css', r => r.fulfill({ status: 200, contentType: 'text/css; charset=utf-8', body: readFileSync(process.env.AVANT_CSS, 'utf8') }));
  if (process.env.AVANT) { await page.goto(`${B}/#/p/${encodeURIComponent(PID)}/t/${TID}`); await page.waitForFunction(() => window.__J?.S.thread, null, { timeout: 15000 }); await captures(page, nomGabarit); await ctx.close(); return; }
  await page.goto(`${B}/#/p/${encodeURIComponent(PID)}/t/${TID}`);
  await page.waitForFunction(() => window.__J?.S.thread, null, { timeout: 15000 }).catch(async e => { throw new Error(e.message + ' / erreurs : ' + erreurs.join(' / ') + ' / page : ' + (await page.evaluate(() => [location.href, !!window.__J, document.body.innerText.slice(0, 300)].join(' · ')))); });

  // (a) Collé en bas.
  const a = await scenario(page, { mode: 'bas', etapes: ETAPES, graine: 7 });
  check(`${nomGabarit} (a) collé en bas : aucune image décollée sur ${a.images} (pire écart ${a.pire.toFixed(1)} px ; ${a.flux} flux, ${a.detailsBasculés} repliables, ${a.rafraichis} rafraîchissements, ${a.nouveaux} nouveaux)`, a.sautsVisibles === 0 && a.fin <= 2 && a.colle, JSON.stringify(a));
  check(`${nomGabarit} (a) le conteneur du fil n'est pas recréé et pas de bouton ↓`, a.conteneurRecree === 0 && !a.bouton, JSON.stringify(a));

  // (b) Remonté par un vrai geste (molette), puis même déluge d'événements.
  const vb = await page.locator('#view').boundingBox();
  await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await sleep(60); }
  await sleep(400);
  const etat = await page.evaluate(() => ({ colle: window.__J.DEF.colle, bouton: !!document.getElementById('vers-bas') }));
  check(`${nomGabarit} (b) la molette vers le haut décolle du bas et montre « ↓ »`, !etat.colle && etat.bouton, JSON.stringify(etat));
  const b2 = await page.evaluate(async etapes => {
    // Même déluge, l'ancre étant choisie dans la vue actuelle.
    const { S, renderConv, redrawLive, DEF } = window.__J;
    const v = document.getElementById('view'), r0 = v.getBoundingClientRect();
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    // Le message que l’utilisateur lit : le premier en haut de la vue (celui que l'interface prend pour repère).
    const ancre = [...v.querySelectorAll('.conv > [data-cle]')].find(el => el.dataset.cle !== 'plus' && el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().top >= r0.top - 1);
    const dec = ancre.getBoundingClientRect().top - r0.top, haut0 = v.scrollTop;
    const mes = () => ancre.isConnected ? ancre.getBoundingClientRect().top - v.getBoundingClientRect().top - dec : 999;
    let pire = 0, sauts = 0, images = 0, fini = false;
    (async () => { while (!fini) { await apresImage(); const d = Math.abs(mes()); images++; pire = Math.max(pire, d); if (d > 1) sauts++; } })();
    let x = 3; const rnd = () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
    const tid = S.thread.id; let live = null, n = 0;
    const cpt = { flux: 0, details: 0, rafraichis: 0, nouveaux: 0, plusAnciens: 0 };
    for (let e = 0; e < etapes; e++) {
      const a = rnd();
      if (a < 0.45) { if (!live) { live = S.live[tid] = { provider: 'claude', model: 'opus', text: '', thinking: '', tools: [] }; renderConv(v); } live.text += ' mot '.repeat(1 + Math.floor(rnd() * 15)) + (rnd() < 0.1 ? '\n\n## T\n\n' : ''); if (rnd() < 0.2) live.tools.push({ id: 'Q' + e, name: 'Read', phrase: 'lecture' }); redrawLive(); cpt.flux++; }
      else if (a < 0.6) { S.messages.push({ id: 900000 + (n++), thread_id: tid, role: 'assistant', author: 'claude', content: (live?.text || 'fin ') .repeat(2), meta: { tools: [] }, created_at: new Date().toISOString() }); delete S.live[tid]; live = null; renderConv(v); cpt.nouveaux++; }
      else if (a < 0.8) { const ds = [...v.querySelectorAll('.conv details')].filter(d => !ancre.contains(d)); if (ds.length) { const d = ds[Math.floor(rnd() * ds.length)]; d.open = !d.open; cpt.details++; } }
      else if (a < 0.97) { S.messages = S.messages.map(m => ({ ...m })); renderConv(v); cpt.rafraichis++; }
      else { const b = v.querySelector('[data-plus-anciens]'); if (b) { b.click(); cpt.plusAnciens++; } }
      await frame(); if (rnd() < 0.3) await frame();
    }
    await frame(); await frame(); fini = true; await frame();
    return { pire, sauts, images, fin: Math.abs(mes()), colle: DEF.colle, scrollTopAvant: haut0, scrollTopApres: v.scrollTop, cle: ancre.dataset.cle, ...cpt, bouton: !!document.getElementById('vers-bas') };
  }, ETAPES);
  check(`${nomGabarit} (b) remonté : le message lu ne bouge pas sur ${b2.images} images (pire écart ${b2.pire.toFixed(2)} px ; ${b2.flux} flux, ${b2.details} repliables, ${b2.rafraichis} rafraîchissements, ${b2.nouveaux} nouveaux, ${b2.plusAnciens} « plus anciens »)`, b2.sauts === 0 && b2.fin <= 1 && !b2.colle, JSON.stringify(b2));
  check(`${nomGabarit} (b) la position n'est jamais remise à 0 et le bouton ↓ reste`, b2.scrollTopApres > 0 && b2.bouton, JSON.stringify(b2));

  // Retour en bas par le bouton ↓, puis le flux suit à nouveau.
  await page.click('#vers-bas'); await sleep(900);
  const c = await page.evaluate(async () => {
    const { S, redrawLive, DEF } = window.__J; const v = document.getElementById('view');
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    const l = S.live[S.thread.id] ||= { provider: 'claude', model: 'opus', text: '', thinking: '', tools: [] };
    let pire = 0; for (let i = 0; i < 40; i++) { l.text += ' encore du texte qui arrive '.repeat(3); redrawLive(); await frame(); pire = Math.max(pire, v.scrollHeight - v.scrollTop - v.clientHeight); }
    return { colle: DEF.colle, pire };
  });
  check(`${nomGabarit} bouton ↓ : recolle en bas et le flux suit (pire ${c.pire.toFixed(1)} px)`, c.colle && c.pire <= 2, JSON.stringify(c));
  // (d) Cas vu le 26/11 : longue conversation, en bas ; compaction, deux notifications de fil, réponse en flux,
  // rechargement complet du fil (reconnexion du direct), ancien message rejoué (doublon), événements dans le désordre ;
  // puis l’utilisateur envoie un message : bulle « envoi… », confirmée sur place.
  const d = await page.evaluate(async () => {
    const { S, renderConv, redrawLive, DEF, confirmerEnvoi } = window.__J;
    const v = document.getElementById('view'), tid = S.thread.id;
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    const now = () => new Date().toISOString();
    S.messages = Array.from({ length: 260 }, (_, i) => ({ id: i + 1, thread_id: tid, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', model: 'opus', content: (i === 0 ? 'Ma toute première question, longue. ' : '') + 'texte '.repeat(10 + (i * 17) % 120), meta: { tools: [] }, created_at: now() }));
    delete S.live[tid]; S.busy.delete(tid); S.forceBas = true; renderConv(v); await frame(); await frame();
    let pire = 0, fini = false;
    (async () => { while (!fini) { await apresImage(); pire = Math.max(pire, v.scrollHeight - v.scrollTop - v.clientHeight); } })();
    // Comme le gestionnaire du direct (SSE) : confirmer une bulle provisoire, sinon ajouter si absent ; puis dessiner.
    const recevoir = async m => { if (!S.messages.some(x => x.id === m.id)) { confirmerEnvoi(m); S.messages.push(m); } renderConv(v); await frame(); };
    let id = 261;
    await recevoir({ id: id++, thread_id: tid, role: 'evenement', author: 'jacquard', content: 'Contexte résumé ici', meta: { compaction: { id: 1, declencheur: 'auto', de: 1, a: 200, tokens_avant: 97000, tokens_apres: 17000, resume: 'Résumé.\n\n'.repeat(30) } }, created_at: now() });
    await recevoir({ id: id++, thread_id: tid, role: 'user', author: 'jacquard', content: '✓ Le fil « Bilan complet » (projet x) a répondu :\n\n' + 'compte rendu '.repeat(200), meta: { automatique: true }, created_at: now() });
    await recevoir({ id: id++, thread_id: tid, role: 'user', author: 'jacquard', content: '(Compte rendu ci-dessus. Suite prévue : relire)', meta: {}, created_at: now() });
    const l = S.live[tid] = { provider: 'claude', model: 'opus', text: '', thinking: '', tools: [] }; S.busy.add(tid); renderConv(v);
    for (let i = 0; i < 60; i++) { l.text += ' la réponse arrive '.repeat(4); redrawLive(); await frame(); }
    delete S.live[tid]; S.busy.delete(tid);
    await recevoir({ id: id++, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: l.text, meta: { tools: [] }, created_at: now() });
    S.messages = S.messages.map(m => ({ ...m })); renderConv(v); await frame(); // rechargement complet
    await recevoir({ ...S.messages[0] }); // ancien message rejoué
    await recevoir({ id: id + 1, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: 'arrivé avant le précédent', meta: { tools: [] }, created_at: now() });
    await recevoir({ id, thread_id: tid, role: 'user', author: 'jacquard', content: 'message précédent', meta: {}, created_at: now() }); id += 2;
    await frame(); await frame();
    const noeuds = [...v.querySelectorAll('.conv > [data-cle^="m"]')], cles = noeuds.map(el => Number(el.dataset.cle.slice(1)));
    const ordre = cles.every((c, i) => i === 0 || c > cles[i - 1]);
    const premiereEnBas = noeuds.slice(-3).some(el => el.textContent.includes('toute première'));
    // Envoi : bulle provisoire, puis confirmation par le direct.
    S.messages.push({ id: 'envoi-1', role: 'user', author: 'proprio', content: 'pourquoi tu es moins rapide ?', _etat: 'envoi', _t: Date.now(), thread_id: tid });
    renderConv(v); await frame(); await frame();
    const el1 = v.querySelector('.conv > [data-cle="menvoi-1"]'), r1 = el1.getBoundingClientRect(), bulle = el1.querySelector('.m-user');
    const style = { imbrique: !!el1.querySelector('.m-user .m-user, .envoi') || el1.classList.contains('envoi'), opacite: getComputedStyle(bulle).opacity, bordure: getComputedStyle(el1).borderTopWidth, larg: Math.round(r1.width) };
    await recevoir({ id: id++, thread_id: tid, role: 'user', author: 'proprio', content: 'pourquoi tu es moins rapide ?', meta: {}, created_at: now() });
    await frame(); await frame();
    const el2 = v.querySelector('.conv > [data-cle="menvoi-1"]'), r2 = el2?.getBoundingClientRect();
    fini = true; await frame();
    return { pire, ordre, n: cles.length, premiereEnBas, doublons: cles.length - new Set(cles).size, memeElement: el1 === el2, dy: r2 ? r2.top - r1.top : 999, dh: r2 ? r2.height - r1.height : 999, provisoireRestant: S.messages.some(m => m._etat), confirme: !!el2 && !el2.classList.contains('m-envoi'), ...style, colle: DEF.colle, fin: v.scrollHeight - v.scrollTop - v.clientHeight };
  });
  check(`${nomGabarit} (d) compaction + 2 notifications + réponse + rechargement : reste en bas (pire ${d.pire.toFixed(1)} px)`, d.pire <= 2 && d.colle && d.fin <= 2, JSON.stringify(d));
  check(`${nomGabarit} (d) ordre du fil = ordre de la base, sans doublon, l'ancien message ne réapparaît pas en bas`, d.ordre && !d.doublons && !d.premiereEnBas, JSON.stringify(d));
  check(`${nomGabarit} (d) bulle « envoi… » : bulle simple atténuée (opacité ${d.opacite}), sans carte ni boîte imbriquée`, !d.imbrique && Math.abs(Number(d.opacite) - 0.7) < 0.01 && d.bordure === '0px', JSON.stringify(d));
  check(`${nomGabarit} (d) confirmation sur place : même élément, décalage ${d.dy} px, hauteur ${d.dh} px`, d.memeElement && d.confirme && Math.abs(d.dy) < 0.5 && Math.abs(d.dh) < 0.5 && !d.provisoireRestant, JSON.stringify(d));
  // (e) Envoi qui échoue, par l'interface réelle (saisie + bouton) : bulle « non envoyé » + Réessayer ; Réessayer
  // renvoie (vrai serveur) : la bulle repasse par « envoi… » puis devient le message confirmé, sans saut.
  await page.evaluate(() => { const { S, renderConv } = window.__J; S.messages = S.messages.filter(m => !m._etat).slice(-30); delete S.live[S.thread.id]; S.busy.delete(S.thread.id); S.forceBas = true; renderConv(document.getElementById('view')); });
  simule = false;
  let echouer = true;
  await page.route('**/api/threads/*/messages', r => r.request().method() === 'POST' && echouer ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"réseau coupé (test)"}' }) : r.fallback());
  await page.fill('#input', 'message qui va échouer');
  await page.click('#send');
  const e1 = await page.waitForSelector('.conv .m-echec [data-reessayer]', { timeout: 5000 }).then(() => true).catch(() => false);
  const ech = await page.evaluate(() => {
    const v = document.getElementById('view'), w = v.querySelector('.conv .m-echec'), b = w?.querySelector('.m-user');
    return w && { texte: b.textContent, etat: w.querySelector('.m-etat')?.textContent.trim(), carte: w.classList.contains('envoi') || !!w.querySelector('.envoi'), fin: v.scrollHeight - v.scrollTop - v.clientHeight, cle: w.dataset.cle, top: w.getBoundingClientRect().top };
  });
  check(`${nomGabarit} (e) envoi en échec : bulle « non envoyé · Réessayer » affichée, en bas`, e1 && ech && ech.texte === 'message qui va échouer' && /non envoyé/.test(ech.etat) && !ech.carte && ech.fin <= 2, JSON.stringify(ech));
  echouer = false;
  // Mesure à chaque image pendant le nouvel essai : la bulle ne saute pas et la vue reste en bas.
  await page.evaluate(() => { const v = document.getElementById('view'); window.__mes = { pire: 0, etats: [], fini: false }; const f = () => { const w = [...v.querySelectorAll('.conv .m-user-wrap')].reverse().find(x => x.textContent.includes('message qui va échouer')); if (w && !window.__mes.el) window.__mes.el = w; if (w && w !== window.__mes.el) window.__mes.autre = true; window.__mes.pire = Math.max(window.__mes.pire, v.scrollHeight - v.scrollTop - v.clientHeight); const e = w ? (w.classList.contains('m-envoi') ? 'envoi' : w.classList.contains('m-echec') ? 'echec' : 'normal') : 'absent'; if (window.__mes.etats.at(-1) !== e) window.__mes.etats.push(e); if (!window.__mes.fini) requestAnimationFrame(f); }; requestAnimationFrame(f); });
  await page.click('.conv .m-echec [data-reessayer]');
  const e2 = await page.waitForFunction(() => [...document.querySelectorAll('.conv .m-user-wrap')].some(x => !x.classList.contains('m-envoi') && !x.classList.contains('m-echec') && x.textContent.includes('message qui va échouer')), null, { timeout: 8000 }).then(() => true).catch(() => false);
  await sleep(400);
  const ret = await page.evaluate(() => { window.__mes.fini = true; const { S } = window.__J; const { el, ...m } = window.__mes; return { ...m, restant: S.messages.filter(m => m._etat).length, n: [...document.querySelectorAll('.conv .m-user-wrap')].filter(x => x.textContent.includes('message qui va échouer')).length }; });
  check(`${nomGabarit} (e) Réessayer : « envoi… » puis message confirmé, une seule bulle (même élément), vue en bas (états ${ret.etats.join(' → ')}, pire ${ret.pire.toFixed(1)} px)`, e2 && ret.n === 1 && !ret.restant && ret.etats.includes('envoi') && ret.etats.at(-1) === 'normal' && ret.pire <= 2 && !ret.autre, JSON.stringify(ret));
  await page.unroute('**/api/threads/*/messages');

  // (f) Messages écrits PENDANT une réponse (R15, 29/11). Deux modes, comme Codex :
  //  - « Orienter » (Entrée) : lu par Jacquard au prochain arrêt entre deux outils. Le serveur range alors le début de la
  //    réponse dans un message à part, puis le message de l’utilisateur, puis la suite de la réponse : la bulle passe de « en
  //    attente » (sous la réponse en cours) à SA PLACE, entre les blocs de la réponse (même élément), sans saut ;
  //  - « Après la fin » (Ctrl+Entrée) : en file SOUS la réponse en cours, puis parti au tour suivant (un seul message).
  // Vue collée en bas à chaque image, tout du long.
  simule = true;
  // Le « Réessayer » de (e) a vraiment envoyé un message au serveur de test : sa réponse (vraie ou en échec) est
  // arrêtée et attendue, pour que ses événements en direct ne se mêlent pas au scénario.
  await f(`/api/threads/${TID}/stop`, { method: 'POST' });
  for (let i = 0; i < 50 && (await f(`/api/threads/${TID}`)).occupe; i++) await sleep(200);
  await sleep(300);
  // Le direct du serveur de test est coupé : les événements du scénario sont joués par le test (surEvenement).
  await page.evaluate(() => { const { SSE } = window.__J; const es = SSE.es; SSE.es = null; es?.close(); });
  for (const [n, chemin] of [[1, 'orienter'], [3, 'orienter'], [3, 'apres']]) {
    let k = 0; const corps = [];
    await page.route('**/api/threads/*/messages', r => { if (r.request().method() !== 'POST') return r.fallback(); corps.push(JSON.parse(r.request().postData() || '{}')); k++; return r.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify(chemin === 'apres' ? { ok: true, en_attente: k, attente_id: 800 + k, mode: 'file', envoi: 'apres' } : { ok: true, en_attente: 0, attente_id: 900 + k, mode: 'injection', envoi: 'orienter' }) }); });
    await page.evaluate(() => {
      const { S, renderConv } = window.__J, v = document.getElementById('view'), tid = S.thread.id;
      S.messages = Array.from({ length: 30 }, (_, i) => ({ id: 5000 + i, thread_id: tid, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', model: 'opus', content: 'texte '.repeat(10 + (i * 17) % 90), meta: { tools: [] }, created_at: new Date().toISOString() }));
      S.attente[tid] = [];
      S.live[tid] = { provider: 'claude', model: 'opus', text: 'Je regarde les prix des cartes graphiques. ', thinking: '', tools: [{ id: 'o1', name: 'WebSearch', phrase: 'Recherche « prix cartes graphiques »' }] }; S.busy.add(tid);
      S.forceBas = true; renderConv(v);
      window.__f = { pire: 0, fini: false, els: [] };
      (async () => { while (!window.__f.fini) { await apresImage(); window.__f.pire = Math.max(window.__f.pire, v.scrollHeight - v.scrollTop - v.clientHeight); } })();
      // La réponse continue de s'écrire pendant tout le scénario.
      window.__f.flux = setInterval(() => { const l = S.live[tid]; if (l) { l.text += 'du texte qui arrive encore, '.repeat(3); window.__J.redrawLive(); } }, 30);
    });
    const textes = Array.from({ length: n }, (_, i) => `et même d’autres trucs intéressants ${i + 1} — est-ce qu’il y a des vraies baisses ?`);
    const attente = [];
    for (const [i, t] of textes.entries()) {
      await page.fill('#input', t);
      if (chemin === 'apres') await page.press('#input', 'Control+Enter'); else await page.click('#send');
      await sleep(120);
      // La bulle « en attente » : sous la réponse en cours, avec l'indicateur de son mode.
      attente.push(await page.evaluate(t => {
        const v = document.getElementById('view'), enfants = [...v.querySelectorAll('.conv > [data-cle]')];
        const iLive = enfants.findIndex(el => el.dataset.cle === 'live');
        const el = enfants.find(el => el.classList.contains('m-user-wrap') && el.querySelector('.m-user')?.textContent === t);
        window.__f.els.push(el);
        return { sous: enfants.indexOf(el) > iLive, attente: !!el?.classList.contains('m-attente'), mode: el?.querySelector('.m-mode')?.textContent || '', etat: el?.querySelector('.m-etat')?.textContent.trim() || '', opacite: el && getComputedStyle(el.querySelector('.m-user')).opacity };
      }, t));
      if (chemin === 'orienter') await page.evaluate(({ t, i }) => {
        // Le serveur au point d'arrêt (server/runner.mjs) : début de la réponse rangé à part, message lu, suite de la réponse.
        const { S, surEvenement } = window.__J, tid = S.thread.id, l = S.live[tid];
        surEvenement({ type: 'message', thread_id: tid, message: { id: 6000 + 2 * i, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: l.text, meta: { tools: l.tools.map(x => ({ ...x, result: 'ok' })), debut_de_reponse: true }, created_at: new Date().toISOString() } });
        surEvenement({ type: 'message_livre', thread_id: tid, id: 901 + i, message_id: 6001 + 2 * i });
        surEvenement({ type: 'message', thread_id: tid, message: { id: 6001 + 2 * i, thread_id: tid, role: 'user', author: 'proprio', content: t, meta: JSON.stringify({ lu_en_route: true, attente_id: 901 + i }), created_at: new Date().toISOString() } });
        surEvenement({ type: 'stream_start', thread_id: tid, provider: 'claude', model: 'opus', suite: true });
        S.live[tid].text = 'Je tiens compte de ton message. ';
        S.live[tid].tools.push({ id: 'o' + (i + 2), name: 'WebSearch', phrase: 'Recherche « baisses de prix »' });
        window.__J.redrawLive();
      }, { t, i });
      else await page.evaluate(({ textes, i }) => { const { S, surEvenement } = window.__J; surEvenement({ type: 'queue', thread_id: S.thread.id, attente: textes.slice(0, i + 1).map((texte, j) => ({ id: 801 + j, texte, mode: 'file', envoi: 'apres' })) }); }, { textes, i });
      await sleep(150);
    }
    check(`${nomGabarit} (f) ${n} message(s) « ${chemin === 'apres' ? 'Après la fin (Ctrl+Entrée)' : 'Orienter (Entrée)'} » : bulle en attente SOUS la réponse en cours, atténuée, indicateur « ${attente[0]?.mode} », mode envoyé au serveur`, attente.every(a => a.sous && a.attente && Math.abs(Number(a.opacite) - 0.7) < 0.01 && (chemin === 'apres' ? /après la fin/.test(a.mode) && /en attente/.test(a.etat) : /orienter/.test(a.mode))) && corps.length === n && corps.every(c => c.envoi === (chemin === 'apres' ? 'apres' : 'orienter')), JSON.stringify({ attente, corps }));
    await sleep(300);
    const pendant = await page.evaluate(({ textes, chemin }) => {
      const v = document.getElementById('view'), enfants = [...v.querySelectorAll('.conv > [data-cle]')].filter(el => el.getBoundingClientRect().height > 0 || el.dataset.cle === 'live');
      const iLive = enfants.findIndex(el => el.dataset.cle === 'live');
      const bulles = textes.map(t => enfants.findIndex(el => el.classList.contains('m-user-wrap') && el.querySelector('.m-user')?.textContent === t));
      const els = bulles.map(i => enfants[i]);
      const memes = els.every((el, j) => el && el === window.__f.els[j]);
      // Orienter : chaque bulle juste après le début de réponse lu avant elle, et avant la suite (réponse en cours).
      const places = chemin === 'orienter' ? bulles.every((b, j) => enfants[b - 1]?.dataset.cle === 'm' + (6000 + 2 * j) && b < iLive) : bulles.every(b => b > iLive);
      window.__f.ecarts = els.map(el => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().top);
      window.__f.bas0 = els.at(-1)?.getBoundingClientRect().bottom;
      return { iLive, bulles, places, memes, ordre: bulles.every((x, j) => j === 0 || x > bulles[j - 1]), enFile: els.map(el => el?.classList.contains('m-file')), etats: els.map(el => el?.querySelector('.m-etat')?.textContent.trim()), provisoires: window.__J.S.messages.filter(m => m._etat).length, attente: (window.__J.S.attente[window.__J.S.thread.id] || []).length };
    }, { textes, chemin });
    if (chemin === 'orienter') check(`${nomGabarit} (f) ${n} « Orienter » lu(s) : à sa place ENTRE les blocs de la réponse (début / message / suite en cours), même bulle, « ${pendant.etats[0]} »`, pendant.places && pendant.memes && pendant.ordre && pendant.enFile.every(x => !x) && pendant.etats.every(e => e === 'lu pendant la réponse') && !pendant.provisoires && !pendant.attente, JSON.stringify(pendant));
    else check(`${nomGabarit} (f) ${n} « Après la fin » : en file SOUS la réponse en cours, dans l'ordre, même bulle`, pendant.places && pendant.memes && pendant.ordre && pendant.enFile.every(Boolean) && pendant.etats.every(e => /après la fin/.test(e)) && !pendant.provisoires, JSON.stringify(pendant));
    // Fin de la réponse : le message de la réponse (sa suite) arrive, puis « busy: false » (et, après la fin, le serveur
    // envoie les messages en file ensemble : un seul message, au tour suivant).
    const fin = await page.evaluate(async ({ textes, chemin }) => {
      const { S, surEvenement } = window.__J, tid = S.thread.id, v = document.getElementById('view');
      const frame = () => new Promise(r => requestAnimationFrame(() => r()));
      clearInterval(window.__f.flux);
      const l = S.live[tid];
      surEvenement({ type: 'message', thread_id: tid, message: { id: 7000, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: l.text, meta: { tools: l.tools.map(x => ({ ...x, result: 'ok' })), ...(chemin === 'orienter' ? { suite_de_reponse: textes.length } : {}) }, created_at: new Date().toISOString() } });
      surEvenement({ type: 'busy', thread_id: tid, busy: false });
      if (chemin === 'apres') surEvenement({ type: 'queue', thread_id: tid, attente: [], depart: textes });
      await new Promise(r => setTimeout(r, 120)); await frame(); await frame();
      if (chemin === 'apres') surEvenement({ type: 'message', thread_id: tid, message: { id: 7001, thread_id: tid, role: 'user', author: 'proprio', content: textes.join('\n\n'), meta: {}, created_at: new Date().toISOString() } });
      await new Promise(r => setTimeout(r, 120)); await frame(); await frame();
      window.__f.fini = true; await frame();
      const enfants = [...v.querySelectorAll('.conv > [data-cle]')].filter(el => el.getBoundingClientRect().height > 0);
      const iRep = enfants.findIndex(el => el.dataset.cle === 'm7000');
      const cles = enfants.slice(-(2 * textes.length + 1)).map(el => el.dataset.cle);
      const derniere = enfants.at(-1);
      const els = window.__f.els;
      const r = { iRep, cles, pire: window.__f.pire, colle: window.__J.DEF.colle, plusEnFile: !!v.querySelector('.conv .m-file'), provisoires: S.messages.filter(m => m._etat).length };
      if (chemin === 'orienter') {
        // Ordre attendu : début 1, message 1, (début 2, message 2…), suite de la réponse ; bulles immobiles dans leur bloc.
        const attendu = textes.flatMap((_, j) => ['m' + (6000 + 2 * j), els[j].dataset.cle]).concat('m7000');
        const ecarts = els.map(el => el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().top);
        return { ...r, attendu, ordre: JSON.stringify(cles) === JSON.stringify(attendu), memeElement: els.every(el => el.isConnected), dy: Math.max(...ecarts.map((e, j) => Math.abs(e - window.__f.ecarts[j]))), etat: els.at(-1).querySelector('.m-etat')?.textContent.trim() || '' };
      }
      const apres = enfants.slice(iRep + 1).map(el => el.querySelector('.m-user')?.textContent);
      return { ...r, apres, ordre: JSON.stringify(apres) === JSON.stringify([textes.join('\n\n')]), memeElement: derniere.dataset.cle === els[0].dataset.cle, dy: derniere.getBoundingClientRect().bottom - window.__f.bas0, etat: derniere.querySelector('.m-etat')?.textContent.trim() || '' };
    }, { textes, chemin });
    check(`${nomGabarit} (f) fin de la réponse (${n}, ${chemin}) : ${chemin === 'orienter' ? 'début / message / suite, dans l’ordre' : 'parti(s) APRÈS la réponse, en un message'}, plus rien en file (« ${fin.etat} »)`, fin.iRep >= 0 && fin.ordre && !fin.plusEnFile && !fin.provisoires && (chemin === 'apres' || fin.etat === 'lu pendant la réponse'), JSON.stringify(fin));
    check(`${nomGabarit} (f) sans saut (${n}, ${chemin}) : même élément, bulle décalée de ${fin.dy.toFixed(1)} px, vue collée en bas à chaque image (pire ${fin.pire.toFixed(1)} px)`, fin.memeElement && Math.abs(fin.dy) < 1 && fin.pire <= 2 && fin.colle, JSON.stringify(fin));
    await page.unroute('**/api/threads/*/messages');
  }

  // (g) Liste « Sources » en fin de réponse : repliée sur deux lignes, une autre liste du même message intacte ;
  // déplier / replier sans saut, collé en bas puis remonté.
  const sources = Array.from({ length: 12 }, (_, i) => `- [${['gpuprix', 'Rue Montgallet', 'Materiel.net', 'LDLC', 'TopAchat', 'Idealo'][i % 6]} ${i + 1}](https://exemple.fr/source-${i + 1}) — prix relevé le 26/11`).join('\n');
  const g1 = await page.evaluate(async sources => {
    const { S, renderConv } = window.__J, v = document.getElementById('view'), tid = S.thread.id;
    const frame = () => new Promise(r => requestAnimationFrame(() => r()));
    S.messages = Array.from({ length: 12 }, (_, i) => ({ id: 8000 + i, thread_id: tid, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', model: 'opus', content: 'texte '.repeat(20 + (i * 17) % 90), meta: { tools: [] }, created_at: new Date().toISOString() }));
    S.messages.push({ id: 8100, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: 'Les prix baissent un peu :\n\n- point un\n- point deux\n- point trois\n\nEn résumé, attends le Black Friday.\n\n**Sources :**\n' + sources, meta: { tools: [] }, created_at: new Date().toISOString() });
    S.messages.push({ id: 8101, thread_id: tid, role: 'user', author: 'proprio', content: 'merci', meta: {}, created_at: new Date().toISOString() });
    S.messages.push({ id: 8102, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: 'De rien. ' + 'Une suite assez longue pour devoir remonter jusqu’aux sources. '.repeat(30), meta: { tools: [] }, created_at: new Date().toISOString() });
    delete S.live[tid]; S.busy.delete(tid); S.forceBas = true; renderConv(v); await frame(); await frame();
    const bloc = v.querySelector('.sources'), msg = bloc?.closest('.conv > [data-cle]');
    const autre = msg?.querySelector('.m-body > ul');
    return { bloc: !!bloc, h: bloc?.querySelector('.src-l').getBoundingClientRect().height, lh: bloc && parseFloat(getComputedStyle(bloc).lineHeight), liens: bloc?.querySelectorAll('a').length, titre: bloc?.querySelector('.src-t')?.textContent, autreListe: autre ? [...autre.children].map(li => getComputedStyle(li).display) : null, ancienTitre: [...(msg?.querySelectorAll('.m-body > p') || [])].some(p => /Sources/.test(p.textContent)) };
  }, sources);
  check(`${nomGabarit} (g) sources repliées : « ${g1.titre} », ${g1.liens} liens sur ${g1.h?.toFixed(0)} px (≤ 2 lignes de ${g1.lh?.toFixed(1)} px), l'autre liste intacte`, g1.bloc && g1.liens === 12 && g1.titre === 'Sources (12)' && g1.h <= 2 * g1.lh + 1 && g1.h >= g1.lh && JSON.stringify(g1.autreListe) === '["list-item","list-item","list-item"]' && !g1.ancienTitre, JSON.stringify(g1));
  // Collé en bas : déplier puis replier, la vue reste en bas à chaque image.
  await page.evaluate(() => { const v = document.getElementById('view'); window.__g = { pire: 0, fini: false }; (async () => { while (!window.__g.fini) { await apresImage(); window.__g.pire = Math.max(window.__g.pire, v.scrollHeight - v.scrollTop - v.clientHeight); } })(); });
  await page.click('.sources [data-src-bascule]'); await sleep(250);
  const gOuv = await page.evaluate(() => { const b = document.querySelector('.sources'); return { ouvert: b.classList.contains('ouvert'), h: b.querySelector('.src-l').getBoundingClientRect().height, bouton: b.querySelector('[data-src-bascule]').textContent }; });
  await page.click('.sources [data-src-bascule]'); await sleep(250);
  const g2 = await page.evaluate(() => { window.__g.fini = true; const b = document.querySelector('.sources'); return { pire: window.__g.pire, ouvert: b.classList.contains('ouvert'), colle: window.__J.DEF.colle }; });
  check(`${nomGabarit} (g) collé en bas : « tout voir » déplie (${gOuv.h.toFixed(0)} px), « replier » replie, vue en bas à chaque image (pire ${g2.pire.toFixed(1)} px)`, gOuv.ouvert && gOuv.h > g1.h * 3 && gOuv.bouton === 'replier' && !g2.ouvert && g2.pire <= 2 && g2.colle, JSON.stringify({ gOuv, g2 }));
  // Remonté (vrai geste de molette) : le message qui contient les sources ne bouge pas quand on déplie / replie.
  const vb2 = await page.locator('#view').boundingBox();
  await page.mouse.move(vb2.x + vb2.width / 2, vb2.y + vb2.height / 2);
  for (let i = 0; i < 40; i++) {
    const vu = await page.evaluate(() => { const b = document.querySelector('.sources [data-src-bascule]').getBoundingClientRect(), r = document.getElementById('view').getBoundingClientRect(); return b.top > r.top + r.height * 0.35 && b.bottom < r.bottom - 20; });
    if (vu) break; await page.mouse.wheel(0, -80); await sleep(80);
  }
  await sleep(300);
  await page.evaluate(() => { const msg = document.querySelector('.sources').closest('.conv > [data-cle]'); const t0 = msg.getBoundingClientRect().top; window.__g = { pire: 0, fini: false, colle0: window.__J.DEF.colle }; (async () => { while (!window.__g.fini) { await apresImage(); window.__g.pire = Math.max(window.__g.pire, Math.abs(msg.getBoundingClientRect().top - t0)); } })(); });
  await page.click('.sources [data-src-bascule]'); await sleep(300);
  await page.click('.sources [data-src-bascule]'); await sleep(300);
  const g3 = await page.evaluate(() => { window.__g.fini = true; return { pire: window.__g.pire, colle0: window.__g.colle0, colle: window.__J.DEF.colle, ouvert: document.querySelector('.sources').classList.contains('ouvert') }; });
  check(`${nomGabarit} (g) remonté : déplier puis replier ne déplace pas le message lu (pire ${g3.pire.toFixed(2)} px)`, !g3.colle0 && !g3.colle && !g3.ouvert && g3.pire <= 1, JSON.stringify(g3));
  if (process.env.CAPTURES) await captures(page, nomGabarit);
  check(`${nomGabarit} aucune erreur JavaScript`, !erreurs.length, erreurs.join(' | '));
  await ctx.close();
}

// Captures de la bulle « envoi… » sur les six thèmes (CAPTURES=<dossier>).
async function captures(page, gabarit) {
  const { mkdirSync } = await import('node:fs'); mkdirSync(process.env.CAPTURES, { recursive: true });
  for (const pal of ['basalte', 'titane', 'ardoise', 'amethyste', 'glacier', 'cuivre']) {
    await page.evaluate(pal => {
      document.documentElement.dataset.palette = pal;
      const { S, renderConv } = window.__J, v = document.getElementById('view'), tid = S.thread.id;
      if (!S.messages.some(m => !m._etat)) S.messages = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, thread_id: tid, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', model: 'opus', content: i % 2 ? 'Voici la réponse, avec **un peu** de mise en forme et une liste :\n\n- un\n- deux' : 'Une question envoyée plus tôt.', meta: { tools: [] }, created_at: new Date().toISOString() }));
      S.messages = S.messages.filter(m => !m._etat).slice(-6);
      if (window.__J.surEvenement) { // après : réponse avec sources repliées, réponse en cours et un message en file dessous
        S.messages.push({ id: 9990, thread_id: tid, role: 'assistant', author: 'claude', model: 'opus', content: 'Les prix ont un peu baissé.\n\n**Sources :**\n' + Array.from({ length: 12 }, (_, i) => `- [${['gpuprix', 'Rue Montgallet', 'Materiel.net', 'LDLC', 'TopAchat', 'Idealo'][i % 6]}](https://exemple.fr/${i}) — relevé du 26/11`).join('\n'), meta: { tools: [] }, created_at: new Date().toISOString() });
        S.messages.push({ id: 9991, thread_id: tid, role: 'user', author: 'proprio', content: 'et les cartes d’occasion ?', meta: {}, created_at: new Date().toISOString() });
        S.messages.push({ id: 9992, thread_id: tid, role: 'user', author: 'proprio', content: 'et même d’autres trucs intéressants. et est-ce qu’il y a des vraies baisses ?', meta: { en_cours_de_tour: true }, created_at: new Date().toISOString() });
        S.live[tid] = { provider: 'claude', model: 'opus', text: 'Je regarde les annonces d’occasion sur les sites habituels…', thinking: '', tools: [] }; S.busy.add(tid);
      } else { S.messages.push({ id: 'envoi-c', role: 'user', author: 'proprio', content: 'pourquoi tu es moins rapide ? en soit tu es comme le coordinateur…', _etat: 'envoi', _t: Date.now(), thread_id: tid }); delete S.live[tid]; }
      S.forceBas = true; renderConv(v); v.scrollTop = v.scrollHeight;
    }, pal);
    await sleep(250);
    await page.screenshot({ path: join(process.env.CAPTURES, `${process.env.AVANT ? 'avant' : 'apres'}-${gabarit}-${pal}.png`) });
  }
}

let PID, TID;
try {
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'defilement-test', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  PID = proj.id; TID = fil.id;
  nav = await chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
  await essai('bureau', { viewport: { width: 1280, height: 800 } });
  await essai('téléphone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack || e.message); }
finally {
  await nav?.close().catch(() => {});
  if (srv) { srv.kill(); await new Promise(r => srv.once('exit', r)); }
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
