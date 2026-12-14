// Barre de gauche et onglets modifiables (27/11, demande de l’utilisateur : « il faut pouvoir déplacer les onglets, les fils
// et cetera, tout doit être modifiable »).
//  - Glisser-déposer : entrées du haut (Manager, Architecture…), projets épinglés, sous-projets, fils, onglets de la vue.
//    Lâcher entre deux entrées = changer l'ordre ; lâcher un fil SUR un projet = le déplacer dans ce projet ; lâcher un
//    sous-projet SUR un autre projet (au milieu de la ligne) = le ranger dedans (confirmation dans le style de Jacquard).
//  - Souris : on glisse dès 5 px. Téléphone : appui long (0,4 s) puis on glisse ; appui long sans bouger = menu du clic
//    droit (menu-contextuel.js).
//  - L'ordre est gardé dans ce navigateur (affichage immédiat) ET sur le serveur (/api/moi/ordre), donc le même partout.
// Pas de glisser-déposer HTML natif : il ne marche pas au doigt et montre une image fantôme du système.

import { SEL_ONGLETS, idsOnglets } from '/onglets-haut.js';
let X = null;               // dépendances données par app.js
let ORDRE = vide();
let envoiT = null;
let serveurLu = false;     // ordre du serveur lu (ou injoignable) : avant, aucune migration (un appareil neuf écraserait tes choix)
const LS_CLE = 'jacquard.ordre';

function vide() { return { menu: 0, nav: [], nav_masques: [], nav_manuel: false, onglets: [], epingles: [], projets: {}, fils: {}, at: null }; }
function lireLocal() { try { const o = JSON.parse(localStorage.getItem(LS_CLE)); return o && typeof o === 'object' ? { ...vide(), ...o } : vide(); } catch { return vide(); } }
function ecrireLocal() { try { localStorage.setItem(LS_CLE, JSON.stringify(ORDRE)); } catch {} }

export function ordreActuel() { return ORDRE; }

// Trie `items` selon la liste d'identifiants enregistrée. Ceux qui n'y sont pas (nouveaux) gardent l'ordre du serveur,
// devant (fils : le plus récent en haut) ou derrière (projets, onglets).
export function ordonner(items, idDe, ids, { nouveauxDevant = false } = {}) {
  if (!ids?.length) return items;
  const rang = new Map(ids.map((id, i) => [id, i]));
  const connus = items.filter(x => rang.has(idDe(x))).sort((a, b) => rang.get(idDe(a)) - rang.get(idDe(b)));
  const nouveaux = items.filter(x => !rang.has(idDe(x)));
  return nouveauxDevant ? [...nouveaux, ...connus] : [...connus, ...nouveaux];
}
export const ordreFils = pid => ORDRE.fils[pid] || [];
export const ordreProjets = pid => ORDRE.projets[pid] || [];
export const ordreEpingles = () => ORDRE.epingles;
export const ordreOnglets = () => ORDRE.onglets;

