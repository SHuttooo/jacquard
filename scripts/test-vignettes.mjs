// Vignettes des composants de chat (server/vignettes.mjs, 02/12) : adresses refusées (privées, Tailscale, locales,
// ports, identifiants), redirection vers une adresse privée refusée, image trouvée dans une page (og:image, Amazon),
// SVG refusé, cache (une seule requête pour deux appels), échec gardé en cache. Sans réseau : fetch et DNS simulés.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { createVignettes, ipPublique, adresseValide, imageDePage, lookupSur, requeteSure } from '../server/vignettes.mjs';

let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, d); } };

for (const ip of ['10.0.0.1', '127.0.0.1', '192.168.1.10', '172.20.1.1', '100.64.0.10', '169.254.169.254', '::1', 'fd7a:115c::1', '::ffff:192.168.1.1', '0.0.0.0'])
  check(`IP non publique refusée : ${ip}`, !ipPublique(ip));
check('IP publique acceptée', ipPublique('93.184.216.34') && ipPublique('2a00:1450::1'));
// Revue anti-SSRF (02/12) : IPv4 cachée dans une IPv6 sous forme HEXADÉCIMALE, telle que l'analyseur d'URL l'écrit.
for (const ip of ['::ffff:7f00:1', '::7f00:1', '::ffff:0:7f00:1', '::ffff:c0a8:101', '::ffff:a00:1', '::ffff:ac10:1', '::ffff:a9fe:a9fe', '::ffff:6461:707', '0:0:0:0:0:ffff:7f00:1'])
  check(`IPv4 privée dans une IPv6 refusée : ${ip}`, !ipPublique(ip));
check('IPv4 publique dans une IPv6 acceptée (::ffff:808:808 = 8.8.8.8)', ipPublique('::ffff:808:808'));
for (const u of ['http://[::ffff:127.0.0.1]/', 'http://[::127.0.0.1]/', 'http://[::ffff:192.168.1.10]/x.png']) {
  const h = new URL(u).hostname.replace(/^\[|\]$/g, '');
  check(`Adresse ${u} (écrite ${h} par l'analyseur) : hôte jugé non public`, !ipPublique(h));
}
for (const u of ['file:///etc/passwd', 'http://localhost/x', 'http://nas.exemple.ts.net/x', 'https://a.b:8444/x', 'https://u:p@a-exemple.com/', 'http://intranet/x', 'javascript:alert(1)'])
  check(`Adresse refusée : ${u}`, !adresseValide(u));
check('Adresse acceptée', !!adresseValide('https://www.amazon.fr/dp/B0D1T3SN8B'));

check('og:image trouvé', imageDePage('<meta property="og:image" content="/img/p.jpg">', 'https://x.fr/a/b') === 'https://x.fr/img/p.jpg');
check('og:image (content avant property)', imageDePage('<meta content="https://c.fr/i.png" property="og:image" />', 'https://x.fr') === 'https://c.fr/i.png');
check('Image Amazon (data-old-hires)', imageDePage('<img id="landingImage" data-old-hires="https://m.media-amazon.com/images/I/71x.jpg" src="data:x">', 'https://www.amazon.fr/dp/1') === 'https://m.media-amazon.com/images/I/71x.jpg');
check('Page sans image : null', imageDePage('<p>rien</p>', 'https://x.fr') === null);

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const rep = (status, type, corps, h = {}) => ({ status, ok: status < 300, headers: new Headers({ 'content-type': type, ...h }), body: (async function* () { yield Buffer.from(corps); })() });
let appels = [];
const PAGES = {
  'https://shop.fr/p1': () => rep(200, 'text/html', '<meta property="og:image" content="https://cdn.shop.fr/p1.png">'),
  'https://cdn.shop.fr/p1.png': () => rep(200, 'image/png', PNG),
  'https://shop.fr/redir': () => rep(302, 'text/html', '', { location: 'http://192.168.1.10/secret.png' }),
  'https://shop.fr/svg': () => rep(200, 'text/html', '<meta property="og:image" content="https://cdn.shop.fr/x.svg">'),
  'https://cdn.shop.fr/x.svg': () => rep(200, 'image/svg+xml', '<svg onload="alert(1)"/>'),
  'https://shop.fr/prive': () => rep(200, 'image/png', PNG),
};
const fetch = async u => { appels.push(u); const f = PAGES[u]; if (!f) throw new Error('inconnu ' + u); return f(); };
const lookup = async h => [{ address: h === 'prive.shop.fr' ? '10.1.2.3' : '93.184.216.34' }];
const v = createVignettes({ dataDir: mkdtempSync(join(tmpdir(), 'vig-')), fetch, lookup });

