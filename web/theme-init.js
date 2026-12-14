// Pose le thème choisi et le réglage « détails techniques » AVANT le premier affichage (pas d'éclair sombre en thème
// clair). Script classique, chargé dans <head>. Il repose l'état complet laissé par web/themes.js (jacquard.themeEtat :
// attribut data-palette, ton, variables des thèmes dérivés et des couleurs de projets) ; web/themes.js reprend la main
// ensuite. Sans état enregistré (première visite, ancien choix), il se contente du nom du thème.
(function () {
  var FONDS = { jacquard: '#15171d', 'jacquard-clair': '#ffffff', sombre: '#1a1b1e', clair: '#ffffff', gris: '#eceef1', nuit: '#151b2a', sauge: '#f2f5ef', sable: '#f8f4ec', basalte: '#0c1210', titane: '#101010', ardoise: '#0d1116', amethyste: '#120f16', glacier: '#0a1215', cuivre: '#140f0c' };
  var CLAIRS = { 'jacquard-clair': 1, clair: 1, gris: 1, sauge: 1, sable: 1 };
  var lire = function (k, d) { try { var v = JSON.parse(localStorage.getItem('jacquard.' + k)); return v == null ? d : v; } catch (e) { return d; } };
  var sysClair = function () { try { return matchMedia('(prefers-color-scheme: light)').matches; } catch (e) { return false; } };
  var r = document.documentElement, choix = lire('palette', 'sombre'), e = lire('themeEtat', null);
  if (e && e.choix === choix) { if (e.parTon) e = e.parTon[sysClair() ? 'clair' : 'sombre']; }
  else {
    var id = choix === 'systeme' ? (sysClair() ? 'clair' : 'sombre') : FONDS.hasOwnProperty(choix) ? choix : 'sombre';
    e = { palette: id, ton: CLAIRS[id] ? 'clair' : 'sombre', vars: null, fond: FONDS[id] };
  }
  if (!e || !e.palette) e = { palette: 'sombre', ton: 'sombre', vars: null, fond: FONDS.sombre };
  r.setAttribute('data-palette', e.palette); r.setAttribute('data-ton', e.ton); r.setAttribute('data-theme', choix);
  if (e.vars) for (var k in e.vars) if (/^--[\w-]+$/.test(k) && typeof e.vars[k] === 'string') r.style.setProperty(k, e.vars[k]);
  if (lire('detailsTech', false)) r.classList.add('tech-visible');
  // Taille du texte (07/12) : compacte / normale (défaut) / grande, posée avant le premier affichage.
  var taille = lire('taille', 'normale'); r.setAttribute('data-taille', { compacte: 1, normale: 1, grande: 1 }[taille] ? taille : 'normale');
  var terminal = lire('terminalPalette', 'auto');
  r.dataset.terminalPalette = ['graphite', 'clair'].includes(terminal) ? terminal : 'auto';
  var metas = document.getElementsByTagName('meta');
  for (var i = 0; i < metas.length; i++) {
    if (metas[i].name === 'theme-color' && e.fond) metas[i].content = e.fond;
    if (metas[i].name === 'color-scheme') metas[i].content = e.ton === 'clair' ? 'light' : 'dark';
  }
})();
