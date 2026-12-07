// Lecture et écriture de zip sans dépendance (stocké ou deflate, zip64 en lecture).
// La lecture se fait par positions dans le fichier : un export de plusieurs Go n'est pas chargé en mémoire d'un coup.
import { openSync, readSync, closeSync, fstatSync, writeSync } from 'node:fs';
import { inflateRawSync, deflateRawSync, crc32 } from 'node:zlib';

function lire(fd, pos, n) {
  const b = Buffer.alloc(n);
  let lu = 0;
  while (lu < n) { const k = readSync(fd, b, lu, n - lu, pos + lu); if (!k) break; lu += k; }
  return lu === n ? b : b.subarray(0, lu);
}

export function ouvrirZip(chemin) {
  const fd = openSync(chemin, 'r');
  const taille = fstatSync(fd).size;
  const finLen = Math.min(taille, 65557);
  const fin = lire(fd, taille - finLen, finLen);
  let eocd = -1;
  for (let i = fin.length - 22; i >= 0; i--) if (fin.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) { closeSync(fd); throw new Error('zip illisible (fin de répertoire introuvable)'); }
  let n = fin.readUInt16LE(eocd + 10), cdTaille = fin.readUInt32LE(eocd + 12), cdPos = fin.readUInt32LE(eocd + 16);
  // Zip64 : localisateur juste avant la fin de répertoire.
  const loc = eocd - 20;
  if (loc >= 0 && fin.readUInt32LE(loc) === 0x07064b50) {
    const pos64 = Number(fin.readBigUInt64LE(loc + 8));
    const z = lire(fd, pos64, 56);
    if (z.readUInt32LE(0) === 0x06064b50) { n = Number(z.readBigUInt64LE(32)); cdTaille = Number(z.readBigUInt64LE(40)); cdPos = Number(z.readBigUInt64LE(48)); }
  }
  const cd = lire(fd, cdPos, cdTaille);
  const entrees = [];
  let p = 0;
  for (let i = 0; i < n && p + 46 <= cd.length; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const flags = cd.readUInt16LE(p + 8), methode = cd.readUInt16LE(p + 10);
    let tailleC = cd.readUInt32LE(p + 20), tailleD = cd.readUInt32LE(p + 24);
    const lNom = cd.readUInt16LE(p + 28), lExtra = cd.readUInt16LE(p + 30), lCom = cd.readUInt16LE(p + 32);
    let posLocal = cd.readUInt32LE(p + 42);
    const nomBuf = cd.subarray(p + 46, p + 46 + lNom);
    const nom = (flags & 0x800) ? nomBuf.toString('utf8') : nomBuf.toString('utf8');
    const extra = cd.subarray(p + 46 + lNom, p + 46 + lNom + lExtra);
    for (let e = 0; e + 4 <= extra.length;) {
      const id = extra.readUInt16LE(e), l = extra.readUInt16LE(e + 2);
      if (id === 1) {
        let q = e + 4;
        if (tailleD === 0xffffffff) { tailleD = Number(extra.readBigUInt64LE(q)); q += 8; }
        if (tailleC === 0xffffffff) { tailleC = Number(extra.readBigUInt64LE(q)); q += 8; }
        if (posLocal === 0xffffffff) { posLocal = Number(extra.readBigUInt64LE(q)); q += 8; }
      }
      e += 4 + l;
    }
    if (!nom.endsWith('/')) entrees.push({ nom: nom.replace(/\\/g, '/'), methode, tailleC, tailleD, posLocal });
    p += 46 + lNom + lExtra + lCom;
  }
  return {
    entrees,
    lire(nom) {
      const e = typeof nom === 'string' ? entrees.find(x => x.nom === nom) : nom;
      if (!e) throw new Error(`absent du zip : ${nom}`);
      const h = lire(fd, e.posLocal, 30);
      const debut = e.posLocal + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
      const brut = lire(fd, debut, e.tailleC);
      if (e.methode === 0) return brut;
      if (e.methode === 8) return inflateRawSync(brut);
      throw new Error(`méthode de compression ${e.methode} non gérée (${e.nom})`);
    },
    fermer() { try { closeSync(fd); } catch {} },
  };
}

