// Outil d'agent « signaler_a_evolution » (boîte Retours → Évolution, server/retours-evolution.mjs) : depuis N'IMPORTE QUEL
// projet, un agent envoie à Jacquard Évolution ce qui cloche dans Jacquard (outil, consigne, garde, interface…).
// Un outil de Jacquard inconnu du garde est refusé (liste OUTILS_JACQUARD de server/garde.mjs, noyau) : l'outil n'est donc
// PROPOSÉ aux agents que si le garde le connaît (proposition P1 de docs/propositions-noyau-evolution.md). En attendant,
// noter_amelioration (déjà connu du garde) arrive dans la même boîte, et la route /api/agent/signaler_a_evolution existe.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const NOMS_OUTILS_EVOLUTION = ['signaler_a_evolution'];

/** Vrai si le garde (source donnée, ou server/garde.mjs) connaît l'outil. Pur si `source` est donné. */
export function gardeConnait(nom, source = null) {
  let g = source;
  if (g == null) { try { g = readFileSync(fileURLToPath(new URL('./garde.mjs', import.meta.url)), 'utf8'); } catch { return false; } }
  const l = (String(g).match(/const OUTILS_JACQUARD = new Set\(\('([^']+)'\)/) || [])[1] || '';
  return l.split(/\s+/).includes(nom);
}

export function outilsEvolution(call, { source = null } = {}) {
  if (!gardeConnait('signaler_a_evolution', source)) return [];
  return [{
    name: 'signaler_a_evolution',
    description: "Envoie à « Jacquard Évolution » (boîte Retours → Évolution) ce qui cloche dans Jacquard lui-même, depuis n'importe quel projet : outil de Jacquard qui marche mal, consigne ou rôle qui fait perdre du temps, garde trop strict, interface, manque d'un outil. Pas pour une erreur de ton propre travail. Sans question à l’utilisateur : la boîte dédoublonne (même problème = compteur), trie par gravité puis fréquence, et la boucle d'Évolution le corrige dans un chantier. Projet sensible : seul un résumé neutre sort du projet (ni titre ni texte).",
    inputSchema: { type: 'object', properties: {
      titre: { type: 'string', description: 'ce qui cloche, en une phrase' },
      constat: { type: 'string', description: 'ce que tu as observé (message d’erreur, fréquence, exemple) ; pas de secret ni de donnée personnelle' },
      proposition: { type: 'string', description: 'correction proposée (facultatif)' },
      gravite: { type: 'string', enum: ['bloquant', 'genant', 'idee'], description: 'bloquant : empêche de travailler ; genant : fait perdre du temps ; idee : amélioration' },
      outil: { type: 'string', description: 'outil de Jacquard concerné (facultatif)' },
    }, required: ['titre'] },
    run: a => call('signaler_a_evolution', a),
  }];
}
