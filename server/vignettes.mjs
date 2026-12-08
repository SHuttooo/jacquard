// Vignettes des composants de chat (02/12, web/composants-chat.js) : petite image d'un produit ou d'un lien.
// GET /api/vignette?u=<adresse> : si l'adresse est une image, Jacquard la récupère ; si c'est une page, il y cherche
// l'image principale (og:image, twitter:image, image Amazon…) puis la récupère. Le navigateur de l’utilisateur ne contacte
// donc aucun site tiers (ni pistage, ni blocage « hotlink »), et le résultat est gardé en cache sur le disque.
// Sûreté (le serveur va chercher une adresse écrite par un modèle) :
//  - http(s) seulement, ports 80/443, aucune adresse privée, locale, link-local, Tailscale (100.64/10) ni du NAS
//    (IPv4 et IPv6, y compris IPv4 cachée dans une IPv6) : vérifié à chaque requête et à chaque redirection
//    (suivies à la main, 3 au plus) ;
//  - pas de DNS rebinding (03/12) : la connexion part vers l'IP vérifiée elle-même. La résolution DNS se fait dans
//    l'option « lookup » de la requête, qui refuse toute réponse non publique : aucun écart entre vérifier et se connecter ;
//  - pas de cookies ni d'identifiants envoyés, délai 6 s, page lue sur 800 Ko au plus, image 3 Mo au plus ;
//  - seulement png, jpeg, webp, gif, avif (pas de SVG, qui peut contenir du script), servie avec nosniff et une CSP vide.
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

const TYPES_OK = /^image\/(png|jpe?g|webp|gif|avif)$/i;
const MAX_PAGE = 800 * 1024, MAX_IMAGE = 3 * 1024 * 1024, DELAI = 6000, ECHEC_TTL = 24 * 3600 * 1000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/** Les 8 groupes de 16 bits d'une IPv6 (forme pointée finale acceptée), ou null. */
function groupesIPv6(x) {
  let s = String(x).replace(/^\[|\]$/g, '').split('%')[0];
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) { const o = m[2].split('.').map(Number); if (o.some(n => n > 255)) return null; s = m[1] + ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16); }
  const [gauche, droite] = s.split('::');
  const a = gauche ? gauche.split(':') : [], b = droite !== undefined && droite ? droite.split(':') : [];
  const manque = s.includes('::') ? 8 - a.length - b.length : 0;
  const t = [...a, ...Array(Math.max(0, manque)).fill('0'), ...b];
  if (t.length !== 8 || t.some(h => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  return t.map(h => parseInt(h, 16));
}

/** Vrai si l'IP est publique (ni privée, ni locale, ni réservée, ni CGNAT/Tailscale). */
export function ipPublique(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;      // CGNAT, Tailscale
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    if ((a === 198 && b === 51) || (a === 203 && b === 0)) return false;   // documentation (TEST-NET-2/3)
    return true;
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x === '::' || x === '::1') return false;
    const v4 = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (v4) return ipPublique(v4[1]);
    // IPv4 cachée dans une IPv6 sous forme HEXADÉCIMALE (02/12, revue anti-SSRF) : l'analyseur d'URL écrit
    // [::ffff:127.0.0.1] en [::ffff:7f00:1] et [::127.0.0.1] en [::7f00:1]. On décode les 8 groupes : ::ffff:a.b.c.d
    // (mappée), ::a.b.c.d (compatible) et ::ffff:0:a.b.c.d (traduite) sont jugées comme l'IPv4 qu'elles portent.
    const g = groupesIPv6(x);
    if (!g) return false;
    if (g.slice(0, 5).every(n => n === 0) && (g[5] === 0xffff || g[5] === 0)) return ipPublique(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    if (g.slice(0, 4).every(n => n === 0) && g[4] === 0xffff && g[5] === 0) return ipPublique(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    const ipv4De = (h, l) => `${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`;
    if ((g[0] & 0xfe00) === 0xfc00) return false;                          // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return false;   // fe80::/10 link-local, fec0::/10 site-local
    if (g[0] >= 0xff00) return false;                                       // multicast
    if (g[0] === 0x64 && g[1] === 0xff9b) return false;                     // NAT64 (64:ff9b::/96 et 64:ff9b:1::/48)
    if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] === 0)) return false;   // documentation, Teredo (IPv4 cachée)
    if (g[0] === 0x2001 && g[1] < 0x200) return false;                      // 2001::/23 réservé IETF
    if (g[0] === 0x0100 && g.slice(1, 4).every(n => n === 0)) return false; // 100::/64 rejet
    if (g[0] === 0x2002) return ipPublique(ipv4De(g[1], g[2]));                  // 6to4 : IPv4 portée
    if (g.slice(0, 6).every(n => n === 0)) return false;                    // reste de ::/96 (anciennes formes)
    if (g[0] < 0x2000 || g[0] > 0x3fff) return false;                       // hors unicast global 2000::/3
    return true;
  }
  return false;
}

