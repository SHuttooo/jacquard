// Fichiers de mise à jour de l'appli PC Jacquard (03/12, point 11), servis depuis le dossier des installeurs du NAS
// (Projets/jacquard/installeurs, monté en /mnt/nas/Projets/jacquard/installeurs ; réglage « installeurs » de jacquard.yaml ou
// JACQUARD_INSTALLEURS). Lecture seule, réservée aux clients connectés (session de l'appli) :
//   GET /api/appli/maj                → versions publiées { windows, linux }
//   GET /api/appli/maj/latest.yml     → description de la dernière version Windows (forme electron-builder)
//   GET /api/appli/maj/latest-linux.yml
//   GET /api/appli/maj/latest.yml.sig, latest-linux.yml.sig → signatures Ed25519 (scripts/signer-appli.mjs, sur le PC)
//   GET /api/appli/maj/<fichier>      → SEULEMENT un installeur nommé dans un des deux latest*.yml (jamais un autre
//                                       fichier du dossier : notes, anciennes versions, sous-dossiers).
// Publication : scripts/publier-appli.mjs. Côté appli : electron/maj-appli.cjs.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Chargé à la demande (03/12) : un serveur sans le dossier electron/ (copie de test, essai de démarrage partiel) démarre
// quand même ; seule la route des mises à jour répond alors 503.
let FORMAT;
function format() {
  if (FORMAT === undefined) { try { FORMAT = require('../electron/maj-format.cjs'); } catch { FORMAT = null; } }
  return FORMAT;
}

export function createAppliMaj({ dossier = () => null }) {
  const dir = () => { const d = typeof dossier === 'function' ? dossier() : dossier; return d && existsSync(d) ? d : null; };

  /** Rend true si la route a répondu. */
  async function routes(req, res, { p, U, json }) {
    if (p !== '/api/appli/maj' && !p.startsWith('/api/appli/maj/')) return false;
    if (!U) { json(res, 401, { error: 'connexion requise' }); return true; }
    const F = format();
    if (!F) { json(res, 503, { error: 'module des mises à jour absent (electron/maj-format.cjs)' }); return true; }
    const { lireLatest, nomSur, FICHIERS_LATEST, SUFFIXE_SIGNATURE } = F;
    const LATEST = Object.values(FICHIERS_LATEST), SIGNATURES = LATEST.map(f => f + SUFFIXE_SIGNATURE);
    const lire = (d, nom) => { try { return lireLatest(readFileSync(join(d, nom), 'utf8')); } catch { return null; } };
    if (req.method !== 'GET' && req.method !== 'HEAD') { json(res, 405, { error: 'lecture seule' }); return true; }
    const d = dir();
    if (p === '/api/appli/maj') {
      const w = d && lire(d, FICHIERS_LATEST.win32), l = d && lire(d, FICHIERS_LATEST.linux);
      const signe = f => !!d && existsSync(join(d, f + SUFFIXE_SIGNATURE));
      json(res, 200, { dossier: !!d, windows: w ? { version: w.version, fichier: w.path, date: w.releaseDate, signee: signe(FICHIERS_LATEST.win32) } : null, linux: l ? { version: l.version, fichier: l.path, date: l.releaseDate, signee: signe(FICHIERS_LATEST.linux) } : null });
      return true;
    }
    let nom = ''; try { nom = decodeURIComponent(p.slice('/api/appli/maj/'.length)); } catch {}
    if (!nomSur(nom)) { json(res, 404, { error: 'fichier inconnu' }); return true; }
    if (!d) { json(res, 404, { error: 'aucune version publiée' }); return true; }
    const permis = new Set([...LATEST, ...SIGNATURES]);
    for (const f of LATEST) { const i = lire(d, f); if (i) permis.add(i.path); }
    const f = join(d, nom);
    if (!permis.has(nom) || !existsSync(f)) { json(res, 404, { error: 'fichier inconnu' }); return true; }
    const st = statSync(f); if (!st.isFile()) { json(res, 404, { error: 'fichier inconnu' }); return true; }
    const yml = nom.endsWith('.yml'), sig = nom.endsWith(SUFFIXE_SIGNATURE);
    res.writeHead(200, { 'content-type': yml ? 'text/yaml; charset=utf-8' : sig ? 'text/plain; charset=utf-8' : 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    if (req.method === 'HEAD') { res.end(); return true; }
    await new Promise(ok => { const s = createReadStream(f); s.on('error', () => { res.destroy(); ok(); }); s.on('end', ok); s.on('close', ok); res.on('close', () => { s.destroy(); ok(); }); s.pipe(res); });
    return true;
  }
  return { routes };
}
