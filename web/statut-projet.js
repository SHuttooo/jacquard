// État agrégé d'un projet sur sa carte (vue Architecture), 03/12/2026 : un seul échec ne remplace plus l'état du projet.
//   - « T'attend » s'il y a une demande ou un élément qui attend l’utilisateur ;
//   - sinon « En cours » tant que quelque chose tourne ;
//   - sinon « Prévu » s'il reste quelque chose à faire, « Fait » si tout est fini (échecs compris) ;
//   - les échecs sont un COMPTEUR à côté (« 1 échec », « 3 échecs »), jamais l'état à la place.
// Module sans dépendance : testé sans navigateur (scripts/test-statut-projet.mjs).

const RANG = { attend: 0, travaille: 1, prevu: 2, fait: 3 };

/** elements : [{ stade, titre?, detail?, activite? }] (fils, tâches et Pilote récents) ; demandes : nombre de demandes en attente.
 *  → { stade: 'attend'|'travaille'|'prevu'|'fait'|'calme', raison, echecs } */
export function statutProjetCarte({ demandes = 0, elements = [] } = {}) {
  const echecs = elements.filter(e => e?.stade === 'echoue').length;
  if (demandes) return { stade: 'attend', raison: `${demandes} demande${demandes > 1 ? 's' : ''} en attente de ta réponse`, echecs };
  if (!elements.length) return { stade: 'calme', raison: '', echecs: 0 };
  const actifs = elements.filter(e => e && e.stade !== 'echoue' && RANG[e.stade] !== undefined)
    .sort((a, b) => RANG[a.stade] - RANG[b.stade] || new Date(b.activite || 0) - new Date(a.activite || 0));
  const t = actifs[0];
  if (!t) return { stade: 'fait', raison: `${echecs} échec${echecs > 1 ? 's' : ''}, rien d'autre en cours`, echecs };
  return { stade: t.stade, raison: `${t.titre || 'Pilote'}${t.detail ? ' : ' + t.detail : ''}`, echecs };
}

/** Compteur d'échecs affiché à côté de l'état : '' si aucun. */
export const libelleEchecs = n => (n > 0 ? `${n} échec${n > 1 ? 's' : ''}` : '');
