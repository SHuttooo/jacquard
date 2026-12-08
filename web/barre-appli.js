// Barre de titre de l'appli de bureau Jacquard (07/12, demandes de l’utilisateur) : la barre de Windows est remplacée par la
// nôtre, avec de VRAIS ONGLETS comme Chrome, à l'intérieur de l'appli :
//  - à gauche, le logo et « Jacquard » (clic = conversation Jacquard, dans l'onglet courant) ;
//  - un onglet par conversation ouverte ; un clic sur un fil ou un projet change l'onglet courant ;
//  - Ctrl+clic (ou clic molette) sur un fil ou un projet : l'ouvre dans un nouvel onglet, en arrière-plan comme Chrome ;
//    Ctrl+Maj+clic : nouvel onglet affiché tout de suite ;
//  - « + », « Nouveau fil » du menu et Ctrl+N : nouvel onglet avec un nouveau fil (newThread d'app.js) ; × ou clic molette sur un onglet : le ferme ;
//  - Ctrl+W ferme l'onglet, Ctrl+Tab / Ctrl+Maj+Tab passent d'un onglet à l'autre, Ctrl+Maj+T rouvre le dernier fermé ;
//  - les onglets sont gardés d'une ouverture de l'appli à l'autre.
// Le reste de la barre sert à glisser la fenêtre. Les boutons réduire / agrandir / fermer restent ceux du système
// (zone « Window Controls Overlay » d'Electron, Windows et Linux). Dans un navigateur ordinaire : rien ne change.
// Un « Nouveau fil » quitté sans rien écrire est effacé par app.js, sauf s'il reste ouvert dans un onglet (ouvert()).
import { ic } from './icones.js';

const LOGO = '<svg class="logo" data-logo="jacquard" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="url(#jq-logo)"/><path d="M27 15H42V38a10 10 0 0 1-20 0" fill="none" stroke="#fff" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="15" cy="15" r="3" fill="#fff"/><circle cx="15" cy="26" r="3" fill="#fff" fill-opacity=".45"/></svg>';
const CLE = 'jacquard.onglets';
const MAX = 30;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Texte de l'onglet : le dernier élément du fil d'Ariane (projet ou fil ouvert), sinon « Jacquard ». Pur. */
export function titreOnglet(crumbs) {
  const els = crumbs ? [...crumbs.querySelectorAll('button, span:not(.sep)')].filter(e => !e.classList.contains('crumb-retour')) : [];
  const t = (els.at(-1)?.textContent || '').replace(/\s+/g, ' ').trim();
  return t && !/^Retour$/.test(t) ? t : 'Jacquard';
}

