// Explorateur de fichiers de Jacquard (01/12/2026, demande de l’utilisateur) : un module « Fichiers » pour parcourir le NAS et le
// PC, avec aperçu, téléchargement, recherche et « Ouvrir sur le PC » ; et un seul endroit qui comprend n'importe quel chemin
// cité par Jacquard (\\nas\…, /mnt/nas/…, /volume1/…, ~/Projets/…, C:\…, /home/…, donnees/… d'un projet).
//
// NAS : lu directement, SEULEMENT dans les racines du NAS déjà données à Jacquard (config racines), et jamais :
//   fichiers cachés, Suivi/_prive, Brut/conversations, Brut/corpus/proprio, sauvegardes, corbeilles, .versions, coffre,
//   dépôts, secrets (jetons, .env, bases). Administratif : les noms seulement, le contenu ne s'ouvre pas.
// PC : par l'appli Jacquard du PC (travaux « pc_outil » : lieux, lister, chercher, recuperer, ouvrir_fichier), qui revérifie
//   tout de son côté (dossiers permis dans Mode › Accès, zones toujours protégées). Windows ou Linux : l'appli dit le sien.
// Tout est en lecture, sauf « Ouvrir sur le PC » (lance le fichier avec l'appli par défaut du PC, jamais un programme) et
// « Déplacer » (01/12 soir, demande de l’utilisateur : « glisser de vrais fichiers d'un dossier à un autre comme dans Windows ») :
// geste de l’utilisateur dans l'interface seulement (jamais d'un agent), jamais d'écrasement, jamais hors des emplacements, rien
// dans Brut ni Administratif, rien ne sort de Suivi ; annulable (la réponse donne le geste inverse) et noté au journal d'audit.
import { existsSync, statSync, realpathSync, createReadStream, mkdirSync, rmSync, readdirSync, copyFileSync, renameSync, cpSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute, basename, extname, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { traduireChemin } from './chemins.mjs';
import { servirZip } from './archive-zip.mjs';

// ---------- Ce que l'explorateur ne montre jamais ----------
const INTERDITS = [
  /(^|\/)\.[^/]/,                                                   // fichiers et dossiers cachés (.git, .ssh, .env…)
  /(^|\/)Suivi\/_prive(\/|$)/i, /(^|\/)_prive(\/|$)/i,               // faits privés N3
  /(^|\/)Brut\/conversations(\/|$)/i, /(^|\/)Brut\/corpus\/proprio(\/|$)/i,
  /(^|\/)(_?sauvegardes?[^/]*|backups?|restic|_corbeille[^/]*|[^/]*-sauvegardes)(\/|$)/i,
  /(^|\/)(vaultwarden|bitwarden|forgejo)(\/|$)/i,
  /(^|\/)data\/(versions|instantanes|deploiements)(\/|$)/i,
  /forgejo-token|credentials|auth\.json|oauth|token|phrase\.hash|\.kdbx$|\.db(-wal|-shm|-journal)?$|\.env(\.|$)|id_(rsa|ed25519)/i,
];
/** Raison du refus (texte) ou null : chemin avec des « / ». */
export function refusExplorateur(chemin) {
  const c = String(chemin || '').replace(/\\/g, '/');
  return INTERDITS.some(r => r.test(c)) ? 'emplacement protégé : pas dans l’explorateur' : null;
}
// Programmes : jamais lancés par « Ouvrir sur le PC ».
export const EXECUTABLE = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|cpl|jar|sh|bash|run|bin|appimage|desktop|deb|rpm|py|pyw|pl|rb|command|app)$/i;

const slug = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sansAccents = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const sous = (c, base) => { const r = relative(base, c); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };

/**
 * Lieux du NAS à partir des racines de Jacquard : une racine contenue dans une autre (Projets Jacquard dans Projets) devient un
 * raccourci de la plus large, pour que le chemin affiché soit toujours complet.
 * racines : [{ nom, reel, droit }]. Rend { lieux: [{ id, nom, dir, nomsSeulement }], raccourcis: [{ nom, lieu, chemin }] }.
 */
