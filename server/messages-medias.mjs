// Médias de la messagerie (07/12) : voir les photos, GIF, vidéos et PDF reçus « comme dans l'appli », sans jamais faire
// confiance au nom ni au type annoncé par l'expéditeur.
// - Le TYPE vient des OCTETS (signatures « magiques ») : un .jpg qui contient un exécutable n'est pas une image.
// - En ligne seulement : jpeg, png, gif (animé compris), webp, avif, mp4, webm (≤ LIMITE_EN_LIGNE), HEIC converti en JPEG
//   quand FFmpeg sait le faire. Le SVG n'est JAMAIS affiché en ligne (il peut porter du script) : carte « fichier ».
// - PDF : servi tel quel à la visionneuse de Jacquard (pdf.js, bac à sable, aucun script du PDF exécuté).
// - Exécutables, scripts, macros : carte « fichier » marquée « risqué », jamais ouverts.
// Rien ici ne lit le réseau : fonctions pures (+ conversion HEIC locale par FFmpeg, facultative).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync, crc32 } from 'node:zlib';
import { risquePieceJointe, nomFichierSur } from './messages-modele.mjs';

export const LIMITE_EN_LIGNE = 25 * 1024 ** 2;   // au-delà : carte « fichier » + Télécharger
export const LIMITE_ENVOI = 25 * 1024 ** 2;      // une pièce jointe ajoutée par l’utilisateur
export const LIMITE_RECUPERATION = 25 * 1024 ** 2; // pièce jointe distante (Gmail, Discord, Instagram) rangée en quarantaine

const asc = (o, i, s) => o.length >= i + s.length && o.subarray(i, i + s.length).toString('latin1') === s;
const MARQUES_MP4 = /^(isom|iso[2-9]|mp4[12v]|avc1|M4V |m4v |dash|mmp4|f4v |MSNV|3gp[4-6]|3g2a)$/;
const MARQUES_HEIC = /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/;

/** Type réel d'un fichier d'après ses premiers octets. { mime, genre } ; genre : image | video | heic | pdf | svg |
 *  executable | script | archive | inconnu. */
