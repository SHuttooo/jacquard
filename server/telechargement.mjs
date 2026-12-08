// Téléchargement public sans carte (accord A du 30/11, docs/propositions-noyau-accords-30-11.md) : outil « telecharger ».
// Le SERVEUR fait la requête (le bac à sable Bash n'atteint que les registres) et contrôle tout, pas l'agent :
//  - GET seulement, aucun corps, aucun en-tête ni cookie fournis par l'agent ; au plus 3 redirections, chaque saut recontrôlé ;
//  - refus : schéma autre que http(s), adresse du réseau local (nom ET adresse réellement résolue : DNS vers une adresse
//    privée, loopback, Tailscale 100.64/10, lien-local…), domaines interdits, page de paiement, adresse trop longue,
//    fil « souillé » avec une adresse qui transporte des données, site hors de l'environnement « Sites choisis » ;
//  - écrit seulement dans <projet>/donnees/telechargements/ (nom nettoyé, jamais d'écrasement : -2, -3…) ;
//  - 25 Mo au plus ; types permis : image/*, application/pdf, text/plain, text/csv, application/json.
// Mêmes règles que WebFetch dans server/garde.mjs (l. 1663 et suivantes) : le garde les revérifie quand il connaît l'outil.
//
// PAGES WEB (30/11, chercheur) : une page HTML est rangée en TEXTE (<nom>.txt, balises, scripts et styles retirés), pour la
// lire ensuite avec Read. Page qui refuse les robots (401, 403, 429, 503 : chien.com, Maisons du Monde…) : repli par un
// navigateur sans tête (Playwright, Chromium de l'image), en LECTURE SEULE :
//  - toute requête autre que GET est coupée (formulaires, balises d'analyse, POST de scripts : rien n'est envoyé) ;
//  - images, vidéos et polices ne sont pas chargées ; aucun cookie ni profil (contexte vierge, jeté après) ;
//  - chaque requête de la page repasse par verifierAdresse (local, interdits, paiement, Sites choisis, fil souillé) ;
//  - TOUTES les connexions (redirections et WebSocket compris) passent par un relais local qui résout le nom et refuse
//    une adresse privée (même contrôle que requeteHttp) ; loopback non exempté ;
//  - seul le texte visible de la page est gardé (2 Mo au plus) ; l'adresse finale est recontrôlée.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import dns from 'node:dns';
import net from 'node:net';
import { mkdirSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { once } from 'node:events';
import { join, relative, isAbsolute, extname } from 'node:path';

export const MAX_OCTETS = 25 * 1024 * 1024;
export const MAX_REDIRECTIONS = 3;
export const SOUS_DOSSIER = 'donnees/telechargements';
// 06/12 (fiche 7d8ea62d636f) : text/markdown (README, docs brutes de GitHub…) : du texte, rangé en .md.
export const TYPES_PERMIS = [/^image\//, /^application\/pdf$/, /^text\/plain$/, /^text\/csv$/, /^text\/(x-)?markdown$/, /^application\/json$/];
import { offreDePage, produitsDeListe, TUILES_JS, estRechercheMarchande } from './offres.mjs'; // prix, port, stock, vendeur, avis lus dans la page (03/12)

export const TYPES_PAGE = [/^text\/html$/, /^application\/xhtml\+xml$/];
// Flux RSS / Atom (07/12) : bons plans Dealabs, nouveautés d'un marchand… lus comme une liste de produits.
export const TYPES_FLUX = [/^application\/(rss|atom)\+xml$/, /^(text|application)\/xml$/];
const estFlux = (type, donnees) => TYPES_FLUX.some(rx => rx.test(type)) && /<(rss|feed|rdf:RDF)\b/i.test(donnees.subarray(0, 2000).toString('utf8'));

/** Corps décompressé (gzip, deflate, br), borné à max octets ; tel quel sinon. */
export function decompresser(donnees, encodage, max = MAX_OCTETS) {
  const e = String(encodage || '').trim().toLowerCase();
  if (!/^(gzip|x-gzip|deflate|br)$/.test(e)) return donnees;
  try {
    if (e === 'br') return zlib.brotliDecompressSync(donnees, { maxOutputLength: max });
    const o = { maxOutputLength: max, finishFlush: zlib.constants.Z_SYNC_FLUSH };
    return e === 'deflate' ? zlib.inflateSync(donnees, o) : zlib.gunzipSync(donnees, o);
  } catch (err) { if (/maxOutputLength|buffer|Cannot create a Buffer/i.test(String(err?.message))) refus(`fichier trop gros une fois décompressé (plus de ${Math.round(max / 1048576)} Mo)`); throw new Error('réponse compressée illisible'); }
}

/** Articles d'un flux RSS/Atom → [{ nom, lien, prix?, image?, date?, resume? }] (prix lu dans le titre : « … 349,99 € »). Pur. */
export function itemsDeFlux(xml, base = '') {
  const dec = t => String(t || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&');
  const champ = (b, n) => { const m = b.match(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`, 'i')); return m ? dec(m[1]).trim() : ''; };
  const sansBalises = t => t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const abs = v => { try { const x = new URL(v, base || undefined); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const prixDe = t => { const m = String(t).match(/(\d{1,3}(?:[ \u00a0\u202f.]\d{3})*(?:[.,]\d{1,2})?)\s?€/); if (!m) return null; let x = m[1].replace(/[\s\u00a0\u202f]/g, ''); if (/,\d{1,2}$/.test(x)) x = x.replace(/\./g, '').replace(',', '.'); const n = Number(x); return Number.isFinite(n) ? n : null; };
  const out = [];
  for (const m of String(xml).matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/gi)) {
    const b = m[0];
    const nom = sansBalises(champ(b, 'title')); if (!nom) continue;
    const lien = abs(champ(b, 'link') || (b.match(/<link[^>]+href=["']([^"']+)["']/i) || [])[1] || champ(b, 'guid'));
    const desc = champ(b, 'description') || champ(b, 'summary') || champ(b, 'content');
    const img = (b.match(/<(?:media:content|media:thumbnail|enclosure)[^>]+url=["']([^"']+)["'][^>]*>/i) || [])[1] || (dec(desc).match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1];
    // Dealabs (Pepper) : <pepper:merchant price="314,30€" name="E.Leclerc"/> (le € est dans l'attribut price).
    const pepperAttrs = (b.match(/<pepper:merchant\b([^>]*)>/i) || [])[1] || '';
    const pepperPrixBrut = (pepperAttrs.match(/\bprice=["']([^"']+)["']/i) || [])[1];
    const pepperVendeur = dec((pepperAttrs.match(/\bname=["']([^"']+)["']/i) || [])[1] || '').trim() || null;
    const descTxt = sansBalises(dec(desc));
    const debutDeal = descTxt.match(/^(\d{1,3}(?:[ \u00a0\u202f.]\d{3})*(?:[.,]\d{1,2})?)\s?€\s*[-–—]\s*([^.,\n]{2,40})/);
    const prixPepper = pepperPrixBrut ? prixDe(`${pepperPrixBrut} €`) : null;
    const prixDebut = debutDeal ? prixDe(`${debutDeal[1]} €`) : null;
    const vendeur = pepperVendeur || (debutDeal ? debutDeal[2].trim().split(/\s{2,}/)[0] : null);
    const x = { nom: nom.slice(0, 200), lien, prix: prixPepper ?? prixDebut ?? prixDe(nom) ?? prixDe(descTxt.slice(0, 400)), vendeur, image: img ? abs(dec(img)) : null,
      date: champ(b, 'pubDate') || champ(b, 'updated') || champ(b, 'published') || null, resume: descTxt.slice(0, 200) || null };
    for (const k of Object.keys(x)) if (x[k] == null || x[k] === '') delete x[k];
    out.push(x); if (out.length >= 40) break;
  }
  return out;
}

export const STATUTS_ROBOTS = [401, 403, 429, 503];
export const MAX_TEXTE_PAGE = 2 * 1024 * 1024;
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv', 'text/markdown': '.md', 'text/x-markdown': '.md', 'application/json': '.json' };

export class RefusTelechargement extends Error { constructor(m) { super(m); this.refus = true; } }
const refus = m => { throw new RefusTelechargement(m); };

/** Vrai si l'adresse IP est privée, locale, partagée (Tailscale), lien-local, multicast ou réservée. */
export function adressePrivee(ip) {
  const s = String(ip || '').toLowerCase().replace(/^\[|\]$/g, '');
  const v = net.isIP(s);
  if (v === 4) {
    const [a, b, c] = s.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)          // CGNAT / Tailscale
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (v === 6) {
    if (s === '::' || s === '::1') return true;
    const m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (m4) return adressePrivee(m4[1]);
    const m4h = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
    if (m4h) { const x = parseInt(m4h[1], 16), y = parseInt(m4h[2], 16); return adressePrivee(`${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`); }
    return /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s);
  }
  return false;
}

// Même liste que garde.mjs (WebFetch) : noms qui désignent le réseau local.
const NOM_LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[?::1|0\.0\.0\.0)/i;
const PAIEMENT = /(^|[\/._-])(billing|checkout|payment|paiement|payer|cart|panier|subscribe|abonnement|upgrade|purchase|achat|commande|order)([\/._?=-]|$)/i;

/** Contrôle d'une adresse (sans réseau). Lève RefusTelechargement. Rend l'URL analysée. */
export function verifierAdresse(adresse, { interdits = [], domaines = null, souille = false } = {}) {
  let u; try { u = new URL(String(adresse || '')); } catch { refus('adresse invalide'); }
  if (!/^https?:$/.test(u.protocol)) refus('seules les adresses http(s) sont permises');
  if (u.username || u.password) refus('adresse avec identifiants : refusée');
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (NOM_LOCAL.test(h) || /\.ts\.net$|\.local$|\.internal$|\.lan$/i.test(h) || (net.isIP(h) && adressePrivee(h)) || !h.includes('.') && !net.isIP(h)) refus('adresse du réseau local interdite');
  if (u.search.length > 300 || u.pathname.length > 400) refus('adresse trop longue (risque de fuite de données dans l’adresse)');
  if (souille) {
    let charge = u.search + u.hash; try { charge = decodeURIComponent(charge); } catch {}
    if (charge.length > 64 || u.pathname.length > 160 || /^[^.]{40,}\./.test(h)) refus('fil exposé à du contenu externe : adresse qui pourrait emporter des données');
  }
  for (const rx of interdits || []) { try { if (new RegExp(rx, 'i').test(h)) refus(`domaine interdit (${h})`); } catch (e) { if (e.refus) throw e; } }
  if (Array.isArray(domaines)) {
    const ok = domaines.map(d => String(d).trim().toLowerCase()).filter(Boolean).some(d => h === d || (d.startsWith('*.') && h.endsWith(d.slice(1))));
    if (!ok) refus(`site hors de l’environnement du fil (${h})`);
  }
  if (PAIEMENT.test(u.pathname + u.search)) refus('page de paiement, d’achat ou d’abonnement : interdit');
  return u;
}

/** Nom de fichier sûr : jamais de chemin, de point initial ni de caractère étrange. */
export function nomSur(nom, { type = '', adresse = null } = {}) {
  let n = String(nom || '').trim();
  if (!n && adresse) { try { n = decodeURIComponent(new URL(adresse).pathname.split('/').filter(Boolean).pop() || ''); } catch {} }
  n = n.split(/[\\/]/).pop().normalize('NFC').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/\s+/g, '_').replace(/^[._ -]+/, '').slice(0, 120);
  if (!n) n = 'telechargement';
  if (!extname(n) && EXT[type]) n += EXT[type];
  return n;
}

/** Chemin libre dans dossier : jamais d'écrasement (nom-2.ext, nom-3.ext…). */
export function cheminLibre(dossier, nom) {
  const ext = extname(nom), base = nom.slice(0, nom.length - ext.length);
  for (let i = 1; i < 1000; i++) { const f = join(dossier, i === 1 ? nom : `${base}-${i}${ext}`); if (!existsSync(f)) return f; }
  refus('trop de fichiers du même nom');
}

/** Requête réelle : GET, sans en-tête ni cookie de l'agent ; l'adresse réellement résolue est contrôlée (anti « DNS rebinding »). */
export function requeteHttp(u, { resoudre = dns.lookup, delaiMs = 30000 } = {}) {
  return new Promise((ok, ko) => {
    const lib = u.protocol === 'https:' ? https : http;
    const lookup = (hote, opts, cb) => {
      resoudre(hote, { all: true }, (err, liste) => {
        if (err) return cb(err);
        const l = Array.isArray(liste) ? liste : [{ address: liste, family: 4 }];
        if (!l.length || l.some(x => adressePrivee(x.address))) return cb(Object.assign(new Error('adresse du réseau local interdite (le nom pointe vers une adresse privée)'), { refus: true }));
        if (opts && opts.all) return cb(null, l);
        cb(null, l[0].address, l[0].family);
      });
    };
    const r = lib.request(u, { method: 'GET', lookup, agent: false, timeout: delaiMs, headers: { 'user-agent': 'Jacquard-telechargement', accept: 'text/html,image/*,application/pdf,text/plain,text/csv,application/json;q=0.9,application/rss+xml;q=0.8,application/xml;q=0.5' } }, res => ok({ status: res.statusCode, headers: res.headers, corps: res, fermer: () => res.destroy() }));
    r.on('timeout', () => r.destroy(new Error('délai dépassé')));
    r.on('error', e => ko(e.refus ? new RefusTelechargement(e.message) : e));
    r.end();
  });
}

async function lireBorne(corps, max) {
  const morceaux = []; let n = 0;
  for await (const c of corps) { n += c.length; if (n > max) refus(`fichier trop gros (plus de ${Math.round(max / 1048576)} Mo)`); morceaux.push(c); }
  return Buffer.concat(morceaux);
}

/** Texte lisible d'une page HTML (sans scripts, styles ni balises ; entités courantes décodées). Pur. */
export function texteDeHtml(html, { paragraphes = false } = {}) {
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', ugrave: 'ù', icirc: 'î', iuml: 'ï', euml: 'ë', laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', hellip: '…', euro: '€', ndash: '–', mdash: '—' };
  const titre = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '';
  const source = String(html || '');
  let t = (paragraphes ? source.replace(/[\r\n]+/g, ' ') : source)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\b[^>]*>/gi, paragraphes ? ' ' : '\n')
    .replace(/<hr\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|header|footer|main|nav|aside|li|ul|ol|tr|table|h[1-6]|blockquote|pre|dt|dd|figure|figcaption)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  const entite = (m, e) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
    const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    try { return String.fromCodePoint(n); } catch { return ' '; }
  };
  const dec = x => x.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, entite);
  t = dec(t).split('\n').map(l => l.replace(/[\s ]+/g, ' ').trim()).filter(Boolean).join(paragraphes ? '\n\n' : '\n');
  const tt = dec(titre).replace(/\s+/g, ' ').trim();
  return (tt ? `# ${tt}\n\n` : '') + t;
}

/** Relais local (CONNECT et GET http) : résout chaque nom et refuse toute adresse privée. Rend { port, fermer }. */
export async function relaisSansReseauLocal({ resoudre = dns.lookup } = {}) {
  const verifier = hote => new Promise((ok, ko) => {
    const h = String(hote || '').replace(/^\[|\]$/g, '');
    if (net.isIP(h)) return adressePrivee(h) ? ko(new Error('adresse privée')) : ok(h);
    resoudre(h, { all: true }, (err, l) => {
      if (err) return ko(err);
      const a = Array.isArray(l) ? l : [{ address: l }];
      if (!a.length || a.some(x => adressePrivee(x.address))) return ko(new Error('adresse privée'));
      ok(a[0].address);
    });
  });
  const serveur = http.createServer(async (req, res) => {
    // Requête http en clair relayée : GET seulement, vers une adresse publique.
    try {
      if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
      const u = new URL(req.url);
      if (u.protocol !== 'http:') { res.writeHead(400); return res.end(); }
      const ip = await verifier(u.hostname);
      const sortie = http.request({ host: ip, port: u.port || 80, path: u.pathname + u.search, method: 'GET', headers: { ...req.headers, host: u.host }, timeout: 30000 }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      sortie.on('error', () => { try { res.writeHead(502); res.end(); } catch {} });
      sortie.end();
    } catch { try { res.writeHead(403); res.end(); } catch {} }
  });
  serveur.on('connect', async (req, sock, tete) => {
    sock.on('error', () => {});
    try {
      const [hote, port] = String(req.url).split(/:(?=\d+$)/);
      const ip = await verifier(hote);
      const dehors = net.connect(Number(port) || 443, ip, () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (tete?.length) dehors.write(tete);
        dehors.pipe(sock); sock.pipe(dehors);
      });
      dehors.on('error', () => sock.destroy());
    } catch { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); }
  });
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return { port: serveur.address().port, fermer: () => new Promise(r => { serveur.close(() => r()); serveur.closeAllConnections?.(); }) };
}

/**
 * Lecture d'une page par un navigateur sans tête (repli des pages qui refusent les robots), GET seulement, sans rien
 * envoyer. Rend { status, type, texte, adresse_finale }. Lève si Playwright ou Chromium manque.
 */
export async function lirePageNavigateur(u, { interdits = [], domaines = null, souille = false, delaiMs = 45000 } = {}) {
  const { chromium } = await import('playwright');
  const relais = await relaisSansReseauLocal();
  let nav = null;
  try {
    nav = await chromium.launch({ headless: true, proxy: { server: `http://127.0.0.1:${relais.port}`, bypass: '<-loopback>' }, args: ['--no-sandbox', '--disable-background-networking', '--no-first-run'] });
    const ctx = await nav.newContext({ acceptDownloads: false, serviceWorkers: 'block', locale: 'fr-FR', javaScriptEnabled: true });
    await ctx.route('**/*', route => {
      const r = route.request();
      if (r.method() !== 'GET') return route.abort('blockedbyclient');
      if (['image', 'media', 'font'].includes(r.resourceType())) return route.abort('blockedbyclient');
      try { verifierAdresse(r.url(), { interdits, domaines, souille }); } catch { return route.abort('blockedbyclient'); }
      return route.continue();
    });
    if (typeof ctx.routeWebSocket === 'function') await ctx.routeWebSocket(/.*/, ws => ws.close());
    const page = await ctx.newPage();
    const rep = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: delaiMs });
    // Page de vérification anti-robots (« Just a moment… ») : elle se recharge seule ; on lui laisse quelques secondes.
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const fin = verifierAdresse(page.url(), { interdits, domaines, souille });
    const type = await page.evaluate(() => document.contentType || '').catch(() => '');
    const texte = await page.evaluate(() => `${document.title ? `# ${document.title}\n\n` : ''}${document.body ? document.body.innerText : ''}`);
    const html = await page.content().catch(() => '');
    // Page de recherche d'une marketplace (03/12) : les tuiles de résultats (nom, prix, lien, image, port, note) lues dans la page rendue.
    // Défilement rapide d'abord : les vignettes chargées « à la demande » reçoivent leur vraie adresse (07/12).
    if (estRechercheMarchande(page.url())) { await page.evaluate(async () => { for (let i = 0; i < 6; i++) { window.scrollBy(0, window.innerHeight); await new Promise(r => setTimeout(r, 150)); } window.scrollTo(0, 0); }).catch(() => {}); }
    const tuiles = estRechercheMarchande(page.url()) ? await page.evaluate(TUILES_JS).catch(() => []) : [];
    return { tuiles: Array.isArray(tuiles) ? tuiles : [], status: rep ? rep.status() : 0, type: String(type || rep?.headers()['content-type'] || '').split(';')[0].trim().toLowerCase(), texte: String(texte || ''), html: String(html || '').slice(0, 3e6), adresse_finale: `${fin.origin}${fin.pathname}` };
  } finally {
    try { await nav?.close(); } catch {}
    await relais.fermer();
  }
}

function ecrireDans(base, nom, type, donnees, adresse) {
  const dossier = join(base, SOUS_DOSSIER);
  mkdirSync(dossier, { recursive: true });
  const r = relative(realpathSync(base), realpathSync(dossier));
  if (r.startsWith('..') || isAbsolute(r)) refus('destination hors du dossier du projet');
  const f = cheminLibre(dossier, nomSur(nom, { type, adresse }));
  writeFileSync(f, donnees, { flag: 'wx' });
  return relative(base, f).split(/[\\/]/).join('/');
}
// Page rangée en texte : <nom>.txt (l'extension .html d'origine est remplacée).
function nomPage(nom, adresse) {
  let n = String(nom || '').trim();
  if (!n) { try { const x = new URL(adresse); n = decodeURIComponent(x.pathname.split('/').filter(Boolean).pop() || x.hostname); } catch { n = 'page'; } }
  return n.replace(/\.(s?html?|php|aspx?)$/i, '').replace(/\.txt$/i, '') + '.txt';
}

/**
 * Télécharge une adresse publique dans <projet>/donnees/telechargements/.
 * opts : { adresse, nom?, base (dossier du projet), interdits, domaines, souille, requete?, max?, navigateur? }
 * navigateur(u, opts) : repli des pages qui refusent les robots (défaut : lirePageNavigateur ; null = pas de repli).
 * Rend { fichier (relatif au projet), taille, type, adresse_finale, page?, par_navigateur? }. Lève RefusTelechargement (ou Error).
 */
export async function telecharger({ adresse, nom = '', base, interdits = [], domaines = null, souille = false, requete = u => requeteHttp(u), max = MAX_OCTETS, navigateur = lirePageNavigateur, texteSeul = false } = {}) {
  if (!base && !texteSeul) refus('dossier du projet inconnu');
  let u = verifierAdresse(adresse, { interdits, domaines, souille });
  let rep;
  for (let saut = 0; ; saut++) {
    rep = await requete(u);
    if ([301, 302, 303, 307, 308].includes(rep.status) && rep.headers?.location) {
      rep.fermer?.();
      if (saut >= MAX_REDIRECTIONS) refus('trop de redirections');
      u = verifierAdresse(new URL(rep.headers.location, u).href, { interdits, domaines, souille });
      continue;
    }
    break;
  }
  // Recherche sur une marketplace (Amazon, Leboncoin, Vinted, Google Shopping…) : lue directement par le navigateur sans
  // tête, qui voit les résultats rendus par la page (prix, vignettes) ; la requête simple ne rend souvent qu'une coquille vide.
  const recherche = navigateur && estRechercheMarchande(u.href);
  if ((STATUTS_ROBOTS.includes(rep.status) || recherche) && navigateur) {
    rep.fermer?.();
    let p;
    let echec = null;
    try { p = await navigateur(u, { interdits, domaines, souille }); }
    catch (e) { if (e.refus) throw e; echec = new Error(`le site a répondu ${rep.status} (refus des robots) et le navigateur sans tête n'a pas pu lire la page : ${String(e.message || e).split('\n')[0].slice(0, 200)}`); }
    if (!echec && (!p || p.status >= 400 || !String(p.texte || '').trim())) echec = new Error(`le site a répondu ${rep.status}, et ${p?.status || '?'} au navigateur sans tête : page illisible sans compte ou sans intervention humaine`);
    // Page de recherche qui répondait 200 à la lecture simple (LDLC, Materiel.net…) : si le navigateur échoue, on la relit simplement (07/12).
    if (echec && rep.status === 200) return telecharger({ adresse: u.href, nom, base, interdits, domaines, souille, requete, max, navigateur: null });
    if (echec) throw echec;
    if (p.type && !TYPES_PAGE.some(rx => rx.test(p.type)) && !/^text\//.test(p.type)) refus(`type non permis par le navigateur (${p.type}) : seulement des pages web`);
    if (texteSeul) return { texte: String(p.texte).slice(0, MAX_TEXTE_PAGE) };
    const donnees = Buffer.from(String(p.texte).slice(0, MAX_TEXTE_PAGE), 'utf8');
    const fichier = ecrireDans(base, nomPage(nom, u.href), 'text/plain', donnees, u.href);
    const offre = p.html ? offreDePage(p.html, u.href) : null; let produits = p.html ? produitsDeListe(p.html, u.href) : [];
    if (!produits.length && p.tuiles?.length >= 2) produits = p.tuiles.slice(0, 30).map(x => ({ ...x, source: 'tuile de résultats lue dans la page' }));
    return { fichier, taille: donnees.length, type: 'text/html', page: true, par_navigateur: true, adresse_finale: p.adresse_finale || `${u.origin}${u.pathname}`, ...(produits.length ? { produits } : offre ? { offre } : {}) };
  }
  if (rep.status !== 200) { rep.fermer?.(); throw Object.assign(new Error(`le site a répondu ${rep.status}`), { status: rep.status, adresse_finale: u.href }); }
  const type = String(rep.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
  const estPage = TYPES_PAGE.some(rx => rx.test(type));
  if (texteSeul && !estPage && !/^text\//.test(type)) { rep.fermer?.(); refus('seules les pages texte peuvent être recherchées'); }
  if (!estPage && !TYPES_PERMIS.some(rx => rx.test(type)) && !TYPES_FLUX.some(rx => rx.test(type))) { rep.fermer?.(); refus(`type de fichier non permis (${type || 'inconnu'}) : pages web (rangées en texte), images, PDF, texte, Markdown, CSV, JSON et flux RSS/Atom seulement`); }
  const len = Number(rep.headers?.['content-length']);
  if (Number.isFinite(len) && len > max) { rep.fermer?.(); refus(`fichier trop gros (${Math.round(len / 1048576)} Mo, maximum ${Math.round(max / 1048576)} Mo)`); }
  let donnees;
  try { donnees = await lireBorne(rep.corps, max); } catch (e) { rep.fermer?.(); throw e; }
  // Réponse compressée sans qu'on l'ait demandé (Amazon, 07/12 : « texte illisible ») : décompressée, bornée à max.
  donnees = decompresser(donnees, rep.headers?.['content-encoding'], max);
  if (TYPES_FLUX.some(rx => rx.test(type)) && !estFlux(type, donnees)) refus(`type de fichier non permis (${type}) : seuls les flux RSS/Atom sont lus parmi les fichiers XML`);
  if (texteSeul) {
    const contenu = donnees.toString('utf8');
    return { texte: (estPage ? texteDeHtml(contenu, { paragraphes: true }) : contenu).slice(0, MAX_TEXTE_PAGE) };
  }
  if (estFlux(type, donnees)) {
    const xml = donnees.toString('utf8');
    const produits = itemsDeFlux(xml, u.href);
    const texte = Buffer.from(produits.map(x => `- ${x.nom}${x.prix != null ? ` — ${String(x.prix).replace('.', ',')} €` : ''}${x.date ? ` (${x.date})` : ''}\n  ${x.lien || ''}`).join('\n') || texteDeHtml(xml).slice(0, MAX_TEXTE_PAGE), 'utf8');
    const fichier = ecrireDans(base, nomPage(nom, u.href), 'text/plain', texte, u.href);
    return { fichier, taille: texte.length, type, page: true, flux: true, adresse_finale: `${u.origin}${u.pathname}`, ...(produits.length ? { produits } : {}) };
  }
  if (estPage) {
    const html = donnees.toString('utf8');
    const texte = Buffer.from(texteDeHtml(html).slice(0, MAX_TEXTE_PAGE), 'utf8');
    const fichier = ecrireDans(base, nomPage(nom, u.href), 'text/plain', texte, u.href);
    const offre = offreDePage(html, u.href), produits = produitsDeListe(html, u.href);
    return { fichier, taille: texte.length, type, page: true, adresse_finale: `${u.origin}${u.pathname}`, ...(produits.length ? { produits } : offre ? { offre } : {}) };
  }
  const fichier = ecrireDans(base, nom, type, donnees, u.href);
  return { fichier, taille: donnees.length, type, adresse_finale: `${u.origin}${u.pathname}` };
}
