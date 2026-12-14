// Bascule d'un modèle CHOISI dont le quota est épuisé (08/12 soir, l’utilisateur : « il faut corriger »). Avant : « Modèle non
// disponible : Quota Claude (abonnement) épuisé … rien n'est envoyé » dès qu'un fil avait claude:opus (ou autre) choisi.
// Maintenant le tour part sur un abonnement qui a de la marge (Codex, puis Gemini / Antigravity), jamais un modèle local ;
// la ligne « ↔ Moteur » du fil dit vers quoi et pourquoi, le modèle réel est tracé au tour, et le choix du fil n'est pas
// touché : il revient de lui-même dès que le quota est rouvert. Exception : un codeur d'Évolution attend la remise à zéro
// (server/sel-tache.mjs, sa relecture exige un autre moteur que lui). Pur : runner.mjs fournit les secours et les quotas.

const RANG = { 'codex-cli': 0, 'agy-cli': 1 };

/**
 * Chaîne de secours pour un choix explicite au quota épuisé, ou [] s'il n'y en a pas.
 * secours : [{ provider, model }] (déjà filtrés : non locaux, non bloqués, sains, règles du projet) ; charge(c) → { pct } | null ;
 * seuil : % au-delà duquel un abonnement est évité (regles.moteur.quota_evite_pct, 90 par défaut) ; epuise : fournisseur épuisé.
 */
export function chaineSecoursQuota({ secours = [], charge = () => null, seuil = 90, epuise = null } = {}) {
  return secours
    .filter(c => c?.provider && !c.provider.local && c.provider.id !== epuise && RANG[c.provider.type] != null)
    .filter(c => { const q = charge(c); return !(q && q.pct != null && q.pct >= seuil); })
    .map((c, i) => [c, i]).sort((a, b) => RANG[a[0].provider.type] - RANG[b[0].provider.type] || a[1] - b[1]).map(x => x[0]);
}

/** Raison affichée dans la ligne « ↔ Moteur » : « Claude épuisé (5 heures) jusqu'à 00:40, choix du fil gardé pour après ». */
export function raisonQuotaEpuise({ nom = '', fenetre = '', resetsAt = null } = {}) {
  const t = Date.parse(resetsAt || '');
  const hh = Number.isFinite(t) ? new Date(t).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }) : null;
  return `${String(nom || 'abonnement').replace(/ \(.*\)$/, '')} épuisé${fenetre ? ` (${fenetre})` : ''}${hh ? ` jusqu'à ${hh}` : ''} ; le modèle choisi revient dès la remise à zéro`;
}
