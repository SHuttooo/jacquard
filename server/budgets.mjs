// Budgets par fil, par tâche et par agent (A11, 25/11). Le coût est un équivalent API indicatif : rien n'est facturé,
// tout passe par les abonnements. Un budget sert à protéger les quotas d'un agent qui s'emballe.
//
// Règles :
//  - chaque fil a une limite (équiv. $ et/ou tokens comptés = neufs + cache écrit + sortie ; le cache relu ne compte pas) :
//    la sienne si l’utilisateur l'a réglée, sinon celle des règles (moteur.budgets) selon son type, plafonnée par le harnais ;
//  - la dépense d'un fil comprend celle de ses enfants (fils lancés par lui, tâches qu'il a créées) : un sous-agent ne
//    peut donc pas faire dépasser le budget de son parent, et sa propre limite est bornée par ce qu'il reste au parent ;
//  - la conversation principale et les Pilotes ont un budget par jour (24 h glissantes), les autres un budget total ;
//  - « continuer avec +X » ajoute X à la limite (pour un budget par jour : jusqu'à la fin de la période).

const n = x => (Number.isFinite(+x) ? +x : 0);
// Seules les lignes de runs écrites depuis le comptage par delta (26/11) sont fiables : elles ont « neufs ». Avant, cost_equiv_usd
// contenait parfois le CUMUL de la session (un fil à 0,05 $ affichait 321 $) : ces anciennes lignes ne comptent pas dans un budget.
export const FIABLE = 'neufs IS NOT NULL';
// Limite « sans limite pour ce fil » (choisie par l’utilisateur) : budget_usd = -1.
export const SANS_LIMITE = -1;
// 07/12 (Pilote Astrolab à 12,94 $ / 8 $ « épuisé », passé sur Gemini) : la limite d'un fil n'est plus qu'une allocation
// affichée. « epuise » ne vaut vrai qu'au FILET anti-emballement : FILET_FACTEUR × l'allocation (une vraie boucle). Au-delà,
// le fil est mis en pause avec une notice (runner.mjs), sans jamais changer de moteur ni réduire la méthode.
export const FILET_FACTEUR = 10;
const tokensRun = r => r.neufs != null ? n(r.neufs) + n(r.cache_ecrit) + n(r.output_tokens) : Math.max(0, n(r.input_tokens) - n(r.cache_tokens)) + n(r.output_tokens);