// Menu de gauche (01/12, retour de l’utilisateur : « cette manière de ranger est difficile à suivre ») : comme le menu de
// Claude, une courte liste avec icône ET nom (Nouveau fil, Rechercher, puis quelques modules épinglés), le reste derrière
// « Plus », rangé par groupes, avec recherche et punaise. Même réglage qu'avant : épinglé = pas dans nav_masques.
// Refonte du 01/12 (validée par l’utilisateur) : Livrables épinglé, Candidatures plus épinglé par défaut et rangé tout en bas
// (groupe Pro), modules externes (config/modules-externes.yaml) dans Perso, « Ajouter un module… » en dernière ligne.
export const EPINGLES_DEFAUT = ['manager', 'fichiers', 'messagerie', 'livrables'];
export const MAX_EPINGLES = 6;
// [nom affiché, clé (champ `groupe` des modules externes), modules internes]
export const GROUPES_NAV = [
  ['Travail', 'travail', ['manager', 'fichiers', 'carte', 'base', 'usage', 'livrables', 'skills']],
  ['Échanges', 'echanges', ['messagerie', 'conversations', 'personnes']],
  ['Perso', 'perso', ['bourse', 'images', 'objectifs']],
  ['Pro', 'pro', ['candidatures']],
];
// Version 2 du menu (avant le 01/12 soir) : épingles par défaut d'alors, et modules qu'elle rangeait dans « Plus ».
const V2_EPINGLES = ['manager', 'fichiers', 'messagerie', 'candidatures'];
const V2_MASQUES = ['carte', 'base', 'conversations', 'personnes', 'images', 'bourse', 'usage'];
// Passage à la liste avec libellés : une seule fois, les modules hors des épingles par défaut vont dans « Plus » (ceux
// déjà masqués le restent). Gardé sur le serveur (menu) : le même sur le PC, le téléphone et l'appli.
//  - menu < 2 : jamais rangé → épingles par défaut actuelles, menu: 3.
//  - menu = 2 : rangé avec les épingles d'alors. Migration douce vers Livrables SEULEMENT si les épingles sont encore
//    exactement celles posées par la version 2 (aucun changement à la main visible) et que nav_manuel n'est pas posé ;
//    sinon on ne touche à rien (un clic sur la punaise suffit). Dans tous les cas menu: 3, une seule fois.
export function migrerOrdreMenu(ordre, ids) {
  const o = { ...ordre, nav_masques: [...(ordre.nav_masques || [])] };
  const v = o.menu || 0;
  if (v >= 3 || !ids.length) return { ordre: o, change: false, migre: false };
  if (v < 2) {
    const deja = new Set(o.nav_masques);
    o.nav_masques = ids.filter(id => deja.has(id) || !EPINGLES_DEFAUT.includes(id));
    o.menu = 3;
    return { ordre: o, change: true, migre: true };
  }
  const m = new Set(o.nav_masques);
  const intact = !o.nav_manuel && V2_EPINGLES.every(id => !m.has(id)) && V2_MASQUES.every(id => m.has(id) || !ids.includes(id));
  if (intact) { m.add('candidatures'); m.delete('livrables'); o.nav_masques = [...m]; }
  o.menu = 3;
  return { ordre: o, change: true, migre: intact };
}
function migrerMenu(items) {
  if (!serveurLu) return false;
  const ids = items.filter(b => !b.classList.contains('rail-only')).map(b => b.dataset.nav);
  const r = migrerOrdreMenu(ORDRE, ids);
  if (!r.change) return false;
  ORDRE = r.ordre;
  enregistrer();
  return true;
}
// Modules externes (GET /api/modules-externes, relu à chaque ouverture de « Plus ») : [{ id, nom, icone, url, groupe }].
let MODULES_EXT = [];
async function chargerModulesExt() {
  try { const r = await X.api('/api/modules-externes'); MODULES_EXT = Array.isArray(r?.modules) ? r.modules.filter(m => !m.masque_menu) : []; } catch {}
  return MODULES_EXT;
}
export const modulesExternes = () => MODULES_EXT;
// Entrées du menu (Agents en cours, Fichiers…) : remises dans l'ordre choisi, directement dans la page.
export function appliquerOrdreNav() {
  const nav = document.querySelector('.side-nav'); if (!nav) return;
  const items = [...nav.querySelectorAll(':scope > [data-nav]')];
  migrerMenu(items);
  const voulu = ordonner(items, b => b.dataset.nav, ORDRE.nav);
  if (voulu.some((b, i) => b !== items[i])) for (const b of voulu) nav.append(b);
  // Non épinglés, et au-delà de MAX_EPINGLES : dans « Plus » (toujours accessibles là, par Ctrl+K et leur adresse).
  const masques = new Set(ORDRE.nav_masques || []);
  let n = 0;
  for (const b of voulu) {
    if (b.classList.contains('rail-only')) continue;
    const cache = masques.has(b.dataset.nav) || (!b.hidden && ++n > MAX_EPINGLES);
    b.classList.toggle('nav-cache', cache);
  }
  let plus = nav.querySelector(':scope > .nav-plus');
  const caches = voulu.filter(b => b.classList.contains('nav-cache') && !b.hidden);
  if (!plus) {
    plus = document.createElement('button'); plus.type = 'button'; plus.className = 'item nav-plus'; plus.dataset.navPlus = '';
    plus.setAttribute('aria-haspopup', 'dialog');
    plus.innerHTML = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg><span class="lbl">Plus</span><span class="nav-n"></span>';
  }
  plus.querySelector('.nav-n').textContent = caches.length ? `${caches.length}` : '';
  plus.title = caches.length ? `Tous les modules (${caches.map(b => b.querySelector('.lbl')?.textContent || b.dataset.nav).join(', ')})` : 'Tous les modules';
  plus.setAttribute('aria-label', 'Plus : tous les modules');
  nav.append(plus);
}
/** « Plus » : tous les modules par groupe, recherche, punaise pour épingler. */
export function ouvrirPlus(ancre) {
  fermerPlus();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tous = iconesNav(), parId = new Map(tous.map(x => [x.id, x]));
  let groupes = [];
  const grouper = () => {
    const vus = new Set();
    groupes = GROUPES_NAV.map(([nom, cle, ids]) => [nom, [
      ...ids.filter(id => parId.has(id)).map(id => (vus.add(id), parId.get(id))),
      ...MODULES_EXT.filter(m => m.groupe === cle).map(m => ({ id: m.id, nom: m.nom, ext: m })),
    ]]);
    // Un module interne nouveau, pas encore rangé : avant Pro, pour que Candidatures reste tout en bas.
    const autres = tous.filter(x => !vus.has(x.id)); if (autres.length) groupes.splice(groupes.length - 1, 0, ['Autres', autres]);
  };
  grouper();
  const pop = document.createElement('div');
  pop.className = 'nav-plus-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Tous les modules');
  const icone = (id, x) => x?.ext ? (X.ic?.(x.ext.icone) || '') : document.querySelector(`.side-nav > [data-nav="${CSS.escape(id)}"] > i[data-i], .side-nav > [data-nav="${CSS.escape(id)}"] > svg`)?.outerHTML || '';
  const dessiner = filtre => {
    const f = String(filtre || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const ok = x => !f || x.nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(f);
    const ligne = x => x.ext
      ? `<div class="npp-r${location.hash === '#/module/' + x.id ? ' on' : ''}"><button type="button" class="npp-a" data-npp-ext="${esc(x.id)}" title="${esc(x.ext.description || x.ext.url)}">${icone(x.id, x)}<span>${esc(x.nom)}</span></button><span class="npp-ext" title="Module externe (config/modules-externes.yaml)">ext.</span></div>`
      : `<div class="npp-r${location.hash.startsWith('#/' + (x.id === 'manager' ? 'agents' : x.id)) ? ' on' : ''}"><button type="button" class="npp-a" data-npp-aller="${esc(x.id)}">${icone(x.id)}<span>${esc(x.nom)}</span></button><button type="button" class="npp-pin${x.masque ? '' : ' on'}" data-npp-pin="${esc(x.id)}" aria-pressed="${!x.masque}" title="${x.masque ? 'Épingler dans le menu' : 'Retirer du menu'}" aria-label="${x.masque ? 'Épingler' : 'Retirer'} ${esc(x.nom)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17v5"/><path d="M9 3h6l-1 6 3 4H7l3-4z"/></svg></button></div>`;
    const corps = groupes.map(([nom, l]) => { const v = l.filter(ok); return v.length ? `<div class="npp-g">${esc(nom)}</div>${v.map(ligne).join('')}` : ''; }).join('');
    // Dernière ligne, toujours là : demander à Jacquard d'ajouter un module (open source, lancé sur le NAS).
    const ajouter = `<div class="npp-r npp-ajout"><button type="button" class="npp-a" data-npp-ajouter><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>Ajouter un module…</span></button></div>`;
    pop.querySelector('.npp-l').innerHTML = (corps || '<p class="npp-vide">Aucun module de ce nom.</p>') + ajouter;
  };
  pop.innerHTML = `<input class="npp-q" type="search" placeholder="Chercher un module…" aria-label="Chercher un module"><div class="npp-l"></div><p class="npp-pied">Punaise bleue : dans le menu (${MAX_EPINGLES} au plus). Glisse une entrée du menu pour changer l’ordre.</p>`;
  document.body.append(pop);
  dessiner('');
  chargerModulesExt().then(() => { if (!pop.isConnected) return; grouper(); dessiner(pop.querySelector('.npp-q').value); });
  const r = ancre.getBoundingClientRect();
  if (window.matchMedia('(max-width: 760px)').matches) pop.classList.add('npp-feuille');
  else { pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 300))}px`; pop.style.top = `${Math.min(r.bottom + 4, innerHeight - 200)}px`; }
  const q = pop.querySelector('.npp-q'); q.oninput = () => dessiner(q.value);
  if (!window.matchMedia('(pointer: coarse)').matches) q.focus();
  ancre.setAttribute('aria-expanded', 'true');
  pop.onclick = e => {
    const a = e.target.closest('[data-npp-aller]'), p = e.target.closest('[data-npp-pin]');
    const ex = e.target.closest('[data-npp-ext]');
    if (ex) { fermerPlus(); location.hash = '#/module/' + ex.dataset.nppExt; document.body.classList.remove('side-open'); return; }
    if (e.target.closest('[data-npp-ajouter]')) { fermerPlus(); document.body.classList.remove('side-open'); X.ajouterModule?.(); return; }
    if (a) { fermerPlus(); location.hash = '#/' + (a.dataset.nppAller === 'manager' ? 'agents' : a.dataset.nppAller); document.body.classList.remove('side-open'); return; }
    if (p) {
      const id = p.dataset.nppPin, x = parId.get(id);
      if (x.masque && tous.filter(y => !y.masque).length >= MAX_EPINGLES) { X.toast?.(`${MAX_EPINGLES} entrées au plus dans le menu : retires-en une d’abord`, 'warn'); return; }
      masquerNav(id, !x.masque); x.masque = !x.masque; dessiner(q.value);
    }
  };
  const fermer = e => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target) && !ancre.contains(e.target)) fermerPlus(); };
  setTimeout(() => { document.addEventListener('pointerdown', fermer, true); document.addEventListener('keydown', fermer, true); }, 0);
  pop._fermer = () => { document.removeEventListener('pointerdown', fermer, true); document.removeEventListener('keydown', fermer, true); ancre.setAttribute('aria-expanded', 'false'); };
}
export function fermerPlus() { for (const p of document.querySelectorAll('.nav-plus-pop')) { p._fermer?.(); p.remove(); } }
/** Liste des icônes du haut, dans l'ordre affiché : [{ id, nom, masque }]. */
export function iconesNav() {
  const m = new Set(ORDRE.nav_masques || []);
  return [...document.querySelectorAll('.side-nav > [data-nav]')].filter(b => !b.classList.contains('rail-only') && !(b.hidden && !b.classList.contains('nav-cache')))
    .map(b => ({ id: b.dataset.nav, nom: b.querySelector('.lbl')?.textContent || b.dataset.nav, masque: m.has(b.dataset.nav) }));
}
/** Masque (ou remontre) une icône du haut. Le module reste accessible (« ⋯ », Ctrl+K, son adresse). */
export function masquerNav(id, masquer = true) {
  const l = (ORDRE.nav_masques || []).filter(x => x !== id);
  if (masquer) l.push(id);
  ORDRE.nav_masques = l;
  ORDRE.nav_manuel = true; // choix à la main : plus aucune migration automatique des épingles
  enregistrer(); X.rendre('nav'); appliquerOrdreNav();
}
/** Remet l'ordre et les icônes d'origine. */
export function remettreNav() { ORDRE.nav = []; ORDRE.nav_masques = []; ORDRE.menu = 0; ORDRE.nav_manuel = false; enregistrer(); X.rendre('nav'); appliquerOrdreNav(); }
/** Réglages › Général › « Icônes du haut » : cocher pour montrer, ↑ ↓ pour l'ordre. */
export function reglageIcones(el, esc) {
  if (!el) return;
  const dessiner = () => {
    const l = iconesNav();
    el.innerHTML = `<div class="reg-icones">${l.map((x, i) => `<div class="reg-row reg-icone" data-icone="${esc(x.id)}"><label class="ri-l"><input type="checkbox" data-icone-voir ${x.masque ? '' : 'checked'}><span class="lbl">${esc(x.nom)}</span></label><span class="ri-b"><button type="button" class="btn sm ghost" data-icone-haut ${i ? '' : 'disabled'} aria-label="Monter ${esc(x.nom)}" title="Monter">↑</button><button type="button" class="btn sm ghost" data-icone-bas ${i < l.length - 1 ? '' : 'disabled'} aria-label="Descendre ${esc(x.nom)}" title="Descendre">↓</button></span></div>`).join('')}</div>
      <p class="muted">Cochée = épinglée dans le menu de gauche (6 au plus). Les autres restent dans « Plus », dans la palette (Ctrl+K) et à leur adresse. Tu peux aussi glisser les entrées directement dans le menu. Gardé sur tous tes appareils.</p>
      <button type="button" class="btn sm" data-icones-remettre>Remettre le menu d’origine</button>`;
  };
  dessiner();
  el.onclick = e => {
    const r = e.target.closest('[data-icone]'), id = r?.dataset.icone;
    if (e.target.closest('[data-icones-remettre]')) { remettreNav(); return dessiner(); }
    if (!id) return;
    const ids = iconesNav().map(x => x.id), tous = [...document.querySelectorAll('.side-nav > [data-nav]')].map(b => b.dataset.nav);
    if (e.target.closest('[data-icone-haut]') || e.target.closest('[data-icone-bas]')) {
      const sens = e.target.closest('[data-icone-haut]') ? -1 : 1, j = ids.indexOf(id) + sens;
      if (j < 0 || j >= ids.length) return;
      decaler('nav', null, tous, id, tous.indexOf(ids[j]) - tous.indexOf(id)); appliquerOrdreNav(); dessiner();
      el.querySelector(`[data-icone="${CSS.escape(id)}"] [data-icone-${sens < 0 ? 'haut' : 'bas'}]`)?.focus();
    }
  };
  el.onchange = e => { const r = e.target.closest('[data-icone]'); if (r && e.target.matches('[data-icone-voir]')) { masquerNav(r.dataset.icone, !e.target.checked); dessiner(); } };
}

// Enregistre : tout de suite dans ce navigateur, puis sur le serveur (regroupé, 400 ms).
function enregistrer() {
  ORDRE.at = new Date().toISOString();
  ecrireLocal();
  clearTimeout(envoiT);
  envoiT = setTimeout(async () => {
    try { const r = await X.api('/api/moi/ordre', { method: 'PUT', body: ORDRE }); if (r?.at) { ORDRE.at = r.at; ecrireLocal(); } }
    catch {} // serveur pas encore à jour : l'ordre reste gardé dans ce navigateur
  }, 400);
}

// Place `id` juste avant `avantId` (null = à la fin) dans la liste `actuels` (ordre affiché), et l'enregistre.
export function placer(genre, cle, actuels, id, avantId) {
  const l = actuels.filter(x => x !== id);
  const i = avantId == null ? l.length : l.indexOf(avantId);
  l.splice(i < 0 ? l.length : i, 0, id);
  fixer(genre, cle, l);
}
function fixer(genre, cle, l) {
  if (genre === 'fils' || genre === 'projets') ORDRE[genre] = { ...ORDRE[genre], [cle]: l };
  else ORDRE[genre] = l;
  enregistrer();
  X.rendre(genre);
}
// Monter / descendre d'un cran (menu du clic droit).
export function decaler(genre, cle, actuels, id, sens) {
  const i = actuels.indexOf(id), j = i + sens;
  if (i < 0 || j < 0 || j >= actuels.length) return false;
  const l = actuels.slice(); l.splice(i, 1); l.splice(j, 0, id);
  fixer(genre, cle, l);
  return true;
}
// Revenir à l'ordre d'origine d'une liste.
export function oublierOrdre(genre, cle) {
  if (genre === 'fils' || genre === 'projets') { const o = { ...ORDRE[genre] }; delete o[cle]; ORDRE[genre] = o; }
  else ORDRE[genre] = [];
  enregistrer();
  X.rendre(genre);
}

// ---------- Ce qui se glisse ----------
// Chaque type : sélecteur, genre de la liste, clé (projet concerné), liste affichée, identifiant d'une entrée.
function typeDe(el) {
  if (!el?.closest) return null;
  const S = X.S;
  let n;
  if ((n = el.closest('.side-nav > [data-nav]'))) return { el: n, genre: 'nav', cle: null, id: n.dataset.nav, freres: () => [...document.querySelectorAll('.side-nav > [data-nav]')], idDe: b => b.dataset.nav, horizontal: getComputedStyle(n.parentElement).flexDirection === 'row' };
  if ((n = el.closest('#epingles > [data-go]'))) return { el: n, genre: 'epingles', cle: null, id: n.dataset.go, freres: () => [...document.querySelectorAll('#epingles > [data-go]')], idDe: b => b.dataset.go, horizontal: false };
  if ((n = el.closest('#children > [data-go]'))) return { el: n, genre: 'projets', cle: S.pid, id: n.dataset.go, freres: () => [...document.querySelectorAll('#children > [data-go]')], idDe: b => b.dataset.go, horizontal: false, rangeable: true };
  if ((n = el.closest('#threads > [data-thread]'))) {
    const coord = S.proj?.coordinateur?.id === n.dataset.thread || S.proj?.fils?.find(t => t.id === n.dataset.thread)?.kind === 'coordinateur';
    if (coord) return null; // le Pilote / la conversation principale reste en tête
    return { el: n, genre: 'fils', cle: S.pid, id: n.dataset.thread, freres: () => [...document.querySelectorAll('#threads > [data-thread]')].filter(b => S.proj?.fils?.find(t => t.id === b.dataset.thread)?.kind !== 'coordinateur'), idDe: b => b.dataset.thread, horizontal: false, rangeable: true };
  }
  // Onglets : ceux de la barre et ceux du menu « … » (web/onglets-haut.js) forment UNE liste ; on peut tirer une entrée du
  // menu ouvert dans la barre (Journal devant Conversation, par exemple). Visibles seulement, sans doublon.
  if ((n = el.closest(SEL_ONGLETS))) return { el: n, genre: 'onglets', cle: null, id: n.dataset.tab, ordre: () => idsOnglets(), cibleOrdre: cibleOnglets,
    freres: () => [...document.querySelectorAll('#tabs > [data-tab]')].filter(b => b.offsetParent !== null), idDe: b => b.dataset.tab, horizontal: true };
  return null;
}
// Cible d'un onglet glissé. Deux zones : la barre (horizontale, ±40 px) et le menu « … » ouvert (vertical, en entier,
// même s'il descend loin sous la barre). Rend { avantId, rb, horizontal, avant } ou null. Après le dernier onglet de la
// barre, on se place devant le premier du menu (l'onglet devient le dernier de la barre, pas le dernier de la liste).
function cibleOnglets(x, y) {
  const visibles = l => [...l].filter(b => b.offsetParent !== null);
  const menu = document.querySelector('#tabs .op-menu:not([hidden])');
  const dans = (r, m) => x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
  const ordre = idsOnglets();
  const choisir = (liste, horizontal) => {
    let avant = null, ref = null;
    for (const b of liste) { const r = b.getBoundingClientRect(); if ((horizontal ? x : y) < (horizontal ? r.left + r.width / 2 : r.top + r.height / 2)) { avant = b; break; } ref = b; }
    if (!avant && !ref) return null;
    const suivant = !avant ? ordre[ordre.indexOf(ref.dataset.tab) + 1] ?? null : null;
    return { avant, rb: (avant || ref).getBoundingClientRect(), horizontal, avantId: avant ? avant.dataset.tab : suivant };
  };
  if (menu && dans(menu.getBoundingClientRect(), 8)) {
    const items = visibles(menu.querySelectorAll('[data-tab]')).filter(b => !document.querySelector(`#tabs > [data-tab="${CSS.escape(b.dataset.tab)}"]`)?.offsetParent);
    return choisir(items, false);
  }
  const tabs = document.getElementById('tabs');
  if (!tabs || !dans(tabs.getBoundingClientRect(), 40)) return null;
  return choisir(visibles(document.querySelectorAll('#tabs > [data-tab]')), true);
}
// Projets sur lesquels on peut lâcher un fil ou un sous-projet pour l'y ranger.
function cibleProjet(el, src) {
  const n = el?.closest?.('#side [data-go], #crumbs [data-go]');
  if (!n || n === src.el) return null;
  const pid = n.dataset.go;
  if (src.genre === 'fils' && pid === X.S.pid) return null; // déjà dedans
  if (src.genre === 'projets' && (pid === src.id || pid === X.S.pid)) return null;
  if (!X.S.projects?.some(p => p.id === pid) && pid !== X.ROOT_PID) return null;
  return { el: n, pid };
}

