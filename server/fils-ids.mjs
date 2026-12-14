// Identifiants de fils (audit du 29/11) : etat_chantiers ne donnait que les 8 premiers caractères (nom du chantier),
// alors que lire_fil exigeait l'id complet ; l'agent ne pouvait pas enchaîner. Ici :
//   - resoudreFil : id complet, ou préfixe d'au moins 8 caractères s'il désigne UN seul fil ;
//   - enrichirChantiers : ajoute à chaque chantier l'id complet du fil (fil_id) et son titre.
export const PREFIXE_MIN = 8;

/**
 * Rend { thread } (trouvé), { erreur, candidats? } (préfixe trop court ou ambigu), ou null (aucun fil).
 * filtre(thread) : restreint les candidats (même compte…) avant de juger l'ambiguïté.
 */
export function resoudreFil(db, id, { filtre = () => true } = {}) {
  const s = String(id ?? '').trim();
  if (!s) return null;
  const exact = db.getThread(s);
  if (exact) return { thread: exact };
  if (!/^[\w-]+$/.test(s)) return null;
  if (s.length < PREFIXE_MIN) return { erreur: `id de fil trop court (${s.length} caractères) : donne l'id complet ou au moins ${PREFIXE_MIN} caractères` };
  const c = db.raw.prepare(`SELECT id FROM threads WHERE substr(id, 1, ?) = ? LIMIT 6`).all(s.length, s).map(r => db.getThread(r.id)).filter(t => t && filtre(t));
  if (!c.length) return null;
  if (c.length > 1) return { erreur: `préfixe « ${s} » ambigu : ${c.length >= 6 ? 'au moins ' : ''}${c.length} fils correspondent ; donne l'id complet`, candidats: c.slice(0, 5).map(t => ({ id: t.id, titre: t.title })) };
  return { thread: c[0] };
}

/** etat (chantiers.etat()) → mêmes données, chaque chantier avec fil_id (id complet) et titre quand le fil est connu. */
export function enrichirChantiers(db, etat) {
  if (!etat?.chantiers) return etat;
  return { ...etat, chantiers: etat.chantiers.map(c => {
    const r = resoudreFil(db, c.fil);
    const pilote = db.piloteDuFil?.(r?.thread);
    return { ...c, fil_id: r?.thread?.id || null, titre: r?.thread?.title || null, ...(pilote ? { pilote_id: pilote } : {}), ...(r?.erreur ? { note: r.erreur } : {}) };
  }) };
}
