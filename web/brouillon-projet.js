// Panneau « Brouillon » d'un gros projet (01/12/2026, porté de l'essai validé par l’utilisateur : brouillon-integration/brouillon-essai.html).
// Il prend la place du flux « Activité » dans la colonne de droite (colonne fixe, élargie) quand l’utilisateur ouvre le brouillon
// du fil (carte cliquable dans le chat, ou ligne « Brouillon du fil » en haut du panneau). Onglets :
//   Plan          liste numérotée : état en un clic, double-clic pour écrire, glisser par la poignée, commentaires ;
//   Carte mentale arbre des blocs ;
//   Blocs         toile : blocs déplaçables, flèches de dépendance, « Relier deux blocs », « Ranger » ;
//   Dessin        tableau blanc Excalidraw 0.17.6 servi par Jacquard (aucun CDN) : « Jacquard pose le brouillon », dessin gardé
//                 avec le fil, « Envoyer le dessin à Jacquard » = image PNG jointe à un message ;
//   brouillon.md  le texte brut.
// « Faire relire » = message à l'agent avec les retouches depuis sa dernière lecture ; « Valider » = le brouillon devient le
// plan du fil (ordre des dépendances, server/brouillon.mjs › valider). Le format est dans web/brouillon-format.js (partagé).
import { ETATS, NOM_ETAT, lireMd, ecrireMd, differences, numeros, parentDe, normaliserNiveaux, resume } from '/brouillon-format.js';

let X = null;   // { S(), api, toast, envoyer(texte, fichiers), renderRight(), redessinerConv(), ouvrirTiroir(), fermerTiroir(), tiroir() }
const LS_VUE = 'jacquard.brouillon.vue';
const B = { tid: null, ouvert: false, br: null, lu: null, version: null, vue: lireVue(), sel: null, comm: null, modeLien: false, source: null, sauveT: null, envoi: null, monte: null };
const INFO = new Map();   // fil → { existe, titre, resume, agent_le } : carte du chat et ligne du panneau
function lireVue() { try { return localStorage.getItem(LS_VUE) || 'plan'; } catch { return 'plan'; } }

export function installerBrouillon(ctx) {
  X = ctx;
  document.addEventListener('click', e => {
    const o = e.target.closest?.('[data-brouillon-ouvrir]');
    if (o) { e.preventDefault(); ouvrirBrouillon(o.dataset.brouillonOuvrir); }
  });
}

// ---------- Infos pour la carte du chat ----------
export const infoBrouillon = tid => INFO.get(tid) || null;
export async function chargerInfo(tid) {
  if (!tid || !X) return null;
  try {
    const e = await X.api(`/api/fils/${encodeURIComponent(tid)}/brouillon`);
    const i = e.existe ? { existe: true, titre: e.brouillon.titre, resume: e.resume, agent_le: e.meta?.agent_le || e.meta?.cree_le || null, chg: e.changements?.length || 0 } : { existe: false };
    const avant = JSON.stringify(INFO.get(tid) || null);
    INFO.set(tid, i);
    if (avant !== JSON.stringify(i)) X.redessinerConv();
    if (B.ouvert && B.tid === tid && !B.br) appliquerEtat(e);
    return i;
  } catch { return null; }
}
const ICO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="4" width="7" height="6" rx="1.5"/><rect x="8.5" y="14" width="7" height="6" rx="1.5"/><path d="M6.5 10v2h11v-2M12 12v2"/></svg>';
const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Carte cliquable du chat (HTML) : ouvre le panneau Brouillon du fil. '' s'il n'y a pas de brouillon. */
export function carteHtml(tid) {
  const i = INFO.get(tid);
  if (!i?.existe) return '';
  return `<button type="button" class="bro-lien" data-brouillon-ouvrir="${escH(tid)}" aria-label="Ouvrir le brouillon : ${escH(i.titre)}"><span class="bro-lien-i">${ICO}</span><span class="bro-lien-t"><b>${escH(i.titre)}</b><small>brouillon.md · ${escH(i.resume)}</small></span><span class="bro-lien-o">Ouvrir</span></button>`;
}
/** Ligne « Brouillon du fil » en haut du panneau d'activité (accès sans remonter le fil). */
export function ligneHtml(tid) {
  const i = INFO.get(tid);
  if (!i?.existe) return '';
  return `<button type="button" class="bro-ligne" data-brouillon-ouvrir="${escH(tid)}">${ICO}<span>Brouillon du fil</span><small>${escH(i.resume)}</small></button>`;
}

// ---------- Ouverture ----------
export const brouillonOuvert = () => !!(B.ouvert && X?.S().thread && X.S().thread.id === B.tid);
export function ouvrirBrouillon(tid) {
  if (!tid) return;
  if (B.tid !== tid) { demonterDessin(); B.br = null; B.sel = null; B.comm = null; }
  B.tid = tid; B.ouvert = true;
  document.body.classList.add('bro-ouvert');
  if (X.tiroir()) X.ouvrirTiroir(); else document.body.classList.remove('no-right');
  X.renderRight();
  recharger();
}
export function fermerBrouillon() {
  sauverMaintenant();
  demonterDessin();
  B.ouvert = false; B.monte = null;
  document.body.classList.remove('bro-ouvert');
  const t = document.querySelector('#right .right-titre'); if (t) t.textContent = 'Activité';
  X.renderRight();
}
/** Rendu du panneau (appelé par renderRight) : le squelette n'est posé qu'une fois par fil (Excalidraw et la saisie
 *  restent en place aux rafraîchissements du panneau). */
export function rendreBrouillon(body) {
  if (!brouillonOuvert()) return false;
  const t = document.querySelector('#right .right-titre'); if (t) t.textContent = 'Brouillon';
  if (B.monte === B.tid && body.querySelector('.bro')) return true;
  demonterDessin();
  B.monte = B.tid;
  body.innerHTML = '';
  body.append(squelette());
  if (B.br) toutRendre(); else $('vue').replaceChildren(el('div', { class: 'bro-vide', text: 'Chargement du brouillon…' }));
  return true;
}
/** Fil changé : le panneau Brouillon d'un autre fil se referme. */
export function surChangementFil(tid) { if (B.ouvert && B.tid !== tid) { demonterDessin(); B.ouvert = false; B.monte = null; document.body.classList.remove('bro-ouvert'); } }