// ---------- Geste ----------
let G = null; // { src, x0, y0, id, pointerType, demarre, fantome, repere, cible, appuiT, arme }

function nettoyer() {
  if (!G) return;
  clearTimeout(G.appuiT);
  G.fantome?.remove(); G.repere?.remove();
  document.querySelectorAll('.glisse-cible, .glisse-source').forEach(x => x.classList.remove('glisse-cible', 'glisse-source'));
  document.body.classList.remove('glisse-en-cours');
  G = null;
}

function demarrer() {
  G.demarre = true;
  document.body.classList.add('glisse-en-cours');
  G.src.el.classList.add('glisse-source');
  const r = G.src.el.getBoundingClientRect();
  const f = G.src.el.cloneNode(true);
  f.className = G.src.el.className + ' glisse-fantome';
  f.removeAttribute('id');
  f.style.width = r.width + 'px'; f.style.height = r.height + 'px';
  G.dx = G.x0 - r.left; G.dy = G.y0 - r.top;
  document.body.append(f); G.fantome = f;
  const rep = document.createElement('div'); rep.className = 'glisse-repere' + (G.src.horizontal ? ' vertical' : ''); rep.hidden = true;
  document.body.append(rep); G.repere = rep;
  X.fermerMenu?.();
  try { getSelection()?.removeAllRanges(); } catch {}
  if (G.pointerType === 'touch') try { navigator.vibrate?.(15); } catch {}
}

