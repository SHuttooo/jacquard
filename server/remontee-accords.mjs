// Remontée des demandes d'accord des sous-fils (idée reprise de T3 Code, 30/11) : quand un sous-fil (lancer_fil, tâche,
// sous-agent) attend un accord, une question ou une permission, la même carte apparaît aussi dans ses fils parents,
// jusqu'au fil de premier niveau. Rien n'est dupliqué en base : c'est la MÊME demande (même numéro Qn, même route
// POST /api/demandes/:id, même UPDATE conditionnel), montrée à plusieurs endroits ; la décision n'est donc enregistrée
// qu'une fois, et la carte disparaît partout dès qu'elle est traitée (elle n'est plus « ouverte »).
const MAX_NIVEAUX = 12;

/** Fils parents d'un fil, du plus proche au premier niveau : [{ id, titre, kind, project_id }]. */
export function chaineParents(db, threadId) {
  const out = [], vus = new Set([threadId]);
  let t = db.getThread(threadId);
  while (t?.parent_thread_id && out.length < MAX_NIVEAUX && !vus.has(t.parent_thread_id)) {
    vus.add(t.parent_thread_id);
    const p = db.getThread(t.parent_thread_id);
    if (!p) break;
    out.push({ id: p.id, titre: p.title || null, kind: p.kind || null, project_id: p.project_id });
    t = p;
  }
  return out;
}

/** Rôle (ou nature) d'un sous-fil, pour la carte : rôle affecté (roles_fils), sinon tâche, sous-agent ou fil. */
export function roleDe(db, t) {
  try { const r = db.raw.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(t.id)?.role; if (r) return r; } catch {}
  if (t.kind === 'sous-agent') return 'sous-agent';
  try { if (db.raw.prepare(`SELECT 1 FROM tasks WHERE thread_id = ? LIMIT 1`).get(t.id)) return 'tâche'; } catch {}
  return 'sous-fil';
}

/**
 * Pour une demande d'un fil : { chaine_fils: [ids des parents], sous_fil: { id, titre, role, project_id } } si ce fil a
 * au moins un parent ; sinon null (rien à remonter).
 */
export function remonteeDe(db, threadId) {
  const ch = chaineParents(db, threadId);
  if (!ch.length) return null;
  const t = db.getThread(threadId);
  return { chaine_fils: ch.map(x => x.id), sous_fil: { id: t.id, titre: t.title || 'Sous-fil', role: roleDe(db, t), project_id: t.project_id, niveau: ch.length } };
}

/** Demandes ouvertes des descendants d'un fil (tous niveaux), pour l'API d'un fil. lister(filIds) → demandes ouvertes. */
export function demandesRemontees(db, threadId, lister) {
  const ids = [], file = [threadId], vus = new Set([threadId]);
  while (file.length && ids.length < 500) {
    const id = file.shift();
    for (const c of db.raw.prepare(`SELECT id FROM threads WHERE parent_thread_id = ?`).all(id)) if (!vus.has(c.id)) { vus.add(c.id); ids.push(c.id); file.push(c.id); }
  }
  return ids.length ? lister(ids) : [];
}
