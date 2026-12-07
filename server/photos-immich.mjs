// Photos de famille : pièces jointes Gmail → dossier du projet → Immich (02/12/2026).
// Deux outils d'agent (server/mcp-photos.mjs), routes /api/agent/telecharger_pieces_jointes et /api/agent/immich_importer
// (server/routes-agents.mjs) :
// - telecharger_pieces_jointes : LECTURE SEULE côté Gmail (users.messages.attachments.get, portée gmail.readonly). Les
//   pièces (images et vidéos par défaut) vont dans <projet>/donnees/photos-famille/<expéditeur>/ : nom de fichier sûr,
//   jamais d'écrasement (nom-2.jpg…), doublons écartés par sha256 (index .index-sha256.json du dossier), petites images
//   (< 20 Ko : logos, signatures, icônes de réseaux sociaux) ignorées.
// - immich_importer : envoie des fichiers du projet dans Immich (POST /api/assets, deviceAssetId = sha256), puis les range
//   dans un album (créé s'il n'existe pas, réutilisé sinon) et rend le lien de l'album. Immich tourne sur le NAS : rien ne
//   sort du NAS. Ajout seul : aucune suppression, ni dans Immich ni dans le projet. Clé : celle de services_nas (immich).
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, renameSync } from 'node:fs';
import { join, resolve, relative, extname, basename, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { nomSur } from './telechargement.mjs';
import { confServices, lireCles } from './services-nas.mjs';

export const NOMS_OUTILS_PHOTOS = ['telecharger_pieces_jointes', 'immich_importer'];
export const DOSSIER_PHOTOS = 'donnees/photos-famille';
export const INDEX = '.index-sha256.json';
export const MIN_IMAGE = 20 * 1024;
export const TYPES_DEFAUT = ['image/*', 'video/*'];
const MAX_PIECES = 100, MAX_FICHIERS = 300, MAX_OCTETS = 500 * 1024 * 1024;

export class ErreurPhotos extends Error { constructor(code, message) { super(message); this.code = code; } }

// Types déduits de l'extension (Gmail donne souvent application/octet-stream pour un .HEIC ou un .MOV).
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff', bmp: 'image/bmp', avif: 'image/avif',
  dng: 'image/x-adobe-dng', cr2: 'image/x-canon-cr2', nef: 'image/x-nikon-nef', arw: 'image/x-sony-arw',
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', '3gp': 'video/3gpp', avi: 'video/x-msvideo', mkv: 'video/x-matroska', webm: 'video/webm', mts: 'video/mp2t', mpg: 'video/mpeg', mpeg: 'video/mpeg' };
export const typeDe = (nom, type = '') => {
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  if (t && t !== 'application/octet-stream' && t.includes('/')) return t;
  return MIME[extname(String(nom || '')).slice(1).toLowerCase()] || t || 'application/octet-stream';
};
const estMedia = nom => /^(image|video)\//.test(MIME[extname(String(nom)).slice(1).toLowerCase()] || '');

/** Le type correspond-il à un des filtres (« image/* », « video/mp4 », « * ») ? Pur. */
export function correspond(type, filtres = TYPES_DEFAUT) {
  const t = String(type || '').toLowerCase();
  return [].concat(filtres || TYPES_DEFAUT).map(f => String(f).trim().toLowerCase()).filter(Boolean).some(f => f === '*' || f === '*/*' || (f.endsWith('/*') ? t.startsWith(f.slice(0, -1)) : t === f));
}

/** Dossier de l'expéditeur : son adresse, en caractères sûrs (« Maman <m.dupont@free-exemple.fr> » → « m.dupont@free-exemple.fr »). Pur. */
export function dossierExpediteur(de) {
  const s = String(de || '');
  const a = (s.match(/<([^<>\s]+@[^<>\s]+)>/) || s.match(/([^\s<>"]+@[^\s<>"]+)/) || [])[1] || s;
  const n = a.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9._@+-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80);
  return n || 'expediteur-inconnu';
}

