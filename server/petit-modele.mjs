// Un appel court à un modèle, SANS OUTIL (plan d'objectif, contradicteur…), même chemin que server/suggestion.mjs et
// server/veilleur.mjs : liste de choix « fournisseur:modèle » essayés dans l'ordre, premier disponible, coût noté dans la
// table runs (kind donné par l'appelant). Aucune action possible : Claude sans outils (éphémère), les autres en simple chat.
// exclure : identifiant de fournisseur à éviter (le contradicteur doit être un AUTRE moteur que l'auteur du plan).

export async function appelerModele({ modeles = [], exclure = null, getProviders = () => ({ byId: {} }), resolveChain = () => [], disponible = p => p.status().catch(() => ({ ok: false })),
  db = null, kind = 'appel', systeme = '', prompt = '', delai_s = 120, effort = 'low', project_id = null, thread_id = null } = {}) {
  for (const sel of modeles) {
    let [id, model = ''] = String(sel).split(':');
    if (exclure && id === exclure) continue;
    const fournisseurs = getProviders();
    const p = fournisseurs.byId?.[id]; if (!p && !fournisseurs.pauses?.[id]) continue;
    if (p?.type === 'agy-cli' && /^(flash|lite)$/i.test(model)) { const st = await disponible(p).catch(() => ({})); const fam = Object.keys(st?.familles || {}).find(k => new RegExp(model, 'i').test(k)); if (!fam) continue; model = fam; }
    let chain = []; try { chain = resolveChain(`${id}:${model}`, { role: 'verification', project: null }); } catch {}
    for (const { provider, model: mod } of chain) {
      if (exclure && provider.id === exclure) continue;
      if (!(await disponible(provider).catch(() => ({ ok: false }))).ok) continue;
      const t0 = Date.now(); let text = '', usage = null;
      try {
        const req = provider.supportsHistory ? { history: [{ role: 'system', content: systeme }, { role: 'user', content: prompt }] } : { prompt };
        const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort } : { effort };
        for await (const ev of provider.chat({ ...req, systemPrompt: systeme, model: mod, signal: AbortSignal.timeout(delai_s * 1000), agent })) {
          if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
          if (text.length > 30000) break;
        }
        db?.addRun?.({ thread_id, project_id, kind, provider: provider.id, model: mod, niveau: 'lecture', incognito: 0, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
          input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact });
        if (text.trim()) return { text, usage, fournisseur: provider.id, modele: mod || '' };
      } catch (e) { db?.addRun?.({ thread_id, project_id, kind, provider: provider.id, model: mod, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
    }
  }
  return null;
}