function suivre(x, y) {
  G.fantome.style.transform = `translate(${x - G.dx}px, ${y - G.dy}px)`;
  document.querySelectorAll('.glisse-cible').forEach(n => n.classList.remove('glisse-cible'));
  G.cible = null; G.repere.hidden = true;
  const sous = document.elementFromPoint(x, y);
  // 1) Lâcher SUR un projet (fil → projet ; sous-projet → milieu de la ligne d'un autre projet).
  if (G.src.rangeable) {
    const cp = cibleProjet(sous, G.src);
    if (cp) {
      const r = cp.el.getBoundingClientRect();
      const auMilieu = G.src.genre === 'fils' || cp.el.parentElement !== G.src.el.parentElement || (y > r.top + r.height * 0.28 && y < r.bottom - r.height * 0.28);
      if (auMilieu) { cp.el.classList.add('glisse-cible'); G.cible = { type: 'dans', pid: cp.pid, nom: cp.el.querySelector('.lbl, span')?.textContent?.trim() || cp.pid }; G.fantome.dataset.action = `Déplacer dans « ${G.cible.nom} »`; return; }
    }
  }
  delete G.fantome.dataset.action;
  // 2) Entre deux entrées de la même liste : nouvel ordre.
  if (G.src.cibleOrdre) {
    const c = G.src.cibleOrdre(x, y); if (!c) return;
    const rep = G.repere; rep.hidden = false;
    if (c.horizontal) { const px = c.avant ? c.rb.left - 2 : c.rb.right + 1; Object.assign(rep.style, { left: px + 'px', top: c.rb.top + 'px', height: c.rb.height + 'px', width: '' }); }
    else { const py = c.avant ? c.rb.top - 1 : c.rb.bottom; Object.assign(rep.style, { left: c.rb.left + 'px', top: py + 'px', width: c.rb.width + 'px', height: '' }); }
    G.cible = { type: 'ordre', avantId: c.avantId };
    return;
  }
  const freres = G.src.freres();
  if (!freres.length) return;
  const zone = G.src.el.parentElement.getBoundingClientRect();
  const marge = 40;
  if (x < zone.left - marge || x > zone.right + marge || y < zone.top - marge || y > zone.bottom + marge) return;
  let avant = null, ref = null;
  for (const b of freres) {
    const r = b.getBoundingClientRect();
    const milieu = G.src.horizontal ? r.left + r.width / 2 : r.top + r.height / 2;
    if ((G.src.horizontal ? x : y) < milieu) { avant = b; break; }
    ref = b;
  }
  const rb = (avant || ref).getBoundingClientRect();
  const rep = G.repere; rep.hidden = false;
  if (G.src.horizontal) { const px = avant ? rb.left - 2 : rb.right + 1; Object.assign(rep.style, { left: px + 'px', top: rb.top + 'px', height: rb.height + 'px', width: '' }); }
  else { const py = avant ? rb.top - 1 : rb.bottom; Object.assign(rep.style, { left: rb.left + 'px', top: py + 'px', width: rb.width + 'px', height: '' }); }
  G.cible = { type: 'ordre', avantId: avant ? G.src.idDe(avant) : null };
}