export function lieuxNas(racines) {
  const rs = racines.filter(r => r?.reel).map(r => ({ ...r, dir: resolve(r.reel) }));
  const lieux = [], raccourcis = [];
  for (const r of rs) {
    const parent = rs.filter(x => x !== r && x.dir !== r.dir && sous(r.dir, x.dir)).sort((a, b) => a.dir.length - b.dir.length)[0];
    if (parent) raccourcis.push({ nom: r.nom, lieu: `nas-${slug(parent.nom)}`, chemin: relative(parent.dir, r.dir).split(/[\\/]/).join('/') });
    else lieux.push({ id: `nas-${slug(r.nom)}`, nom: r.nom, dir: r.dir, nomsSeulement: r.droit === 'sur_accord' });
  }
  return { lieux, raccourcis };
}

/**
 * Comprend un chemin écrit par Jacquard (ou collé par l’utilisateur) et dit où il est.
 *  o = { lieux (lieuxNas().lieux), root (code de Jacquard, pour les profils de machines), traduireConf (chemins de config),
 *        hote ({ racine: chemin de l'hôte du NAS }), nasProfil ({ racine: chemin dans le conteneur }), dossierProjet (pid → dossier) }
 * Rend { lieu, chemin (relatif au lieu, avec « / »), dossier: bool|null } pour le NAS, { lieu: 'pc', chemin } pour le PC, ou
 * { erreur }.
 */
