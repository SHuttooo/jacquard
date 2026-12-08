// Module « Fichiers » (01/12/2026) : explorateur du NAS et du PC, dans Jacquard.
//   Gauche : emplacements (NAS d'abord, puis le PC quand l'appli Jacquard y tourne, Windows ou Linux).
//   Milieu : le dossier (chemin cliquable, recherche par nom dans le dossier et dessous).
//   Droite : l'aperçu habituel de Jacquard (bureautique, PDF, images, Markdown, vidéo…) et les actions :
//            Ouvrir sur le PC, Télécharger, Copier le chemin (dans la langue du PC), En parler à Jacquard.
// Adresse : #/fichiers/<lieu>/<chemin encodé> (dossier ou fichier ; un fichier ouvre son dossier, sélectionné).
// Téléphone : une colonne à la fois (liste, puis aperçu par-dessus avec « ‹ »).
// Serveur : server/explorateur.mjs (garde : racines de Jacquard seulement, rien de caché, privé ni secret).

let D = null;                                 // dépendances données par app.js
const F = { lieux: null, lieu: null, chemin: '', items: [], sel: null, recherche: null, q: '', charge: 0, info: null, parent: null };
const LS_LIEU = 'jacquard.fichiers.lieu';

const enc = encodeURIComponent;
const joindre = (dossier, nom, pc) => !dossier ? nom : pc ? dossier.replace(/[\\/]+$/, '') + (dossier.includes('\\') ? '\\' : '/') + nom : `${dossier}/${nom}`;
const nomDe = c => String(c || '').split(/[\\/]/).filter(Boolean).pop() || c;
const parentDe = (c, pc) => { const s = String(c || '').replace(/[\\/]+$/, ''); const i = Math.max(s.lastIndexOf('/'), pc ? s.lastIndexOf('\\') : -1); return i < 0 ? '' : s.slice(0, i) + (pc && /^[a-z]:$/i.test(s.slice(0, i)) ? '\\' : ''); };
const brut = (lieu, chemin) => `/api/fichiers/brut?lieu=${enc(lieu)}&chemin=${enc(chemin)}`;
const estPC = () => F.lieu === 'pc';
const mobile = () => window.matchMedia('(max-width: 760px)').matches;

/** Adresse de l'explorateur pour un lieu et un chemin (dossier ou fichier). */
export const adresseFichiers = (lieu, chemin) => `#/fichiers/${enc(lieu)}${chemin ? '/' + enc(chemin) : ''}`;

/** Ouvre l'explorateur sur un chemin écrit n'importe comment (Windows, Linux, NAS, relatif au projet pid). */
export async function ouvrirChemin(api, chemin, pid, toast) {
  const r = await api(`/api/fichiers/resoudre?chemin=${enc(chemin)}${pid ? `&pid=${enc(pid)}` : ''}`).catch(e => ({ erreur: e.message }));
  if (r.erreur) { toast?.(`${r.erreur} : ${chemin}`, 'warn'); return false; }
  if (r.existe === false) toast?.('Ce fichier n’existe plus à cet endroit : j’ouvre le dossier le plus proche', 'warn');
  F.indice = r.dossier;
  location.hash = adresseFichiers(r.lieu, r.chemin);
  return true;
}

export async function renderFichiers(v, deps) {
  D = deps;
  const { esc, ic } = D;
  const focus = D.focus || {};
  v.innerHTML = `<div class="fx" id="fx">
    <aside class="fx-lieux" id="fx-lieux" aria-label="Emplacements"><p class="muted fx-pad">Chargement…</p></aside>
    <section class="fx-milieu">
      <header class="fx-barre"><nav class="fx-chemin" id="fx-chemin" aria-label="Chemin"></nav>
        <label class="fx-cherche">${ic('search')}<input id="fx-q" type="search" placeholder="Chercher ici et dessous" autocomplete="off" aria-label="Chercher un fichier par son nom"></label></header>
      <div class="fx-liste" id="fx-liste" role="listbox" aria-label="Fichiers"></div>
      <div class="fx-poignee" id="fx-poignee" role="separator" aria-orientation="vertical" title="Glisser pour élargir ou réduire l’aperçu (double-clic : largeur par défaut)"></div>
    </section>
    <section class="fx-apercu" id="fx-apercu" aria-label="Aperçu"><div class="fx-vide muted">Choisis un fichier pour voir son aperçu.</div></section>
  </div>`;
  const q = v.querySelector('#fx-q');
  let tq = null;
  q.oninput = () => { clearTimeout(tq); tq = setTimeout(() => chercher(q.value), 350); };
  q.onkeydown = e => { if (e.key === 'Escape') { q.value = ''; chercher(''); } };
  v.querySelector('#fx').onclick = clic;
  installerGlisserFichiers(v.querySelector('#fx'));
  installerLargeur(v.querySelector('#fx'));
  await chargerLieux();
  let lieu = focus.lieu || null, chemin = focus.chemin || '';
  if (!lieu) { try { const m = JSON.parse(localStorage.getItem(LS_LIEU) || 'null'); if (m?.lieu) ({ lieu, chemin } = m); } catch {} }
  if (!lieu) lieu = F.lieux?.nas?.[0]?.id || null;
  if (!lieu) return;
  await aller(lieu, chemin, { indice: F.indice });
  F.indice = undefined;
}

