// Arrêt d'un arbre de fils et « Tout arrêter » (#70, 30/11/2026, plainte de l’utilisateur : « Arrête tous les fils » ne marchait
// pas du premier coup : arreter_fil n'arrêtait qu'un fil, ses sous-fils continuaient et le parent était réveillé).
//
// Un arrêt couvre tout ce qui dépend du fil : le fil et ses descendants (tours en cours, file d'attente de l'orchestration,
// messages en file, relais retenus : server/orchestration.mjs › arreterArbre), leurs tâches (en file, en cours, en attente
// d'accord → annulées, relançables par « Lancer »), leurs commandes PC (pas encore parties → annulées ; en cours → arrêt
// demandé au PC) et leurs travaux d'exécuteurs. Rien ne repart seul : le moteur refuse tout tour automatique d'un fil
// arrêté tant que l’utilisateur n'y a pas écrit (runner.ajouterGardeArret).
// « Tout arrêter » fait la même chose pour chaque arbre qui a quelque chose en cours, et vide la file des tâches.
// Chien de garde (01/12, server/chien-de-garde.mjs) : les fils arrêtés sont notés chez lui (en base : ils ne sont pas relancés,
// même après un redémarrage, tant que l’utilisateur n'y a pas écrit), et « Tout arrêter » arrête AUSSI les fils au repos qui ont
// encore du travail prévu (plan pas fini, messages en file) : sinon le chien les relancerait derrière l'arrêt.

export function createArretArbre({ db, runner, orchestration, executeurs = null, chien = null, planFil = null }) {
  const R = db.raw;
  const pf = planFil || runner?.planFil || null;
  const iso = () => new Date().toISOString();
  const ph = l => l.map(() => '?').join(',');

  function annulerTaches(ids) {
    if (!ids.length) return [];
    let l = [];
    try { l = R.prepare(`SELECT id, etat, project_id FROM tasks WHERE thread_id IN (${ph(ids)}) AND etat IN ('a_faire', 'en_cours', 'verification', 'attend_accord')`).all(...ids); } catch { return []; }
    for (const t of l) {
      R.prepare(`UPDATE tasks SET etat = 'annule', updated_at = ? WHERE id = ?`).run(iso(), t.id);
      try { runner.emit({ type: 'task', task: db.getTask(t.id) }); } catch {}
    }
    try { runner.retirerTachesFile?.(id => l.some(t => t.id === id)); } catch {}
    return l.map(t => t.id);
  }
  function arreterPC(ids) {
    if (!ids.length) return { annulees: 0, arretees: 0 };
    try {
      const a = R.prepare(`UPDATE pc_travaux SET statut = 'annule', fini_le = ? WHERE thread_id IN (${ph(ids)}) AND statut IN ('pret', 'analyse', 'analyse_en_cours')`).run(iso(), ...ids).changes;
      const b = R.prepare(`UPDATE pc_travaux SET arret = 1 WHERE thread_id IN (${ph(ids)}) AND statut = 'en_cours' AND COALESCE(arret, 0) = 0`).run(...ids).changes;
      return { annulees: a, arretees: b };
    } catch { return { annulees: 0, arretees: 0 }; }
  }
  function arreterTravaux(ids) {
    let n = 0;
    try { for (const w of executeurs?.enCours?.() || []) if (w.fil && ids.includes(w.fil) && executeurs.arreter(w.id)) n++; } catch {}
    return n;
  }
  function arreterPlans(ids) {
    let n = 0;
    if (!pf?.arreter) return n;
    for (const id of new Set(ids)) {
      try { if (pf.arreter(id, 'arret')) n++; } catch (e) { console.error('arrêt (plan)', e.message); }
    }
    return n;
  }
  function completer(r) {
    const ids = r.fils || r.ids || [];
    const cibles = ids.filter(x => x !== r.sauf);
    const taches = annulerTaches(ids);
    const pc = arreterPC(ids);
    const travaux = arreterTravaux(ids);
    const plans = arreterPlans(cibles);
    try { chien?.noterArret?.(cibles); } catch (e) { console.error('arrêt (chien de garde)', e.message); }
    try { runner.emit({ type: 'en_cours' }); } catch {}
    return { ...r, taches, pc, travaux, plans };
  }

  /** Arrête le fil id et tout son arbre. */
  function arreterArbre(id, opts = {}) {
    const r = orchestration.arreterArbre(id, opts);
    return r.ok ? completer({ ...r, sauf: opts.sauf || null }) : r;
  }
  /** Tout arrêter : chaque arbre actif, plus la file des tâches (routines, Évolution… pas encore parties). */
  function toutArreter(opts = {}) {
    const r = orchestration.toutArreter(opts);
    // Fils au repos avec du travail prévu (que le chien de garde relancerait) : arrêtés aussi, avec leur arbre.
    let auRepos = [];
    try {
      const vus = new Set(r.fils || []);
      for (const id of chien?.filsAvecTravail?.() || []) {
        if (vus.has(id) || id === opts.sauf) continue;
        const t = db.getThread(id); if (!t || (opts.visible && !opts.visible(t.project_id))) continue;
        const a = orchestration.arreterArbre(id, { par: opts.par || 'L’utilisateur', raison: opts.raison || 'tout arrêter', sauf: opts.sauf || null, message: false });
        for (const x of a.ids || []) vus.add(x);
        auRepos.push(...(a.ids || []));
      }
    } catch (e) { console.error('tout arrêter (fils au repos)', e.message); }
    if (auRepos.length) { r.fils = [...new Set([...(r.fils || []), ...auRepos])]; r.au_repos = auRepos.length; }
    const res = completer({ ...r, sauf: opts.sauf || null });
    // Tâches en file dans le moteur (pas encore de fil, ou fil sans tour) : annulées aussi.
    let file = [];
    try { file = runner.retirerTachesFile?.(() => true) || []; } catch {}
    for (const id of file) {
      try { R.prepare(`UPDATE tasks SET etat = 'annule', updated_at = ? WHERE id = ? AND etat IN ('a_faire', 'en_cours')`).run(iso(), id); runner.emit({ type: 'task', task: db.getTask(id) }); } catch {}
    }
    return { ...res, taches: [...new Set([...(res.taches || []), ...file])] };
  }
  return { arreterArbre, toutArreter };
}
