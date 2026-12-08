// Lignes techniques retirées de l'AFFICHAGE d'une réponse dans le fil (01/12/2026, retour de l’utilisateur après la soirée
// « idée cadeau ») : « Utilise l'outil mcp__jacquard__… » (texte écrit par certains modèles au lieu d'agir, ou recopié de
// l'activité), blocs de code vides, et la ligne de fin « Statut : PAS FINI / TERMINÉ » (exigée par la consigne de bilan :
// elle sert au serveur, server/fin-fiable.mjs › lireBilan, et l'état du tour est déjà montré par sa pastille).
// Le message en base reste intact (le serveur, l'archive et la copie gardent le texte complet) ; seul le rendu change.
// Module pur, testé sans navigateur : scripts/test-nettoyer-reponse.mjs.

// « Utilise l'outil mcp__jacquard__x », « J'utilise l’outil `mcp__…` », « Appel de l'outil mcp__… », « Using tool mcp__… »,
// ou une ligne faite seulement d'un nom d'outil mcp__… : jamais une phrase pour l’utilisateur.
const LIGNE_OUTIL = /^\s*(?:[>*_-]\s*)*(?:(?:j['’]\s*)?utilis(?:e|er|ant)\s+l['’]\s*outil|appel(?:le)?\s+(?:de\s+)?l['’]\s*outil|outil\s*:|using\s+(?:the\s+)?tool|calling\s+(?:the\s+)?tool|tool\s*:)?\s*[`*_"«]*\s*mcp__[\w-]+(?:__[\w-]+)?[`*_"»]*\s*(?:\([^)\n]*\))?\s*[.:…]*\s*$/i;
const LIGNE_OUTIL_PHRASE = /^\s*(?:[>*_-]\s*)*(?:j['’]\s*)?(?:utilis(?:e|er|ant)|appel(?:le)?)\s+(?:de\s+)?l['’]\s*outil\s+[`*_"«]*mcp__[^\n]{0,160}$/i;
// Dernière ligne du bilan : « Statut : PAS FINI », « **Statut : TERMINÉ** », « Statut : TERMINÉ — en attente de ton choix ».
const LIGNE_STATUT = /^\s*(?:[>*_-]\s*)*\**\s*statut\s*\**\s*:\s*\**\s*(?:PAS\s+FINI|TERMIN[ÉE]E?|INCOMPLET|BLOQU[ÉE]E?)(?![A-Za-z])[^\n]*$/i;

// Phrases d'étape en anglais (07/12, preuve Q252/Q253 : « There's compiler.sh… », « The build ran this time… ») : la
// consigne (prompts/jacquard.md) demande le français, mais certains tours glissent. Un paragraphe nettement anglais est
// retiré de l'affichage SEULEMENT s'il reste du français dans la réponse (une réponse entièrement en anglais reste montrée).
const MOTS_EN = new Set(['the', 'i', "i'll", "i'm", "i've", 'it', "it's", 'its', 'with', 'this', 'that', "there's", 'there', 'let', 'me', 'now', 'and', 'to', 'of', 'is', 'was', 'will', 'for', 'we', 'my', 'then', 'first', 'next', 'time', 'ran', 'read', 'check', 'fix', 'need', 'look', 'run', 'build', 'should', 'which', 'but', 'from', 'what', "let's", "don't", "doesn't", 'are', 'have', 'has', 'be', 'so', 'just', 'see', 'into', 'failed', 'found']);
const MOTS_FR = new Set(['le', 'la', 'les', 'je', 'de', 'du', 'des', 'et', 'est', 'un', 'une', 'pour', 'avec', 'dans', 'sur', 'pas', 'que', 'qui', 'ce', 'il', 'elle', 'au', 'aux', 'ne', 'à', 'tu', 'ton', 'ta', 'tes', 'mais', 'ou', 'en', 'se', 'son', 'sa', 'ses', 'puis']);
function langue(par) {
  const mots = par.toLowerCase().replace(/[’`]/g, "'").match(/[a-zàâçéèêëîïôûùüÿœ']+/g) || [];
  let en = 0, fr = 0; for (const w of mots) { if (MOTS_EN.has(w)) en++; if (MOTS_FR.has(w)) fr++; }
  if (/[éèêàùçœ]/i.test(par)) fr++;
  return en >= 2 && fr === 0 ? 'en' : fr >= 2 && fr > en ? 'fr' : '?';
}
export function sansEtapesAnglaises(s) {
  const pars = String(s).split(/\n{2,}/);
  const prose = p => !/\u0000B|^\s*([#|>]|[-*+]\s|\d+[.)]\s)/.test(p);
  if (!pars.some(p => prose(p) && langue(p) === 'fr')) return s;
  return pars.filter(p => !(prose(p) && langue(p) === 'en')).join('\n\n');
}

export function nettoyerReponse(texte) {
  const src = String(texte ?? '');
  if (!src) return src;
  // Blocs de code : les vides partent, les autres sont mis de côté (leur contenu n'est jamais retouché).
  const blocs = [];
  let s = src.replace(/```[^\n`]*\n?([\s\S]*?)```/g, (tout, corps) => {
    if (!corps.trim()) return '';
    blocs.push(tout); return `\u0000B${blocs.length - 1}\u0000`;
  });
  s = s.split('\n').filter(l => !LIGNE_OUTIL.test(l) && !LIGNE_OUTIL_PHRASE.test(l) && !LIGNE_STATUT.test(l)).join('\n');
  s = sansEtapesAnglaises(s);
  s = s.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return s.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocs[Number(i)]);
}