const r1 = await v.vignette('https://shop.fr/p1');
check('Page produit → image principale récupérée', r1?.type === 'image/png' && r1.corps.equals(PNG), JSON.stringify(appels));
appels = [];
const r2 = await v.vignette('https://shop.fr/p1');
check('Deuxième appel servi par le cache (aucune requête)', r2 && appels.length === 0, JSON.stringify(appels));
appels = [];
check('Redirection vers une adresse privée refusée', (await v.vignette('https://shop.fr/redir')) === null && !appels.some(u => u.includes('192.168')));
check('SVG refusé', (await v.vignette('https://shop.fr/svg')) === null);
appels = [];
check('Nom qui résout vers une IP privée refusé sans requête', (await v.vignette('https://prive.shop.fr/x.png')) === null && appels.length === 0);
appels = [];
await v.vignette('https://shop.fr/svg');
check('Échec gardé en cache (pas de nouvelle requête)', appels.length === 0, JSON.stringify(appels));

// ---------- Audit anti-SSRF du 03/12 ----------
for (const ip of ['fe80::1', 'febf::1', 'fec0::1', 'ff02::1', 'fc00::1', '2002:7f00:1::1', '2002:c0a8:165::1', '2001:0:4136:e378::1', '64:ff9b::7f00:1', '64:ff9b:1::a00:1', '100::1', '2001:db8::1', '2001:10::1', '::2', '198.51.100.7', '203.0.113.9', '255.255.255.255', '224.0.0.1', '192.0.0.1'])
  check(`03/12 : non publique refusée : ${ip}`, !ipPublique(ip));
for (const ip of ['2606:4700::1111', '2002:808:808::1', '2a01:cb00::1', '8.8.8.8'])
  check(`03/12 : publique acceptée : ${ip}`, ipPublique(ip));
for (const u of ['ftp://a.com/x.png', 'gopher://a.com/', 'data:image/png;base64,AA', 'http://a.com:8080/x', 'http://[fe80::1]/x'])
  check(`03/12 : adresse refusée avant toute requête : ${u}`, !adresseValide(u) || !ipPublique(new URL(u).hostname.replace(/^\[|\]$/g, '')));

// DNS rebinding : la résolution de la CONNEXION elle-même est vérifiée (lookupSur), à chaque fois.
{ let n = 0; const bascule = async () => (++n === 1 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
  const lk = lookupSur(bascule);
  const appel = (o = {}) => new Promise(r => lk('rebind.example', o, (e, a, f) => r({ e, a, f })));
  const p1 = await appel(); check('lookupSur : 1re réponse publique → adresse rendue telle quelle', !p1.e && p1.a === '93.184.216.34' && p1.f === 4, JSON.stringify(p1));
  const p2 = await appel(); check('lookupSur : 2e réponse privée (rebinding) → refus ENOTPUBLIC', p2.e?.code === 'ENOTPUBLIC', JSON.stringify(p2));
  const mix = lookupSur(async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }]);
  const p3 = await new Promise(r => mix('mix.example', { all: true }, (e, a) => r({ e, a })));
  check('lookupSur : une seule adresse privée parmi plusieurs → refus', p3.e?.code === 'ENOTPUBLIC', JSON.stringify(p3));
  const six = lookupSur(async () => [{ address: '93.184.216.34', family: 4 }, { address: '2606:4700::1111', family: 6 }]);
  const p4 = await new Promise(r => six('six.example', { all: true }, (e, a) => r({ e, a })));
  check('lookupSur : all:true rend la liste vérifiée (IPv4 + IPv6)', !p4.e && p4.a.length === 2, JSON.stringify(p4));
  const ll = lookupSur(async () => [{ address: 'fe80::1', family: 6 }]);
  const p5 = await new Promise(r => ll('ll.example', {}, e => r(e)));
  check('lookupSur : link-local IPv6 refusée', p5?.code === 'ENOTPUBLIC'); }

