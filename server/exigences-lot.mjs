// Exigences d'une fiche, cochées par le codeur (08/12, déblocage fait par Claude Code).
// Nuit du 07 au 08/12 : 5 lots sur 6 refusés par la relecture étaient vraiment incomplets (lot 19 : la moitié de la piste
// non traitée ; lot 25 : deux moteurs sur quatre ; lot 21 : fiche écartée sur une hypothèse). Le codeur liste désormais les
// exigences de la fiche AVANT de coder et les coche une à une dans son bilan. Une exigence « NON FAIT » sans raison
// acceptable renvoie le lot au codeur (seconde passe) AVANT la relecture croisée, qui ne paie pas pour un lot incomplet.

export const CONSIGNE_EXIGENCES = `0. EXIGENCES (avant de coder) : relis la fiche complète et écris la liste numérotée de TOUTES ses exigences, tirées du constat ET de la piste (E1, E2…), pas seulement la plus facile. Une exigence que tu juges fausse ou hors noyau reste dans la liste, avec ta raison.`;
export const CONSIGNE_BILAN_EXIGENCES = `Ton bilan commence par la liste cochée, une ligne par exigence : « E1 : FAIT — <commit, test> » ou « E1 : NON FAIT — <raison> » ou « E1 : ÉCARTÉE — <preuve qu'elle est déjà faite ou fausse> ». Ne dis jamais « corrigé » s'il reste une exigence NON FAIT.`;

const sansGras = t => String(t || '').replace(/[*_`]+/g, '');
/** Exigences cochées d'un bilan : [{ id: 'E1', etat: 'fait' | 'non_fait' | 'ecartee', texte }]. Pur. */
export function lireExigences(texte) {
  const out = new Map();
  for (const m of sansGras(texte).matchAll(/^\s*(?:[-*•]\s*)?(E\d{1,2})\s*[:.)–—-]\s*(NON[ -]FAITE?S?|FAITE?S?|[ÉE]CART[ÉE]E?S?)\b\s*[—–:-]?\s*([^\n]*)/gim)) {
    const etat = /^NON/i.test(m[2]) ? 'non_fait' : /^FAIT/i.test(m[2]) ? 'fait' : 'ecartee';
    out.set(m[1].toUpperCase(), { id: m[1].toUpperCase(), etat, texte: m[3].trim().slice(0, 400) });
  }
  return [...out.values()];
}
/** Raison acceptable de ne pas faire une exigence (noyau, accord de l’utilisateur, hors du NAS). Pur. */
const RE_RAISON_OK = /\bnoyau\b|accord de l’utilisateur|phrase de l’utilisateur|hors (du )?NAS|sur le PC de l’utilisateur|action ext[ée]rieure/i;
/** Exigences NON FAIT sans raison acceptable : elles renvoient le lot au codeur. Pur. */
export function exigencesManquantes(liste = []) {
  return liste.filter(e => e.etat === 'non_fait' && !RE_RAISON_OK.test(e.texte));
}
