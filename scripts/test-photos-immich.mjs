#!/usr/bin/env node
// Tests ciblés des outils photos (02/12/2026) : telecharger_pieces_jointes et immich_importer (server/photos-immich.mjs,
// server/photos-routes.mjs, server/mcp-photos.mjs). Sans réseau : Gmail et Immich simulés. node scripts/test-photos-immich.mjs
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { enregistrerPiecesJointes, createImmichImport, dateExif, dossierExpediteur, correspond, typeDe, dansProjet, INDEX, ErreurPhotos } from '../server/photos-immich.mjs';
import { routePhotos } from '../server/photos-routes.mjs';
import { outilsPhotos, ROLES_OUTILS_PHOTOS } from '../server/mcp-photos.mjs';
import { outilsSansDoc } from '../server/capacites.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('ok  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const sha = b => createHash('sha256').update(b).digest('hex');

// JPEG minimal avec EXIF (DateTimeOriginal = 2019:07:14 15:30:00), rembourré au-delà de 20 Ko.
function jpeg(date = '2019:07:14 15:30:00', taille = 30000, graine = 1) {
  const t = Buffer.alloc(8 + 2 + 12 + 4 + 2 + 12 + 4 + 20);
  t.write('II', 0, 'latin1'); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4);
  t.writeUInt16LE(1, 8); t.writeUInt16LE(0x8769, 10); t.writeUInt16LE(4, 12); t.writeUInt32LE(1, 14); t.writeUInt32LE(26, 18); t.writeUInt32LE(0, 22);
  t.writeUInt16LE(1, 26); t.writeUInt16LE(0x9003, 28); t.writeUInt16LE(2, 30); t.writeUInt32LE(20, 32); t.writeUInt32LE(44, 36); t.writeUInt32LE(0, 40);
  t.write(`${date}\0`, 44, 'latin1');
  const app1 = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), t]);
  const seg = Buffer.concat([Buffer.from([0xff, 0xe1]), Buffer.from([(app1.length + 2) >> 8, (app1.length + 2) & 255]), app1]);
  const corps = Buffer.alloc(taille, graine);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg, Buffer.from([0xff, 0xda, 0, 2]), corps, Buffer.from([0xff, 0xd9])]);
}

// ---------- Fonctions pures ----------
check('EXIF : DateTimeOriginal lu', dateExif(jpeg()) === '2019-07-14T15:30:00.000Z', dateExif(jpeg()));
check('EXIF : pas un JPEG → null', dateExif(Buffer.from('pas une image')) === null);
check('EXIF : date 0000 → null', dateExif(jpeg('0000:00:00 00:00:00')) === null);
check('expéditeur : adresse extraite', dossierExpediteur('Maman Dupont <M.Dupont@Free-exemple.fr>') === 'm.dupont@free-exemple.fr');
check('expéditeur : caractères dangereux retirés', !/[\/\\]|\.\./.test(dossierExpediteur('"../../etc" <../x@y>')), dossierExpediteur('"../../etc" <../x@y>'));
check('filtre image/* et video/*', correspond('image/heic') && correspond('video/quicktime') && !correspond('application/pdf'));
check('type déduit de l’extension (octet-stream)', typeDe('IMG_1.HEIC', 'application/octet-stream') === 'image/heic' && typeDe('v.mov', '') === 'video/quicktime');
let refus = null; try { dansProjet('/p', '../hors'); } catch (e) { refus = e; }
check('dossier hors projet refusé', refus instanceof ErreurPhotos && refus.code === 'argument');

