// Routes de la file de déploiement (03/12, point A, server/file-next.mjs) :
//  - outils des agents /api/agent/file_next_* (délégués par une ligne de server/routes-agents.mjs avant son switch) ;
//  - contrôle du tour au début de deployer_next ;
//  - interface : GET /api/file-next et POST /api/file-next/<id>/retirer (session de l’utilisateur), par une ligne de server/index.mjs.
// Une seule instance par base (créée au premier appel) : pas de nouvelle dépendance à passer par server/index.mjs.
import { createFileNext } from './file-next.mjs';
import { NOMS_OUTILS_FILE_NEXT } from './mcp-file-next.mjs';

export { NOMS_OUTILS_FILE_NEXT };

/** Message à l'agent d'un fil : glissé dans son tour s'il travaille, sinon un court tour pour qu'il enchaîne (comme prevenirAgent de server/accords.mjs). */
export function prevenirFil({ db, runner }) {
  return (thread_id, texte) => {
    let t = null; try { t = thread_id ? db.getThread(thread_id) : null; } catch {} if (!t) return false;
    if (runner?.running?.has?.(t.id)) { runner.enqueue(t, texte, 'auto', 'jacquard'); return true; }
    if (typeof runner?.runTurn === 'function') {
      runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: texte }).catch(e => runner.emit?.({ type: 'error', thread_id: t.id, error: e.message }));
      return true;
    }
    const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: texte });
    runner?.emit?.({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    return false;
  };
}

const instances = new WeakMap();
/** Instance de la file pour cette base (créée une fois). */
export function fileNextDe({ db, runner = null, prevenir = null, maxVerts = null }) {
  let f = instances.get(db);
  if (!f) { f = createFileNext({ db, prevenir: prevenir || prevenirFil({ db, runner }) }); instances.set(db, f); }
  if (maxVerts) f.reglerMaxVerts(maxVerts);
  return f;
}

/**
 * Une seule ligne dans « En attente de toi » tant que la file next est pleine (accord du 03/12) ; écartée d'elle-même quand
 * la file redescend. attente : server/attente.mjs (dépôt interne, aucun bouton Exécuter). Rend l'état.
 */
export function createAlerteFilePleine({ db, fileNext, attente, journal = () => {}, demande = true }) {
  const ouverte = () => { try { return db.raw.prepare(`SELECT id, titre FROM demandes WHERE cle LIKE 'file-next-pleine:%' AND statut = 'ouverte' ORDER BY id DESC LIMIT 1`).get() || null; } catch { return null; } };
  // Dernière demande « file pleine » fermée, quelle qu'en soit la raison (06/12 : Q154 écartée puis recréée en Q157 pour les
  // MÊMES lots). Signature = ids des lots, gardée dans la clé.
  const derniere = () => { try { return db.raw.prepare(`SELECT id, cle, statut, reponse FROM demandes WHERE cle LIKE 'file-next-pleine:%' ORDER BY id DESC LIMIT 1`).get() || null; } catch { return null; } };
  const signature = p => [...(p.lots || []), ...(p.a_part || [])].map(l => l.id).sort((a, b) => a - b).join('-');
  function verifier({ raison = null } = {}) {
    const p = fileNext.pleine(), o = ouverte();
    if (p.pleine && !o) {
      const d = derniere(), sig = signature(p);
      // Écartée par l’utilisateur (pas par la file redescendue) pour les mêmes lots : on ne la redemande pas.
      if (d && d.statut !== 'ouverte' && String(d.cle).startsWith(`file-next-pleine:${sig}:`) && !/redescendue|déjà en service/.test(String(d.reponse || ''))) return { pleine: true, deja_ecartee: d.id };
      // Panneau fluide (07/12, Q231) : demande: false → plus de « écris ok next » demandé à l’utilisateur (un lot vert passe par
      // l'intégration groupée) ; la file pleine est seulement notée au journal. Rien n'est déposé.
      if (!demande) { journal(`File next pleine (${p.n}/${p.max}) : notée, aucune demande à l’utilisateur (intégration groupée)`); return { pleine: true, depose: null, note: true }; }
      const r = attente.deposer({ type: 'geste', interne: true, cle: `file-next-pleine:${sig}:${Date.now()}`, from: 'jacquard-next',
        titre: `File de déploiement pleine : ${p.n} lots verts attendent ta mise en service (« ok next »)`,
        detail: `Le Pilote Évolution ne prend plus de nouvelle fiche tant que la file next a ${p.max} lots ou plus. Lots : ${p.lots.map(l => `${l.id} « ${l.titre} » (${l.branche})`).join(' ; ')}. Écris « ok next » dans le fil du lot en tête, ou retire un lot (Réglages › Évolution).` });
      if (r?.id) journal(`File next pleine (${p.n}/${p.max}) : Q${r.id} dans « En attente de toi »`);
      return { pleine: true, depose: r?.id || null };
    }
    if (!p.pleine && o) { try { attente.ecarter(o.id, { raison: raison || `la file next est redescendue à ${p.n}/${p.max}` }); } catch {} return { pleine: false, ecarte: o.id }; }
    return { pleine: p.pleine, deja: o?.id || null };
  }
  return { verifier };
}

