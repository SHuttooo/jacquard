// Routes de l'interface : conversations archivées (Brut/conversations), lecture seule, compte principal.
// Découpage de server/index.mjs (amélioration autonome du 30/11, étape 2) : code des routes recopié tel quel, sans
// changement de comportement ; la route a répondu quand les en-têtes sont partis.
import { join } from 'node:path';
import { confPrive } from './prive.mjs';
import { lireConfEpingles, entreeProjet } from './projets-epingles.mjs';

export function createRoutesArchivesConv({ conf, ROOT, abs, journalGarde, json }) {
  /** Rend true si la route a répondu (la réponse est partie), false sinon (route suivante dans server/index.mjs). */
  return async function routesArchivesConv(req, res, { p, q }) {
    let m;
    await (async () => {
    // ----- Conversations archivées (Brut/conversations) : liste, recherche, lecture seule d'un fil. Compte principal seulement. -----
    // Sujets privés (N3) masqués par défaut ; prive=1 lève le masque pour CETTE liste ou CE fil (geste de l’utilisateur dans
    // l'interface), noté dans le journal du garde.
    if (p === '/api/archives-conv' || p === '/api/archives-conv/fil') {
      if (req.method !== 'GET') return json(res, 405, { error: 'lecture seule' });
      if (!conf.brut) return json(res, 503, { error: "Brut n'est pas configuré (réglage « brut ») : pas de conversations archivées" });
      const { listerConversations, lireConversation } = await import('./conversations-vue.mjs');
      const fichierRech = join(ROOT, 'data', 'conversations-recherche.db');
      const toutVoir = q('prive') === '1';
      try {
        if (p === '/api/archives-conv') {
          const r = listerConversations(fichierRech, { q: q('q') || '', source: q('source') || null, periode: q('periode') || null, projet: q('projet') || null, rattachements: q('jacquard_projet') ? (entreeProjet(lireConfEpingles(ROOT), q('jacquard_projet'))?.archives || []) : null, groupes: lireConfEpingles(ROOT).groupes, limite: q('limite'), decalage: q('decalage'), prive: confPrive(ROOT), tout_voir: toutVoir });
          if (toutVoir && q('q')) journalGarde.noter({ projet: 'jacquard', outil: 'conversations_privees', cible: `vue Conversations, recherche « ${String(q('q')).slice(0, 200)} »`, decision: 'masque N3 levé', regle: 'geste de l’utilisateur dans l’interface (compte principal)' });
          return json(res, 200, r);
        }
        const r = lireConversation(abs(conf.brut), fichierRech, q('cle') || '', { decalage: q('decalage'), limite: q('limite'), outils: q('outils') === '1', prive: confPrive(ROOT), tout_voir: toutVoir });
        if (toutVoir) journalGarde.noter({ projet: 'jacquard', outil: 'conversations_privees', cible: `vue Conversations, fil ${String(q('cle')).slice(0, 200)}`, decision: 'masque N3 levé', regle: 'geste de l’utilisateur dans l’interface (compte principal)' });
        return json(res, 200, r);
      } catch (e) { return json(res, e.code === 'INTROUVABLE' ? 404 : e.code === 'SANS_INDEX' ? 503 : 400, { error: e.message }); }
    }
    })();
    return res.headersSent || res.writableEnded;
  };
}