// ---------- telecharger_pieces_jointes ----------
const base = mkdtempSync(join(tmpdir(), 'photos-'));
const PHOTO = jpeg(), PHOTO2 = jpeg('2020:01:02 03:04:05', 30000, 7), VIDEO = Buffer.alloc(25000, 3), LOGO = Buffer.alloc(5000, 9), PDF = Buffer.alloc(40000, 4);
const MAILS = {
  m1: { de: 'Maman <maman@exemple.fr>', objet: 'Photos de Noël', date: 'Tue, 24 Dec 2024 18:00:00 +0100', pieces: [
    { nom: 'IMG_0001.jpg', type: 'image/jpeg', taille: PHOTO.length, attachmentId: 'a1', o: PHOTO },
    { nom: 'logo.png', type: 'image/png', taille: LOGO.length, attachmentId: 'a2', o: LOGO },
    { nom: 'film.MOV', type: 'application/octet-stream', taille: VIDEO.length, attachmentId: 'a3', o: VIDEO },
    { nom: 'facture.pdf', type: 'application/pdf', taille: PDF.length, attachmentId: 'a4', o: PDF },
    { nom: 'copie-de-la-meme.jpg', type: 'image/jpeg', taille: PHOTO.length, attachmentId: 'a5', o: PHOTO },
    { nom: 'sans-taille.png', type: 'image/png', taille: 0, attachmentId: 'a6', o: LOGO },
  ] },
  m2: { de: 'Maman <maman@exemple.fr>', objet: 'encore', date: 'Wed, 25 Dec 2024 10:00:00 +0100', pieces: [
    { nom: 'IMG_0001.jpg', type: 'image/jpeg', taille: PHOTO2.length, attachmentId: 'b1', o: PHOTO2 },
    { nom: '../../evil.jpg', type: 'image/jpeg', taille: PHOTO.length, attachmentId: 'b2', o: PHOTO },
  ] },
};
const appels = [];
const gmail = {
  comptes: () => ['perso', 'pro'],
  async piecesJointes(compte, id) { appels.push(['liste', compte, id]); const m = MAILS[id]; return { id, de: m.de, objet: m.objet, date: m.date, recu_le: null, pieces: m.pieces.map(({ o, ...p }) => p) }; },
  async piece(compte, id, p) { appels.push(['piece', compte, id, p.attachmentId]); return MAILS[id].pieces.find(x => x.attachmentId === p.attachmentId).o; },
};
const r1 = await enregistrerPiecesJointes({ gmail, compte: 'perso', idMail: 'm1', base });
const dossierMaman = join(base, 'donnees', 'photos-famille', 'maman@exemple.fr');
check('pièces : dossier par expéditeur', r1.dossier === 'donnees/photos-famille/maman@exemple.fr' && existsSync(dossierMaman), r1.dossier);
check('pièces : photo + vidéo enregistrées', r1.enregistres.map(x => x.fichier.split('/').pop()).join(',') === 'IMG_0001.jpg,film.MOV', JSON.stringify(r1.enregistres));
check('pièces : contenu intact (sha256)', sha(readFileSync(join(dossierMaman, 'IMG_0001.jpg'))) === sha(PHOTO));
check('pièces : logo < 20 Ko ignoré sans être téléchargé', r1.ignores.some(x => x.nom === 'logo.png') && !appels.some(a => a[3] === 'a2'));
check('pièces : petite image sans taille annoncée ignorée après lecture', r1.ignores.some(x => x.nom === 'sans-taille.png'));
check('pièces : PDF ignoré (type non demandé)', r1.ignores.some(x => x.nom === 'facture.pdf' && /type/.test(x.raison)));
check('pièces : même contenu sous un autre nom = doublon', r1.doublons.length === 1 && r1.doublons[0].nom === 'copie-de-la-meme.jpg', JSON.stringify(r1.doublons));
const idx = JSON.parse(readFileSync(join(base, 'donnees', 'photos-famille', INDEX), 'utf8'));
check('index sha256 : date du mail notée', idx.fichiers[sha(VIDEO)]?.date_mail === '2024-12-24T17:00:00.000Z', JSON.stringify(idx.fichiers[sha(VIDEO)]));
const r1b = await enregistrerPiecesJointes({ gmail, compte: 'perso', idMail: 'm1', base });
check('pièces : relancer le même mail = rien de neuf', r1b.enregistres.length === 0 && r1b.doublons.length === 3, JSON.stringify(r1b));
const r2 = await enregistrerPiecesJointes({ gmail, compte: 'perso', idMail: 'm2', base });
check('pièces : même nom, autre contenu → pas d’écrasement (IMG_0001-2.jpg)', r2.enregistres[0]?.fichier.endsWith('IMG_0001-2.jpg') && sha(readFileSync(join(dossierMaman, 'IMG_0001.jpg'))) === sha(PHOTO), JSON.stringify(r2.enregistres));
check('pièces : nom « ../../evil.jpg » rendu sûr (doublon ici, rien hors du dossier)', !existsSync(join(base, 'evil.jpg')) && !existsSync(join(base, 'donnees', 'evil.jpg')) && r2.doublons.length === 1);
const rTout = await enregistrerPiecesJointes({ gmail, compte: 'perso', idMail: 'm1', base, dossier: 'donnees/tout', types: ['*'] });
check('pièces : types « * » garde le PDF', rTout.enregistres.some(x => x.fichier.endsWith('facture.pdf')));