// Largeur de l'aperçu (04/12, retour de l’utilisateur : trop large quand rien n'est choisi, mais pas une taille qui change à
// chaque document) : une largeur fixe par défaut, la même vide ou pleine ; la poignée la règle, retenue sur cet appareil.
const LS_LARGEUR = 'jacquard.fichiers.apercu-largeur';
/** Largeur permise (px) pour l'aperçu dans une zone de largeur totale `zone`. Pur, testé. */
export function bornerLargeur(px, zone) { return Math.round(Math.max(280, Math.min(Number(px) || 0, zone - 480))); }
function installerLargeur(fx) {
  const p = fx.querySelector('#fx-poignee'); if (!p) return;
  const appliquer = px => fx.style.setProperty('--fx-ap-w', `${bornerLargeur(px, fx.clientWidth)}px`);
  const m = Number(localStorage.getItem(LS_LARGEUR) || 0); if (m) appliquer(m);
  p.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault(); p.setPointerCapture?.(e.pointerId); fx.classList.add('fx-redim');
    const droite = fx.getBoundingClientRect().right;
    const bouge = ev => appliquer(droite - ev.clientX);
    const fin = () => {
      fx.classList.remove('fx-redim'); p.removeEventListener('pointermove', bouge); p.removeEventListener('pointerup', fin); p.removeEventListener('pointercancel', fin);
      const w = parseInt(fx.style.getPropertyValue('--fx-ap-w'), 10); if (w) try { localStorage.setItem(LS_LARGEUR, String(w)); } catch {}
    };
    p.addEventListener('pointermove', bouge); p.addEventListener('pointerup', fin); p.addEventListener('pointercancel', fin);
  });
  p.addEventListener('dblclick', () => { fx.style.removeProperty('--fx-ap-w'); try { localStorage.removeItem(LS_LARGEUR); } catch {} });
}

async function chargerLieux() {
  const el = document.getElementById('fx-lieux'); if (!el) return;
  F.lieux = await D.api('/api/fichiers/lieux').catch(e => ({ erreur: e.message, nas: [], raccourcis: [], pc: {} }));
  dessinerLieux();
}
// Emplacements de gauche (01/12 soir, retours de l’utilisateur sur l'explorateur) :
//  - UN SEUL emplacement surligné : celui qui contient le dossier ouvert au plus près (« Téléchargements » plutôt que
//    « Dossier personnel » ou « Disque C: », qui le contiennent aussi) ;
//  - PC rangé comme l'Explorateur de Windows : « Accès rapide » (Bureau, Documents, Téléchargements, Projets…) puis
//    « Ce PC » (les disques), sans doublon ;
//  - ordre libre : glisser un emplacement (souris) ou appui long puis glisser (tactile) pour le changer de place, dans son
//    groupe ; retenu sur cet appareil, « Ordre par défaut » le remet.
const LS_ORDRE = 'jacquard.fichiers.ordre';
const lireOrdre = () => { try { const o = JSON.parse(localStorage.getItem(LS_ORDRE) || '[]'); return Array.isArray(o) ? o : []; } catch { return []; } };
const ORDRE_PC = ['Bureau', 'Documents', 'Téléchargements', 'Projets', 'Dossier de Jacquard', 'Dossier de Jacquard', 'Dossier personnel'];
/** Lieux du PC → { rapides, disques }, sans doublon (même chemin, casse et barre finale ignorées). Pur, testé. */
export function rangerLieuxPC(lieux = []) {
  const vus = new Set(), rapides = [], disques = [];
  const norme = c => String(c || '').replace(/[\\/]+$/, '').toLowerCase();
  for (const l of lieux) {
    const k = norme(l.chemin); if (!l.chemin || vus.has(k)) continue; vus.add(k);
    (/^[a-z]:[\\/]?$/i.test(l.chemin) || /^\/(media|mnt)\/?$/.test(l.chemin) || /^Disque /.test(l.nom) ? disques : rapides).push(l);
  }
  const rang = l => { const i = ORDRE_PC.indexOf(l.nom); return i < 0 ? ORDRE_PC.length : i; };
  rapides.sort((a, b) => rang(a) - rang(b));
  return { rapides, disques };
}
/** Clé de l'emplacement à surligner : celui dont le chemin contient le dossier ouvert au plus près. Pur, testé. */
export function lieuActif(cands, lieu, chemin) {
  let best = null, lg = -1;
  const pc = lieu === 'pc', c = pc ? String(chemin || '').toLowerCase().replace(/[\\/]+$/, '') : String(chemin || '');
  for (const x of cands) {
    if (x.lieu !== lieu) continue;
    const b = pc ? String(x.chemin || '').toLowerCase().replace(/[\\/]+$/, '') : String(x.chemin || '');
    const dedans = pc ? (c === b || c.startsWith(b + '\\') || c.startsWith(b + '/') || (/^[a-z]:$/.test(b) && c.startsWith(b))) : (!b || c === b || c.startsWith(b + '/'));
    if (dedans && b.length > lg) { best = x.cle; lg = b.length; }
  }
  return best;
}
const trierSelon = (l, ordre) => { const r = c => { const i = ordre.indexOf(c.cle); return i < 0 ? 1e6 : i; }; return l.map((x, i) => [x, i]).sort((a, b) => r(a[0]) - r(b[0]) || a[1] - b[1]).map(x => x[0]); };