/** Événement « brouillon » du flux direct (écriture de l'agent ou d'un autre onglet). */
export function surEvBrouillon(ev) {
  if (!ev?.thread_id) return;
  INFO.set(ev.thread_id, { existe: true, titre: ev.titre, resume: ev.resume, agent_le: ev.meta?.agent_le || ev.meta?.cree_le || null });
  X.redessinerConv();
  if (!B.ouvert || B.tid !== ev.thread_id || ev.version === B.version) return;
  // Notre propre enregistrement en vol : l'événement est son écho.
  if (ev.par === 'proprio' && (B.envoi || B.sauveT)) return;
  // Jacquard a réécrit pendant une retouche pas encore enregistrée : l'enregistrement échouera (version) et rechargera.
  if (B.sauveT) { sauverMaintenant(); return; }
  recharger(ev.par === 'agent' ? 'Jacquard a mis le brouillon à jour.' : '');
}

async function recharger(note = '') {
  const tid = B.tid;
  try {
    const e = await X.api(`/api/fils/${encodeURIComponent(tid)}/brouillon`);
    if (B.tid !== tid) return;
    appliquerEtat(e);
    if (note) X.toast(note);
  } catch (err) { if (B.tid === tid) { const v = $('vue'); if (v) v.replaceChildren(el('div', { class: 'bro-vide', text: err.message })); } }
}
function appliquerEtat(e) {
  if (!e?.existe) {
    B.br = null;
    const v = $('vue'); if (v) v.replaceChildren(el('div', { class: 'bro-vide', text: 'Pas encore de brouillon dans ce fil. Pour un gros projet, Jacquard en propose un (outil « brouillon »).' }));
    return;
  }
  clearTimeout(B.sauveT); B.sauveT = null;
  B.br = e.brouillon; B.version = e.version; B.lu = e.lu != null ? lireMd(e.lu) : null;
  INFO.set(B.tid, { existe: true, titre: e.brouillon.titre, resume: e.resume, agent_le: e.meta?.agent_le || e.meta?.cree_le || null });
  if (B.sel && !bloc(B.sel)) B.sel = null;
  if (document.querySelector('#right .bro')) {
    if (B.vue === 'dessin' && EXC.api) { rendreEntete(); rendreChangements(); } else toutRendre();
  }
}

// ---------- Sauvegarde (PUT avec garde-fou de version) ----------
function modifie() {
  rendreChangements();
  clearTimeout(B.sauveT);
  B.sauveT = setTimeout(sauverMaintenant, 700);
}
async function sauverMaintenant() {
  if (!B.sauveT || !B.br) return B.envoi;
  clearTimeout(B.sauveT); B.sauveT = null;
  const tid = B.tid, md = ecrireMd(B.br);
  B.envoi = (async () => {
    try {
      const r = await X.api(`/api/fils/${encodeURIComponent(tid)}/brouillon`, { method: 'PUT', body: { md, version: B.version } });
      if (B.tid === tid) { B.version = r.version; INFO.set(tid, { ...(INFO.get(tid) || {}), existe: true, titre: r.brouillon.titre, resume: r.resume }); X.redessinerConv(); }
    } catch (err) {
      if (err.status === 409 && err.data?.etat && B.tid === tid) { appliquerEtat(err.data.etat); X.toast('Jacquard a modifié le brouillon entre-temps : rechargé (ta dernière retouche est à refaire).', 'warn'); }
      else X.toast(`Brouillon non enregistré : ${err.message}`, 'bad');
    }
  })();
  await B.envoi; B.envoi = null;
}

// ---------- Petits outils DOM ----------
const $ = id => document.getElementById('bro-' + id);
function el(tag, attrs, ...enfants) {
  const n = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? '' : v);
  }
  for (const e of enfants) if (e != null) n.append(e);
  return n;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function sv(tag, attrs, texte) { const n = document.createElementNS(SVGNS, tag); if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); if (texte != null) n.textContent = texte; return n; }
const ICONES = {
  comm: '<path d="M3 4h10v7H7l-3 3v-3H3z"/>', plus: '<path d="M8 3v10M3 8h10"/>', sup: '<path d="M4 4l8 8M12 4l-8 8"/>',
  haut: '<path d="M8 12V4M4.5 7.5L8 4l3.5 3.5"/>', bas: '<path d="M8 4v8M4.5 8.5L8 12l3.5-3.5"/>',
  droite: '<path d="M3 8h9M9 5l3 3-3 3"/>', gauche: '<path d="M13 8H4M7 5L4 8l3 3"/>',
};
function ic(nom, titre, fn) {
  const b = el('button', { class: 'bro-ic', title: titre, 'aria-label': titre, type: 'button' });
  b.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONES[nom] + '</svg>';
  b.addEventListener('click', e => { e.stopPropagation(); fn(); }); return b;
}
const btn = (texte, fn, cls = '') => el('button', { class: 'btn sm ' + cls, type: 'button', text: texte, onclick: fn });
// Couleurs = variables CSS de Jacquard (thème courant).
function couleurs() {
  const s = getComputedStyle(document.documentElement), g = n => s.getPropertyValue(n).trim();
  return { decide: g('--o-ok'), trancher: g('--o-attn'), idee: g('--o-muted'), encre: g('--o-text'), surf: g('--o-surface'), fond: g('--o-bg'), ligne: g('--o-line-2'), accent: g('--o-accent'), accentInk: g('--o-on-accent'), lien: g('--o-accent-hi') };
}
const couper = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const bloc = id => B.br?.blocs.find(b => b.id === id);
const nomDe = id => bloc(id)?.titre || id;
let compteurId = 0;
function nid() { compteurId++; let id; do id = 'b' + Date.now().toString(36).slice(-4) + compteurId++; while (bloc(id)); return id; }
const finSousArbre = i => { const bl = B.br.blocs; let j = i + 1; while (j < bl.length && bl[j].niveau > bl[i].niveau) j++; return j; };

