// Délai maximum d'un tour d'agent (#74, « ok noyau 5 ») : moteur.delai_tour_min (20 min par défaut), allongé pour le code
// par moteur.delai_tour_min_par_role (clé « code » : rôle code, fil d'un chantier ou d'un projet de code). Au-delà, le tour
// est arrêté proprement et repris automatiquement (moteur.suites_auto_delai, 3 par défaut), puis bilan.
export const DELAI_TOUR_DEFAUT_MIN = 20, DELAI_TOUR_PLAFOND_MIN = 120;
const borne = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, DELAI_TOUR_PLAFOND_MIN) : null; };
export function delaiTourMin(moteur = {}, cle = null) {
  const parRole = moteur?.delai_tour_min_par_role || {};
  return (cle != null && borne(parRole[cle])) || borne(moteur?.delai_tour_min) || DELAI_TOUR_DEFAUT_MIN;
}
// Le plus long délai possible : la santé ne déclare un tour « bloqué » qu'au-delà.
export function delaiTourMaxMin(moteur = {}) {
  return Math.max(delaiTourMin(moteur), ...Object.keys(moteur?.delai_tour_min_par_role || {}).map(k => delaiTourMin(moteur, k)));
}
