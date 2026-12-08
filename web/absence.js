// Mode absent (« je suis absent jusqu'à … », fiche 11) : petit contrôle dans la barre du haut.
// Pendant l'absence : aucune carte question ni notification ; les accords écrits sont mis de côté et présentés au retour.
const A = {
  api: null,
  esc: s => String(s ?? ''),
  toast: () => {},
  surRetour: () => {},
  etat: { actif: false, jusqu: null, depuis: null, raison: null, source: null, mises_de_cote: [] },
  menu: false,
  abonnes: new Set(),
};

const MODES = [
  ['1h', 'Pendant 1 h'],
  ['2h', 'Pendant 2 h'],
  ['ce_soir', 'Jusqu’à 20 h'],
  ['demain8h', 'Jusqu’à demain 8 h'],
  ['toujours', 'Jusqu’à mon retour'],
];

export function configurerAbsence(o = {}) {
  Object.assign(A, Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)));
  return A;
}
export const etatAbsence = () => A;
export function surAbsence(f) { A.abonnes.add(f); return () => A.abonnes.delete(f); }
const prevenir = () => { for (const f of A.abonnes) { try { f(A); } catch {} } };

const finTexte = e => {
  if (!e?.actif) return '';
  if (!e.jusqu) return 'jusqu’à ton retour';
  const d = new Date(e.jusqu);
  if (!Number.isFinite(d.getTime())) return 'jusqu’à ton retour';
  const auj = new Date().toDateString() === d.toDateString();
  const h = d.toLocaleTimeString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
  return auj ? `jusqu’à ${h}` : `jusqu’à ${d.toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short' })} ${h}`;
};

const ICONE = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>`;

export async function chargerAbsence() {
  if (!A.api) return A.etat;
  try { A.etat = await A.api('/api/absence'); } catch {}
  prevenir();
  return A.etat;
}

export function appliquerAbsenceEvent(ev) {
  if (!ev) return;
  const etaitActif = A.etat.actif;
  A.etat = {
    actif: !!ev.actif,
    jusqu: ev.jusqu ?? null,
    depuis: ev.depuis ?? null,
    raison: ev.raison ?? null,
    source: ev.source ?? null,
    mises_de_cote: Array.isArray(ev.mises_de_cote) ? ev.mises_de_cote : [],
  };
  if (etaitActif && !A.etat.actif && ev.retour && A.etat.mises_de_cote.length) {
    A.toast(`Bon retour · ${A.etat.mises_de_cote.length} accord${A.etat.mises_de_cote.length > 1 ? 's' : ''} mis de côté t’attendent`);
    A.surRetour(A.etat.mises_de_cote);
  }
  prevenir();
}

export function boutonAbsenceHtml() {
  const e = A.etat, esc = A.esc;
  const n = (e.mises_de_cote || []).length;
  const titre = e.actif
    ? `Mode absent ${finTexte(e)}${n ? ` · ${n} accord${n > 1 ? 's' : ''} mis de côté` : ''}`
    : 'Mode absent : je suis absent jusqu’à…';
  return `<span class="abs-zone"><button type="button" class="icon-btn abs-btn${e.actif ? ' on' : ''}" data-abs-ouvrir aria-expanded="${A.menu}" aria-pressed="${!!e.actif}" title="${esc(titre)}" aria-label="${esc(titre)}">${ICONE}<span class="abs-lbl">${e.actif ? `Absent${n ? ` · ${n}` : ''}` : 'Absent'}</span></button>${A.menu ? `<div class="abs-menu" role="dialog" aria-label="Mode absent">
    <div class="abs-h">${e.actif ? `Absent <span class="muted">${esc(finTexte(e))}</span>` : 'Je suis absent…'}</div>
    ${e.actif && n ? `<div class="abs-note">${n} accord${n > 1 ? 's' : ''} mis de côté pour ton retour.</div>` : ''}
    ${e.actif ? `<button type="button" class="btn sm primary abs-retour" data-abs-retour>Je suis de retour</button>` : ''}
    ${MODES.map(([k, l]) => `<button type="button" class="abs-opt" data-abs-mode="${k}">${esc(l)}</button>`).join('')}
    <form class="abs-custom" data-abs-form><input type="time" data-abs-heure aria-label="Absent jusqu’à quelle heure" required><button type="submit" class="btn sm">Jusqu’à</button></form>
    <div class="abs-note muted">Aucune carte question ; seuls les accords écrits attendent ton retour.</div>
  </div>` : ''}</span>`;
}

async function regler(body) {
  try {
    const r = await A.api('/api/absence', { method: 'PUT', body });
    A.etat = r;
    A.menu = false;
    prevenir();
    if (!r.actif) {
      const n = (r.mises_de_cote || []).length;
      A.toast(n ? `Bon retour · ${n} accord${n > 1 ? 's' : ''} mis de côté t’attendent` : 'Mode absent désactivé');
      if (n) A.surRetour(r.mises_de_cote);
    } else {
      A.toast(`Mode absent activé ${finTexte(r)}`);
    }
  } catch (err) {
    A.toast(err.message, 'bad');
  }
}

export async function gererClicAbsence(e) {
  const b = e.target.closest?.('[data-abs-ouvrir], [data-abs-mode], [data-abs-retour]');
  if (!b) {
    if (A.menu && !e.target.closest?.('.abs-zone')) { A.menu = false; prevenir(); }
    return false;
  }
  e.preventDefault();
  if (b.hasAttribute('data-abs-ouvrir')) { A.menu = !A.menu; prevenir(); return true; }
  if (b.hasAttribute('data-abs-retour')) { await regler({ actif: false }); return true; }
  if (b.hasAttribute('data-abs-mode')) { await regler({ actif: true, mode: b.dataset.absMode }); return true; }
  return false;
}

export async function gererSubmitAbsence(e) {
  const f = e.target.closest?.('[data-abs-form]');
  if (!f) return false;
  e.preventDefault();
  const v = f.querySelector('[data-abs-heure]')?.value?.trim();
  if (!v) return true;
  await regler({ actif: true, jusqu: v });
  return true;
}
