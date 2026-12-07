// Onglet « Contexte » façon Claude (01/12/2026 soir, l’utilisateur : « la partie contexte a l'air d'être bien », capture de
// l'onglet Context de Claude) : en haut, ce que lit chaque agent du projet, en trois groupes repliables avec leur nombre
// (Instructions, Mémoire, Fichiers : type, date), « + Ajouter du contexte », et l'espace utilisé en bas. Un clic ouvre
// l'aperçu. Les réglages, dossiers, harnais et l'éditeur de CONTEXTE.md restent dessous (repliés), rien n'est retiré.
// Données : GET /api/projects/<id>/contexte-vue (server/contexte-vue.mjs).
import { court } from '/panneau-droit.js';

const LS_PLI = 'jacquard.cx-plis';
const plis = () => { try { return JSON.parse(localStorage.getItem(LS_PLI)) || {}; } catch { return {}; } };
const plier = (k, ferme) => { try { const o = plis(); if (ferme) o[k] = 1; else delete o[k]; localStorage.setItem(LS_PLI, JSON.stringify(o)); } catch {} };
const ICONES = { dossier: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', fichier: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>', consigne: '<path d="M4 6h16M4 12h16M4 18h10"/>', memoire: '<path d="M12 3a7 7 0 0 0-4 12.7V19h8v-3.3A7 7 0 0 0 12 3z"/><path d="M9 22h6"/>' };
const svg = k => `<svg class="cxv-ic" viewBox="0 0 24 24" aria-hidden="true">${ICONES[k]}</svg>`;

export function lignesContexte(d) {
  return {
    instructions: (d.instructions || []).map(x => ({ k: 'i:' + x.id, ic: 'consigne', nom: x.nom, info: x.extrait, quand: x.modifie, projet: x.projet, action: x.id === 'but' ? '#cx-but' : '#cx-text' })),   // s'édite sur place, dessous
    memoire: (d.memoire || []).map(x => ({ k: 'm:' + x.chemin + ':' + x.projet, ic: 'memoire', nom: x.nom, info: x.herite ? 'héritée' : x.courant ? 'ce fil' : x.carnet ? '' : x.extrait, type: 'MD', quand: x.modifie, projet: x.projet, chemin: x.chemin })),
    fichiers: (d.fichiers || []).map(x => x.dossier
      ? { k: 'd:' + x.chemin_complet, ic: 'dossier', nom: x.nom, info: x.acces, titre: x.chemin_complet, action: '#cx-dos-chemin' }
      : { k: 'f:' + x.chemin, ic: 'fichier', nom: x.nom, info: x.origine === 'Sources' ? 'source' : '', type: x.type, quand: x.modifie, projet: x.projet, chemin: x.chemin, titre: x.chemin }),
  };
}