export function typeParOctets(octets) {
  const o = Buffer.isBuffer(octets) ? octets : Buffer.from(octets || []);
  if (o.length < 4) return { mime: 'application/octet-stream', genre: 'inconnu' };
  if (o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff) return { mime: 'image/jpeg', genre: 'image' };
  if (o.length >= 8 && o.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', genre: 'image' };
  if (asc(o, 0, 'GIF87a') || asc(o, 0, 'GIF89a')) return { mime: 'image/gif', genre: 'image' };
  if (asc(o, 0, 'RIFF') && asc(o, 8, 'WEBP')) return { mime: 'image/webp', genre: 'image' };
  if (asc(o, 4, 'ftyp') && o.length >= 12) {
    const marque = o.subarray(8, 12).toString('latin1');
    if (marque === 'avif' || marque === 'avis') return { mime: 'image/avif', genre: 'image' };
    if (MARQUES_HEIC.test(marque)) return { mime: 'image/heic', genre: 'heic' };
    if (MARQUES_MP4.test(marque)) return { mime: 'video/mp4', genre: 'video' };
    if (marque === 'qt  ') return { mime: 'video/quicktime', genre: 'inconnu' }; // .mov : lu par peu de navigateurs → Télécharger
  }
  if (o[0] === 0x1a && o[1] === 0x45 && o[2] === 0xdf && o[3] === 0xa3) {
    const tete = o.subarray(0, 64).toString('latin1');
    return tete.includes('webm') ? { mime: 'video/webm', genre: 'video' } : { mime: 'video/x-matroska', genre: 'inconnu' };
  }
  if (asc(o, 0, '%PDF-')) return { mime: 'application/pdf', genre: 'pdf' };
  if (o[0] === 0x4d && o[1] === 0x5a) return { mime: 'application/x-msdownload', genre: 'executable' };
  if (o[0] === 0x7f && asc(o, 1, 'ELF')) return { mime: 'application/x-executable', genre: 'executable' };
  if ((o[0] === 0xcf || o[0] === 0xce) && o[1] === 0xfa && o[2] === 0xed && o[3] === 0xfe) return { mime: 'application/x-mach-binary', genre: 'executable' };
  if (asc(o, 0, '#!')) return { mime: 'text/x-script', genre: 'script' };
  if (o[0] === 0x50 && o[1] === 0x4b && (o[2] === 3 || o[2] === 5 || o[2] === 7)) return { mime: 'application/zip', genre: 'archive' };
  if (asc(o, 0, 'Rar!') || (o[0] === 0x37 && o[1] === 0x7a && o[2] === 0xbc && o[3] === 0xaf)) return { mime: 'application/x-archive', genre: 'archive' };
  // Texte : SVG (jamais en ligne), HTML (jamais en ligne non plus).
  const debut = o.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
  if (/^<\?xml[\s\S]*<svg[\s>]/.test(debut) || debut.startsWith('<svg') || (/^<!doctype svg/.test(debut))) return { mime: 'image/svg+xml', genre: 'svg' };
  if (/^<(!doctype html|html|script|head|body)[\s>]/.test(debut)) return { mime: 'text/html', genre: 'script' };
  return { mime: 'application/octet-stream', genre: 'inconnu' };
}

const EXT_IMAGE = /\.(jpe?g|png|gif|webp|avif)$/i, EXT_VIDEO = /\.(mp4|m4v|webm)$/i, EXT_HEIC = /\.(heic|heif)$/i;
/**
 * Comment montrer une pièce jointe. Avec les octets : décision ferme (c'est la seule qui ouvre une route en ligne).
 * Sans octets (pas encore en quarantaine) : simple indice tiré du nom et du type annoncé, pour l'interface.
 * → { affichage: 'image' | 'video' | 'pdf' | 'fichier', mime, risque, raison, sur: bool (décidé par les octets) }
 */
export function classerPiece(p = {}, octets = null) {
  const nom = String(p.nom || ''), taille = octets ? octets.length : Number(p.taille) || 0;
  let risque = risquePieceJointe(nom, octets) || p.risque || null;
  if (!octets) {
    const t = String(p.type || '').toLowerCase();
    if (risque) return { affichage: 'fichier', mime: null, risque, raison: 'risqué', sur: false };
    if (/svg/.test(t) || /\.svg$/i.test(nom)) return { affichage: 'fichier', mime: null, risque: null, raison: 'SVG : jamais affiché en ligne', sur: false };
    const genre = EXT_HEIC.test(nom) || /heic|heif/.test(t) ? 'image' : EXT_IMAGE.test(nom) || /^image\//.test(t) ? 'image' : EXT_VIDEO.test(nom) || /^video\/(mp4|webm)/.test(t) ? 'video' : /\.pdf$/i.test(nom) || t === 'application/pdf' ? 'pdf' : 'fichier';
    if (genre !== 'fichier' && genre !== 'pdf' && taille > LIMITE_EN_LIGNE) return { affichage: 'fichier', mime: null, risque: null, raison: 'trop lourd pour l’afficher', sur: false };
    return { affichage: genre, mime: null, risque: null, raison: null, sur: false };
  }
  const { mime, genre } = typeParOctets(octets);
  if ((genre === 'executable' || genre === 'script') && !risque) risque = genre === 'executable' ? 'exécutable déguisé' : 'script';
  if (risque || genre === 'executable' || genre === 'script') return { affichage: 'fichier', mime, risque: risque || 'exécutable ou script', raison: 'risqué', sur: true };
  if (genre === 'svg') return { affichage: 'fichier', mime, risque: null, raison: 'SVG : jamais affiché en ligne', sur: true };
  if (genre === 'pdf') return { affichage: 'pdf', mime, risque: null, raison: null, sur: true };
  if (genre === 'image' || genre === 'video' || genre === 'heic') {
    if (taille > LIMITE_EN_LIGNE) return { affichage: 'fichier', mime, risque: null, raison: 'trop lourd pour l’afficher', sur: true };
    return { affichage: genre === 'video' ? 'video' : 'image', mime: genre === 'heic' ? 'image/jpeg' : mime, heic: genre === 'heic', risque: null, raison: null, sur: true };
  }
  return { affichage: 'fichier', mime, risque: null, raison: null, sur: true };
}

/** En-têtes d'un média servi EN LIGNE (image, vidéo, PDF pour pdf.js) : type vérifié, aucun reniflage, aucun script. */
export function enTetesMedia(mime, nom, taille) {
  const n = nomFichierSur(nom);
  return {
    'content-type': mime, 'content-length': String(taille),
    'content-disposition': `inline; filename="${encodeURIComponent(n).replace(/%20/g, ' ')}"; filename*=UTF-8''${encodeURIComponent(n)}`,
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox",
    'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'cache-control': 'private, max-age=3600', 'accept-ranges': 'bytes',
  };
}

/** Plage demandée (« bytes=a-b ») pour la lecture des vidéos ; null = tout le fichier. */
export function plage(entete, taille) {
  const m = String(entete || '').match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let debut = m[1] ? Number(m[1]) : Math.max(0, taille - Number(m[2])), fin = m[1] && m[2] ? Number(m[2]) : taille - 1;
  fin = Math.min(fin, taille - 1);
  if (debut > fin || debut >= taille) return { invalide: true };
  return { debut, fin };
}

/** Images distantes d'un mail HTML (pixels de suivi possibles) : https seulement, 20 au plus. Bloquées par défaut. */
export function imagesDistantes(html) {
  const out = [];
  for (const m of String(html || '').matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']?([^"'\s>]+)/gi)) {
    const u = m[1].replace(/&amp;/g, '&');
    if (/^https:\/\/[^\s/]+\//i.test(u) && u.length <= 2000 && !out.includes(u)) out.push(u);
    if (out.length >= 20) break;
  }
  return out;
}

