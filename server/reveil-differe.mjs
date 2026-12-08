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
 * → { differer(threadId, o) : { a: ISO, nouveau: bool }, enAttente(threadId), taille() }
 */
export function createReveilsDifferes({ relancer, maintenant = () => Date.now(), planifier = (f, ms) => { const m = setTimeout(f, ms); m.unref?.(); return m; } } = {}) {
  const attente = new Map(); // threadId → { a, action, consigne, consigneAgent }
  function differer(threadId, { action = false, consigne = null, consigneAgent = null } = {}) {
    const d = attente.get(threadId);
    if (d) { d.action = d.action || !!action; d.consigne = d.consigne || consigne; d.consigneAgent = d.consigneAgent || consigneAgent; return { a: new Date(d.a).toISOString(), nouveau: false }; }
    const now = maintenant(), a = heureSuivante(now);
    const x = { a, action: !!action, consigne, consigneAgent };
    attente.set(threadId, x);
    planifier(() => {
      attente.delete(threadId);
      try { relancer?.(threadId, { action: x.action, consigne: x.consigne, consigneAgent: x.consigneAgent }); } catch (e) { console.error('réveil différé', e.message); }
    }, a - now);
    return { a: new Date(a).toISOString(), nouveau: true };
  }
  return { differer, enAttente: id => attente.has(id), taille: () => attente.size };
}

export const TEXTE_REVEIL_DIFFERE = '(Réveil différé : des messages automatiques, dont des comptes rendus de sous-fils, sont arrivés pendant que la limite de réveils de l’heure était atteinte ; ils sont ci-dessus. Lis-les et fais la suite de ton plan.)';
