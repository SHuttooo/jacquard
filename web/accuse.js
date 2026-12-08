// Accusé de réception à deux états (fiche 13, 07/12) : « vu, je m'y mets » (👀 posée par Jacquard dès le début du tour)
// puis « fait » (✅ posée à la fin d'un tour réussi). Le même emoji posé par l’utilisateur garde son rôle de simple réaction.
// Pur, testé sans navigateur : scripts/test-accuse-reception.mjs.
export const ACCUSE = { '👀': { mot: 'vu, je m’y mets', court: 'vu', classe: 'vu' }, '✅': { mot: 'fait', court: 'fait', classe: 'fait' } };
/** Libellé d'une pastille : seulement si l'emoji vient de Jacquard seul (sinon null : pastille ordinaire). */
export function accuseDe(emoji, par = []) {
  const a = ACCUSE[emoji];
  if (!a || !par.length || par.some(p => p !== 'jacquard')) return null;
  return a;
}
