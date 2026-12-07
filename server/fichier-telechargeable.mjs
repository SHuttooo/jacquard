// Téléchargement d'un fichier de projet « comme un vrai fichier » (30/11, demande de l’utilisateur) : glisser une pastille
// de fichier de la conversation vers le bureau, l'Explorateur, WhatsApp, Discord… (DownloadURL du navigateur ou
// glisser natif de l'appli de bureau) et « Copier le fichier ». Lecture seule, une seule route :
//   GET /api/projects/<id>/telecharger?chemin=<relatif au dossier du projet>
// Règles : session de l’utilisateur obligatoire ET projet à lui (vérifié par la route) ; jamais hors du dossier du projet
// (liens symboliques compris) ; jamais Brut, _prive, .git, .claude, .ssh, secrets, jetons, bases de données ; pas de
// dossier ; taille bornée. Les agents n'ont pas de session : ils n'atteignent pas cette route (leur API est /api/agent/).
import { existsSync, realpathSync, statSync, createReadStream } from 'node:fs';
import { resolve, relative, isAbsolute, basename, extname, sep } from 'node:path';

export const TAILLE_MAX = 500 * 1024 * 1024;

// Dossiers jamais servis (n'importe où dans le chemin) et noms de fichiers jamais servis.
const SEGMENT_INTERDIT = /^(\.claude|\.git|\.ssh|\.gnupg|\.aws|_prive|brut|secrets?|node_modules|\.env.*)$/i;
const NOM_INTERDIT = /^\.env|token|credential|secret|passw|mdp|jeton|oauth|auth\.json|id_(rsa|ed25519|ecdsa)|phrase\.hash|\.(pem|key|pfx|p12|kdbx|db|sqlite3?|db-wal|db-shm)$/i;

export const TYPES = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.md': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values', '.xml': 'application/xml', '.yaml': 'text/yaml', '.yml': 'text/yaml', '.log': 'text/plain',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.zip': 'application/zip',
};
export const typeMime = nom => TYPES[extname(String(nom || '')).toLowerCase()] || 'application/octet-stream';

// Chemin demandé (relatif au dossier du projet) → fichier réel sûr, ou un refus avec son code HTTP.
export function resoudre(base, chemin) {
  const refus = (code, error) => ({ ok: false, code, error });
  if (typeof chemin !== 'string' || !chemin.trim()) return refus(400, 'chemin manquant');
  if (chemin.length > 500 || chemin.includes('\0')) return refus(400, 'chemin invalide');
  const rel = chemin.replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^[a-z]:/i.test(rel)) return refus(403, 'chemin interdit');
  const segs = rel.split('/').filter(Boolean);
  if (!segs.length || segs.includes('..')) return refus(403, 'chemin interdit');
  if (segs.some(s => SEGMENT_INTERDIT.test(s)) || NOM_INTERDIT.test(segs[segs.length - 1])) return refus(403, 'fichier protégé');
  const full = resolve(base, rel);
  if (!existsSync(full)) return refus(404, 'introuvable');
  let rr;
  try { rr = relative(realpathSync(base), realpathSync(full)); } catch { return refus(404, 'introuvable'); }
  if (!rr || rr.startsWith('..') || isAbsolute(rr)) return refus(403, 'chemin interdit');
  // Même contrôle sur le chemin réel (un lien symbolique ne doit pas mener à un dossier ou un fichier protégé).
  const reel = rr.split(sep);
  if (reel.some(s => SEGMENT_INTERDIT.test(s)) || NOM_INTERDIT.test(reel[reel.length - 1])) return refus(403, 'fichier protégé');
  const st = statSync(full);
  if (st.isDirectory()) return refus(400, 'dossier');
  if (st.size > TAILLE_MAX) return refus(413, 'fichier trop gros pour être glissé');
  return { ok: true, full, rel: rr.split(sep).join('/'), nom: basename(full), taille: st.size, modifie: st.mtime, type: typeMime(full) };
}

// En-têtes : le fichier part comme pièce jointe, tel quel, jamais interprété par le navigateur.
export function entetes(r) {
  return {
    'content-type': r.type, 'content-length': r.taille,
    'content-disposition': `attachment; filename="${r.nom.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(r.nom)}`,
    'last-modified': r.modifie.toUTCString(), 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store',
    'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin',
  };
}

export function servir(req, res, r) {
  res.writeHead(200, entetes(r));
  if (req.method === 'HEAD') return res.end();
  createReadStream(r.full).on('error', () => res.destroy()).pipe(res);
}
