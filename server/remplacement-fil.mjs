// Fil remplacé (03/12/2026, noté par Évolution, fiche 2f572e1ff147) : après le redémarrage de 19 h 26, le fil ebf4993a
// (Débogueur, fiches 37ddcdc1ae42 et 2ec55b7e1f29) a échoué à sa reprise (session Antigravity corrompue, 400) ; le
// coordinateur a lancé un fil de remplacement (c0dbd852) avec le même brief ; puis l'ancien est reparti quand même : deux
// fils sur la même fiche, double dépense Gemini, doublon de branches.
// Règle : un fil n'est plus repris (reprise au démarrage, relance du chien de garde) quand un fil PLUS RÉCENT, frère (même
// parent) et non archivé, a reçu la même demande : mêmes fiches d'Évolution (identifiants de 12 caractères hexadécimaux)
// dans le premier message, ou, sans fiche, le même premier message. Lecture seule de la base.

const RE_FICHE = /\b[0-9a-f]{12}\b/g;
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Fiches d'Évolution citées dans un texte (identifiants de 12 caractères hexadécimaux, avec au moins un chiffre). Pur. */
export function fichesDe(texte) {
  return [...new Set((String(texte || '').match(RE_FICHE) || []).filter(x => /\d/.test(x) && /[a-f]/.test(x)))].sort();
}

/** Même demande ? Même rôle (s’il est dit), et fiches en commun, ou, sans fiche des deux côtés, même début de brief (600 caractères normalisés). Pur. */
export function memeDemande(a, b) {
  // Rôles différents (codeur et relecteur sur la même fiche) : deux demandes distinctes.
  const role = x => (String(x || '').match(/^#\s*Ton r[ôo]le\s*:\s*(.+)$/im)?.[1] || '').trim().toLowerCase();
  if (role(a) && role(b) && role(a) !== role(b)) return false;
  const fa = fichesDe(a), fb = fichesDe(b);
  if (fa.length || fb.length) return fa.length > 0 && fb.length > 0 && fa.some(x => fb.includes(x));
  const na = norm(a).slice(0, 600), nb = norm(b).slice(0, 600);
  return na.length >= 80 && na === nb;
}

/**
 * Fil plus récent qui remplace celui-ci, ou null. raw = base sqlite (db.raw). Seulement pour un sous-fil (parent connu) :
 * les fils de l’utilisateur ne sont jamais jugés « remplacés ».
 */
export function remplacantDe(raw, thread) {
  if (!raw || !thread?.id || !thread.parent_thread_id) return null;
  const premier = id => raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id LIMIT 1`).get(id)?.content || '';
  const moi = premier(thread.id);
  if (!moi) return null;
  const freres = raw.prepare(`SELECT id, title, created_at FROM threads WHERE parent_thread_id = ? AND id != ? AND archive = 0 AND created_at > ? ORDER BY created_at DESC LIMIT 30`)
    .all(thread.parent_thread_id, thread.id, thread.created_at || '');
  for (const f of freres) if (memeDemande(moi, premier(f.id))) return { id: f.id, title: f.title, created_at: f.created_at };
  return null;
}
