// « Récents » (30/11/2026, demande de l’utilisateur) : retrouver d'un coup d'œil la conversation qu'il menait avec son agent,
// quel que soit le projet. En haut de la barre de gauche, repliable (mémorisé sur l'appareil).
// Sélecteur (30/11 soir, retour de l’utilisateur : « beaucoup trop de longueur, l'ordre n'est pas forcément le bon » ; pas de
// tableau en colonnes, trois listes à la fois c'est l'enfer) :
//   - en tête, 4 pastilles : À toi N · En cours N · Échecs N · Finis ; un clic n'affiche QUE cette liste ;
//   - Ctrl/Cmd + clic (appui long au doigt) en combine deux ;
//   - liste : une ligne par fil (pastille d'état, titre, temps), projet et motif au survol, 6 lignes au plus puis « + N » ;
//   - pastille par défaut : « À toi » s'il y a quelque chose, sinon le dernier choix (gardé sur l'appareil,
//     localStorage jacquard.recents-filtre) ; les Épinglés restent visibles sans défiler (écran de 900 px) ;
//   - Relancer : au survol de la ligne, ou dans le menu du clic droit (menu-contextuel.js).
// « Tout voir » (#/recents) : le même sélecteur et la même liste dans la zone principale, en plus grand, sans limite de
// lignes (avec recherche et les fils lancés par les agents en option).
// Par défaut, seulement les fils où l’utilisateur a écrit ; un sous-fil lancé par un agent n'apparaît que s'il attend sa
// réponse ou a échoué, rattaché discrètement à son fil parent.
// Rail étroit (761-1199 px) : une icône avec le compteur « attend ta réponse » ; téléphone : lignes compactes dans le
// tiroir et compteur sur le bouton ☰. Côté serveur : server/recents.mjs, GET /api/recents. Mise à jour en direct par
// les événements existants (busy, message, demande, tâche, file), regroupés.
// Aussi ici (petit branchement de la barre) : « Plus… » des fils d'un projet (data-fils-plus), état gardé sur l'appareil.
// Masquer (01/12, « il faut qu'on puisse dégager ce qu'on ne veut plus voir ») : × au survol d'une ligne, « Masquer des
// Récents » au clic droit (appui long au doigt), « Tout effacer » sous les listes Échecs et Finis. Rien n'est supprimé :
// le fil revient s'il s'y passe du nouveau ; « Tout voir › Montrer les masqués » pour le remettre à la main.

let X = null;              // { api, esc, toast, ouvrirFil(pid, tid), courant(), renderSide() }
let D = null;              // dernière liste de la barre
let P = null;              // page « Tout voir » (#/recents) : { q, agents, masques, limite, data }
let SEL = null;            // pastilles choisies (1 ou 2 états), partagées par la barre et la page
let minuteur = null, enVol = false;

const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('jacquard.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('jacquard.' + k, JSON.stringify(v)); } catch {} },
};
export const NOMS = { attend: 'Attend ta réponse', en_cours: 'En cours', echec: 'En échec', fini: 'Fini' };
const ORDRE = ['attend', 'en_cours', 'echec', 'fini'];
const PASTILLES = { attend: 'À toi', en_cours: 'En cours', echec: 'Échecs', fini: 'Finis' };
const VIDE = { attend: 'rien n’attend ta réponse', en_cours: 'aucun agent ne travaille', echec: 'aucun échec', fini: 'rien de fini' };
const LIGNES_DEFAUT = 12, LIGNES_MIN = 3, LIGNES_PLAFOND = 40, HAUTEUR_LIGNE = 28;
let LIGNES_MAX = LIGNES_DEFAUT;
import { poigneeSepHtml, installerPoigneeSep } from '/poignee-sep.js';
import { vueEtat } from '/fils-roles.js';
// Groupes de dates de la barre (comme les conversations de Claude) : Aujourd'hui, Hier, 7 derniers jours, Plus ancien.
function jourDe(iso, maintenant = new Date()) {
  const d = new Date(iso); if (!isFinite(d)) return 'Plus ancien';
  const minuit = new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate()).getTime();
  if (d.getTime() >= minuit) return 'Aujourd’hui';
  if (d.getTime() >= minuit - 86400e3) return 'Hier';
  if (d.getTime() >= minuit - 6 * 86400e3) return '7 derniers jours';
  return 'Plus ancien';
}
export const _jourDe = jourDe;   // test sans navigateur
function parDate(l) {
  let html = '', courant = null;
  for (const f of l) { const j = jourDe(f.activite); if (j !== courant) { courant = j; html += `<div class="rc-jour">${j}</div>`; } html += ligneCompacte(f); }
  return html;
}