// ---------- Squelette ----------
const ONGLETS = [['plan', 'Plan'], ['carte', 'Carte mentale'], ['blocs', 'Blocs'], ['dessin', 'Dessin'], ['texte', 'brouillon.md']];
function squelette() {
  const onglets = el('div', { class: 'bro-onglets', role: 'tablist' }, ...ONGLETS.map(([k, t]) => el('button', { class: 'bro-onglet', role: 'tab', type: 'button', 'data-vue': k, text: t, onclick: () => { if (B.vue === k) return; sauverMaintenant(); B.vue = k; B.modeLien = false; B.source = null; try { localStorage.setItem(LS_VUE, k); } catch {} rendreVue(); } })));
  return el('div', { class: 'bro', 'data-tid': B.tid },
    el('div', { class: 'bro-barre' },
      el('button', { class: 'btn sm ghost', type: 'button', text: '← Activité', title: 'Revenir au panneau d’activité', onclick: () => fermerBrouillon() }),
      el('button', { class: 'btn sm ghost bro-tel', type: 'button', text: 'Fil', title: 'Revenir au fil', onclick: () => X.fermerTiroir() }),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn sm', type: 'button', id: 'bro-relire', text: 'Faire relire', title: 'Envoyer tes retouches à Jacquard', onclick: () => relire() }),
      el('button', { class: 'btn sm primary', type: 'button', id: 'bro-valider', text: 'Valider', title: 'Le brouillon devient le plan du fil', onclick: () => valider() })),
    el('div', { class: 'bro-entete' }, el('h2', { class: 'bro-titre', id: 'bro-titre' }), el('div', { class: 'bro-but', id: 'bro-but' })),
    el('details', { class: 'bro-chg', id: 'bro-chg' }, el('summary', { id: 'bro-chg-r' }), el('ul', { id: 'bro-chg-l' })),
    onglets,
    el('div', { class: 'bro-legende' },
      el('span', null, el('i', { class: 'bro-pt e-decide' }), 'décidé'), el('span', null, el('i', { class: 'bro-pt e-trancher' }), 'à trancher'), el('span', null, el('i', { class: 'bro-pt e-idee' }), 'idée'),
      el('div', { class: 'bro-outils', id: 'bro-outils' })),
    el('div', { class: 'bro-vue', id: 'bro-vue' }));
}
function rendreEntete() {
  if (!B.br) return;
  $('titre').textContent = B.br.titre; $('but').textContent = B.br.but ? 'But : ' + B.br.but : '';
  document.querySelectorAll('#right .bro-onglet').forEach(o => o.setAttribute('aria-selected', String(o.dataset.vue === B.vue)));
}
function changements() { return B.lu ? differences(B.lu, B.br) : []; }
function rendreChangements() {
  const r = $('chg-r'), ul = $('chg-l'); if (!r || !B.br) return;
  const chg = changements();
  r.replaceChildren('Ce que Jacquard verra : ', el('b', { text: String(chg.length) }), ` retouche${chg.length > 1 ? 's' : ''} depuis sa dernière lecture`);
  ul.replaceChildren(...(chg.length ? chg.slice(0, 60).map(c => el('li', { text: c })) : [el('li', { text: 'Rien de nouveau.' })]));
  const rl = $('relire'); if (rl) rl.textContent = chg.length ? `Faire relire (${chg.length})` : 'Faire relire';
}
function outils(...b) { $('outils').replaceChildren(...b.filter(Boolean)); }
function rendreVue() {
  const v = $('vue'); if (!v || !B.br) return;
  rendreEntete();
  if (B.vue !== 'dessin') demonterDessin();
  ({ plan: vuePlan, carte: vueCarte, blocs: vueBlocs, texte: vueTexte, dessin: vueDessin }[B.vue] || vuePlan)(v);
}
function toutRendre() { rendreEntete(); rendreChangements(); rendreVue(); }

// ---------- Actions sur les blocs ----------
function changerEtat(b) { b.etat = ETATS[(ETATS.indexOf(b.etat) + 1) % 3]; modifie(); rendreVue(); }
function supprimer(id) {
  const i = B.br.blocs.findIndex(b => b.id === id); if (i < 0) return; const j = finSousArbre(i);
  const partis = new Set(B.br.blocs.slice(i, j).map(b => b.id)); B.br.blocs.splice(i, j - i);
  for (const b of B.br.blocs) b.depend = b.depend.filter(d => !partis.has(d));
  if (partis.has(B.sel)) B.sel = null; normaliserNiveaux(B.br.blocs); modifie(); rendreVue();
}
function ajouter(apresId, enfant) {
  const nb = { id: nid(), titre: 'Nouveau bloc', niveau: 2, etat: 'idee', pourquoi: '', depend: [], commentaires: [] };
  if (apresId) {
    const i = B.br.blocs.findIndex(b => b.id === apresId), ref = B.br.blocs[i];
    nb.niveau = enfant ? Math.min(4, ref.niveau + 1) : ref.niveau; const pos = enfant ? i + 1 : finSousArbre(i);
    if (Number.isFinite(ref.x)) { nb.x = ref.x + (enfant ? 30 : 0); nb.y = ref.y + 140; }
    B.br.blocs.splice(pos, 0, nb);
  } else B.br.blocs.push(nb);
  normaliserNiveaux(B.br.blocs); B.sel = nb.id; modifie(); rendreVue();
  setTimeout(() => { const t = document.querySelector(`#right .bro-ligne-b[data-id="${nb.id}"] .bro-tb`); if (t && B.vue === 'plan') editer(t, nb, 'titre'); else { const it = $('insp-titre'); if (it) { it.focus(); it.select(); } } }, 0);
}
function deplacer(id, versIndex) {
  const bl = B.br.blocs, i = bl.findIndex(b => b.id === id); if (i < 0) return; const j = finSousArbre(i);
  if (versIndex > i && versIndex < j) return;
  const morceau = bl.splice(i, j - i), cible = versIndex > i ? versIndex - morceau.length : versIndex;
  bl.splice(cible, 0, ...morceau); normaliserNiveaux(bl); modifie(); rendreVue();
}
function monter(id, sens) {
  const bl = B.br.blocs, i = bl.findIndex(b => b.id === id);
  if (sens < 0) { let k = i - 1; while (k >= 0 && bl[k].niveau > bl[i].niveau) k--; if (k >= 0) deplacer(id, k); }
  else { const j = finSousArbre(i); if (j >= bl.length) return; deplacer(id, finSousArbre(j)); }
}
function decaler(id, d) {
  const bl = B.br.blocs, i = bl.findIndex(b => b.id === id), j = finSousArbre(i);
  const prev = i > 0 ? bl[i - 1].niveau : 1, nv = Math.max(2, Math.min(4, bl[i].niveau + d, prev + 1)), delta = nv - bl[i].niveau;
  if (!delta) return;
  for (let k = i; k < j; k++) bl[k].niveau = Math.max(2, Math.min(4, bl[k].niveau + delta));
  normaliserNiveaux(bl); modifie(); rendreVue();
}
function commenter(b, texte) { texte = String(texte || '').trim(); if (!texte) return; b.commentaires.push({ de: 'moi', texte }); modifie(); rendreVue(); }
function editer(noeud, b, champ) {
  noeud.contentEditable = 'true'; noeud.focus();
  const r = document.createRange(); r.selectNodeContents(noeud); const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  noeud.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); noeud.blur(); } if (e.key === 'Escape') { e.preventDefault(); noeud.textContent = b[champ]; noeud.blur(); } });
  noeud.addEventListener('blur', () => { noeud.contentEditable = 'false'; const v = noeud.textContent.replace(/\s+/g, ' ').trim(); if (v !== b[champ] && (v || champ === 'pourquoi')) { b[champ] = v; modifie(); } rendreVue(); }, { once: true });
}
const comms = b => b.commentaires.map(c => el('div', { class: 'bro-comm' + (c.de === 'jacquard' ? ' jacquard' : ''), text: (c.de === 'jacquard' ? 'Jacquard : ' : '') + c.texte }));

