// Case « Demandes » façon boîte mail (30/11/2026, demande de l’utilisateur : « toutes mes demandes qui viennent des fils, valider
// ou décliner pour les choses importantes ; possibilité de remonter au N+1 ; mais pas 50 demandes, ne pas être surchargé »).
//
// Tri des demandes ouvertes (celles de « En attente de toi », rien de nouveau en base) :
//   IMPORTANTE (arrive à l’utilisateur) : envoi, suppression, argent, noyau de Jacquard, sortie du périmètre / action vers l'extérieur,
//     geste que lui seul peut faire, décision de principe (choix, workflow, compétence, pause), demande urgente (bloquante ou
//     haute), confirmation renforcée, fil sans parent (personne au-dessus pour trancher), ou mineure restée sans réponse du
//     N+1 depuis plus de DELAI_N1_MIN minutes (escalade).
//   MINEURE : le reste (accord ordinaire, question simple) d'un sous-fil : elle est d'abord chez son fil parent (N+1), qui la
//     tranche s'il en a le droit. Elle reste visible, repliée et NON comptée, pour que rien ne se perde.
// Regroupement : par fil, une en-tête par fil (« 3 demandes de Audit · Architecture »), au lieu de N cartes éparpillées.
//
// Module sans dépendance : testé sans navigateur (scripts/test-arbre-demandes.mjs). Il ne décide rien : il trie et regroupe ;
// la réponse passe toujours par les routes existantes (POST /api/demandes/:id, /api/attente/:id).
import { peutAttendre, PEUT_ATTENDRE_H } from './attente-tri.js';
export const DELAI_N1_MIN = 30;
const TYPES_PRINCIPE = ['choix', 'workflow', 'competence', 'pause', 'envoi', 'suppression'];
const RE_ARGENT = /\b(argent|paiement|payer|achat|acheter|virement|facture|abonnement|ordre de bourse|bourse|carte bancaire|€|euros?)\b/i;
const RE_NOYAU = /(garde\.mjs|regles\.yaml|protege\.yaml|\bnoyau\b|accords\.mjs|secrets?\b|\.env\b)/i;
const RE_EXTERIEUR = /(ext[ée]rieur|hors p[ée]rim|hors du p[ée]rim|publi(er|cation)|git push|forge|envoyer un (mail|message)|sortie du p[ée]rim)/i;

const texte = d => [d.titre, d.resume?.phrase, JSON.stringify(d.detail?.raisons || ''), d.detail?.cible && typeof d.detail.cible === 'string' ? d.detail.cible : '', d.detail?.outil].filter(Boolean).join(' ');

/** Raisons pour lesquelles une demande doit arriver à l’utilisateur ; liste vide = mineure (chez le N+1). */
export function raisonsImportante(d, { maintenant = Date.now(), delaiN1Min = DELAI_N1_MIN } = {}) {
  const r = [], t = texte(d), cat = d.resume?.categories || [];
  if (d.type === 'envoi') r.push('envoi');
  if (d.type === 'suppression' || cat.includes('suppression')) r.push('suppression');
  if (RE_ARGENT.test(t) || cat.includes('argent')) r.push('argent');
  if (RE_NOYAU.test(t) || cat.includes('noyau')) r.push('noyau');
  if (RE_EXTERIEUR.test(t) || cat.includes('exterieur') || d.detail?.outil === 'ouvrir_pr' || d.pr) r.push('hors périmètre');
  if (d.attente) r.push('geste pour toi');
  if (TYPES_PRINCIPE.includes(d.type) && !r.length) r.push('décision de principe');
  if (['bloquante', 'haute'].includes(d.priorite)) r.push('urgente');
  if (d.renforce || d.detail?.renforce) r.push('confirmation renforcée');
  if (d.detail?.escalade || d.escalade) r.push('remontée par le fil parent');
  const n1 = d.chaine_fils?.[0] || null;
  if (!n1 && !r.length) r.push('aucun fil parent pour trancher');
  const age = (maintenant - Date.parse(d.cree_le)) / 60000;
  if (n1 && !r.length && age > delaiN1Min) r.push(`non tranchée par le fil parent depuis ${Math.round(age)} min`);
  return [...new Set(r)];
}

/**
 * ouvertes : demandes ouvertes (S.demandes). titreDe(id) : titre d'un fil (facultatif).
 * Rend { importantes, mineures, attendre, nImportantes, nMineures, nAttendre } ; chaque groupe : { cle, thread_id, project_id,
 * fil, n1, demandes[], raisons[] }. attendre (06/12, « T'attend » allégé) : importantes sans rien de pressant ouvertes depuis
 * plus de attendreH heures (web/attente-tri.js, peutAttendre) : repliées sous T'attend, non comptées.
 */
export function boiteDemandes(ouvertes, { titreDe = () => null, maintenant = Date.now(), delaiN1Min = DELAI_N1_MIN, attendreH = PEUT_ATTENDRE_H } = {}) {
  const imp = new Map(), min = new Map(), att = new Map();
  for (const d of ouvertes.filter(x => x.statut === 'ouverte')) {
    const raisons = raisonsImportante(d, { maintenant, delaiN1Min });
    const cible = !raisons.length ? min : peutAttendre(d, { raisons, maintenant, heures: attendreH }) ? att : imp;
    const cle = d.thread_id ? `fil:${d.thread_id}` : `projet:${d.project_id || ''}`;
    if (!cible.has(cle)) {
      const n1 = d.chaine_fils?.[0] || null;
      cible.set(cle, { cle, thread_id: d.thread_id || null, project_id: d.project_id || null, fil: d.fil || d.sous_fil?.titre || null,
        n1: n1 ? { id: n1, titre: titreDe(n1) } : null, demandes: [], raisons: [] });
    }
    const g = cible.get(cle); g.demandes.push(d); for (const x of raisons) if (!g.raisons.includes(x)) g.raisons.push(x);
  }
  // Doublons (01/12) : la même demande déposée plusieurs fois par le même fil (même type, même outil, même commande ou même
  // cible exacte) n'est montrée qu'une fois, la plus récente ; les autres restent ouvertes en base (page « En attente de toi »).
  // Sans cible précise (titre seul), deux demandes ne sont jamais tenues pour des doublons.
  const cleDoublon = d => {
    const c = typeof d.detail?.cible === 'string' ? d.detail.cible.replace(/\s+/g, ' ').trim() : '';
    return c ? `${d.type}|${d.detail?.outil || ''}|${c}` : `id:${d.id}`;
  };
  const sansDoublons = g => {
    const garde = new Map();
    for (const d of g.demandes) { const k = cleDoublon(d), v = garde.get(k); if (!v || d.id > v.id) garde.set(k, d); }
    const gardees = new Set([...garde.values()].map(d => d.id));
    return { ...g, demandes: g.demandes.filter(d => gardees.has(d.id)), masques: g.demandes.filter(d => !gardees.has(d.id)).map(d => d.id) };
  };
  const trier = m => [...m.values()].map(sansDoublons).map(g => ({ ...g, demandes: g.demandes.sort((a, b) => a.id - b.id) }))
    .sort((a, b) => Math.min(...a.demandes.map(d => d.id)) - Math.min(...b.demandes.map(d => d.id)));
  const importantes = trier(imp), mineures = trier(min), attendre = trier(att);
  const n = l => l.reduce((s, g) => s + g.demandes.length, 0);
  return { importantes, mineures, attendre, nImportantes: n(importantes), nMineures: n(mineures), nAttendre: n(attendre) };
}
