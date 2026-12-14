// Onglets de la barre du haut d'un fil (fiche 570fe13d763f). Sept onglets prenaient toute la barre et cachaient le nom
// du fil courant. Désormais :
//  - trois onglets au plus hors menu : les trois premiers de l'ordre choisi par glisser-déposer (par défaut Conversation,
//    Tâches, Fichiers) ; un onglet glissé en tête (Journal par exemple) est donc dans la barre ;
//  - les autres (par défaut Contexte, Journal, Historique, Archives) dans un menu « … » à droite, accessible au clavier
//    (Entrée / Espace / flèche bas pour ouvrir, flèches et Tab pour se déplacer sans en sortir, Échap pour fermer : le
//    focus revient au bouton « … », que le menu ait été ouvert au clavier ou à la souris) ;
//  - barre étroite (requête de conteneur, web/style.css) ou nom du fil qui ne tient pas, à toute largeur (ajusterBarre) :
//    les 2e et 3e onglets passent aussi dans le menu, le premier reste ; en dernier recours le nom passe sur deux lignes ;
//  - l'onglet actif reste signalé même rangé dans le menu : le bouton « … » prend son nom.
// Rien d'autre ne change : mêmes vues (data-tab, géré par app.js), mêmes raccourcis Ctrl+1…9 (ordre de la liste complète).

export const MAX_DIRECTS = 3;

/** Ordre complet des onglets affichés (barre puis menu « … »), sans doublon : la liste à réordonner. */
export const SEL_ONGLETS = '#tabs > [data-tab], #tabs .op-menu [data-tab]';
export function idsOnglets(doc = document) {
  return [...new Set([...doc.querySelectorAll(SEL_ONGLETS)].map(b => b.dataset.tab))];
}

/** Répartit la liste ordonnée des onglets (ordre choisi respecté) : { directs (les 3 premiers), menu (le reste) }. Pur. */
export function repartirOnglets(liste) {
  return { directs: liste.slice(0, MAX_DIRECTS), menu: liste.slice(MAX_DIRECTS) };
}

/** HTML des onglets du haut. liste : onglets ordonnés { id, nom } ; actif : id de l'onglet ouvert ; compte(id) : pastille
 *  (nombre) ou 0 ; esc : échappement HTML. Pur. */
export function htmlOnglets({ liste, actif, compte = () => 0, esc = s => String(s) }) {
  const rangCtrl = new Map(liste.map((t, i) => [t.id, i + 1]));
  const pastille = t => { const n = compte(t.id); return n ? ` <span class="n">${esc(String(n))}</span>` : ''; };
  const titre = t => rangCtrl.get(t.id) <= 9 ? ` title="Ctrl+${rangCtrl.get(t.id)}"` : '';
  const { directs, menu } = repartirOnglets(liste);
  const secondaires = directs.slice(1); // barre étroite : seul le premier reste
  const estSec = t => secondaires.includes(t);
  const html = directs.map(t => `<button class="${[actif === t.id ? 'on' : '', estSec(t) ? 'onglet-secondaire' : ''].filter(Boolean).join(' ')}" role="tab" aria-selected="${actif === t.id}" data-tab="${esc(t.id)}"${titre(t)}>${esc(t.nom)}${pastille(t)}</button>`);
  const dansMenu = [...secondaires.map(t => ({ ...t, etroit: true })), ...menu];
  if (!dansMenu.length) return html.join('');
  const actifMenu = menu.find(t => t.id === actif), actifSec = secondaires.find(t => t.id === actif);
  const nomActif = actifMenu ? `<span class="op-nom">${esc(actifMenu.nom)}</span>` : actifSec ? `<span class="op-nom op-si-etroit">${esc(actifSec.nom)}</span>` : '';
  const classes = ['op-btn', actifMenu ? 'on' : '', actifSec ? 'on-si-etroit' : ''].filter(Boolean).join(' ');
  const items = dansMenu.map(t => `<button type="button" role="menuitem" class="op-item${t.etroit ? ' op-si-etroit' : ''}${actif === t.id ? ' on' : ''}" data-tab="${esc(t.id)}"${actif === t.id ? ' aria-current="page"' : ''}${titre(t)}>${esc(t.nom)}${pastille(t)}</button>`).join('');
  html.push(`<div class="onglets-plus"><button type="button" class="${classes}" data-onglets-plus aria-haspopup="menu" aria-expanded="false" aria-controls="onglets-menu" title="Autres vues : ${esc(menu.map(t => t.nom).join(', '))}" aria-label="Autres vues${actifMenu ? ` (ouverte : ${esc(actifMenu.nom)})` : ''}"${actifSec ? ` data-nom-etroit="${esc(actifSec.nom)}"` : ''}>${nomActif}<span class="op-points" aria-hidden="true">…</span></button><div class="op-menu" id="onglets-menu" role="menu" hidden>${items}</div></div>`);
  return html.join('');
}

