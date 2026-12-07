// Secrets masqués dans les sorties d'outils (amélioration auto du 30/11) : une clé d'API, un jeton, un mot de passe ou une
// clé privée lus par un agent (fichier, commande, mail, fil) n'arrivent plus en clair au modèle, ni dans l'interface, ni
// dans l'archive des conversations. Même détecteur que les archives importées (server/importeurs/secrets.mjs) : chaque
// secret devient [SECRET:type:empreinte], stable pour une même valeur.
//
// Retour en écriture : un agent qui relit un fichier masqué puis le réécrit (ou y remplace un passage) renvoie les marques.
// demasquer() les remplace par les vraies valeurs trouvées dans le fichier d'origine (même marque) : le secret n'est ni
// perdu, ni remplacé par la marque. Une marque inconnue reste telle quelle (jamais de valeur inventée).
import { masquer } from './importeurs/secrets.mjs';

const RE_MARQUE = /\[SECRET:[a-z-]+:[0-9a-f]{6}\]/g;

/** Texte de sortie d'outil, secrets masqués. Rend le texte tel quel s'il n'y a rien (ou si ce n'est pas une chaîne). */
export function masquerSortie(texte) {
  if (typeof texte !== 'string' || texte.length < 8) return texte;
  try { return masquer(texte).texte; } catch { return texte; }
}

/** Remplace dans `texte` les marques [SECRET:…] par les vraies valeurs trouvées dans `sources` (contenus d'origine). */
export function demasquer(texte, sources = []) {
  if (typeof texte !== 'string' || !texte.includes('[SECRET:')) return texte;
  const valeurs = new Map();
  for (const s of sources) if (typeof s === 'string' && s) { try { masquer(s, { valeurs }); } catch {} }
  if (!valeurs.size) return texte;
  return texte.replace(RE_MARQUE, x => (valeurs.has(x) ? valeurs.get(x) : x));
}
