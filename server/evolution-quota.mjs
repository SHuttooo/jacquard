// Part de quota d'Évolution (02/12/2026, point 8 du plan « Évolution autonome ») : la boucle d'Évolution ne doit pas
// manger l'abonnement de l’utilisateur. On mesure, sur une fenêtre glissante (7 jours), les jetons des tours lancés pour le
// Pilote Évolution (tâches « codeur » des lots, relectures de l'Auditeur, fils des lots, projet jacquard-next) et la part
// qu'ils représentent de TOUS les tours de Jacquard. Au-delà de part_max (et d'un plancher absolu), le Pilote ne lance plus
// de lot ; il reprend seul quand la part redescend. Aucune lecture des quotas des fournisseurs : seulement la table runs.
//
// Réglages : config/jacquard.yaml (ou local.yaml) › evolution.quota { part_max, fenetre_jours, plancher_jetons }.

export const QUOTA_DEFAUT = { part_max: 0.15, fenetre_jours: 7, plancher_jetons: 2_000_000 };

// Jetons d'un tour, comptés comme le compteur local des quotas (server/index.mjs › /api/quotas) : jetons neufs (ou entrée
// moins cache), écriture du cache et sortie. Les lectures du cache, presque gratuites, ne comptent pas.
export const SQL_JETONS_RUN = `COALESCE(neufs, MAX(0, COALESCE(input_tokens,0) - COALESCE(cache_tokens,0) - COALESCE(cache_ecrit,0))) + COALESCE(cache_ecrit,0) + COALESCE(output_tokens,0)`;

/** Somme des jetons des tours depuis `depuis` (ISO), avec un filtre SQL facultatif sur la table runs (alias r).
 *  Erreur SQL → null (03/12 : jamais 0, une mesure impossible n'est pas « rien consommé »). */
export function jetonsRuns(db, { depuis, filtre = '', params = [] } = {}) {
  const sql = `SELECT COALESCE(SUM(${SQL_JETONS_RUN.replace(/\b(neufs|input_tokens|cache_tokens|cache_ecrit|output_tokens)\b/g, 'r.$1')}), 0) n FROM runs r WHERE r.started_at >= ?${filtre ? ` AND (${filtre})` : ''}`;
  try { const n = Number(db.raw.prepare(sql).get(depuis, ...params)?.n ?? 0); return Number.isFinite(n) ? n : null; } catch { return null; }
}

/** Réglages effectifs (valeurs absurdes → défaut). Pur. */
export function reglageQuota(q = {}) {
  const x = { ...QUOTA_DEFAUT, ...(q && typeof q === 'object' ? q : {}) };
  const part = Number(x.part_max), j = Number(x.fenetre_jours), p = Number(x.plancher_jetons);
  return {
    actif: x.actif !== false,
    part_max: part > 0 && part <= 1 ? part : QUOTA_DEFAUT.part_max,
    fenetre_jours: j > 0 && j <= 60 ? j : QUOTA_DEFAUT.fenetre_jours,
    plancher_jetons: p >= 0 ? p : QUOTA_DEFAUT.plancher_jetons,
  };
}

/** Décision pure : dépassement si la part dépasse part_max ET que les jetons d'Évolution dépassent le plancher. */
export function decisionQuota({ jetons = 0, total = 0, part_max, plancher_jetons, actif = true }) {
  const part = total > 0 ? jetons / total : 0;
  return { part: Math.round(part * 1000) / 1000, depasse: !!actif && part > part_max && jetons >= plancher_jetons };
}

// Tours du Pilote : tâche du lot (codeur), tâche de relecture (Auditeur), et tout tour d'un fil de lot (vérifications).
// Relectures croisées et deuxièmes avis (03/12, server/relecture-croisee.mjs) : comptés dans la part d'Évolution.
export const FILTRE_PILOTE = `r.project_id = ? AND (r.task_id IN (SELECT task_id FROM evolution_lots WHERE task_id IS NOT NULL UNION SELECT audit_task FROM evolution_lots WHERE audit_task IS NOT NULL) OR r.thread_id IN (SELECT thread_id FROM evolution_lots WHERE thread_id IS NOT NULL) OR r.kind IN ('relecture_croisee', 'deuxieme_avis', 'tri_fiche'))`;

/** Mesure complète. → { jetons, total, part, part_max, plancher_jetons, fenetre_jours, depasse, depuis } */
export function mesurerQuotaEvolution(db, { maintenant = Date.now(), reglage = {}, projet = 'jacquard-next' } = {}) {
  const r = reglageQuota(reglage);
  const depuis = new Date(maintenant - r.fenetre_jours * 86400e3).toISOString();
  const jetons = jetonsRuns(db, { depuis, filtre: FILTRE_PILOTE, params: [projet] });
  const total = jetonsRuns(db, { depuis });
  // Mesure impossible (erreur SQL) = dépassement : la boucle se met en pause plutôt que de dépenser à l'aveugle (03/12).
  if (jetons == null || total == null) return { jetons: jetons ?? 0, total: total ?? 0, part: 0, depasse: !!r.actif, erreur: 'mesure des jetons impossible (erreur SQL sur la table runs)', part_max: r.part_max, plancher_jetons: r.plancher_jetons, fenetre_jours: r.fenetre_jours, actif: r.actif, depuis };
  return { jetons, total, ...decisionQuota({ jetons, total, ...r }), part_max: r.part_max, plancher_jetons: r.plancher_jetons, fenetre_jours: r.fenetre_jours, actif: r.actif, depuis };
}

const pct = x => `${Math.round(x * 1000) / 10} %`;
const mJ = n => (n >= 1e6 ? `${Math.round(n / 1e5) / 10} M` : n >= 1e3 ? `${Math.round(n / 100) / 10} k` : String(n));
/** Message posté (une fois) quand la boucle se met en pause. Pur. */
export function messagePauseQuota(m) {
  if (m.erreur) return `⏸ Évolution en pause (part de quota) : ${m.erreur}. Aucun nouveau chantier n'est lancé tant que la mesure ne marche pas ; ceux en cours finissent. La boucle reprend seule quand la mesure revient sous le plafond.`;
  return `⏸ Évolution en pause (part de quota) : sur ${m.fenetre_jours} jours, les chantiers d'Évolution ont pris ${mJ(m.jetons)} jetons, soit ${pct(m.part)} de tout ce que Jacquard a consommé (plafond ${pct(m.part_max)}). `
    + `Aucun nouveau chantier n'est lancé ; ceux en cours finissent. La boucle reprend seule quand la part redescend sous ${pct(m.part_max)}. `
    + `Réglage : config/jacquard.yaml › evolution.quota (part_max, fenetre_jours, plancher_jetons).`;
}
export const resumeQuota = m => m.erreur ? `mesure impossible (${m.erreur})` : `${pct(m.part)} sur ${m.fenetre_jours} j (${mJ(m.jetons)} / ${mJ(m.total)} jetons, plafond ${pct(m.part_max)})`;