function dessinerLieux() {
  const el = document.getElementById('fx-lieux'); if (!el) return;
  const { esc, ic } = D, L = F.lieux || {};
  const pc = L.pc || {};
  const pcTitre = pc.os === 'linux' ? 'PC · Linux' : 'PC · Windows';
  const etatPC = !pc.associe ? 'Aucun PC associé (Réglages › PC).' : !pc.en_ligne ? 'PC éteint ou appli Jacquard fermée.' : !pc.capable ? 'Mets à jour l’appli Jacquard du PC pour parcourir ses dossiers.' : pc.erreur ? pc.erreur : null;
  const ordre = lireOrdre();
  // Chaque raccourci (ex. « Projets Jacquard » = Projets/jacquard) juste sous l'emplacement qui le contient, décalé.
  const nas = (L.nas || []).flatMap(l => [{ cle: `${l.id}|`, lieu: l.id, chemin: '', nom: l.nom, icone: l.noms_seulement ? 'lock' : 'folder', titre: `${l.nom}${l.noms_seulement ? ' : les noms seulement' : ''}`, noms: l.noms_seulement },
    ...(L.raccourcis || []).filter(r => r.lieu === l.id).map(r => ({ cle: `${r.lieu}|${r.chemin}`, lieu: r.lieu, chemin: r.chemin, nom: r.nom, icone: 'folder', titre: `${l.nom}/${r.chemin}`, sous: true }))]);
  const { rapides, disques } = rangerLieuxPC(pc.lieux || []);
  const enPC = l => ({ cle: `pc|${l.chemin}`, lieu: 'pc', chemin: l.chemin, nom: l.nom, icone: /^Disque /.test(l.nom) ? 'hdd' : 'folder', titre: l.chemin });
  const groupes = [['nas', nas], ['pc-rapide', rapides.map(enPC)], ['pc-disques', disques.map(enPC)]].map(([g, l]) => [g, trierSelon(l, ordre)]);
  const actif = lieuActif(groupes.flatMap(g => g[1]), F.lieu, F.chemin);
  const bouton = (x, g) => `<button class="fx-lieu${x.sous ? ' fx-sous' : ''}${x.cle === actif ? ' on' : ''}" data-fx-aller="${esc(x.cle)}" data-fx-cle="${esc(x.cle)}" data-fx-g="${g}" title="${esc(x.titre)}${'\n'}Glisser (ou appui long) pour changer de place">${ic(x.icone === 'hdd' ? 'monitor' : x.icone)}<span>${esc(x.nom)}${x.noms ? ' <small>(noms)</small>' : ''}</span></button>`;
  const G = Object.fromEntries(groupes);
  el.innerHTML = `${L.erreur ? `<p class="muted fx-pad">${esc(L.erreur)}</p>` : ''}
    <div class="fx-grp">NAS</div>
    ${G.nas.map(x => bouton(x, 'nas')).join('')}
    <div class="fx-grp">${pcTitre}${pc.en_ligne && pc.capable ? '<span class="fx-point" title="Appli Jacquard du PC connectée"></span>' : ''}</div>
    ${etatPC ? `<p class="muted fx-pad fx-petit">${esc(etatPC)}</p>` : ''}
    ${G['pc-rapide'].length ? `<div class="fx-sgrp">Accès rapide</div>${G['pc-rapide'].map(x => bouton(x, 'pc-rapide')).join('')}` : ''}
    ${G['pc-disques'].length ? `<div class="fx-sgrp">${pc.os === 'linux' ? 'Disques' : 'Ce PC'}</div>${G['pc-disques'].map(x => bouton(x, 'pc-disques')).join('')}` : ''}
    ${pc.en_ligne && pc.capable && !(pc.lieux || []).length && !pc.erreur ? '<p class="muted fx-pad fx-petit">Aucun dossier du PC permis (menu Mode › Accès).</p>' : ''}
    ${ordre.length ? '<button class="lien-btn fx-ordre0" data-fx-ordre0>Ordre par défaut</button>' : ''}`;
  if (!el.dataset.glisser) { el.dataset.glisser = '1'; installerGlisserLieux(el); }
}

