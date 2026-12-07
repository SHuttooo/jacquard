// Visionneuse d'image (lightbox). Un lien d'image d'un message (a.img-fil, vers #/images/<id>) s'ouvre en
// surimpression, par-dessus le fil, au lieu d'emmener à la page Images. On la ferme (croix, Échap, clic à côté,
// glisser vers le haut ou le bas sur téléphone, bouton Retour) et on retrouve le fil tel quel, à la même position.
// « Ouvrir dans Images » mène à la bibliothèque ; « Télécharger » enregistre le fichier.
// Ctrl, Cmd, Maj ou Alt + clic et le clic du milieu gardent le comportement normal du lien.

const SVG = {
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const ic = n => `<i data-i="${n}"><svg viewBox="0 0 24 24">${SVG[n]}</svg></i>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function ouvrirVisionneuse(id, titre = '') {
  document.querySelector('.lb')?.remove();
  if (/^\s*voir l.image\s*$/i.test(titre)) titre = 'Image';
  const url = `/api/images/${encodeURIComponent(id)}/fichier`;
  const d = document.createElement('div');
  d.className = 'lb';
  d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', titre || 'Image');
  d.innerHTML = `<div class="lb-barre"><span class="lb-t" title="${esc(titre)}">${esc(titre || 'Image')}</span><span class="lb-esp"></span>
    <a class="btn sm" href="#/images/${encodeURIComponent(id)}" data-lb-biblio>${ic('image')}<span>Ouvrir dans Images</span></a>
    <a class="btn sm" href="${url}?telecharger=1" download>${ic('download')}<span>Télécharger</span></a>
    <button type="button" class="icon-btn lb-x" data-lb-fermer title="Fermer (Échap)" aria-label="Fermer">${ic('x')}</button></div>
    <div class="lb-scene" data-lb-fond><img class="lb-img" src="${url}" alt="${esc(titre)}"></div>`;

  const prec = document.activeElement;
  let fini = false;
  const detacher = () => { fini = true; removeEventListener('keydown', clavier, true); removeEventListener('popstate', retour); };
  const fermer = (depuisHistorique = false) => {
    if (fini) return; detacher();
    d.classList.add('sort'); setTimeout(() => d.remove(), 160);
    if (!depuisHistorique && history.state?.lb) history.back();
    prec?.focus?.({ preventScroll: true });
  };
  const clavier = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fermer(); } };
  const retour = () => fermer(true);
  // Bouton Retour (téléphone, navigateur) : ferme la visionneuse au lieu de quitter le fil. Même adresse : la route ne change pas.
  try { history.pushState({ ...(history.state || {}), lb: 1 }, '', location.href); } catch {}
  addEventListener('keydown', clavier, true); addEventListener('popstate', retour);

  d.addEventListener('click', e => {
    if (e.target.closest('[data-lb-fermer]') || e.target.hasAttribute('data-lb-fond')) { e.preventDefault(); return fermer(); }
    if (e.target.closest('[data-lb-biblio]')) {
      e.preventDefault(); detacher(); d.remove();
      // Remplace l'entrée ajoutée pour la visionneuse : Retour depuis Images ramène au fil.
      location.replace(`#/images/${encodeURIComponent(id)}`);
    }
  });
  d.querySelector('.lb-img').addEventListener('error', e => {
    const p = document.createElement('p'); p.className = 'lb-err'; p.textContent = 'Image introuvable (elle a peut-être été retirée de la bibliothèque).';
    e.target.replaceWith(p);
  });

  // Glisser vers le haut ou le bas pour fermer (écran tactile, un seul doigt ; deux doigts = zoom du navigateur).
  const sc = d.querySelector('.lb-scene');
  let y0 = null, dy = 0;
  sc.addEventListener('touchstart', e => { if (e.touches.length === 1) { y0 = e.touches[0].clientY; dy = 0; sc.style.transition = 'none'; } else { y0 = null; sc.style.transform = ''; } }, { passive: true });
  sc.addEventListener('touchmove', e => { if (y0 === null || e.touches.length !== 1) return; dy = e.touches[0].clientY - y0; sc.style.transform = `translateY(${dy}px)`; d.style.setProperty('--lb-op', String(Math.max(0.25, 1 - Math.abs(dy) / 400))); }, { passive: true });
  const finToucher = () => { if (y0 === null) return; y0 = null; sc.style.transition = ''; if (Math.abs(dy) > 90) return fermer(); sc.style.transform = ''; d.style.removeProperty('--lb-op'); };
  sc.addEventListener('touchend', finToucher, { passive: true }); sc.addEventListener('touchcancel', finToucher, { passive: true });

  document.body.appendChild(d);
  d.querySelector('.lb-x').focus({ preventScroll: true });
  return d;
}

// Phase de capture : passe avant la navigation par l'adresse (#/images/...) et avant les autres gestionnaires de clic.
export function installerVisionneuse() {
  document.addEventListener('click', e => {
    const a = e.target.closest?.('a.img-fil'); if (!a) return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const id = (a.getAttribute('href') || '').match(/^#\/images\/([\w-]+)/)?.[1]; if (!id) return;
    e.preventDefault(); e.stopPropagation();
    ouvrirVisionneuse(id, a.querySelector('img')?.alt || '');
  }, true);
}
