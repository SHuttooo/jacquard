// Comptage des tokens et du coût (équivalent API, indicatif : rien n'est facturé, tout passe par les abonnements).
// Quatre catégories, jamais mélangées : neufs (entrée non mise en cache), cache lu, cache écrit, sortie.
//
// Ce que donne Claude Code (vérifié le 25/11 sur le flux stream-json, CLI 2.1.332) :
//  - un appel d'API = un id de message ; message_start porte l'entrée (neufs, cache lu, cache écrit 5 min / 1 h),
//    message_delta porte la sortie FINALE (le premier événement n'en a que quelques tokens) ;
//  - les sous-agents (outil Agent) n'ont pas d'événements de flux, seulement des « assistant » avec parent_tool_use_id
//    (entrée exacte, sortie partielle) ;
//  - result.total_cost_usd et result.modelUsage sont CUMULÉS sur toute la session, y compris après --resume :
//    le tour = différence avec le cumul précédent. modelUsage compte aussi les sous-agents.

/** Poids relatifs au prix d'entrée (barème Anthropic) : cache lu 0,1 ; écriture 5 min 1,25 ; écriture 1 h 2 ; sortie 5. */
export const POIDS = { neufs: 1, cache_lu: 0.1, cache_ecrit_5m: 1.25, cache_ecrit_1h: 2, sortie: 5 };

const n = x => (Number.isFinite(+x) ? +x : 0);

/** Usage d'un appel (format API) → catégories Jacquard. */
export function categoriesAppel(u = {}) {
  const cw = n(u.cache_creation_input_tokens);
  const c1h = n(u.cache_creation?.ephemeral_1h_input_tokens);
  const c5m = u.cache_creation ? n(u.cache_creation.ephemeral_5m_input_tokens) : cw - c1h;
  return { neufs: n(u.input_tokens), cache_lu: n(u.cache_read_input_tokens), cache_ecrit: cw, cache_ecrit_1h: c1h, cache_ecrit_5m: Math.max(0, c5m), sortie: n(u.output_tokens) };
}

/** Poids d'un appel (en « tokens d'entrée équivalents ») pour répartir un coût connu entre plusieurs appels. */
export function poidsAppel(a) {
  const c1h = n(a.cache_ecrit_1h), c5m = a.cache_ecrit_5m != null ? n(a.cache_ecrit_5m) : Math.max(0, n(a.cache_ecrit) - c1h);
  return n(a.neufs) * POIDS.neufs + n(a.cache_lu) * POIDS.cache_lu + c5m * POIDS.cache_ecrit_5m + c1h * POIDS.cache_ecrit_1h + n(a.sortie) * POIDS.sortie;
}

/**
 * Compteur des appels d'API d'un processus Claude Code, alimenté événement par événement.
 * appels : [{ id, rang, agent: 'principal' | 'sous-agent', parent_tool_use_id, modele, neufs, cache_lu, cache_ecrit, cache_ecrit_1h, cache_ecrit_5m, sortie, outils, at }]
 */
