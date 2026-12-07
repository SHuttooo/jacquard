// Routes de l'annuaire des personnes (#60, 30/11), réservées à la session de l’utilisateur (compte principal), comme la
// messagerie : les agents n'ont pas de session (ils passent par /api/agent/*) et aucun outil MCP n'y mène.
//   GET    /api/personnes[?q=&voir_prive=1]               liste (fiches tirées des messages + fiches créées à la main)
//   GET    /api/personnes/suggestions[?voir_prive=1]      fusions proposées (jamais faites sans clic)
//   GET    /api/personnes/de?reseau=&nom=&id=             fiche de l'expéditeur d'un message (lien depuis la messagerie)
//   GET    /api/personnes/<id>[?voir_prive=1]             fiche + historique des échanges
//   POST   /api/personnes { nom, notes, projets }         nouvelle fiche
//   PATCH  /api/personnes/<id> { nom, notes, projets, niveau }
//   POST   /api/personnes/<id>/identifiants { type, valeur }
//   DELETE /api/personnes/<id>/identifiants/<iid>
//   POST   /api/personnes/fusion { garder, retirer }       fusion (geste de l’utilisateur)
//   POST   /api/personnes/fusion/ecarter { a, b }         « ce ne sont pas les mêmes »
import { creerAnnuaire, TYPES } from './annuaire.mjs';

export function createRoutesPersonnes({ boite, json, readBody, audit = () => {} }) {
  let an = null;
  const A = () => (an ||= creerAnnuaire(boite()));
  const routes = async function routes(req, res, url, U) {
    const p = url.pathname;
    if (p !== '/api/personnes' && !p.startsWith('/api/personnes/')) return false;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'annuaire : réservé au compte principal' }); return true; }
    const q = k => url.searchParams.get(k);
    const voirPrive = q('voir_prive') === '1';
    let m;
    try {
      if (p === '/api/personnes' && req.method === 'GET') {
        const personnes = A().lister({ q: q('q') || '', voirPrive });
        if (voirPrive) audit(req, { action: 'personnes-voir-prive' });
        json(res, 200, { personnes, suggestions: A().suggestions({ voirPrive }).length, types: TYPES });
        return true;
      }
      if (p === '/api/personnes' && req.method === 'POST') { const b = await readBody(req); const id = A().creer(b); audit(req, { action: 'personne-creee', id }); json(res, 200, { ok: true, id }); return true; }
      if (p === '/api/personnes/suggestions' && req.method === 'GET') { json(res, 200, { suggestions: A().suggestions({ voirPrive }) }); return true; }
      if (p === '/api/personnes/de' && req.method === 'GET') {
        const id = A().deExpediteur(q('reseau'), q('nom'), q('id'));
        if (!id) { json(res, 404, { error: 'pas de fiche pour cet expéditeur' }); return true; }
        json(res, 200, { id }); return true;
      }
      if (p === '/api/personnes/fusion' && req.method === 'POST') { const b = await readBody(req); const id = A().fusionner(b.garder, b.retirer); audit(req, { action: 'personnes-fusion', garder: Number(b.garder), retirer: Number(b.retirer) }); json(res, 200, { ok: true, id }); return true; }
      if (p === '/api/personnes/fusion/ecarter' && req.method === 'POST') { const b = await readBody(req); A().ecarter(b.a, b.b); json(res, 200, { ok: true }); return true; }
      if ((m = p.match(/^\/api\/personnes\/(\d+)$/))) {
        if (req.method === 'GET') {
          const f = A().fiche(m[1], { voirPrive });
          if (!f) { json(res, 404, { error: 'personne introuvable' }); return true; }
          if (voirPrive && f.personne.prive) audit(req, { action: 'personne-voir-prive', id: Number(m[1]) });
          json(res, 200, f); return true;
        }
        if (req.method === 'PATCH') { const b = await readBody(req); A().modifier(m[1], b); audit(req, { action: 'personne-modifiee', id: Number(m[1]), champs: Object.keys(b || {}) }); json(res, 200, { ok: true }); return true; }
      }
      if ((m = p.match(/^\/api\/personnes\/(\d+)\/identifiants$/)) && req.method === 'POST') {
        const b = await readBody(req);
        try { json(res, 200, A().ajouterIdentifiant(m[1], b)); }
        catch (e) { json(res, e.code === 'doublon' ? 409 : 400, { error: e.message, code: e.code || null, autre: e.autre || null }); }
        return true;
      }
      if ((m = p.match(/^\/api\/personnes\/(\d+)\/identifiants\/(\d+)$/)) && req.method === 'DELETE') { A().retirerIdentifiant(m[1], m[2]); json(res, 200, { ok: true }); return true; }
      json(res, 404, { error: 'route de l’annuaire inconnue' });
    } catch (e) { json(res, 400, { error: e.message, code: e.code || null }); }
    return true;
  };
  routes.annuaire = A;
  return routes;
}
