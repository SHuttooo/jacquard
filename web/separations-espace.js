// Les poignées appartiennent à l'espace de travail, quel que soit le contenu du volet droit.
export function installerSeparations(preferences) {
  const app = document.querySelector('#app'), centre = document.querySelector('#main');
  const gauche = document.querySelector('#side');
  const racine = document.documentElement;
  const classe = nom => document.body.classList.contains(nom);
  const profils = {
    gauche: ['sideW', '--side-w'],
    droit: ['rightW', '--right-w'],
    terminal: ['terminalW', '--terminal-w'],
    navigateur: ['navW', '--nav-w'],
    apercu: ['convW', '--conv-w'],
    saisie: ['inputH', '--saisie-h'],
  };
  for (const [cle, prop] of Object.values(profils)) {
    const n = Number(preferences.get(cle, null));
    if (Number.isFinite(n) && n > 0) racine.style.setProperty(prop, n + 'px');
  }
  const profilDroit = () => classe('nav-on') ? 'navigateur' : classe('terminal-on') ? 'terminal' : 'droit';
  const largeur = profil => {
    if (profil === 'saisie') return document.querySelector('#input').getBoundingClientRect().height;
    if (profil === 'gauche') return gauche.getBoundingClientRect().width;
    if (profil === 'apercu') return centre.getBoundingClientRect().width;
    return app.getBoundingClientRect().right - centre.getBoundingClientRect().right;
  };
  const limites = profil => {
    const w = app.clientWidth;
    if (profil === 'saisie') return [28, Math.max(50, Math.min(420, innerHeight * .42))];
    if (profil === 'gauche') return [184, Math.max(184, Math.min(w * .45, w - largeur(profilDroit()) - 360))];
    if (profil === 'apercu') return [320, Math.max(320, w - 380)];
    const min = profil === 'navigateur' ? 360 : 260;
    return [min, Math.max(min, w - largeur('gauche') - 360)];
  };
  let raf = 0;
  const actualiser = () => {
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; placer(); });
  };
  const poignees = [
    [document.querySelector('#side-resize'), () => 'gauche'],
    [document.querySelector('#right-resize'), profilDroit],
    [document.querySelector('#ap-resize'), () => 'apercu'],
    [document.querySelector('#saisie-resize'), () => 'saisie'],
  ];
  function placer() {
    const cadre = centre.getBoundingClientRect();
    for (const [el, type] of poignees) {
      const p = type(), n = largeur(p), [min, max] = limites(p);
      if (p !== 'saisie' && p !== 'apercu') {
        el.hidden = classe('ap-on') || classe('integre') || n < 1 || (p === 'gauche' ? innerWidth < 1200 : innerWidth < 1000);
        el.style.top = cadre.top + 'px';
        el.style.height = cadre.height + 'px';
        el.style.left = (p === 'gauche' ? cadre.left : cadre.right - 7) + 'px';
      }
      el.setAttribute('aria-valuemin', Math.round(min));
      el.setAttribute('aria-valuemax', Math.round(max));
      el.setAttribute('aria-valuenow', Math.round(n));
      el.setAttribute('aria-valuetext', Math.round(n) + ' pixels');
    }
  }
  function appliquer(p, valeur, enregistrer = true) {
    const [cle, prop] = profils[p];
    if (valeur == null) {
      racine.style.removeProperty(prop); preferences.set(cle, null);
    } else {
      const [min, max] = limites(p);
      const n = Math.round(Math.max(min, Math.min(max, valeur)));
      racine.style.setProperty(prop, n + 'px');
      if (enregistrer) preferences.set(cle, n);
    }
    actualiser();
  }
  for (const [el, type] of poignees) {
    let drag;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || drag) return;
      const p = type();
      drag = { id: e.pointerId, debut: p === 'saisie' ? e.clientY : e.clientX, w: largeur(p), p };
      el.focus(); el.setPointerCapture(e.pointerId); e.preventDefault();
      document.body.classList.add('espace-redimensionne');
    });
    el.addEventListener('pointermove', e => {
      if (drag?.id === e.pointerId) {
        const coord = drag.p === 'saisie' ? e.clientY : e.clientX;
        drag.valeur = drag.w + (coord - drag.debut) * (drag.p === 'gauche' ? 1 : -1);
        appliquer(drag.p, drag.valeur, false);
      }
    });
    const fin = () => {
      if (drag?.valeur != null) appliquer(drag.p, drag.valeur);
      drag = null;
      document.body.classList.remove('espace-redimensionne');
    };
    el.addEventListener('lostpointercapture', fin);
    el.addEventListener('dblclick', () => appliquer(type(), null));
    el.addEventListener('keydown', e => {
      const p = type(), pas = e.shiftKey ? 64 : 16;
      const moins = p === 'saisie' ? 'ArrowUp' : 'ArrowLeft', plus = p === 'saisie' ? 'ArrowDown' : 'ArrowRight';
      if (![moins, plus, 'Home', 'End'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Home') appliquer(p, null);
      else if (e.key === 'End') appliquer(p, limites(p)[1]);
      else appliquer(p, largeur(p) + (e.key === plus ? pas : -pas) * (p === 'gauche' ? 1 : -1));
    });
  }
  const taille = new ResizeObserver(actualiser);
  for (const el of [app, centre, gauche, document.querySelector('#input')]) taille.observe(el);
  new MutationObserver(actualiser).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  actualiser();
}