export function installerRecents(ctx) {
  X = ctx;
  LIGNES_MAX = Math.max(LIGNES_MIN, Math.min(LIGNES_PLAFOND, Number(LS.get('recents-lignes', LIGNES_DEFAUT)) || LIGNES_DEFAUT));
  // La ligne sous les Récents est la poignée (01/12) : ⇕ au survol, glisser pour voir plus ou moins de conversations.
  installerPoigneeSep('recents', { get: () => LIGNES_MAX, set: n => { LIGNES_MAX = n; LS.set('recents-lignes', n); }, min: LIGNES_MIN, max: LIGNES_PLAFOND, replie: 5, hauteur: HAUTEUR_LIGNE, rendre: () => rendreBarre() });
  const sec = document.getElementById('sec-recents');
  if (sec) sec.classList.toggle('plie', !!LS.get('recents-plie', false));
  majPli();
  chargerRecents();
  setInterval(() => { if (!document.hidden) chargerRecents(); }, 30000);
  setInterval(() => { if (!document.hidden) majTemps(); }, 30000);
  document.addEventListener('click', surClic);
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('[data-rc-ouvrir]') && !e.target.closest('button')) { e.preventDefault(); ouvrir(e.target.closest('[data-rc-ouvrir]')); } });
  installerAppuiLong();
}
export const recents = () => D;

export async function chargerRecents() {
  if (!X || enVol) return;
  enVol = true;
  try { D = await X.api('/api/recents?limite=15'); } catch { enVol = false; return; }
  enVol = false;
  rendreBarre();
  if (P && document.getElementById('rcp')) chargerPage();
}
// Événement du serveur : fil qui démarre ou finit, message, demande ouverte ou fermée, tâche, file → relecture groupée.
export function surEvRecents(ev) {
  const utile = ['busy', 'demande', 'recents', 'permission', 'permission_fin', 'task', 'queue', 'thread', 'envoi', 'pause_filet', 'budget'].includes(ev.type)
    || (ev.type === 'message' && ev.message?.role !== 'assistant-partiel');
  if (!utile) return;
  clearTimeout(minuteur); minuteur = setTimeout(chargerRecents, ev.type === 'busy' || ev.type === 'demande' ? 300 : 900);
}

// ---------- Choix des pastilles ----------
// Au premier affichage : « À toi » s'il y a quelque chose, sinon le dernier choix. Ensuite, le choix de l’utilisateur reste.
function initSel(compteurs) {
  if (SEL) return;
  const garde = LS.get('recents-filtre', null);
  const ok = Array.isArray(garde) ? garde.filter(k => ORDRE.includes(k)).slice(0, 2) : [];
  SEL = compteurs?.attend > 0 ? ['attend'] : ok.length ? ok : ['attend'];
}
function choisir(k, combiner) {
  if (!ORDRE.includes(k)) return;
  if (!combiner) SEL = [k];
  else if (SEL.includes(k)) { if (SEL.length > 1) SEL = SEL.filter(x => x !== k); }
  else SEL = [SEL.at(-1), k].filter(Boolean);
  SEL.sort((a, b) => ORDRE.indexOf(a) - ORDRE.indexOf(b));
  LS.set('recents-filtre', SEL);
  rendreBarre();
  if (P && document.getElementById('rcp')) rendrePage();
}
const selection = fils => fils.filter(f => SEL.includes(f.etat))
  .sort((a, b) => ORDRE.indexOf(a.etat) - ORDRE.indexOf(b.etat) || String(b.activite).localeCompare(String(a.activite)));
