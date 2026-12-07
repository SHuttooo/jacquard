// Seuils de quota par niveau de tâche (03/12, demande de l’utilisateur : « une tâche vraiment très complexe, avec Opus, on
// la fait jusqu'à 10 % ; d'autres jusqu'à 40 % »). Chaque niveau de tâche (classé sans modèle par difficulte.mjs) garde
// une RÉSERVE de quota d'abonnement : en dessous de cette part restante, la tâche ne part plus sur cet abonnement mais sur
// un autre moteur encore au-dessus de sa réserve (Gemini via Antigravity, Codex via ChatGPT, un modèle plus léger de la
// chaîne, le local). Rien n'est silencieux : chaque bascule est écrite au journal et affichée.
//
// - Valeurs en % RESTANT de la pire fenêtre de l'abonnement (semaine ou 5 h), comme l’utilisateur les dit.
// - Réglables dans Usage › Quotas et routeur (fichier data/quota-seuils.json, non noyau), au-dessus de jacquard.yaml /
//   local.yaml › quota_seuils, au-dessus des valeurs par défaut ci-dessous. Une valeur par moteur est possible
//   (par_moteur.<id fournisseur>.<niveau>).
// - Un choix explicite de modèle par l’utilisateur n'est jamais modifié ; un projet sensible reste en local ; seul l'épuisement
//   réel (100 %) bloque, comme avant.

export const NIVEAUX = ['difficile', 'courant', 'simple'];
export const SEUILS_DEFAUT = Object.freeze({ difficile: 10, courant: 40, simple: 60, ordre_secours: ['agy-cli', 'codex-cli'] });
export const LIBELLE_NIVEAU = { difficile: 'tâche très complexe', courant: 'tâche moyenne', simple: 'tâche simple' };

const borne = v => (Number.isFinite(+v) ? Math.max(0, Math.min(100, Math.round(+v))) : null);

/** Fusionne les sources (de la plus faible à la plus forte) en { difficile, courant, simple, par_moteur, ordre_secours }. */
export function fusionnerSeuils(...sources) {
  const r = { difficile: SEUILS_DEFAUT.difficile, courant: SEUILS_DEFAUT.courant, simple: SEUILS_DEFAUT.simple, par_moteur: {}, ordre_secours: [...SEUILS_DEFAUT.ordre_secours] };
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    for (const n of NIVEAUX) { const v = borne(s[n]); if (v != null) r[n] = v; }
    if (s.par_moteur && typeof s.par_moteur === 'object') {
      for (const [id, m] of Object.entries(s.par_moteur)) {
        if (!m || typeof m !== 'object') continue;
        const o = { ...(r.par_moteur[id] || {}) };
        for (const n of NIVEAUX) { const v = borne(m[n]); if (v != null) o[n] = v; else if (m[n] === null) delete o[n]; }
        if (Object.keys(o).length) r.par_moteur[id] = o; else delete r.par_moteur[id];
      }
    }
    if (Array.isArray(s.ordre_secours)) r.ordre_secours = s.ordre_secours.map(String).filter(Boolean);
  }
  return r;
}

/** Vérifie un réglage envoyé par l'interface ; rend { ok, seuils } ou { ok: false, erreur }. */
export function validerSeuils(b = {}) {
  const out = {};
  for (const n of NIVEAUX) if (b[n] != null) {
    const v = borne(b[n]);
    if (v == null) return { ok: false, erreur: `${n} : nombre de 0 à 100 attendu` };
    out[n] = v;
  }
  if (b.par_moteur != null) {
    if (typeof b.par_moteur !== 'object') return { ok: false, erreur: 'par_moteur : objet attendu' };
    out.par_moteur = {};
    for (const [id, m] of Object.entries(b.par_moteur)) {
      if (!/^[\w.-]{1,40}$/.test(id) || !m || typeof m !== 'object') return { ok: false, erreur: `par_moteur.${id} invalide` };
      out.par_moteur[id] = {};
      for (const n of NIVEAUX) if (m[n] != null && m[n] !== '') { const v = borne(m[n]); if (v == null) return { ok: false, erreur: `par_moteur.${id}.${n} : 0 à 100` }; out.par_moteur[id][n] = v; }
    }
  }
  if (b.ordre_secours != null) {
    if (!Array.isArray(b.ordre_secours) || b.ordre_secours.some(x => !/^[\w.-]{1,40}$/.test(String(x)))) return { ok: false, erreur: 'ordre_secours : liste de types de fournisseurs' };
    out.ordre_secours = b.ordre_secours.map(String);
  }
  return { ok: true, seuils: out };
}

