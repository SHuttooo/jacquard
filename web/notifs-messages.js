// Notifications de messages + interrupteur « silencieux » (06/12), partagés par la barre du haut de Jacquard (app.js),
// la page Messagerie (boite.js) et l'aperçu autonome. Un seul état par page (module ES chargé une fois).
// Gestes : « Ouvrir » (la conversation), « Répondre » (ouvre la zone de réponse), « Plus tard » (revient dans 1 h).
// Aucun bouton n'agit sur un message (ni lu, ni archive, ni envoi) : il faut ouvrir.
const N = {
  api: null, esc: s => String(s ?? ''), toast: () => {}, confirmer: async () => true, demo: false,
  aller: h => { location.hash = h; },
  notifs: [], non_vues: 0, reglages: null, modes: { sans_ia: 'Sans IA', ia: 'Résumé IA' },
  silence: { actif: false, mode: null, jusqu: null }, menuSilence: false, abonnes: new Set(), charge: null,
};
export const MODES_SILENCE = { '1h': '1 h', demain8h: 'Jusqu’à demain 8 h', toujours: 'Jusqu’à ce que je rallume' };

export function configurerNotifs(o = {}) { Object.assign(N, Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))); return N; }
export const etatNotifs = () => N;
export function surChangement(f) { N.abonnes.add(f); return () => N.abonnes.delete(f); }
const prevenir = () => { for (const f of N.abonnes) { try { f(N); } catch {} } };
const dq = () => (N.demo ? '?demo=1' : '');

export async function chargerNotifs() {
  if (!N.api) return N;
  if (N.charge) return N.charge;
  N.charge = (async () => {
    try { const r = await N.api(`/api/boite/notifs${dq()}`); Object.assign(N, { notifs: r.notifs || [], non_vues: r.non_vues || 0, reglages: r.reglages || N.reglages, modes: r.modes || N.modes }); } catch {}
    try { N.silence = await N.api('/api/push/silence'); } catch {}
    N.charge = null; prevenir(); return N;
  })();
  return N.charge;
}

