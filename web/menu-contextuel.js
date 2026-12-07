// Menu du clic droit propre à Jacquard (27/11, demande de l’utilisateur : « le clic droit doit donner des options
// personnalisées avec l'application »). Dans l'appli de bureau (Electron), il n'y avait AUCUN menu au clic droit : on ne
// pouvait même pas copier. Le menu s'adapte à ce qui est sous la souris : texte sélectionné, message, lien, bloc de
// code, image, champ de saisie, fil, projet, entrée du haut, onglet. Dans le style et les thèmes de Jacquard (classes
// .pop-item du reste de l'interface), jamais de boîte native.
//  - Maj + clic droit : le menu habituel du navigateur (dans un navigateur ; l'appli de bureau n'en a pas).
//  - Ctrl+C, Ctrl+V… restent ceux du navigateur, rien n'est intercepté.
//  - Au doigt : appui long sur une entrée de la barre (barre-modifiable.js) ; dans les messages, la sélection du
//    téléphone reste la sienne (copier, partager).
import { decaler, oublierOrdre, ordreActuel, masquerNav } from '/barre-modifiable.js';
import { PASTILLES, FICHIERS, entreesFichier, cibleDe as fichierDe } from '/fichiers-glisser.js';
import { entreesOu } from '/actions-fichier.js';
import { PALETTE_PROJETS } from '/teintes.js';
import { changerCouleur, choixCouleur, couleurProjet } from '/couleurs.js';
import { relancer, masquer as masquerRecents } from '/recents.js';
import { collerDans } from '/coller.js';

let X = null;
let el = null;          // le menu affiché
let pile = [];          // sous-menus (Déplacer vers…) : retour au menu précédent
let derniereSel = '';   // texte sélectionné au moment du clic droit (un clic dans le menu peut l'effacer)

const SVG = {
  copier: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  couper: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  coller: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>',
  citer: '<path d="M7 7h4v4c0 3-2 5-4 6M14 7h4v4c0 3-2 5-4 6"/>',
  repondre: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v6"/>',
  ouvrir: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  lien: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  deplacer: '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20"/>',
  haut: '<path d="M18 15l-6-6-6 6"/>',
  bas: '<path d="M6 9l6 6 6-6"/>',
  renommer: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  archiver: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
  nouveau: '<path d="M12 5v14M5 12h14"/>',
  reglages: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  tout: '<path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2"/><path d="M9 12l2 2 4-4"/>',
  retour: '<path d="M15 18l-6-6 6-6"/>',
  recharger: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  executer: '<path d="M7 5v14l11-7z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  plus: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  ordre: '<path d="M4 6h10M4 12h7M4 18h4M17 4v16M14 17l3 3 3-3"/>',
  skill: '<path d="M12 3l2.5 5 5.5.8-4 3.9.9 5.5L12 15.6 7.1 18.2 8 12.7 4 8.8 9.5 8z"/>',
  dossier: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
};
const ico = n => `<svg class="cm-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SVG[n] || ''}</svg>`;

// ---------- Presse-papiers ----------
async function copier(texte, quoi = 'Copié') {
  try { await navigator.clipboard.writeText(texte); X.toast(quoi); return; } catch {}
  // Secours (page non sécurisée, appli sans droit) : la vieille méthode, sur un champ invisible.
  const t = document.createElement('textarea'); t.value = texte; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.append(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  t.remove();
  X.toast(ok ? quoi : 'Copie impossible : utilise Ctrl+C', ok ? '' : 'bad');
}
async function copierImage(img) {
  try {
    const b = await (await fetch(img.currentSrc || img.src)).blob();
    const png = b.type === 'image/png' ? b : await new Promise(fin => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0); c.toBlob(fin, 'image/png'); });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    X.toast('Image copiée');
  } catch { X.toast('Copie de l’image impossible ici : ouvre-la puis copie-la', 'bad'); }
}
async function coller(champ) {
  let ok = false;
  try { ok = await collerDans(champ, { inserer: insererDans }); } catch {}
  if (!ok) { try { ok = document.execCommand('paste'); } catch {} }
  if (!ok) X.toast('Presse-papiers vide ou refusé par le navigateur : utilise Ctrl+V', 'warn');
}
function insererDans(champ, t) {
  const a = champ.selectionStart ?? champ.value.length, b = champ.selectionEnd ?? champ.value.length;
  if (typeof champ.setRangeText === 'function') champ.setRangeText(t, a, b, 'end'); else champ.value += t;
  champ.dispatchEvent(new Event('input', { bubbles: true }));
}

