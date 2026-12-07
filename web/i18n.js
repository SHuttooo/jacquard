// Langue de l'interface : anglais par défaut, français en option. Chargé dans <head>, avant tout affichage.
// Choix : Réglages › Général (cet appareil, localStorage jacquard.langue), sinon jacquard.langue de config/local.yaml
// (servi par /langue.js), sinon anglais. Le code de l'interface reste écrit en français : en anglais, web/i18n/en.js
// traduit les textes affichés au fil de l'eau (jamais le contenu des messages, ni ce que tu tapes).
(function () {
  var choix = null;
  try { choix = localStorage.getItem('jacquard.langue'); } catch (e) {}
  var L = choix || window.JACQUARD_LANGUE || 'en';
  if (L !== 'fr') L = 'en';
  window.JACQUARD_LANGUE = L;
  window.JACQUARD_LOCALE = L === 'fr' ? 'fr-FR' : 'en-GB';
  document.documentElement.lang = L;
  window.choisirLangue = function (l) { try { localStorage.setItem('jacquard.langue', l === 'fr' ? 'fr' : 'en'); } catch (e) {} location.reload(); };
  window.JACQUARD_T = function (s) { return s; };
  if (L === 'en') document.write('<script src="/i18n/en.js"><\/script>');
})();
