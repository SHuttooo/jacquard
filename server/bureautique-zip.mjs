// ZIP en mémoire pour les fichiers bureautiques (xlsx, docx, pptx = archives ZIP de XML), sans dépendance : lecture d'un
// Buffer (stocké ou deflate) et écriture d'un Buffer (deflate). Tailles bornées : un document piégé (bombe de
// décompression) est refusé au lieu de remplir la mémoire.
import { inflateRawSync, deflateRawSync, crc32 } from 'node:zlib';

export const MAX_ENTREE = 64 * 1024 * 1024; // octets décompressés au plus par entrée
export const MAX_ENTREES = 5000;

export function lireZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('archive illisible (trop courte)');
  let e = buf.length - 22;
  const borne = Math.max(0, buf.length - 65557);
  while (e >= borne && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < borne) throw new Error('archive illisible (ce n’est pas un fichier Office récent)');
  const n = buf.readUInt16LE(e + 10), debut = buf.readUInt32LE(e + 16);
  if (n > MAX_ENTREES) throw new Error('archive avec trop d’entrées');
  const entrees = new Map();
  let p = debut;
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const methode = buf.readUInt16LE(p + 10), tailleC = buf.readUInt32LE(p + 20), tailleD = buf.readUInt32LE(p + 24);
    const ln = buf.readUInt16LE(p + 28), le = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const nom = buf.toString('utf8', p + 46, p + 46 + ln).replace(/\\/g, '/');
    if (!nom.endsWith('/')) entrees.set(nom, { methode, tailleC, tailleD, local });
    p += 46 + ln + le + lc;
  }
  const cache = new Map();
  const binaire = nom => {
    const x = entrees.get(String(nom).replace(/^\/+/, ''));
    if (!x) return null;
    if (cache.has(nom)) return cache.get(nom);
    if (x.tailleD > MAX_ENTREE) throw new Error(`entrée trop grosse dans l’archive (${nom})`);
    if (x.local + 30 > buf.length || buf.readUInt32LE(x.local) !== 0x04034b50) throw new Error(`archive abîmée (${nom})`);
    const d0 = x.local + 30 + buf.readUInt16LE(x.local + 26) + buf.readUInt16LE(x.local + 28);
    const brut = buf.subarray(d0, d0 + x.tailleC);
    let out;
    if (x.methode === 0) out = brut;
    else if (x.methode === 8) out = inflateRawSync(brut, { maxOutputLength: MAX_ENTREE });
    else throw new Error(`compression non gérée (${nom})`);
    cache.set(nom, out);
    return out;
  };
  return {
    noms: () => [...entrees.keys()],
    a: nom => entrees.has(String(nom).replace(/^\/+/, '')),
    binaire,
    texte: nom => { const b = binaire(nom); return b ? b.toString('utf8') : ''; },
  };
}

// fichiers : [{ nom, donnees: Buffer | string }] → Buffer du zip (deflate, noms UTF-8).
export function ecrireZip(fichiers) {
  const morceaux = [], centraux = [];
  let pos = 0;
  for (const f of fichiers) {
    const nom = Buffer.from(f.nom, 'utf8');
    const donnees = Buffer.isBuffer(f.donnees) ? f.donnees : Buffer.from(String(f.donnees), 'utf8');
    const methode = f.stocke ? 0 : 8; // « mimetype » d'un fichier ODF : premier et non compressé
    const comp = methode ? deflateRawSync(donnees) : donnees;
    const crc = crc32(donnees) >>> 0;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(methode, 8);
    h.writeUInt16LE(0, 10); h.writeUInt16LE(0x21, 12); // 1980-01-01 : date neutre, fichier reproductible
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(donnees.length, 22);
    h.writeUInt16LE(nom.length, 26); h.writeUInt16LE(0, 28);
    centraux.push({ nom, crc, tc: comp.length, td: donnees.length, pos, methode });
    morceaux.push(h, nom, comp); pos += 30 + nom.length + comp.length;
  }
  const debut = pos;
  for (const c of centraux) {
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x800, 8); h.writeUInt16LE(c.methode, 10);
    h.writeUInt16LE(0, 12); h.writeUInt16LE(0x21, 14);
    h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.tc, 20); h.writeUInt32LE(c.td, 24); h.writeUInt16LE(c.nom.length, 28); h.writeUInt32LE(c.pos, 42);
    morceaux.push(h, c.nom); pos += 46 + c.nom.length;
  }
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(centraux.length, 8); e.writeUInt16LE(centraux.length, 10);
  e.writeUInt32LE(pos - debut, 12); e.writeUInt32LE(debut, 16);
  morceaux.push(e);
  return Buffer.concat(morceaux);
}

// Petits outils XML partagés (pas d'analyseur complet : les parties Office sont régulières).
export const xmlEsc = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const xmlTexte = s => String(s ?? '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
  .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return ''; } }).replace(/&amp;/g, '&');
export const attr = (s, nom) => { const m = String(s || '').match(new RegExp(`(?:^|\\s)${nom.replace(/[:]/g, '\\:')}="([^"]*)"`)); return m ? xmlTexte(m[1]) : null; };

// Dimensions d'une image (PNG, JPEG, GIF, BMP, WebP) d'après son en-tête ; null si format inconnu.
export function tailleImage(b) {
  try {
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { type: 'png', l: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { type: 'gif', l: b.readUInt16LE(6), h: b.readUInt16LE(8) };
    if (b.length > 26 && b.toString('ascii', 0, 2) === 'BM') return { type: 'bmp', l: b.readInt32LE(18), h: Math.abs(b.readInt32LE(22)) };
    if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
      const k = b.toString('ascii', 12, 16);
      if (k === 'VP8X') return { type: 'webp', l: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
      if (k === 'VP8 ') return { type: 'webp', l: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
      if (k === 'VP8L') { const v = b.readUInt32LE(21); return { type: 'webp', l: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
      let p = 2;
      while (p + 9 < b.length) {
        if (b[p] !== 0xff) { p++; continue; }
        const m = b[p + 1], l = b.readUInt16BE(p + 2);
        if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) return { type: 'jpg', h: b.readUInt16BE(p + 5), l: b.readUInt16BE(p + 7) };
        p += 2 + l;
      }
    }
  } catch {}
  return null;
}
export const MIME_IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