/** Réserve (en % restant) d'un niveau pour un fournisseur. */
export function reserve(seuils, niveau, providerId) {
  const n = NIVEAUX.includes(niveau) ? niveau : 'courant';
  return seuils?.par_moteur?.[providerId]?.[n] ?? seuils?.[n] ?? SEUILS_DEFAUT[n];
}
/** Même chose en % UTILISÉ (ce que mesurent les fenêtres). */
export const seuilUtilise = (seuils, niveau, providerId) => 100 - reserve(seuils, niveau, providerId);

/** Niveau de la tâche pour le quota : la coordination n'est jamais « simple » (plancher Opus de l’utilisateur). */
export function niveauPourQuota(classe, { role = 'chat', coordinateur = false } = {}) {
  const n = classe?.niveau || 'courant';
  if ((coordinateur || role === 'coordination') && n === 'simple') return 'courant';
  return n;
}

/**
 * Réordonne une chaîne automatique selon les réserves du niveau.
 * chain : [{ provider, model }] ; charge(c) → { pct, fenetre, resetsAt } | null (pct = % utilisé).
 * secours : fournisseurs à ajouter s'ils manquent (dans l'ordre voulu), exclu(p) → true pour un fournisseur indisponible.
 * Rend { chain, bascule } :
 *   - bascule null : rien à faire (tête sous sa réserve, ou chaîne vide) ;
 *   - bascule.vers défini : nouvelle tête ; bascule.sans_secours = true quand aucun autre moteur n'est sous sa réserve
 *     (la chaîne ne change pas, mais il faut le dire).
 */
export function reordonnerParQuota(chain, { niveau = 'courant', seuils = SEUILS_DEFAUT, charge = () => null, secours = [], exclu = () => false, sensible = false, personne = 'moi' } = {}) {
  const rien = { chain, bascule: null };
  if (!Array.isArray(chain) || !chain.length || sensible || personne === 'autre') return rien;
  const pct = c => charge(c)?.pct ?? 0;
  const limite = c => seuilUtilise(seuils, niveau, c.provider.id);
  const sous = c => !c.provider.local && pct(c) >= limite(c);
  const tete = chain[0];
  if (!sous(tete)) return rien;
  const q = charge(tete) || {};
  const base = { de: tete, pct: q.pct ?? null, fenetre: q.fenetre || '', resetsAt: q.resetsAt || null, niveau, reserve: reserve(seuils, niveau, tete.provider.id) };
  const bons = chain.filter(c => !c.provider.local && !sous(c));
  const locaux = chain.filter(c => c.provider.local);
  const charges = chain.filter(sous);
  const ajouts = [];
  for (const p of secours) {
    if (!p || p.local || exclu(p) || chain.some(c => c.provider.id === p.id) || ajouts.some(c => c.provider.id === p.id)) continue;
    const e = { provider: p, model: '', autoQuota: true };
    if (sous(e)) continue;
    ajouts.push(e);
  }
  const avant = [...bons, ...ajouts];
  if (!avant.length) return { chain, bascule: { ...base, vers: null, sans_secours: true } };
  const nouvelle = [...avant, ...locaux, ...charges];
  return { chain: nouvelle, bascule: { ...base, vers: nouvelle[0], sans_secours: false } };
}

/** Phrase lisible (journal, toast, information de l'agent). */
export function phraseBascule(b, nom = p => p?.nom || p?.id) {
  if (!b) return '';
  const court = p => String(nom(p) || '').replace(/ \(.*\)$/, '');
  const restant = b.pct != null ? Math.max(0, Math.round(100 - b.pct)) : null;
  const ou = `${court(b.de.provider)}${b.de.model ? ` ${b.de.model}` : ''} : ${restant != null ? `${restant} % restant` : 'quota bas'}${b.fenetre ? ` (${b.fenetre})` : ''}, réserve ${b.reserve} % pour une ${LIBELLE_NIVEAU[b.niveau] || b.niveau}`;
  if (b.sans_secours) return `Quota : ${ou}. Aucun autre moteur disponible sous sa réserve : je continue sur ${court(b.de.provider)}.`;
  return `Quota : ${ou} → ${court(b.vers.provider)}${b.vers.model ? ` (${b.vers.model})` : ''} pour ce tour.`;
}
