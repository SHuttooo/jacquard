// Routes de l'interface : images (génération par abonnement et bibliothèque).
// Découpage de server/index.mjs (amélioration autonome du 30/11, étape 1) : code des routes recopié tel quel, sans
// changement de comportement ; la route a répondu quand les en-têtes sont partis.
import { createReadStream } from 'node:fs';
import { extname, basename } from 'node:path';

export function createRoutesImages({ images, referencesImages, json, readBody, copieLocalePermise }) {
  /** Rend true si la route a répondu (la réponse est partie), false sinon (route suivante dans server/index.mjs). */
  return async function routesImages(req, res, { p, q, U }) {
    let m;
    await (async () => {
    // ----- Images : génération par abonnement (Gemini via Antigravity, ChatGPT via Codex) et bibliothèque -----
    if (p === '/api/images/reglages') {
      if (req.method === 'GET') return json(res, 200, images.reglagesAgents());
      if (req.method === 'POST') {
        if (U.role !== 'admin') return json(res, 403, { error: 'réglage réservé à l’administrateur' });
        return json(res, 200, images.reglerAgents(await readBody(req)));
      }
    }
    if (p === '/api/images/fournisseurs') return json(res, 200, { fournisseurs: await images.disponibles(), dossier: images.dossier });
    if (p === '/api/images' && req.method === 'GET') {
      const liste = images.lister({ owner: U.id, q: q('q') || '', favoris: q('favoris') === '1', limite: q('limite'), avant: q('avant') || null, project_id: q('projet') || null });
      return json(res, 200, { images: liste, copie_locale: liste.every(copieLocalePermise) });
    }
    if (p === '/api/images' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const refs = referencesImages(b.references, { owner: U.id, project_id: null });
        const { image } = images.generer({ owner: U.id, project_id: U.racine, prompt: b.prompt, fournisseur: b.fournisseur || 'auto', references: refs, parent_id: b.parent_id || null });
        return json(res, 202, { image });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((m = p.match(/^\/api\/images\/([\w-]+)\/fichier$/))) {
      const f = images.fichier(m[1], U.id);
      if (!f) return json(res, 404, { error: 'image introuvable' });
      const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
      res.writeHead(200, { 'content-type': types[extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'private, no-store', ...(q('telecharger') === '1' ? { 'content-disposition': `attachment; filename="${basename(f)}"` } : {}) });
      return createReadStream(f).pipe(res);
    }
    if ((m = p.match(/^\/api\/images\/([\w-]+)$/)) && req.method === 'PATCH') {
      const b = await readBody(req);
      const v = images.modifier(m[1], U.id, { ...('favori' in b ? { favori: !!b.favori } : {}), ...('masque' in b ? { masque: !!b.masque } : {}) });
      return v ? json(res, 200, v) : json(res, 404, { error: 'image introuvable' });
    }
    })();
    return res.headersSent || res.writableEnded;
  };
}