export function resoudreChemin(brut, o) {
  let s = String(brut ?? '').trim().replace(/^[`'"«\s]+|[`'"»\s]+$/g, '').replace(/[.,;:!?)\]]+$/, '');
  if (!s || s.length > 1000 || /[\n\r\0]/.test(s) || /^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return { erreur: 'pas un chemin' };
  const finSep = /[\\/]$/.test(s);
  const candidats = [];
  const ajouter = c => { if (c && !candidats.includes(c)) candidats.push(c); };
  // \\nas\Projets\… (sans donnees) : même partage que \\nas\donnees\Projets\…
  const unc = s.match(/^\\\\([^\\/]+)[\\/]([^\\/]+)(.*)$/);
  if (unc && !/^donnees$/i.test(unc[2])) s = `\\\\${unc[1]}\\donnees\\${unc[2]}${unc[3]}`;
  if (/^~[\\/]/.test(s) && o.hote?.maison) s = join(o.hote.maison, s.slice(2)).replace(/\\/g, '/');
  // Chemins d'une machine (PC Windows, PC Ubuntu) → NAS par la table des profils (config/machines).
  for (const m of ['pc-windows', 'pc-ubuntu']) { try { ajouter(traduireChemin(o.root, s, m, 'nas')); } catch {} }
  // Chemins vus de l'hôte du NAS (/volume1/@home/utilisateur/…).
  for (const [r, h] of Object.entries(o.hote || {})) {
    if (r === 'maison' || !o.nasProfil?.[r]) continue;
    const hn = String(h).replace(/\/$/, '');
    if (s === hn || s.startsWith(hn + '/')) ajouter(o.nasProfil[r] + s.slice(hn.length));
  }
  // Chemins connus de la configuration (anciens montages, data/projets…).
  try { const t = o.traduireConf?.(s); if (t && t !== s) ajouter(t); } catch {}
  if (s.startsWith('/')) ajouter(s);
  // Relatif : dans le dossier du projet (donnees/…, livrables/…).
  if (!/^([a-z]:)?[\\/]/i.test(s) && !s.startsWith('\\\\') && o.pid && o.dossierProjet) {
    try { ajouter(join(o.dossierProjet(o.pid), s.replace(/\\/g, '/'))); } catch {}
  }
  for (const c of candidats) {
    const abs = resolve(c.replace(/\\/g, '/'));
    const lieu = o.lieux.find(l => sous(abs, l.dir));
    if (!lieu) continue;
    const rel = relative(lieu.dir, abs).split(/[\\/]/).filter(Boolean).join('/');
    if (refusExplorateur(rel) || refusExplorateur(abs)) return { erreur: 'emplacement protégé : pas dans l’explorateur' };
    let dossier = finSep ? true : null, existe = false;
    try { const st = statSync(abs); existe = true; dossier = st.isDirectory(); } catch {}
    return { lieu: lieu.id, chemin: rel, dossier, existe };
  }
  // Pas sur le NAS : chemin du PC (lettre de lecteur, /home/…, /media/…) ?
  if (/^[a-z]:[\\/]/i.test(s) || /^\/(home|media|mnt|Users|opt|srv|tmp)\//.test(s)) return { lieu: 'pc', chemin: s, dossier: finSep ? true : null };
  return { erreur: 'chemin hors des emplacements que Jacquard peut montrer' };
}

/** Le même endroit du NAS écrit pour le PC : Windows (\\nas\donnees\…) et Linux (/mnt/nas/…). */
export function cheminsPC(root, abs) {
  const o = {};
  for (const [k, m] of [['windows', 'pc-windows'], ['linux', 'pc-ubuntu']]) { try { o[k] = traduireChemin(root, abs, 'nas', m) || null; } catch { o[k] = null; } }
  return o;
}

// Recherche par nom sous un dossier (largeur d'abord), bornée : profondeur, nombre d'entrées vues, temps, résultats.
export async function chercherNoms(dir, q, { racine = dir, max = 200, vus = 30000, profondeur = 8, delaiMs = 4000, refus = refusExplorateur } = {}) {
  const mots = sansAccents(q).split(/\s+/).filter(Boolean);
  if (!mots.length) return { resultats: [], tronque: false };
  const fin = Date.now() + delaiMs, out = [];
  let file = [{ d: dir, p: 0 }], n = 0, tronque = false;
  while (file.length) {
    const suivante = [];
    for (const { d, p } of file) {
      if (Date.now() > fin || n > vus || out.length >= max) { tronque = true; break; }
      let es; try { es = await readdir(d, { withFileTypes: true }); } catch { continue; }
      for (const e of es) {
        n++;
        const abs = join(d, e.name), rel = relative(racine, abs).split(/[\\/]/).join('/');
        if (refus(rel)) continue;
        const nom = sansAccents(e.name);
        if (mots.every(m => nom.includes(m))) {
          let st = null; try { st = await stat(abs); } catch {}
          out.push({ chemin: rel, nom: e.name, dossier: e.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() || null });
          if (out.length >= max) { tronque = true; break; }
        }
        if (e.isDirectory() && p < profondeur) suivante.push({ d: abs, p: p + 1 });
      }
    }
    if (tronque) break;
    file = suivante;
  }
  return { resultats: out, tronque };
}

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', pdf: 'application/pdf', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', webm: 'video/webm', mp4: 'video/mp4', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8', json: 'text/plain; charset=utf-8' };
const TEXTE = /\.(md|txt|csv|tsv|json|jsonl|ya?ml|log|py|js|mjs|ts|tsx|css|c|cpp|h|sh|xml|ini|toml|srt|vtt|mmd|d2|dot|puml|scad|diapos\.yaml)$/i;

/**
 * Routes /api/fichiers/… (compte principal connecté uniquement).
 * d = { racines, root, traduireConf, hote, nasProfil, dossierProjet, owns, PC, cmdPC, reception, apercuBureautique, pagePdf,
 *       json, readBody, audit, cacheDir }
 */
export function createExplorateur(d) {
  const L = () => lieuxNas(d.racines);
  const lieuDe = id => L().lieux.find(l => l.id === id) || null;
  const pcEnLigne = () => existsSync(d.PC.fichier) && Date.now() - d.PC.vu < 20000;
  const pcCapable = () => (d.PC.capacites || []).includes('explorateur');
  const osPC = () => (d.PC.os === 'windows' ? 'windows' : 'linux');

  // Fichier du NAS : chemin réel vérifié (dans le lieu, liens symboliques compris), ou { status, error }.
  function cibleNas(lieuId, rel, { contenu = false } = {}) {
    const l = lieuDe(lieuId); if (!l) return { status: 404, error: 'emplacement inconnu' };
    const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (refusExplorateur(r)) return { status: 403, error: 'emplacement protégé : pas dans l’explorateur' };
    if (contenu && l.nomsSeulement) return { status: 403, error: `${l.nom} : les noms seulement, le contenu ne s’ouvre pas ici` };
    const full = resolve(l.dir, r);
    if (!existsSync(full)) return { status: 404, error: 'introuvable (supprimé, renommé ou déplacé ?)' };
    let reel; try { reel = realpathSync(full); } catch { return { status: 404, error: 'introuvable' }; }
    if (!sous(reel, realpathSync(l.dir)) || refusExplorateur(reel)) return { status: 403, error: 'chemin interdit' };
    return { lieu: l, full, rel: r };
  }

  // Travail sur le PC par l'appli Jacquard (attend sa réponse) : rend l'objet renvoyé par l'appli, ou lève une erreur lisible.
  async function surPC(outil, params, { delaiMs = 20000 } = {}) {
    if (!existsSync(d.PC.fichier)) throw Object.assign(new Error('aucun PC associé (Réglages › PC)'), { status: 409 });
    if (!pcEnLigne()) throw Object.assign(new Error('le PC est éteint ou l’appli Jacquard y est fermée'), { status: 409 });
    if (!pcCapable()) throw Object.assign(new Error('l’appli Jacquard du PC est trop ancienne pour l’explorateur : installe la nouvelle'), { status: 409 });
    // Les travaux de l'explorateur ne servent qu'à l'affichage : ceux finis depuis plus d'une heure sont effacés.
    try { d.db?.raw.prepare(`DELETE FROM pc_travaux WHERE titre = 'explorateur' AND statut NOT IN ('pret', 'en_cours') AND cree_le < ?`).run(new Date(Date.now() - 3600e3).toISOString()); } catch {}
    const id = d.cmdPC.creerOutilPC({ owner: 'proprio', project_id: null, thread_id: null, outil, params, titre: 'explorateur' });
    const fin = await d.cmdPC.attendreTelechargement(id, { delaiMs, dossier: d.reception });
    let o = {}; try { o = JSON.parse(fin.sortie || '{}'); } catch {}
    if (fin.statut === 'expire') throw Object.assign(new Error('le PC n’a pas répondu à temps'), { status: 504 });
    if (o.erreur || fin.code) { for (const f of fin.fichiers) try { rmSync(f, { force: true }); } catch {} throw Object.assign(new Error(o.erreur || 'échec sur le PC'), { status: 400 }); }
    return { ...o, _fichiers: fin.fichiers, _id: id };
  }

  // Copie locale d'un fichier du PC pour l'aperçu (10 minutes) : <cache>/<empreinte>/<nom>.
  const CACHE_MS = 10 * 60e3;
  async function copiePC(chemin) {
    const h = createHash('sha256').update(String(chemin)).digest('hex').slice(0, 24);
    const dossier = join(d.cacheDir, h);
    try {
      const f = readdirSync(dossier)[0];
      if (f && Date.now() - statSync(join(dossier, f)).mtimeMs < CACHE_MS) return join(dossier, f);
    } catch {}
    const r = await surPC('recuperer', { chemin }, { delaiMs: 120000 });
    const src = r._fichiers[0]; if (!src) throw Object.assign(new Error('rien reçu du PC'), { status: 502 });
    rmSync(dossier, { recursive: true, force: true }); mkdirSync(dossier, { recursive: true });
    const dest = join(dossier, basename(src)); copyFileSync(src, dest);
    try { rmSync(dirname(src), { recursive: true, force: true }); } catch {}
    return dest;
  }
  function nettoyerCache() {
    try { for (const h of readdirSync(d.cacheDir)) { const p = join(d.cacheDir, h); if (Date.now() - statSync(p).mtimeMs > CACHE_MS) rmSync(p, { recursive: true, force: true }); } } catch {}
  }

  function envoyerFichier(res, full, nom, { telecharger = false } = {}) {
    const ext = extname(nom).slice(1).toLowerCase();
    const type = telecharger ? 'application/octet-stream' : (TYPES[ext] || 'application/octet-stream');
    res.writeHead(200, {
      'content-type': type, 'content-length': statSync(full).size, 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff',
      'last-modified': statSync(full).mtime.toUTCString(),
      'content-security-policy': (type.startsWith('text/html') ? "sandbox allow-scripts; script-src 'unsafe-inline';" : 'sandbox;') + " default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline' 'self'; font-src data:; media-src 'self'",
      ...(type === 'application/octet-stream' ? { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nom)}` } : {}),
    });
    createReadStream(full).pipe(res);
  }

  async function servirBrut(res, full, nom, q, racine, req) {
    // Intérieur d'une archive .zip, comme un dossier (server/archive-zip.mjs) : ?zip=liste, ?entree=<chemin>.
    if (req && await servirZip(req, res, full, q, { json: d.json, apercuBureautique: d.apercuBureautique, pagePdf: d.pagePdf, cacheDir: join(d.cacheDir, '..', 'zip-cache') })) return;
    if (q('office') === '1') { try { return d.json(res, 200, await d.apercuBureautique(full, { racines: [racine] })); } catch (e) { return d.json(res, 422, { error: e.message }); } }
    if (q('pdfpage')) { try { const png = d.pagePdf(full, q('pdfpage')); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' }); return res.end(png); } catch (e) { return d.json(res, 422, { error: e.message }); } }
    return envoyerFichier(res, full, nom, { telecharger: q('telecharger') === '1' });
  }

  // Déplacer un fichier ou un dossier dans un autre dossier (même nom). NAS → NAS (renommage, ou copie puis retrait de la
  // source entre deux partages), PC → PC (par l'appli du PC, qui revérifie ses dossiers permis). Rend { ok, avant, apres,
  // retour } (retour = l'appel qui annule) ou { status, error }.
  async function deplacer(lieu, chemin, versLieu, vers, nomVoulu) {
    if ((lieu === 'pc') !== (versLieu === 'pc')) return { status: 400, error: 'du NAS vers le PC (ou l’inverse) : télécharge puis dépose le fichier, l’explorateur ne déplace pas entre les deux' };
    if (lieu === 'pc') {
      const sep = /\\/.test(chemin) || /^[a-z]:/i.test(vers) ? '\\' : '/';
      const nom = nomVoulu || chemin.split(/[\\/]/).filter(Boolean).pop();
      if (!nom || /[\\/]/.test(nom)) return { status: 400, error: 'nom invalide' };
      const dest = vers.replace(/[\\/]+$/, '') + sep + nom;
      const norme = c => c.replace(/[\\/]+$/, '').toLowerCase();
      if (norme(dest) === norme(chemin)) return { status: 400, error: 'déjà dans ce dossier' };
      if (norme(vers).startsWith(norme(chemin) + sep) || norme(vers) === norme(chemin)) return { status: 400, error: 'un dossier ne va pas dans lui-même' };
      const r = await surPC('deplacer', { source: chemin, vers: dest }, { delaiMs: 30000 });
      const apres = r.deplace?.apres || dest;
      return { ok: true, lieu, avant: chemin, apres, retour: { lieu, chemin: apres, vers_lieu: lieu, vers: chemin.slice(0, Math.max(chemin.lastIndexOf('\\'), chemin.lastIndexOf('/'))) || chemin, nom } };
    }
    const src = cibleNas(lieu, chemin);
    if (src.error) return src;
    if (!src.rel) return { status: 400, error: 'un emplacement entier ne se déplace pas' };
    const dst = cibleNas(versLieu, vers);
    if (dst.error) return { status: dst.status, error: `destination : ${dst.error}` };
    if (!statSync(dst.full).isDirectory()) return { status: 400, error: 'la destination n’est pas un dossier' };
    for (const [c, quoi] of [[src, 'source'], [dst, 'destination']]) {
      if (c.lieu.nomsSeulement) return { status: 403, error: `${quoi} : ${c.lieu.nom}, les noms seulement, rien ne s’y déplace ici` };
      if (/^brut$/i.test(c.lieu.nom)) return { status: 403, error: `${quoi} : Brut est l’archive brute, écrite par Jacquard seulement` };
    }
    if (/^suivi$/i.test(src.lieu.nom) && src.lieu.id !== dst.lieu.id) return { status: 403, error: 'rien ne sort de Suivi (journal de vie) : range-le à l’intérieur de Suivi' };
    const nom = nomVoulu || basename(src.full);
    if (!nom || /[\\/]/.test(nom) || nom.startsWith('.')) return { status: 400, error: 'nom invalide' };
    const cible = join(dst.full, nom);
    const relDst = relative(dst.lieu.dir, cible).split(/[\\/]/).join('/');
    if (refusExplorateur(relDst) || refusExplorateur(cible)) return { status: 403, error: 'destination protégée' };
    if (realpathSync(src.full) === realpathSync(dst.full) || sous(realpathSync(dst.full), realpathSync(src.full))) return { status: 400, error: 'un dossier ne va pas dans lui-même' };
    if (dirname(src.full) === dst.full && nom === basename(src.full)) return { status: 400, error: 'déjà dans ce dossier' };
    if (existsSync(cible)) return { status: 409, error: `« ${nom} » existe déjà dans ce dossier : rien n’est écrasé` };
    try { renameSync(src.full, cible); }
    catch (e) {
      if (e.code === 'EROFS' || e.code === 'EACCES' || e.code === 'EPERM') return { status: 403, error: `${e.code === 'EROFS' ? 'dossier en lecture seule pour Jacquard' : 'droits insuffisants'} (${src.lieu.nom}) : rien n’a bougé` };
      if (e.code !== 'EXDEV') return { status: 500, error: `déplacement impossible (${e.code || e.message}) : rien n’a bougé` };
      // Deux partages différents : copie complète, vérifiée, puis retrait de la source.
      try { cpSync(src.full, cible, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true }); }
      catch (e2) { try { rmSync(cible, { recursive: true, force: true }); } catch {} return { status: e2.code === 'EROFS' ? 403 : 500, error: `copie impossible (${e2.code || e2.message}) : rien n’a bougé` }; }
      try { rmSync(src.full, { recursive: true }); }
      catch (e3) { return { status: 500, error: `copié dans « ${relDst} », mais l’original n’a pas pu être retiré (${e3.code || e3.message}) : il existe donc en double` }; }
    }
    const apres = relDst;
    return { ok: true, lieu: versLieu, avant: src.rel, apres, retour: { lieu: versLieu, chemin: apres, vers_lieu: lieu, vers: src.rel.split('/').slice(0, -1).join('/'), nom: basename(src.full) } };
  }

  /** Rend true si la route a répondu. */
  return async function routes(req, res, { p, q, U }) {
    if (!p.startsWith('/api/fichiers/')) return false;
    const { json } = d;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'réservé au compte principal' }); return true; }
    if (req.headers['x-jacquard-interne']) { json(res, 403, { error: 'explorateur réservé à l’interface (jamais à un outil interne)' }); return true; }
    try {
      if (p === '/api/fichiers/lieux' && req.method === 'GET') {
        const { lieux, raccourcis } = L();
        const pc = { associe: existsSync(d.PC.fichier), en_ligne: pcEnLigne(), os: osPC(), capable: pcCapable(), lieux: null, erreur: null };
        if (pc.en_ligne && pc.capable && q('pc') !== '0') { try { pc.lieux = (await surPC('lieux', {}, { delaiMs: 12000 })).lieux || []; } catch (e) { pc.erreur = e.message; } }
        json(res, 200, { nas: lieux.map(l => ({ id: l.id, nom: l.nom, noms_seulement: l.nomsSeulement, existe: existsSync(l.dir) })), raccourcis, pc });
        return true;
      }
      if (p === '/api/fichiers/resoudre' && req.method === 'GET') {
        const pid = q('pid') && d.owns(U, q('pid')) ? q('pid') : null;
        json(res, 200, resoudreChemin(q('chemin'), { lieux: L().lieux, root: d.root, traduireConf: d.traduireConf, hote: d.hote, nasProfil: d.nasProfil, dossierProjet: d.dossierProjet, pid }));
        return true;
      }
      const lieu = String(q('lieu') || ''), chemin = String(q('chemin') || '');
      if (p === '/api/fichiers/liste' && req.method === 'GET') {
        if (lieu === 'pc') {
          const r = await surPC('lister', { chemin });
          json(res, 200, { lieu, chemin: r.chemin || chemin, parent: r.parent ?? null, items: r.items || [], tronque: !!r.tronque, os: osPC() });
          return true;
        }
        const c = cibleNas(lieu, chemin); if (c.error) { json(res, c.status, { error: c.error }); return true; }
        if (!statSync(c.full).isDirectory()) { json(res, 400, { error: 'ce n’est pas un dossier' }); return true; }
        const items = [];
        let copieLocale = false;
        try { copieLocale = !c.lieu.nomsSeulement && !!d.copieLocaleDossier?.(U, c.full); } catch {}
        for (const e of await readdir(c.full, { withFileTypes: true })) {
          const rel = (c.rel ? c.rel + '/' : '') + e.name;
          if (refusExplorateur(rel)) continue;
          if (e.isSymbolicLink()) copieLocale = false;
          let st = null; try { st = await stat(join(c.full, e.name)); } catch {}
          items.push({ nom: e.name, dossier: st ? st.isDirectory() : e.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() || null });
        }
        items.sort((a, b) => (b.dossier - a.dossier) || a.nom.localeCompare(b.nom, 'fr', { numeric: true }));
        json(res, 200, { lieu, chemin: c.rel, items: items.slice(0, 5000), tronque: items.length > 5000, copie_locale: copieLocale, noms_seulement: c.lieu.nomsSeulement, chemins_pc: cheminsPC(d.root, c.full) });
        return true;
      }
      if (p === '/api/fichiers/info' && req.method === 'GET') {
        if (lieu === 'pc') { json(res, 200, { lieu, chemin, chemins_pc: { [osPC()]: chemin } }); return true; }
        const c = cibleNas(lieu, chemin); if (c.error) { json(res, c.status, { error: c.error }); return true; }
        const st = statSync(c.full);
        json(res, 200, { lieu, chemin: c.rel, dossier: st.isDirectory(), taille: st.size, modifie: st.mtime.toISOString(), noms_seulement: c.lieu.nomsSeulement, chemins_pc: cheminsPC(d.root, c.full) });
        return true;
      }
      if (p === '/api/fichiers/chercher' && req.method === 'GET') {
        const texte = String(q('q') || '').slice(0, 100);
        if (!texte.trim()) { json(res, 400, { error: 'que chercher ?' }); return true; }
        if (lieu === 'pc') { const r = await surPC('chercher', { chemin, q: texte }, { delaiMs: 30000 }); json(res, 200, { resultats: r.resultats || [], tronque: !!r.tronque }); return true; }
        const c = cibleNas(lieu, chemin); if (c.error) { json(res, c.status, { error: c.error }); return true; }
        const r = await chercherNoms(c.full, texte, { racine: c.lieu.dir });
        json(res, 200, r);
        return true;
      }
      if (p === '/api/fichiers/brut' && (req.method === 'GET' || req.method === 'HEAD')) {
        if (lieu === 'pc') {
          nettoyerCache();
          const f = await copiePC(chemin);
          await servirBrut(res, f, chemin.split(/[\\/]/).pop() || basename(f), q, dirname(f), req);
          return true;
        }
        const c = cibleNas(lieu, chemin, { contenu: true }); if (c.error) { json(res, c.status, { error: c.error }); return true; }
        if (statSync(c.full).isDirectory()) { json(res, 400, { error: 'c’est un dossier' }); return true; }
        if (req.method === 'HEAD') { res.writeHead(200, { 'last-modified': statSync(c.full).mtime.toUTCString(), 'content-length': statSync(c.full).size }); res.end(); return true; }
        if (q('telecharger') === '1') d.audit?.(req, { action: 'explorateur-telecharger', lieu, chemin: c.rel });
        await servirBrut(res, c.full, basename(c.full), q, c.lieu.dir, req);
        return true;
      }
      if (p === '/api/fichiers/ouvrir-pc' && req.method === 'POST') {
        const b = await d.readBody(req);
        const l = String(b.lieu || ''), ch = String(b.chemin || '');
        // montrer (04/12) : l'Explorateur de Windows (ou le gestionnaire de fichiers sous Linux) s'ouvre sur le DOSSIER du
        // fichier, le fichier sélectionné ; rien n'est lancé. Une appli du PC trop ancienne ouvre simplement le dossier.
        const montrer = !!b.montrer;
        let cible;
        if (l === 'pc') cible = ch;
        else {
          const c = cibleNas(l, ch, { contenu: !montrer }); if (c.error) { json(res, c.status, { error: c.error }); return true; }
          cible = cheminsPC(d.root, c.full)[osPC()];
          if (!cible) { json(res, 400, { error: `ce dossier du NAS n’a pas d’adresse connue sur le PC (${osPC()})` }); return true; }
        }
        let params = { chemin: cible, nas: l !== 'pc' };
        if (montrer) {
          if ((d.PC.capacites || []).includes('montrer')) params.montrer = true;
          else { const i = Math.max(cible.lastIndexOf('\\'), cible.lastIndexOf('/')); if (i > 0) params.chemin = cible.slice(0, i) + (/^[a-z]:$/i.test(cible.slice(0, i)) ? '\\' : ''); }
        } else if (EXECUTABLE.test(cible)) { json(res, 403, { error: 'programme ou script : l’explorateur ne le lance pas' }); return true; }
        d.audit?.(req, { action: montrer ? 'explorateur-montrer-pc' : 'explorateur-ouvrir-pc', lieu: l, chemin: ch, cible: params.chemin });
        const r = await surPC('ouvrir_fichier', params, { delaiMs: 30000 });
        json(res, 200, { ok: true, ouvert: r.ouvert || params.chemin, montre: !!params.montrer });
        return true;
      }
      if (p === '/api/fichiers/deplacer' && req.method === 'POST') {
        const b = await d.readBody(req);
        const r = await deplacer(String(b.lieu || ''), String(b.chemin || ''), String(b.vers_lieu || b.lieu || ''), String(b.vers ?? ''), String(b.nom || ''));
        d.audit?.(req, { action: 'explorateur-deplacer', lieu: b.lieu, chemin: b.chemin, vers_lieu: b.vers_lieu || b.lieu, vers: b.vers, resultat: r.error || 'ok' });
        json(res, r.status || 200, r);
        return true;
      }
      json(res, 404, { error: 'route inconnue' });
    } catch (e) { json(res, e.status || 500, { error: e.message }); }
    return true;
  };
}
