// Galerie « Livrables » (01/12/2026, comme la page Artifacts de Claude) : pages interactives, documents, classeurs,
// présentations et PDF de tous les projets, du plus récent au plus ancien ; un clic ouvre l'aperçu à côté de la
// conversation (openPreview). Données : GET /api/livrables (server/livrables.mjs).
const TYPES = [
  ['', 'Tout'], ['page', 'Pages'], ['document', 'Documents'], ['classeur', 'Classeurs'], ['presentation', 'Présentations'], ['pdf', 'PDF'],
];
const BADGE = { page: 'PAGE', document: 'DOC', classeur: 'TAB', presentation: 'DIAP', pdf: 'PDF' };
let E = { type: '', q: '' };

export function renderLivrables(v, { api, esc, ago, ouvrir }) {
  v.innerHTML = `<div class="pane lvp">
    <div class="rcp-h"><h1>Livrables</h1><span class="muted">Ce que tes agents ont produit, tous projets confondus. Un clic l'ouvre à côté de la conversation.</span></div>
    <div class="lvp-barre">
      <div class="lvp-types" role="tablist">${TYPES.map(([t, n]) => `<button type="button" class="chip ${E.type === t ? 'on' : ''}" data-lv-type="${t}" role="tab" aria-selected="${E.type === t}">${n}<span class="lvp-n" data-lv-n="${t}"></span></button>`).join('')}</div>
      <input type="search" id="lvp-q" placeholder="Chercher un fichier ou un projet…" value="${esc(E.q)}" autocomplete="off">
    </div>
    <div id="lvp-liste" class="lvp-liste"><div class="muted">Chargement…</div></div>
  </div>
  <style>
    .lvp-barre{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:12px 0 16px}
    .lvp-types{display:flex;flex-wrap:wrap;gap:6px}
    .lvp-types .chip{display:inline-flex;align-items:center;height:28px;border:1px solid var(--o-line,var(--border));background:none;border-radius:999px;padding:0 12px;cursor:pointer;color:var(--o-text-2,inherit);font:inherit;font-size:var(--o-fs-sm,13px)}
    .lvp-types .chip:hover{color:var(--o-text,inherit);border-color:var(--o-line-2,var(--border-2))}
    .lvp-types .chip:focus-visible,.lvp-c:focus-visible{outline:2px solid var(--o-accent,var(--accent));outline-offset:1px}
    .lvp-types .chip.on{background:var(--o-surface-2,var(--surface-2));color:var(--o-text,inherit);border-color:var(--o-accent-line,var(--o-line-2))}
    .lvp-n{margin-left:6px;font:700 10.5px var(--o-f-mono,monospace);color:var(--o-muted)}
    #lvp-q{flex:1;min-width:200px;max-width:360px;height:var(--o-h-ctl,32px);border:1px solid var(--o-line,var(--border));border-radius:var(--o-r-ctl,8px);background:var(--o-surface,transparent);color:var(--o-text,inherit);padding:0 10px;font:inherit}
    .lvp-liste{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
    .lvp-c{display:flex;gap:10px;align-items:flex-start;text-align:left;border:1px solid var(--o-line,var(--border));border-radius:var(--o-r-card,10px);padding:10px 12px;background:var(--o-surface,transparent);cursor:pointer;color:var(--o-text,inherit);font:inherit;min-width:0}
    .lvp-c:hover{border-color:var(--o-accent-line,var(--o-line-2))}
    .lvp-b{flex:none;font:700 10px var(--o-f-mono,monospace);letter-spacing:.04em;border-radius:5px;padding:3px 5px;background:var(--o-surface-3,var(--surface-2));color:var(--o-text-2,inherit)}
    .lvp-b.page{background:var(--o-accent-soft,var(--surface-2));color:var(--o-accent-hi,var(--o-accent))}
    .lvp-t{min-width:0;display:grid;gap:2px}
    .lvp-t b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .lvp-t span{font-size:12px;color:var(--o-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  </style>`;
  const liste = v.querySelector('#lvp-liste');
  let minuterie = null;
  const charger = async () => {
    let d;
    try { d = await api(`/api/livrables?type=${encodeURIComponent(E.type)}&q=${encodeURIComponent(E.q)}&limite=300`); }
    catch (e) { liste.innerHTML = `<p class="muted">Liste impossible à lire : ${esc(e.message)}</p>`; return; }
    for (const [t] of TYPES) { const n = v.querySelector(`[data-lv-n="${t}"]`); if (n) n.textContent = t ? (d.compte?.[t] || '') : ''; }
    if (!d.fichiers.length) { liste.innerHTML = `<p class="muted">${E.q || E.type ? 'Rien ne correspond.' : 'Aucun livrable pour l’instant. Demande à Jacquard une page, un rapport ou un classeur : ils apparaîtront ici.'}</p>`; return; }
    liste.innerHTML = d.fichiers.map(f => `<button type="button" class="lvp-c" data-lv-ouvrir="${esc(f.projet)}|${esc(f.rel)}" title="${esc(f.projet_nom)} / ${esc(f.rel)}">
      <span class="lvp-b ${f.type}">${BADGE[f.type] || ''}</span>
      <span class="lvp-t"><b>${esc(f.nom.replace(/\.page\.html?$/i, ''))}</b><span>${esc(f.projet_nom)} · ${esc(ago(f.modifie))}</span></span></button>`).join('')
      + (d.total > d.fichiers.length ? `<p class="muted">${d.total - d.fichiers.length} de plus : affine la recherche.</p>` : '');
  };
  v.querySelectorAll('[data-lv-type]').forEach(b => b.onclick = () => { E.type = b.dataset.lvType; renderLivrables(v, { api, esc, ago, ouvrir }); });
  v.querySelector('#lvp-q').oninput = e => { E.q = e.target.value; clearTimeout(minuterie); minuterie = setTimeout(charger, 250); };
  liste.onclick = e => { const b = e.target.closest('[data-lv-ouvrir]'); if (!b) return; const [pid, ...rel] = b.dataset.lvOuvrir.split('|'); ouvrir(pid, rel.join('|')); };
  charger();
}
