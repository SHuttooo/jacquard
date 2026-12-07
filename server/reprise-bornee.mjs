// Reprise bornée d'une session (03/12, test réel : tour du Pilote de jacquard-next parti à ~234 k tokens de contexte, 9 min et
// 2,89 $ pour 10 lignes). Une session Claude Code reprise (--resume) rejoue TOUT son historique à chaque appel d'API : avec
// 24 outils dans le tour, ~234 k relus 24 fois. Normalement la compaction automatique (fin de tour, server/runner.mjs)
// remet le fil sous son seuil et oublie la session ; mais si elle n'a pas eu lieu (coupe-circuit après 3 résumés ratés ou
// « inutiles », résumé en échec faute de quota, seuil relevé par un socle mal mesuré…), rien n'empêchait la session de
// grossir jusqu'à la passation (90 % de la fenêtre, 900 k sur Opus 1 M).
// Filet hors noyau : avant de reprendre une session, si le dernier contexte mesuré du fil dépasse son seuil de compaction,
// on ne la reprend PAS ; le tour part d'une session neuve (bloc du projet + vue du fil bornée : résumés, derniers messages
// mot pour mot, anciens en une ligne, lire_fil pour le reste), comme après une compaction. Rien n'est supprimé du fil.
// Réglage : jacquard.yaml, compaction.reprise_bornee: false pour revenir à l'ancien comportement.

/**
 * Faut-il repartir d'une session neuve au lieu de reprendre `sess` ?
 * - contexteTokens : entrée du dernier appel du tour précédent (threads.contexte_tokens) ;
 * - cibles : ciblesFil(thread, { provider, model, socle }) de server/fil-contexte.mjs (seuil, budgetVueTokens) ;
 * - reglages : section compaction de jacquard.yaml (reprise_bornee).
 * Rend { neuve, raison, avant, seuil, budget }.
 */
export function decisionReprise({ sess, contexteTokens, cibles, reglages = {} } = {}) {
  const avant = Number(contexteTokens) || 0;
  const seuil = Number(cibles?.seuil) || 0;
  const budget = Number(cibles?.budgetVueTokens) || 0;
  if (!sess) return { neuve: false, raison: 'pas de session à reprendre', avant, seuil, budget };
  if (reglages.reprise_bornee === false) return { neuve: false, raison: 'réglage compaction.reprise_bornee coupé', avant, seuil, budget };
  if (!avant || !seuil) return { neuve: false, raison: 'contexte non mesuré', avant, seuil, budget };
  if (avant <= seuil) return { neuve: false, raison: 'sous le seuil', avant, seuil, budget };
  return { neuve: true, raison: `contexte de la session ${Math.round(avant / 1000)} k au-dessus du seuil de ${Math.round(seuil / 1000)} k (compaction non faite)`, avant, seuil, budget };
}

/** Phrase du journal d'activité quand la session n'est pas reprise. */
export const texteRepriseBornee = d => `Session non reprise : ${d.raison}. Le tour repart d'une session neuve (vue du fil bornée à ≈ ${Math.round(d.budget / 1000)} k tokens, rien n'est supprimé).`;

/**
 * Contexte mesuré de LA session reprise (second audit du 03/12, défaut 13) : threads.contexte_tokens est celui du dernier
 * tour du fil, quel que soit le modèle (un tour d'Opus à 500 k ne dit rien de la session Sonnet). On lit le dernier run de
 * ce fil qui a utilisé cette session (runs.session_id) ; à défaut, le contexte du fil seulement si son dernier run mesuré
 * est du même fournisseur et du même modèle. Rend { tokens, provider, model } ou null (non mesuré : reprise normale).
 */
export function contexteDeSession(raw, { threadId, sessionId, provider, model, contexteFil = null } = {}) {
  if (!raw || !threadId) return null;
  const m = x => String(x || '').toLowerCase();
  try {
    if (sessionId) {
      const r = raw.prepare(`SELECT contexte_tokens, provider, model FROM runs WHERE thread_id = ? AND session_id = ? AND contexte_tokens > 0 ORDER BY id DESC LIMIT 1`).get(threadId, sessionId);
      if (r) return { tokens: Number(r.contexte_tokens), provider: r.provider, model: r.model };
    }
    const d = raw.prepare(`SELECT provider, model FROM runs WHERE thread_id = ? AND contexte_tokens > 0 ORDER BY id DESC LIMIT 1`).get(threadId);
    if (d && Number(contexteFil) > 0 && d.provider === provider && m(d.model) === m(model)) return { tokens: Number(contexteFil), provider: d.provider, model: d.model };
  } catch {}
  return null;
}
