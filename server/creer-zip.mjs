// Création d'une archive .zip dans le dossier du projet, sans bac à sable ni carte d'accord (Fiche 8a, 07/12/2026).
// Cas réel : fil Études M2 73e39b31 (L’utilisateur demande un zip de son exposé → carte Q224 bac à sable → échec).
// Sécurité :
//   - sources et destination strictement confinées au dossier réel du projet (realpathSync) ;
//   - chemins absolus, « .. », liens symboliques pointant hors projet et zones protégées/secrets refusés ;
//   - jamais d'écrasement d'un fichier existant (cheminLibre : archive-2.zip) ;
//   - nombre de fichiers, taille par fichier et taille totale plafonnés.
// Réutilise ecrireZip de server/bureautique-zip.mjs (deflate/stocké, noms UTF-8, zéro dépendance externe).
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { ecrireZip } from './bureautique-zip.mjs';
import { cheminLibre } from './bureautique.mjs';

export const MAX_FICHIERS_ZIP = 2000;
export const MAX_TAILLE_FICHIER_ZIP = 50 * 1024 * 1024;  // 50 Mo par fichier
export const MAX_TAILLE_TOTALE_ZIP = 100 * 1024 * 1024;  // 100 Mo non compressés au total
export const MAX_PROFONDEUR_ZIP = 25;

const DEJA_COMPRESSE = new Set([
  '.zip', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif',
  '.mp4', '.webm', '.mov', '.mkv', '.mp3', '.m4a', '.ogg', '.flac',
  '.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp',
]);

// Zones protégées et secrets jamais inclus dans une archive (ni en source ni en destination).
const RE_SEGMENT_INTERDIT = /^(\.git|\.claude|\.codex|\.gemini|\.jacquard|_prive|\.versions|\.ssh|\.gnupg|\.aws|_sauvegardes[^/]*|_corbeille[^/]*)$/i;
const RE_FICHIER_INTERDIT = /^(\.env(\..+)?|\.claude\.json|jacquard\.db(-wal|-shm|-journal)?|regles-autorisees\.json|pc-jeton\.sha256|id_(rsa|ed25519|ecdsa|dsa)(\.pub)?|.*\.(pem|key|p12|pfx))$/i;
const RE_NOM_SECRET = /(credentials|secret|token)/i;
const RE_ABS_PROTEGE = /\/(data\/(jacquard\.db|instantanes|deploiements|versions|competences)|config\/(protege|regles)\.yaml|vaultwarden|forgejo|restic)(\/|$)|^\/home\/node(\/|$)/i;
const RE_BRUIT_DOSSIER = /^(node_modules|__pycache__|\.apercus)$/i;

function err(status, message) {
  return Object.assign(new Error(message), { status });
}

const normRel = p => String(p ?? '').replace(/\\/g, '/').trim();

export function estZoneProtegee(cheminRel, cheminAbs = '') {
  const rel = normRel(cheminRel).replace(/^\/+/, '');
  const segs = rel.split('/').filter(Boolean);
  for (const s of segs) if (RE_SEGMENT_INTERDIT.test(s)) return true;
  const nom = segs.at(-1) || '';
  if (nom && (RE_FICHIER_INTERDIT.test(nom) || RE_NOM_SECRET.test(nom))) return true;
  if (cheminAbs && RE_ABS_PROTEGE.test(String(cheminAbs).replace(/\\/g, '/'))) return true;
  return false;
}