// Changer un emplacement de place : glisser à la souris (après 6 px), ou appui long (450 ms) puis glisser au doigt.
// L'élément suit le pointeur dans son groupe ; au lâcher, l'ordre est retenu et le clic qui suit est ignoré.
function installerGlisserLieux(el) {
  let g = null;
  const fin = garder => {
    if (!g) return;
    clearTimeout(g.t);
    if (g.actif) {
      g.b.classList.remove('fx-glisse'); el.classList.remove('fx-tri');
      if (garder) {
        const vues = [...el.querySelectorAll('[data-fx-cle]')].map(b => b.dataset.fxCle);
        try { localStorage.setItem(LS_ORDRE, JSON.stringify(vues)); } catch {}
        el._ignorerClic = Date.now();
        dessinerLieux();
      }
    }
    g = null;
  };
  const demarrer = () => { if (!g || g.actif) return; g.actif = true; g.b.classList.add('fx-glisse'); el.classList.add('fx-tri'); try { navigator.vibrate?.(15); } catch {} };
  el.addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-fx-cle]'); if (!b || e.button > 0) return;
    g = { b, y0: e.clientY, x0: e.clientX, id: e.pointerId, souris: e.pointerType === 'mouse', actif: false };
    g.t = setTimeout(demarrer, 450);
  });
  el.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    const d = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
    if (!g.actif) {
      if (g.souris && d > 6) demarrer();
      else if (!g.souris && d > 10) { fin(false); return; } // le doigt fait défiler : pas un appui long
      if (!g.actif) return;
    }
    e.preventDefault();
    try { g.b.setPointerCapture?.(g.id); } catch {}
    const freres = [...el.querySelectorAll(`[data-fx-g="${g.b.dataset.fxG}"]`)].filter(x => x !== g.b);
    const avant = freres.find(x => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (avant) { if (g.b.nextElementSibling !== avant) avant.before(g.b); }
    else if (freres.length && freres.at(-1).nextElementSibling !== g.b) freres.at(-1).after(g.b);
  });
  el.addEventListener('pointerup', () => fin(true));
  el.addEventListener('pointercancel', () => fin(false));
  // Pendant un appui long au doigt, pas de menu du navigateur ni de défilement.
  el.addEventListener('contextmenu', e => { if (g) e.preventDefault(); });
  el.addEventListener('touchmove', e => { if (g?.actif) e.preventDefault(); }, { passive: false });
  el.addEventListener('click', e => {
    if (el._ignorerClic && Date.now() - el._ignorerClic < 400) { e.stopPropagation(); e.preventDefault(); return; }
    if (e.target.closest('[data-fx-ordre0]')) { e.stopPropagation(); try { localStorage.removeItem(LS_ORDRE); } catch {} dessinerLieux(); }
  }, true);
}

// Va dans un dossier, ou sur un fichier (son dossier s'ouvre, le fichier est sélectionné et montré).
async function aller(lieu, chemin = '', { indice, garderRecherche = false } = {}) {
  const n = ++F.charge;
  F.lieu = lieu; F.recherche = garderRecherche ? F.recherche : null;
  if (!garderRecherche) { const q = document.getElementById('fx-q'); if (q) q.value = ''; }
  const pc = lieu === 'pc';
  let dossier = chemin, fichier = null;
  if (indice === false) { dossier = parentDe(chemin, pc); fichier = chemin; }
  else if (indice == null && chemin && !pc) {
    const i = await D.api(`/api/fichiers/info?lieu=${enc(lieu)}&chemin=${enc(chemin)}`).catch(() => null);
    if (n !== F.charge) return;
    if (i && !i.dossier) { dossier = parentDe(chemin, false); fichier = chemin; }
    else if (!i) { // introuvable : on remonte au dossier existant le plus proche
      let c = chemin; while (c) { c = parentDe(c, false); const j = await D.api(`/api/fichiers/info?lieu=${enc(lieu)}&chemin=${enc(c)}`).catch(() => null); if (j?.dossier) break; }
      dossier = c;
    }
  }
  const liste = document.getElementById('fx-liste'); if (!liste) return;
  liste.innerHTML = '<p class="muted fx-pad">Chargement…</p>';
  let r = await D.api(`/api/fichiers/liste?lieu=${enc(lieu)}&chemin=${enc(dossier)}`).catch(e => ({ erreur: e.message }));
  // PC : on ne sait pas d'avance si c'est un fichier ; « pas un dossier » → on ouvre son dossier avec le fichier choisi.
  if (pc && r.erreur && /pas un dossier/.test(r.erreur) && dossier) { fichier = dossier; dossier = parentDe(dossier, true); r = await D.api(`/api/fichiers/liste?lieu=pc&chemin=${enc(dossier)}`).catch(e => ({ erreur: e.message })); }
  if (n !== F.charge) return;
  if (r.erreur || r.error) { liste.innerHTML = `<p class="muted fx-pad">${D.esc(r.erreur || r.error)}</p>`; F.items = []; dessinerChemin(); return; }
  F.chemin = r.chemin ?? dossier; F.items = r.items || []; F.info = r; F.parent = r.parent ?? null; F.sel = fichier;
  try { localStorage.setItem(LS_LIEU, JSON.stringify({ lieu, chemin: F.chemin })); } catch {}
  const voulu = adresseFichiers(lieu, fichier || F.chemin);
  if (location.hash !== voulu) history.replaceState(null, '', voulu);
  dessinerChemin(); dessinerListe(); dessinerLieux();
  if (fichier) montrer(fichier); else viderApercu();
}