async function lacher() {
  const { src, cible } = G;
  nettoyer();
  // Le clic qui suit le relâchement ne doit pas ouvrir l'entrée.
  const bloquer = e => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', bloquer, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', bloquer, { capture: true }), 50);
  if (!cible) return;
  if (cible.type === 'ordre') {
    if (cible.avantId === src.id) return;
    placer(src.genre, src.cle, src.ordre?.() || src.freres().map(src.idDe), src.id, cible.avantId);
    return;
  }
  if (src.genre === 'fils') return X.deplacerFil(src.id, cible.pid);
  if (src.genre === 'projets') return X.deplacerProjet(src.id, cible.pid);
}

function surDown(e) {
  if (e.button !== 0 || G) return;
  const src = typeDe(e.target);
  if (!src) return;
  if (e.target.closest('[data-archiver], .arch-btn, input, textarea')) return;
  G = { src, x0: e.clientX, y0: e.clientY, id: e.pointerId, pointerType: e.pointerType, demarre: false, arme: e.pointerType === 'mouse' || e.pointerType === 'pen' };
  // Doigt : il faut un appui long, sinon le geste reste un défilement normal de la liste.
  if (!G.arme) G.appuiT = setTimeout(() => { if (G && !G.demarre) { G.arme = true; G.src.el.classList.add('glisse-source'); try { navigator.vibrate?.(10); } catch {} } }, 400);
}
function surMove(e) {
  if (!G || e.pointerId !== G.id) return;
  const d = Math.hypot(e.clientX - G.x0, e.clientY - G.y0);
  if (!G.demarre) {
    if (!G.arme) { if (d > 8) nettoyer(); return; } // le doigt a bougé avant l'appui long : c'est un défilement
    if (d < (G.pointerType === 'touch' ? 6 : 5)) return;
    demarrer();
  }
  e.preventDefault();
  suivre(e.clientX, e.clientY);
}
function surUp(e) {
  if (!G || e.pointerId !== G.id) return;
  if (G.demarre) { e.preventDefault(); lacher(); return; }
  // Appui long au doigt sans bouger : le menu du clic droit de cette entrée.
  if (G.pointerType === 'touch' && G.arme) { const el = G.src.el; nettoyer(); X.ouvrirMenu?.(el, e.clientX, e.clientY); const bl = ev => { ev.stopPropagation(); ev.preventDefault(); }; window.addEventListener('click', bl, { capture: true, once: true }); setTimeout(() => window.removeEventListener('click', bl, { capture: true }), 400); return; }
  nettoyer();
}

