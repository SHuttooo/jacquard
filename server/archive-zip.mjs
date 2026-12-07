// Voir l'intérieur d'une archive .zip comme un dossier (04/12/2026, demande de l’utilisateur : « quand on clique sur tp3.zip ça
// ne met pas de visualisation […] il faudrait voir les documents comme un explorateur de fichiers »).
//  - liste : on lit seulement le répertoire central (fin du fichier), jamais toute l'archive en mémoire ;
//  - entrée : une seule entrée est lue et décompressée (bornée : une bombe de décompression est refusée) ;
//  - rien n'est écrit à côté de l'archive : l'aperçu d'un document Office ou d'une page de PDF passe par une copie
//    temporaire dans le cache (10 minutes), jamais dans le dossier de l’utilisateur.
// Lecture seule. Un nom d'entrée n'est jamais un chemin du disque : « ../ » n'a donc aucun effet.
import { openSync, readSync, closeSync, fstatSync, mkdirSync, writeFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';

export const MAX_ENTREE = 64 * 1024 * 1024;   // octets décompressés au plus pour une entrée montrée
export const MAX_ENTREES = 20000;
export const EST_ZIP = /\.zip$/i;

function lire(fd, pos, n) {
  const b = Buffer.alloc(n);
  const lu = readSync(fd, b, 0, n, pos);
  return lu === n ? b : b.subarray(0, lu);
}

// Date MS-DOS du répertoire central → ISO (heure locale de l'archive, prise telle quelle).
function dateDos(d, t) {
  if (d <= 0x21) return null; // 0 ou 01/01/1980 : date absente (outils qui n'en mettent pas)
  const an = 1980 + (d >> 9), mois = ((d >> 5) & 15) - 1, jour = d & 31;
  const h = t >> 11, m = (t >> 5) & 63, s = (t & 31) * 2;
  const x = new Date(Date.UTC(an, mois, jour, h, m, s));
  return Number.isNaN(x.getTime()) ? null : x.toISOString();
}

/** Répertoire central : [{ nom, dossier, taille, tailleC, methode, local, modifie, chiffre }]. */
function repertoire(fd) {
  const taille = fstatSync(fd).size;
  if (taille < 22) throw Object.assign(new Error('archive vide ou abîmée'), { status: 422 });
  const n = Math.min(taille, 65557), fin = lire(fd, taille - n, n);
  let e = fin.length - 22;
  while (e >= 0 && fin.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw Object.assign(new Error('ce n’est pas une archive .zip lisible'), { status: 422 });
  let total = fin.readUInt16LE(e + 10), tailleRep = fin.readUInt32LE(e + 12), debut = fin.readUInt32LE(e + 16);
  if (debut === 0xffffffff || total === 0xffff) {
    // ZIP64 : le localisateur est juste avant la fin du répertoire.
    const l = e - 20;
    if (l < 0 || fin.readUInt32LE(l) !== 0x07064b50) throw Object.assign(new Error('archive ZIP64 non lisible ici'), { status: 422 });
    const pos64 = Number(fin.readBigUInt64LE(l + 8));
    const z = lire(fd, pos64, 56);
    if (z.readUInt32LE(0) !== 0x06064b50) throw Object.assign(new Error('archive ZIP64 abîmée'), { status: 422 });
    total = Number(z.readBigUInt64LE(32)); tailleRep = Number(z.readBigUInt64LE(40)); debut = Number(z.readBigUInt64LE(48));
  }
  if (total > MAX_ENTREES) throw Object.assign(new Error(`archive de plus de ${MAX_ENTREES} éléments : télécharge-la`), { status: 413 });
  if (tailleRep > 64 * 1024 * 1024 || debut + tailleRep > taille) throw Object.assign(new Error('archive abîmée (répertoire)'), { status: 422 });
  const rep = lire(fd, debut, tailleRep);
  const out = [];
  let p = 0;
  for (let i = 0; i < total && p + 46 <= rep.length; i++) {
    if (rep.readUInt32LE(p) !== 0x02014b50) break;
    const drapeaux = rep.readUInt16LE(p + 8), methode = rep.readUInt16LE(p + 10);
    const heure = rep.readUInt16LE(p + 12), date = rep.readUInt16LE(p + 14);
    let tailleC = rep.readUInt32LE(p + 20), tailleD = rep.readUInt32LE(p + 24);
    const ln = rep.readUInt16LE(p + 28), le = rep.readUInt16LE(p + 30), lc = rep.readUInt16LE(p + 32);
    let local = rep.readUInt32LE(p + 42);
    const utf8 = !!(drapeaux & 0x800);
    const nomB = rep.subarray(p + 46, p + 46 + ln);
    const nom = (utf8 ? nomB.toString('utf8') : nomB.toString('latin1')).replace(/\\/g, '/');
    // Champ ZIP64 (tailles ou position > 4 Go).
    if (tailleC === 0xffffffff || tailleD === 0xffffffff || local === 0xffffffff) {
      let q = p + 46 + ln; const finX = q + le;
      while (q + 4 <= finX) {
        const id = rep.readUInt16LE(q), lx = rep.readUInt16LE(q + 2);
        if (id === 1) { let r = q + 4; if (tailleD === 0xffffffff) { tailleD = Number(rep.readBigUInt64LE(r)); r += 8; } if (tailleC === 0xffffffff) { tailleC = Number(rep.readBigUInt64LE(r)); r += 8; } if (local === 0xffffffff) { local = Number(rep.readBigUInt64LE(r)); } break; }
        q += 4 + lx;
      }
    }
    out.push({ nom, dossier: nom.endsWith('/'), taille: tailleD, tailleC, methode, local, modifie: dateDos(date, heure), chiffre: !!(drapeaux & 1) });
    p += 46 + ln + le + lc;
  }
  return out;
}

/** Contenu d'une archive, en arbre plat : { entrees: [{ chemin, dossier, taille, modifie, chiffre }], total, taille }. */
export function listerZip(fichier) {
  const fd = openSync(fichier, 'r');
  try {
    const rep = repertoire(fd);
    const vus = new Map();
    // Dossiers implicites (archives sans entrée « dossier/ ») : on les ajoute pour pouvoir naviguer.
    for (const x of rep) {
      const c = x.nom.replace(/^\/+/, '').replace(/\/+$/, '');
      if (!c || c.split('/').some(s => s === '..')) continue;
      const morceaux = c.split('/');
      for (let i = 1; i < morceaux.length; i++) { const d = morceaux.slice(0, i).join('/'); if (!vus.has(d)) vus.set(d, { chemin: d, dossier: true, taille: 0, modifie: null }); }
      if (x.dossier) { if (!vus.has(c)) vus.set(c, { chemin: c, dossier: true, taille: 0, modifie: x.modifie }); }
      else vus.set(c, { chemin: c, dossier: false, taille: x.taille, modifie: x.modifie, chiffre: x.chiffre || undefined });
    }
    const entrees = [...vus.values()].sort((a, b) => a.chemin.localeCompare(b.chemin, 'fr', { numeric: true }));
    return { entrees, total: entrees.filter(e => !e.dossier).length, taille: entrees.reduce((s, e) => s + (e.taille || 0), 0) };
  } finally { closeSync(fd); }
}

/** Une entrée décompressée (Buffer). */
export function lireEntreeZip(fichier, chemin) {
  const voulu = String(chemin || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!voulu) throw Object.assign(new Error('entrée manquante'), { status: 400 });
  const fd = openSync(fichier, 'r');
  try {
    const x = repertoire(fd).find(e => !e.dossier && e.nom.replace(/^\/+/, '') === voulu);
    if (!x) throw Object.assign(new Error('pas dans cette archive'), { status: 404 });
    if (x.chiffre) throw Object.assign(new Error('fichier protégé par un mot de passe dans l’archive'), { status: 422 });
    if (x.taille > MAX_ENTREE) throw Object.assign(new Error('fichier trop gros pour l’aperçu : télécharge l’archive'), { status: 413 });
    const h = lire(fd, x.local, 30);
    if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw Object.assign(new Error('archive abîmée'), { status: 422 });
    const d0 = x.local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const brut = lire(fd, d0, x.tailleC);
    if (x.methode === 0) return brut;
    if (x.methode === 8) {
      try { return inflateRawSync(brut, { maxOutputLength: MAX_ENTREE }); }
      catch (e) { throw Object.assign(new Error(/maxOutputLength|buffer/i.test(e.message) ? 'fichier trop gros une fois décompressé' : 'décompression impossible (archive abîmée ?)'), { status: 422 }); }
    }
    throw Object.assign(new Error('compression non gérée ici (seulement « stockée » et « deflate ») : télécharge l’archive'), { status: 422 });
  } finally { closeSync(fd); }
}

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm' };
const TEXTE = /\.(md|txt|csv|tsv|json|jsonl|ya?ml|log|py|js|mjs|cjs|ts|tsx|css|c|cpp|h|hpp|sh|xml|ini|toml|srt|vtt|mmd|tex|bib|m|r|java|rs|go|rb|php|sql|html?)$/i;

// Copie temporaire d'une entrée (pour l'aperçu Office ou une page de PDF), clé = archive + date + entrée ; 10 minutes.
const CACHE_MS = 10 * 60e3;
function copieTemp(cacheDir, fichier, chemin) {
  const st = statSync(fichier);
  const h = createHash('sha256').update(`${fichier}|${st.mtimeMs}|${st.size}|${chemin}`).digest('hex').slice(0, 24);
  const dossier = join(cacheDir, h), dest = join(dossier, chemin.split('/').pop().replace(/[^\w.() -]+/g, '_') || 'entree');
  if (existsSync(dest)) return dest;
  try { for (const x of readdirSync(cacheDir)) { const p = join(cacheDir, x); if (Date.now() - statSync(p).mtimeMs > CACHE_MS) rmSync(p, { recursive: true, force: true }); } } catch {}
  mkdirSync(dossier, { recursive: true });
  writeFileSync(dest, lireEntreeZip(fichier, chemin));
  return dest;
}

/**
 * Répond à ?zip=liste ou ?entree=<chemin> sur l'adresse « brut » d'une archive. Rend true si la requête était pour lui.
 * o = { json, apercuBureautique, pagePdf, cacheDir }
 */
export async function servirZip(req, res, fichier, q, o) {
  if (!EST_ZIP.test(fichier)) return false;
  const liste = q('zip') === 'liste', entree = q('entree');
  if (!liste && !entree) return false;
  try {
    if (liste) { o.json(res, 200, listerZip(fichier)); return true; }
    const chemin = String(entree).replace(/\\/g, '/').replace(/^\/+/, '');
    if (q('office') === '1' || q('pdfpage')) {
      const tmp = copieTemp(o.cacheDir, fichier, chemin);
      if (q('office') === '1') { o.json(res, 200, await o.apercuBureautique(tmp, { racines: [o.cacheDir] })); return true; }
      const png = o.pagePdf(tmp, q('pdfpage'));
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' }); res.end(png); return true;
    }
    const b = lireEntreeZip(fichier, chemin);
    const nom = chemin.split('/').pop(), ext = extname(nom).slice(1).toLowerCase();
    const dl = q('telecharger') === '1';
    // Une page HTML de l'archive est montrée en texte (jamais exécutée hors du cadre isolé de l'aperçu).
    const type = dl ? 'application/octet-stream' : TYPES[ext] || (TEXTE.test(nom) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
    res.writeHead(200, {
      'content-type': type, 'content-length': b.length, 'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=60',
      'content-security-policy': "sandbox; default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline'; media-src 'self'",
      'content-disposition': `${dl || type === 'application/octet-stream' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nom)}`,
    });
    res.end(req.method === 'HEAD' ? undefined : b);
  } catch (e) { o.json(res, e.status || 422, { error: e.message }); }
  return true;
}
