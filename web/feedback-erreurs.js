// Erreurs et refus remontés d'office (30/11, server/feedback-erreurs.mjs).
//  1. Toute erreur JavaScript de l'interface (exception, promesse rejetée) part vers POST /api/erreurs-ui : une fiche
//     Jacquard Évolution regroupée, sans rien demander. Au plus 20 envois par page, chaque erreur une seule fois.
//  2. Réglages › Skills › Améliorations automatiques : bloc « Erreurs et refus évitables » (top de la semaine, tendance,
//     refus normaux à part), ajouté sous le bloc existant sans toucher à app.js.
(() => {
  const vus = new Set(); let envois = 0;
  const BRUIT = /ResizeObserver loop|^Script error\.?$|Failed to fetch|NetworkError|Load failed|AbortError|The user aborted|extension:\/\//i;
  function envoyer(o) {
    const message = String(o.message || '').slice(0, 1000);
    if (!message || BRUIT.test(message) || BRUIT.test(String(o.source || ''))) return;
    const k = `${message}|${o.source || ''}|${o.ligne || ''}`;
    if (vus.has(k) || envois >= 20) return;
    vus.add(k); envois++;
    try {
      fetch('/api/erreurs-ui', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' },
        body: JSON.stringify({ ...o, message, page: (location.pathname + location.hash).slice(0, 80) }) }).catch(() => {});
    } catch {}
  }
  addEventListener('error', e => { if (e && e.message) envoyer({ message: e.message, source: e.filename || '', ligne: e.lineno || 0, colonne: e.colno || 0, pile: String(e.error?.stack || '').slice(0, 1500) }); });
  addEventListener('unhandledrejection', e => {
    const r = e?.reason; if (r == null) return;
    // Erreurs d'API déjà montrées à l’utilisateur (toast) : 4xx attendus (refus, introuvable…) ; pas des défauts de l'interface.
    if (r && typeof r.status === 'number' && r.status < 500) return;
    const pile = String(r?.stack || '');
    envoyer({ message: String(r?.message || r).slice(0, 500), source: (pile.match(/\/[\w.-]+\.js/) || [''])[0], pile: pile.slice(0, 1500), type: 'promesse' });
  });

  // ---------- Bloc dans Réglages › Skills › Améliorations automatiques ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BARRES = '▁▂▃▄▅▆▇█';
  const courbe = l => { const m = Math.max(1, ...l); return l.map(n => (n ? BARRES[Math.min(7, Math.ceil((n / m) * 7))] : '·')).join(''); };
  const fleche = t => (t === 'nouveau' ? 'nouveau' : t === '↑' ? '↑ en hausse' : t === '↓' ? '↓ en baisse' : 'stable');
  async function remplir(el) {
    el.innerHTML = '<p class="muted">Erreurs et refus : chargement…</p>';
    let v;
    try { const r = await fetch('/api/feedback-erreurs?jours=7', { credentials: 'same-origin', headers: { 'x-jacquard-client': '1' } }); v = await r.json(); if (!r.ok) throw new Error(v.error || r.statusText); }
    catch (err) { el.innerHTML = `<p class="muted">Erreurs et refus : indisponible (${esc(err.message)})</p>`; return; }
    const t = v.totaux || {};
    const lignes = (v.defauts || []).slice(0, 10).map(d => `<div class="reg-row"><span><span class="lbl">${esc(d.n)}× · ${esc(fleche(d.tendance))}${d.noyau ? ' · noyau' : ''}</span>
      <div class="sub">${esc(d.titre)}</div>
      <div class="sub muted">${esc(d.cause)} · <span title="7 derniers jours" style="font-family:monospace">${esc(courbe(d.par_jour || []))}</span>${d.fiche ? ` · fiche ${esc(d.fiche)}${d.statut_fiche && d.statut_fiche !== 'nouveau' ? ` (${esc(d.statut_fiche)})` : ''}` : ' · fiche en attente'}</div>
      ${d.exemples?.length ? `<div class="sub muted">Dernier : ${esc(String(d.exemples.at(-1).at || '').slice(0, 16).replace('T', ' '))}${d.exemples.at(-1).commande ? ` · « ${esc(d.exemples.at(-1).commande)} »` : ''}${d.exemples.at(-1).message ? ` · ${esc(d.exemples.at(-1).message)}` : ''}</div>` : ''}</span></div>`).join('');
    const normaux = (v.normaux || []).map(x => `${esc(x.cause)} : ${esc(x.n)}`).join(' · ');
    const n = v.nuit;
    el.innerHTML = `<h4 style="margin-top:16px">Erreurs et refus évitables (7 jours)</h4>
      <p class="muted" style="margin-top:0">Remontés d'office dans Jacquard Évolution, regroupés par cause. ${esc(t.defauts || 0)} sur 7 jours (refus ${esc(t.refus_evitables || 0)}, cartes ${esc(t.cartes_evitables || 0)}, erreurs ${esc(t.erreurs || 0)}) ; semaine d’avant : ${esc(t.defauts_avant || 0)}.${v.en_attente_de_fiche ? ` ${esc(v.en_attente_de_fiche)} fiche(s) en attente (plafond par heure).` : ''}</p>
      ${lignes || '<p class="muted">Aucune erreur ni refus évitable cette semaine.</p>'}
      <p class="muted" style="margin-top:8px">Refus normaux du garde (il avait raison, pas des défauts) : ${normaux || 'aucun'}.</p>
      ${n ? `<p class="muted">Nuit : ${esc(n.rejoues)} cas rejoués, ${esc(n.reproduits)} reproduits, ${esc(n.corriges_dans_next)} déjà corrigés${n.branche ? ` ; proposition noyau : branche ${esc(n.branche)}` : ''}.</p>` : ''}`;
  }
  // Le bloc « Améliorations automatiques » (app.js) porte le champ #am-titre : on ajoute le nôtre juste après lui.
  let attente = null;
  const verifier = () => {
    attente = null;
    const champ = document.getElementById('am-titre'); if (!champ) return;
    const bloc = champ.parentElement?.parentElement; if (!bloc || bloc.querySelector('#fb-erreurs')) return;
    const d = document.createElement('div'); d.id = 'fb-erreurs'; bloc.appendChild(d); remplir(d);
  };
  new MutationObserver(() => { if (!attente) attente = setTimeout(verifier, 150); }).observe(document.documentElement, { childList: true, subtree: true });
})();
