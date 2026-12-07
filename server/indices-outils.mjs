// Indices donnés à l'agent pendant son tour, après certains résultats d'outils (02/12/2026, audit du fil « imprimante »).
// Ils ne bloquent rien et ne changent aucune décision du garde : ils disent seulement à l'agent ce qui marche mieux,
// une fois par tour et par sujet (injectés au prochain point d'arrêt, comme les alertes du filet).
//  1. Gemini / Antigravity relit les schémas des outils MCP dans ~/.gemini/antigravity-cli/mcp/<serveur>/<outil>.json :
//     lecture refusée (ses propres règles, ou le garde pour lire_fichier). Il réessayait. → « utilise chercher_outil ».
//  2. Recherche web utilisée pour lire une page (« URL exacte », « site:… ») : 33 des 59 search_web du fil.
//     → « lis l'URL avec telecharger (ou le navigateur partagé) ».
//  3. Même recherche reformulée encore et encore (même modèle × même marchand jusqu'à 8 fois) : à la 3e requête
//     quasi identique → « arrête de reformuler, passe au marchand suivant ou réponds avec ce que tu as ».

/** Chemin d'un schéma d'outil MCP rangé par Antigravity (illisible par l'agent). */
export const RE_SCHEMA_AGY = /[\\/]\.gemini[\\/]antigravity(-cli)?[\\/]mcp([\\/]|$)/i;

export const INDICE_SCHEMAS = "Les fichiers .json de ~/.gemini/antigravity-cli/mcp/ (schémas des outils) ne sont pas lisibles : ne les ouvre plus. Pour voir les paramètres exacts d'un outil Jacquard, utilise chercher_outil {noms:[\"nom_de_l_outil\"]} ou chercher_outil {recherche:\"mots-clés\"} ; les paramètres sont aussi écrits à la fin de la description de chaque outil.";

export const INDICE_URL = "search_web ne lit pas une page : pour lire une URL précise, utilise lire_page {url} (ou telecharger {url, lire: true} : texte de la page dans la réponse) ou le navigateur partagé s'il est ouvert, pas une recherche « URL exacte » ou « site:… ». Un site qui répond 403 ou 404 : passe au marchand ou à la source suivante.";

export const INDICE_REFORMULE = "Tu reformules la même recherche pour la 3e fois (mêmes produits, même site) : les extraits ne t'en diront pas plus. Passe à une autre source (autre marchand, fiche du fabricant via telecharger) ou réponds avec ce que tu as déjà, en disant ce qui reste à vérifier.";

/** Message à ajouter au refus d'une lecture de schéma (mcp-fichiers, outils natifs) ; '' sinon. */
export function noteSchemaOutil(chemin) {
  return RE_SCHEMA_AGY.test(String(chemin || '')) ? ` — ${INDICE_SCHEMAS}` : '';
}

const nomCourt = n => String(n || '').replace(/^mcp__[^_]+__/, '');
const cheminDe = i => String(i?.chemin ?? i?.path ?? i?.Path ?? i?.file_path ?? i?.AbsolutePath ?? i?.absolute_path ?? '');
const VIDES = new Set(['prix', 'de', 'du', 'la', 'le', 'les', 'et', 'ou', 'or', 'en', 'pour', 'sur', 'avec', 'url', 'exacte', 'site', 'https', 'http', 'www', 'fr', 'com', 'france', 'ttc', 'ht', 'livraison', 'frais', 'port', 'fiche', 'produit', 'vs', 'a', 'un', 'une', 'des']);
/** Mots significatifs d'une requête (minuscules, sans accents ni ponctuation, sans mots vides). */
export function motsRequete(q) {
  return new Set(String(q || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/).filter(m => m.length > 1 && !VIDES.has(m)));
}
// Ressemblance de deux requêtes : part des mots de la plus courte présents dans l'autre (les reformulations ajoutent ou
// retirent des mots), et au moins une référence commune (mot avec un chiffre : modèle, code fabricant, EAN).
const ressemblance = (a, b) => {
  let n = 0, ref = false; for (const x of a) if (b.has(x)) { n++; if (/\d/.test(x)) ref = true; }
  const m = Math.min(a.size, b.size); return ref && m ? n / m : 0;
};
/** Requête qui sert à lire une page plutôt qu'à chercher. */
export const RE_REQUETE_URL = /\bsite:|\burl\s+exacte\b|\bhttps?:\/\/|\bURL\b/i;

/**
 * Indices d'un tour. apresResultat(outil, { text, error }) → texte à injecter, ou null. Chaque indice une fois par tour.
 * @param {{ seuilProche?: number, repetitions?: number }} o seuil de ressemblance (part des mots communs) et nombre de requêtes proches
 */
export function createIndices({ seuilProche = 0.5, repetitions = 3 } = {}) {
  const donnes = new Set(), requetes = [];
  const une = (cle, texte) => (donnes.has(cle) ? null : (donnes.add(cle), texte));
  return {
    apresResultat(outil, { text = '', error = false } = {}) {
      const nom = nomCourt(outil?.name), input = outil?.input || {};
      if (error && /^(read_file|view_file|lire_fichier|lister_fichiers|chercher)$/.test(nom) && (RE_SCHEMA_AGY.test(cheminDe(input)) || RE_SCHEMA_AGY.test(String(text))))
        return une('schemas', INDICE_SCHEMAS);
      if (nom === 'search_web' || nom === 'chercher_web' || nom === 'WebSearch') {
        const q = String(input.query ?? input.requete ?? input.recherche ?? input.q ?? '');
        const mots = motsRequete(q);
        const proches = requetes.filter(r => ressemblance(r, mots) >= seuilProche).length;
        requetes.push(mots);
        if (proches + 1 >= repetitions) { const i = une('reformule', INDICE_REFORMULE); if (i) return i; }
        if (RE_REQUETE_URL.test(q)) return une('url', INDICE_URL);
      }
      return null;
    },
  };
}
