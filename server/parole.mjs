// Règles de parole d'un fil (lot E, 30/11) : comme Claude Code, un fil répond avec le RÉSULTAT ; au plus 2 messages
// d'avancement (texte écrit entre deux outils, sans résultat ni question), ensuite il se tait jusqu'au résultat ; pas de
// récapitulatif du travail.
//  - la consigne est dans le socle commun (prompts/jacquard.md, prompts/jacquard-local.md) ;
//  - garde-fou du serveur (server/runner.mjs) : chaque morceau de texte suivi d'un outil est un « avancement » ; au 2e,
//    l'agent est prévenu (« tais-toi jusqu'au résultat ») ; les suivants ne sont plus diffusés en direct et sont RETIRÉS
//    de la réponse enregistrée (gardés dans meta.parole.replies : rien n'est perdu, l’utilisateur ne les voit pas défiler).
// Une vraie question à l’utilisateur (morceau qui finit par « ? ») n'est jamais comptée ni retirée.

export const AVANCEMENT_MAX = 2;
export const MARQUEUR_SILENCE = '(Règle de parole';

/** Avis donné à l'agent quand il a atteint le nombre de messages d'avancement permis dans ce tour. */
export function texteSilence(n = AVANCEMENT_MAX) {
  return `${MARQUEUR_SILENCE} : tu as déjà écrit ${n} messages d'avancement dans ce tour. Tais-toi maintenant jusqu'au résultat : plus aucun texte entre les outils (ni « je vais… », ni point d'étape). Ta prochaine phrase est le résultat (ou une vraie question à l’utilisateur), sans récapitulatif de ce que tu as fait.)`;
}

/** Un morceau de texte est une question à l’utilisateur s'il finit par « ? » (dernière ligne non vide). */
export function estQuestion(s) {
  const l = String(s || '').trim().split('\n').map(x => x.trim()).filter(Boolean);
  return /\?\s*\**\s*$/.test(l.at(-1) || '');
}

/**
 * Compteur de parole d'UN tour. Le moteur lui passe le texte (texte()) et chaque outil (outil()).
 *  texte(t) → { diffuser } : false quand l'agent a déjà épuisé ses messages d'avancement (le texte est retenu : s'il
 *            s'avère être le résultat, il apparaît à la fin avec la réponse enregistrée) ;
 *  outil()  → 'prevenir' une fois, quand le nombre d'avancements permis vient d'être atteint ;
 *  replier(out) → la réponse sans les avancements en trop ; etat() → { avancement, replies }.
 */
export function createParoleTour({ max = AVANCEMENT_MAX } = {}) {
  let courant = '', prevenu = false;
  const avancements = [], replies = [];
  const compte = () => avancements.filter(a => !a.question).length;
  return {
    texte(t) { courant += String(t || ''); return { diffuser: compte() < max || estQuestion(courant) }; },
    outil() {
      const s = courant.trim(); courant = '';
      if (!s) return null;
      const q = estQuestion(s);
      if (!q && compte() >= max) { replies.push(s); return null; }
      avancements.push({ texte: s, question: q });
      if (!q && compte() >= max && !prevenu) { prevenu = true; return 'prevenir'; }
      return null;
    },
    replier(out) {
      let o = String(out || '');
      for (const s of replies) { const i = o.indexOf(s); if (i >= 0) o = o.slice(0, i) + o.slice(i + s.length); }
      return replies.length ? o.replace(/\n{3,}/g, '\n\n').trim() : o;
    },
    etat: () => ({ avancement: compte(), replies: replies.length }),
    replies: () => replies.slice(),
  };
}
