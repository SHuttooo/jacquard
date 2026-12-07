// Montants affichés en euros partout (demande de l’utilisateur, audit du 29/11/2026) : les budgets et coûts sont stockés en
// équivalent API (dollars, ce que renvoient les fournisseurs), mais tout texte lu par l’utilisateur ou par un agent les
// donne en euros. Même taux que la page Usage (server/couts.mjs).
export const TAUX_USD_EUR = 0.86;
export const usdVersEur = usd => (usd == null || !Number.isFinite(Number(usd)) ? null : Number(usd) * TAUX_USD_EUR);
export const eurVersUsd = eur => (eur == null || !Number.isFinite(Number(eur)) ? null : Number(eur) / TAUX_USD_EUR);
/** « 1,72 € » à partir d'un montant en dollars (équivalent API). */
export function eurTexte(usd) {
  const e = usdVersEur(usd);
  if (e == null) return '—';
  const d = e > 0 && e < 0.1 ? 3 : 2;
  return e.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ | /g, ' ') + ' €';
}
