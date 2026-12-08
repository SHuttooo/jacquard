// Routes de l'onglet « Historique » d'un projet (server/historique-projets.mjs) : versions, détail, différences,
// fichier d'une ancienne version, « Sauvegarder maintenant » et « Revenir à cette version » (clic de l’utilisateur).
// Revenir en arrière ne perd rien (état actuel enregistré avant, nouveau commit) : pas de phrase, une confirmation.
import { basename } from 'node:path';

export function createRoutesHistorique({ historique, owns, json, readBody, securite }) {
  /** Rend true si la route a répondu. */
  return async function routesHistorique(req, res, { p, q, U }) {
    const m = p.match(/^\/api\/projects\/([\w-]+)\/historique(?:\/([0-9a-f]{7,40}))?(?:\/(diff|fichier|restaurer))?$|^\/api\/projects\/([\w-]+)\/historique\/(sauvegarder)$/i);
    if (!m) return false;
    const pid = m[1] || m[4], sha = m[2] || null, action = m[3] || m[5] || null;
    if (!owns(U, pid)) { json(res, 404, { error: 'projet inconnu' }); return true; }
    const erreur = e => json(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
    try {
      if (action === 'sauvegarder' && req.method === 'POST') { json(res, 200, await historique.sauvegarder(pid, { message: 'Sauvegarde demandée par l’utilisateur' })); return true; }
      if (!sha && !action && req.method === 'GET') { json(res, 200, await historique.liste(pid, { limite: q('limite'), avant: q('avant') })); return true; }
      if (sha && !action && req.method === 'GET') { json(res, 200, await historique.version(pid, sha)); return true; }
      if (sha && action === 'diff' && req.method === 'GET') { json(res, 200, await historique.diff(pid, sha, q('chemin'))); return true; }
      if (sha && action === 'fichier' && req.method === 'GET') {
        const chemin = q('chemin'), corps = await historique.contenu(pid, sha, chemin);
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
          'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${sha.slice(0, 8)}-${basename(String(chemin))}`)}` });
        res.end(corps); return true;
      }
      if (sha && action === 'restaurer' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.confirmation !== 'oui') { json(res, 400, { error: 'confirmation manquante' }); return true; }
        const chemin = b.chemin ? String(b.chemin) : null;
        const r = await historique.restaurer(pid, sha, { chemin, par: U.id });
        try { securite?.audit(req, { action: 'historique-retour', projet: pid, version: sha, chemin }); } catch {}
        json(res, 200, r); return true;
      }
    } catch (e) { erreur(e); return true; }
    json(res, 405, { error: 'méthode non permise' }); return true;
  };
}
