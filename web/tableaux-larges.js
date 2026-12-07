// Tableaux larges d'une réponse (06/12, remontée de l’utilisateur, fiche c119f6522cb3 : tableau de 7 colonnes du fil 7ee01bb1
// serré dans la colonne de lecture de 820 px alors que l'écran a de la place). Un tableau plus large que la colonne sort
// de la colonne, centré sur elle, jusqu'à la largeur de la vue (marges gardées, 1400 px au plus) ; au-delà, défilement
// horizontal dans sa boîte (.md-tab, overflow-x: auto). Un tableau qui tient dans la colonne ne bouge pas. Sur téléphone
// (vue à peine plus large que la colonne), rien ne change.

export const MARGE = 24, PLAFOND = 1400, GAIN_MIN = 40;

/**
 * Placement d'un tableau. maxc : largeur naturelle du tableau (max-content) ; col : largeur de la colonne (.m-body) ;
 * gauche : bord gauche de la colonne dans la vue ; vue : largeur de la vue. → { large, largeur, decalage } (px).
 */
export function placement({ maxc, col, gauche, vue, marge = MARGE, plafond = PLAFOND, gainMin = GAIN_MIN }) {
  const dispo = Math.min(plafond, vue - 2 * marge);
  if (!(maxc > col + 1) || dispo < col + gainMin) return { large: false, largeur: null, decalage: 0 };
  const largeur = Math.round(Math.max(col, Math.min(maxc, dispo)));
  // Centré sur la colonne, sans sortir de la vue (une colonne décalée garde le tableau à l'écran).
  const bord = Math.min(Math.max(gauche + (col - largeur) / 2, marge), vue - marge - largeur);
  return { large: true, largeur, decalage: Math.round(bord - gauche) };
}

const naturelles = new WeakMap(); // table → largeur naturelle (mesurée une fois par nœud ; le rendu garde les nœuds inchangés)
function largeurNaturelle(table) {
  if (naturelles.has(table)) return naturelles.get(table);
  // max-width: 100% (style.css, « .m-body table ») bornerait la mesure à la colonne : levé le temps de mesurer.
  const avant = [table.style.width, table.style.maxWidth];
  table.style.width = 'max-content'; table.style.maxWidth = 'none';
  const w = table.offsetWidth;
  [table.style.width, table.style.maxWidth] = avant;
  if (w > 0) naturelles.set(table, w);
  return w;
}

/** Place chaque tableau de la vue (v = #view). Idempotent : sans changement de taille, aucun style n'est réécrit. */
export function elargirTableaux(v) {
  if (!v?.querySelectorAll) return 0;
  const rv = v.getBoundingClientRect(), vue = v.clientWidth;
  let n = 0;
  for (const boite of v.querySelectorAll('.m-body .md-tab')) {
    const table = boite.querySelector('table'), corps = boite.parentElement;
    if (!table || !corps) continue;
    const rc = corps.getBoundingClientRect();
    const p = placement({ maxc: largeurNaturelle(table), col: corps.clientWidth, gauche: rc.left - rv.left, vue });
    const largeur = p.large ? `${p.largeur}px` : '', decalage = p.large ? `${p.decalage}px` : '';
    if (boite.style.width !== largeur) boite.style.width = largeur;
    if (boite.style.marginLeft !== decalage) boite.style.marginLeft = decalage;
    if (boite.style.maxWidth !== (p.large ? 'none' : '')) boite.style.maxWidth = p.large ? 'none' : '';
    boite.classList.toggle('large', p.large);
    if (p.large) n++;
  }
  return n;
}
