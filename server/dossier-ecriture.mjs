// Écriture réellement possible dans un dossier donné à un projet ? (fiche d'évolution 291acd4d0e83)
// Un accord « lecture et écriture » ne sert à rien si le dossier est monté en lecture seule dans le conteneur
// (ex. Administratif, monté « :ro » par deploy/nas/docker-compose.yml) : l'agent obtient l'accord puis chaque Write
// échoue en EROFS, et l’utilisateur doit ranger à la main. On le détecte AVANT de lui présenter la carte, et on le dit.
import { accessSync, constants, existsSync } from 'node:fs';
import { dirname } from 'node:path';

// Rend null si l'écriture est possible (ou indéterminable), sinon une raison courte.
// acces : injectable pour les tests (par défaut fs.accessSync, qui rend EROFS sur un montage en lecture seule).
export function ecritureImpossible(reel, { acces = accessSync, existe = existsSync } = {}) {
  let p = String(reel || '');
  if (!p) return null;
  while (!existe(p) && dirname(p) !== p) p = dirname(p);   // dossier pas encore créé : on juge son parent existant
  try { acces(p, constants.W_OK); return null; }
  catch (e) {
    if (e?.code === 'EROFS') return 'montage en lecture seule dans le conteneur de Jacquard';
    if (e?.code === 'EACCES' || e?.code === 'EPERM') return 'le serveur de Jacquard n’a pas le droit d’y écrire';
    return null;
  }
}

// Message rendu à l'agent quand il demande l'écriture sur un tel dossier.
export function messageEcritureImpossible(chemin, raison) {
  return `écriture impossible sur ${chemin} (${raison}) : un accord de l’utilisateur n'y changerait rien, la demande n'est donc pas déposée. `
    + `Demande-le en lecture seule (ecriture: false) si tu dois le lire ; pour y ranger un fichier, garde-le dans ton projet et propose à l’utilisateur la copie exacte. `
    + `Ouvrir ce montage en écriture est un changement du déploiement (noyau), noté dans Jacquard Évolution.`;
}
