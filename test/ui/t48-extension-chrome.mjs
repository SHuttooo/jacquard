// Suite 48 (07/12/2026, « Jacquard doit pouvoir piloter mon Chrome comme Claude ») : la VRAIE extension extension-chrome/
// chargée dans un Chromium de test, reliée à server/navigateur-pc.mjs (routes réelles, sur un petit serveur HTTP local).
//  1. liaison par code ; l'extension prend les commandes en attente longue ;
//  2. aller : un onglet s'ouvre EN ARRIÈRE-PLAN dans le groupe « Jacquard » ; voir : texte et éléments numérotés ;
//  3. taper dans un champ, cliquer un lien ; les autres onglets restent invisibles à l'agent ;
//  4. bouton « Envoyer » : carte, rien envoyé ; après la carte (executerCarte) : envoyé ;
//  5. mot de passe refusé ; adresse Google refusée ; interrupteur coupé → « coupé ».
// Usage : node test/ui/t48-extension-chrome.mjs   (CHROME=/chemin/chrome si besoin : il faut un Chromium qui accepte
// --load-extension, par ex. Chrome for Testing ou le Chromium de Playwright).
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createNavigateurPC } from '../../server/navigateur-pc.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const EXT = join(RACINE, 'extension-chrome');
const res = [];
const check = (nom, ok, detail = '') => { res.push(!!ok); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- Sites de test (noms d'hôte publics simulés, résolus vers 127.0.0.1 par Chromium) ----------
let envois = 0;
const PAGES = {
  '/': `<!doctype html><title>Accueil test</title><h1>Boutique de robots</h1><p>Le robot humanoïde coûte cher.</p><a href="/suite">Lire la suite</a>
    <form action="/envoi" method="get"><input name="q" placeholder="Votre message"><button type="submit">Envoyer le message</button></form>
    <form><input type="password" name="mdp" placeholder="Mot de passe"></form>`,
  '/suite': '<!doctype html><title>Suite</title><p>Deuxième page : les actionneurs.</p>',
  '/perso': '<!doctype html><title>Onglet perso</title><p>Mes comptes bancaires</p>',
};
const site = createServer((req, r) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/envoi') { envois++; r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return r.end(`<!doctype html><title>Envoyé</title><p>Message reçu : ${u.searchParams.get('q')}</p>`); }
  r.writeHead(PAGES[u.pathname] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }); r.end(PAGES[u.pathname] || 'introuvable');
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
const PS = site.address().port;

// ---------- « Jacquard » : seulement les routes de server/navigateur-pc.mjs ----------
const dir = mkdtempSync(join(tmpdir(), 'jq-t48-'));
const deposes = [];
const nav = createNavigateurPC({ dossier: dir, interdits: () => [], accords: { deposer: s => { deposes.push(s); return { numero: `Q${deposes.length}`, texte: 'carte déposée' }; } } });
const json = (r, code, body) => { r.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); r.end(JSON.stringify(body)); };
const readBody = req => new Promise(ok => { let d = ''; req.on('data', c => d += c); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
const jq = createServer(async (req, r) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { r.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); return r.end(); }
  if (!(await nav.routes(req, r, { p: url.pathname, U: null, url, json, readBody }))) json(r, 404, {});
});
await new Promise(r => jq.listen(0, '127.0.0.1', r));
const PJ = jq.address().port;
// Code et jeton (la partie « interface » appelée directement, comme si l’utilisateur cliquait dans Réglages › PC).
const appelDirect = (methode, p, body) => new Promise(async ok => { const req = new EventEmitter(); Object.assign(req, { method: methode, headers: {}, body }); await nav.routes(req, { fin: 0 }, { p, U: { id: 'proprio' }, url: new URL('http://x' + p), json: (_r, code, b) => ok({ code, b }), readBody: async () => body }); });
const code = (await appelDirect('POST', '/api/chrome/code', {})).b.code;

// ---------- Chromium avec l'extension ----------
const CHROME = process.env.CHROME || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
const profil = mkdtempSync(join(tmpdir(), 'jq-t48-profil-'));
const ctx = await chromium.launchPersistentContext(profil, {
  headless: true, executablePath: CHROME,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=MAP boutique.test 127.0.0.1, MAP jacquard.test 127.0.0.1, MAP mail.google.com 127.0.0.1`],
});
let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', { timeout: 15000 });
check('extension chargée (service worker)', !!sw);
// Onglet de l’utilisateur (hors groupe) : l'agent ne doit jamais le voir.
const perso = ctx.pages()[0] || await ctx.newPage();
await perso.goto(`http://boutique.test:${PS}/perso`);

// Relier : même chemin que la fenêtre de l'extension (message « relier »), adresse http autorisée seulement ici via stockage.
const appair = await (await fetch(`http://127.0.0.1:${PJ}/api/chrome/ext/appairer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })).json();
check('code échangé contre un jeton', !!appair.jeton);
await sw.evaluate(([s, j]) => chrome.storage.local.set({ serveur: s, jeton: j, actif: true }), [`http://jacquard.test:${PJ}`, appair.jeton]);
for (let i = 0; i < 40 && !nav.disponible(); i++) await sleep(250);
check('extension en ligne et allumée', nav.disponible(), JSON.stringify(nav.etat()));

const B = `http://boutique.test:${PS}`;
let v;
try {
  v = await nav.aller('fil', `${B}/`, {});
  check('aller : page lue', v.titre === 'Accueil test' && /robot humanoïde/.test(v.texte), JSON.stringify(v).slice(0, 300));
  check('aller : éléments numérotés', v.elements.some(e => /Lire la suite/.test(e)) && v.elements.some(e => /Envoyer le message/.test(e)), v.elements.join(' | '));
  check('onglets : seulement le groupe Jacquard (onglet perso invisible)', v.onglets.length === 1 && !v.onglets.some(o => /perso/.test(o.url)), JSON.stringify(v.onglets));
  const infoGroupe = await sw.evaluate(async () => { const g = await chrome.tabGroups.query({ title: 'Jacquard' }); const t = g[0] ? await chrome.tabs.query({ groupId: g[0].id }) : []; return { groupes: g.length, onglets: t.length, actif: t.some(x => x.active) }; });
  check('onglet dans le groupe « Jacquard », en arrière-plan', infoGroupe.groupes === 1 && infoGroupe.onglets === 1 && !infoGroupe.actif, JSON.stringify(infoGroupe));
  const n = s => Number((v.elements.find(e => e.includes(s)) || '').split('.')[0]);
  // taper
  let r = await nav.agir('fil', { action: 'taper', n: n('Votre message'), texte: 'Bonjour Jacquard' }, {});
  check('taper dans un champ', r.ok, JSON.stringify(r));
  // mot de passe
  try { await nav.agir('fil', { action: 'taper', n: n('Mot de passe'), texte: 'secret' }, {}); check('mot de passe refusé', false); } catch (e) { check('mot de passe refusé', e.code === 403, e.message); }
  // envoyer : carte, rien envoyé
  r = await nav.agir('fil', { action: 'cliquer', n: n('Envoyer le message'), element: 'bouton' }, { from: 'p' });
  await sleep(800);
  check('Envoyer : carte déposée, rien envoyé', r.carte === 'Q1' && envois === 0, JSON.stringify(r) + ` envois=${envois}`);
  // après la carte : le serveur clique lui-même le même bouton
  r = await nav.executerCarte(deposes[0].input);
  await sleep(1200);
  check('après la carte : envoyé une fois', r.ok && envois === 1, JSON.stringify(r) + ` envois=${envois}`);
  v = await nav.voir('fil', {});
  check('page de résultat lue', /Message reçu : Bonjour Jacquard/.test(v.texte), v.texte.slice(0, 200));
  // lien
  v = await nav.aller('fil', `${B}/`, {});
  r = await nav.agir('fil', { action: 'cliquer', n: n('Lire la suite') }, {});
  await sleep(800); v = await nav.voir('fil', {});
  check('cliquer un lien', /actionneurs/.test(v.texte), v.texte.slice(0, 200));
  // nouvel onglet puis fermer
  v = await nav.aller('fil', `${B}/`, { nouvel_onglet: true });
  check('nouvel onglet dans le groupe', v.onglets.length === 2, JSON.stringify(v.onglets));
  r = await nav.agir('fil', { action: 'fermer_onglet', onglet: v.onglet }, {});
  v = await nav.voir('fil', {});
  check('fermer un onglet du groupe', v.onglets.length === 1, JSON.stringify(v.onglets));
  // onglet hors groupe : refusé par l'extension
  const idPerso = await sw.evaluate(async () => (await chrome.tabs.query({})).find(t => /perso/.test(t.url))?.id);
  try { await nav.voir('fil', { onglet: idPerso }); check('onglet hors groupe refusé', false); } catch (e) { check('onglet hors groupe refusé', /hors du groupe/.test(e.message), e.message); }
  // Google : refusé avant même l'extension
  try { await nav.aller('fil', 'https://mail.google.com/', {}); check('Gmail refusé', false); } catch (e) { check('Gmail refusé', e.code === 403, e.message); }
  // Interrupteur coupé
  await sw.evaluate(() => chrome.storage.local.set({ actif: false }));
  for (let i = 0; i < 20 && nav.disponible(); i++) await sleep(250);
  try { await nav.voir('fil', {}); check('coupé : refusé', false); } catch (e) { check('coupé : refusé', e.code === 409 && /coupé/.test(e.message), e.message); }
} catch (e) { check('déroulé sans exception', false, e.stack); }

await ctx.close(); site.close(); jq.close();
rmSync(dir, { recursive: true, force: true }); rmSync(profil, { recursive: true, force: true });
const nOk = res.filter(Boolean).length;
console.log(`t48-extension-chrome : ${nOk}/${res.length}`);
process.exit(nOk === res.length ? 0 : 1);
