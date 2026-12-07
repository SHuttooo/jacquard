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

/** Image principale d'une page HTML (adresse absolue) ou null. */
export function imageDePage(html, base) {
  const h = String(html);
  const meta = (attr, val) => {
    const re = new RegExp(`<meta[^>]+${attr}\\s*=\\s*["']${val}["'][^>]*>`, 'i'); const m = h.match(re); if (!m) return null;
    return m[0].match(/content\s*=\s*["']([^"']+)["']/i)?.[1] || null;
  };
  const cands = [
    meta('property', 'og:image:secure_url'), meta('property', 'og:image'), meta('name', 'og:image'),
    meta('name', 'twitter:image'), meta('property', 'twitter:image'), meta('itemprop', 'image'),
    h.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i)?.[1],
    h.match(/data-old-hires=["'](https?:[^"']+)["']/i)?.[1],                       // Amazon
    h.match(/"hiRes"\s*:\s*"(https?:[^"]+)"/)?.[1], h.match(/"large"\s*:\s*"(https?:[^"]+\.jpg)"/)?.[1],
    h.match(/<img[^>]+id=["']landingImage["'][^>]*src=["'](https?:[^"']+)["']/i)?.[1],
    h.match(/"image"\s*:\s*"(https?:[^"]+\.(?:jpe?g|png|webp)[^"]*)"/i)?.[1],     // JSON-LD Product
  ].filter(Boolean);
  for (const c of cands) { try { const u = new URL(c.replace(/&amp;/g, '&'), base); if (/^https?:$/.test(u.protocol)) return u.href; } catch {} }
  return null;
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

export function createVignettes({ dataDir, fetch, lookup = dnsLookup } = {}) {
  // Par défaut : requête Node épinglée sur l'IP vérifiée (anti DNS rebinding). Un « fetch » donné ne sert qu'aux tests.
  const f = fetch || requeteSure(lookup);
  const dossier = join(dataDir, 'vignettes'); mkdirSync(dossier, { recursive: true });
  const enCours = new Map();

  async function verifierHote(x) {
    const h = x.hostname.replace(/^\[|\]$/g, '');
    const ips = net.isIP(h) ? [{ address: h }] : await lookup(h, { all: true });
    if (!ips.length || !ips.every(i => ipPublique(i.address))) throw new Error('adresse non publique');
  }
  // Requête sûre : chaque saut (redirection) revérifié ; corps lu jusqu'à max octets.
  async function obtenir(u, max, accept) {
    let x = adresseValide(u); if (!x) throw new Error('adresse refusée');
    for (let saut = 0; saut < 4; saut++) {
      await verifierHote(x);
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), DELAI);
      try {
        const r = await f(x.href, { redirect: 'manual', signal: ctl.signal, headers: { 'user-agent': UA, accept, 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.5' } });
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { try { r.body?.destroy?.(); } catch {} x = adresseValide(new URL(r.headers.get('location'), x).href); if (!x) throw new Error('redirection refusée'); continue; }
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const type = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const morceaux = []; let n = 0;
        try { for await (const c of r.body) { n += c.length; if (n > max) { if (TYPES_OK.test(type)) throw new Error('image trop lourde'); break; } morceaux.push(c); } }
        finally { try { r.body?.destroy?.(); } catch {} }
        return { type, corps: Buffer.concat(morceaux), url: x.href };
      } finally { clearTimeout(t); }
    }
    throw new Error('trop de redirections');
  }

  async function chercher(u) {
    const r = await obtenir(u, MAX_PAGE, 'text/html,image/avif,image/webp,image/*;q=0.9,*/*;q=0.5');
    if (TYPES_OK.test(r.type)) return r;
    if (!/html/.test(r.type)) throw new Error('ni page ni image');
    const im = imageDePage(r.corps.toString('utf8'), r.url);
    if (!im) throw new Error('pas d\'image sur la page');
    const i = await obtenir(im, MAX_IMAGE, 'image/avif,image/webp,image/png,image/jpeg,image/*');
    if (!TYPES_OK.test(i.type)) throw new Error('pas une image');
    return i;
  }

  /** { type, corps } ou null (échec gardé 24 h en cache pour ne pas réessayer en boucle). */
  async function vignette(u) {
    if (!adresseValide(u)) return null;
    const cle = createHash('sha1').update(String(u)).digest('hex');
    const fi = join(dossier, cle + '.img'), fj = join(dossier, cle + '.json');
    if (existsSync(fj)) {
      try {
        const m = JSON.parse(readFileSync(fj, 'utf8'));
        if (m.ok && existsSync(fi)) return { type: m.type, corps: readFileSync(fi) };
        if (!m.ok && Date.now() - statSync(fj).mtimeMs < ECHEC_TTL) return null;
      } catch {}
    }
    if (enCours.has(cle)) return enCours.get(cle);
    const p = chercher(u).then(r => { writeFileSync(fi, r.corps); writeFileSync(fj, JSON.stringify({ ok: true, type: r.type, source: u, image: r.url })); return { type: r.type, corps: r.corps }; })
      .catch(e => { try { writeFileSync(fj, JSON.stringify({ ok: false, source: u, erreur: String(e?.message || e).slice(0, 200) })); } catch {} return null; })
      .finally(() => enCours.delete(cle));
    enCours.set(cle, p);
    return p;
  }

  async function route(req, res, { q }) {
    const r = await vignette(q('u') || '');
    if (!r) { res.writeHead(404, { 'cache-control': 'private, max-age=3600' }); return res.end(); }
    res.writeHead(200, { 'content-type': r.type, 'cache-control': 'private, max-age=604800', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" });
    return res.end(r.corps);
  }
  return { vignette, route };
}
