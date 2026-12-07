// Sous-fil dans le panneau de droite (01/12/2026, l’utilisateur : « j'aime bien pouvoir voir le sous-agent à ma droite », comme
// la vue des fils de Claude) : un clic sur une carte de sous-fil (dans la conversation) ou sur un fil de l'arbre de droite
// l'ouvre dans un panneau encadré à droite, sans quitter le fil parent. En haut : « Fils › nom », élargir, ouvrir en plein,
// fermer. Dedans : le sous-fil lui-même (son plan en bas du fil, ses messages en direct, la saisie « Orienter ce sous-fil… »),
// chargé dans un cadre intégré (?integre=1 : sans barres latérales ni en-tête, même session).
// Ctrl / Cmd + clic, double-clic, clic sur le nom en haut, ou un écran étroit (téléphone) : le fil s'ouvre au milieu.

let panneau = null, attente = null;
const DELAI_DOUBLE = 260;
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function installerSousFilPanneau({ go } = {}) {
  if (document.body.classList.contains('integre')) return;   // pas de panneau dans le panneau
  document.addEventListener('click', e => {
    const b = e.target.closest?.('#view .fl-bloc [data-thread-go], #right .pd-l [data-thread-go]');
    if (!b || e.ctrlKey || e.metaKey || e.shiftKey || innerWidth < 900) return;
    if (e.target.closest('[data-ec-stop], .pd-i, .pd-relancer, button:not([data-thread-go])')) return;
    e.preventDefault(); e.stopPropagation();
    const [pid, tid] = b.dataset.threadGo.split(':');
    const titre = b.querySelector('.fl-titre, .pd-t')?.textContent?.trim() || b.getAttribute('title')?.split(' · ')[0] || 'Sous-fil';
    // L'aperçu s'ouvre un court instant après le clic : si un second clic suit (double-clic), on va dans le fil au milieu
    // (l'aperçu ouvert entre les deux clics recouvrirait la ligne et volerait le second clic).
    clearTimeout(attente);
    if (e.detail >= 2) { fermer(); return go ? go({ pid, tid }) : (location.hash = `#/p/${encodeURIComponent(pid)}/t/${tid}`); }
    attente = setTimeout(() => ouvrir(pid, tid, titre, go), DELAI_DOUBLE);
  }, true);
  // Double-clic (01/12 soir, l’utilisateur : « si on double-clique … accéder directement sur le fil au milieu ») : voir ci-dessus.
  addEventListener('hashchange', () => { if (panneau && !location.hash.includes(panneau.dataset.parent || '§')) fermer(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && panneau && !e.defaultPrevented && document.activeElement?.closest?.('#sous-fil')) fermer(); });
}

export function ouvrir(pid, tid, titre, go) {
  const app = document.getElementById('app'); if (!app) return;
  if (!panneau) {
    panneau = document.createElement('section');
    panneau.id = 'sous-fil'; panneau.setAttribute('aria-label', 'Sous-fil');
    app.append(panneau);
    panneau.addEventListener('click', e => {
      const a = e.target.closest('[data-sf]'); if (!a) return;
      if (a.dataset.sf === 'fermer' || a.dataset.sf === 'liste') return fermer();
      if (a.dataset.sf === 'large') { document.body.classList.toggle('sf-large'); a.setAttribute('aria-pressed', String(document.body.classList.contains('sf-large'))); return; }
      if (a.dataset.sf === 'plein') { const { pid: p, tid: t } = panneau.dataset; fermer(); return go ? go({ pid: p, tid: t }) : (location.hash = `#/p/${encodeURIComponent(p)}/t/${t}`); }
    });
  }
  panneau.dataset.pid = pid; panneau.dataset.tid = tid;
  panneau.dataset.parent = (location.hash.match(/\/t\/([\w-]+)/) || [])[1] || '';
  panneau.innerHTML = `<header class="sf-h"><span class="sf-ariane"><button type="button" class="sf-racine" data-sf="liste" title="Revenir à la liste des sous-fils de ce fil">Fils</button><span class="sf-sep">›</span><button type="button" class="sf-t" data-sf="plein" title="Aller dans ce fil : ${esc(titre)}">${esc(titre)}</button></span>
    <button type="button" class="icon-btn" data-sf="large" title="Élargir le panneau" aria-label="Élargir le panneau" aria-pressed="${document.body.classList.contains('sf-large')}"><svg viewBox="0 0 24 24"><path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>
    <button type="button" class="icon-btn" data-sf="plein" title="Ouvrir le sous-fil en plein" aria-label="Ouvrir le sous-fil en plein"><svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>
    <button type="button" class="icon-btn" data-sf="fermer" title="Fermer (Échap)" aria-label="Fermer le sous-fil"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button></header>
    <iframe class="sf-cadre" title="${esc(titre)}" src="/?integre=1#/p/${encodeURIComponent(pid)}/t/${encodeURIComponent(tid)}"></iframe>`;
  document.body.classList.add('sf-on');
}
export function fermer() { if (!panneau) return; panneau.remove(); panneau = null; document.body.classList.remove('sf-on'); }