export function createBudgets({ db, getRegles, harnais = null }) {
  const regles = () => getRegles().moteur?.budgets || {};
  const H = pid => { try { return harnais?.effectif(pid)?.budget || {}; } catch { return {}; } };

  // ---------- Arbre : un fil, ses fils lancés, ses tâches (et leurs fils) ----------
  function arbre(threadId) {
    const fils = new Set([threadId]);
    const taches = new Set();
    for (let i = 0; i < 6; i++) { // profondeur bornée (pas de boucle)
      const avant = fils.size + taches.size;
      const ids = [...fils];
      const ph = ids.map(() => '?').join(',');
      for (const r of db.raw.prepare(`SELECT id FROM threads WHERE parent_thread_id IN (${ph})`).all(...ids)) fils.add(r.id);
      for (const r of db.raw.prepare(`SELECT id, thread_id FROM tasks WHERE parent_thread_id IN (${ph})`).all(...ids)) { taches.add(r.id); if (r.thread_id) fils.add(r.thread_id); }
      if (fils.size + taches.size === avant) break;
    }
    return { fils: [...fils], taches: [...taches] };
  }
  function somme(rows) { return rows.reduce((t, r) => ({ usd: t.usd + n(r.cost_equiv_usd), tokens: t.tokens + tokensRun(r), tours: t.tours + 1 }), { usd: 0, tokens: 0, tours: 0 }); }
  function depenseFil(threadId, depuis = null) {
    const { fils, taches } = arbre(threadId);
    const ph = a => a.map(() => '?').join(',');
    const rows = db.raw.prepare(`SELECT cost_equiv_usd, neufs, cache_ecrit, output_tokens, input_tokens, cache_tokens FROM runs WHERE (thread_id IN (${ph(fils)})${taches.length ? ` OR task_id IN (${ph(taches)})` : ''}) AND ${FIABLE} ${depuis ? 'AND started_at >= ?' : ''}`)
      .all(...fils, ...taches, ...(depuis ? [depuis] : []));
    const s = somme(rows);
    return { ...s, usd: +s.usd.toFixed(4), enfants: fils.length - 1 + taches.length };
  }
  function depenseTache(taskId) {
    const t = db.getTask(taskId);
    const rows = db.raw.prepare(`SELECT cost_equiv_usd, neufs, cache_ecrit, output_tokens, input_tokens, cache_tokens FROM runs WHERE (task_id = ?${t?.thread_id ? ' OR thread_id = ?' : ''}) AND ${FIABLE}`).all(taskId, ...(t?.thread_id ? [t.thread_id] : []));
    const s = somme(rows);
    return { ...s, usd: +s.usd.toFixed(4) };
  }

  // ---------- Limites ----------
  function typeFil(t) {
    const p = db.getProject(t.project_id);
    if (t.kind === 'coordinateur') return p?.parent_id ? 'pilote' : 'coordinateur';
    if (t.kind === 'tache') return 'tache';
    return t.parent_thread_id ? 'sous_fil' : 'fil';
  }
  function limiteFil(t) {
    const type = typeFil(t);
    const d = regles()[type] || regles().fil || {};
    const h = H(t.project_id);
    const periode = d.periode || (['coordinateur', 'pilote'].includes(type) ? 'jour' : 'total');
    if (t.budget_usd === SANS_LIMITE) return { type, usd: null, tokens: null, periode, source: 'sans_limite' };
    // Une allocation propre (en $ et/ou en tokens) remplace entièrement celle des règles.
    const propre = t.budget_usd != null || t.budget_tokens != null;
    let usd = propre ? t.budget_usd ?? null : d.usd ?? null, tokens = propre ? t.budget_tokens ?? null : d.tokens ?? null;
    const source = propre ? 'fil' : 'regles';
    // Harnais du projet (seulement plus restrictif).
    if (h.usd_par_fil && type !== 'tache') usd = usd == null ? h.usd_par_fil : Math.min(usd, h.usd_par_fil);
    if (h.tokens_par_fil && type !== 'tache') tokens = tokens == null ? h.tokens_par_fil : Math.min(tokens, h.tokens_par_fil);
    // Bonus « continuer avec +X » d'un budget par jour : valable jusqu'à la fin de la période.
    if (periode === 'jour' && t.budget_bonus && (() => { try { return JSON.parse(t.budget_bonus).jusqua > new Date().toISOString(); } catch { return false; } })()) {
      const b = JSON.parse(t.budget_bonus); if (usd != null) usd += n(b.usd); if (tokens != null) tokens += n(b.tokens);
    }
    return { type, usd, tokens, periode, source };
  }
  function limiteTache(task) {
    const d = regles().tache || {};
    const h = H(task.project_id);
    if (task.budget_usd === SANS_LIMITE) return { type: 'tache', usd: null, tokens: null, periode: 'total', source: 'sans_limite' };
    const propre = task.budget_usd != null || task.budget_tokens != null;
    let usd = propre ? task.budget_usd ?? null : d.usd ?? null, tokens = propre ? task.budget_tokens ?? null : d.tokens ?? null;
    if (h.usd_par_tache) usd = usd == null ? h.usd_par_tache : Math.min(usd, h.usd_par_tache);
    if (h.tokens_par_tache) tokens = tokens == null ? h.tokens_par_tache : Math.min(tokens, h.tokens_par_tache);
    return { type: 'tache', usd, tokens, periode: 'total', source: task.budget_usd != null || task.budget_tokens != null ? 'tache' : 'regles' };
  }

  const restants = (lim, dep) => ({ usd: lim.usd == null ? null : +(lim.usd - dep.usd).toFixed(4), tokens: lim.tokens == null ? null : lim.tokens - dep.tokens });
  const depasse = r => (r.usd != null && r.usd <= 0) || (r.tokens != null && r.tokens <= 0);
  // Filet : la dépense propre du fil (enfants compris) atteint FILET_FACTEUR × son allocation.
  const filetDe = (lim, dep) => {
    const usd = lim.usd != null && lim.usd > 0 ? +(lim.usd * FILET_FACTEUR).toFixed(4) : null;
    const tokens = lim.tokens != null && lim.tokens > 0 ? lim.tokens * FILET_FACTEUR : null;
    // 08/12 : plus de filet en argent ni en tokens (L’utilisateur). Le seuil reste calculé pour l'affichage, jamais « atteint »
    // (budgets.pilote de regles.yaml n'est plus qu'une allocation affichée) ; « epuise » vaut donc toujours faux.
    return { facteur: FILET_FACTEUR, usd, tokens, atteint: false, indicatif: true };
  };
  const minN = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));

  /** État du budget d'un fil, borné par ses parents (fils qui l'ont lancé). */
  function etatFil(threadId) {
    const t = db.getThread(threadId);
    if (!t) return null;
    const lim = limiteFil(t);
    const depuis = lim.periode === 'jour' ? new Date(Date.now() - 86400e3).toISOString() : null;
    const dep = depenseFil(t.id, depuis);
    const propre = restants(lim, dep);
    let restant = { ...propre }, bornePar = null;
    // Parents : le fil ne peut pas dépenser plus que ce qu'il reste à chacun d'eux.
    let p = t.parent_thread_id ? db.getThread(t.parent_thread_id) : null;
    for (let i = 0; p && i < 6; i++) {
      const lp = limiteFil(p);
      const dp = depenseFil(p.id, lp.periode === 'jour' ? new Date(Date.now() - 86400e3).toISOString() : null);
      const rp = restants(lp, dp);
      if ((rp.usd != null && (restant.usd == null || rp.usd < restant.usd)) || (rp.tokens != null && (restant.tokens == null || rp.tokens < restant.tokens))) bornePar = p.id;
      restant = { usd: minN(restant.usd, rp.usd), tokens: minN(restant.tokens, rp.tokens) };
      p = p.parent_thread_id ? db.getThread(p.parent_thread_id) : null;
    }
    const ratio = Math.max(lim.usd ? dep.usd / lim.usd : 0, lim.tokens ? dep.tokens / lim.tokens : 0);
    const filet = filetDe(lim, dep);
    return { thread_id: t.id, type: lim.type, limite: lim, depense: dep, restant, borne_par: bornePar, ratio: +ratio.toFixed(3), allocation_depassee: depasse(restant), filet, epuise: filet.atteint, etat: t.etat || null };
  }
  /** État du budget d'une tâche, bornée par le fil qui l'a créée. */
  function etatTache(taskId) {
    const task = db.getTask(taskId);
    if (!task) return null;
    const lim = limiteTache(task), dep = depenseTache(task.id);
    let restant = restants(lim, dep), bornePar = null;
    if (task.parent_thread_id) {
      const ep = etatFil(task.parent_thread_id);
      if (ep) {
        if ((ep.restant.usd != null && (restant.usd == null || ep.restant.usd < restant.usd)) || (ep.restant.tokens != null && (restant.tokens == null || ep.restant.tokens < restant.tokens))) bornePar = task.parent_thread_id;
        restant = { usd: minN(restant.usd, ep.restant.usd), tokens: minN(restant.tokens, ep.restant.tokens) };
      }
    }
    const ratio = Math.max(lim.usd ? dep.usd / lim.usd : 0, lim.tokens ? dep.tokens / lim.tokens : 0);
    const filet = filetDe(lim, dep);
    return { task_id: task.id, type: 'tache', limite: lim, depense: dep, restant, borne_par: bornePar, ratio: +ratio.toFixed(3), allocation_depassee: depasse(restant), filet, epuise: filet.atteint };
  }

  /**
   * Limite donnée à un enfant (fil lancé, tâche créée) : la demande ou le défaut de son type, jamais plus que ce qu'il
   * reste au parent. Renvoie { usd, tokens } à enregistrer sur l'enfant (visible dans l'interface).
   */
  function limiteEnfant(parentThreadId, { type = 'sous_fil', usd = null, tokens = null } = {}) {
    const d = regles()[type] || {};
    let u = usd ?? d.usd ?? null, k = tokens ?? d.tokens ?? null;
    const ep = parentThreadId ? etatFil(parentThreadId) : null;
    if (ep) { u = minN(u, ep.restant.usd != null ? Math.max(0, ep.restant.usd) : null); k = minN(k, ep.restant.tokens != null ? Math.max(0, ep.restant.tokens) : null); }
    return { usd: u == null ? null : +u.toFixed(4), tokens: k };
  }

  /** « Continuer avec +X » : relève la limite du fil (ou de la tâche). */
  function relever(threadId, { usd = 0, tokens = 0 } = {}) {
    const t = db.getThread(threadId);
    const lim = limiteFil(t);
    if (lim.periode === 'jour' && t.budget_usd == null && t.budget_tokens == null) {
      const fin = new Date(Date.now() + 86400e3).toISOString();
      let b = {}; try { b = JSON.parse(t.budget_bonus || '{}'); if (!(b.jusqua > new Date().toISOString())) b = {}; } catch {}
      db.raw.prepare(`UPDATE threads SET budget_bonus = ?, etat = NULL WHERE id = ?`).run(JSON.stringify({ usd: n(b.usd) + n(usd), tokens: n(b.tokens) + n(tokens), jusqua: fin }), t.id);
    } else {
      // Limite propre : celle du fil, ou celle par défaut, plus X.
      const base = limiteFil({ ...t, budget_bonus: null });
      db.raw.prepare(`UPDATE threads SET budget_usd = ?, budget_tokens = ?, etat = NULL WHERE id = ?`).run(base.usd == null ? null : +(base.usd + n(usd)).toFixed(4), base.tokens == null ? null : base.tokens + n(tokens), t.id);
    }
    return etatFil(threadId);
  }
  function releverTache(taskId, { usd = 0, tokens = 0 } = {}) {
    const task = db.getTask(taskId), lim = limiteTache(task);
    db.raw.prepare(`UPDATE tasks SET budget_usd = ?, budget_tokens = ? WHERE id = ?`).run(lim.usd == null ? null : +(lim.usd + n(usd)).toFixed(4), lim.tokens == null ? null : lim.tokens + n(tokens), taskId);
    return etatTache(taskId);
  }

  return { arbre, depenseFil, depenseTache, limiteFil, limiteTache, etatFil, etatTache, limiteEnfant, relever, releverTache, tokensRun, typeFil };
}
