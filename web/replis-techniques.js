// Fil lisible (fiche 16, 07/12) : les blocs techniques d'une réponse sont repliés par défaut en UNE ligne grise
// (cliquable pour déplier) : « Vérification de preuve : Jacquard a contrôlé… », « > ⚠ Non vérifié par Jacquard… »
// (et « > ✓ Vérifié… »), et les sections « Bilan : » (ligne de titre + ce qui la suit jusqu'à la ligne vide).
// « Statut : PAS FINI / TERMINÉ » est déjà retiré de l'affichage par web/nettoyer-reponse.js. Le texte en base reste entier.
// Les blocs de code ne sont jamais touchés. Pur, testé sans navigateur : scripts/test-fil-lisible.mjs.
const RE_PREUVE = /^\s*(?:[>*_-]\s*)*\(?\**\s*Vérification de preuve\b/i;
const RE_BADGE = /^\s*>\s*(?:⚠️?|✓)\s*(?:Non vérifié|Vérifié|Hors périmètre)/u;
const RE_BILAN = /^\s*(?:#{1,6}\s*)?\**\s*Bilan\b[^\n]{0,60}$/i;

function resumeDe(type, lignes) {
  const l0 = lignes[0].replace(/^\s*(?:[>*_#-]\s*)*/, '').replace(/[*_`]/g, '').trim();
  const court = l0.length > 110 ? `${l0.slice(0, 107).trimEnd()}…` : l0;
  return type === 'preuve' ? court.replace(/^\(/, '') : court;
}

/**
 * Découpe le texte (déjà nettoyé) en segments { type: 'texte' | 'technique', texte, resume, genre }.
 * Les blocs de code (``` … ```) restent dans le texte tels quels.
 */
export function segmenterTechnique(texte) {
  const src = String(texte ?? '');
  if (!src) return [{ type: 'texte', texte: '' }];
  const lignes = src.split('\n');
  const segs = []; let cour = [];
  const vider = () => { const t = cour.join('\n'); if (t.trim()) segs.push({ type: 'texte', texte: t }); cour = []; };
  let code = false;
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (/^\s*```/.test(l)) { code = !code; cour.push(l); continue; }
    if (code) { cour.push(l); continue; }
    let genre = RE_PREUVE.test(l) ? 'preuve' : RE_BADGE.test(l) ? 'badge' : RE_BILAN.test(l) ? 'bilan' : null;
    if (!genre) { cour.push(l); continue; }
    // Le bloc : cette ligne et les suivantes jusqu'à la première ligne vide (une citation « > » : ses lignes « > » seulement).
    const bloc = [l]; let j = i + 1;
    while (j < lignes.length && lignes[j].trim() && !/^\s*```/.test(lignes[j]) && (genre !== 'badge' || /^\s*>/.test(lignes[j]))) bloc.push(lignes[j++]);
    // Un « Bilan » sans suite (titre seul, ligne vide ensuite) n'est pas un bloc technique : laissé tel quel.
    if (genre === 'bilan' && bloc.length < 2 && !/:\s*\S/.test(l)) { cour.push(l); continue; }
    vider();
    segs.push({ type: 'technique', genre, texte: bloc.join('\n'), resume: resumeDe(genre, bloc) });
    i = j - 1;
  }
  vider();
  return segs.length ? segs : [{ type: 'texte', texte: '' }];
}

/** Vrai si le texte contient au moins un bloc à replier. */
export const aDesBlocsTechniques = texte => segmenterTechnique(texte).some(s => s.type === 'technique');

/** HTML d'un bloc replié : une ligne grise cliquable. `md`, `esc` et `ouv(clé)` viennent de l'application. */
export function blocTechniqueHtml(seg, { md, esc, cle = '', ouv = () => '' }) {
  return `<details class="m-technique m-technique-${seg.genre}" ${ouv(cle)}><summary><span class="m-tech-t">${esc(seg.resume)}</span></summary><div class="m-body">${md(seg.texte)}</div></details>`;
}
