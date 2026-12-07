// Outil des agents « brouillon » (01/12, server/brouillon.mjs) : le brouillon d'un GROS projet, dans le dossier du fil.
// Proposé dès que le garde le connaît (liste OUTILS_JACQUARD de server/garde.mjs, noyau : docs/propositions-noyau-brouillon.md) ;
// avant, le garde refuserait l'appel (« outil Jacquard inconnu du garde ») : inutile de le montrer.
import { gardeConnait } from './mcp-evolution.mjs';

export const NOMS_OUTILS_BROUILLON = ['brouillon'];
// Tous ceux qui conduisent un travail (pas l'auditeur, qui ne fait que lire).
export const ROLES_OUTILS_BROUILLON = ['coordination', 'pilote', 'pilote_code', 'fil', 'code', 'patron', 'plan'];

export function outilsBrouillon(call, { source = null } = {}) {
  if (!gardeConnait('brouillon', source)) return [];
  return [{
    name: 'brouillon',
    description: "Brouillon d'un GROS projet (plusieurs jours, plusieurs parties, ou décision structurante), ouvert à côté du fil : l’utilisateur le retouche (plan, carte, blocs, dessin) avant que tu agisses. « ecrire » : tout brouillon.md (format ci-dessous) ; refusé si l’utilisateur l'a retouché depuis ta dernière lecture. « lire » : le brouillon et ses retouches depuis ta dernière lecture (elles PRIMENT). « diff » : seulement ses retouches. Format : « # Titre », « > But : … », puis par bloc « ## Titre {#id état} » (### sous-bloc, #### sous-sous-bloc ; état = décidé, à trancher ou idée), « Pourquoi : … », « Dépend de : #id, #id2 », « > Jacquard : ta recommandation » ; garde les « > » de l’utilisateur et les « @x,y ». Petit travail : pas de brouillon.",
    inputSchema: { type: 'object', properties: {
      action: { type: 'string', enum: ['ecrire', 'lire', 'diff'], description: 'ecrire (remplace tout le brouillon), lire (défaut) ou diff' },
      md: { type: 'string', description: 'pour ecrire : le contenu complet de brouillon.md' },
    } },
    run: a => call('brouillon', a),
  }];
}
