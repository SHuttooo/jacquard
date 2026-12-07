// Outils MCP des tâches récurrentes (point B, 03/12, server/recurrents.mjs). Comme server/mcp-nas.mjs : un outil de Jacquard
// inconnu du garde est refusé (OUTILS_JACQUARD de server/garde.mjs, noyau) ; chacun n'est donc PROPOSÉ aux agents que si le
// garde le connaît (le coordinateur ajoute les trois noms au garde dans un commit noyau séparé).
import { gardeConnait } from './mcp-evolution.mjs';
import { NOMS_OUTILS_RECURRENTS, MAX_PAR_PROJET } from './recurrents.mjs';

export { NOMS_OUTILS_RECURRENTS };
// Qui travaille ou coordonne (pas le mode plan, pas l'auditeur : ils ne programment rien).
export const ROLES_OUTILS_RECURRENTS = ['coordination', 'pilote', 'pilote_code', 'fil', 'code', 'patron'];

export function outilsRecurrents(call, { source = null } = {}) {
  const t = [
    {
      name: 'programmer_recurrent',
      description: `Programme une tâche RÉCURRENTE de ce projet : à chaque échéance (heure de Paris), Jacquard relance la consigne dans un fil dédié, avec tes droits ou moins. quand : « tous les jours 08:00 », « chaque lundi 09:30 », « toutes les 6 heures » (1 h minimum). Dans ce fil, aucun envoi ni action vers l'extérieur (mail, message, partage, paiement), même sur carte : le compte rendu dit ce qu'il faudrait envoyer. ${MAX_PAR_PROJET} par projet au plus. Pour une seule fois, c'est programmer_rappel.`,
      inputSchema: { type: 'object', properties: {
        quand: { type: 'string', description: '« tous les jours 08:00 », « chaque lundi 09:30 » ou « toutes les 6 heures »' },
        consigne: { type: 'string', description: 'ce que l’agent fait à chaque échéance (autonome : il ne verra pas cette conversation)' },
        titre: { type: 'string', description: 'titre court (facultatif)' },
      }, required: ['quand', 'consigne'] },
      run: a => call('programmer_recurrent', a),
    },
    {
      name: 'lister_recurrents',
      description: 'Tâches récurrentes de ce projet : id, rythme, prochaine échéance, dernier résultat, active ou non.',
      inputSchema: { type: 'object', properties: {} },
      run: a => call('lister_recurrents', a),
    },
    {
      name: 'supprimer_recurrent',
      description: 'Supprime une tâche récurrente de CE projet (id donné par lister_recurrents).',
      inputSchema: { type: 'object', properties: { id: { type: 'number', description: 'id de la tâche récurrente' } }, required: ['id'] },
      run: a => call('supprimer_recurrent', a),
    },
  ];
  return t.filter(x => gardeConnait(x.name, source));
}
