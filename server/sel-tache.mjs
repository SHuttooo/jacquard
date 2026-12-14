// Moteur d'une tâche relancée (08/12, lot 29 / P-047 : lancé en claude:opus par le Pilote Évolution, codé en Sonnet après
// « Tâche #112 reprise après redémarrage »). Les reprises (après un accord, après un redémarrage de Jacquard) relançaient
// la tâche en « auto », et le routage économe / de fond remettait Sonnet. Règle : un choix explicite gagne ; sinon le choix
// déjà fait pour cette tâche (mémoire du serveur) ; sinon le moteur écrit par le Pilote dans evolution_lots.moteur.
// Pur (pas de base) : runner.mjs fournit la mémoire et le moteur du lot.

/** Moteur explicite exploitable (« fournisseur:modèle », pas « :auto », pas vide), ou null. */
export const moteurExplicite = m => (typeof m === 'string' && /^[\w-]+:[\w.-]+$/.test(m) && !/:auto$/.test(m)) ? m : null;

/** sel à utiliser pour lancer la tâche. memorise : choix déjà fait (ou undefined) ; moteurLot : evolution_lots.moteur. */
export function selTache(sel, { memorise = null, moteurLot = null } = {}) {
  if (sel && sel !== 'auto') return sel;
  return moteurExplicite(memorise) || moteurExplicite(moteurLot) || sel || 'auto';
}

// Quota épuisé pour un moteur choisi explicitement (08/12 soir, lot 34 / tâche #119) : la tâche passait « bloque » 80 ms après
// sa création (aucun tour), et le Pilote classait le lot en échec alors que rien n'avait été tenté. Règle : pas de bascule
// silencieuse vers un autre modèle (méthode de l’utilisateur) ; la tâche attend la remise à zéro annoncée et repart seule, sur le
// même moteur. Pur : rend le moment de la reprise (ms depuis l'époque), ou null si l'erreur n'est pas un quota épuisé.
export const MARGE_REPRISE_QUOTA_MS = 3 * 60e3;   // le CLI met parfois une minute ou deux à rouvrir après la remise à zéro
export const ATTENTE_QUOTA_MAX_MS = 6 * 3600e3;   // au-delà (quota de la semaine) : pas de reprise seule, la tâche reste bloquée
export function repriseApresQuota(e, maintenant = Date.now()) {
  const q = e && e.quotaEpuise;
  if (!q || e.arrete) return null;
  const fin = Date.parse(q.resetsAt || '');
  const quand = Number.isFinite(fin) ? fin + MARGE_REPRISE_QUOTA_MS : maintenant + 30 * 60e3;
  if (quand - maintenant > ATTENTE_QUOTA_MAX_MS) return null;
  return Math.max(maintenant + 60e3, quand);
}
