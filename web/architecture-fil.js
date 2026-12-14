// Le même modèle de lecture alimente la carte globale et la branche d'un fil.
export function brancheCarte(carte, id) {
  const fils = new Map(carte.fils.map(f => [f.id, f]));
  const projets = new Map(carte.projets.map(p => [p.id, p]));
  for (const p of projets.values()) {
    if (p.pilote) fils.set(p.pilote.id, { ...p.pilote, project_id: p.id, title: p.name, kind: 'coordinateur' });
  }
  const fil = fils.get(id);
  if (!fil) return null;
  const parent = f => {
    if (f.kind === 'coordinateur') return null;
    if (f.parent_thread_id !== f.id && fils.has(f.parent_thread_id)) return f.parent_thread_id;
    return projets.get(f.project_id)?.pilote?.id || null;
  };
  const parents = [], vus = new Set([id]);
  for (let p = fils.get(parent(fil)); p && !vus.has(p.id); p = fils.get(parent(p))) {
    parents.unshift(p); vus.add(p.id);
  }
  return { fil, projet: projets.get(fil.project_id), parents, enfants: [...fils.values()].filter(f => !vus.has(f.id) && parent(f) === id) };
}
export function architectureFilHtml(carte, id, esc, stades) {
  const b = brancheCarte(carte, id);
  const globale = '<a class="btn sm" href="#/carte">Architecture globale</a>';
  if (!b) return `<section class="pane"><h2>Architecture du fil</h2><p>Ce fil ne figure plus dans la carte de ce compte.</p>${globale}</section>`;
  const lien = f => `<a href="#/carte/fil/${encodeURIComponent(f.id)}">${esc(f.title)}</a>`;
  const conversation = '#/p/' + encodeURIComponent(b.fil.project_id) + '/t/' + encodeURIComponent(id);
  return `<section class="pane"><h2>${esc(b.fil.title)}</h2>
    <p class="muted">Architecture du fil · ${esc(b.projet?.name || '')}</p>
    <p><a class="btn sm" href="${conversation}">Ouvrir la conversation</a> ${globale}</p>
    ${b.parents.length ? `<nav aria-label="Fils parents">${b.parents.map(lien).join(' › ')}</nav>` : ''}
    <h3>Sous-fils directs (${b.enfants.length})</h3>
    ${b.enfants.length ? `<ul>${b.enfants.map(f => `<li>${lien(f)} · ${esc(stades[f.stade]?.nom || 'État inconnu')}</li>`).join('')}</ul>` : '<p class="muted">Ce fil n’a aucun sous-fil direct.</p>'}
  </section>`;
}