/** Chemin relatif sûr dans le projet (pas d'absolu, pas de « .. »). Rend le chemin absolu. */
export function dansProjet(base, rel, { defaut = DOSSIER_PHOTOS } = {}) {
  const r = String(rel || defaut).replace(/\\/g, '/').trim();
  if (!r || r.startsWith('/') || /^[a-z]:/i.test(r) || r.split('/').includes('..')) throw new ErreurPhotos('argument', `dossier : chemin relatif au projet attendu, sans « .. » (ex. ${DOSSIER_PHOTOS})`);
  const b = resolve(base), p = resolve(b, r);
  if (p !== b && !p.startsWith(b + sep)) throw new ErreurPhotos('argument', 'dossier hors du projet');
  return p;
}

// ---------- Index sha256 (un par dossier racine des photos) ----------
function lireIndex(racine) {
  try { const o = JSON.parse(readFileSync(join(racine, INDEX), 'utf8')); if (o && typeof o.fichiers === 'object') return o; } catch {}
  // Pas d'index : on le reconstruit depuis les fichiers déjà là (pour ne pas réimporter un fichier rangé à la main).
  const o = { v: 1, fichiers: {} };
  for (const f of lister(racine, { max: 3000 })) { try { o.fichiers[sha256(readFileSync(f))] = { fichier: relative(racine, f).split(sep).join('/') }; } catch {} }
  return o;
}
function ecrireIndex(racine, o) {
  const tmp = join(racine, `${INDEX}.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(o, null, 1)); renameSync(tmp, join(racine, INDEX));
}
const sha256 = b => createHash('sha256').update(b).digest('hex');
const sha1 = b => createHash('sha1').update(b).digest('hex');

/** Fichiers médias sous un dossier (récursif, fichiers cachés exclus). */
function lister(d, { max = MAX_FICHIERS, profondeur = 4 } = {}) {
  const out = [];
  const tour = (x, p) => {
    if (out.length >= max || p > profondeur) return;
    let l = []; try { l = readdirSync(x, { withFileTypes: true }); } catch { return; }
    for (const e of l.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const f = join(x, e.name);
      if (e.isDirectory()) tour(f, p + 1); else if (e.isFile() && estMedia(e.name)) out.push(f);
      if (out.length >= max) return;
    }
  };
  tour(d, 0);
  return out;
}

/** Écrit sans jamais écraser : nom.ext, nom-2.ext… (ouverture exclusive « wx »). Rend le chemin écrit. */
function ecrireLibre(dossier, nom, octets) {
  const ext = extname(nom), b = nom.slice(0, nom.length - ext.length);
  for (let i = 1; i < 1000; i++) {
    const f = join(dossier, i === 1 ? nom : `${b}-${i}${ext}`);
    try { writeFileSync(f, octets, { flag: 'wx' }); return f; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new ErreurPhotos('erreur', `trop de fichiers nommés ${nom}`);
}

const dateIso = s => { const d = s ? new Date(s) : null; return d && !isNaN(d) ? d.toISOString() : null; };

/**
 * Enregistre les pièces jointes d'un mail. gmail : { piecesJointes(compte, id), piece(compte, id, p) } (server/gmail.mjs).
 * Rend { expediteur, dossier, enregistres, doublons, ignores, date_mail }.
 */
export async function enregistrerPiecesJointes({ gmail, compte, idMail, base, dossier = DOSSIER_PHOTOS, types = TYPES_DEFAUT, minImage = MIN_IMAGE }) {
  if (!idMail) throw new ErreurPhotos('argument', 'id_mail requis (donné par chercher_mails)');
  const racine = dansProjet(base, dossier);
  const info = await gmail.piecesJointes(compte, String(idMail));
  const exp = dossierExpediteur(info.de);
  const cible = join(racine, exp);
  const dateMail = dateIso(info.date) || info.recu_le || null;
  const res = { expediteur: exp, de: info.de, objet: info.objet, date_mail: dateMail, dossier: relative(base, cible).split(sep).join('/'), enregistres: [], doublons: [], ignores: [] };
  if (!info.pieces.length) return { ...res, note: 'ce mail n’a aucune pièce jointe' };
  mkdirSync(cible, { recursive: true });
  const index = lireIndex(racine);
  let change = false;
  for (const p of info.pieces.slice(0, MAX_PIECES)) {
    const type = typeDe(p.nom, p.type);
    if (!correspond(type, types)) { res.ignores.push({ nom: p.nom, type, raison: 'type non demandé' }); continue; }
    if (type.startsWith('image/') && p.taille && p.taille < minImage) { res.ignores.push({ nom: p.nom, taille: p.taille, raison: `image de moins de ${Math.round(minImage / 1024)} Ko (logo, signature)` }); continue; }
    let o;
    try { o = await gmail.piece(compte, String(idMail), p); } catch (e) { res.ignores.push({ nom: p.nom, raison: `lecture impossible : ${e.message}` }); continue; }
    if (type.startsWith('image/') && o.length < minImage) { res.ignores.push({ nom: p.nom, taille: o.length, raison: `image de moins de ${Math.round(minImage / 1024)} Ko (logo, signature)` }); continue; }
    if (o.length > MAX_OCTETS) { res.ignores.push({ nom: p.nom, taille: o.length, raison: 'fichier trop gros' }); continue; }
    const h = sha256(o);
    const deja = index.fichiers[h];
    if (deja && existsSync(join(racine, deja.fichier))) { res.doublons.push({ nom: p.nom, deja: `${relative(base, racine).split(sep).join('/')}/${deja.fichier}` }); continue; }
    const f = ecrireLibre(cible, nomSur(p.nom, { type }), o);
    index.fichiers[h] = { fichier: relative(racine, f).split(sep).join('/'), compte, mail: String(idMail), date_mail: dateMail, nom_origine: p.nom, type };
    change = true;
    res.enregistres.push({ fichier: relative(base, f).split(sep).join('/'), taille: o.length, type, sha256: h });
  }
  if (info.pieces.length > MAX_PIECES) res.note = `${info.pieces.length} pièces : seules les ${MAX_PIECES} premières sont traitées`;
  if (change) ecrireIndex(racine, index);
  return res;
}

// ---------- Date de prise de vue (EXIF d'un JPEG : DateTimeOriginal, sinon DateTime) ----------
/** Rend une date ISO ou null. Pur, borné, ne lève jamais. */
export function dateExif(b) {
  try {
    if (!Buffer.isBuffer(b) || b.length < 12 || b[0] !== 0xff || b[1] !== 0xd8) return null;
    let i = 2;
    while (i + 4 <= b.length && i < 512 * 1024) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1], l = b.readUInt16BE(i + 2);
      if (m === 0xda || m === 0xd9) return null;
      if (m === 0xe1 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0') return lireTiff(b.subarray(i + 10, i + 2 + l));
      i += 2 + l;
    }
  } catch {}
  return null;
}
function lireTiff(t) {
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = o => le ? t.readUInt16LE(o) : t.readUInt16BE(o), u32 = o => le ? t.readUInt32LE(o) : t.readUInt32BE(o);
  const ifd = o => {
    const out = {}; if (o + 2 > t.length) return out;
    const n = u16(o);
    for (let k = 0; k < n && o + 2 + 12 * (k + 1) <= t.length; k++) {
      const e = o + 2 + 12 * k, tag = u16(e), typ = u16(e + 2), cnt = u32(e + 4);
      if (typ === 2) { const off = cnt <= 4 ? e + 8 : u32(e + 8); if (off + cnt <= t.length) out[tag] = t.toString('latin1', off, off + cnt).replace(/\0.*$/s, ''); }
      else if (typ === 4) out[tag] = u32(e + 8);
    }
    return out;
  };
  const i0 = ifd(u32(4));
  const ex = i0[0x8769] ? ifd(i0[0x8769]) : {};
  const s = ex[0x9003] || ex[0x9004] || i0[0x0132];
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m || m[1] === '0000') return null;
  return dateIso(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`);
}