// Requête réelle (Node) : un nom qui résout vers 127.0.0.1 n'atteint jamais le serveur local.
{ let touche = 0; const srv = http.createServer((q, r) => { touche++; r.end('secret'); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
  const req = requeteSure(async () => [{ address: '127.0.0.1', family: 4 }]);
  let e1 = null; try { await req(`http://rebind.example:${port}/`, {}); } catch (e) { e1 = e; }
  check('requeteSure : nom → 127.0.0.1 refusé à la connexion', /non publique/.test(e1?.message || ''), String(e1));
  let e2 = null; try { await req(`http://127.0.0.1:${port}/`, {}); } catch (e) { e2 = e; }
  check('requeteSure : IP locale écrite en dur refusée', /non publique/.test(e2?.message || ''), String(e2));
  let e3 = null; try { await req('file:///etc/passwd', {}); } catch (e) { e3 = e; }
  check('requeteSure : protocole autre que http(s) refusé', /protocole/.test(e3?.message || ''), String(e3));
  check('Serveur local jamais contacté', touche === 0, String(touche));
  // Sans fetch donné, createVignettes passe par requeteSure : même refus de bout en bout.
  const vr = createVignettes({ dataDir: mkdtempSync(join(tmpdir(), 'vig-')), lookup: async () => [{ address: '127.0.0.1', family: 4 }] });
  check('createVignettes (requête par défaut) : nom rebindé vers 127.0.0.1 → null', (await vr.vignette('http://rebind.example/x.png')) === null && touche === 0);
  srv.close(); }

// Taille et délai
{ const gros = Buffer.alloc(4 * 1024 * 1024, 1);
  const vt = createVignettes({ dataDir: mkdtempSync(join(tmpdir(), 'vig-')), lookup, fetch: async u => u.endsWith('gros.png') ? rep(200, 'image/png', gros) : rep(200, 'text/html', '<meta property="og:image" content="https://cdn.shop.fr/gros.png">') });
  check('Image de plus de 3 Mo refusée', (await vt.vignette('https://shop.fr/gros')) === null);
  const lent = async (u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('délai dépassé'))));
  const vl = createVignettes({ dataDir: mkdtempSync(join(tmpdir(), 'vig-')), lookup, fetch: lent });
  const t0 = Date.now(); const rl = await vl.vignette('https://lent.shop.fr/x.png');
  check('Serveur qui ne répond pas : abandon au délai (6 s)', rl === null && Date.now() - t0 < 8000 && Date.now() - t0 >= 5500, String(Date.now() - t0)); }

