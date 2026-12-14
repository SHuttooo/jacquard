// Modules npm du code introuvables (node_modules vidé, par exemple par le retrait d'un chantier qui le partageait par
// une jonction : voir server/retrait-chantier.mjs) : une ligne claire qui dit quoi faire, au lieu de « Cannot find
// package 'yaml' ». Utilisé par le garde, l'appli de bureau (dictée) et l'exécuteur du PC. Sans dépendance.
'use strict';
const path = require('node:path');

function estModuleManquant(e) {
  const code = e && e.code;
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND'
    || /Cannot find (package|module) '[^.\/][^']*'/.test(String((e && e.message) || e || ''));
}
/** Nom du paquet manquant, ou null. */
function paquetManquant(e) {
  const m = String((e && e.message) || e || '').match(/Cannot find (?:package|module) '([^']+)'/);
  return m && !/^[.\/]|^[A-Za-z]:[\\/]/.test(m[1]) ? m[1] : null;
}
/** Message d'une ligne, ou null si l'erreur n'est pas un module manquant. root : dossier du code (contient node_modules). */
function messageModulesManquants(e, root) {
  if (!estModuleManquant(e)) return null;
  const p = paquetManquant(e);
  const dossier = root ? path.join(root, 'node_modules') : 'node_modules';
  return `modules du code absents${p ? ` (« ${p} » introuvable)` : ''} : ${dossier} est vide ou incomplet, relancer « npm ci » dans ${root || 'le dossier du code'}`;
}
module.exports = { estModuleManquant, paquetManquant, messageModulesManquants };
