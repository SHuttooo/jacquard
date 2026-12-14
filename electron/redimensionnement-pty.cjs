'use strict';
// Git Bash/MSYS perd parfois un caractère quand SIGWINCH interrompt Readline.
// Ne pas envoyer de resize pendant l'édition de sa ligne : conserver la dernière
// taille et l'appliquer à la sortie du mode édition. Le viewport xterm, lui,
// s'adapte immédiatement. Les programmes plein écran et les autres shells
// conservent les resize immédiats. Aucun délai ni réécriture du clavier.
function creerRedimensionnement({ retenirEdition = false, appliquer, taille }) {
  let edition = false, pleinEcran = false, fragment = '', attendue = null;
  let courante = { ...taille };
  function appliquerAttente() {
    if (!attendue || (retenirEdition && edition && !pleinEcran)) return;
    const prochaine = attendue;
    attendue = null;
    if (prochaine.cols === courante.cols && prochaine.rows === courante.rows) return;
    appliquer(prochaine);
    courante = prochaine;
  }
  return {
    demander(prochaine) {
      attendue = { ...prochaine };
      appliquerAttente();
    },
    sortie(texte) {
      if (!retenirEdition) return;
      const contenu = fragment + texte;
      for (const mode of contenu.matchAll(/\x1b\[\?(2004|1049)([hl])/g)) {
        if (mode[1] === '2004') edition = mode[2] === 'h';
        else pleinEcran = mode[2] === 'h';
        // Un même chunk peut contenir sortie d'édition ET prochain prompt.
        appliquerAttente();
      }
      // Garder uniquement une séquence incomplète ; ne jamais rejouer un mode.
      fragment = contenu.match(/\x1b(?:\[(?:\?\d*)?)?$/)?.[0] || '';
      if (fragment.length > 12) fragment = '';
    }
  };
}
module.exports = { creerRedimensionnement };
