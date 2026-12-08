// Règle de fin de tour commune à tous les moteurs (Claude, Gemini, Codex, modèles locaux) et aux consignes d'Évolution
// (07/12/2026, « Jacquard ne doit plus rester bloqué ») : un tour ne se termine jamais sur une question « A ou B ? »
// quand une des options est faisable sans l’utilisateur. L'agent fait l'option recommandée jusqu'au bout, puis pose UNE
// seule carte pour ce qui lui revient vraiment.
// Le texte est recopié tel quel dans prompts/jacquard.md (socle des moteurs Claude, Gemini, Codex), sa version courte dans
// prompts/jacquard-local.md (modèles locaux), et il est
// ajouté aux consignes des chantiers Évolution (server/pilote-evolution.mjs, server/relecture-croisee.mjs).
// scripts/test-regle-fin-de-tour.mjs vérifie qu'il est présent partout.

export const REGLE_FIN_DE_TOUR = 'End of turn: never end a turn on an "A or B?" question when one of the options is doable without the user. Do the option you recommend all the way, then ask ONE card (proposer_choix or demander_a_utilisateur) for what really belongs to them.';

// Version courte, pour le prompt des modèles locaux (prompts/jacquard-local.md, borné en taille) : elle remplace la phrase
// « Un choix réversible : proposer_choix (option recommandée) et continue dessus sans attendre ; seul l'irrémédiable attend. »
export const REGLE_FIN_DE_TOUR_COURTE = 'End of turn: never on an "A or B?" question if one option is doable: do the recommended option all the way, then ONE card (proposer_choix); only the irreversible waits.';