// ---------- Plan ----------
let glisse = null;
function vuePlan(v) {
  outils(btn('Ajouter un bloc', () => { const d = B.br.blocs.filter(b => b.niveau === 2).slice(-1)[0]; ajouter(d ? d.id : null, false); }));
  const num = numeros(B.br), etroit = v.clientWidth < 420, ol = el('ol', { class: 'bro-plan' });
  B.br.blocs.forEach((b, i) => {
    const li = el('li', { class: 'bro-ligne-b e-' + b.etat + (B.sel === b.id ? ' sel' : ''), 'data-id': b.id, draggable: 'true', style: `margin-left:${(b.niveau - 2) * (etroit ? 12 : 22)}px` });
    li.addEventListener('click', () => { if (B.sel !== b.id) { B.sel = b.id; vuePlan($('vue')); } });
    li.addEventListener('dragstart', e => { glisse = b.id; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', b.id); } catch {} });
    li.addEventListener('dragend', () => { glisse = null; document.querySelectorAll('#right .drop-avant,#right .drop-apres').forEach(n => n.classList.remove('drop-avant', 'drop-apres')); });
    li.addEventListener('dragover', e => { if (!glisse || glisse === b.id) return; e.preventDefault(); const r = li.getBoundingClientRect(), av = e.clientY < r.top + r.height / 2; li.classList.toggle('drop-avant', av); li.classList.toggle('drop-apres', !av); });
    li.addEventListener('dragleave', () => li.classList.remove('drop-avant', 'drop-apres'));
    li.addEventListener('drop', e => { e.preventDefault(); if (!glisse) return; const r = li.getBoundingClientRect(), av = e.clientY < r.top + r.height / 2, id = glisse; glisse = null; deplacer(id, av ? i : finSousArbre(i)); });
    const titre = el('span', { class: 'bro-tb', text: b.titre }); titre.addEventListener('dblclick', e => { e.stopPropagation(); editer(titre, b, 'titre'); });
    const pq = el('span', { class: 'bro-pq', text: b.pourquoi }); pq.addEventListener('dblclick', e => { e.stopPropagation(); editer(pq, b, 'pourquoi'); });
    const meta = el('div', { class: 'bro-meta' }, el('button', { class: 'bro-etat', type: 'button', title: 'Changer l’état', text: NOM_ETAT[b.etat], onclick: e => { e.stopPropagation(); changerEtat(b); } }));
    if (b.depend.length) meta.append(el('span', { class: 'bro-dep', text: 'après ' + b.depend.map(d => (num[d] ? num[d] + ' ' : '') + nomDe(d)).join(', ') }));
    const corps = el('div', { class: 'bro-corps' }, titre, pq, meta);
    if (b.commentaires.length) corps.append(el('div', { class: 'bro-comms' }, ...comms(b)));
    if (B.comm === b.id) {
      const inp = el('input', { type: 'text', placeholder: 'Ton commentaire pour Jacquard', 'aria-label': 'Commentaire' });
      const ok = () => { B.comm = null; commenter(b, inp.value); };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') { B.comm = null; rendreVue(); } });
      corps.append(el('div', { class: 'bro-saisie' }, inp, el('button', { class: 'btn sm', type: 'button', text: 'Ajouter', onclick: e => { e.stopPropagation(); ok(); } })));
      setTimeout(() => inp.focus(), 0);
    }
    const actions = el('div', { class: 'bro-actions' },
      ic('comm', 'Commenter', () => { B.comm = b.id; rendreVue(); }), ic('plus', 'Ajouter un sous-bloc', () => ajouter(b.id, true)),
      ic('haut', 'Monter', () => monter(b.id, -1)), ic('bas', 'Descendre', () => monter(b.id, 1)),
      ic('gauche', 'Remonter d’un niveau', () => decaler(b.id, -1)), ic('droite', 'Descendre d’un niveau', () => decaler(b.id, 1)),
      ic('sup', 'Supprimer', () => supprimer(b.id)));
    li.append(el('span', { class: 'bro-poignee', title: 'Glisser pour déplacer', text: '⋮⋮' }), el('span', { class: 'bro-num', text: num[b.id] }), corps, actions);
    ol.append(li);
  });
  v.replaceChildren(ol, el('p', { class: 'bro-aide', text: 'Clic sur l’état pour le changer, double-clic pour écrire. Glisse une ligne par sa poignée : ses sous-blocs suivent.' }));
}

// ---------- Inspecteur (Carte mentale, Blocs) ----------
function inspecteur() {
  const b = B.sel && bloc(B.sel);
  if (!b) return el('div', { class: 'bro-insp bro-aide', text: 'Clique un bloc pour le modifier ici.' + (B.vue === 'blocs' ? ' Double-clic sur la toile : nouveau bloc.' : '') });
  const t = el('input', { type: 'text', id: 'bro-insp-titre', value: b.titre, 'aria-label': 'Titre' });
  t.addEventListener('change', () => { if (t.value.trim()) { b.titre = t.value.trim(); modifie(); rendreVue(); } });
  const p = el('textarea', { 'aria-label': 'Pourquoi', placeholder: 'Pourquoi ce bloc existe' }); p.value = b.pourquoi;
  p.addEventListener('change', () => { b.pourquoi = p.value.trim(); modifie(); rendreVue(); });
  const etats = el('div', { class: 'bro-rang' }, ...ETATS.map(e => el('button', { class: 'bro-opt', type: 'button', 'aria-pressed': String(b.etat === e), text: NOM_ETAT[e], onclick: () => { b.etat = e; modifie(); rendreVue(); } })));
  const deps = el('div', { class: 'bro-rang' }, el('span', { class: 'bro-aide', text: 'Après :' }));
  for (const d of b.depend) deps.append(el('span', { class: 'bro-depc' }, nomDe(d), el('button', { type: 'button', 'aria-label': 'Retirer le lien', text: '×', onclick: () => { b.depend = b.depend.filter(x => x !== d); modifie(); rendreVue(); } })));
  const choix = el('select', { 'aria-label': 'Ajouter un lien' }, el('option', { value: '', text: '+ lien depuis…' }), ...B.br.blocs.filter(x => x.id !== b.id && !b.depend.includes(x.id)).map(x => el('option', { value: x.id, text: x.titre })));
  choix.addEventListener('change', () => { if (choix.value) { b.depend.push(choix.value); modifie(); rendreVue(); } }); deps.append(choix);
  const c = el('input', { type: 'text', placeholder: 'Commentaire pour Jacquard, puis Entrée', 'aria-label': 'Commentaire' });
  c.addEventListener('keydown', e => { if (e.key === 'Enter') commenter(b, c.value); });
  return el('div', { class: 'bro-insp' }, t, p, etats, deps, ...comms(b), c,
    el('div', { class: 'bro-rang' }, btn('Ajouter un sous-bloc', () => ajouter(b.id, true)), btn('Supprimer', () => supprimer(b.id), 'ghost')));
}

// ---------- Carte mentale ----------
function arbre() {
  const racine = { b: null, niveau: 1, enfants: [] }, pile = [racine];
  for (const b of B.br.blocs) { const n = { b, niveau: b.niveau, enfants: [] }; while (pile.length > 1 && pile[pile.length - 1].niveau >= b.niveau) pile.pop(); pile[pile.length - 1].enfants.push(n); pile.push(n); }
  return racine;
}
function vueCarte(v) {
  outils(btn('Ajouter un bloc', () => ajouter(null, false)));
  const rac = arbre(); let curseur = 30, prof = 0;
  const etroit = v.clientWidth < 560, PY = 46, PX = etroit ? 170 : 220;
  (function placer(n, p) { prof = Math.max(prof, p); n.x = 20 + p * PX; if (!n.enfants.length) { n.y = curseur; curseur += PY; } else { n.enfants.forEach(c => placer(c, p + 1)); n.y = (n.enfants[0].y + n.enfants[n.enfants.length - 1].y) / 2; } })(rac, 0);
  const H = Math.max(curseur + 10, 120), W = 20 + prof * PX + 220;
  const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Carte mentale du brouillon' });
  const C = couleurs(), gL = sv('g'), gN = sv('g'); svg.append(gL, gN);
  (function dessiner(n) {
    const maxW = Math.min(200, PX - 24), nc = Math.floor((maxW - 24) / 7);
    const lab = n.b ? couper(n.b.titre, nc) : couper(B.br.titre, nc - 2);
    const w = Math.min(maxW, Math.max(70, lab.length * (n.b ? 7 : 7.6) + 24)), h = 30;
    for (const c of n.enfants) { const x1 = n.x + w, y1 = n.y, x2 = c.x, y2 = c.y; gL.append(sv('path', { d: `M${x1} ${y1} C${x1 + 40} ${y1} ${x2 - 40} ${y2} ${x2} ${y2}`, fill: 'none', stroke: C.ligne, 'stroke-width': 1.5 })); }
    const g = sv('g', { class: 'bro-noeud', tabindex: n.b ? 0 : null }), col = n.b ? C[n.b.etat] : C.accent;
    g.append(sv('rect', { x: n.x, y: n.y - h / 2, width: w, height: h, rx: 15, fill: n.b ? C.surf : col, stroke: col, 'stroke-width': n.b && B.sel === n.b.id ? 3 : 1.5 }));
    g.append(sv('text', { x: n.x + w / 2, y: n.y + 4.5, 'text-anchor': 'middle', 'font-size': n.b ? 12.5 : 13.5, 'font-weight': n.b ? 500 : 600, fill: n.b ? C.encre : C.accentInk }, lab));
    if (n.b) {
      g.append(sv('title', null, n.b.titre + (n.b.pourquoi ? ' · ' + n.b.pourquoi : '')));
      if (n.b.commentaires.length) g.append(sv('circle', { cx: n.x + w, cy: n.y - h / 2 + 2, r: 4, fill: C.accent }));
      g.addEventListener('click', () => { B.sel = n.b.id; rendreVue(); });
      g.addEventListener('keydown', e => { if (e.key === 'Enter') { B.sel = n.b.id; rendreVue(); } });
    }
    gN.append(g); n.enfants.forEach(dessiner);
  })(rac);
  v.replaceChildren(el('div', { class: 'bro-toile bro-toile-carte' }, svg), inspecteur());
}

// ---------- Blocs (toile) ----------
function rangerAuto(forcer) {
  const prof = {};
  const calc = (b, vus) => {
    if (prof[b.id] != null) return prof[b.id]; if (vus.has(b.id)) return 0; vus.add(b.id); let p = 0;
    for (const d of b.depend) { const x = bloc(d); if (x) p = Math.max(p, calc(x, vus) + 1); }
    const par = parentDe(B.br, b.id); if (par && !b.depend.length) p = Math.max(p, calc(par, vus)); prof[b.id] = p; return p;
  };
  B.br.blocs.forEach(b => calc(b, new Set()));
  const lignes = {};
  for (const b of B.br.blocs) { if (!forcer && Number.isFinite(b.x)) continue; const c = prof[b.id]; lignes[c] = lignes[c] || 0; b.x = 30 + c * 260; b.y = 30 + lignes[c] * 130 + (b.niveau - 2) * 12; lignes[c]++; }
}
function vueBlocs(v) {
  if (B.br.blocs.some(b => !Number.isFinite(b.x))) rangerAuto(false);
  outils(btn(B.modeLien ? 'Clique la source, puis la cible' : 'Relier deux blocs', () => { B.modeLien = !B.modeLien; B.source = null; rendreVue(); }, B.modeLien ? 'primary' : ''),
    btn('Ranger', () => { rangerAuto(true); modifie(); rendreVue(); }), btn('Ajouter un bloc', () => ajouter(null, false)));
  const toile = el('div', { class: 'bro-toile' });
  const W = Math.max(900, ...B.br.blocs.map(b => (b.x || 0) + 260)), H = Math.max(480, ...B.br.blocs.map(b => (b.y || 0) + 160));
  const fond = el('div', { class: 'bro-fond', style: `width:${W}px;height:${H}px` });
  const fl = sv('svg', { class: 'bro-fleches', width: W, height: H }); fond.append(fl); toile.append(fond);
  const C = couleurs();
  const defs = sv('defs'), mk = sv('marker', { id: 'bro-pointe', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' });
  mk.append(sv('path', { d: 'M0 0L10 5L0 10z', fill: C.lien })); defs.append(mk);
  const cartes = {};
  function fleches() {
    fl.replaceChildren(defs);
    for (const b of B.br.blocs) {
      const cb = cartes[b.id]; if (!cb) continue; const par = parentDe(B.br, b.id);
      if (par && cartes[par.id]) fl.append(sv('path', { d: `M${par.x + 105} ${par.y + cartes[par.id].offsetHeight} L${b.x + 105} ${b.y}`, stroke: C.ligne, 'stroke-width': 1.4, 'stroke-dasharray': '3 4', fill: 'none' }));
      for (const d of b.depend) {
        const s = bloc(d); if (!s || !cartes[d]) continue; const sh = cartes[d].offsetHeight, th = cb.offsetHeight; let x1, y1, x2, y2;
        if (s.x + 210 <= b.x) { x1 = s.x + 210; y1 = s.y + sh / 2; x2 = b.x - 2; y2 = b.y + th / 2; }
        else if (b.x + 210 <= s.x) { x1 = s.x; y1 = s.y + sh / 2; x2 = b.x + 212; y2 = b.y + th / 2; }
        else if (s.y < b.y) { x1 = s.x + 105; y1 = s.y + sh; x2 = b.x + 105; y2 = b.y - 2; }
        else { x1 = s.x + 105; y1 = s.y; x2 = b.x + 105; y2 = b.y + th + 2; }
        const hz = Math.abs(x2 - x1) > Math.abs(y2 - y1);
        fl.append(sv('path', { d: hz ? `M${x1} ${y1} C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2} ${y2}` : `M${x1} ${y1} C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}`, stroke: C.lien, 'stroke-width': 1.6, fill: 'none', 'marker-end': 'url(#bro-pointe)' }));
      }
    }
  }
  for (const b of B.br.blocs) {
    const par = parentDe(B.br, b.id);
    const carte = el('div', { class: 'bro-bloc e-' + b.etat + (B.sel === b.id ? ' sel' : '') + (B.source === b.id ? ' source' : ''), style: `left:${b.x}px;top:${b.y}px`, tabindex: 0, 'data-id': b.id },
      par ? el('div', { class: 'bro-parent', text: 'dans ' + couper(par.titre, 28) }) : null, el('div', { class: 'bro-tb', text: b.titre }),
      b.pourquoi ? el('div', { class: 'bro-pq', text: couper(b.pourquoi, 90) }) : null,
      el('div', { class: 'bro-meta' }, el('button', { class: 'bro-etat', type: 'button', text: NOM_ETAT[b.etat], onclick: e => { e.stopPropagation(); changerEtat(b); } }), b.commentaires.length ? el('span', { class: 'bro-nbc', text: b.commentaires.length + ' commentaire(s)' }) : null));
    cartes[b.id] = carte; fond.append(carte); let dep = null;
    carte.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      if (B.modeLien) { if (!B.source) { B.source = b.id; rendreVue(); } else if (B.source !== b.id) { if (!b.depend.includes(B.source)) b.depend.push(B.source); B.source = null; modifie(); rendreVue(); } return; }
      dep = { x: e.clientX, y: e.clientY, bx: b.x, by: b.y, bouge: false }; carte.setPointerCapture(e.pointerId);
    });
    carte.addEventListener('pointermove', e => { if (!dep) return; const dx = e.clientX - dep.x, dy = e.clientY - dep.y; if (!dep.bouge && Math.hypot(dx, dy) < 4) return; dep.bouge = true; b.x = Math.max(0, Math.round(dep.bx + dx)); b.y = Math.max(0, Math.round(dep.by + dy)); carte.style.left = b.x + 'px'; carte.style.top = b.y + 'px'; fleches(); });
    carte.addEventListener('pointerup', () => { if (!dep) return; const bouge = dep.bouge; dep = null; if (bouge) modifie(); else { B.sel = b.id; rendreVue(); } });
    carte.addEventListener('keydown', e => { if (e.key === 'Enter') { B.sel = b.id; rendreVue(); } });
  }
  fond.addEventListener('dblclick', e => {
    if (e.target !== fond && e.target !== fl) return; const r = fond.getBoundingClientRect();
    const nb = { id: nid(), titre: 'Nouveau bloc', niveau: 2, etat: 'idee', pourquoi: '', depend: [], commentaires: [], x: Math.round(e.clientX - r.left - 100), y: Math.round(e.clientY - r.top - 20) };
    B.br.blocs.push(nb); B.sel = nb.id; modifie(); rendreVue(); setTimeout(() => { const t = $('insp-titre'); if (t) { t.focus(); t.select(); } }, 0);
  });
  v.replaceChildren(toile, inspecteur()); requestAnimationFrame(fleches);
}

// ---------- brouillon.md ----------
function vueTexte(v) {
  const ta = el('textarea', { class: 'bro-source', spellcheck: 'false', 'aria-label': 'brouillon.md' }); ta.value = ecrireMd(B.br);
  const etat = el('span', { class: 'bro-aide' });
  outils(btn('Appliquer', () => { const n = lireMd(ta.value); if (!n.blocs.length) { etat.textContent = 'Aucun bloc : chaque bloc commence par ## Titre.'; return; } B.br = n; modifie(); rendreEntete(); etat.textContent = `Appliqué : ${n.blocs.length} blocs.`; }, 'primary'),
    btn('Copier', () => { navigator.clipboard.writeText(ta.value).then(() => { etat.textContent = 'Copié.'; }, () => { ta.select(); etat.textContent = 'Sélectionné : Ctrl+C.'; }); }), etat);
  v.replaceChildren(el('p', { class: 'bro-aide' }, 'Le fichier que Jacquard garde dans le dossier du fil. Chaque bloc : ', el('code', { text: '## Titre {#id état}' }), ', puis « Pourquoi : », « Dépend de : #id », et « > » pour un commentaire.'), ta);
}

// ---------- Dessin (Excalidraw 0.17.6, servi par Jacquard) ----------
const EXC = { charge: null, api: null, racine: null, tid: null, sig: '', minuteur: null };
function chargerScript(src) { return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => ko(new Error('chargement impossible : ' + src)); document.head.append(s); }); }
export function chargerExcalidraw() {
  if (!EXC.charge) {
    window.EXCALIDRAW_ASSET_PATH = '/vendor/excalidraw/';
    EXC.charge = (window.React ? Promise.resolve() : chargerScript('/vendor/react/react.production.min.js'))
      .then(() => (window.ReactDOM ? null : chargerScript('/vendor/react-dom/react-dom.production.min.js')))
      .then(() => (window.ExcalidrawLib ? null : chargerScript('/vendor/excalidraw/excalidraw.production.min.js')));
    EXC.charge.catch(() => { EXC.charge = null; });
  }
  return EXC.charge;
}
const signature = els => els.map(x => x.id + ':' + x.version).join(',');
function garderDessin(tid, els) {
  const sig = signature(els);
  if (sig === EXC.sig) return;
  EXC.sig = sig;
  X.api(`/api/fils/${encodeURIComponent(tid)}/brouillon/dessin`, { method: 'PUT', body: { elements: els } }).catch(err => X.toast(`Dessin non enregistré : ${err.message}`, 'bad'));
}
function demonterDessin() {
  if (EXC.minuteur && EXC.api && EXC.tid) { clearTimeout(EXC.minuteur); EXC.minuteur = null; try { garderDessin(EXC.tid, EXC.api.getSceneElements().filter(x => !x.isDeleted)); } catch {} }
  if (EXC.racine) { try { EXC.racine.unmount(); } catch {} }
  EXC.racine = null; EXC.api = null; EXC.tid = null;
}
// Excalidraw en thème sombre INVERSE la toile : on stocke des teintes claires (affichées sombres), fond blanc, texte #1e1e1e.
export function elementsDepuisBrouillon(br, L = window.ExcalidrawLib) {
  const trait = { decide: '#2f9e44', trancher: '#e67700', idee: '#868e96' }, fond = { decide: '#b2f2bb', trancher: '#ffec99', idee: '#e9ecef' };
  const parId = new Map(br.blocs.map(b => [b.id, b]));
  const X_ = b => b.x * 1.45, Y_ = b => b.y * 1.15, sq = [];
  for (const b of br.blocs) sq.push({ type: 'rectangle', id: 'r-' + b.id, x: X_(b), y: Y_(b), width: 230, height: 84, strokeColor: trait[b.etat], backgroundColor: fond[b.etat], fillStyle: 'solid', roundness: { type: 3 }, label: { text: couper(b.titre, 44), fontSize: 16, fontFamily: 2, strokeColor: '#1e1e1e' } });
  for (const b of br.blocs) for (const d of b.depend) {
    const s = parId.get(d); if (!s) continue; const x1 = X_(s) + 230, x2 = X_(b), droite = x2 > x1 + 10;
    const ax = droite ? x1 : X_(s) + 115, ay = droite ? Y_(s) + 42 : Y_(s) + 84, bx = droite ? x2 : X_(b) + 115, by = droite ? Y_(b) + 42 : Y_(b);
    sq.push({ type: 'arrow', x: ax, y: ay, width: bx - ax, height: by - ay, points: [[0, 0], [bx - ax, by - ay]], start: { id: 'r-' + d }, end: { id: 'r-' + b.id }, strokeColor: '#6741d9' });
  }
  return L ? L.convertToExcalidrawElements(sq) : sq;
}
const sombre = () => { const c = getComputedStyle(document.documentElement).getPropertyValue('--o-bg').trim(); const m = /^#?([0-9a-f]{6})$/i.exec(c); if (!m) return true; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) < 128; };
function vueDessin(v) {
  const etat = el('span', { class: 'bro-aide', id: 'bro-dessin-etat' });
  const conteneur = el('div', { class: 'bro-excali' }, el('div', { class: 'bro-attente', text: 'Chargement du tableau blanc (Excalidraw, servi par Jacquard)…' }));
  const poser = () => {
    if (!EXC.api || !B.br) return;
    if (B.br.blocs.some(b => !Number.isFinite(b.x))) { rangerAuto(false); modifie(); }
    const nouveaux = elementsDepuisBrouillon(B.br);
    const gardes = EXC.api.getSceneElements().filter(x => !String(x.id).startsWith('r-') && !(x.containerId && String(x.containerId).startsWith('r-')) && !(x.type === 'arrow' && x.startBinding && String(x.startBinding.elementId).startsWith('r-')));
    EXC.api.updateScene({ elements: [...gardes, ...nouveaux] }); EXC.api.scrollToContent(undefined, { fitToContent: true });
    etat.textContent = 'Brouillon posé : dessine, annote, barre, relie.';
  };
  const bJ = el('button', { class: 'btn sm', type: 'button', text: 'Jacquard pose le brouillon', disabled: true, onclick: poser });
  const bE = el('button', { class: 'btn sm primary', type: 'button', text: 'Envoyer le dessin à Jacquard', disabled: true, onclick: () => envoyerDessin(etat) });
  outils(bJ, bE, etat);
  v.replaceChildren(el('p', { class: 'bro-aide' }, 'Dessine librement : formes, flèches, texte, crayon. Jacquard y pose le brouillon, puis lit ton dessin pour mettre le plan à jour.'), conteneur);
  const tid = B.tid;
  Promise.all([chargerExcalidraw(), X.api(`/api/fils/${encodeURIComponent(tid)}/brouillon/dessin`).catch(() => ({ elements: null }))]).then(([, d]) => {
    if (B.vue !== 'dessin' || B.tid !== tid || !conteneur.isConnected) return;
    const L = window.ExcalidrawLib, R = window.React, RD = window.ReactDOM;
    conteneur.replaceChildren();
    const initiaux = Array.isArray(d?.elements) ? d.elements : null;
    EXC.sig = initiaux ? signature(initiaux) : '';
    EXC.tid = tid;
    EXC.racine = RD.createRoot(conteneur);
    EXC.racine.render(R.createElement(L.Excalidraw, {
      excalidrawAPI: api => { EXC.api = api; bJ.disabled = false; bE.disabled = false; if (!initiaux) setTimeout(poser, 60); },
      initialData: { elements: initiaux || [], appState: { viewBackgroundColor: '#ffffff', currentItemFontFamily: 2, currentItemStrokeColor: '#1e1e1e' }, scrollToContent: true },
      theme: sombre() ? 'dark' : 'light',
      langCode: (globalThis.JACQUARD_LOCALE || 'fr-FR'),
      UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: true, changeViewBackgroundColor: false, toggleTheme: false } },
      onChange: els => { clearTimeout(EXC.minuteur); EXC.minuteur = setTimeout(() => { EXC.minuteur = null; if (EXC.tid === tid) garderDessin(tid, els.filter(x => !x.isDeleted)); }, 1000); },
    }));
  }).catch(() => { conteneur.replaceChildren(el('div', { class: 'bro-attente', text: 'Le tableau blanc n’a pas pu se charger (Excalidraw absent du serveur : npm ci).' })); });
}
async function envoyerDessin(etat) {
  if (!EXC.api) return;
  etat.textContent = 'Préparation de l’image…';
  try {
    const els = EXC.api.getSceneElements().filter(x => !x.isDeleted);
    const blob = await window.ExcalidrawLib.exportToBlob({ elements: els, appState: { ...EXC.api.getAppState(), exportBackground: true, viewBackgroundColor: '#ffffff', exportWithDarkMode: false }, files: EXC.api.getFiles(), mimeType: 'image/png' });
    const textes = els.filter(x => x.type === 'text').map(x => x.text).join(' | ');
    await sauverMaintenant();
    const f = new File([blob], `dessin-brouillon-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`, { type: 'image/png' });
    await X.envoyer(`Voici mon dessin du brouillon « ${B.br.titre} » (image jointe). Textes lisibles du dessin : ${textes || '(aucun)'}.\nInterprète ce que j'ai ajouté, barré, entouré ou relié, et reporte-le dans le brouillon (outil brouillon : « lire », puis « ecrire »). Dis-moi en 3 lignes ce que tu as changé.`, [f]);
    etat.textContent = 'Dessin envoyé à Jacquard.';
  } catch (e) { etat.textContent = `Envoi du dessin impossible : ${e.message || e}`; }
}

