// Réveils différés (point 23 Astrolab, 07/12). Entre 21:30 et 22:00, le Pilote d'Astrolab (fil 00e28369) a atteint la limite de
// 10 réveils automatiques par heure : chaque compte rendu de sous-fil reçu ensuite était PERDU (reveiller rendait false
// après que l'orchestration l'avait retiré de sa file), puis le chien de garde le reprenait en « message rangé, sans réveil »
// (coordinateur, aucune action attendue). Résultat : 4 comptes rendus en attente et un Pilote figé avec 5 étapes à faire.
//
// La limite reste (pas de ping-pong sans fin entre agents), mais elle ne perd plus rien : le message est gardé dans le fil
// et UN réveil est programmé au début de l'heure suivante (un par fil, quel que soit le nombre de messages gardés). Au
// moment du réveil, le fil est relu : déjà au travail (il lit ses messages), archivé, ou coordinateur sans action attendue
// → rien. Le minuteur est injectable (bancs).

/** Début de l'heure suivante (+ marge), en ms depuis l'époque. */
export const heureSuivante = (t, marge = 5000) => t - (t % 3600e3) + 3600e3 + marge;

/**
 * relancer(threadId, { action, consigne, consigneAgent }) : appelé une fois à l'heure dite (index.mjs › reveiller).
 * Lot 3 (09/12) : le réveil est une ÉCHÉANCE en base (« reveil:<fil> », server/ordonnanceur.mjs) : un redémarrage de
 * Jacquard ne le perd plus. → { differer(threadId, o) : { a: ISO, nouveau: bool }, enAttente(threadId), taille() }
 */
export function createReveilsDifferes({ relancer, ordonnanceur, maintenant = () => Date.now() } = {}) {
  if (!ordonnanceur) throw new Error('réveils différés : ordonnanceur requis (server/ordonnanceur.mjs)');
  ordonnanceur.enregistrer('reveil_differe', e => {
    const x = e.donnees || {};
    return relancer(e.thread_id, { action: !!x.action, consigne: x.consigne || null, consigneAgent: x.consigneAgent || null });
  });
  const cle = id => `reveil:${id}`;
  function differer(threadId, { action = false, consigne = null, consigneAgent = null } = {}) {
    const neuf = { action: !!action, consigne, consigneAgent };
    // Un réveil déjà prévu pour ce fil : un seul, à la même heure ; ce qu'il doit faire s'additionne.
    const r = ordonnanceur.programmer(cle(threadId), 'reveil_differe', heureSuivante(maintenant()), { thread_id: threadId, donnees: neuf,
      fusion: (d, n) => ({ action: !!(d?.action || n.action), consigne: d?.consigne || n.consigne, consigneAgent: d?.consigneAgent || n.consigneAgent }) });
    return { a: new Date(r.du_le).toISOString(), nouveau: r.nouveau };
  }
  return { differer, enAttente: id => !!ordonnanceur.prevue(cle(id)), taille: () => ordonnanceur.liste().filter(e => e.quoi === 'reveil_differe').length };
}

export const TEXTE_REVEIL_DIFFERE = '(Réveil différé : des messages automatiques, dont des comptes rendus de sous-fils, sont arrivés pendant que la limite de réveils de l’heure était atteinte ; ils sont ci-dessus. Lis-les et fais la suite de ton plan.)';
