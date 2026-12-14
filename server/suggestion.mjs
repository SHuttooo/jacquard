import { texteBascule, estQuota } from './fond-secours.mjs';
// Suggestion de prochain message dans la zone de saisie (demande de l’utilisateur, 29/11, comme ChatGPT) : quand la saisie est
// vide et que le fil est au repos, l'interface affiche en grisé une proposition ; Tab l'accepte, toute frappe l'efface.
// Ce n'est QUE du texte proposé : rien n'est envoyé, aucune action. Route de l'interface (session de l’utilisateur), pas un outil d'agent.
//
// Bon marché et sûr par construction :
//   - UNE passe courte d'un petit modèle (claude:haiku puis antigravity:flash), sans outil, effort bas ;
//   - entrée = contexte COMPACT calculé ici (derniers échanges coupés, tâches en cours, attentes ouvertes) ;
//   - mémorisée par fil, recalculée seulement quand le fil a changé (nouveau message, tâche, attente) ; un seul appel
//     à la fois par fil (les demandes simultanées partagent la même passe) ;
//   - jamais pendant qu'un tour tourne ; jamais pour un fil incognito ni un projet sensible ;
//   - plafond par heure (nombre d'appels) ; coût mesuré (table runs, kind « suggestion »).
// Réglages (non noyau) : jacquard.yaml / local.yaml › suggestion (voir reglagesSuggestion).

export function reglagesSuggestion(r = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    // Instances de test (JACQUARD_TEST_DIR) : coupée sauf JACQUARD_SUGGESTION=1 (jamais d'appel de modèle réel pendant les tests).
    actif: r.actif !== false && process.env.JACQUARD_SUGGESTION !== '0' && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_SUGGESTION === '1'),
    modeles: Array.isArray(r.modeles) && r.modeles.length ? r.modeles.map(String) : ['claude:haiku', 'antigravity:flash'],
    max_par_heure: n(r.max_par_heure, 30),
    messages: n(r.messages, 6),
    entree_max_car: n(r.entree_max_car, 2500),
    sortie_max_car: n(r.sortie_max_car, 200),
    delai_s: n(r.delai_s, 25),
  };
}

const coupe = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };

export const SYSTEME = `Tu proposes à l’utilisateur le PROCHAIN MESSAGE qu'il pourrait écrire à Jacquard (assistant à agents), d'après le contexte du fil.
Écris-le à la première personne, comme l’utilisateur le dirait : une phrase courte, concrète, utile (valider, demander la suite logique, poser la question qui s'impose).
Pas de guillemets, pas de préambule, pas d'explication. Si rien d'utile ne s'impose, réponds exactement : AUCUNE`;