function dansBase(baseReelle, cibleReelle) {
  const r = relative(baseReelle, cibleReelle);
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

function cheminRelatifStrict(brut, label) {
  const s = normRel(brut);
  if (!s) throw err(400, `${label} vide`);
  if (s.includes('\0')) throw err(400, `${label} invalide`);
  if (isAbsolute(s) || /^[a-zA-Z]:/.test(s) || s.startsWith('/')) throw err(403, `${label} hors du dossier du projet : chemin relatif attendu`);
  const segs = s.split('/');
  if (segs.some(x => x === '..')) throw err(403, `${label} hors du dossier du projet : « .. » refusé`);
  return s.replace(/\/+$/, '') || '.';
}

function ancetreExistant(cheminAbs) {
  let cur = cheminAbs;
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur;
}

function matchExclure(rel, nom, motifs) {
  for (const m of motifs) {
    if (!m) continue;
    if (nom === m || rel === m || rel.startsWith(`${m}/`)) return true;
    if (m.startsWith('*.') && nom.toLowerCase().endsWith(m.slice(1).toLowerCase())) return true;
  }
  return false;
}

/**
 * Crée une archive .zip dans le dossier `base` du projet.
 * @param {object} o
 * @param {string} o.base - dossier racine du projet
 * @param {string|string[]} o.sources - fichiers ou dossiers (chemins relatifs au projet)
 * @param {string} o.destination - chemin .zip de sortie (relatif au projet)
 * @param {string[]} [o.exclure] - noms, préfixes ou motifs `*.ext` à exclure
 * @param {number} [o.maxFichiers]
 * @param {number} [o.maxTailleFichier]
 * @param {number} [o.maxTailleTotale]
 */
export function creerArchiveZip({
  base,
  sources,
  destination,
  exclure = [],
  maxFichiers = MAX_FICHIERS_ZIP,
  maxTailleFichier = MAX_TAILLE_FICHIER_ZIP,
  maxTailleTotale = MAX_TAILLE_TOTALE_ZIP,
} = {}) {
  if (!base || !existsSync(base)) throw err(400, 'dossier du projet introuvable');
  const baseReelle = realpathSync(base);

  const listeSources = Array.isArray(sources) ? sources : (typeof sources === 'string' && sources.trim() ? [sources] : []);
  if (!listeSources.length) throw err(400, 'sources : donne au moins un fichier ou un dossier du projet');

  const destRelBrut = cheminRelatifStrict(destination, 'destination');
  if (!/\.zip$/i.test(destRelBrut)) throw err(400, 'destination : doit finir par .zip');
  if (estZoneProtegee(destRelBrut, resolve(baseReelle, destRelBrut))) throw err(403, 'destination dans une zone protégée refusée');

  const destAbsInitiale = resolve(baseReelle, destRelBrut);
  if (!dansBase(baseReelle, destAbsInitiale)) throw err(403, 'destination hors du dossier du projet');
  // Vérifier l'ancêtre existant le plus proche AVANT tout mkdir (empêche de traverser un lien symbolique hors projet).
  const ancetre = ancetreExistant(dirname(destAbsInitiale));
  let ancetreReel;
  try { ancetreReel = realpathSync(ancetre); } catch { throw err(403, 'dossier de destination invalide'); }
  if (!dansBase(baseReelle, ancetreReel)) throw err(403, 'destination hors du dossier du projet (lien symbolique)');

  const motifsExclure = (Array.isArray(exclure) ? exclure : []).map(x => normRel(x).replace(/^\/+|\/+$/g, '')).filter(Boolean);

  // Résoudre et contrôler toutes les sources avant d'écrire quoi que ce soit.
  const destAbsNorm = resolve(baseReelle, destRelBrut);
  const fichiersBruts = []; // { abs, relProjet, nomArchive, taille }
  const ignores = [];
  const vusAbs = new Set();
  let tailleTotale = 0;

  const ajouterFichier = (reel, relProjet, nomArchive, taille) => {
    if (vusAbs.has(reel)) return;
    if (reel === destAbsNorm) return;
    if (fichiersBruts.length >= maxFichiers) throw err(413, `archive plafonnée à ${maxFichiers} fichiers`);
    if (taille > maxTailleFichier) throw err(413, `fichier trop volumineux pour creer_zip (${relProjet} : ${Math.round(taille / 1048576)} Mo, plafond ${Math.round(maxTailleFichier / 1048576)} Mo)`);
    if (tailleTotale + taille > maxTailleTotale) throw err(413, `taille totale plafonnée à ${Math.round(maxTailleTotale / 1048576)} Mo pour creer_zip`);
    vusAbs.add(reel);
    tailleTotale += taille;
    fichiersBruts.push({ abs: reel, relProjet, nomArchive, taille });
  };

  const parcourirDossier = (dirReel, prefixeArchive, profondeur) => {
    if (profondeur > MAX_PROFONDEUR_ZIP) throw err(413, `arborescence trop profonde (plafond ${MAX_PROFONDEUR_ZIP} niveaux)`);
    const items = readdirSync(dirReel, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
    for (const it of items) {
      const childAbs = join(dirReel, it.name);
      const relProjet = relative(baseReelle, childAbs).split(/[\\/]/).join('/');
      if (childAbs === destAbsNorm) continue;
      if (RE_BRUIT_DOSSIER.test(it.name) || estZoneProtegee(relProjet, childAbs)) {
        ignores.push(relProjet);
        continue;
      }
      if (matchExclure(relProjet, it.name, motifsExclure)) {
        ignores.push(relProjet);
        continue;
      }
      const lst = lstatSync(childAbs);
      if (lst.isSymbolicLink()) {
        let cibleReelle;
        try { cibleReelle = realpathSync(childAbs); } catch { throw err(403, `lien symbolique illisible ou hors projet : ${relProjet}`); }
        if (!dansBase(baseReelle, cibleReelle)) throw err(403, `lien symbolique hors du dossier du projet refusé : ${relProjet}`);
        if (estZoneProtegee(relative(baseReelle, cibleReelle).split(/[\\/]/).join('/'), cibleReelle)) throw err(403, `lien symbolique vers une zone protégée refusé : ${relProjet}`);
        const st = lstatSync(cibleReelle);
        const nomDansZip = prefixeArchive ? `${prefixeArchive}/${it.name}` : it.name;
        if (st.isDirectory()) parcourirDossier(cibleReelle, nomDansZip, profondeur + 1);
        else if (st.isFile()) ajouterFichier(cibleReelle, relProjet, nomDansZip, st.size);
        continue;
      }
      const nomDansZip = prefixeArchive ? `${prefixeArchive}/${it.name}` : it.name;
      if (lst.isDirectory()) parcourirDossier(childAbs, nomDansZip, profondeur + 1);
      else if (lst.isFile()) ajouterFichier(childAbs, relProjet, nomDansZip, lst.size);
    }
  };

  for (const s of listeSources) {
    const rel = cheminRelatifStrict(s, 'source');
    const abs = resolve(baseReelle, rel);
    if (!dansBase(baseReelle, abs)) throw err(403, `source hors du dossier du projet : ${rel}`);
    if (rel !== '.' && estZoneProtegee(rel, abs)) throw err(403, `zone protégée ou fichier sensible refusé : ${rel}`);
    if (!existsSync(abs)) throw err(404, `source introuvable dans le projet : ${rel}`);
    let reel;
    try { reel = realpathSync(abs); } catch { throw err(403, `source illisible : ${rel}`); }
    if (!dansBase(baseReelle, reel)) throw err(403, `source hors du dossier du projet (lien symbolique) : ${rel}`);
    const relReel = relative(baseReelle, reel).split(/[\\/]/).join('/');
    if (relReel && estZoneProtegee(relReel, reel)) throw err(403, `zone protégée ou fichier sensible refusé : ${rel}`);
    const st = lstatSync(reel);
    if (st.isDirectory()) {
      const prefixe = rel === '.' ? '' : basename(reel);
      parcourirDossier(reel, prefixe, 0);
    } else if (st.isFile()) {
      ajouterFichier(reel, relReel, basename(reel), st.size);
    } else {
      throw err(400, `source non prise en charge (ni fichier ni dossier) : ${rel}`);
    }
  }

  if (!fichiersBruts.length) throw err(400, 'aucun fichier à archiver');

  // Si deux fichiers d'origine différente ont le même nom dans l'archive, garder leur chemin relatif complet pour éviter toute collision.
  const comptes = new Map();
  for (const f of fichiersBruts) comptes.set(f.nomArchive, (comptes.get(f.nomArchive) || 0) + 1);
  const entrees = fichiersBruts.map(f => {
    const nom = (comptes.get(f.nomArchive) > 1 ? f.relProjet : f.nomArchive).replace(/^\/+/, '');
    const donnees = readFileSync(f.abs);
    const stocke = DEJA_COMPRESSE.has(extname(nom).toLowerCase());
    return { nom, donnees, stocke };
  });

  const buf = ecrireZip(entrees);

  mkdirSync(dirname(destAbsInitiale), { recursive: true });
  const dirReel = realpathSync(dirname(destAbsInitiale));
  if (!dansBase(baseReelle, dirReel)) throw err(403, 'destination hors du dossier du projet');
  const cible = cheminLibre(join(dirReel, basename(destAbsInitiale)));
  const tmp = `${cible}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, buf);
  renameSync(tmp, cible);

  const fichier = relative(baseReelle, cible).split(/[\\/]/).join('/');
  return {
    ok: true,
    fichier,
    fichiers: entrees.length,
    taille_archive: buf.length,
    taille_originale: tailleTotale,
    entrees: entrees.slice(0, 50).map(e => e.nom),
    ...(entrees.length > 50 ? { entrees_tronquees: entrees.length - 50 } : {}),
    ...(ignores.length ? { ignores: ignores.slice(0, 20) } : {}),
  };
}
