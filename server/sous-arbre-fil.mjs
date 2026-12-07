// Sous-arbre d'un fil (01/12/2026) : le fil et tous ses descendants (threads.parent_thread_id), sans boucle.
// Utilisé quand un fil change de projet : ses sous-fils le suivent et restent ses enfants (même hiérarchie N-1 / N-2…).
export function sousArbreFil(db, id, max = 500) {
  const R = db.raw || db;
  const enfants = R.prepare(`SELECT id FROM threads WHERE parent_thread_id = ?`);
  const vus = new Set([id]), pile = [id];
  while (pile.length && vus.size < max) for (const { id: k } of enfants.all(pile.pop())) if (!vus.has(k)) { vus.add(k); pile.push(k); }
  return [...vus];
}
/** Change le projet d'un fil ET de tous ses descendants. Rend la liste des fils déplacés (le fil d'abord). */
export function deplacerSousArbre(db, id, projectId) {
  const ids = sousArbreFil(db, id);
  const R = db.raw || db;
  const maj = R.prepare(`UPDATE threads SET project_id = ? WHERE id = ?`);
  for (const k of ids.slice(1)) maj.run(projectId, k);
  return ids;
}