function dessinerChemin() {
  const el = document.getElementById('fx-chemin'); if (!el) return;
  const { esc } = D, L = F.lieux || {};
  if (estPC()) {
    const pc = L.pc || {}, base = (pc.lieux || []).find(l => F.chemin.toLowerCase().startsWith(l.chemin.toLowerCase())) || null;
    const reste = base ? F.chemin.slice(base.chemin.length).split(/[\\/]/).filter(Boolean) : F.chemin.split(/[\\/]/).filter(Boolean);
    let cur = base ? base.chemin : (F.chemin.startsWith('/') ? '/' : '');
    const parts = [`<span class="fx-c0">PC</span>`, base ? `<button data-fx-aller="pc|${esc(base.chemin)}">${esc(base.nom)}</button>` : ''];
    for (const s of reste) { cur = joindre(cur, s, true); parts.push(`<button data-fx-aller="pc|${esc(cur)}">${esc(s)}</button>`); }
    el.innerHTML = parts.filter(Boolean).join('<i>›</i>');
  } else {
    const l = (L.nas || []).find(x => x.id === F.lieu);
    const segs = F.chemin ? F.chemin.split('/') : [];
    el.innerHTML = [`<span class="fx-c0">NAS</span>`, `<button data-fx-aller="${esc(F.lieu)}|">${esc(l?.nom || F.lieu)}</button>`,
      ...segs.map((s, i) => `<button data-fx-aller="${esc(F.lieu)}|${esc(segs.slice(0, i + 1).join('/'))}">${esc(s)}</button>`)].join('<i>›</i>');
  }
  const b = el.lastElementChild; if (b) { b.classList.add('cur'); b.setAttribute('aria-current', 'location'); }
  el.scrollLeft = el.scrollWidth;
}

const TYPE = n => (/\.(pptx?|odp|key)$/i.test(n) ? 'diapos' : /\.(docx?|odt|rtf)$/i.test(n) ? 'doc' : /\.(xlsx?|ods|csv|tsv)$/i.test(n) ? 'tableur' : /\.pdf$/i.test(n) ? 'pdf' : /\.(png|jpe?g|gif|webp|svg|bmp|heic)$/i.test(n) ? 'image' : /\.(mp4|webm|mov|mkv|mp3|wav|ogg|m4a)$/i.test(n) ? 'media' : 'file');
function ligne(it, chemin) {
  const { esc, ic } = D;
  const icone = it.dossier ? 'folder' : (TYPE(it.nom) === 'image' ? 'image' : 'file');
  const sous = F.recherche ? `<small class="fx-ou">${esc(estPC() ? parentDe(chemin, true) : (parentDe(chemin, false) || '/'))}</small>` : '';
  return `<button class="fx-ligne${it.dossier ? ' dir' : ''}${F.sel === chemin ? ' on' : ''}" role="option" aria-selected="${F.sel === chemin}" data-fx-ligne="${esc(chemin)}" data-dir="${it.dossier ? 1 : 0}" title="${esc(it.nom)}">
    ${ic(icone)}<span class="fx-nom">${esc(it.nom)}${sous}</span><span class="fx-meta">${it.dossier ? '' : D.fmtTaille(it.taille || 0)}</span><span class="fx-date">${it.modifie ? D.ago(it.modifie) : ''}</span></button>`;
}
function dessinerListe() {
  const el = document.getElementById('fx-liste'); if (!el) return;
  const pc = estPC();
  if (F.recherche) {
    const r = F.recherche;
    el.innerHTML = `<div class="fx-info muted">${r.encours ? 'Recherche…' : `${r.resultats.length} résultat${r.resultats.length > 1 ? 's' : ''} pour « ${D.esc(F.q)} »${r.tronque ? ' (recherche arrêtée tôt : précise le nom)' : ''}`}</div>`
      + r.resultats.map(x => ligne(x, x.chemin)).join('');
    return;
  }
  const haut = pc ? (F.parent ? `<button class="fx-ligne dir fx-haut" data-fx-aller="pc|${D.esc(F.parent)}">${D.ic('back')}<span class="fx-nom">Dossier parent</span></button>` : '')
    : (F.chemin ? `<button class="fx-ligne dir fx-haut" data-fx-aller="${D.esc(F.lieu)}|${D.esc(parentDe(F.chemin, false))}">${D.ic('back')}<span class="fx-nom">Dossier parent</span></button>` : '');
  el.innerHTML = haut + (F.items.map(it => ligne(it, joindre(F.chemin, it.nom, pc))).join('') || '<p class="muted fx-pad">Dossier vide.</p>')
    + (F.info?.tronque ? '<p class="muted fx-pad">Liste coupée à 5 000 éléments.</p>' : '')
    + (F.info?.noms_seulement ? '<p class="muted fx-pad fx-petit">Ici, seulement les noms : le contenu ne s’ouvre pas dans Jacquard.</p>' : '');
}

