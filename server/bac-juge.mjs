// Bac à sable (executer_code) : quand le jugement « comme l'agent dans son projet » suffit-il ? (08/12, cartes Q261-Q273)
// Le conteneur du bac n'a ni réseau ni secrets, son disque est en lecture seule sauf /projets (TOUS les projets) et /tmp.
// Le seul dégât possible hors du projet est donc d'écrire dans un AUTRE projet : le garde de l'agent ne lit pas toujours
// les écritures d'un script (chemins en variables). Si la commande ou un script qu'elle lance cite un chemin absolu
// (« /projets/… », « /mnt/… ») ou remonte d'un dossier (« ../ »), on garde le jugement « patron » d'avant (carte).
import { readFileSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';

// Texte qui sort du projet : chemin absolu écrit (sauf /tmp et /dev/null) ou remontée « .. ».
const AILLEURS = /(^|[\s'"=(,:])\/(?!tmp\b|dev\/null\b)[A-Za-z_~.]|(^|[\s'"=(,/\\:])\.\.(?:[/\\]|['"\s)]|$)/m;
const SCRIPT = /(?:^|[\s'"=])([\w./-]+\.(?:py|sh|mjs|cjs|js|rb|pl))(?=[\s'";|&)]|$)/g;

/** true si la commande (ou un script du projet qu'elle lance) peut viser hors du projet. */
export function viseAilleurs(cmd, dossierProjet) {
  const c = String(cmd || '');
  if (AILLEURS.test(c)) return true;
  for (const m of c.matchAll(SCRIPT)) {
    const f = resolve(dossierProjet, m[1]);
    const rel = relative(dossierProjet, f);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return true;
    let texte = '';
    try { if (statSync(f).size > 2e6) return true; texte = readFileSync(f, 'utf8'); } catch { continue; } // script absent : la commande échouera
    if (AILLEURS.test(texte)) return true;
  }
  return false;
}