// ---------- Le nom du fil courant n'est jamais coupé, à toute largeur ----------
// La requête de conteneur ne voit que la largeur de la barre, pas la longueur du nom : on mesure. Si le nom du fil courant
// déborde, Fichiers et Tâches passent dans « … » (classe tabs-etroit) ; s'il déborde encore, il passe sur deux lignes
// (classe nom-long sur la barre). Appelé après chaque rendu de la barre et à chaque changement de taille.
// Coupé = texte plus large que le bouton (même d'un pixel), ou bouton poussé hors du fil d'Ariane (qui masque ce qui dépasse).
const deborde = el => { if (el.scrollWidth > el.clientWidth) return true; const c = el.parentElement?.getBoundingClientRect(), r = el.getBoundingClientRect(); return !!c && r.right > c.right + 0.5; };
export function ajusterBarre(doc = globalThis.document) {
  const top = doc?.getElementById('top'), tabs = doc?.getElementById('tabs'); if (!top || !tabs) return;
  const cur = doc.querySelector('#crumbs button.cur');
  tabs.classList.remove('tabs-etroit'); top.classList.remove('nom-long');
  if (cur && cur.offsetParent) {
    if (deborde(cur) && tabs.querySelector('.onglet-secondaire')) tabs.classList.add('tabs-etroit');
    if (deborde(cur)) top.classList.add('nom-long');
  }
  // Le bouton « … » dit ce qu'il affiche : en barre étroite, il porte le nom de l'onglet actif rangé dans le menu.
  const plus = tabs.querySelector('[data-onglets-plus]');
  if (plus) {
    const nom = [...plus.querySelectorAll('.op-nom')].find(n => getComputedStyle(n).display !== 'none')?.textContent.trim();
    plus.setAttribute('aria-label', nom ? `Autres vues (ouverte : ${nom})` : 'Autres vues');
  }
}

// ---------- Comportement du menu « … » (installé une fois par app.js) ----------
const visibles = menu => [...menu.querySelectorAll('[role="menuitem"]')].filter(b => b.offsetParent !== null);
const boutonPlus = doc => doc.querySelector('#tabs [data-onglets-plus]');
function ouvrir(btn) {
  const menu = btn.parentElement.querySelector('.op-menu'); if (!menu) return;
  menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
  // Souris ou clavier : le focus entre dans le menu (entrée active, sinon la première), pour que les flèches, Tab et Échap
  // y agissent tout de suite.
  const l = visibles(menu); (l.find(b => b.classList.contains('on')) || l[0])?.focus();
}
export function fermerMenuOnglets(rendreFocus = false) {
  const doc = globalThis.document; if (!doc) return false;
  let ferme = false;
  for (const m of doc.querySelectorAll('#tabs .op-menu:not([hidden])')) {
    m.hidden = true; ferme = true; const b = m.parentElement.querySelector('[data-onglets-plus]');
    b?.setAttribute('aria-expanded', 'false'); if (rendreFocus) b?.focus();
  }
  return ferme;
}
let installe = false;
export function installerMenuOnglets(doc = globalThis.document) {
  if (installe || !doc) return; installe = true;
  doc.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-onglets-plus]');
    if (btn) { e.preventDefault(); const ouvert = btn.getAttribute('aria-expanded') === 'true'; fermerMenuOnglets(); if (!ouvert) ouvrir(btn); return; }
    const item = e.target.closest?.('#tabs .op-menu [role="menuitem"]');
    if (item) {
      // Choix dans le menu (la vue est ouverte par app.js, qui redessine la barre) : le focus revient au bouton « … » redessiné.
      fermerMenuOnglets();
      setTimeout(() => boutonPlus(doc)?.focus(), 0);
      return;
    }
    fermerMenuOnglets(); // clic ailleurs : le focus reste où l'on a cliqué
  });
  doc.addEventListener('keydown', e => {
    const btn = e.target.closest?.('[data-onglets-plus]');
    const ouvertMenu = doc.querySelector('#tabs .op-menu:not([hidden])');
    // Échap ferme le menu ouvert d'où que vienne le focus (menu ouvert à la souris compris) et rend le focus au bouton.
    if (e.key === 'Escape' && ouvertMenu) { e.preventDefault(); e.stopPropagation(); fermerMenuOnglets(true); return; }
    if (btn && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fermerMenuOnglets(); ouvrir(btn); return; }
    const menu = e.target.closest?.('#tabs .op-menu'); if (!menu) return;
    const l = visibles(menu), i = l.indexOf(e.target);
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); l[(i + 1) % l.length]?.focus(); }
    else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); l[(i - 1 + l.length) % l.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); l[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); l.at(-1)?.focus(); }
  }, true);
  // Taille de la barre qui change (fenêtre, panneau de droite) : le nom du fil est remesuré.
  const top = doc.getElementById('top');
  if (top && globalThis.ResizeObserver) new ResizeObserver(() => ajusterBarre(doc)).observe(top);
}
