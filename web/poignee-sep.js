// Poignée de séparation de la barre de gauche (01/12/2026, l’utilisateur : « avec un symbole d'ajustement classique, comme
// Claude Code », puis « la poignée n'apparaît qu'au survol de la ligne de séparation ») : la ligne entre deux sections
// (Récents / Épinglés, Épinglés / Jacquard) sert de poignée. Au survol, le symbole ⇕ apparaît sur la ligne ; glisser vers le
// bas montre plus d'éléments, vers le haut moins (une ligne tous les `hauteur` px) ; clic sans bouger : replier / déplier ;
// flèches haut et bas au clavier. Le réglage est gardé sur l'appareil par celui qui appelle (set).

const SYMBOLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v7m-3.5-3.5L12 10l3.5-3.5M4 12h16M12 21v-7m-3.5 3.5L12 14l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/></svg>';
const reglages = new Map();   // cle → { get, set, min, max, replie, hauteur, rendre }

/** HTML de la ligne-poignée (à placer à la fin d'une section). */
export function poigneeSepHtml(cle, titre) {
  return `<div class="sep-poignee" data-sep="${cle}" role="separator" aria-orientation="horizontal" tabindex="0" title="${titre}" aria-label="${titre}"><span class="sp-ic">${SYMBOLE}</span></div>`;
}

let installe = false, g = null;
export function installerPoigneeSep(cle, o) {
  reglages.set(cle, { min: 1, max: 40, replie: 3, hauteur: 28, ...o });
  if (installe) return; installe = true;
  document.addEventListener('pointerdown', e => {
    const p = e.target.closest?.('[data-sep]'); const r = p && reglages.get(p.dataset.sep); if (!r) return;
    e.preventDefault(); g = { cle: p.dataset.sep, r, y: e.clientY, depart: r.get(), bouge: false, id: e.pointerId };
    try { p.setPointerCapture(e.pointerId); } catch {}
    document.body.classList.add('sep-regle');
  });
  document.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    if (Math.abs(e.clientY - g.y) > 4) g.bouge = true;
    const n = Math.max(g.r.min, Math.min(g.r.max, g.depart + Math.round((e.clientY - g.y) / g.r.hauteur)));
    if (n !== g.r.get()) { g.r.set(n); g.r.rendre(); }
  });
  const fin = e => {
    if (!g || e.pointerId !== g.id) return;
    const { r, cle } = g;
    if (!g.bouge) { const n = r.get(); if (n > r.replie) { r.avant = n; r.set(r.replie); } else r.set(Math.max(r.replie + 1, r.avant || r.max)); r.rendre(); }
    g = null; document.body.classList.remove('sep-regle');
    document.querySelector(`[data-sep="${cle}"]`)?.focus();
  };
  document.addEventListener('pointerup', fin); document.addEventListener('pointercancel', fin);
  document.addEventListener('keydown', e => {
    const p = e.target.closest?.('[data-sep]'); const r = p && reglages.get(p.dataset.sep);
    if (!r || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); r.set(Math.max(r.min, Math.min(r.max, r.get() + (e.key === 'ArrowDown' ? 1 : -1)))); r.rendre();
    document.querySelector(`[data-sep="${p.dataset.sep}"]`)?.focus();
  });
}