// ---------- Immich ----------
/** deps : { root, fetchImpl, cles (objet, tests), fichierCles }. importer({ base, chemins, album }) → résumé + lien. */
export function createImmichImport({ root, fetchImpl = globalThis.fetch, cles = null, fichierCles = null, delaiS = 120 } = {}) {
  function service() {
    const c = confServices(root);
    const s = c.services.immich;
    if (!c.actif || !s || !s.actif) throw new ErreurPhotos('coupe', 'Immich est coupé dans config/services-nas.yaml');
    const k = (cles || lireCles(fichierCles)).immich || {};
    if (!k.cle) throw new ErreurPhotos('cle_absente', 'Immich : clé absente — l’utilisateur doit créer une clé d’API dans Immich (avatar › Account Settings › API Keys, droits : asset.upload, asset.read, album.create, album.read, albumAsset.create, ou « all ») puis la ranger avec secrets-services/ajouter-cle.sh immich (docs/services-nas.md). Dis-le-lui en une ligne avec demander_a_utilisateur si ce n’est pas déjà en attente.');
    return { ...s, cle: k.cle };
  }
  async function api(s, chemin, { methode = 'GET', corps = null, forme = null, entetes = {} } = {}) {
    const h = { 'x-api-key': s.cle, accept: 'application/json', ...entetes };
    let body;
    if (corps != null) { h['content-type'] = 'application/json'; body = JSON.stringify(corps); }
    if (forme != null) body = forme;
    let r;
    try { r = await fetchImpl(`${s.url}${chemin}`, { method: methode, headers: h, body, signal: AbortSignal.timeout(delaiS * 1000), redirect: 'manual' }); }
    catch (e) { throw new ErreurPhotos('injoignable', `Immich injoignable (${e?.name === 'TimeoutError' ? `pas de réponse en ${delaiS} s` : e.message})`); }
    const t = await r.text().catch(() => '');
    if (r.status === 401 || r.status === 403) throw new ErreurPhotos('refuse', `Immich refuse la clé (HTTP ${r.status}) : clé fausse, révoquée ou sans le droit nécessaire (asset.upload, album.create, album.read, albumAsset.create)`);
    if (!r.ok) throw new ErreurPhotos('erreur', `Immich : HTTP ${r.status} ${t.replace(/\s+/g, ' ').slice(0, 200)}`);
    try { return t ? JSON.parse(t) : null; } catch { return t; }
  }
  // Date de chaque fichier : EXIF, sinon date du mail (index sha256), sinon date du fichier.
  function datesIndex(base, f) {
    for (let d = dirname(f); d.startsWith(resolve(base)); d = dirname(d)) {
      if (existsSync(join(d, INDEX))) { try { return JSON.parse(readFileSync(join(d, INDEX), 'utf8')).fichiers || {}; } catch { return {}; } }
      if (d === dirname(d)) break;
    }
    return {};
  }

  /** Fichiers visés : chemins (fichiers ou dossiers) relatifs au projet ; défaut donnees/photos-famille. */
  function fichiersVises(base, chemins) {
    const l = [].concat(chemins && [].concat(chemins).length ? chemins : [DOSSIER_PHOTOS]);
    const out = [];
    for (const c of l) {
      const p = dansProjet(base, c);
      if (!existsSync(p)) throw new ErreurPhotos('argument', `introuvable dans le projet : ${c}`);
      if (statSync(p).isDirectory()) out.push(...lister(p));
      else if (estMedia(p)) out.push(p);
      else throw new ErreurPhotos('argument', `pas une photo ni une vidéo : ${c}`);
    }
    return [...new Set(out)].slice(0, MAX_FICHIERS);
  }

  async function importer({ base, chemins = null, album = '' } = {}) {
    const nomAlbum = String(album || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!nomAlbum) throw new ErreurPhotos('argument', 'album : nom de l’album Immich requis (créé s’il n’existe pas, réutilisé sinon)');
    const s = service();
    const fichiers = fichiersVises(base, chemins);
    if (!fichiers.length) throw new ErreurPhotos('argument', 'aucune photo ni vidéo à importer à cet endroit');
    const ids = [], erreurs = []; let crees = 0, doublons = 0;
    const indexes = new Map();
    for (const f of fichiers) {
      try {
        const st = statSync(f);
        if (st.size > MAX_OCTETS) { erreurs.push({ fichier: relative(base, f), erreur: 'fichier trop gros' }); continue; }
        const o = readFileSync(f), h = sha256(o);
        const d = dirname(f); if (!indexes.has(d)) indexes.set(d, datesIndex(base, f));
        const quand = dateExif(o) || indexes.get(d)[h]?.date_mail || st.mtime.toISOString();
        const fd = new FormData();
        fd.append('deviceAssetId', h);
        fd.append('deviceId', 'jacquard');
        fd.append('fileCreatedAt', quand);
        fd.append('fileModifiedAt', quand);
        fd.append('isFavorite', 'false');
        fd.append('assetData', new Blob([o], { type: typeDe(f) }), basename(f));
        const r = await api(s, '/api/assets', { methode: 'POST', forme: fd, entetes: { 'x-immich-checksum': sha1(o) } });
        if (!r?.id) { erreurs.push({ fichier: relative(base, f), erreur: 'réponse d’Immich sans identifiant' }); continue; }
        ids.push(r.id); if (r.status === 'duplicate') doublons++; else crees++;
      } catch (e) {
        if (e instanceof ErreurPhotos && ['refuse', 'cle_absente', 'injoignable'].includes(e.code)) throw e; // inutile d'insister
        erreurs.push({ fichier: relative(base, f).split(sep).join('/'), erreur: e.message });
      }
    }
    // Album : réutilisé s'il existe (même nom, sans tenir compte de la casse), créé sinon.
    const tous = await api(s, '/api/albums');
    const cle = x => String(x || '').trim().toLowerCase();
    let a = (tous || []).find(x => cle(x.albumName) === cle(nomAlbum));
    let ajoutes = 0, cree = false;
    if (!a) {
      a = await api(s, '/api/albums', { methode: 'POST', corps: { albumName: nomAlbum, assetIds: [...new Set(ids)] } });
      cree = true; ajoutes = new Set(ids).size;
    } else if (ids.length) {
      const r = await api(s, `/api/albums/${encodeURIComponent(a.id)}/assets`, { methode: 'PUT', corps: { ids: [...new Set(ids)] } });
      ajoutes = Array.isArray(r) ? r.filter(x => x.success).length : ids.length;
    }
    return { album: { id: a.id, nom: a.albumName || nomAlbum, cree, lien: `${s.url}/albums/${a.id}` }, fichiers: fichiers.length, importes: crees, deja_dans_immich: doublons, ajoutes_a_l_album: ajoutes, erreurs: erreurs.length ? erreurs.slice(0, 20) : undefined,
      ...(fichiers.length >= MAX_FICHIERS ? { note: `${MAX_FICHIERS} fichiers au plus par appel : relance pour la suite (les doublons sont reconnus)` } : {}) };
  }
  return { importer };
}

/** Description courte des outils (utilisée par server/mcp-photos.mjs). */
export const DESCRIPTIONS = {
  telecharger_pieces_jointes: `Enregistre les pièces jointes d'un mail (Gmail, lecture seule) dans le projet : ${DOSSIER_PHOTOS}/<expéditeur>/ par défaut. Images et vidéos seulement par défaut (types), noms de fichier sûrs, jamais d'écrasement, doublons écartés par sha256, images de moins de 20 Ko (logos, signatures) ignorées. id_mail donné par chercher_mails (ex. requête « has:attachment from:maman »). Ensuite : immich_importer pour les mettre dans Immich.`,
  immich_importer: `Importe des photos et vidéos du projet dans Immich (photothèque du NAS ; rien ne sort du NAS) et les range dans un album, créé s'il n'existe pas, réutilisé sinon. Ajout seul (aucune suppression) ; un fichier déjà dans Immich est reconnu et seulement ajouté à l'album. Date de prise de vue : EXIF, sinon date du mail. Rend le lien de l'album à donner à l’utilisateur. chemins = fichiers ou dossiers du projet (défaut ${DOSSIER_PHOTOS}).`,
};
