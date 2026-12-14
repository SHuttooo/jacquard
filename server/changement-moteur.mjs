// Annonce d'un changement de moteur dans le fil (07/12) : une ligne, moteur d'avant, moteur d'après, raison. Vaut pour toute
// cause : quota d'abonnement réel (seuils-quota.mjs), panne (secours de la chaîne), choix de modèle, routage Auto. Un budget
// ou une allocation de fil n'en est JAMAIS une : il n'en existe plus (budgets.mjs, FILET_FACTEUR : pause, même moteur).

/** « ↔ Moteur : Opus → Gemini 4 Argon (raison) » */
export function ligneChangementMoteur({ avant, apres, raison }) {
  return `↔ Moteur : ${avant || 'autre modèle'} → ${apres || 'autre modèle'} (${raison || 'routage Auto du tour'})`;
}

/** Raison du changement, de la plus précise à la plus générale. */
export function raisonChangement({ bascule = null, basculeQuota = null, choixAvant = null, choixMaintenant = null, nom = p => p?.nom || p?.id } = {}) {
  if (bascule?.raison) return `panne : ${String(bascule.raison).slice(0, 120)}`;
  if (basculeQuota?.epuise) return basculeQuota.raison; // choix explicite au quota épuisé (server/bascule-explicite.mjs)
  if (basculeQuota) {
    const restant = basculeQuota.pct != null ? Math.max(0, Math.round(100 - basculeQuota.pct)) : null;
    return `quota ${String(nom(basculeQuota.de?.provider) || '').replace(/ \(.*\)$/, '')}${restant != null ? ` : ${restant} % restant` : ' bas'}${basculeQuota.fenetre ? ` (${basculeQuota.fenetre})` : ''}, réserve ${basculeQuota.reserve} %`;
  }
  if (choixMaintenant && choixMaintenant !== 'auto' && choixMaintenant !== choixAvant) return `modèle choisi : ${choixMaintenant}`;
  if (choixMaintenant && choixMaintenant !== 'auto') return `modèle choisi pour ce fil : ${choixMaintenant}`;
  return 'routage Auto du tour';
}
