// Auteur d'un message posté par l'API d'envoi (POST /api/threads/:id/messages), fiche 15 (07/12, l’utilisateur : « un message
// tapé par un agent ou par Claude (relais, tests) s'affiche avec son vrai auteur, jamais comme proprio »).
// Avant : l'auteur était toujours le compte de la session (U.id), donc « proprio » dès qu'un relais ou un test utilisait
// sa session. Maintenant : l'interface de l’utilisateur n'envoie rien de spécial (auteur = son compte) ; un relais, un test ou
// un agent déclare son origine (champ `origine` du corps, ou en-tête x-jacquard-origine) et le message est enregistré
// sous « relais:<nom> ». Un message d'origine déclarée n'est JAMAIS une saisie de l’utilisateur : le serveur n'en tire ni
// accord de déploiement, ni accord par phrase, ni preuve de saisie (voir la route, qui lit `parUtilisateur`).
// Module pur, testé sans serveur : scripts/test-auteur-heure.mjs.

/** Nettoie un nom d'origine : lettres, chiffres, point, tiret, souligné ; 32 caractères au plus. Rend '' si rien d'utilisable. */
export function nomOrigine(v) {
  return String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}

/**
 * Qui écrit ? `user` : compte de la session ({ id }), `corps` : corps JSON de la requête, `entetes` : req.headers.
 * Rend { author, parUtilisateur, origine } : parUtilisateur est vrai seulement pour le compte lui-même, sans origine déclarée.
 */
export function auteurDuMessage({ user, corps = {}, entetes = {} } = {}) {
  const compte = String(user?.id || 'proprio');
  const brut = corps?.origine ?? entetes?.['x-jacquard-origine'] ?? entetes?.['x-jacquard-origine'];
  const origine = nomOrigine(Array.isArray(brut) ? brut[0] : brut);
  if (!origine) return { author: compte, parUtilisateur: compte === 'proprio', origine: null };
  // « proprio », « jacquard » et « verificateur » ne s'usurpent pas : le préfixe « relais: » garde l'auteur distinct.
  return { author: `relais:${origine}`, parUtilisateur: false, origine };
}