export function creerCompteur() {
  const appels = [];
  const parId = new Map();
  let dernierPrincipal = null;
  const compactions = []; // compaction automatique du CLI (compact_boundary)
  const nouveau = (id, model, u, parent) => {
    const a = { id, rang: appels.length + 1, agent: parent ? 'sous-agent' : 'principal', parent_tool_use_id: parent || null, modele: model || null, ...categoriesAppel(u), outils: [], at: new Date().toISOString(), fini: false };
    appels.push(a); if (id) parId.set(id, a);
    return a;
  };
  /** Renvoie l'appel principal terminé (message_delta) quand il y en a un, sinon null. */
  function ingerer(ev) {
    if (!ev || typeof ev !== 'object') return null;
    if (ev.type === 'stream_event') {
      const se = ev.event || {};
      const parent = ev.parent_tool_use_id || null;
      if (se.type === 'message_start' && se.message) {
        const a = parId.get(se.message.id) || nouveau(se.message.id, se.message.model, se.message.usage || {}, parent);
        if (!parent) dernierPrincipal = a;
        return null;
      }
      if (se.type === 'message_delta') {
        const a = parent ? null : dernierPrincipal;
        if (!a) return null;
        const u = se.usage || {};
        // La sortie du message_delta est le total final de l'appel ; les entrées, si présentes, sont les définitives.
        if (u.output_tokens != null) a.sortie = n(u.output_tokens);
        if (u.input_tokens != null) a.neufs = n(u.input_tokens);
        if (u.cache_read_input_tokens != null) a.cache_lu = n(u.cache_read_input_tokens);
        if (u.cache_creation_input_tokens != null) { a.cache_ecrit = n(u.cache_creation_input_tokens); if (!u.cache_creation) a.cache_ecrit_5m = Math.max(0, a.cache_ecrit - a.cache_ecrit_1h); }
        a.fini = true;
        return a;
      }
      return null;
    }
    if (ev.type === 'assistant') {
      const mm = ev.message || {};
      if (!mm.id) return null;
      const parent = ev.parent_tool_use_id || null;
      let a = parId.get(mm.id);
      if (!a) a = nouveau(mm.id, mm.model, mm.usage || {}, parent);
      else if (parent && mm.usage) {
        // Sous-agent : pas de message_delta ; on garde la plus grande sortie vue.
        const c = categoriesAppel(mm.usage);
        a.sortie = Math.max(a.sortie, c.sortie);
      }
      for (const c of mm.content || []) if (c.type === 'tool_use' && !a.outils.includes(c.name)) a.outils.push(c.name);
      return null;
    }
    if (ev.type === 'system' && ev.subtype === 'compact_boundary') {
      const m = ev.compact_metadata || ev.compactMetadata || {};
      compactions.push({ declencheur: m.trigger || 'auto', avant: n(m.pre_tokens ?? m.preTokens), apres: n(m.post_tokens ?? m.postTokens), at: new Date().toISOString() });
    }
    return null;
  }
  const principaux = () => appels.filter(a => a.agent === 'principal');
  return {
    appels, compactions, ingerer, principaux,
    /** Taille du contexte au dernier appel principal (entrée complète, cache compris) : ce que voit le modèle. */
    contexte() { const a = principaux().at(-1); return a ? a.neufs + a.cache_lu + a.cache_ecrit : null; },
    /** Totaux des appels vus jusqu'ici (pendant le tour). */
    totaux() { return appels.reduce((t, a) => ({ neufs: t.neufs + a.neufs, cache_lu: t.cache_lu + a.cache_lu, cache_ecrit: t.cache_ecrit + a.cache_ecrit, sortie: t.sortie + a.sortie }), { neufs: 0, cache_lu: 0, cache_ecrit: 0, sortie: 0 }); },
  };
}

/** modelUsage (cumul de session) → catégories par modèle. */
export function depuisModelUsage(mu = {}) {
  const out = {};
  for (const [modele, u] of Object.entries(mu || {})) {
    out[modele] = { neufs: n(u.inputTokens), cache_lu: n(u.cacheReadInputTokens), cache_ecrit: n(u.cacheCreationInputTokens), cache_ecrit_1h: n(u.cacheCreationEphemeral1hInputTokens), cache_ecrit_5m: n(u.cacheCreationEphemeral5mInputTokens), sortie: n(u.outputTokens), cout_usd: n(u.costUSD) };
  }
  return out;
}

/** Différence entre deux cumuls par modèle (le tour). Un cumul plus petit que le précédent = session neuve : on garde le nouveau. */
export function deltaParModele(prec, cur) {
  const out = {};
  for (const [m, c] of Object.entries(cur || {})) {
    const p = prec?.[m];
    const recul = p && Object.keys(c).some(k => n(c[k]) < n(p[k]));
    out[m] = {};
    for (const k of Object.keys(c)) out[m][k] = !p || recul ? n(c[k]) : n(c[k]) - n(p[k]);
  }
  return out;
}

/** Somme des catégories de plusieurs modèles. */
export function sommer(parModele) {
  const t = { neufs: 0, cache_lu: 0, cache_ecrit: 0, sortie: 0, cout_usd: 0 };
  for (const c of Object.values(parModele || {})) for (const k of Object.keys(t)) t[k] += n(c[k]);
  t.cout_usd = +t.cout_usd.toFixed(6);
  return t;
}

/**
 * Coût par appel : le coût du tour (exact, donné par Claude Code) est réparti entre les appels de chaque modèle au
 * prorata de leur poids. Sans coût connu : null.
 */
export function repartirCout(appels, deltaModeles) {
  const parModele = new Map();
  for (const a of appels) { const k = a.modele || '?'; if (!parModele.has(k)) parModele.set(k, []); parModele.get(k).push(a); }
  for (const [m, liste] of parModele) {
    const cout = deltaModeles?.[m]?.cout_usd;
    const total = liste.reduce((s, a) => s + poidsAppel(a), 0);
    for (const a of liste) a.cout_usd = cout != null && total > 0 ? +(cout * poidsAppel(a) / total).toFixed(6) : null;
  }
  return appels;
}

/** Tokens « qui comptent » pour un budget : tout sauf le cache relu (presque gratuit). */
export const tokensComptes = u => n(u?.neufs) + n(u?.cache_ecrit) + n(u?.sortie);