// ---------- immich_importer ----------
function faux({ albums = [], statut = 201, dup = new Set() } = {}) {
  const req = [];
  const f = async (url, o) => {
    const u = new URL(url); const r = { methode: o.method, chemin: u.pathname, entetes: o.headers, corps: o.body };
    req.push(r);
    const rep = (s, j) => ({ ok: s < 300, status: s, text: async () => JSON.stringify(j) });
    if (statut !== 201) return rep(statut, { message: 'non' });
    if (u.pathname === '/api/assets' && o.method === 'POST') {
      const id = o.body.get('deviceAssetId');
      r.champs = Object.fromEntries([...o.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `fichier:${v.name}:${v.size}`]));
      return dup.has(id) ? rep(200, { id: `as-${id.slice(0, 8)}`, status: 'duplicate' }) : rep(201, { id: `as-${id.slice(0, 8)}`, status: 'created' });
    }
    if (u.pathname === '/api/albums' && o.method === 'GET') return rep(200, albums);
    if (u.pathname === '/api/albums' && o.method === 'POST') { const b = JSON.parse(o.body); return rep(201, { id: 'alb-1', albumName: b.albumName, assetCount: b.assetIds.length }); }
    if (/^\/api\/albums\/[^/]+\/assets$/.test(u.pathname) && o.method === 'PUT') { const b = JSON.parse(o.body); return rep(200, b.ids.map((id, i) => ({ id, success: i > 0, ...(i ? {} : { error: 'duplicate' }) }))); }
    return rep(404, {});
  };
  return { f, req };
}
const CLES = { immich: { cle: 'cle-de-test' } };
let F = faux();
const imp = createImmichImport({ root: ROOT, fetchImpl: F.f, cles: CLES });
const i1 = await imp.importer({ base, album: 'Noël 2024' });
const ups = F.req.filter(r => r.chemin === '/api/assets');
check('immich : 3 fichiers envoyés (2 photos + vidéo)', ups.length === 3 && i1.importes === 3, JSON.stringify(i1));
const upPhoto = ups.find(r => r.champs.assetData.startsWith('fichier:IMG_0001.jpg'));
check('immich : deviceAssetId = sha256', upPhoto?.champs.deviceAssetId === sha(PHOTO));
check('immich : date EXIF pour la photo', upPhoto?.champs.fileCreatedAt === '2019-07-14T15:30:00.000Z' && upPhoto?.champs.fileModifiedAt === upPhoto?.champs.fileCreatedAt, JSON.stringify(upPhoto?.champs));
const upVideo = ups.find(r => r.champs.assetData.startsWith('fichier:film.MOV'));
check('immich : date du mail pour la vidéo (pas d’EXIF)', upVideo?.champs.fileCreatedAt === '2024-12-24T17:00:00.000Z', JSON.stringify(upVideo?.champs));
check('immich : clé en x-api-key, somme sha1 en x-immich-checksum', upPhoto?.entetes['x-api-key'] === 'cle-de-test' && upPhoto?.entetes['x-immich-checksum'] === createHash('sha1').update(PHOTO).digest('hex'));
const post = F.req.find(r => r.chemin === '/api/albums' && r.methode === 'POST');
check('immich : album créé avec les 3 photos', !!post && JSON.parse(post.corps).assetIds.length === 3 && i1.album.cree === true);
check('immich : lien de l’album rendu', /^https?:\/\/[^/]+\/albums\/alb-1$/.test(i1.album.lien), i1.album.lien);
check('immich : jamais de DELETE', !F.req.some(r => r.methode === 'DELETE'));

F = faux({ albums: [{ id: 'alb-9', albumName: 'noël 2024' }], dup: new Set([sha(PHOTO)]) });
const i2 = await createImmichImport({ root: ROOT, fetchImpl: F.f, cles: CLES }).importer({ base, chemins: ['donnees/photos-famille/maman@exemple.fr/IMG_0001.jpg', 'donnees/photos-famille/maman@exemple.fr/film.MOV'], album: 'Noël 2024' });
check('immich : album existant réutilisé (PUT, pas de POST album)', F.req.some(r => r.methode === 'PUT' && r.chemin === '/api/albums/alb-9/assets') && !F.req.some(r => r.chemin === '/api/albums' && r.methode === 'POST') && i2.album.cree === false);
check('immich : doublon Immich compté à part', i2.deja_dans_immich === 1 && i2.importes === 1 && i2.ajoutes_a_l_album === 1, JSON.stringify(i2));