// Pièces jointes distantes qu'on peut aller chercher (Discord, Instagram) : hôtes connus seulement, https.
const HOTES_MEDIAS = [/^(cdn|media)\.discordapp\.(com|net)$/, /^lookaside\.fbsbx\.com$/, /(^|\.)fbcdn\.net$/, /(^|\.)cdninstagram\.com$/];
export function urlMediaPermise(u) {
  try { const x = new URL(String(u)); return x.protocol === 'https:' && !x.username && !x.password && HOTES_MEDIAS.some(r => r.test(x.hostname)); } catch { return false; }
}

/** HEIC (photos d'iPhone) → JPEG par FFmpeg, si présent et capable. null sinon (la carte propose « Télécharger »). */
export function convertirHeic(octets, { ffmpeg = 'ffmpeg', delai = 30000 } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'jacquard-heic-'));
  try {
    writeFileSync(join(d, 'entree.heic'), octets);
    const r = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-i', 'entree.heic', '-frames:v', '1', '-q:v', '3', 'sortie.jpg'], { cwd: d, timeout: delai });
    if (r.status !== 0 || !existsSync(join(d, 'sortie.jpg'))) return null;
    const jpg = readFileSync(join(d, 'sortie.jpg'));
    return typeParOctets(jpg).mime === 'image/jpeg' ? jpg : null;
  } catch { return null; } finally { try { rmSync(d, { recursive: true, force: true }); } catch {} }
}

/** Nom de fichier sûr pour une pièce jointe ajoutée par l’utilisateur (rangée dans le dossier du projet). */
export function nomPieceEnvoi(nom) {
  const n = basename(nomFichierSur(nom)).replace(/^\.+/, '').replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 100);
  return n || 'piece-jointe';
}