async function chercher(texte) {
  F.q = texte.trim();
  if (!F.q) { F.recherche = null; return dessinerListe(); }
  const n = ++F.charge;
  F.recherche = { encours: true, resultats: [] }; dessinerListe();
  const r = await D.api(`/api/fichiers/chercher?lieu=${enc(F.lieu)}&chemin=${enc(F.chemin)}&q=${enc(F.q)}`).catch(e => ({ resultats: [], erreur: e.message }));
  if (n !== F.charge) return;
  if (r.erreur) D.toast(r.erreur, 'bad');
  // NAS : chemins relatifs au lieu ; PC : chemins complets.
  F.recherche = { resultats: r.resultats || [], tronque: r.tronque };
  dessinerListe();
}

function viderApercu() {
  const el = document.getElementById('fx-apercu'); if (!el) return;
  // Rien de choisi : le dossier lui-même (combien de fichiers, quelle taille), plutôt qu'une grande zone vide (04/12).
  const fichiers = F.items.filter(x => !x.dossier), dossiers = F.items.length - fichiers.length;
  const total = fichiers.reduce((s, x) => s + (x.taille || 0), 0);
  const nom = nomDe(F.chemin) || (F.lieux?.nas || []).find(l => l.id === F.lieu)?.nom || (estPC() ? 'PC' : F.lieu);
  const compte = [dossiers && `${dossiers} dossier${dossiers > 1 ? 's' : ''}`, fichiers.length && `${fichiers.length} fichier${fichiers.length > 1 ? 's' : ''} · ${D.fmtTaille(total)}`].filter(Boolean).join(' · ') || 'Dossier vide';
  el.innerHTML = `<div class="fx-resume">${D.ic('folder')}<strong title="${D.esc(F.chemin)}">${D.esc(nom)}</strong><span class="muted">${D.esc(compte)}</span><span class="muted">Clique sur un fichier pour voir son aperçu ici.</span></div>${dossierActions()}`;
  document.getElementById('fx')?.classList.remove('fx-voit');
}
function dossierActions() {
  const pc = F.lieux?.pc || {};
  const peutOuvrir = pc.en_ligne && pc.capable;
  return `<div class="fx-actions fx-dossier"><button class="btn sm" data-fx-act="ouvrir"${peutOuvrir ? '' : ' disabled title="L’appli Jacquard du PC n’est pas connectée"'} data-cible="dossier">${D.ic('monitor')}Ouvrir ce dossier sur le PC</button><button class="btn sm" data-fx-act="copier" data-cible="dossier">${D.ic('copy')}Copier le chemin</button></div>`;
}

