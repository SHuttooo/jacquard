export const TYPES_MESSAGE_FIL = {
  question: 'Question',
  reponse: 'Réponse',
  passation: 'Passation',
  statut: 'Statut',
  escalade: 'Escalade',
};

/** Métadonnées de transport exposables dans lire_fil, y compris pour un message paginé. */
export function lireMessageEntreFils(message) {
  const brut = message?.meta;
  let meta = brut;
  if (typeof brut === 'string') { try { meta = JSON.parse(brut); } catch { return null; } }
  const m = meta?.message_fil;
  if (!m || !Object.hasOwn(TYPES_MESSAGE_FIL, m.type) || message.author !== `fil:${m.source}`) return null;
  return { type: m.type, source: m.source, ...(m.repond_a != null ? { repond_a: m.repond_a } : {}) };
}