function selecteur(compteurs, { page = false } = {}) {
  return `<div class="rc-sel${page ? ' rc-sel-page' : ''}" role="group" aria-label="Quelle liste montrer">${ORDRE.map(k => {
    const on = SEL.includes(k), n = k === 'fini' ? 0 : compteurs?.[k] || 0;
    return `<button type="button" class="rc-pil e-${k}${on ? ' on' : ''}" data-rc-pil="${k}" aria-pressed="${on}" title="${NOMS[k]}${n ? ` : ${n}` : ''} — Ctrl+clic (appui long au doigt) pour combiner avec une autre liste"><span class="rc-pt" aria-hidden="true"></span><span class="rc-pn">${PASTILLES[k]}</span>${n ? `<b class="rc-pc">${n}</b>` : ''}</button>`;
  }).join('')}</div>`;
}
const videTexte = () => SEL.map(k => VIDE[k]).join(', ').replace(/^./, c => c.toUpperCase()) + '.';
// Appui long au doigt sur une pastille = la combiner (comme Ctrl+clic) ; le menu du clic droit n'y apparaît pas.
let appui = null, ignorerClic = false;
function installerAppuiLong() {
  document.addEventListener('pointerdown', e => {
    ignorerClic = false; // nouveau geste
    const b = e.target.closest?.('[data-rc-pil]'); if (!b || e.pointerType === 'mouse') return;
    clearTimeout(appui?.t);
    appui = { x: e.clientX, y: e.clientY, t: setTimeout(() => { ignorerClic = true; appui = null; choisir(b.dataset.rcPil, true); try { navigator.vibrate?.(15); } catch {} }, 450) };
  });
  document.addEventListener('pointermove', e => { if (appui && Math.hypot(e.clientX - appui.x, e.clientY - appui.y) > 10) { clearTimeout(appui.t); appui = null; } });
  for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { if (appui) { clearTimeout(appui.t); appui = null; } });
  window.addEventListener('contextmenu', e => {
    const b = e.target.closest?.('[data-rc-pil]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (e.ctrlKey && !appui && !ignorerClic) choisir(b.dataset.rcPil, true); // Mac : Ctrl+clic arrive en clic droit
  }, { capture: true });
}