/** Adresse (#/…) visée par un élément cliquable de l'appli (fil, projet, lien interne), sinon null. Pur. */
export function adresseDe(el, hashCourant = '') {
  if (!el) return null;
  const d = el.dataset || {};
  const pidCourant = (/^#\/p\/([^/]+)/.exec(hashCourant) || [])[1] || 'jacquard';
  if (d.gotoThread) { const [p, t] = d.gotoThread.split(':'); return p && t ? `#/p/${encodeURIComponent(p)}/t/${t}` : null; }
  if (d.thread) return `#/p/${pidCourant}/t/${d.thread}`;
  if (d.go) return `#/p/${encodeURIComponent(d.go)}`;
  const h = el.getAttribute?.('href');
  return h && /^#\/(p\/|$)/.test(h) ? h : null;
}

/** Identifiant du fil d'une adresse #/p/…/t/<id>, sinon null. Pur. */
export const filDe = hash => (/\/t\/([\w-]+)/.exec(hash || '') || [])[1] || null;

export function installerBarreAppli({ desktop = window.jacquardDesktop, doc = document, win = window } = {}) {
  if (!desktop?.barreTitre) return null;
  const racine = doc.documentElement;
  racine.classList.add('barre-appli');
  const barre = doc.createElement('header');
  barre.id = 'barre-appli';
  barre.innerHTML = `<button class="ba-logo" data-go="jacquard" title="Conversation Jacquard (Ctrl+J)">${LOGO}<span>Jacquard</span></button>
    <div class="ba-onglets" role="tablist"></div>
    <button class="ba-plus" title="Nouvel onglet avec un nouveau fil" aria-label="Nouvel onglet">${ic('plus')}</button>
    <div class="ba-glisser"></div>`;
  doc.body.prepend(barre);
  const zone = barre.querySelector('.ba-onglets');

  // ---- État : liste d'onglets {hash, titre}, onglet actif, derniers fermés (Ctrl+Maj+T). Gardé dans ce navigateur.
  let st = {};
  try { st = JSON.parse(win.localStorage.getItem(CLE)) || {}; } catch {}
  let onglets = Array.isArray(st.liste) ? st.liste.filter(o => o && typeof o.hash === 'string').slice(0, MAX) : [];
  let actif = Number.isInteger(st.actif) ? st.actif : 0;
  const fermes = [];
  const ici = () => win.location.hash || '#/';
  if (!onglets.length) onglets = [{ hash: ici(), titre: 'Jacquard' }];
  const k = onglets.findIndex(o => o.hash === ici());
  if (k >= 0) actif = k; else { actif = Math.min(Math.max(actif, 0), onglets.length - 1); onglets[actif].hash = ici(); }
  const garder = () => { try { win.localStorage.setItem(CLE, JSON.stringify({ liste: onglets, actif })); } catch {} };

  const dessiner = () => {
    zone.innerHTML = onglets.map((o, i) => `<div class="ba-onglet${i === actif ? ' actif' : ''}" role="tab" aria-selected="${i === actif}" data-i="${i}" title="${esc(o.titre)}">
      <span class="ba-titre">${esc(o.titre || 'Jacquard')}</span><button class="ba-x" data-fermer="${i}" title="Fermer l’onglet (Ctrl+W)" aria-label="Fermer l’onglet">${ic('x')}</button></div>`).join('');
    zone.classList.toggle('seul', onglets.length === 1);
    garder();
  };
  const aller = hash => { if (hash && ici() !== hash) win.location.hash = hash; };
  const activer = i => { if (!onglets[i]) return; actif = i; dessiner(); aller(onglets[i].hash); };
  const ouvrir = (hash, titre, { devant = false } = {}) => {
    if (onglets.length >= MAX) onglets.splice(onglets.findIndex((_, j) => j !== actif), 1);
    const i = Math.min(actif + 1, onglets.length);
    onglets.splice(i, 0, { hash, titre: titre || 'Jacquard' });
    if (devant) activer(i); else dessiner();
  };
  const fermer = i => {
    const o = onglets[i]; if (!o) return;
    fermes.push(o); if (fermes.length > 10) fermes.shift();
    onglets.splice(i, 1);
    if (!onglets.length) onglets.push({ hash: '#/p/jacquard', titre: 'Jacquard' });
    if (i < actif) actif--;
    if (i === actif || actif >= onglets.length) { actif = Math.min(i, onglets.length - 1); activer(actif); } else dessiner();
    // Fil vide laissé dans l'onglet fermé : app.js l'efface s'il n'a rien reçu (ni message ni brouillon).
    const tid = filDe(o.hash); if (tid && !ouvert(tid)) doc.dispatchEvent(new CustomEvent('jacquard:onglet-ferme', { detail: { tid } }));
  };
  const ouvert = tid => onglets.some(o => filDe(o.hash) === tid);
  win.jacquardOnglets = { ouvert, ouvrir, fermer, liste: () => onglets.map(o => ({ ...o })), actif: () => actif };

  // ---- L'onglet actif suit la navigation (clic ordinaire = l'onglet courant change) et prend le titre affiché.
  const majTitre = () => { const t = titreOnglet(doc.getElementById('crumbs')); const o = onglets[actif]; if (o && o.titre !== t) { o.titre = t; dessiner(); } };
  win.addEventListener('hashchange', () => { const o = onglets[actif]; if (o && o.hash !== ici()) { o.hash = ici(); garder(); } });
  const crumbs = doc.getElementById('crumbs');
  if (crumbs) new MutationObserver(majTitre).observe(crumbs, { childList: true, subtree: true, characterData: true });

  // ---- Clics dans la barre
  zone.addEventListener('click', e => {
    const x = e.target.closest('[data-fermer]'); if (x) { e.stopPropagation(); return fermer(+x.dataset.fermer); }
    const t = e.target.closest('.ba-onglet'); if (t) activer(+t.dataset.i);
  });
  zone.addEventListener('auxclick', e => { const t = e.target.closest('.ba-onglet'); if (e.button === 1 && t) { e.preventDefault(); fermer(+t.dataset.i); } });
  zone.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); }); // pas de défilement automatique
  zone.addEventListener('dblclick', e => { if (e.target === zone) barre.querySelector('.ba-plus').click(); });
  barre.querySelector('.ba-plus').addEventListener('click', () => {
    // Nouvel onglet, puis nouveau fil dedans (le fil n'existe vraiment que si on y écrit).
    doc.dispatchEvent(new CustomEvent('jacquard:nouveau-fil'));
  });

  // ---- Ctrl+clic / clic molette sur un fil ou un projet n'importe où dans l'appli : nouvel onglet.
  const CIBLES = '[data-go],[data-thread],[data-goto-thread],a[href^="#/"]';
  const enOnglet = (e, devant) => {
    const el = e.target.closest?.(CIBLES); if (!el || el.closest('#barre-appli')) return false;
    const hash = adresseDe(el, ici()); if (!hash) return false;
    e.preventDefault(); e.stopImmediatePropagation();
    const titre = (el.getAttribute('title') || el.textContent || '').split(/ — |\n/)[0].replace(/\s+/g, ' ').trim().slice(0, 80);
    ouvrir(hash, titre, { devant });
    return true;
  };
  win.addEventListener('click', e => { if (e.button === 0 && (e.ctrlKey || e.metaKey)) enOnglet(e, e.shiftKey); }, true);
  win.addEventListener('auxclick', e => { if (e.button === 1) enOnglet(e, false); }, true);
  win.addEventListener('mousedown', e => { if (e.button === 1 && e.target.closest?.(CIBLES) && !e.target.closest('#barre-appli')) e.preventDefault(); }, true);

  // ---- Raccourcis d'onglets (ceux de l'appli : Ctrl+T = mode Tâche, Ctrl+1…6 = vues).
  win.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'w' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); return fermer(actif); }
    if (k === 'tab') { e.preventDefault(); e.stopImmediatePropagation(); return activer((actif + (e.shiftKey ? -1 : 1) + onglets.length) % onglets.length); }
    if (k === 't' && e.shiftKey && fermes.length) { e.preventDefault(); e.stopImmediatePropagation(); const o = fermes.pop(); return ouvrir(o.hash, o.titre, { devant: true }); }
  }, true);

  dessiner();
  majTitre();
  // Couleurs des boutons du système accordées au thème (fond de la barre, symboles).
  const majCouleurs = () => {
    const cs = win.getComputedStyle(barre);
    try { desktop.barreTitre({ couleur: cs.backgroundColor, symboles: win.getComputedStyle(racine).getPropertyValue('--o-text').trim() || cs.color }); } catch {}
  };
  new MutationObserver(majCouleurs).observe(racine, { attributes: true, attributeFilter: ['data-palette', 'style', 'data-ton'] });
  win.requestAnimationFrame(majCouleurs);
  return barre;
}
