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
  s = s.replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
  return s.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocs[Number(i)]);
}
