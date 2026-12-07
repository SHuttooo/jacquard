// Routes de Réglages › Comptes et clés (lot D) : relier une boîte IMAP, un agenda CalDAV / .ics, la clé d'un service.
// Réservé à l’utilisateur. Le secret entre ici une fois, chiffré tout de suite (server/comptes-externes.mjs), et ne ressort jamais :
// aucune route ne le rend, l'audit ne note que l'identifiant et le type.
//   GET    /api/comptes-externes                 → { comptes, services_a_cle, ecartes }
//   POST   /api/comptes-externes                 { type, nom, secret?, hote, port, utilisateur, dossier, url, service }
//   POST   /api/comptes-externes/<id>/secret     { secret }   (changer le mot de passe ou la clé)
//   POST   /api/comptes-externes/<id>/tester     → { ok, … } (connexion réelle, rien n'est lu ni modifié)
//   DELETE /api/comptes-externes/<id>            (oublie le compte et son secret)
import { comptesExternesPartages } from './comptes-externes.mjs';
import { declarationsDepuis } from './services-cles.mjs';

export function createRoutesComptesExternes({ root, json, readBody, audit = () => {}, reservesEnPlus = () => [], store = comptesExternesPartages, testeurs = {} }) {
  const tester = async c => {
    if (c.type === 'imap') { const { testerImap } = await import('./imap-lecture.mjs'); return (testeurs.imap || testerImap)(c); }
    if (c.type === 'caldav' || c.type === 'ics') { const { evenementsExterne } = await import('./agenda-externe.mjs'); const l = await (testeurs.agenda || evenementsExterne)(c, { max: 50 }); return { ok: true, evenements_7_jours: l.length }; }
    if (c.type === 'api') { const { cles_ } = await import('./nas-routes.mjs'); return (testeurs.api || (id => cles_(root).tester(id)))(c.service); }
    return { ok: false };
  };
  return async function route(req, res, url, U) {
    const p = url.pathname;
    if (!p.startsWith('/api/comptes-externes')) return false;
    if (U?.id !== 'proprio') { json(res, 403, { error: 'réservé à l’utilisateur' }); return true; }
    const S = store();
    try {
      if (p === '/api/comptes-externes' && req.method === 'GET') {
        const d = declarationsDepuis(root);
        json(res, 200, { comptes: S.etat(), services_a_cle: Object.values(d.services).map(s => ({ id: s.id, nom: s.nom, description: s.description, sans_cle: s.cle.dans === 'aucune', actions: Object.keys(s.actions) })), ecartes: d.ecartes });
        return true;
      }
      if (p === '/api/comptes-externes' && req.method === 'POST') {
        const b = await readBody(req);
        if (b.type === 'api' && !declarationsDepuis(root).services[String(b.service || '')]) throw new Error('service non déclaré dans config/services-cles.yaml');
        const c = S.ajouter({ type: b.type, nom: b.nom, secret: b.secret, hote: b.hote, port: b.port, utilisateur: b.utilisateur, dossier: b.dossier, url: b.url, service: b.service }, { reservesEnPlus: reservesEnPlus() });
        audit(req, { action: 'compte-externe-ajoute', compte: c.id, type: c.type });
        json(res, 200, { ok: true, compte: c });
        return true;
      }
      let m;
      if ((m = p.match(/^\/api\/comptes-externes\/([a-z0-9][a-z0-9_-]{0,31})\/secret$/)) && req.method === 'POST') {
        const b = await readBody(req);
        const c = S.remplacerSecret(m[1], b.secret);
        audit(req, { action: 'compte-externe-secret', compte: c.id, type: c.type });
        json(res, 200, { ok: true, compte: c });
        return true;
      }
      if ((m = p.match(/^\/api\/comptes-externes\/([a-z0-9][a-z0-9_-]{0,31})\/tester$/)) && req.method === 'POST') {
        const c = S.pourConnexion(m[1]); if (!c) throw new Error(`compte inconnu : ${m[1]}`);
        try { json(res, 200, await tester(c)); } catch (e) { json(res, 200, { ok: false, info: String(e.message || e).split(c.secret || '\u0000').join('…').slice(0, 300) }); }
        return true;
      }
      if ((m = p.match(/^\/api\/comptes-externes\/([a-z0-9][a-z0-9_-]{0,31})$/)) && req.method === 'DELETE') {
        S.retirer(m[1]);
        audit(req, { action: 'compte-externe-retire', compte: m[1] });
        json(res, 200, { ok: true });
        return true;
      }
    } catch (e) { json(res, 400, { error: e.message }); return true; }
    json(res, 404, { error: 'route inconnue' });
    return true;
  };
}
