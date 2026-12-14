// « Ouvrir dans Chrome » (aperçu PDF) : le fichier, déjà copié dans le dossier temporaire de l'appli par le glisseur
// (electron/fichier-glisser.cjs, connexion de l'appli), est ouvert dans Chrome ; sans Chrome, dans l'application par
// défaut du PC. Aucun shell, aucun argument venu de la page : seulement le chemin produit par le glisseur.
const path = require('node:path');

/** Emplacements habituels de chrome.exe (installation pour tous, 32 bits, ou pour l'utilisateur seul). */
function cheminsChrome(env = process.env) {
  const l = [];
  for (const b of [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]) if (b) l.push(path.win32.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return l;
}

/**
 * Ouvre `fichier` (chemin absolu dans `dossier`) dans Chrome, sinon par défaut.
 * Dépendances fournies par l'appli (simulées dans les tests) : existe(p), lancer(exe, args) → Promise<bool>,
 * ouvrirParDefaut(p) → Promise<string> ('' = ouvert, comme shell.openPath).
 */
async function ouvrirDansChrome(fichier, { dossier, existe, lancer, ouvrirParDefaut, env = process.env }) {
  const f = path.resolve(String(fichier || '')), d = path.resolve(String(dossier || ''));
  if (!dossier || !f.startsWith(d + path.sep)) throw new Error('fichier hors du dossier de l’appli');
  // PDF seulement (relecture du 09/12) : l'appli par défaut ou Chrome n'exécutent jamais un .bat, .exe, .lnk ou .html du projet.
  if (path.extname(f).toLowerCase() !== '.pdf') throw new Error('seul un PDF s’ouvre dans Chrome');
  if (!existe(f)) throw new Error('fichier absent');
  const chrome = cheminsChrome(env).find(p => existe(p));
  if (chrome && await lancer(chrome, [f])) return { ok: true, avec: 'chrome' };
  const err = await ouvrirParDefaut(f);
  if (err) throw new Error(`ouverture impossible : ${err}`);
  return { ok: true, avec: 'defaut' };
}

module.exports = { cheminsChrome, ouvrirDansChrome };
