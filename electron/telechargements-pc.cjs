// Récupérer un fichier du dossier Téléchargements du PC (accord B du 30/11) : LECTURE SEULE, racine fixée sur ce PC
// (app.getPath('downloads'), jamais un chemin venu du NAS). Chargé par electron/executeur-pc.cjs ; testé sans Electron.
//  - nom simple : ni « / » ni « \ » ni « .. » ni « : » ; joker « * » permis, au plus 20 fichiers ;
//  - realpath de chaque fichier : un lien symbolique ou une jonction qui sort de Téléchargements est refusé ;
//  - zones toujours protégées (server/zones-protegees-pc.cjs) et fichiers de secrets refusés (.kdbx, credentials, .env, clés…) ;
//  - 50 Mo par fichier, 100 Mo au total ; aucune écriture ni suppression sur le PC.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MAX_FICHIERS = 20;
const MAX_OCTETS = 50 * 1024 * 1024;
const MAX_TOTAL = 100 * 1024 * 1024;
const SECRETS = /\.(kdbx?|pem|key|p12|pfx|ppk|asc|gpg|ovpn)$|(^|[\\/])(id_(rsa|dsa|ecdsa|ed25519)|\.env[^\\/]*|\.netrc|\.npmrc|\.pgpass)$|credentials|passw(or)?d|secret|token|\.git-credentials|wallet\.dat|cookies?\.sqlite|login data|logins\.json|key4\.db/i;

/** Contrôle du nom demandé (sans toucher au disque). Rend { motif: RegExp } ou { refus }. */
function verifierNom(nom) {
  const n = String(nom ?? '');
  if (!n.trim() || n.length > 200) return { refus: 'nom vide ou trop long' };
  if (/[\\/:]|\.\.|[\x00-\x1f"<>|?]/.test(n)) return { refus: 'nom simple seulement : pas de dossier, de « .. », de « : » ni de chemin' };
  if (/^\.+$/.test(n.trim())) return { refus: 'nom invalide' };
  const rx = '^' + n.trim().split('*').map(x => x.replace(/[.+^${}()|[\]\\?]/g, '\\$&')).join('[^\\\\/]*') + '$';
  return { motif: new RegExp(rx, 'i'), joker: n.includes('*') };
}

/**
 * Choisit les fichiers à rendre. o = { racine, nom, zones? (module zones-protegees-pc), fs?, plateforme? }.
 * Rend { fichiers: [{ nom, chemin, taille }], refuses: [{ nom, raison }], erreur? } (rien n'est lu en entier ici).
 */
function choisir({ racine, nom, zones = null, fsys = fs, plateforme = process.platform }) {
  const v = verifierNom(nom);
  if (v.refus) return { fichiers: [], refuses: [], erreur: v.refus };
  let reelleRacine;
  try { reelleRacine = fsys.realpathSync(racine); } catch { return { fichiers: [], refuses: [], erreur: 'dossier Téléchargements introuvable sur ce PC' }; }
  const P = plateforme === 'win32' ? path.win32 : path.posix;
  const dedans = f => { const r = P.relative(reelleRacine, f); return !!r && !r.startsWith('..') && !P.isAbsolute(r); };
  let noms; try { noms = fsys.readdirSync(reelleRacine); } catch (e) { return { fichiers: [], refuses: [], erreur: `lecture impossible : ${e.message}` }; }
  const trouves = noms.filter(x => v.motif.test(x)).sort();
  if (!trouves.length) return { fichiers: [], refuses: [], erreur: `aucun fichier « ${nom} » dans Téléchargements` };
  const fichiers = [], refuses = [];
  let total = 0;
  for (const x of trouves) {
    if (fichiers.length >= MAX_FICHIERS) { refuses.push({ nom: x, raison: `plus de ${MAX_FICHIERS} fichiers : les suivants sont ignorés` }); continue; }
    const brut = P.join(reelleRacine, x);
    let reel, st;
    try { reel = fsys.realpathSync(brut); st = fsys.statSync(reel); } catch { refuses.push({ nom: x, raison: 'illisible' }); continue; }
    if (!dedans(reel)) { refuses.push({ nom: x, raison: 'lien qui sort de Téléchargements : refusé' }); continue; }
    if (!st.isFile()) { refuses.push({ nom: x, raison: 'pas un fichier' }); continue; }
    if (SECRETS.test(x) || SECRETS.test(P.basename(reel))) { refuses.push({ nom: x, raison: 'fichier de secrets (clé, identifiants, coffre) : refusé' }); continue; }
    const z = zones && zones.zoneDe ? zones.zoneDe(reel) : null;
    if (z) { refuses.push({ nom: x, raison: `zone toujours protégée : ${z}` }); continue; }
    if (st.size > MAX_OCTETS) { refuses.push({ nom: x, raison: `trop gros (${Math.round(st.size / 1048576)} Mo, maximum 50 Mo)` }); continue; }
    if (total + st.size > MAX_TOTAL) { refuses.push({ nom: x, raison: 'total de 100 Mo dépassé' }); continue; }
    total += st.size;
    fichiers.push({ nom: x, chemin: reel, taille: st.size });
  }
  return { fichiers, refuses };
}

module.exports = { choisir, verifierNom, SECRETS, MAX_FICHIERS, MAX_OCTETS, MAX_TOTAL };
