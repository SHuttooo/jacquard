// Clé PUBLIQUE de signature des mises à jour de l'appli PC Jacquard (03/12, audit A1). Embarquée dans l'appli :
// electron/maj-appli.cjs refuse toute mise à jour dont le latest*.yml n'est pas signé par la clé privée correspondante.
//
// Tant que CLE_PUBLIQUE vaut null, la mise à jour automatique est DÉSACTIVÉE (comportement sûr par défaut).
//
// Pour l'activer (L’utilisateur, sur son PC, une seule fois) :
//   node scripts/signer-appli.mjs --creer-cle "%USERPROFILE%\.jacquard-signature\cle-privee.pem"
// puis coller ici la clé publique affichée (bloc « -----BEGIN PUBLIC KEY----- … ») entre les accents graves, commiter,
// et publier une version de l'appli (installée une première fois à la main : l'appli déjà en service n'a pas la clé).
// La clé PRIVÉE ne va jamais dans le dépôt ni sur le NAS.
'use strict';
const CLE_PUBLIQUE = null;
module.exports = { CLE_PUBLIQUE };
