// Heure et jour des messages du fil (fiche 15, 07/12) : heure sur chaque message, date complète au survol (title),
// séparateur de jour entre deux messages de jours différents, auteur lisible d'un relais. Fonctions pures, testées sans
// navigateur : scripts/test-auteur-heure.mjs.
const FUSEAU = 'Europe/Paris';
const jourCle = d => new Intl.DateTimeFormat('fr-CA', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); // AAAA-MM-JJ

export function heureCourte(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  return d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit', timeZone: FUSEAU });
}
/** « lundi 7 décembre 2026 à 15:48:12 » pour le title au survol. */
export function dateComplete(iso) {
  const d = new Date(iso); if (isNaN(d)) return '';
  return `${d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSEAU })} à ${d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: FUSEAU })}`;
}
export function jourDe(iso) { const d = new Date(iso); return isNaN(d) ? '' : jourCle(d); }
/** « Aujourd'hui », « Hier » ou « lundi 7 décembre » (avec l'année si ce n'est pas l'année courante). */
export function libelleJour(iso, maintenant = new Date()) {
  const d = new Date(iso); if (isNaN(d)) return '';
  const j = jourCle(d), auj = jourCle(maintenant), hier = jourCle(new Date(maintenant.getTime() - 864e5));
  if (j === auj) return 'Aujourd’hui';
  if (j === hier) return 'Hier';
  const autreAn = j.slice(0, 4) !== auj.slice(0, 4);
  return d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', month: 'long', ...(autreAn ? { year: 'numeric' } : {}), timeZone: FUSEAU });
}
/** Séparateur à poser AVANT un message si son jour diffère de celui du précédent (ou s'il n'y en a pas). '' sinon. */
export function separateurJour(iso, precedentIso, esc = s => s, maintenant = new Date()) {
  const j = jourDe(iso); if (!j || j === jourDe(precedentIso)) return '';
  return `<div class="jour-sep" role="separator" data-jour="${j}"><span>${esc(libelleJour(iso, maintenant))}</span></div>`;
}
/** Heure + date complète au survol, pour un message de l’utilisateur ou d'un relais. */
export function heureHtml(iso, esc = s => s) {
  const h = heureCourte(iso); if (!h) return '';
  return `<span class="m-heure time" title="${esc(dateComplete(iso))}">${h}</span>`;
}
/** Nom affiché pour un auteur « relais:nom » (sinon ''). */
export function nomRelais(author) { const m = /^relais:(.+)$/.exec(String(author || '')); return m ? m[1] : ''; }