export async function installerBarreModifiable(deps) {
  if (X) return;
  X = deps;
  ORDRE = lireLocal();
  chargerModulesExt();
  document.addEventListener('pointerdown', surDown);
  document.addEventListener('pointermove', surMove, { passive: false });
  document.addEventListener('pointerup', surUp);
  document.addEventListener('pointercancel', () => nettoyer());
  // Au doigt, pendant un appui long armé, le navigateur ne doit ni défiler ni ouvrir son propre menu.
  document.addEventListener('touchmove', e => { if (G?.arme) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', e => { if (G?.arme && G.pointerType === 'touch') { e.preventDefault(); e.stopImmediatePropagation(); } }, { capture: true });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && G?.demarre) { e.stopPropagation(); nettoyer(); } }, { capture: true });
  window.addEventListener('blur', () => nettoyer());
  // L'ordre du serveur l'emporte s'il est plus récent (choisi sur un autre appareil).
  try {
    const r = await X.api('/api/moi/ordre');
    if (r?.at && (!ORDRE.at || r.at > ORDRE.at)) { ORDRE = { ...vide(), ...r.ordre, at: r.at }; ecrireLocal(); X.rendre('tout'); }
    else if (ORDRE.at && (!r?.at || ORDRE.at > r.at)) enregistrer(); // choisi ici avant la mise à jour du serveur
  } catch {}
  serveurLu = true;
  appliquerOrdreNav(); // migration du menu, une fois l'ordre du serveur connu
}