// Écrit un zip (deflate) à partir de [{ nom, donnees: Buffer }], entrée par entrée (zip64 si besoin).
export function ecrireZip(chemin, fichiers) {
  const fd = openSync(chemin, 'w');
  let pos = 0;
  const centraux = [];
  const ecrire = b => { writeSync(fd, b, 0, b.length, pos); pos += b.length; };
  try {
    for (const f of fichiers) {
      const nom = Buffer.from(f.nom, 'utf8');
      const donnees = typeof f.donnees === 'function' ? f.donnees() : f.donnees;
      const comp = deflateRawSync(donnees);
      const crc = crc32(donnees) >>> 0;
      const z64 = pos > 0xfffffff0 || comp.length > 0xfffffff0 || donnees.length > 0xfffffff0;
      const extraLocal = z64 ? Buffer.alloc(20) : Buffer.alloc(0);
      if (z64) { extraLocal.writeUInt16LE(1, 0); extraLocal.writeUInt16LE(16, 2); extraLocal.writeBigUInt64LE(BigInt(donnees.length), 4); extraLocal.writeBigUInt64LE(BigInt(comp.length), 12); }
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(z64 ? 45 : 20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8);
      h.writeUInt32LE(crc, 14); h.writeUInt32LE(z64 ? 0xffffffff : comp.length, 18); h.writeUInt32LE(z64 ? 0xffffffff : donnees.length, 22);
      h.writeUInt16LE(nom.length, 26); h.writeUInt16LE(extraLocal.length, 28);
      const posLocal = pos;
      ecrire(h); ecrire(nom); ecrire(extraLocal); ecrire(comp);
      centraux.push({ nom, crc, tc: comp.length, td: donnees.length, posLocal });
    }
    const debutCd = pos;
    for (const c of centraux) {
      const z64 = c.posLocal > 0xfffffff0 || c.tc > 0xfffffff0 || c.td > 0xfffffff0;
      const extra = z64 ? Buffer.alloc(28) : Buffer.alloc(0);
      if (z64) { extra.writeUInt16LE(1, 0); extra.writeUInt16LE(24, 2); extra.writeBigUInt64LE(BigInt(c.td), 4); extra.writeBigUInt64LE(BigInt(c.tc), 12); extra.writeBigUInt64LE(BigInt(c.posLocal), 20); }
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(z64 ? 45 : 20, 4); h.writeUInt16LE(z64 ? 45 : 20, 6); h.writeUInt16LE(0x800, 8); h.writeUInt16LE(8, 10);
      h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(z64 ? 0xffffffff : c.tc, 20); h.writeUInt32LE(z64 ? 0xffffffff : c.td, 24);
      h.writeUInt16LE(c.nom.length, 28); h.writeUInt16LE(extra.length, 30); h.writeUInt32LE(z64 ? 0xffffffff : c.posLocal, 42);
      ecrire(h); ecrire(c.nom); ecrire(extra);
    }
    const tailleCd = pos - debutCd;
    const z64 = centraux.length > 0xfffe || debutCd > 0xfffffff0;
    if (z64) {
      const posZ = pos;
      const z = Buffer.alloc(56);
      z.writeUInt32LE(0x06064b50, 0); z.writeBigUInt64LE(44n, 4); z.writeUInt16LE(45, 12); z.writeUInt16LE(45, 14);
      z.writeBigUInt64LE(BigInt(centraux.length), 24); z.writeBigUInt64LE(BigInt(centraux.length), 32); z.writeBigUInt64LE(BigInt(tailleCd), 40); z.writeBigUInt64LE(BigInt(debutCd), 48);
      ecrire(z);
      const l = Buffer.alloc(20);
      l.writeUInt32LE(0x07064b50, 0); l.writeBigUInt64LE(BigInt(posZ), 8); l.writeUInt32LE(1, 16);
      ecrire(l);
    }
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0);
    e.writeUInt16LE(Math.min(centraux.length, 0xffff), 8); e.writeUInt16LE(Math.min(centraux.length, 0xffff), 10);
    e.writeUInt32LE(z64 ? 0xffffffff : tailleCd, 12); e.writeUInt32LE(z64 ? 0xffffffff : debutCd, 16);
    ecrire(e);
  } finally { closeSync(fd); }
}