export async function rendreContexteVue(z, X) {
  if (!z) return;
  const { api, esc, S } = X;
  const pid = S.pid;
  let d;
  try { d = await api(`/api/projects/${encodeURIComponent(pid)}/contexte-vue${S.thread?.id ? '?fil=' + encodeURIComponent(S.thread.id) : ''}`); }
  catch (e) { z.innerHTML = `<p class="muted">${esc(e.message)}</p>`; return; }
  if (S.pid !== pid) return;
  const L = lignesContexte(d), P = plis();
  const ligne = o => `<button class="cx-l" data-cx-k="${esc(o.k)}"${o.chemin ? ` data-cx-ouvrir="${esc(o.projet)}|${esc(o.chemin)}"` : o.action ? ` data-cx-aller="${esc(o.action)}"` : ''} title="${esc(o.titre || o.nom)}">${svg(o.ic)}<span class="cx-n">${esc(o.nom)}</span>${o.info ? `<span class="cx-info">${esc(o.info)}</span>` : ''}<span class="grow"></span>${o.type ? `<span class="cx-type">${esc(o.type)}</span>` : ''}<span class="cx-q">${o.quand ? esc(court(o.quand)) : ''}</span></button>`;
  const groupe = (cle, titre, l, n = l.length, plus = '') => `<details class="cx-g" data-cx-g="${cle}"${P[cle] ? '' : ' open'}><summary><span class="cx-chev" aria-hidden="true"></span><span>${titre}</span><span class="cx-nb">${n}</span><span class="grow"></span>${plus}</summary>${l.length ? l.map(ligne).join('') : '<div class="cx-vide muted">Rien pour l’instant.</div>'}</details>`;
  const pct = Math.min(100, d.espace.octets / (10 * 1024 ** 3) * 100);
  z.innerHTML = `<div class="cx-tete"><span class="cx-qui">Ce que lit chaque agent de « ${esc(d.projet.nom)} »</span><span class="grow"></span>
      <div class="cxv-ajout"><button class="btn sm ghost" data-cx-ajouter aria-haspopup="menu" aria-expanded="false">+ Ajouter du contexte</button>
      <div class="cx-menu" role="menu" hidden><button role="menuitem" data-cx-a="fichier">Un fichier…</button><button role="menuitem" data-cx-a="dossier">Un dossier du NAS ou du PC…</button><button role="menuitem" data-cx-a="consigne">Une consigne (CONTEXTE.md)</button></div>
      <input type="file" multiple hidden data-cx-fichier></div></div>`
    + groupe('instructions', 'Instructions', L.instructions)
    + groupe('memoire', 'Mémoire', L.memoire)
    + groupe('fichiers', 'Fichiers', L.fichiers, d.n_fichiers)
    + `<div class="cx-espace"><div class="cx-barre"><i style="width:${pct.toFixed(2)}%"></i></div><span class="muted">${esc(X.fmtTaille(d.espace.octets))} utilisés dans le dossier du projet</span></div>`;
  z.querySelectorAll('details.cx-g').forEach(g => g.addEventListener('toggle', () => plier(g.dataset.cxG, !g.open)));
  z.onclick = async e => {
    const o = e.target.closest('[data-cx-ouvrir]'); if (o) { const [p, ...r] = o.dataset.cxOuvrir.split('|'); return X.ouvrir(p, r.join('|')); }
    const a = e.target.closest('[data-cx-aller]'); if (a) return X.reglages(a.dataset.cxAller);
    const m = z.querySelector('.cx-menu'), b = z.querySelector('[data-cx-ajouter]');
    if (e.target.closest('[data-cx-ajouter]')) { m.hidden = !m.hidden; b.setAttribute('aria-expanded', String(!m.hidden)); return; }
    const c = e.target.closest('[data-cx-a]'); if (!c) return;
    m.hidden = true; b.setAttribute('aria-expanded', 'false');
    if (c.dataset.cxA === 'fichier') return z.querySelector('[data-cx-fichier]').click();
    X.reglages(c.dataset.cxA === 'dossier' ? '#cx-dos-chemin' : '#cx-text');
  };
  z.querySelector('[data-cx-fichier]').onchange = async ev => {
    const fs = [...ev.target.files]; if (!fs.length) return;
    try {
      for (const f of fs) { const r = await fetch(`/api/projects/${encodeURIComponent(pid)}/pieces-jointes?nom=${encodeURIComponent(f.name)}`, { method: 'POST', body: f, headers: { 'content-type': 'application/octet-stream', 'x-jacquard-client': '1' } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'fichier refusé'); }
      X.toast(fs.length > 1 ? `${fs.length} fichiers ajoutés au contexte` : 'Fichier ajouté au contexte');
      rendreContexteVue(z, X);
    } catch (err) { X.toast(err.message, 'bad'); }
  };
  if (!rendreContexteVue.fermeMenu) { rendreContexteVue.fermeMenu = true; document.addEventListener('click', e => { if (!e.target.closest('.cxv-ajout')) document.querySelectorAll('.cx-menu').forEach(m => { m.hidden = true; }); }); }
}