async function montrer(chemin) {
  F.sel = chemin;
  for (const b of document.querySelectorAll('[data-fx-ligne]')) { const on = b.dataset.fxLigne === chemin; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
  const el = document.getElementById('fx-apercu'); if (!el) return;
  const { esc, ic } = D, nom = nomDe(chemin), url = brut(F.lieu, chemin);
  const it = (F.recherche?.resultats || []).find(x => x.chemin === chemin) || F.items.find(x => joindre(F.chemin, x.nom, estPC()) === chemin) || {};
  const pc = F.lieux?.pc || {}, peutOuvrir = pc.en_ligne && pc.capable;
  const nomsSeulement = !!F.info?.noms_seulement;
  el.innerHTML = `<header class="fx-ap-h">
      <button class="icon-btn fx-retour" data-fx-act="fermer" aria-label="Revenir à la liste">${ic('back')}</button>
      <div class="fx-ap-t"><strong title="${esc(nom)}">${esc(nom)}</strong><span class="muted">${it.taille != null ? D.fmtTaille(it.taille || 0) : ''}${it.modifie ? ` · modifié ${D.ago(it.modifie)}` : ''}</span></div></header>
    <div class="fx-actions">
      <button class="btn sm primary" data-fx-act="ouvrir"${peutOuvrir && !nomsSeulement ? '' : ` disabled title="${nomsSeulement ? 'Contenu fermé ici' : 'L’appli Jacquard du PC n’est pas connectée'}"`}>${ic('monitor')}Ouvrir sur le PC</button>
      ${nomsSeulement ? '' : `<a class="btn sm" href="${esc(url)}&telecharger=1" download="${esc(nom)}">${ic('download')}Télécharger</a>`}
      <button class="btn sm" data-fx-act="montrer"${peutOuvrir ? '' : ' disabled title="L’appli Jacquard du PC n’est pas connectée"'}>${ic('folder')}${pc.os === 'linux' ? 'Montrer dans le dossier' : 'Montrer dans l’Explorateur'}</button>
      <button class="btn sm" data-fx-act="copier">${ic('copy')}Copier le chemin</button>
      <button class="btn sm" data-fx-act="jacquard">${ic('chat')}En parler à Jacquard</button>
    </div>
    <div class="fx-ap-b" id="fx-ap-b">${nomsSeulement ? '<p class="muted">Ici, seulement les noms : le contenu ne s’ouvre pas dans Jacquard.</p>' : '<p class="muted">Chargement de l’aperçu…</p>'}</div>`;
  document.getElementById('fx')?.classList.add('fx-voit');
  const voulu = adresseFichiers(F.lieu, chemin); if (location.hash !== voulu) history.replaceState(null, '', voulu);
  if (nomsSeulement) return;
  const lieu = F.lieu;
  const html = await D.apercuFichier({ url, htmlUrl: url, nom }).catch(e => `<p class="muted">${esc(e.message)}</p>`);
  if (F.sel !== chemin || F.lieu !== lieu) return;
  const b = document.getElementById('fx-ap-b'); if (b) { b.innerHTML = html; D.icons?.(b); }
}

async function cheminPourPC(chemin, dossier) {
  if (estPC()) return { texte: chemin, autres: [] };
  const i = await D.api(`/api/fichiers/info?lieu=${enc(F.lieu)}&chemin=${enc(chemin)}`).catch(() => null);
  const c = i?.chemins_pc || F.info?.chemins_pc || {};
  const os = F.lieux?.pc?.os === 'linux' ? 'linux' : 'windows';
  const nasNom = (F.lieux?.nas || []).find(l => l.id === F.lieu)?.nom || F.lieu;
  return { texte: c[os] || c.windows || c.linux || `${nasNom}/${chemin}`, autres: [c.windows && ['Windows', c.windows], c.linux && ['Linux', c.linux]].filter(Boolean) };
}

async function clic(e) {
  const a = e.target.closest('[data-fx-aller]');
  if (a) { e.preventDefault(); const [lieu, ...r] = a.dataset.fxAller.split('|'); return aller(lieu, r.join('|'), { indice: true }); }
  const l = e.target.closest('[data-fx-ligne]');
  if (l) {
    e.preventDefault();
    if (l.dataset.dir === '1') return aller(F.lieu, l.dataset.fxLigne, { indice: true });
    if (F.recherche) { const ch = l.dataset.fxLigne; F.sel = ch; return montrer(ch); }
    return montrer(l.dataset.fxLigne);
  }
  const act = e.target.closest('[data-fx-act]');
  if (!act) return;
  e.preventDefault();
  const quoi = act.dataset.fxAct, surDossier = act.dataset.cible === 'dossier';
  const chemin = surDossier ? F.chemin : F.sel;
  if (quoi === 'fermer') { document.getElementById('fx')?.classList.remove('fx-voit'); F.sel = null; history.replaceState(null, '', adresseFichiers(F.lieu, F.chemin)); return; }
  if (quoi === 'ouvrir' || quoi === 'montrer') {
    act.disabled = true;
    // « Montrer » (04/12) : l'Explorateur Windows (ou le gestionnaire de fichiers sous Linux) sur le dossier, fichier sélectionné.
    try { const r = await D.api('/api/fichiers/ouvrir-pc', { method: 'POST', body: { lieu: F.lieu, chemin, montrer: quoi === 'montrer' } }); D.toast(quoi === 'montrer' ? `Montré sur le PC : ${nomDe(r.ouvert)}` : `Ouvert sur le PC : ${nomDe(r.ouvert)}`); }
    catch (err) { D.toast(err.message, 'bad'); }
    act.disabled = false; return;
  }
  if (quoi === 'copier') {
    const c = await cheminPourPC(chemin, surDossier);
    try { await navigator.clipboard.writeText(c.texte); D.toast(`Chemin copié : ${c.texte}`); } catch { D.toast(c.texte); }
    return;
  }
  if (quoi === 'jacquard') {
    const c = await cheminPourPC(chemin);
    D.parler?.(`À propos de \`${c.texte}\` : `);
  }
}

// ---------- Déplacer de vrais fichiers (01/12 soir, demande de l’utilisateur : « glisser de vrais fichiers d'un dossier à un
// autre comme dans Windows ») ----------
// Souris : on glisse une ligne (après 6 px) sur un dossier de la liste, sur « Dossier parent », sur un morceau du chemin
// en haut ou sur un emplacement à gauche. Doigt : appui long (450 ms), puis glisser. Au lâcher, le serveur déplace
// (jamais d'écrasement, zones protégées refusées) et une barre « Annuler » remet le fichier où il était.
const CIBLE = '[data-fx-ligne][data-dir="1"], [data-fx-aller]';
function cibleDe(el, src) {
  const c = el?.closest?.(CIBLE); if (!c) return null;
  let lieu, chemin;
  if (c.dataset.fxLigne != null) { lieu = F.lieu; chemin = c.dataset.fxLigne; }
  else { const [l, ...r] = c.dataset.fxAller.split('|'); lieu = l; chemin = r.join('|'); }
  if (lieu === F.lieu && chemin === src) return null;                                   // sur lui-même
  if ((lieu === 'pc') !== estPC()) return null;                                        // pas entre NAS et PC
  if (lieu === F.lieu && (chemin === parentDe(src, estPC()) || (!estPC() && chemin === '' && !src.includes('/')))) return null; // déjà là
  return { el: c, lieu, chemin };
}
export function installerGlisserFichiers(fx) {
  if (!fx || fx.dataset.glisserFichiers) return; fx.dataset.glisserFichiers = '1';
  let g = null;
  const nettoyer = () => { g?.fantome?.remove(); g?.cible?.el.classList.remove('fx-cible'); g?.b.classList.remove('fx-glisse'); fx.classList.remove('fx-tri'); clearTimeout(g?.t); g = null; };
  const demarrer = e => {
    if (!g || g.actif) return;
    g.actif = true; g.b.classList.add('fx-glisse'); fx.classList.add('fx-tri');
    const f = document.createElement('div'); f.className = 'fx-fantome'; f.textContent = nomDe(g.src); document.body.append(f); g.fantome = f;
    try { navigator.vibrate?.(15); } catch {}
    bouger(e);
  };
  const bouger = e => {
    if (!g?.fantome) return;
    g.fantome.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
    const sous = document.elementFromPoint(e.clientX, e.clientY);
    const c = cibleDe(sous, g.src);
    if (c?.el !== g.cible?.el) { g.cible?.el.classList.remove('fx-cible'); g.cible = c; c?.el.classList.add('fx-cible'); }
    g.fantome.classList.toggle('ok', !!c);
  };
  fx.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const b = e.target.closest('#fx-liste [data-fx-ligne]'); if (!b || b.classList.contains('fx-haut')) return;
    if (F.info?.noms_seulement) return;
    g = { b, src: b.dataset.fxLigne, x0: e.clientX, y0: e.clientY, id: e.pointerId, souris: e.pointerType === 'mouse', actif: false };
    g.t = setTimeout(() => demarrer(e), 450);
  });
  fx.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    const d = Math.hypot(e.clientX - g.x0, e.clientY - g.y0);
    if (!g.actif) { if (g.souris && d > 6) demarrer(e); else if (!g.souris && d > 10) { nettoyer(); return; } if (!g?.actif) return; }
    e.preventDefault(); bouger(e);
  });
  fx.addEventListener('pointerup', async e => {
    if (!g || e.pointerId !== g.id) return;
    const { actif, cible, src } = g; nettoyer();
    if (!actif) return;
    fx._ignorerClic = Date.now();
    if (cible) await deplacerVers(src, cible.lieu, cible.chemin);
  });
  fx.addEventListener('pointercancel', nettoyer);
  fx.addEventListener('contextmenu', e => { if (g) e.preventDefault(); });
  fx.addEventListener('touchmove', e => { if (g?.actif) e.preventDefault(); }, { passive: false });
  fx.addEventListener('click', e => { if (fx._ignorerClic && Date.now() - fx._ignorerClic < 400 && e.target.closest('#fx-liste, #fx-chemin')) { e.stopPropagation(); e.preventDefault(); } }, true);
}
async function deplacerVers(src, versLieu, vers) {
  const lieu = F.lieu;
  let r;
  try { r = await D.api('/api/fichiers/deplacer', { method: 'POST', body: { lieu, chemin: src, vers_lieu: versLieu, vers } }); }
  catch (e) { D.toast(e.message, 'bad'); return; }
  if (F.sel === src) F.sel = null;
  await aller(F.lieu, F.chemin, { indice: true });
  barreAnnuler(`« ${nomDe(src)} » déplacé dans ${nomDe(vers) || nomLieu(versLieu)}`, r.retour);
}
const nomLieu = id => (F.lieux?.nas || []).find(l => l.id === id)?.nom || (id === 'pc' ? 'le PC' : id);
function barreAnnuler(texte, retour) {
  const fx = document.getElementById('fx'); if (!fx) return;
  fx.querySelector('.fx-annuler')?.remove();
  const b = document.createElement('div'); b.className = 'fx-annuler'; b.setAttribute('role', 'status');
  b.innerHTML = `<span></span>${retour ? '<button class="btn sm">Annuler</button>' : ''}`;
  b.firstChild.textContent = texte;
  fx.append(b);
  const t = setTimeout(() => b.remove(), 12000);
  b.querySelector('button')?.addEventListener('click', async () => {
    clearTimeout(t); b.remove();
    try { await D.api('/api/fichiers/deplacer', { method: 'POST', body: retour }); D.toast('Remis à sa place'); }
    catch (e) { D.toast(e.message, 'bad'); }
    await aller(F.lieu, F.chemin, { indice: true });
  });
}