// ---------- Citer, répondre ----------
const citation = t => t.trim().split('\n').map(l => '> ' + l).join('\n');
function citerDansSaisie(texte, { repondre = false } = {}) {
  const i = document.getElementById('input');
  if (!i || document.getElementById('composer')?.hidden) { copier(citation(texte), 'Citation copiée'); return; }
  const extrait = repondre && texte.length > 400 ? texte.slice(0, 400).replace(/\s+\S*$/, '') + ' […]' : texte;
  const avant = i.value.trim() ? i.value.replace(/\s*$/, '\n\n') : '';
  i.value = avant + citation(extrait) + '\n\n';
  i.dispatchEvent(new Event('input', { bubbles: true }));
  i.focus(); i.setSelectionRange(i.value.length, i.value.length);
  try { X.grow?.(); } catch {}
}

// ---------- Construction ----------
// Une entrée : { t: texte, i: icône, k: raccourci affiché, f: action, sub: true (ouvre un sous-menu), off: true }.
// '-' = séparateur, { titre } = intitulé de groupe.
function rendre(entrees, x, y) {
  el?.remove(); el = null;
  el = document.createElement('div');
  el.id = 'ctxmenu'; el.className = 'ctxmenu'; el.setAttribute('role', 'menu');
  const propres = entrees.filter((e, i, a) => e !== '-' || (i > 0 && a[i - 1] !== '-' && i < a.length - 1));
  el.innerHTML = propres.map((e, n) => e === '-' ? '<div class="cm-sep" role="separator"></div>'
    : e.titre ? `<div class="pop-label cm-titre">${X.esc(e.titre)}</div>`
    : e.champ ? `<input class="cm-champ" placeholder="${X.esc(e.champ)}" aria-label="${X.esc(e.champ)}">`
    : `<button type="button" class="pop-item cm-item${e.off ? ' off' : ''}${e.danger ? ' danger' : ''}" role="menuitem" data-n="${n}"${e.pc ? ` data-pc="${X.esc(e.pc)}"` : ''}${e.coche ? ' aria-checked="true"' : ''} ${e.off ? 'disabled' : ''}>${ico(e.i)}<span class="cm-t">${X.esc(e.t)}</span>${e.k ? `<span class="cm-k">${X.esc(e.k)}</span>` : e.sub ? '<span class="cm-k">›</span>' : ''}</button>`).join('');
  document.body.append(el);
  el.addEventListener('click', ev => {
    const b = ev.target.closest('.cm-item'); if (!b || b.disabled) return;
    ev.stopPropagation();
    const e = propres[Number(b.dataset.n)];
    if (!e.sub) fermerMenu();
    Promise.resolve().then(() => e.f?.()).catch(err => X.toast(err.message || String(err), 'bad'));
  });
  el.addEventListener('contextmenu', ev => { ev.preventDefault(); ev.stopPropagation(); });
  el.addEventListener('mousedown', ev => { if (!ev.target.closest('.cm-champ')) ev.preventDefault(); }); // garde la sélection et le curseur du champ
  const champ = el.querySelector('.cm-champ');
  if (champ) champ.addEventListener('input', () => { const q = champ.value.trim().toLowerCase(); el.querySelectorAll('.cm-item').forEach(b => { const e = propres[Number(b.dataset.n)]; b.hidden = !!q && !e.fixe && !e.t.toLowerCase().includes(q); }); });
  placerMenu(x, y);
  el.dataset.t = Date.now();
  (champ || el.querySelector('.cm-item:not([disabled])'))?.focus({ preventScroll: true });
}
function placerMenu(x, y) {
  const r = el.getBoundingClientRect(), m = 6;
  const W = innerWidth, H = innerHeight;
  let l = x, t = y;
  if (l + r.width > W - m) l = Math.max(m, x - r.width);
  if (t + r.height > H - m) t = Math.max(m, H - m - r.height);
  el.style.left = Math.max(m, l) + 'px'; el.style.top = Math.max(m, t) + 'px';
}
function sousMenu(titre, entrees, x, y) {
  const prec = { html: el.innerHTML, x: parseFloat(el.style.left), y: parseFloat(el.style.top) };
  pile.push(prec);
  rendre([{ t: 'Retour', i: 'retour', f: () => { pile.pop(); ouvrirSur(DERNIER.cible, DERNIER.x, DERNIER.y); }, sub: true, fixe: true }, { titre }, ...(entrees.length > 8 ? [{ champ: 'Chercher…' }] : []), ...entrees], x ?? prec.x, y ?? prec.y);
}
export function fermerMenu(rendreFocus = true) {
  if (!el) return;
  el.remove(); el = null; pile = [];
  if (rendreFocus && DERNIER?.focus?.isConnected) try { DERNIER.focus.focus({ preventScroll: true }); } catch {}
}