// ---------- Mise en forme ----------
const temps = iso => {
  const ms = Date.now() - Date.parse(iso || '');
  if (!isFinite(ms)) return '';
  const m = Math.round(ms / 60000);
  if (m < 1) return 'à l’instant';
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h`;
  const j = Math.round(h / 24);
  return j === 1 ? 'hier' : j < 30 ? `${j} j` : new Date(iso).toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short' });
};
const titreLong = iso => { try { return new Date(iso).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const VERROU = '<svg class="rc-ic" viewBox="0 0 24 24" aria-label="sensible"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const cleRelancer = f => f.etat === 'echec' && f.relancer ? (f.relancer === 'tache' && f.tache ? 'tache:' + f.tache : 'fil:' + f.id) : '';
const etatTexte = f => f.etat === 'fini' ? (f.detail || '') : (f.detail || NOMS[f.etat]);
const infoBulle = f => `${f.titre} — ${vueEtat(f.statut || f.etat).nom}\n${[f.sous_fil && f.parent ? `${f.projet} · sous-fil de « ${f.parent.titre} »` : f.projet, etatTexte(f)].filter(Boolean).join(' · ')}\n${titreLong(f.activite)}`;
const boutonMasquer = f => f.masque
  ? `<button type="button" class="rc-remettre" data-rc-remettre="${X.esc(f.id)}" title="Remettre dans les Récents">Remettre</button>`
  : f.etat === 'en_cours' ? '' : `<button type="button" class="rc-masquer" data-rc-masquer="${X.esc(f.id)}" title="Masquer des Récents (il revient s’il se passe du nouveau)" aria-label="Masquer des Récents">×</button>`;
const boutonRelancer = cle => cle ? `<button type="button" class="rc-relancer" data-rc-relancer="${X.esc(cle)}" title="Refaire la dernière demande de ce fil">Relancer</button>` : '';

// Une ligne par fil : pastille d'état, titre, temps ; projet et motif au survol ; Relancer au survol.
function ligneCompacte(f) {
  const { esc } = X;
  const cle = cleRelancer(f);
  return `<div class="rc-l rc-1 e-${f.etat}${X.courant?.() === f.id ? ' actif' : ''}${f.sous_fil && !f.de_proprio ? ' rc-sous' : ''}${f.non_lu ? ' non-lu' : ''}" data-rc-ouvrir="${esc(f.project_id + ':' + f.id)}"${cle ? ` data-rc-relance="${esc(cle)}"` : ''} role="link" tabindex="0" title="${esc(infoBulle(f))}">
    <span class="rc-pt etat-pastille" data-etat-vis="${esc(f.statut || f.etat)}" aria-hidden="true"></span>${f.sous_fil && f.parent ? '<i class="rc-fl" aria-hidden="true">↳</i>' : ''}<span class="rc-t">${f.sensible ? VERROU : ''}${esc(f.titre || 'Fil')}</span><span class="etat-lecteur">${esc(vueEtat(f.statut || f.etat).nom)}</span><span class="rc-d" data-rc-temps="${esc(f.activite || '')}">${esc(temps(f.activite))}</span>${boutonRelancer(cle)}${boutonMasquer(f)}</div>`;
}

function rendreBarre() {
  const z = document.getElementById('recents'); if (!z || !D) return;
  initSel(D.compteurs);
  const n = D.compteurs?.attend || 0;
  // Barre : tous les fils, du plus récent au plus ancien, groupés par jour ; l'état se lit à la pastille de couleur (et au
  // survol). Le tri par état est à droite (panneau) et dans « Tout voir » (01/12).
  const l = [...D.fils].sort((a, b) => String(b.activite).localeCompare(String(a.activite))), reste = Math.max(0, l.length - LIGNES_MAX);
  z.innerHTML = `<div class="rc-liste rc-chrono">${l.length ? parDate(l.slice(0, LIGNES_MAX)) : '<div class="rc-vide">Aucune conversation récente.</div>'}${reste ? `<div class="rc-pied"><a class="rc-plus" href="#/recents" title="Tout voir">+ ${reste}</a></div>` : ''}</div>${poigneeSepHtml('recents', `Glisser pour voir plus ou moins de conversations (${LIGNES_MAX}) · clic : replier / déplier`)}`;
  // Compteur « attend ta réponse » : en-tête de la section, icône du rail, bouton ☰ du téléphone.
  for (const id of ['rc-attn', 'nav-recents-n', 'rc-menu-n']) {
    const b = document.getElementById(id); if (!b) continue;
    b.hidden = !n; b.textContent = n ? String(n) : '';
    b.title = n ? `${n} conversation${n > 1 ? 's' : ''} attend${n > 1 ? 'ent' : ''} ta réponse` : '';
  }
}
export function rafraichirActif() { rendreBarre(); }

function majPli() {
  const sec = document.getElementById('sec-recents'); if (!sec) return;
  const b = sec.querySelector('[data-rc-pli]'); if (b) b.setAttribute('aria-expanded', String(!sec.classList.contains('plie')));
}
function majTemps() { document.querySelectorAll('[data-rc-temps]').forEach(d => { d.textContent = temps(d.dataset.rcTemps); }); }

// « Tout effacer » : seulement sous Échecs et Finis (ce qui attend une réponse ou travaille ne se balaie pas d'un coup).
const effacable = l => l.filter(f => !f.masque && (f.etat === 'echec' || f.etat === 'fini'));
const boutonEffacer = l => { const e = effacable(l); return e.length >= 2 ? `<button type="button" class="rc-effacer" data-rc-effacer title="Masquer ces ${e.length} fils des Récents (rien n’est supprimé)">Tout effacer</button>` : ''; };
/** Masque des fils des Récents ; retire les lignes tout de suite, puis relit. Annulable juste après. */
export async function masquer(ids, { afficher = false } = {}) {
  ids = [...new Set(ids)].filter(Boolean); if (!ids.length) return;
  if (!afficher && D?.fils) { D.fils = D.fils.filter(f => !ids.includes(f.id)); rendreBarre(); }
  if (!afficher && P?.data?.fils && !P.masques) { P.data.fils = P.data.fils.filter(f => !ids.includes(f.id)); rendrePage(); }
  try { await X.api('/api/recents/masquer', { method: 'POST', body: { ids, afficher } }); }
  catch (err) { X.toast(err.message, 'bad'); }
  if (!afficher) X.toast(`${ids.length > 1 ? `${ids.length} fils masqués` : 'Masqué'} des Récents (Tout voir › Montrer les masqués pour remettre)`);
  else X.toast(ids.length > 1 ? `${ids.length} fils remis` : 'Remis dans les Récents');
  chargerRecents(); if (P && document.getElementById('rcp')) chargerPage();
}

// ---------- Page « Tout voir » (#/recents) : même sélecteur, même liste, en grand et sans limite ----------
export function renderRecentsPage(v) {
  P = P || { q: '', agents: false, masques: false, limite: 200, data: null };
  const { esc } = X;
  v.innerHTML = `<div class="pane rcp" id="rcp">
    <div class="rcp-h"><h1>Récents</h1><span class="muted">Tes conversations, tous projets confondus. Ctrl+clic (appui long au doigt) sur une pastille pour combiner deux listes.</span></div>
    <div class="rcp-barre">
      <div id="rcp-sel"></div>
      <input type="search" id="rcp-q" placeholder="Chercher un fil ou un projet…" value="${esc(P.q)}" autocomplete="off">
      <label class="check rcp-agents"><input type="checkbox" id="rcp-agents" ${P.agents ? 'checked' : ''}> Montrer aussi les fils lancés par les agents</label>
      <label class="check rcp-agents"><input type="checkbox" id="rcp-masques" ${P.masques ? 'checked' : ''}> Montrer les masqués</label>
    </div>
    <div id="rcp-liste"><div class="muted">Chargement…</div></div>
  </div>`;
  let t = null;
  document.getElementById('rcp-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { P.q = e.target.value; P.limite = 200; chargerPage(); }, 250); });
  document.getElementById('rcp-agents').addEventListener('change', e => { P.agents = e.target.checked; chargerPage(); });
  document.getElementById('rcp-masques').addEventListener('change', e => { P.masques = e.target.checked; chargerPage(); });
  if (P.data) rendrePage();
  chargerPage();
}
async function chargerPage() {
  const qs = new URLSearchParams({ tout: '1', limite: String(P.limite) });
  if (P.q) qs.set('q', P.q); if (P.agents) qs.set('agents', '1'); if (P.masques) qs.set('masques', '1');
  let r; try { r = await X.api('/api/recents?' + qs); } catch (e) { const z = document.getElementById('rcp-liste'); if (z) z.innerHTML = `<p class="muted">${X.esc(e.message)}</p>`; return; }
  P.data = r;
  rendrePage();
}
function rendrePage() {
  const z = document.getElementById('rcp-liste'), s = document.getElementById('rcp-sel'); if (!z || !P?.data) return;
  const r = P.data;
  initSel(r.compteurs);
  if (s) s.innerHTML = selecteur(r.compteurs, { page: true });
  const l = selection(r.fils).sort((a, b) => String(b.activite).localeCompare(String(a.activite)));
  z.innerHTML = `<div class="rc-liste rc-liste-page">${l.length ? parDate(l) : `<p class="muted">${P.q ? 'Aucun fil ne correspond.' : videTexte()}</p>`}${boutonEffacer(l) ? `<div class="rc-pied">${boutonEffacer(l)}</div>` : ''}</div>`
    + (r.total > r.fils.length ? `<button class="btn rcp-plus" data-rcp-plus>Afficher plus</button>` : '');
}

// Relancer un fil (ou une tâche) en échec : bouton au survol, ou menu du clic droit.
export async function relancer(cle, bouton = null) {
  const [type, id] = String(cle || '').split(':');
  if (!id) return;
  if (bouton) bouton.disabled = true;
  try {
    if (type === 'tache') await X.api(`/api/tasks/${id}/lancer`, { method: 'POST', body: { sel: 'auto' } });
    else await X.api(`/api/threads/${id}/relancer`, { method: 'POST', body: {} });
    X.toast('Relancé');
  } catch (err) { X.toast(err.message, 'bad'); if (bouton) bouton.disabled = false; }
  chargerRecents();
}

// ---------- Clics ----------
function ouvrir(el) { const [pid, tid] = el.dataset.rcOuvrir.split(':'); X.ouvrirFil(pid, tid); }
async function surClic(e) {
  const t = e.target;
  const pli = t.closest?.('[data-rc-pli]');
  if (pli) { const sec = document.getElementById('sec-recents'); sec.classList.toggle('plie'); LS.set('recents-plie', sec.classList.contains('plie')); majPli(); return; }
  const ad = t.closest?.('[data-ar-desc]');
  if (ad) { e.preventDefault(); e.stopPropagation(); const o = !LS.get('ar-desc', false); LS.set('ar-desc', o); const d = document.querySelector('#scope .ar-desc'); if (d) d.hidden = !o; ad.setAttribute('aria-expanded', String(o)); return; }
  const fp = t.closest?.('[data-fils-plus]');
  if (fp) { e.preventDefault(); LS.set('fils-tous', !LS.get('fils-tous', false)); X.renderSide?.(); return; }
  const pil = t.closest?.('[data-rc-pil]');
  if (pil) {
    e.preventDefault();
    if (ignorerClic) { ignorerClic = false; return; } // déjà traité par l'appui long (ou Ctrl+clic du Mac)
    const k = pil.dataset.rcPil;
    choisir(k, e.ctrlKey || e.metaKey);
    document.querySelector(`${pil.closest('#rcp') ? '#rcp-sel' : '#recents'} [data-rc-pil="${k}"]`)?.focus();
    return;
  }
  const mq = t.closest?.('[data-rc-masquer]');
  if (mq) { e.preventDefault(); e.stopPropagation(); masquer([mq.dataset.rcMasquer]); return; }
  const rm = t.closest?.('[data-rc-remettre]');
  if (rm) { e.preventDefault(); e.stopPropagation(); masquer([rm.dataset.rcRemettre], { afficher: true }); return; }
  if (t.closest?.('[data-rc-effacer]')) {
    e.preventDefault(); e.stopPropagation();
    const page = !!t.closest('#rcp'), l = effacable(selection(page ? P?.data?.fils || [] : D?.fils || []));
    masquer(l.map(f => f.id)); return;
  }
  const rl = t.closest?.('[data-rc-relancer]');
  if (rl) { e.preventDefault(); e.stopPropagation(); relancer(rl.dataset.rcRelancer, rl); return; }
  if (t.closest?.('[data-rcp-plus]')) { P.limite += 200; chargerPage(); return; }
  const o = t.closest?.('[data-rc-ouvrir]');
  if (o) { e.preventDefault(); ouvrir(o); }
}
