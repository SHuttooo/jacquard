// Accès à la forge (Forgejo du NAS, 100.64.0.10:3030) pour les fils de certains projets (07/12, accord de l’utilisateur :
// « Accès PC des agents : oui au chantier », projet Astrolab). Avant, le bac à sable Bash n'ouvrait que npm, PyPI et GitHub :
// `git ls-remote` vers la forge était refusé. Ici on n'ajoute QUE cet hôte, et seulement :
//   - pour les projets de PROJETS_FORGE (et leurs sous-projets) ;
//   - si le réseau du harnais n'est pas « aucun » et si l'environnement du fil n'est pas « fermé » ;
//   - si l'environnement du fil est « liste », jamais : la liste de l’utilisateur fait foi.
// Le garde ne change pas : git push reste une carte (publication), push forcé, miroir et suppression de branche restent
// interdits, git fetch / lfs lock passent comme avant. Pur : testé par scripts/test-forge-fils.mjs.
export const HOTE_FORGE = '100.64.0.10';
// 07/12 soir (L’utilisateur : « Forgejo doit être tout ce qu'on stocke en Git ») : tous les projets, plus seulement Astrolab.
export const PROJETS_FORGE = ['*'];

/** Le projet (ou un de ses ancêtres, du plus proche au plus lointain) a-t-il droit à la forge ? */
export const projetForge = (ids = []) => PROJETS_FORGE.includes('*') ? ids.length > 0 : ids.some(id => PROJETS_FORGE.includes(String(id || '').toLowerCase()));

/**
 * domaines : liste du bac à sable après environnement ; H : harnais effectif ; envFil : { reseau } de l'environnement du fil
 * (null = standard). Rend la liste, avec la forge en plus quand c'est permis.
 */
export function domainesAvecForge(domaines, { ids = [], H = {}, envFil = null } = {}) {
  if (!projetForge(ids)) return domaines;
  if (H.reseau === 'aucun') return domaines;
  if (envFil && ['aucun', 'liste'].includes(envFil.reseau)) return domaines;
  return domaines.includes(HOTE_FORGE) ? domaines : [...domaines, HOTE_FORGE];
}