// ---------- Faire relire, Valider ----------
async function relire() {
  if (!B.br) return;
  await sauverMaintenant();
  const chg = changements();
  const texte = chg.length
    ? `Relis mon brouillon « ${B.br.titre} » (outil brouillon, action « lire ») : ${chg.length} retouche${chg.length > 1 ? 's' : ''} depuis ta dernière lecture.\n${chg.slice(0, 40).map(c => '- ' + c).join('\n')}\nMes retouches priment : réponds sous les blocs concernés (« > Jacquard : ») et dis-moi en 3 lignes ce qui reste à trancher.`
    : `Relis mon brouillon « ${B.br.titre} » (outil brouillon, action « lire ») : je n'ai rien retouché. Dis-moi en 3 lignes ce qui reste à trancher et ce que tu ferais ensuite.`;
  await X.envoyer(texte);
  X.toast('Envoyé à Jacquard pour relecture');
}
async function valider() {
  if (!B.br) return;
  await sauverMaintenant();
  const b = $('valider'); if (b) b.disabled = true;
  try {
    const r = await X.api(`/api/fils/${encodeURIComponent(B.tid)}/brouillon/valider`, { method: 'POST' });
    await X.envoyer(`Je valide le brouillon « ${B.br.titre} » : il devient le plan du fil (${r.etapes} étape${r.etapes > 1 ? 's' : ''}, dans l'ordre des dépendances${r.bloquees ? ` ; ${r.bloquees} attendent mon choix sur ${r.a_trancher} point${r.a_trancher > 1 ? 's' : ''} à trancher` : ''}). Commence par ce qui ne dépend d'aucun point à trancher, et n'y touche pas avant mon choix.`);
    X.toast('Brouillon validé : il devient le plan du fil');
    if (X.tiroir()) X.fermerTiroir();
  } catch (err) { X.toast(err.message, 'bad'); }
  if (b) b.disabled = false;
}

export const _interne = { B, INFO, resume };   // pour les tests