/** /api/agent/file_next_* : réservé aux projets de l’utilisateur. */
export function routeFileNext({ db, runner, json, proprio, from, th, b = {}, action }, res) {
  if (proprio !== 'proprio') return json(res, 403, { error: 'file de déploiement : réservée aux projets de l’utilisateur' });
  const f = fileNextDe({ db, runner });
  let r;
  switch (action) {
    case 'file_next_voir': return json(res, 200, f.voir({ tous: !!b.tous }));
    case 'file_next_ajouter': r = f.ajouter({ titre: b.titre, branche: b.branche, accord_requis: b.accord_requis, note: b.note, thread_id: th, project_id: from }); break;
    case 'file_next_prendre': r = f.prendre({ thread_id: th, project_id: from, lot: b.lot ?? null }); break;
    case 'file_next_liberer': r = f.liberer({ thread_id: th, etat: b.etat, note: b.note, lot: b.lot ?? null }); break;
    default: return json(res, 404, { error: 'outil inconnu' });
  }
  if (r.ok) { try { runner?.emit?.({ type: 'file-next' }); } catch {} try { runner?.logActivity?.({ project_id: from, thread_id: th, agent: 'jacquard', texte: `File de déploiement : ${action.replace('file_next_', '')}${r.lot ? ` (lot ${r.lot.id}, ${r.lot.etat})` : ''}` }); } catch {} }
  const { code, ...corps } = r;
  return json(res, r.ok ? 200 : (code || 400), corps);
}

/** Début de deployer_next : null si le fil peut continuer, sinon { code: 409, error, tour }. */
export function refusTourDeployer({ db, runner }, th) {
  const c = fileNextDe({ db, runner }).controle(th);
  return c.ok ? null : { code: 409, error: c.erreur, tour: c.tour };
}

/** deployer_next réussi : lot du fil en_cours (si le fil tient le verrou). */
export function noterDeploiement({ db, runner }, th, { tache = null, accord = null, commit = null } = {}) {
  try { const l = fileNextDe({ db, runner }).deploiementLance(th, { tache, accord, commit }); if (l) runner?.emit?.({ type: 'file-next' }); return l; } catch { return null; }
}

/** Interface (session) : GET /api/file-next, POST /api/file-next/<id>/retirer. Rend true si la requête est traitée. */
export async function routeFileNextUI(req, res, { p, U, json, db, runner, audit = null }) {
  if (!/^\/api\/file-next(\/|$)/.test(p)) return false;
  if (!U || U.id !== 'proprio') { json(res, 403, { error: 'réservé au compte principal' }); return true; }
  const f = fileNextDe({ db, runner });
  if (p === '/api/file-next' && req.method === 'GET') { json(res, 200, f.voir({})); return true; }
  const m = p.match(/^\/api\/file-next\/(\d+)\/retirer$/);
  if (m && req.method === 'POST') {
    const r = f.retirer(Number(m[1]));
    if (r.ok) { try { audit?.({ action: 'file-next-retirer', lot: Number(m[1]) }); } catch {} try { runner?.emit?.({ type: 'file-next' }); } catch {} }
    const { code, ...corps } = r; json(res, r.ok ? 200 : (code || 400), corps); return true;
  }
  json(res, 404, { error: 'route inconnue' }); return true;
}