// ---------- 07/12 : « les images étaient toutes les mêmes » ----------
{ const { imagesDePage, dimensions, imageDouteuse } = await import('../server/vignettes.mjs');
  const png = (l, h) => { const b = Buffer.alloc(33); Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b); b.writeUInt32BE(l, 16); b.writeUInt32BE(h, 20); return b; };
  const page = '<meta property="og:image" content="https://cdn.x.fr/og.png"><script type="application/ld+json">{"@type":"Product","name":"RTX","image":["https://cdn.x.fr/rtx.jpg"]}</script>';
  const l = imagesDePage(page, 'https://x.fr/p');
  check('07/12 : photo du produit (JSON-LD) AVANT l\'og:image', l[0]?.url === 'https://cdn.x.fr/rtx.jpg' && l[1]?.url === 'https://cdn.x.fr/og.png', JSON.stringify(l));
  check('07/12 : dimensions PNG lues', JSON.stringify(dimensions(png(1200, 630))) === '{"l":1200,"h":630}');
  check('07/12 : bannière de partage 1200×630 jugée douteuse', !!imageDouteuse('https://x.fr/og.png', { l: 1200, h: 630 }, 'partage'));
  check('07/12 : photo produit large (GPU 1200×630) gardée si elle vient du JSON-LD', !imageDouteuse('https://x.fr/gpu.png', { l: 1200, h: 630 }, 'produit'));
  check('07/12 : logo jugé douteux', !!imageDouteuse('https://x.fr/img/logo-site.png', null));
  check('07/12 : photo carrée normale acceptée', !imageDouteuse('https://x.fr/p/123.jpg', { l: 800, h: 800 }, 'partage'));

  const BAN = png(1200, 630), CARRE = png(600, 600);
  const P = {
    'https://agreg.fr/a': () => rep(200, 'text/html', '<meta property="og:image" content="https://agreg.fr/og/a.png">'),
    'https://agreg.fr/og/a.png': () => rep(200, 'image/png', BAN),
    'https://agreg.fr/b': () => rep(200, 'text/html', '<meta property="og:image" content="https://agreg.fr/og/a.png">'),
    'https://site.fr/c': () => rep(200, 'text/html', '<meta property="og:image" content="https://site.fr/share.png">'),
    'https://site.fr/d': () => rep(200, 'text/html', '<meta property="og:image" content="https://site.fr/share.png">'),
    'https://site.fr/share.png': () => rep(200, 'image/png', CARRE),
    'https://shop2.fr/p': () => rep(200, 'text/html', '<meta property="og:image" content="https://shop2.fr/og.png"><img itemprop="image" src="/photo.png">'),
    'https://shop2.fr/og.png': () => rep(200, 'image/png', BAN),
    'https://shop2.fr/photo.png': () => rep(200, 'image/png', CARRE),
    'https://amz.fr/dp/1': () => ({ ...rep(200, 'text/html; charset=utf-8', ''), headers: new Headers({ 'content-type': 'text/html', 'content-encoding': 'gzip' }), body: (async function* () { yield (await import('node:zlib')).gzipSync('<img id="landingImage" data-old-hires="https://m.amz.fr/I/71.png">'); })() }),
    'https://m.amz.fr/I/71.png': () => rep(200, 'image/png', CARRE),
  };
  const v7 = createVignettes({ dataDir: mkdtempSync(join(tmpdir(), 'vig-')), lookup, fetch: async u => { const f = P[u]; if (!f) throw new Error('inconnu ' + u); return f(); } });
  const ra = await v7.vignette('https://agreg.fr/a');
  check('07/12 : bannière d\'agrégateur rendue mais marquée faible', ra && ra.faible === true, JSON.stringify(ra && { faible: ra.faible }));
  await v7.vignette('https://site.fr/c'); const rd = await v7.vignette('https://site.fr/d');
  check('07/12 : même image pour 2 pages d\'un site → générique (faible)', rd?.faible === true);
  const rc = await v7.vignette('https://site.fr/c');
  check('07/12 : … et la 1re page est requalifiée générique (cache)', rc?.faible === true);
  const r2 = await v7.vignette('https://shop2.fr/p');
  check('07/12 : photo itemprop préférée à la bannière og:image', r2 && !r2.faible && r2.corps.equals(CARRE));
  const rz = await v7.vignette('https://amz.fr/dp/1');
  check('07/12 : page compressée (gzip, Amazon) lue → photo trouvée', rz && rz.corps.equals(CARRE));

  // Route : ?p=1 (carte produit) refuse une image faible ; essaie les adresses dans l'ordre.
  const appelRoute = async url => { let st = 0, corps = null; const res = { writeHead: s => { st = s; }, end: b => { corps = b; } }; await v7.route({ url }, res, {}); return { st, corps }; };
  check('07/12 : route p=1, seule une bannière → 404 (vignette propre côté carte)', (await appelRoute('/api/vignette?p=1&u=' + encodeURIComponent('https://agreg.fr/a'))).st === 404);
  check('07/12 : route sans p, bannière acceptée (carte de lien)', (await appelRoute('/api/vignette?u=' + encodeURIComponent('https://agreg.fr/a'))).st === 200);
  const rr = await appelRoute('/api/vignette?p=1&u=' + encodeURIComponent('https://agreg.fr/b') + '&u=' + encodeURIComponent('https://shop2.fr/p'));
  check('07/12 : route p=1, 1re adresse faible → 2e adresse (marchand) utilisée', rr.st === 200 && rr.corps?.equals(CARRE)); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
