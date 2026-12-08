// Aperçu du plan au survol (01/12/2026, demande de l’utilisateur : « comme Claude, quand on met le curseur sans cliquer sur un
// sous-fil, ça nous montre son plan »). Survoler un fil de la barre latérale, une carte de sous-fil, une ligne de la vue
// Agents en cours ou de l'onglet « En dessous » ouvre une petite carte flottante avec le plan du fil (même dessin que la
// carte du plan dans le fil : web/plan-fil.js). Rien ne s'ouvre si le fil n'a pas de plan.
// Seulement avec une vraie souris (pas sur téléphone : l'appui ouvre le fil) et au clavier (focus visible).
// Données : GET /api/threads/<id>/plan (léger), gardé 20 s ; l'événement « plan » du flux met le cache à jour en direct.
import { planHtml } from './plan-fil.js';

const SEL = '#side .item[data-thread], [data-thread-go], [data-goto-thread]';
const DELAI_OUVRIR = 350, DELAI_FERMER = 160, GARDE_MS = 20000;
const cache = new Map();      // id → { d, t } (d = { id, titre, occupe, plan } ou null)
let X = null, carte = null, cible = null, minuteur = 0, courant = '', clique = '', survole = '';   // survole : fil sous la souris (dernier mouseover)

/** Id du fil désigné par un élément (data-thread="tid", data-thread-go / data-goto-thread="pid:tid"). */
export function idDuFil(el) {
  const v = el?.dataset?.thread || el?.dataset?.threadGo || el?.dataset?.gotoThread || '';
  const id = v.includes(':') ? v.split(':').pop() : v;
  return /^[\w-]{4,}$/.test(id) ? id : '';
}

/** HTML de la carte flottante ('' si pas de plan). Pur : testable sans navigateur. */
export function carteHtml(d, esc = s => String(s ?? '')) {
  const p = d?.plan; if (!p?.items?.length) return '';
  const faits = p.items.filter(i => i.etat === 'fait').length;
  return `<div class="ps-h"><span class="ps-t">${esc(d.titre || 'Fil')}</span><span class="ps-n">${faits}/${p.items.length}</span></div>${planHtml(p, { esc, tid: d.id, toutVoir: true, actif: typeof d.occupe === 'boolean' ? d.occupe : null })}`;
}

async function charger(id) {
  const c = cache.get(id);
  if (c && Date.now() - c.t < GARDE_MS) return c.d;
  try { const d = await X.api(`/api/threads/${id}/plan`); cache.set(id, { d, t: Date.now() }); return d; }
  catch { cache.set(id, { d: null, t: Date.now() }); return null; }
}

function placer(el) {
  const r = el.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  const w = carte.offsetWidth, h = carte.offsetHeight, m = 8;
  // À droite de l'élément s'il y a la place (barre latérale), sinon dessous, sinon dessus.
  let x = r.right + m, y = r.top;
  if (x + w > W - m) { x = Math.min(Math.max(m, r.left), W - w - m); y = r.bottom + m; if (y + h > H - m) y = r.top - h - m; }
  y = Math.min(Math.max(m, y), H - h - m);
  carte.style.left = `${Math.round(x)}px`; carte.style.top = `${Math.round(y)}px`;
}

// L'infobulle native (title) ferait doublon avec la carte : mise de côté le temps que la carte est ouverte.
let titreDeCote = null;
function rendreTitre() { if (titreDeCote) { titreDeCote.el.setAttribute('title', titreDeCote.v); titreDeCote = null; } }

function fermer() { clearTimeout(minuteur); rendreTitre(); courant = ''; cible = null; if (carte) carte.hidden = true; }

// La barre latérale se redessine souvent : l'élément visé peut avoir été remplacé par un neuf, au même endroit.
function vivant(el, id) {
  if (el?.isConnected) return el;
  return [...document.querySelectorAll(SEL)].find(x => idDuFil(x) === id && x.getClientRects().length) || null;
}

async function ouvrir(el, id) {
  const d = await charger(id);
  if (courant !== id) return;                             // la souris est partie entre-temps
  el = vivant(el, id); if (!el || (survole !== id && !el.matches(':focus-visible'))) return fermer();
  cible = el;
  const html = carteHtml(d, X.esc);
  if (!html) return fermer();
  carte.innerHTML = html; carte.hidden = false; placer(el);
  if (titreDeCote?.el !== el) { rendreTitre(); const v = el.getAttribute('title'); if (v) { titreDeCote = { el, v }; el.removeAttribute('title'); } }
}

function viser(el) {
  const id = idDuFil(el); if (!id) return;
  if (cible === el && courant === id) { clearTimeout(minuteur); return; }
  clearTimeout(minuteur); if (titreDeCote && titreDeCote.el !== el) rendreTitre(); cible = el; courant = id;
  minuteur = setTimeout(() => ouvrir(el, id), carte && !carte.hidden ? 60 : DELAI_OUVRIR);
}

function lacher() { clearTimeout(minuteur); minuteur = setTimeout(fermer, DELAI_FERMER); }

export function installerSurvol(ctx) {
  X = ctx;
  carte = document.createElement('div');
  carte.className = 'plan-survol'; carte.hidden = true; carte.setAttribute('role', 'tooltip');
  document.body.appendChild(carte);
  const souris = () => matchMedia('(hover: hover) and (pointer: fine)').matches;
  document.addEventListener('mouseover', e => {
    if (!souris()) return;
    if (carte.contains(e.target)) { clearTimeout(minuteur); return; }   // la carte reste ouverte sous la souris
    const el = e.target.closest?.(SEL);
    survole = el ? idDuFil(el) : '';
    if (el && clique && idDuFil(el) === clique) return;
    clique = '';
    if (el) viser(el); else if (cible) lacher();
  });
  document.addEventListener('mouseleave', () => { survole = ''; lacher(); });
  document.addEventListener('focusin', e => { const el = e.target.closest?.(SEL); if (el && el.matches(':focus-visible')) viser(el); else if (cible) fermer(); });
  // Clic : la carte se ferme et ne se rouvre pas tant que la souris reste sur ce même fil (le fil s'ouvre, c'est assez).
  document.addEventListener('mousedown', e => { if (carte.contains(e.target)) return; const el = e.target.closest?.(SEL); clique = el ? idDuFil(el) : ''; fermer(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
  addEventListener('scroll', e => { if (cible && !carte.hidden && (e.target === document || e.target.contains?.(cible))) fermer(); }, true);   // carte ouverte et liste survolée qui défile
}

/** Événement « plan » du flux : garde le cache à jour (et la carte ouverte, si c'est ce fil). */
export function survolPlanMaj(ev) {
  const id = ev?.thread_id; if (!id) return;
  const c = cache.get(id);
  if (!c?.d) { cache.delete(id); return; }               // jamais chargé : le prochain survol ira le chercher (avec son titre)
  cache.set(id, { d: { ...c.d, plan: ev.plan || null }, t: Date.now() });
  if (courant === id && cible && carte && !carte.hidden) ouvrir(cible, id);
}