// ---------- Ce qui est sous la souris ----------
const S = () => X.S;
const filDe = id => S().proj?.fils?.find(t => t.id === id) || (S().thread?.id === id ? S().thread : null);
const projDe = id => S().projects?.find(p => p.id === id) || (S().proj?.project?.id === id ? S().proj.project : null);
const lienVers = h => location.origin + location.pathname + h;
const hashFil = (pid, tid) => `#/p/${encodeURIComponent(pid)}/t/${tid}`;
const hashProj = pid => `#/p/${encodeURIComponent(pid)}`;
const nouvelleFenetre = h => { if (!X.bureau()) window.open(lienVers(h), '_blank', 'noopener'); };

// Liens vers des fils dans un texte : « [ouvrir le fil](#/p/jacquard/t/…) » et adresses #/p/…/t/….
function filsCites(texte) {
  const out = [], vu = new Set();
  for (const m of String(texte || '').matchAll(/#\/p\/([\w%-]+)\/t\/([0-9a-f-]{8,})/gi)) {
    if (vu.has(m[2])) continue; vu.add(m[2]);
    let pid = m[1]; try { pid = decodeURIComponent(pid); } catch {}
    out.push({ pid, tid: m[2] });
  }
  return out.slice(0, 4);
}
function messageDe(cible) {
  const bloc = cible.closest('#view .m-user-wrap, #view .m-bot, #view .m-int, #view .m-pli, #view .m-verif, #view .evt, #view [data-mid]');
  if (!bloc) return null;
  const id = Number(bloc.dataset.mid || bloc.querySelector('[data-msg-menu]')?.dataset.msgMenu || bloc.querySelector('[data-apprendre]')?.dataset.apprendre || 0) || null;
  const m = id ? S().messages?.find(x => x.id === id) : null;
  const corps = bloc.querySelector('.m-body, .m-user') || bloc;
  return { bloc, id, m, texte: (m?.content ?? corps.innerText ?? '').trim(), visible: (corps.innerText || '').trim() };
}

function entreesSelection(sel, champEdit) {
  if (!sel) return [];
  return [
    { t: 'Copier', i: 'copier', k: 'Ctrl+C', f: () => copier(sel) },
    ...(champEdit ? [] : [{ t: 'Citer dans ma réponse', i: 'citer', f: () => citerDansSaisie(sel) }]),
    { t: `Chercher « ${sel.length > 24 ? sel.slice(0, 24) + '…' : sel} » dans les conversations`, i: 'ouvrir', f: () => { location.hash = '#/conversations'; setTimeout(() => { const q = document.querySelector('#view input[type=search], #view input'); if (q) { q.value = sel.slice(0, 200); q.dispatchEvent(new Event('input', { bubbles: true })); q.focus(); } }, 400); } },
  ];
}

function entreesChamp(champ) {
  const a = champ.selectionStart, b = champ.selectionEnd, sel = a != null && b > a ? champ.value.slice(a, b) : '';
  const lecture = champ.readOnly || champ.disabled;
  return [
    { t: 'Couper', i: 'couper', k: 'Ctrl+X', off: !sel || lecture, f: async () => { await copier(sel, 'Coupé'); champ.focus(); champ.setRangeText('', a, b, 'end'); champ.dispatchEvent(new Event('input', { bubbles: true })); } },
    { t: 'Copier', i: 'copier', k: 'Ctrl+C', off: !sel, f: () => copier(sel) },
    { t: 'Coller', i: 'coller', k: 'Ctrl+V', off: lecture, f: () => coller(champ) },
    '-',
    { t: 'Tout sélectionner', i: 'tout', k: 'Ctrl+A', off: !champ.value, f: () => { champ.focus(); champ.select(); } },
    ...(champ.id === 'input' && champ.value.trim() ? [{ t: 'Effacer ce que j’ai écrit', i: 'archiver', f: () => { champ.value = ''; champ.dispatchEvent(new Event('input', { bubbles: true })); champ.focus(); } }] : []),
  ];
}

function entreesMessage(msg, sel) {
  const { m, texte, visible, bloc } = msg;
  const out = [];
  if (!sel) {
    out.push({ t: 'Copier le message', i: 'copier', f: () => copier(texte, 'Message copié') });
    if (visible && visible !== texte) out.push({ t: 'Copier le texte affiché', i: 'copier', f: () => copier(visible, 'Texte copié') });
    out.push({ t: 'Citer dans ma réponse', i: 'citer', f: () => citerDansSaisie(texte) });
  }
  out.push({ t: 'Répondre à ce message', i: 'repondre', f: () => citerDansSaisie(sel || texte, { repondre: true }) });
  const fils = filsCites(m?.content || bloc.innerHTML);
  if (fils.length) out.push('-', ...fils.map(f => ({ t: `Ouvrir le fil « ${(filDe(f.tid)?.title || X.titreFil?.(f.tid) || f.tid.slice(0, 8)).slice(0, 40)} »`, i: 'ouvrir', f: () => X.go({ pid: f.pid, tid: f.tid }) })));
  const menu = bloc.querySelector('[data-msg-menu]'), skill = bloc.querySelector('[data-apprendre]');
  if (menu || skill) out.push('-');
  if (menu) out.push({ t: 'Revenir ici, résumer…', i: 'plus', f: () => menu.click() });
  if (skill) out.push({ t: 'En faire une skill', i: 'skill', f: () => skill.click() });
  if (m?.id && window.jacquardEvolution) out.push({ t: 'Envoyer à Évolution…', i: 'plus', f: () => window.jacquardEvolution.envoyer({ message_id: m.id }) });
  if (!sel) out.push({ t: 'Sélectionner tout le message', i: 'tout', f: () => { const c = bloc.querySelector('.m-body, .m-user') || bloc; const r = document.createRange(); r.selectNodeContents(c); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } });
  return out;
}

function entreesFil(item) {
  const tid = item.dataset.thread, t = filDe(tid), pid = S().pid;
  const coord = t?.kind === 'coordinateur';
  const liste = [...document.querySelectorAll('#threads > [data-thread]')].map(b => b.dataset.thread).filter(id => filDe(id)?.kind !== 'coordinateur');
  const i = liste.indexOf(tid);
  return [
    { titre: coord ? (pid === X.ROOT_PID ? 'Conversation principale' : 'Pilote') : (t?.title || 'Fil') },
    { t: 'Ouvrir', i: 'ouvrir', f: () => X.go({ pid, tid }) },
    ...(X.bureau() ? [] : [{ t: 'Ouvrir dans un nouvel onglet', i: 'ouvrir', f: () => nouvelleFenetre(hashFil(pid, tid)) }]),
    ...(coord ? [] : [
      { t: 'Renommer…', i: 'renommer', f: () => X.renommerFil(tid) },
      { t: 'Déplacer vers un projet…', i: 'deplacer', sub: true, f: () => sousMenu('Déplacer ce fil vers', cheminsProjets(p => p.id !== pid).map(p => ({ t: p.nom, i: 'dossier', f: () => X.deplacerFil(tid, p.id) }))) },
      '-',
      { t: 'Monter', i: 'haut', off: i <= 0, f: () => decaler('fils', pid, liste, tid, -1) },
      { t: 'Descendre', i: 'bas', off: i < 0 || i >= liste.length - 1, f: () => decaler('fils', pid, liste, tid, 1) },
      ...(ordreActuel().fils[pid]?.length ? [{ t: 'Trier les fils par activité récente', i: 'ordre', f: () => oublierOrdre('fils', pid) }] : []),
    ]),
    '-',
    { t: 'Copier le lien', i: 'lien', f: () => copier(lienVers(hashFil(pid, tid)), 'Lien copié') },
    { t: 'Copier le titre', i: 'copier', f: () => copier(t?.title || item.innerText.trim(), 'Titre copié') },
    ...(window.jacquardEvolution ? [{ t: 'Envoyer à Évolution…', i: 'plus', f: () => window.jacquardEvolution.envoyer({ thread_id: tid }) }] : []),
    ...(coord ? [] : ['-', { t: 'Archiver ce fil', i: 'archiver', danger: true, f: () => item.querySelector('[data-archiver]')?.click() }]),
  ];
}

// Tous les projets, en arbre (« Parent › Enfant »), pour les sous-menus Déplacer.
function cheminsProjets(filtre = () => true) {
  const ps = S().projects || [];
  const nom = p => { const l = []; for (let x = p, n = 0; x && n < 8; x = ps.find(y => y.id === x.parent_id), n++) l.unshift(x.parent_id ? x.name : 'Jacquard'); return l.join(' › '); };
  return ps.filter(filtre).map(p => ({ id: p.id, nom: nom(p) })).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

function entreesProjet(item) {
  const pid = item.dataset.go, p = projDe(pid);
  const racine = pid === X.ROOT_PID;
  const dans = item.closest('#children') ? 'projets' : item.closest('#epingles') ? 'epingles' : null;
  const liste = dans === 'projets' ? [...document.querySelectorAll('#children > [data-go]')].map(b => b.dataset.go) : dans === 'epingles' ? [...document.querySelectorAll('#epingles > [data-go]')].map(b => b.dataset.go) : [];
  const i = liste.indexOf(pid), cle = dans === 'projets' ? S().pid : null;
  const descendants = new Set([pid]); for (let ch = true; ch;) { ch = false; for (const x of S().projects || []) if (descendants.has(x.parent_id) && !descendants.has(x.id)) { descendants.add(x.id); ch = true; } }
  return [
    { titre: racine ? 'Jacquard' : (p?.name || pid) },
    { t: 'Ouvrir', i: 'ouvrir', f: () => X.go({ pid }) },
    ...(X.bureau() ? [] : [{ t: 'Ouvrir dans un nouvel onglet', i: 'ouvrir', f: () => nouvelleFenetre(hashProj(pid)) }]),
    { t: 'Nouveau fil dans ce projet', i: 'nouveau', f: () => X.nouveauFil(pid) },
    { t: 'Réglages du projet', i: 'reglages', f: async () => { if (S().pid !== pid) { X.go({ pid }); await new Promise(r => setTimeout(r, 350)); } X.projectSettings('general'); } },
    ...(racine || pid === 'jacquard-next' ? [] : [
      { t: 'Renommer…', i: 'renommer', f: () => X.renommerProjet(pid) },
      // Couleur du projet (30/11) : 12 teintes ou automatique ; la même partout (barre latérale, fil d'Ariane, listes).
      { t: 'Couleur…', i: 'dossier', pc: couleurProjet(pid), sub: true, f: () => sousMenu('Couleur du projet', [
        { t: `Automatique${choixCouleur(pid) ? '' : ' ✓'}`, i: 'dossier', f: () => changerCouleur(pid, '').then(() => X.toast('Couleur automatique')) },
        ...PALETTE_PROJETS.map(c => ({ t: `${c.nom}${choixCouleur(pid) === c.id ? ' ✓' : ''}`, i: 'dossier', pc: c.id, f: () => changerCouleur(pid, c.id).then(() => X.toast(`Couleur : ${c.nom}`)) })),
      ]) },
      { t: 'Ranger dans un autre projet…', i: 'deplacer', sub: true, f: () => sousMenu('Ranger ce projet dans', cheminsProjets(x => !descendants.has(x.id) && x.id !== p?.parent_id && x.id !== 'jacquard-next').map(x => ({ t: x.nom, i: 'dossier', f: () => X.deplacerProjet(pid, x.id) }))) },
    ]),
    ...(dans ? ['-',
      { t: 'Monter', i: 'haut', off: i <= 0, f: () => decaler(dans, cle, liste, pid, -1) },
      { t: 'Descendre', i: 'bas', off: i < 0 || i >= liste.length - 1, f: () => decaler(dans, cle, liste, pid, 1) },
      ...((dans === 'projets' ? ordreActuel().projets[cle]?.length : ordreActuel().epingles.length) ? [{ t: dans === 'projets' ? 'Remettre par ordre alphabétique' : 'Remettre l’ordre d’origine', i: 'ordre', f: () => oublierOrdre(dans, cle) }] : []),
    ] : []),
    '-',
    { t: 'Copier le lien', i: 'lien', f: () => copier(lienVers(hashProj(pid)), 'Lien copié') },
    { t: 'Copier le nom', i: 'copier', f: () => copier(racine ? 'Jacquard' : (p?.name || pid), 'Nom copié') },
  ];
}

function entreesNav(item) {
  const id = item.dataset.nav;
  const liste = [...document.querySelectorAll('.side-nav > [data-nav]')].map(b => b.dataset.nav), i = liste.indexOf(id);
  return [
    { titre: item.querySelector('.lbl')?.textContent || id },
    { t: 'Ouvrir', i: 'ouvrir', f: () => { location.hash = '#/' + id; } },
    ...(X.bureau() ? [] : [{ t: 'Ouvrir dans un nouvel onglet', i: 'ouvrir', f: () => nouvelleFenetre('#/' + id) }]),
    '-',
    { t: 'Monter', i: 'haut', off: i <= 0, f: () => decaler('nav', null, liste, id, -1) },
    { t: 'Descendre', i: 'bas', off: i >= liste.length - 1, f: () => decaler('nav', null, liste, id, 1) },
    ...(ordreActuel().nav.length ? [{ t: 'Remettre l’ordre d’origine', i: 'ordre', f: () => oublierOrdre('nav', null) }] : []),
    { t: 'Masquer cette icône', i: 'archiver', f: () => masquerNav(id, true) },
    { t: 'Choisir les icônes… (Réglages › Général)', i: 'ordre', f: () => document.querySelector('[data-act="settings"]')?.click() },
  ];
}

function entreesOnglet(item) {
  const id = item.dataset.tab;
  const liste = [...document.querySelectorAll('#tabs > [data-tab]')].map(b => b.dataset.tab), i = liste.indexOf(id);
  return [
    { titre: item.firstChild?.textContent?.trim() || id },
    { t: 'Ouvrir', i: 'ouvrir', f: () => item.click() },
    '-',
    { t: 'Déplacer à gauche', i: 'retour', off: i <= 0, f: () => decaler('onglets', null, liste, id, -1) },
    { t: 'Déplacer à droite', i: 'ouvrir', off: i >= liste.length - 1, f: () => decaler('onglets', null, liste, id, 1) },
    ...(ordreActuel().onglets.length ? [{ t: 'Remettre l’ordre d’origine', i: 'ordre', f: () => oublierOrdre('onglets', null) }] : []),
  ];
}

function entreesLien(a, sansFichier = false) {
  const href = a.getAttribute('href') || '';
  const interne = href.startsWith('#');
  const url = interne ? lienVers(href) : a.href;
  const out = [];
  if (a.dataset.fichier) out.push(...(sansFichier ? [] : [{ t: 'Ouvrir l’aperçu', i: 'ouvrir', f: () => a.click() }]), { t: 'Copier le chemin', i: 'copier', f: () => copier(a.dataset.fichier, 'Chemin copié') });
  else if (href) {
    out.push({ t: 'Ouvrir le lien', i: 'ouvrir', f: () => { if (interne) location.hash = href; else window.open(a.href, '_blank', 'noopener'); } });
    if (interne && !X.bureau()) out.push({ t: 'Ouvrir dans un nouvel onglet', i: 'ouvrir', f: () => nouvelleFenetre(href) });
    out.push({ t: 'Copier l’adresse du lien', i: 'lien', f: () => copier(url, 'Adresse copiée') });
  }
  const txt = a.innerText.trim();
  if (txt && txt !== url) out.push({ t: 'Copier le texte du lien', i: 'copier', f: () => copier(txt) });
  return out;
}

function entreesCode(pre) {
  const code = (pre.querySelector('code') || pre).innerText.replace(/\n$/, '');
  const exec = pre.closest('.cmd-bloc')?.querySelector('.cmd-exec:not([disabled])') || pre.parentElement?.querySelector(':scope > .cmd-barre .cmd-exec:not([disabled])');
  return [
    { t: 'Copier le code', i: 'copier', f: () => copier(code, 'Code copié') },
    { t: 'Citer le code dans ma réponse', i: 'citer', f: () => citerDansSaisie('```\n' + code + '\n```') },
    ...(exec ? [{ t: 'Exécuter sur le PC…', i: 'executer', f: () => exec.click() }] : []),
  ];
}

function entreesImage(img) {
  const prev = img.closest('[data-preview]');
  return [
    { t: 'Ouvrir l’image', i: 'image', f: () => (prev ? prev.click() : window.open(img.currentSrc || img.src, '_blank', 'noopener')) },
    { t: 'Copier l’image', i: 'copier', f: () => copierImage(img) },
    { t: 'Copier l’adresse de l’image', i: 'lien', f: () => copier(img.currentSrc || img.src, 'Adresse copiée') },
  ];
}

function entreesPage() {
  return [
    { t: 'Retour', i: 'retour', off: history.length < 2, f: () => history.back() },
    { t: 'Recharger', i: 'recharger', k: 'F5', f: () => location.reload() },
    { t: 'Copier l’adresse de cette page', i: 'lien', f: () => copier(location.href, 'Adresse copiée') },
  ];
}

// Assemble le menu pour ce qui est sous la souris, du plus précis au plus général.
let DERNIER = null;
function ouvrirSur(cible, x, y) {
  const sel = derniereSel;
  const blocs = [];
  const champ = cible.closest('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea');
  if (champ) blocs.push(entreesChamp(champ));
  else {
    const a = cible.closest('a[href], a[data-fichier]'), pre = cible.closest('pre'), img = cible.closest('img');
    const fil = cible.closest('#threads [data-thread]');
    const proj = !fil && cible.closest('#side [data-go], #crumbs [data-go]');
    const nav = cible.closest('.side-nav > [data-nav]'), onglet = cible.closest('#tabs > [data-tab]');
    const carteFil = cible.closest('[data-thread-go], [data-goto-thread]');
    const rc = cible.closest('[data-rc-ouvrir]'); // Récents : ligne de la barre, carte du tableau, ligne de la liste
    const msg = messageDe(cible);
    if (sel) blocs.push(entreesSelection(sel, false));
    const fich = cible.closest(FICHIERS);
    if (fich) blocs.push(entreesFichier(fich, { copier, ouvrir: () => fich.click() }));
    // Où est-il ? explorateur Jacquard, Explorateur Windows, appli du PC, chemin du PC (web/actions-fichier.js, 04/12).
    const fc = fich ? fichierDe(fich) : null, cx = !fich && cible.closest('[data-chemin-x]');
    if (fc) blocs.push(entreesOu({ chemin: fc.rel, pid: fc.pid }));
    else if (cx) blocs.push(entreesOu({ chemin: cx.dataset.cheminX.replace(/&amp;/g, '&'), pid: S().pid, dossier: /[\\/]$/.test(cx.dataset.cheminX) }));
    if (a) blocs.push(entreesLien(a, !!fich));
    if (pre && !sel) blocs.push(entreesCode(pre));
    if (img) blocs.push(entreesImage(img));
    if (carteFil) { const [pid, tid] = (carteFil.dataset.threadGo || carteFil.dataset.gotoThread).split(':'); blocs.push([{ t: 'Ouvrir le fil', i: 'ouvrir', f: () => X.go({ pid: pid || S().pid, tid }) }, { t: 'Copier le lien du fil', i: 'lien', f: () => copier(lienVers(hashFil(pid || S().pid, tid)), 'Lien copié') }]); }
    if (rc) {
      const [pid, tid] = rc.dataset.rcOuvrir.split(':'), cle = rc.dataset.rcRelance;
      blocs.push([{ titre: rc.querySelector('.rc-t')?.innerText.trim() || 'Fil' },
        { t: 'Ouvrir le fil', i: 'ouvrir', f: () => X.go({ pid, tid }) },
        ...(cle ? [{ t: 'Relancer', i: 'recharger', f: () => relancer(cle) }] : []),
        ...(rc.querySelector('[data-rc-masquer]') ? [{ t: 'Masquer des Récents', i: 'archiver', f: () => masquerRecents([tid]) }] : []),
        ...(rc.querySelector('[data-rc-remettre]') ? [{ t: 'Remettre dans les Récents', i: 'recharger', f: () => masquerRecents([tid], { afficher: true }) }] : []),
        ...(X.bureau() ? [] : [{ t: 'Ouvrir dans un nouvel onglet', i: 'ouvrir', f: () => nouvelleFenetre(hashFil(pid, tid)) }]),
        { t: 'Copier le lien du fil', i: 'lien', f: () => copier(lienVers(hashFil(pid, tid)), 'Lien copié') }]);
    }
    if (fil) blocs.push(entreesFil(fil));
    else if (proj) blocs.push(entreesProjet(proj));
    else if (nav) blocs.push(entreesNav(nav));
    else if (onglet) blocs.push(entreesOnglet(onglet));
    if (msg) blocs.push(entreesMessage(msg, sel));
    if (!blocs.length || (!fil && !proj && !nav && !onglet && !msg && !a && !img && !pre && !fich && !cx && !rc)) blocs.push(entreesPage());
  }
  const entrees = blocs.filter(b => b.length).flatMap((b, i) => i ? ['-', ...b] : b);
  if (!X.bureau()) entrees.push('-', { t: 'Maj + clic droit : menu du navigateur', i: 'plus', off: true });
  if (!entrees.length) return false;
  DERNIER = { cible, x, y, focus: document.activeElement };
  rendre(entrees, x, y);
  return true;
}

/** Menu fait d'entrées données (bouton « … » de l'aperçu, dossier d'un fichier cité) : même apparence que le clic droit. */
export function ouvrirMenuAvec(entrees, ancre, x, y) {
  if (x == null) { const r = ancre.getBoundingClientRect(); x = r.left; y = r.bottom + 4; }
  DERNIER = { cible: ancre, x, y, focus: document.activeElement };
  rendre(entrees, x, y);
}

// Ouverture depuis un appui long (barre-modifiable.js) ou le clavier (touche Menu, Maj+F10).
export function ouvrirMenu(cible, x, y) {
  derniereSel = '';
  if (x == null) { const r = cible.getBoundingClientRect(); x = r.left + Math.min(24, r.width / 2); y = r.bottom - 4; }
  ouvrirSur(cible, x, y);
}

function texteSelectionne(cible) {
  const s = getSelection?.();
  if (!s || s.isCollapsed) return '';
  const t = s.toString().trim();
  if (!t) return '';
  // La sélection doit concerner l'endroit du clic (ou être dans la même zone), pas un vieux bout de texte ailleurs.
  try { if (s.rangeCount && !s.getRangeAt(0).intersectsNode(cible) && !s.getRangeAt(0).commonAncestorContainer.contains?.(cible)) { const z = cible.closest('#view, #right, #side, #modal, #apercu'); if (!z || !z.contains(s.anchorNode)) return ''; } } catch {}
  return t;
}

export function installerMenuContextuel(deps) {
  if (X) return;
  X = deps;
  document.addEventListener('contextmenu', e => {
    if (e.shiftKey && !X.bureau()) { fermerMenu(false); return; } // Maj + clic droit : le menu du navigateur
    if (e.defaultPrevented) return;
    const cible = e.target instanceof Element ? e.target : e.target?.parentElement;
    if (!cible) return;
    // Au doigt, dans un message : on laisse la sélection et le menu du téléphone.
    if (e.pointerType === 'touch' || (e.sourceCapabilities?.firesTouchEvents)) { if (!cible.closest('#side, #tabs, ' + PASTILLES)) return; }
    // Fenêtre de connexion, phrase de passe : menu du système.
    if (cible.closest('#login, #confiance, #boite, input[type=password]')) return;
    derniereSel = texteSelectionne(cible);
    if (ouvrirSur(cible, e.clientX, e.clientY)) e.preventDefault();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      const c = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
      if (c && !c.closest('#ctxmenu')) { e.preventDefault(); derniereSel = texteSelectionne(c); ouvrirMenu(c); }
      return;
    }
    if (!el) return;
    const items = [...el.querySelectorAll('.cm-item:not([disabled]):not([hidden])')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (pile.length) { pile.pop(); ouvrirSur(DERNIER.cible, DERNIER.x, DERNIER.y); } else fermerMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Enter' && document.activeElement?.classList.contains('cm-champ')) { e.preventDefault(); e.stopImmediatePropagation(); items[0]?.click(); }
    else if (e.key === 'Tab') { e.preventDefault(); }
  }, { capture: true });
  document.addEventListener('pointerdown', e => { if (el && !e.target.closest?.('#ctxmenu')) fermerMenu(false); }, { capture: true });
  window.addEventListener('blur', () => fermerMenu(false));
  window.addEventListener('resize', () => fermerMenu(false));
  document.addEventListener('scroll', e => { if (el && !el.contains(e.target) && Date.now() - Number(el.dataset.t || 0) > 300) fermerMenu(false); }, { capture: true, passive: true });
}

// Pour le menu « ⋯ » d'un message (aussi au doigt) : copier / citer / répondre.
export const actionsMessage = { copier, citerDansSaisie };