// ---------------- Médias d'exemple (boîte d'exemple, aperçu) : fabriqués ici, aucun fichier réel ----------------
const pngMorceau = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const t = Buffer.from(type, 'latin1'); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0); return Buffer.concat([l, t, data, c]); };
/** « Photo » d'exemple : coucher de soleil sur des collines (PNG 480×300). */
export function photoExemple(l = 480, h = 300) {
  const lignes = Buffer.alloc((l * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (l * 3 + 1); lignes[o] = 0;
    for (let x = 0; x < l; x++) {
      const t = y / h, colline = h * (0.62 + 0.08 * Math.sin(x / 47) + 0.05 * Math.sin(x / 17 + 1)), loin = h * (0.55 + 0.06 * Math.sin(x / 31 + 2));
      const dx = x - l * 0.68, dy = y - h * 0.5, soleil = dx * dx + dy * dy < 34 * 34;
      let r = 250 - 90 * t, g = 150 - 60 * t + 40 * (1 - t), b = 90 + 110 * t;
      if (soleil) { r = 255; g = 214; b = 120; }
      if (y > loin) { r = 120 - 40 * t; g = 80; b = 110; }
      if (y > colline) { r = 40 + 20 * Math.sin(x / 9); g = 70 + 30 * (y / h); b = 50; }
      const p = o + 1 + x * 3; lignes[p] = Math.max(0, Math.min(255, r)); lignes[p + 1] = Math.max(0, Math.min(255, g)); lignes[p + 2] = Math.max(0, Math.min(255, b));
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(l, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngMorceau('IHDR', ihdr), pngMorceau('IDAT', deflateSync(lignes, { level: 9 })), pngMorceau('IEND', Buffer.alloc(0))]);
}
// GIF : chaque pixel écrit comme un code littéral, avec un code « effacer » toutes les 6 valeurs : la largeur des codes
// reste fixe (4 bits pour 8 couleurs), ce que tout lecteur GIF décode.
function lzwLitteral(pixels) {
  const clear = 8, eoi = 9, codes = [clear];
  pixels.forEach((p, i) => { if (i && i % 6 === 0) codes.push(clear); codes.push(p); });
  codes.push(eoi);
  const out = []; let acc = 0, n = 0;
  for (const c of codes) { acc |= c << n; n += 4; while (n >= 8) { out.push(acc & 255); acc >>= 8; n -= 8; } }
  if (n) out.push(acc & 255);
  const blocs = [];
  for (let i = 0; i < out.length; i += 255) { const b = out.slice(i, i + 255); blocs.push(b.length, ...b); }
  return Buffer.from([3, ...blocs, 0]);
}
/** GIF ANIMÉ d'exemple : une balle qui rebondit (96×72, 8 images, en boucle). */
export function gifExemple(l = 96, h = 72, images = 8) {
  const pal = [[24, 26, 32], [255, 196, 64], [255, 120, 80], [90, 200, 160], [80, 140, 255], [240, 240, 240], [60, 64, 80], [200, 80, 200]];
  const tete = Buffer.alloc(13); tete.write('GIF89a', 0, 'latin1'); tete.writeUInt16LE(l, 6); tete.writeUInt16LE(h, 8); tete[10] = 0xf2; tete[11] = 0; tete[12] = 0;
  const parts = [tete, Buffer.from(pal.flat()), Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'latin1'), 3, 1, 0, 0, 0])];
  for (let k = 0; k < images; k++) {
    const px = new Array(l * h).fill(0), cx = 10 + k * (l - 20) / (images - 1), cy = h - 14 - Math.abs(Math.sin(k / (images - 1) * Math.PI * 2)) * (h - 30);
    for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) {
      if (y >= h - 6) px[y * l + x] = 6;
      const d = (x - cx) ** 2 + (y - cy) ** 2;
      if (d < 81) px[y * l + x] = d < 20 ? 1 : 2;
    }
    const gce = Buffer.from([0x21, 0xf9, 4, 0, 9, 0, 0, 0]); // 90 ms par image
    const desc = Buffer.alloc(10); desc[0] = 0x2c; desc.writeUInt16LE(l, 5); desc.writeUInt16LE(h, 7); desc[9] = 0;
    parts.push(gce, desc, lzwLitteral(px));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
/** PDF d'exemple d'une page (texte seul, aucun script). */
export function pdfExemple(lignes = ['Exemple de PDF', 'Itinéraire de la sortie de dimanche', 'Départ 8 h, parking de la mairie']) {
  const txt = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[()\\]/g, '\\$&');
  const flux = `BT /F1 22 Tf 60 760 Td (${txt(lignes[0])}) Tj ET\n${lignes.slice(1).map((x, i) => `BT /F1 14 Tf 60 ${720 - i * 24} Td (${txt(x)}) Tj ET`).join('\n')}\n`;
  const objets = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(flux, 'latin1')} >>\nstream\n${flux}endstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let s = '%PDF-1.4\n'; const pos = [];
  objets.forEach((o, i) => { pos.push(Buffer.byteLength(s, 'latin1')); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(s, 'latin1');
  s += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n${pos.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(s, 'latin1');
}
/** « Exécutable » d'exemple : juste l'en-tête MZ et du remplissage (ne fait rien, sert à montrer la carte « risqué »). */
export const exeExemple = () => Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(254, 0x90)]);