/** Adresse acceptable (forme) : http(s), port standard, pas d'identifiants, pas de nom local. */
export function adresseValide(u) {
  let x; try { x = new URL(String(u)); } catch { return null; }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password) return null;
  if (x.port && !['80', '443'].includes(x.port)) return null;
  const h = x.hostname.replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !net.isIP(h)) return null;
  if (/(^|\.)(local|lan|internal|home|localhost|ts\.net)$/i.test(h)) return null;
  return x;
}

// Ordre des candidats (07/12, « les images étaient toutes les mêmes ») : la photo du PRODUIT d'abord (JSON-LD Product,
// image Amazon, microdonnée itemprop=image), puis seulement l'image de partage (og:image, twitter:image) : sur un
// comparateur ou un agrégateur (GPU PRIX…), l'og:image est une bannière du site, la même pour toutes les fiches.
const JSONLD_RE = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
const decodeEntites = s => String(s || '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
function imagesJsonLd(h) {
  const out = []; let m; JSONLD_RE.lastIndex = 0;
  while ((m = JSONLD_RE.exec(h)) && out.length < 6) {
    const brut = m[1].trim().replace(/^<!--|-->$/g, '');
    let j; try { j = JSON.parse(brut); } catch { try { j = JSON.parse(decodeEntites(brut)); } catch { continue; } }
    const pile = [j];
    for (let n = 0; pile.length && n < 300; n++) {
      const x = pile.pop();
      if (Array.isArray(x)) { pile.push(...x); continue; }
      if (!x || typeof x !== 'object') continue;
      const t = [].concat(x['@type'] || []).map(String);
      if (t.some(v => /^(Product|ProductGroup|IndividualProduct)$/.test(v)) && x.image) {
        for (const i of [].concat(x.image)) { const u = typeof i === 'string' ? i : i?.url || i?.contentUrl; if (u) out.push(String(u)); }
      }
      if (x['@graph']) pile.push(x['@graph']);
      if (x.mainEntity) pile.push(x.mainEntity);
    }
  }
  return out;
}

/** Images candidates d'une page HTML, de la plus sûre à la moins sûre : [{ url, origine }] (adresses absolues). */
export function imagesDePage(html, base) {
  const h = String(html);
  const meta = (attr, val) => {
    const re = new RegExp(`<meta[^>]+${attr}\\s*=\\s*["']${val}["'][^>]*>`, 'i'); const m = h.match(re); if (!m) return null;
    return m[0].match(/content\s*=\s*["']([^"']+)["']/i)?.[1] || null;
  };
  const srcsetMax = v => String(v || '').split(',').map(x => x.trim().split(/\s+/)[0]).filter(u => u && !/^data:/i.test(u)).pop() || null;
  const imgItemprop = h.match(/<img\b[^>]+itemprop\s*=\s*["']image["'][^>]*>/i)?.[0] || '';
  const attrImg = (tag, noms) => { for (const a of noms) { const v = tag.match(new RegExp(`\\b${a}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1]; if (v && !/^data:/i.test(v)) return a.includes('srcset') ? srcsetMax(v) : v; } return null; };
  // Galeries / lazy-load marchands (LDLC, Materiel.net, Prestashop, Magento…) : data-zoom-image, data-src sur CDN produits, preload LCP.
  const preloadImg = h.match(/<link\b[^>]+rel\s*=\s*["']preload["'][^>]+as\s*=\s*["']image["'][^>]*>/i)?.[0]
    || h.match(/<link\b[^>]+as\s*=\s*["']image["'][^>]+rel\s*=\s*["']preload["'][^>]*>/i)?.[0] || '';
  const zoomProduit = h.match(/<(?:img|a|source)\b[^>]+(?:data-zoom-image|data-large-image|data-full-image|data-hires)\s*=\s*["']([^"']+)["']/i)?.[1] || null;
  const lazyProduit = h.match(/<img\b[^>]+(?:data-src|data-lazy-src|data-original)\s*=\s*["'](https?:\/\/[^"']+\/(?:products?|produits?|media)\/[^"']+\.(?:jpe?g|png|webp|avif)[^"']*)["']/i)?.[1]
    || h.match(/<img\b[^>]+src\s*=\s*["'](https?:\/\/media\.(?:ldlc\.com|materiel\.net)\/[^"']+\/products\/[^"']+\.(?:jpe?g|png|webp|avif)[^"']*)["']/i)?.[1]
    || null;
  const cands = [
    ...imagesJsonLd(h).map(u => [u, 'produit']),
    [h.match(/data-old-hires=["'](https?:[^"']+)["']/i)?.[1], 'produit'],                       // Amazon
    [h.match(/"hiRes"\s*:\s*"(https?:[^"]+)"/)?.[1], 'produit'], [h.match(/"large"\s*:\s*"(https?:[^"]+\.jpg)"/)?.[1], 'produit'],
    [h.match(/<img[^>]+id=["']landingImage["'][^>]*src=["'](https?:[^"']+)["']/i)?.[1], 'produit'],
    [zoomProduit, 'produit'],
    [attrImg(imgItemprop, ['data-zoom-image', 'data-src', 'data-lazy-src', 'data-original', 'data-srcset', 'srcset', 'src']), 'produit'],
    [meta('itemprop', 'image'), 'produit'],
    [lazyProduit, 'produit'],
    [preloadImg ? attrImg(preloadImg, ['href', 'imagesrcset']) : null, 'produit'],
    [h.match(/"image"\s*:\s*"(https?:[^"]+\.(?:jpe?g|png|webp|avif)[^"]*)"/i)?.[1], 'produit'],     // JSON-LD mal formé
    [meta('property', 'og:image:secure_url'), 'partage'], [meta('property', 'og:image'), 'partage'], [meta('name', 'og:image'), 'partage'],
    [meta('name', 'twitter:image'), 'partage'], [meta('property', 'twitter:image'), 'partage'],
    [h.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i)?.[1], 'partage'],
  ];
  const vus = new Set(), out = [];
  for (const [c, origine] of cands) {
    if (!c) continue;
    try { const u = new URL(c.replace(/&amp;/g, '&').replace(/\\\//g, '/'), base); if (/^https?:$/.test(u.protocol) && !vus.has(u.href)) { vus.add(u.href); out.push({ url: u.href, origine }); } } catch {}
  }
  return out;
}
/** Image principale d'une page HTML (adresse absolue) ou null. */
export function imageDePage(html, base) { return imagesDePage(html, base)[0]?.url || null; }

/** Largeur et hauteur d'une image png, jpeg, gif ou webp (en-tête seulement), ou null. */
export function dimensions(b) {
  try {
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { l: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.length > 10 && b.toString('latin1', 0, 3) === 'GIF') return { l: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (b.length > 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
      const k = b.toString('latin1', 12, 16);
      if (k === 'VP8X') return { l: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      if (k === 'VP8 ') return { l: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (k === 'VP8L') { const v = b.readUInt32LE(21); return { l: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const m = b[i + 1];
        if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { l: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch {}
  return null;
}

/** Raison pour laquelle une image ne montre sans doute PAS le produit (logo, bannière de partage, pixel), ou ''. */
export function imageDouteuse(adresse, dim, origine = 'partage') {
  if (/(^|[\/_.-])(logo|favicon|sprite|placeholder|no[-_]?image|blank|spacer|pixel|transparent|default[-_]?(og|share|image))([\/_.-]|$)/i.test(String(adresse))) return 'logo ou image par défaut';
  if (dim && (dim.l < 64 || dim.h < 64)) return 'trop petite';
  // Bannière de partage (Open Graph 1200×630, Twitter 2:1) : un texte sur fond, pas une photo de produit.
  if (dim && origine === 'partage' && dim.l / dim.h >= 1.85 && dim.l / dim.h <= 2.05) return 'bannière de partage du site';
  return '';
}

/** Résolution DNS pour http(s).request : refuse si UNE des adresses n'est pas publique ; la connexion utilise
 *  ensuite exactement l'adresse rendue ici (pas de seconde résolution, donc pas de DNS rebinding). */
export function lookupSur(lookup = dnsLookup) {
  return (host, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    Promise.resolve(lookup(host, { all: true })).then(ips => {
      const l = (Array.isArray(ips) ? ips : [ips]).filter(Boolean).map(i => ({ address: i.address, family: i.family || (net.isIPv6(i.address) ? 6 : 4) }));
      if (!l.length || !l.every(i => ipPublique(i.address))) { const e = new Error(`adresse non publique (${host})`); e.code = 'ENOTPUBLIC'; return cb(e); }
      const f = opts?.family === 4 || opts?.family === 6 ? l.filter(i => i.family === opts.family) : l;
      if (!f.length) { const e = new Error(`aucune adresse (${host})`); e.code = 'ENOTFOUND'; return cb(e); }
      return opts?.all ? cb(null, f) : cb(null, f[0].address, f[0].family);
    }, e => cb(e));
  };
}

/** Requête GET façon fetch (status, ok, headers.get, body itérable) sur http/https, résolution par lookupSur. */
export function requeteSure(lookup = dnsLookup) {
  const lk = lookupSur(lookup);
  return (href, { signal, headers } = {}) => new Promise((resolve, reject) => {
    const x = new URL(href);
    if (!/^https?:$/.test(x.protocol)) return reject(new Error('protocole refusé'));
    const h = x.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(h) && !ipPublique(h)) return reject(new Error('adresse non publique'));
    const mod = x.protocol === 'https:' ? https : http;
    const req = mod.request(x, { method: 'GET', headers, lookup: lk, signal, agent: false }, res => resolve({
      status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300,
      headers: { get: k => { const v = res.headers[String(k).toLowerCase()]; return Array.isArray(v) ? v[0] : (v ?? null); } },
      body: res,
    }));
    req.on('error', reject); req.end();
  });
}

function createObtention({ fetch, lookup = dnsLookup, verifierAdresse } = {}) {
  // Par défaut : requête Node épinglée sur l'IP vérifiée (anti DNS rebinding). Un « fetch » donné ne sert qu'aux tests.
  const f = fetch || requeteSure(lookup);

  async function verifierHote(x) {
    const h = x.hostname.replace(/^\[|\]$/g, '');
    const ips = net.isIP(h) ? [{ address: h }] : await lookup(h, { all: true });
    if (!ips.length || !ips.every(i => ipPublique(i.address))) throw new Error('adresse non publique');
  }
  // Requête sûre : chaque saut (redirection) revérifié ; corps lu jusqu'à max octets (décompressé si gzip, br, deflate :
  // Amazon répond compressé même sans le demander, 07/12).
  async function obtenir(u, max, accept) {
    let x = adresseValide(u); if (!x) throw new Error('adresse refusée');
    for (let saut = 0; saut < 4; saut++) {
      verifierAdresse?.(x);
      await verifierHote(x);
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), DELAI);
      try {
        const r = await f(x.href, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': UA, accept, 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.5', 'accept-encoding': 'gzip, deflate, br' } });
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { try { r.body?.destroy?.(); } catch {} x = adresseValide(new URL(r.headers.get('location'), x).href); if (!x) throw new Error('redirection refusée'); continue; }
        if (!r.ok) {
          r.body?.destroy?.();
          throw new Error(`HTTP ${r.status}`);
        }
        const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const enc = (r.headers.get('content-encoding') || '').trim().toLowerCase();
        const morceaux = []; let n = 0;
        try { for await (const c of r.body) { n += c.length; if (n > max) { if (TYPES_OK.test(type)) throw new Error('image trop lourde'); break; } morceaux.push(c); } }
        finally { try { r.body?.destroy?.(); } catch {} }
        let corps = Buffer.concat(morceaux);
        if (/^(gzip|x-gzip|deflate|br)$/.test(enc)) {
          const opts = { maxOutputLength: TYPES_OK.test(type) ? MAX_IMAGE : MAX_PAGE * 4, finishFlush: zlib.constants.Z_SYNC_FLUSH };
          try { corps = enc === 'br' ? zlib.brotliDecompressSync(corps, { maxOutputLength: opts.maxOutputLength, finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH }) : enc === 'deflate' ? zlib.inflateSync(corps, opts) : zlib.gunzipSync(corps, opts); }
          catch (e) { if (TYPES_OK.test(type)) throw new Error('image illisible'); corps = Buffer.alloc(0); }
        }
        return { type, corps, url: x.href };
      } finally { clearTimeout(t); }
    }
    throw new Error('trop de redirections');
  }
  return obtenir;
}

export async function obtenirImagePublique(url, options) {
  const image = await createObtention(options)(url, MAX_IMAGE, 'image/avif,image/webp,image/png,image/jpeg,image/*');
  if (!TYPES_OK.test(image.type)) throw new Error('pas une image');
  return image.corps;
}

export function createVignettes({ dataDir, fetch, lookup } = {}) {
  const obtenir = createObtention({ fetch, lookup });
  const dossier = join(dataDir, 'vignettes'); mkdirSync(dossier, { recursive: true });
  const enCours = new Map();
  // Image « générique » (07/12) : la MÊME image servie pour deux pages différentes d'un même site = bannière ou logo
  // du site, pas la photo du produit. Index { site: { empreinte: page } } gardé sur le disque.
  const fIndex = join(dossier, '_par-site.json');
  let parSite = {}; try { parSite = JSON.parse(readFileSync(fIndex, 'utf8')); } catch {}

  // Meilleure image d'une adresse : l'image elle-même, ou la photo du produit trouvée dans la page (3 essais au plus).
  async function chercher(u) {
    const r = await obtenir(u, MAX_PAGE, 'text/html,image/avif,image/webp,image/*;q=0.9,*/*;q=0.5');
    if (TYPES_OK.test(r.type)) return { ...r, douteuse: imageDouteuse(r.url, dimensions(r.corps), 'produit') };
    if (!/html/.test(r.type)) throw new Error('ni page ni image');
    const cands = imagesDePage(r.corps.toString('utf8'), r.url).slice(0, 4);
    if (!cands.length) throw new Error('pas d\'image sur la page');
    let secours = null, essais = 0;
    for (const c of cands) {
      if (imageDouteuse(c.url, null, c.origine)) continue;
      if (++essais > 3) break;
      let i; try { i = await obtenir(c.url, MAX_IMAGE, 'image/avif,image/webp,image/png,image/jpeg,image/*'); } catch { continue; }
      if (!TYPES_OK.test(i.type)) continue;
      const d = imageDouteuse(i.url, dimensions(i.corps), c.origine);
      if (!d) return { ...i, douteuse: '' };
      secours ||= { ...i, douteuse: d };
    }
    if (secours) return secours;
    throw new Error('pas de photo du produit sur la page');
  }

  function noterSite(source, corps, cle) {
    let site, chemin; try { const x = new URL(source); site = x.hostname.replace(/^www\./, ''); chemin = x.pathname.replace(/\/+$/, ''); } catch { return false; }
    const e = createHash('sha1').update(corps).digest('hex').slice(0, 16);
    const s = (parSite[site] ||= {});
    const deja = s[e];
    if (!deja) { s[e] = { page: chemin, cle }; if (Object.keys(s).length > 300) delete s[Object.keys(s)[0]]; }
    else if (deja.page !== chemin) {
      // Même image pour deux pages : générique. On le note aussi sur la première page (elle était déjà en cache).
      try { const fj = join(dossier, deja.cle + '.json'); const m = JSON.parse(readFileSync(fj, 'utf8')); if (m.ok && !m.generique) writeFileSync(fj, JSON.stringify({ ...m, generique: true })); } catch {}
    }
    try { writeFileSync(fIndex, JSON.stringify(parSite)); } catch {}
    return !!deja && deja.page !== chemin;
  }

  /** { type, corps, faible } ou null (échec gardé 24 h en cache pour ne pas réessayer en boucle).
   *  faible : l'image ne montre sans doute pas le produit (bannière du site, logo, même image que d'autres pages). */
  async function vignette(u) {
    if (!adresseValide(u)) return null;
    const cle = createHash('sha1').update(String(u)).digest('hex');
    const fi = join(dossier, cle + '.img'), fj = join(dossier, cle + '.json');
    if (existsSync(fj)) {
      try {
        const m = JSON.parse(readFileSync(fj, 'utf8'));
        if (m.ok && existsSync(fi)) return { type: m.type, corps: readFileSync(fi), faible: !!(m.douteuse || m.generique) };
        if (!m.ok && Date.now() - statSync(fj).mtimeMs < ECHEC_TTL) return null;
      } catch {}
    }
    if (enCours.has(cle)) return enCours.get(cle);
    const p = chercher(u).then(r => {
      const generique = noterSite(u, r.corps, cle);
      writeFileSync(fi, r.corps); writeFileSync(fj, JSON.stringify({ ok: true, type: r.type, source: u, image: r.url, ...(r.douteuse ? { douteuse: r.douteuse } : {}), ...(generique ? { generique: true } : {}) }));
      return { type: r.type, corps: r.corps, faible: !!(r.douteuse || generique) };
    })
      .catch(e => { try { writeFileSync(fj, JSON.stringify({ ok: false, source: u, erreur: String(e?.message || e).slice(0, 200) })); } catch {} return null; })
      .finally(() => enCours.delete(cle));
    enCours.set(cle, p);
    return p;
  }

  // GET /api/vignette?u=<image>&u=<page>[&p=1] : adresses essayées dans l'ordre. p=1 (carte produit) : une image
  // « faible » (bannière, logo, image commune à tout le site) est refusée → la carte montre sa vignette propre.
  async function route(req, res, { q }) {
    let adresses = [];
    try { adresses = new URL(req.url, 'http://x').searchParams.getAll('u'); } catch {}
    if (!adresses.length && q) adresses = [q('u') || ''];
    const produit = (() => { try { return new URL(req.url, 'http://x').searchParams.get('p') === '1'; } catch { return false; } })();
    let r = null, faible = null;
    for (const u of adresses.slice(0, 3)) {
      const x = await vignette(u);
      if (!x) continue;
      if (!x.faible) { r = x; break; }
      faible ||= x;
    }
    if (!r && faible && !produit) r = faible;
    if (!r) { res.writeHead(404, { 'cache-control': 'private, max-age=3600' }); return res.end(); }
    res.writeHead(200, { 'content-type': r.type, 'cache-control': 'private, max-age=604800', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
    return res.end(r.corps);
  }
  return { vignette, route };
}
