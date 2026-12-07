// Navigateur partagé, lot 1 (30/11) : sessions de contrôle (L’utilisateur seul, une à la fois, échéance, arrêt) et, si Chromium
// est là, un vrai navigateur de session dont l'écran arrive en direct (CDP Page.startScreencast relayé en SSE).
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { createSessionsControle, borneDuree, siteBloque, adresseOuRecherche } from '../server/sessions-controle.mjs';
import { createServer } from 'node:http';

let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, i); } };
const base = mkdtempSync(join(tmpdir(), 'jacquard-controle-'));
const fils = { a: { id: 'a', project_id: 'p' }, b: { id: 'b', project_id: 'p' }, f: { id: 'f', project_id: 'p' } };
const envs = { a: { env: 'standard', reseau: 'complet' }, b: { env: 'standard', reseau: 'complet' }, f: { env: 'ferme', reseau: 'aucun' } };
const reponse = () => { const r = new EventEmitter(); r.code = 0; r.body = null; r.ecrit = []; r.writeHead = c => { r.code = c; }; r.write = x => { r.ecrit.push(x); return true; }; return r; };
const json = (res, code, body) => { res.code = code; res.body = body; };
try {
  // Partie 1 : logique (navigateur simulé)
  let t = Date.now(), tues = 0; const arretes = [];
  const lancer = () => ({ kill: () => { tues++; } });
  const C = createSessionsControle({ db: { raw: new DatabaseSync(':memory:') }, json, readBody: async r => r.body, dossier: base, envFil: th => envs[th.id], lancer, maintenant: () => t, arreterAgent: th => arretes.push(th) });
  const appel = async (method, p, body = {}, { U = { id: 'proprio' }, headers = {} } = {}) => { const res = reponse(); const req = Object.assign(new EventEmitter(), { method, body, headers }); await C.routes(req, res, { p, U, getThread: id => fils[id] || null }); return res; };
  vrai(borneDuree(500) === 120 && borneDuree(undefined) === 30 && borneDuree(1) === 5, 'durée : 30 min par défaut, 5 à 120 min');
  let r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'a' }, { headers: { 'x-jacquard-interne': '1' } });
  vrai(r.code === 403 && !C.active(), 'un agent (jeton interne) ne peut pas ouvrir de session');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'a' }, { headers: { authorization: 'Bearer x' } });
  vrai(r.code === 403, 'Authorization : refus');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'a' }, { U: { id: 'invite' } });
  vrai(r.code === 403, 'autre compte : refus');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'f' });
  vrai(r.code === 403 && !C.active(), 'fil en environnement Fermé : refus');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'a' });
  vrai(r.code === 200 && r.body.session.ouverte && C.pourFil('a') && !C.pourFil('b'), 'L’utilisateur ouvre pour le fil a : seul ce fil a le navigateur');
  vrai(Math.round((Date.parse(C.active().echeance) - t) / 60000) === 30, 'échéance à 30 min');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'b' });
  vrai(r.code === 409, 'une seule session à la fois');
  r = await appel('POST', '/api/controle/prolonger', { minutes: 15 });
  vrai(r.code === 200 && Math.round((Date.parse(C.active().echeance) - t) / 60000) === 45, '+15 min');
  for (let i = 0; i < 10; i++) await appel('POST', '/api/controle/prolonger', { minutes: 15 });
  vrai(Math.round((Date.parse(C.active().echeance) - t) / 60000) === 120, 'jamais plus de 2 h');
  t += 121 * 60e3;
  vrai(!C.active() && tues === 1, 'échéance passée : session fermée, navigateur tué');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'b' });
  vrai(r.code === 200 && C.pourFil('b'), 'nouvelle session possible ensuite');
  r = await appel('POST', '/api/controle/arreter', {});
  const r2 = await appel('POST', '/api/controle/arreter', {});
  vrai(r.code === 200 && !C.active() && tues >= 2 && r2.code === 200 && r2.body.deja, 'ARRÊT : fermée, navigateur tué ; deuxième arrêt sans effet');
  r = await appel('POST', '/api/controle/ouvrir', { thread_id: 'a' });
  r = await appel('POST', '/api/controle/entree', { type: 'texte', texte: 'x' });
  vrai(r.code === 409, 'sans avoir pris la main : entrée refusée');
  r = await appel('POST', '/api/controle/main', { prendre: true }, { headers: { 'x-jacquard-interne': '1' } });
  vrai(r.code === 403 && !C.aLaMain(), 'un agent ne peut pas prendre la main');
  r = await appel('POST', '/api/controle/main', { prendre: true });
  vrai(r.code === 200 && r.body.session.main && arretes.includes('a'), 'L’utilisateur prend la main : l’agent du fil est arrêté');
  r = await appel('POST', '/api/controle/main', { prendre: false });
  vrai(r.code === 200 && !r.body.session.main, 'L’utilisateur rend la main');
  await appel('POST', '/api/controle/arreter', {});
  r = await appel('GET', '/api/controle/flux', {}, { headers: { 'x-agent-token': 'x' } });
  vrai(r.code === 403, 'le flux d’images est refusé aux agents');

  // Panneau « comme Claude » (01/12) : barre d'adresse, onglets, sites bloqués dans ce navigateur.
  const MOTIFS = ['(^|\\.)(accounts|mail|calendar|drive|docs|myaccount|contacts|photos)\\.google\\.com$|(^|\\.)gmail\\.com$', '(^|\\.)(stripe\\.com|paypal\\.com)$'];
  vrai(siteBloque('https://accounts.google.com/signin', MOTIFS) === 'accounts.google.com' && siteBloque('https://mail.google.com/', []) === 'mail.google.com' && siteBloque('https://www.paypal.com/x', MOTIFS) === 'www.paypal.com',
    'sites bloqués : comptes Google (même sans regles.yaml) et paiements');
  vrai(siteBloque('https://docs.google.com/forms/d/x/viewform', MOTIFS) === null && siteBloque('https://www.google.com/search?q=x', MOTIFS) === null && siteBloque('https://fr.wikipedia.org/', MOTIFS) === null,
    'pas bloqués : formulaire Google (#17), recherche Google, Wikipédia');
  vrai(adresseOuRecherche('wikipedia.org') === 'https://wikipedia.org' && adresseOuRecherche('https://a.fr/b?c=1') === 'https://a.fr/b?c=1' && /^https:\/\/www\.google\.com\/search\?hl=fr&q=prix%20du%20pain$/.test(adresseOuRecherche('prix du pain')),
    'barre d’adresse : adresse complétée en https, sinon recherche Google');
  vrai(adresseOuRecherche('javascript:alert(1)') === null && adresseOuRecherche('file:///etc/passwd') === null && adresseOuRecherche('data:text/html,x') === null && adresseOuRecherche('') === null,
    'barre d’adresse : javascript:, file:, data: refusés');
  vrai(siteBloque('http://192.168.1.1/', []) === '192.168.1.1' && siteBloque('https://nas.ts.net/', []) === 'nas.ts.net' && siteBloque('http://127.0.0.1:8080/', [], { reseauLocal: true }) === null && adresseOuRecherche('localhost:3000') === 'http://localhost:3000',
    'réseau local (box, NAS, Tailscale) bloqué dans ce navigateur ; IP et localhost reconnus comme adresses');
  vrai(siteBloque('https://www.paypal.com/fr/home', MOTIFS, { main: true }) === null && siteBloque('https://accounts.google.com/', MOTIFS, { main: true }) === 'accounts.google.com' && siteBloque('http://192.168.1.1/', [], { main: true }) === '192.168.1.1',
    'L’utilisateur a la main : paiement libre ; compte Google et réseau local toujours bloqués');
  const N = createSessionsControle({ db: { raw: new DatabaseSync(':memory:') }, json, readBody: async x => x.body, dossier: base, envFil: th => envs[th.id], lancer, maintenant: () => t, interdits: () => MOTIFS });
  const appelN = async (p, body = {}, headers = {}) => { const res = reponse(); const req = Object.assign(new EventEmitter(), { method: 'POST', body, headers }); await N.routes(req, res, { p, U: { id: 'proprio' }, getThread: id => fils[id] || null }); return res; };
  r = await appelN('/api/controle/nav', { action: 'recharger' });
  vrai(r.code === 404, 'barre du navigateur sans session ouverte : refus');
  await appelN('/api/controle/ouvrir', { thread_id: 'a' });
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'exemple.fr' }, { 'x-jacquard-interne': '1' });
  vrai(r.code === 403, 'la barre du navigateur est refusée aux agents (jeton interne)');
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'accounts.google.com' });
  vrai(r.code === 403 && /connecteurs/.test(r.body.error), 'L’utilisateur tape accounts.google.com : bloqué (Google seulement par les connecteurs)');
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'paypal.com' });
  vrai(r.code === 403, 'page de paiement : bloquée aussi pour l’utilisateur dans ce navigateur');
  await appelN('/api/controle/main', { prendre: true });
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'paypal.com' });
  vrai(r.code === 200, 'L’utilisateur a la main : il ouvre paypal.com lui-même');
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'accounts.google.com' });
  vrai(r.code === 403, 'L’utilisateur a la main : compte Google toujours bloqué');
  await appelN('/api/controle/main', { prendre: false });
  r = await appelN('/api/controle/nav', { action: 'aller', url: 'prix du pain' });
  vrai(r.code === 200 && /www\.google\.com\/search/.test(r.body.url), 'recherche tapée : ouverte sur Google (sans compte)');
  r = await appelN('/api/controle/nav', { action: 'formater' });
  vrai(r.code === 400, 'action inconnue : refus');
  r = await appelN('/api/controle/taille', { w: 99999, h: 10 });
  vrai(r.code === 200 && r.body.vue.w === 1600 && r.body.vue.h === 300, 'taille de la page bornée (360-1600 × 300-1200)');
  const eA = await N.aller('a', 'https://accounts.google.com/').catch(e => e);
  vrai(eA.code === 403 && /connecteurs/.test(eA.message), 'navigateur_aller de l’agent vers un compte Google : refus serveur (en plus du garde)');
  await appelN('/api/controle/arreter', {});

  // Partie 2 : vrai Chromium (sur le NAS : /ms-playwright)
  const chrome = ['/ms-playwright/chromium-1255/chrome-linux64/chrome'].find(existsSync);
  if (!chrome || typeof WebSocket === 'undefined') console.log('  (pas de Chromium ici : partie réelle sautée)');
  else {
    const V = createSessionsControle({ db: { raw: new DatabaseSync(':memory:') }, json, readBody: async x => x.body, dossier: base, chrome, port: 9339, interdits: () => ['^localhost$'], reseauLocal: true });
    const ouv = V.ouvrir({ thread: fils.a });
    vrai(ouv.code === 200, 'vrai navigateur de session lancé', JSON.stringify(ouv));
    let pret = false; for (let i = 0; i < 40 && !pret; i++) { try { pret = (await fetch('http://127.0.0.1:9339/json/version')).ok; } catch {} if (!pret) await new Promise(r => setTimeout(r, 250)); }
    vrai(pret, 'point CDP local répond (127.0.0.1 seulement)');
    const res = reponse(); const req = Object.assign(new EventEmitter(), { method: 'GET', headers: {} });
    await V.routes(req, res, { p: '/api/controle/flux', U: { id: 'proprio' }, getThread: () => null });
    // L'agent navigue (comme Playwright par --cdp-endpoint) : une page de test locale en data:.
    const page = (await (await fetch('http://127.0.0.1:9339/json/list')).json()).find(p => p.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
    ws.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: 'data:text/html,<h1 style="font-size:80px">Jacquard</h1>' } }));
    let images = 0; for (let i = 0; i < 40 && images < 2; i++) { images = res.ecrit.filter(x => x.startsWith('event: image')).length; await new Promise(r => setTimeout(r, 250)); }
    vrai(images >= 1, `écran en direct : ${images} image(s) reçue(s) par le flux`);
    ws.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: { url: 'data:text/html,<input id=q style="position:fixed;left:0;top:0;width:100%25;height:100%25;font-size:40px">' } }));
    await new Promise(r => setTimeout(r, 1200));
    vrai(V.prendreMain(true).code === 200, 'vrai navigateur : main prise');
    const c1 = V.entree({ type: 'clic', fx: 0.5, fy: 0.5 }), c2 = V.entree({ type: 'texte', texte: 'secret123' });
    await new Promise(r => setTimeout(r, 600));
    const val = await new Promise(res => { ws.onmessage = ev => { const m = JSON.parse(String(ev.data)); if (m.id === 3) res(m.result?.result?.value); }; ws.send(JSON.stringify({ id: 3, method: 'Runtime.evaluate', params: { expression: 'document.getElementById("q").value' } })); setTimeout(() => res(null), 3000); });
    vrai(c1.code === 200 && c2.code === 200 && val === 'secret123', `L’utilisateur clique et tape dans la vraie page (valeur : ${val})`);
    V.prendreMain(false);
    // Outils de l'agent (lot 2b) : voir, agir par numéro ; refus serveur sur secret et envoi.
    const PAGE = 'data:text/html,' + encodeURIComponent('<title>Essai</title><input id=q placeholder=Recherche><input type=password id=mdp><button id=ok type=button>Ajouter</button><form><button>Envoyer</button></form><div id=r></div><script>ok.onclick=()=>r.textContent="clic "+q.value</script>');
    ws.send(JSON.stringify({ id: 9, method: 'Page.navigate', params: { url: PAGE } })); await new Promise(r => setTimeout(r, 1200));
    const v1 = await V.voir('a');
    const num = re => Number((v1.elements.find(l => re.test(l)) || '').split('.')[0]);
    vrai(v1.titre === 'Essai' && v1.elements.length >= 4, `navigateur_voir : titre et ${v1.elements.length} éléments numérotés`);
    const t1 = await V.agir('a', { action: 'taper', n: num(/Recherche/), texte: 'chiot' }).catch(e => e);
    const k1 = await V.agir('a', { action: 'cliquer', n: num(/Ajouter/) }).catch(e => e);
    const v2 = await V.voir('a');
    vrai(t1.ok && k1.ok && /clic chiot/.test(v2.texte), 'navigateur_agir : taper puis cliquer agissent sur la vraie page', JSON.stringify([t1.message, k1.message, v2.texte.slice(0, 80)]));
    const e1 = await V.agir('a', { action: 'taper', n: num(/password/), texte: 'x' }).catch(e => e);
    vrai(e1.code === 403 && /mot de passe/.test(e1.message), 'champ mot de passe : refus serveur (K1)');
    const e2 = await V.agir('a', { action: 'cliquer', n: num(/Envoyer/) }).catch(e => e);
    vrai(e2.code === 403 && /envoie/.test(e2.message), 'bouton qui envoie : refus serveur, demander à l’utilisateur');
    const e3 = await V.voir('b').catch(e => e);
    vrai(e3.code === 409, 'un autre fil n’a pas le navigateur');
    V.prendreMain(true); const e4 = await V.voir('a').catch(e => e); V.prendreMain(false);
    vrai(e4.code === 409 && /la main/.test(e4.message), 'L’utilisateur a la main : l’agent attend');
    // Curseur visible (1/12) : un clic de l'agent arrive dans le flux comme un événement « curseur ».
    const avant = res.ecrit.filter(x => x.startsWith('event: curseur')).length;
    await V.agir('a', { action: 'cliquer', n: num(/Recherche/) }).catch(e => e);
    let cur = []; for (let i = 0; i < 20; i++) { cur = res.ecrit.filter(x => x.startsWith('event: curseur')); if (cur.length > avant) break; await new Promise(r => setTimeout(r, 150)); }
    const dernier = cur.length ? JSON.parse(cur.at(-1).split('data: ')[1]) : null;
    vrai(cur.length > avant && dernier && dernier.fx >= 0 && dernier.fx <= 1 && cur.some(x => /"k":"clic"/.test(x)), `curseur visible : ${cur.length - avant} position(s) relayée(s), clic compris`, JSON.stringify(dernier));
    // Panneau « comme Claude » : onglets, adresse, précédent / suivant, site bloqué (ici « localhost » joue le rôle).
    const srv = createServer((q, s2) => { s2.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s2.end(`<title>Page ${q.url.slice(1)}</title><h1>Page ${q.url}</h1>`); });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const P = srv.address().port;
    const attendre = async (f, n = 30) => { for (let i = 0; i < n; i++) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 200)); } return null; };
    const n1 = await V.nav({ action: 'aller', url: `http://127.0.0.1:${P}/un` });
    await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi && /\/un$/.test(o.url))));
    await V.nav({ action: 'aller', url: `http://127.0.0.1:${P}/deux` });
    const o2 = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi && o.titre === 'Page deux') && V.onglets().retour && V.onglets()));
    vrai(n1.code === 200 && o2 && !o2.avancer, 'barre d’adresse : deux pages visitées, « précédent » disponible', JSON.stringify(V.onglets()));
    await V.nav({ action: 'retour' });
    const o3 = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi && o.titre === 'Page un') && V.onglets().avancer && V.onglets()));
    vrai(!!o3, 'précédent : revient sur la page un, « suivant » disponible', JSON.stringify(V.onglets()));
    await V.nav({ action: 'nouvel' });
    const o4 = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.length === 2 && V.onglets().onglets.find(o => o.suivi && o.url === 'about:blank') && V.onglets()));
    vrai(!!o4, 'nouvel onglet : deux onglets, l’écran suit le nouveau', JSON.stringify(V.onglets()));
    const premier = (o4 || V.onglets()).onglets.find(o => !o.suivi);
    await V.nav({ action: 'onglet', id: premier?.id });
    const o5 = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi)?.id === premier?.id && V.onglets()));
    vrai(!!o5, 'clic sur un onglet : l’écran passe dessus');
    const nOng = res.ecrit.filter(x => x.startsWith('event: onglets')).length;
    vrai(nOng >= 1, `le flux reçoit les onglets (${nOng} mise(s) à jour)`);
    // L'agent ouvre un onglet (comme Playwright) : l'écran passe dessus.
    const cree = await (await fetch(`http://127.0.0.1:9339/json/new?http://127.0.0.1:${P}/trois`, { method: 'PUT' })).json();
    const o6 = await attendre(async () => (await V.majOnglets(), V.onglets().onglets.find(o => o.suivi)?.id === cree.id));
    vrai(!!o6, 'l’agent ouvre un onglet : l’écran le suit');
    // Site interdit ouvert dans l'onglet suivi (lien ou agent) : remplacé par la page « bloqué ».
    const w2 = new WebSocket(cree.webSocketDebuggerUrl); await new Promise(r => { w2.onopen = r; });
    w2.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: `http://localhost:${P}/compte` } }));
    const blq = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.id === cree.id && /^data:text\/html/.test(o.url))));
    vrai(!!blq, 'site interdit dans l’onglet suivi : page « bloqué » à la place', JSON.stringify(V.onglets()));
    // Site interdit dans un onglet en arrière-plan : onglet fermé.
    const fond = await (await fetch(`http://127.0.0.1:9339/json/new?about:blank`, { method: 'PUT' })).json();
    await attendre(async () => (await V.majOnglets(), V.onglets().onglets.find(o => o.suivi)?.id === fond.id));
    await V.nav({ action: 'onglet', id: premier?.id });
    await attendre(async () => (await V.majOnglets(), V.onglets().onglets.find(o => o.suivi)?.id === premier?.id));
    const w3 = new WebSocket(fond.webSocketDebuggerUrl); await new Promise(r => { w3.onopen = r; });
    w3.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: `http://localhost:${P}/fond` } }));
    const ferme = await attendre(async () => (await V.majOnglets(), !V.onglets().onglets.some(o => o.id === fond.id)));
    vrai(!!ferme, 'site interdit dans un onglet en arrière-plan : onglet fermé');
    // Main à l’utilisateur : il ouvre le site « interdit » (ici localhost) ; en rendant la main, la page est retirée à l'agent.
    V.prendreMain(true);
    await V.nav({ action: 'onglet', id: premier?.id }); await attendre(async () => (await V.majOnglets(), V.onglets().onglets.find(o => o.suivi)?.id === premier?.id));
    await V.nav({ action: 'aller', url: `http://localhost:${P}/paiement` });
    const libre = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi && /localhost:\d+\/paiement/.test(o.url))));
    vrai(!!libre, 'main à l’utilisateur : le site interdit à l’agent s’ouvre pour lui', JSON.stringify(V.onglets()));
    V.prendreMain(false);
    const range = await attendre(async () => (await V.majOnglets(true), V.onglets().onglets.find(o => o.suivi && /^data:text\/html/.test(o.url))));
    const eP = await V.voir('a').catch(e => e);
    vrai(!!range && (eP.ok || eP.code === 403), 'main rendue : la page est remplacée par « bloqué », l’agent ne la voit pas', JSON.stringify(V.onglets()));
    r = await V.nav({ action: 'fermer', id: cree.id });
    const o7 = await attendre(async () => (await V.majOnglets(), !V.onglets().onglets.some(o => o.id === cree.id)));
    vrai(r.code === 200 && !!o7, 'fermer un onglet');
    try { w2.close(); w3.close(); } catch {}
    srv.close();
    ws.close();
    V.fermer(V.active().id);
    await new Promise(r => setTimeout(r, 800));
    let mort = false; try { await fetch('http://127.0.0.1:9339/json/version'); } catch { mort = true; }
    vrai(mort, 'ARRÊT : le navigateur de session n’existe plus');
    req.emit('close');
  }
} finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