/** Nettoie la sortie du petit modèle : une seule ligne courte, ou null. */
export function lireSuggestion(texte, max = 200) {
  let s = String(texte || '').trim().split('\n').map(x => x.trim()).find(Boolean) || '';
  s = s.replace(/^(suggestion|message|prochain message)\s*:\s*/i, '').replace(/^["«“'`]+|["»”'`]+$/g, '').trim();
  if (!s || /^aucune\b/i.test(s) || s.length < 3) return null;
  return s.length > max ? s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : s;
}

export function createSuggestion({ db, runner = null, getProviders = () => ({ byId: {} }), resolveChain = () => [], disponible = p => p.status().catch(() => ({ ok: false })),
  reglages = () => ({}), appeler = null, maintenant = () => Date.now() }) {
  const R = () => reglagesSuggestion(reglages() || {});
  const cache = new Map();      // fil → { cle, texte }
  const enVol = new Map();      // fil → promesse (un seul appel à la fois par fil)
  let appels = [];              // horodatages des appels des dernières 60 min

  const sensible = t => { try { return !!db.getProject(t.project_id)?.sensible || db.ancestors(t.project_id).some(a => a.sensible); } catch { return true; } };

  /** Empreinte de l'état du fil : change à chaque nouveau message, tâche ou attente. */
  function cleDe(t) {
    const m = db.raw.prepare(`SELECT COUNT(*) n, COALESCE(MAX(id), 0) d FROM messages WHERE thread_id = ? AND masque IS NULL`).get(t.id);
    let tk = '', at = '';
    try { tk = db.raw.prepare(`SELECT group_concat(id || ':' || etat) g FROM tasks WHERE thread_id = ? AND etat NOT IN ('fait','annule')`).get(t.id)?.g || ''; } catch {}
    try { at = db.raw.prepare(`SELECT group_concat(id) g FROM demandes WHERE thread_id = ? AND statut = 'ouverte'`).get(t.id)?.g || ''; } catch {}
    return `${m.n}/${m.d}|${tk}|${at}`;
  }

  /** Contexte compact du fil (jamais l'historique entier). */
  function contexteDe(t, r) {
    const ms = db.listMessages(t.id).filter(m => (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim()).slice(-r.messages);
    const lignes = ms.map(m => `${m.role === 'user' ? 'L’utilisateur' : 'Jacquard'} : ${coupe(m.content, m.role === 'user' ? 350 : 600)}`);
    let tk = [], at = [];
    try { tk = db.raw.prepare(`SELECT titre, etat FROM tasks WHERE thread_id = ? AND etat NOT IN ('fait','annule') ORDER BY id DESC LIMIT 4`).all(t.id); } catch {}
    try { at = db.raw.prepare(`SELECT titre FROM demandes WHERE thread_id = ? AND statut = 'ouverte' ORDER BY id DESC LIMIT 4`).all(t.id); } catch {}
    return [`Fil : « ${coupe(t.title || 'Sans titre', 80)} »`, ...lignes,
      tk.length ? `Tâches en cours : ${tk.map(x => `${coupe(x.titre, 80)} (${x.etat})`).join(' ; ')}` : null,
      at.length ? `En attente de l’utilisateur : ${at.map(x => coupe(x.titre, 100)).join(' ; ')}` : null,
    ].filter(Boolean).join('\n').slice(0, r.entree_max_car);
  }

  async function appelParDefaut({ prompt, project, thread }) {
    const r = R();
    // Secours hors Claude (06/12, limite hebdomadaire de Claude) : Gemini puis Codex après les modèles du réglage.
    let secours = []; try { secours = ((runner?.secoursPour ? runner.secoursPour(project) : runner?.secoursHorsClaude?.()) || []).map(c => `${c.provider.id}:${c.model || ''}`); } catch {}
    const ids = new Set(r.modeles.map(s => String(s).split(':')[0]));
    // Secours seulement après un quota (06/12) : une panne ordinaire de Claude ne réveille ni Gemini ni Codex.
    let precedent = null, quotaVu = false;
    const sels = [...r.modeles, ...secours.filter(s => !ids.has(s.split(':')[0]))], nPropres = r.modeles.length;
    for (const [i, sel] of sels.entries()) {
      if (i >= nPropres && !quotaVu) break;
      let [id, model = ''] = String(sel).split(':');
      const fournisseurs = getProviders();
      const p = fournisseurs.byId?.[id]; if (!p && !fournisseurs.pauses?.[id]) continue;
      if (i < nPropres && p && runner?.ecarteFond?.(p)?.quota) quotaVu = true;
      if (p?.type === 'agy-cli' && /^(flash|lite|)$/i.test(model)) { const st = await disponible(p).catch(() => ({})); const fam = Object.keys(st?.familles || {}).find(k => /flash|lite/i.test(k)); if (!fam && model) continue; model = fam || ''; }
      let chain = []; try { chain = resolveChain(`${id}:${model}`, { role: 'verification', project }); } catch {}
      for (const { provider, model: mod } of chain) {
        if (!(await disponible(provider).catch(() => ({ ok: false }))).ok) continue;
        if (precedent) { try { runner?.logActivity?.({ project_id: project?.id || null, thread_id: thread?.id || null, agent: 'jacquard', texte: texteBascule({ tache: 'Suggestion', de: precedent, vers: { provider, model: mod }, raison: precedent.raison }) }); } catch {} precedent = null; }
        const t0 = Date.now(); let text = '', usage = null;
        try {
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: SYSTEME }, { role: 'user', content: prompt }] } : { prompt };
          const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
          for await (const ev of provider.chat({ ...req, systemPrompt: SYSTEME, model: mod, signal: AbortSignal.timeout(r.delai_s * 1000), agent })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
            if (text.length > 1500) break;
          }
          db.addRun({ thread_id: thread?.id || null, project_id: project?.id || null, kind: 'suggestion', provider: provider.id, model: mod, niveau: 'lecture', incognito: 0, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
            input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cost_equiv_usd: usage?.cost_equiv_usd, modele_exact: usage?.modele_exact });
          return { text, usage };
        } catch (e) { try { runner?.noterEchecFond?.(provider, e?.message || String(e)); } catch {} precedent = { provider, model: mod, raison: e?.message || String(e) }; if (estQuota(e)) quotaVu = true; db.addRun({ thread_id: thread?.id || null, project_id: project?.id || null, kind: 'suggestion', provider: provider.id, model: mod, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
      }
    }
    return null;
  }

  /** Suggestion pour un fil : { texte, raison, cache }. Ne lève jamais. */
  async function pour(threadId) {
    const r = R();
    try {
      if (!r.actif) return { texte: null, raison: 'désactivée' };
      const t = db.getThread(threadId);
      if (!t) return { texte: null, raison: 'fil introuvable' };
      if (t.incognito) return { texte: null, raison: 'incognito' };
      if (sensible(t)) return { texte: null, raison: 'projet sensible' };
      if (runner?.running?.has?.(t.id) || ['budget_atteint', 'pause_filet'].includes(t.etat)) return { texte: null, raison: 'tour en cours' };
      const cle = cleDe(t);
      const c = cache.get(t.id);
      if (c && c.cle === cle) return { texte: c.texte, raison: c.texte ? null : 'rien à proposer', cache: true };
      // Le dernier mot doit être à Jacquard (sinon c'est à lui de répondre, pas à l’utilisateur de relancer).
      const dernier = db.listMessages(t.id).filter(m => m.role === 'user' || m.role === 'assistant').pop();
      if (!dernier || dernier.role !== 'assistant') { cache.set(t.id, { cle, texte: null }); return { texte: null, raison: 'rien à proposer' }; }
      if (enVol.has(t.id)) return await enVol.get(t.id);
      const maintenantMs = maintenant();
      appels = appels.filter(x => x > maintenantMs - 3600e3);
      if (appels.length >= r.max_par_heure) return { texte: c?.texte || null, raison: `plafond de ${r.max_par_heure} suggestions par heure atteint`, cache: !!c };
      appels.push(maintenantMs);
      const project = db.getProject(t.project_id);
      const p = (async () => {
        let rep = null;
        try { rep = await (appeler || appelParDefaut)({ prompt: contexteDe(t, r), systeme: SYSTEME, project, thread: t }); } catch {}
        // Le fil a pu repartir pendant l'appel : on n'affiche rien de périmé.
        if (runner?.running?.has?.(t.id) || cleDe(t) !== cle) return { texte: null, raison: 'le fil a changé' };
        const texte = rep ? lireSuggestion(rep.text, r.sortie_max_car) : null;
        if (rep) cache.set(t.id, { cle, texte });
        return { texte, raison: texte ? null : rep ? 'rien à proposer' : 'aucun petit modèle disponible', cache: false };
      })();
      enVol.set(t.id, p);
      try { return await p; } finally { enVol.delete(t.id); }
    } catch (e) { return { texte: null, raison: e.message }; }
  }

  return { pour, reglages: R, oublier: id => cache.delete(id), _cache: cache };
}
