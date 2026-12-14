// Une mesure qui bloquerait toute utilisation doit être confirmée régulièrement.
export const REFUS_A_REVERIFIER_MS = 20 * 60e3;

export function quotaEpuisePerime(fenetre, maintenant = Date.now()) {
  if (fenetre?.usedPct !== 100) return false;
  const age = maintenant - Date.parse(fenetre.observedAt);
  return !Number.isFinite(age) || age < 0 || age >= REFUS_A_REVERIFIER_MS;
}