const quand = iso => { const d = new Date(iso), m = Math.round((Date.now() - d) / 60e3); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 24 * 60 ? `il y a ${Math.round(m / 60)} h` : d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR')); };
const finTexte = s => !s.actif ? '' : s.jusqu === 'toujours' ? 'jusqu’à ce que tu rallumes' : `jusqu’à ${new Date(s.jusqu).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`;

// ---------- Interrupteur global ----------
const ICONE = off => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>${off ? '<path d="M3 3l18 18"/>' : ''}</svg>`;
export function boutonSilenceHtml({ classe = 'icon-btn' } = {}) {
  const s = N.silence, esc = N.esc;
  const titre = s.actif ? `Notifications : silencieux ${finTexte(s)}. Clic : rallumer` : 'Notifications : marche. Clic : silencieux';
  return `<span class="nm-sil-zone"><button type="button" class="${classe} nm-sil${s.actif ? ' off' : ''}" data-silence aria-pressed="${!!s.actif}" title="${esc(titre)}" aria-label="${esc(titre)}">${ICONE(s.actif)}<span class="nm-sil-txt">${s.actif ? 'Silencieux' : 'Notifications'}</span></button>${N.menuSilence ? `<div class="nm-sil-menu" role="menu" aria-label="Durée du silence">
    <div class="nm-sil-h">Silencieux… <span class="muted">${esc(finTexte(s))}</span></div>
    ${Object.entries(MODES_SILENCE).map(([k, l]) => `<button type="button" role="menuitemradio" aria-checked="${s.mode === k}" data-silence-mode="${k}">${esc(l)}</button>`).join('')}
    <button type="button" class="nm-sil-ok" data-silence-fermer>OK</button></div>` : ''}</span>`;
}
async function reglerSilence(mode) {
  try { N.silence = await N.api('/api/push/silence', { method: 'PUT', body: { mode } }); } catch (e) { N.toast(e.message, 'bad'); }
  prevenir();
}

// ---------- Onglet « Quoi de neuf » du panneau de droite ----------
// Fil d'actualité groupé par heure : nouveaux messages, récapitulatifs des mails automatiques, imports (et plus tard
// les nouvelles de Jacquard). JAMAIS dans « T'attend », qui ne montre que ce qui attend un geste.
const ICR = { message: '✉', prive: '🔒', groupe_auto: '⋯', import: '⇣' };
function carte(n) {
  const esc = N.esc, ouvrable = !!n.conv;
  return `<article class="nm-c${n.vue ? ' vue' : ''}${n.silencieuse ? ' sil' : ''}" data-nm="${n.id}">
    <div class="nm-h"><span class="nm-ic" aria-hidden="true">${ICR[n.type] || '✉'}</span><b>${esc(n.titre)}</b>${n.nb > 1 && n.type === 'message' ? `<span class="nm-nb" title="${n.nb} messages">${n.nb}</span>` : ''}<span class="grow"></span><span class="muted nm-q">${esc(heure(n.quand))}</span></div>
    ${n.objet ? `<div class="nm-obj">${esc(n.objet)}</div>` : ''}${n.ligne ? `<div class="nm-l">${esc(n.ligne)}${n.mode === 'ia' ? ' <span class="nm-ia" title="Phrase écrite par un petit modèle ; lecture notée dans « Ce que Jacquard a lu »">IA</span>' : ''}</div>` : ''}
    ${n.push === 'calme' ? '<div class="nm-note muted">heures calmes : rien sur le téléphone</div>' : n.push === 'silence' ? '<div class="nm-note muted">reçue en silencieux</div>' : ''}
    <div class="nm-b"><button type="button" class="btn sm" data-nm-ouvrir="${n.id}">Ouvrir</button>${ouvrable ? `<button type="button" class="btn sm" data-nm-repondre="${n.id}">Répondre</button>` : ''}${n.etat === 'nouvelle' ? `<button type="button" class="btn sm ghost" data-nm-plustard="${n.id}" title="La remettre en haut dans 1 h">Plus tard</button>` : ''}</div></article>`;
}
const heure = iso => new Date(iso).toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { hour: '2-digit', minute: '2-digit' });
export function trancheHeure(iso, maintenant = new Date()) {
  const d = new Date(iso), j = x => x.toDateString();
  const hier = new Date(maintenant); hier.setDate(hier.getDate() - 1);
  const jour = j(d) === j(maintenant) ? 'Aujourd’hui' : j(d) === j(hier) ? 'Hier' : d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { weekday: 'long', day: 'numeric', month: 'long' });
  return `${jour}, ${d.getHours()} h`;
}
export function quoiDeNeufHtml() {
  const esc = N.esc, groupes = new Map();
  for (const n of N.notifs) { const k = trancheHeure(n.quand); if (!groupes.has(k)) groupes.set(k, []); groupes.get(k).push(n); }
  return `<div class="nm-neuf">
    <div class="nm-neuf-h">${boutonSilenceHtml({ classe: 'btn sm' })}<span class="grow"></span>${N.non_vues ? `<button type="button" class="btn sm ghost" data-nm-vues>Tout marquer vu</button>` : ''}</div>
    ${N.silence.actif ? `<p class="muted nm-neuf-sil">Silencieux ${esc(finTexte(N.silence))} : rien ne sonne, tout arrive ici.</p>` : ''}
    ${[...groupes].map(([k, l]) => `<section class="nm-tranche"><h4>${esc(k)}</h4>${l.map(carte).join('')}</section>`).join('')
      || '<div class="pd-vide nm-vide">Rien de neuf pour l’instant. Les messages reçus (mails, Instagram, Discord, imports) arriveront ici.</div>'}
    <p class="muted nm-pied">Jacquard ne fait rien seul : ouvrir, répondre, archiver, c’est toujours toi.</p></div>`;
}
export async function marquerToutVu() { if (!N.non_vues) return; try { await N.api('/api/boite/notifs/vues', { method: 'POST', body: N.demo ? { demo: true } : {} }); } catch {} await chargerNotifs(); }

// ---------- Réglages (menu ⋯ d'un compte, Réglages › Messagerie) ----------
export const reglageCompte = cle => ({ actif: true, resume: 'sans_ia', ...((N.reglages?.comptes || {})[String(cle).toLowerCase()] || {}) });
export function menuCompteHtml(cle) {
  const r = reglageCompte(cle), esc = N.esc;
  return `<label class="bx-discret"><input type="checkbox" data-nm-compte-actif="${esc(cle)}" ${r.actif ? 'checked' : ''}> Notifications</label>
    <label class="bx-discret">Contenu <select data-nm-compte-resume="${esc(cle)}" ${r.actif ? '' : 'disabled'}>${Object.entries(N.modes).map(([k, l]) => `<option value="${k}" ${r.resume === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
}
export function reglagesHtml(comptes = []) {
  const g = N.reglages || { auto_groupes: true, auto_intervalle_min: 60, calme: { actif: true, debut: '23:00', fin: '08:00' } }, esc = N.esc;
  return `<h4>Notifications de messages</h4>
    <p class="muted" style="margin-top:0">Une notification courte à chaque message reçu (mails, Instagram, Discord en direct ; un récapitulatif à l’import pour WhatsApp, Telegram, SMS…). Elle n’a que « Ouvrir », « Répondre » et « Plus tard » : Jacquard ne fait jamais rien seul. Conversations privées (N3) : « Nouveau message privé », sans contenu ni IA.</p>
    <div class="reg-row"><span><span class="lbl">Interrupteur général</span><div class="sub">${N.silence.actif ? `silencieux ${esc(finTexte(N.silence))}` : 'marche'}</div></span>${boutonSilenceHtml({ classe: 'btn sm' })}</div>
    <div class="reg-row"><span><span class="lbl">Mails automatiques groupés</span><div class="sub">newsletters, alertes, banques, noreply : jamais un par un, un récapitulatif au plus</div></span><span><select data-nm-g="auto_intervalle_min" aria-label="Fréquence du récapitulatif" ${g.auto_groupes ? '' : 'disabled'}>${[30, 60, 120, 240, 1440].map(m => `<option value="${m}" ${g.auto_intervalle_min === m ? 'selected' : ''}>${m < 60 ? `toutes les ${m} min` : m === 60 ? 'une fois par heure' : m === 1440 ? 'une fois par jour' : `toutes les ${m / 60} h`}</option>`).join('')}</select> <label class="switch"><input type="checkbox" data-nm-g="auto_groupes" ${g.auto_groupes ? 'checked' : ''} aria-label="Récapitulatif des mails automatiques"><span></span></label></span></div>
    <div class="reg-row"><span><span class="lbl">Heures calmes</span><div class="sub">pas de notification sur le téléphone, seulement la cloche</div></span><span><input type="time" data-nm-calme="debut" value="${esc(g.calme?.debut || '23:00')}" aria-label="Début des heures calmes"> – <input type="time" data-nm-calme="fin" value="${esc(g.calme?.fin || '08:00')}" aria-label="Fin des heures calmes"> <label class="switch"><input type="checkbox" data-nm-calme="actif" ${g.calme?.actif !== false ? 'checked' : ''} aria-label="Heures calmes"><span></span></label></span></div>
    ${comptes.map(([cle, nom]) => { const r = reglageCompte(cle); return `<div class="reg-row"><span class="lbl">${esc(nom)}</span><span><select data-nm-compte-resume="${esc(cle)}" aria-label="Contenu des notifications pour ${esc(nom)}" ${r.actif ? '' : 'disabled'}>${Object.entries(N.modes).map(([k, l]) => `<option value="${k}" ${r.resume === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select> <label class="switch"><input type="checkbox" data-nm-compte-actif="${esc(cle)}" ${r.actif ? 'checked' : ''} aria-label="Notifications pour ${esc(nom)}"><span></span></label></span></div>`; }).join('')}`;
}
async function regler(body) {
  try { const r = await N.api('/api/boite/notifs/reglages', { method: 'POST', body: { ...body, ...(N.demo ? { demo: true } : {}) } }); N.reglages = r.reglages; } catch (e) { N.toast(e.message, 'bad'); }
  prevenir();
}

// ---------- Gestes : rend true si l'événement était pour nous ----------
export async function gererClicNotifs(e) {
  const t = e.target.closest?.('[data-silence], [data-silence-mode], [data-silence-fermer], [data-nm-ouvrir], [data-nm-repondre], [data-nm-plustard], [data-nm-vues]');
  if (!t) { if (N.menuSilence && !e.target.closest?.('.nm-sil-menu')) { N.menuSilence = false; prevenir(); } return false; }
  e.preventDefault?.();
  if (t.hasAttribute('data-silence')) {
    // Un clic coupe tout (jusqu'à ce que je rallume) et propose une durée ; un clic rallume.
    if (N.silence.actif) { N.menuSilence = false; await reglerSilence(null); N.toast('Notifications rallumées'); }
    else { N.menuSilence = true; await reglerSilence('toujours'); N.toast('Notifications : silencieux'); }
    return true;
  }
  if (t.hasAttribute('data-silence-mode')) { await reglerSilence(t.dataset.silenceMode); return true; }
  if (t.hasAttribute('data-silence-fermer')) { N.menuSilence = false; prevenir(); return true; }
  if (t.hasAttribute('data-nm-vues')) { try { await N.api('/api/boite/notifs/vues', { method: 'POST', body: N.demo ? { demo: true } : {} }); } catch {} await chargerNotifs(); return true; }
  const id = t.dataset.nmOuvrir || t.dataset.nmRepondre || t.dataset.nmPlustard;
  const n = N.notifs.find(x => String(x.id) === String(id));
  const etat = t.dataset.nmPlustard ? 'plus_tard' : 'ouverte';
  try { await N.api(`/api/boite/notifs/${id}`, { method: 'POST', body: { etat, ...(N.demo ? { demo: true } : {}) } }); } catch (err) { N.toast(err.message, 'bad'); }
  if (etat === 'plus_tard') N.toast('D’accord : elle reviendra dans 1 h');
  else N.aller(n?.conv ? `#/messagerie/c/${n.conv}${t.dataset.nmRepondre ? '/r' : ''}` : '#/messagerie', { conv: n?.conv || null, repondre: !!t.dataset.nmRepondre });
  await chargerNotifs();
  return true;
}
export async function gererChangementNotifs(e) {
  const t = e.target;
  if (t.matches?.('[data-nm-compte-actif]')) { await regler({ compte: t.dataset.nmCompteActif, actif: t.checked }); return true; }
  if (t.matches?.('[data-nm-compte-resume]')) {
    if (t.value === 'ia' && !(await N.confirmer('Résumé IA pour ce compte ? À chaque message reçu, un petit modèle sans outil lit ce seul message pour écrire une phrase (contenu encadré comme non fiable). Chaque lecture est notée dans « Ce que Jacquard a lu ». Jamais pour une conversation privée (N3), ni si l’IA est sur « Aucun » ou retirée.'))) { t.value = 'sans_ia'; return true; }
    await regler({ compte: t.dataset.nmCompteResume, resume: t.value }); return true;
  }
  if (t.matches?.('[data-nm-g]')) { const k = t.dataset.nmG; await regler({ [k]: t.type === 'checkbox' ? t.checked : Number(t.value) }); return true; }
  if (t.matches?.('[data-nm-calme]')) { const k = t.dataset.nmCalme; await regler({ calme: { [k]: t.type === 'checkbox' ? t.checked : t.value } }); return true; }
  return false;
}
