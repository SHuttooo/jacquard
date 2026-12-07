// Recherches web en accord : pas deux cartes pour la même recherche (simulation du 01/12, demande n° 5).
// Constat : un sous-fil chercheur a eu une carte pour « stepper motor vs DC motor … hold torque … » ; l’utilisateur (le robot)
// a validé ; relancé pour « refaire l'action », l'agent a réécrit sa requête (« holding torque ») : l'empreinte exacte ne
// correspondait plus, l'accord validé n'a pas été consommé et une 2e carte identique est apparue (Q100 restée « validée »).
// Ici, hors noyau, deux recherches sont « la même » si leurs mots (sans accents, casse ni terminaisons -s/-es/-ed/-ing)
// se recouvrent à 80 % au moins (indice de Jaccard). Seulement pour WebSearch (lecture du web, requête bornée à 300
// caractères par le garde) : ni commande, ni écriture, ni envoi.
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const racine = m => (m.length > 4 ? m.replace(/(ing|ed|es|s)$/, '') : m);

/** Mots significatifs d'une requête (ensemble). */
export function motsRequete(q) {
  return new Set(norm(q).split(/[^a-z0-9]+/).filter(m => m.length > 1).map(racine));
}

/** Deux requêtes de recherche disent-elles la même chose ? (Jaccard des mots ≥ seuil) */
export function requetesProches(a, b, seuil = 0.8) {
  const A = motsRequete(a), B = motsRequete(b);
  if (!A.size || !B.size) return false;
  let inter = 0; for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter) >= seuil;
}

/**
 * Demande d'accord WebSearch déjà posée dans ce fil pour une recherche proche, encore ouverte ou validée sans avoir été
 * refaite, depuis moins de `minutes`. Rend { id, cle, statut, titre } ou null.
 */
export function rechercheDejaDemandee(R, th, query, { minutes = 30, maintenant = Date.now() } = {}) {
  if (!th || !String(query || '').trim() || String(query).length > 300) return null;
  const depuis = new Date(maintenant - minutes * 60e3).toISOString();
  const l = R.prepare(`SELECT id, cle, statut, titre, detail FROM demandes WHERE thread_id = ? AND statut IN ('ouverte', 'validee') AND type = 'permission' AND cree_le >= ? AND detail LIKE '%"outil":"natif:WebSearch"%' ORDER BY id DESC LIMIT 50`).all(th, depuis);
  for (const x of l) {
    let dt = {}; try { dt = JSON.parse(x.detail || '{}'); } catch { continue; }
    if (dt.outil !== 'natif:WebSearch' || dt.suppression) continue;
    if (requetesProches(dt.input?.query, query)) return { id: x.id, cle: x.cle, statut: x.statut, titre: x.titre };
  }
  return null;
}

/** Consomme une demande validée (recherche reformulée par l'agent) : passe à « exécutée », une seule fois. */
export function consommerRechercheProche(R, id) {
  return R.prepare(`UPDATE demandes SET statut = 'executee', reponse = 'validé, refait par l’agent (recherche reformulée)' WHERE id = ? AND statut = 'validee'`).run(Number(id)).changes > 0;
}