let e1 = null; try { await createImmichImport({ root: ROOT, fetchImpl: faux().f, cles: {} }).importer({ base, album: 'x' }); } catch (e) { e1 = e; }
check('immich : clé absente → message clair (cle_absente)', e1?.code === 'cle_absente' && /ajouter-cle\.sh immich/.test(e1.message));
let e2 = null; try { await createImmichImport({ root: ROOT, fetchImpl: faux({ statut: 403 }).f, cles: CLES }).importer({ base, album: 'x' }); } catch (e) { e2 = e; }
check('immich : clé refusée → arrêt net (refuse)', e2?.code === 'refuse');
let e3 = null; try { await imp.importer({ base, album: '' }); } catch (e) { e3 = e; }
check('immich : album requis', e3?.code === 'argument');
let e4 = null; try { await imp.importer({ base, album: 'x', chemins: ['../../etc'] }); } catch (e) { e4 = e; }
check('immich : chemin hors projet refusé', e4?.code === 'argument');

// ---------- Routes ----------
const ctx = { root: ROOT, from: 'p', base, gmail, mailPermis: true, agentQuota: () => false, journal: () => {} };
check('route : projet sensible refusé', (await routePhotos('immich_importer', { album: 'x' }, { ...ctx, sensible: true }))[0] === 403);
check('route : sans connecteur mail refusé', (await routePhotos('telecharger_pieces_jointes', { id_mail: 'm1' }, { ...ctx, mailPermis: false }))[0] === 403);
check('route : compte inconnu → 400', (await routePhotos('telecharger_pieces_jointes', { id_mail: 'm1', compte: 'autre' }, ctx))[0] === 400);
const [c5, b5] = await routePhotos('telecharger_pieces_jointes', { id_mail: 'm1', compte: 'pro' }, ctx);
check('route : compte pro utilisé, réponse 200', c5 === 200 && b5.compte === 'pro' && appels.some(a => a[1] === 'pro'), JSON.stringify(b5).slice(0, 200));
const [c6, b6] = await routePhotos('immich_importer', { album: 'Noël' }, { ...ctx, importeur: createImmichImport({ root: ROOT, fetchImpl: faux().f, cles: CLES }) });
check('route : import → lien de l’album dans la note', c6 === 200 && /albums\/alb-1/.test(b6.note));
check('route : quota', (await routePhotos('immich_importer', { album: 'x' }, { ...ctx, agentQuota: () => true }))[0] === 429);

// ---------- Outils MCP, garde, documentation ----------
const sansGarde = "const OUTILS_JACQUARD = new Set(('lire_mail services_nas').split(' '));";
const avecGarde = "const OUTILS_JACQUARD = new Set(('lire_mail telecharger_pieces_jointes immich_importer').split(' '));";
check('MCP : outils cachés tant que le garde ne les connaît pas', outilsPhotos(() => {}, () => {}, { source: sansGarde }).length === 0);
const tl = outilsPhotos(() => {}, () => {}, { source: avecGarde });
check('MCP : 2 outils avec le garde', tl.map(t => t.name).join(',') === 'telecharger_pieces_jointes,immich_importer');
check('MCP : id_mail et album obligatoires', tl[0].inputSchema.required.includes('id_mail') && tl[1].inputSchema.required.includes('album'));
check('rôles : coordinateur et fils de travail', ROLES_OUTILS_PHOTOS.immich_importer.includes('coordination') && ROLES_OUTILS_PHOTOS.telecharger_pieces_jointes.includes('fil'));
const manquants = outilsSansDoc(ROOT);
check('docs/capacites.md : les deux outils y figurent', !manquants.includes('telecharger_pieces_jointes') && !manquants.includes('immich_importer'), manquants.join(', '));
const patch = readFileSync(join(ROOT, 'docs', 'patchs', 'noyau-photos-immich.patch'), 'utf8');
check('patch noyau prêt (garde : OUTILS_JACQUARD + source externe)', /\+const OUTILS_JACQUARD = new Set\(\('telecharger_pieces_jointes immich_importer /.test(patch) && /\+const OUTILS_SOURCE_EXTERNE = .*'telecharger_pieces_jointes'/.test(patch));

rmSync(base, { recursive: true, force: true });
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
