// Outils MCP de la file de déploiement (03/12, point A, server/file-next.mjs). Comme server/mcp-nas.mjs : un outil Jacquard
// inconnu du garde (OUTILS_JACQUARD de server/garde.mjs, noyau) serait refusé ; chacun n'est donc PROPOSÉ aux agents que si
// le garde le connaît (le coordinateur ajoute les noms dans un commit noyau séparé).
import { gardeConnait } from './mcp-evolution.mjs';

export const NOMS_OUTILS_FILE_NEXT = ['file_next_ajouter', 'file_next_voir', 'file_next_prendre', 'file_next_liberer'];
/** Rôles qui reçoivent ces outils (server/mcp.mjs les ajoute à OUTILS_PAR_ROLE si le garde les connaît). */
export const ROLES_OUTILS_FILE_NEXT = ['coordination', 'pilote', 'pilote_code', 'code', 'patron'];

export function outilsFileNext(call, callLong, { source = null } = {}) {
  const t = [
    {
      name: 'file_next_ajouter',
      description: "Met ton lot en fin de la file de déploiement de next (visible dans Réglages › Évolution) : un seul fil déploie à la fois, dans l'ordre. Tu en es le propriétaire ; quand vient ton tour, tu es prévenu dans ce fil. Ensuite : file_next_prendre, deployer_next, file_next_liberer.",
      inputSchema: { type: 'object', properties: {
        titre: { type: 'string', description: 'ce que contient le lot, en quelques mots' },
        branche: { type: 'string', description: 'branche git du lot (ex. feat/coord-a)' },
        accord_requis: { type: 'string', description: "accord nécessaire avant la mise en service : « ok next », « noyau », ou vide si aucun" },
        note: { type: 'string', description: 'remarque (facultatif)' },
      }, required: ['titre', 'branche'] },
      run: a => call('file_next_ajouter', a),
    },
    {
      name: 'file_next_voir',
      description: 'File de déploiement de next : lots dans l’ordre (titre, branche, fil, état, accord), qui a la main et jusqu’à quand. tous = aussi tout l’historique.',
      inputSchema: { type: 'object', properties: { tous: { type: 'boolean', description: 'historique complet des lots finis' } } },
      run: a => call('file_next_voir', a),
    },
    {
      name: 'file_next_prendre',
      description: "Prend la main pour déployer (verrou de 2 h, rappeler l'outil le prolonge). Seul le fil dont c'est le tour (propriétaire du premier lot en attente) peut la prendre ; sinon la réponse dit à qui est le tour. deployer_next est refusé à un fil dont ce n'est pas le tour.",
      inputSchema: { type: 'object', properties: { lot: { type: 'number', description: 'numéro de ton lot (facultatif : le premier de la file)' } } },
      run: a => call('file_next_prendre', a),
    },
    {
      name: 'file_next_liberer',
      description: "Rend la main après le déploiement et donne l'état final du lot ; le fil du lot suivant est prévenu (réveillé s'il est au repos). Pour retirer ton lot sans avoir la main : lot + etat retire.",
      inputSchema: { type: 'object', properties: {
        etat: { type: 'string', enum: ['en_service', 'echec', 'retire'], description: 'en_service : next en service et vérifié ; echec : pas passé ; retire : abandonné' },
        note: { type: 'string', description: 'ce qui s’est passé (commit en service, erreur…)' },
        lot: { type: 'number', description: 'numéro du lot (seulement pour retirer ton lot sans avoir la main)' },
      }, required: ['etat'] },
      run: a => call('file_next_liberer', a),
    },
  ];
  return t.filter(x => gardeConnait(x.name, source));
}
