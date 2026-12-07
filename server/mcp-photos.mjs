// Outils MCP « photos de famille » (02/12/2026) : pièces jointes Gmail → projet → Immich (server/photos-immich.mjs).
// Comme les outils du NAS : un outil de Jacquard inconnu du garde est refusé (OUTILS_JACQUARD de server/garde.mjs, noyau) ;
// chacun n'est donc PROPOSÉ aux agents que si le garde le connaît (patch docs/patchs/noyau-photos-immich.patch).
import { DESCRIPTIONS, TYPES_DEFAUT, DOSSIER_PHOTOS, NOMS_OUTILS_PHOTOS } from './photos-immich.mjs';
import { gardeConnait } from './mcp-evolution.mjs';

/** Rôles qui reçoivent chaque outil (server/mcp.mjs les ajoute à OUTILS_PAR_ROLE si le garde les connaît). */
export const ROLES_OUTILS_PHOTOS = {
  telecharger_pieces_jointes: ['coordination', 'pilote', 'pilote_code', 'fil', 'code', 'patron'],
  immich_importer: ['coordination', 'pilote', 'pilote_code', 'fil', 'code', 'patron'],
};

export function outilsPhotos(call, callLong, { source = null } = {}) {
  const t = [
    {
      name: 'telecharger_pieces_jointes',
      description: DESCRIPTIONS.telecharger_pieces_jointes,
      inputSchema: { type: 'object', properties: {
        compte: { type: 'string', description: 'identifiant du compte Google (comptes_google), ex. perso ou pro' },
        id_mail: { type: 'string', description: 'identifiant du mail (donné par chercher_mails)' },
        types: { type: 'array', items: { type: 'string' }, description: `types gardés (défaut ${TYPES_DEFAUT.join(', ')} ; « * » pour tout)` },
        dossier: { type: 'string', description: `dossier du projet où ranger (défaut ${DOSSIER_PHOTOS}) ; un sous-dossier par expéditeur est créé dedans` },
      }, required: ['id_mail'] },
      run: a => callLong('telecharger_pieces_jointes', a),
    },
    {
      name: 'immich_importer',
      description: DESCRIPTIONS.immich_importer,
      inputSchema: { type: 'object', properties: {
        album: { type: 'string', description: 'nom de l’album Immich (créé s’il n’existe pas, réutilisé sinon)' },
        chemins: { type: 'array', items: { type: 'string' }, description: `fichiers ou dossiers du projet à importer (défaut ${DOSSIER_PHOTOS})` },
      }, required: ['album'] },
      run: a => callLong('immich_importer', a),
    },
  ];
  return t.filter(x => gardeConnait(x.name, source));
}

export { NOMS_OUTILS_PHOTOS };
