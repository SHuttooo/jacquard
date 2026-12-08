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
// Pause longue (06/12, fil « Pilote · Jacquard — version suivante » repris après 3 jours à ~145 k, 192 k affichés en 21
// appels) : le cache de prompt a expiré (au plus 1 h), donc reprendre la session réécrit tout son historique en cache puis
// le relit à chaque appel. Au-delà de reprise_pause_h heures sans appel ET de reprise_pause_k k de contexte, le tour part
// d'une session neuve (même vue bornée qu'après une compaction). reprise_pause_h: 0 coupe ce critère.
export const PAUSE_DEFAUT = { reprise_pause_h: 1, reprise_pause_k: 60 };

export function decisionReprise({ sess, contexteTokens, cibles, reglages = {}, inactifMs = null } = {}) {
  const avant = Number(contexteTokens) || 0;
  const seuil = Number(cibles?.seuil) || 0;
  const budget = Number(cibles?.budgetVueTokens) || 0;
  if (!sess) return { neuve: false, raison: 'pas de session à reprendre', avant, seuil, budget };
  if (reglages.reprise_bornee === false) return { neuve: false, raison: 'réglage compaction.reprise_bornee coupé', avant, seuil, budget };
  if (!avant || !seuil) return { neuve: false, raison: 'contexte non mesuré', avant, seuil, budget };
  const pauseH = Number(reglages.reprise_pause_h ?? PAUSE_DEFAUT.reprise_pause_h) || 0, pauseK = Number(reglages.reprise_pause_k ?? PAUSE_DEFAUT.reprise_pause_k) || 0;
  if (pauseH > 0 && Number(inactifMs) > pauseH * 3600e3 && avant > pauseK * 1000 && (!budget || avant > budget))
    return { neuve: true, raison: `session de ${Math.round(avant / 1000)} k restée ${Math.round(Number(inactifMs) / 3600e3)} h sans appel (cache expiré : tout serait réécrit puis relu à chaque appel)`, avant, seuil, budget, pause: true };
  if (avant <= seuil) return { neuve: false, raison: 'sous le seuil', avant, seuil, budget };
  return { neuve: true, raison: `contexte de la session ${Math.round(avant / 1000)} k au-dessus du seuil de ${Math.round(seuil / 1000)} k (compaction non faite)`, avant, seuil, budget };
}

// Moteurs dont la session reprise est rejouée EN ENTIER à chaque appel interne et dont on ne mesure pas le contexte (lot 3 de
// l'audit tokens, 07/12) : Codex (« codex exec resume »). Nuit de tests du 07/12 : 75 M en 85 tours ; chaque relance
// automatique (tests rouges, vérification de preuve, « Continue : étape suivante », tour de la file de déploiement)
// reprenait une session déjà à 4-13 M cumulés, pour +0,3 à +6 M par relance. Le seuil de compaction ne s'y appliquait
// jamais : le contexte de ces moteurs est estimé depuis les messages du fil (sans les sorties d'outils), toujours « bas ».
export const SESSION_CUMULEE = new Set(['codex-cli', 'codex']);
export const CUMUL_DEFAUT = { reprise_cumul_auto_k: 3000, reprise_cumul_k: 8000, reprise_tours_max: 8 };

/** Ce qu'a lu la session jusqu'ici (runs.input_tokens = cumul de la session chez ces moteurs), et son dernier tour. */
export function statsSession(raw, { threadId, sessionId } = {}) {
  if (!raw || !threadId || !sessionId) return null;
  try {
    const l = raw.prepare(`SELECT id, input_tokens, ok, started_at FROM runs WHERE thread_id = ? AND session_id = ? ORDER BY id`).all(threadId, sessionId);
    if (!l.length) return null;
    const cumul = Math.max(0, ...l.map(r => Number(r.input_tokens) || 0));
    const der = l.at(-1);
    // Texte qui a lancé le dernier tour de la session (dernier message « user » du fil avant son début).
    const decl = raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' AND created_at <= ? ORDER BY id DESC LIMIT 1`).get(threadId, der.started_at)?.content || '';
    return { tours: l.length, cumul, dernier_ok: der.ok !== 0, dernier_texte: String(decl) };
  } catch { return null; }
}

// Relance de Jacquard qui redit la même chose que la précédente (même commande en rouge et même sortie, même manque de
// preuve) : la session a déjà tourné en rond sur ce point ; la reprendre relirait tout pour le même résultat.
const RELANCE = /^\s*\((Tests rouges|V[ée]rification de preuve)|^\s*Continue\s*:\s*[ée]tape suivante/;
const empreinte = t => String(t || '').replace(/relance \d+\/\d+/g, '').replace(/\(\d+(?:[.,]\d+)? ?(ms|s|min)\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 3000);
export const memeRelance = (avant, apres) => RELANCE.test(String(apres || '')) && RELANCE.test(String(avant || '')) && empreinte(avant) === empreinte(apres);

/**
 * Session d'un moteur à entrée cumulée (Codex) : faut-il repartir d'une session neuve ? Pur.
 * - stats : statsSession() ; auto : le tour n'est pas écrit par l’utilisateur (relance, compte rendu, file…) ;
 * - texte : le nouveau message ; reglages : section compaction de jacquard.yaml (reprise_cumulee: false coupe tout).
 * Session neuve = la même vue bornée du fil qu'après une compaction (résumés, derniers messages mot pour mot, lire_fil pour
 * le reste) : le travail du fil n'est pas perdu, seul l'historique interne du moteur (sorties d'outils) n'est pas rejoué.
 * Ni une relance ni un test n'est supprimé : seul le coût de la reprise baisse.
 */
export function decisionRepriseCumulee({ stats, auto = false, texte = '', reglages = {} } = {}) {
  if (!stats) return { neuve: false, raison: 'session non mesurée' };
  if (reglages.reprise_cumulee === false) return { neuve: false, raison: 'réglage compaction.reprise_cumulee coupé' };
  const R = { ...CUMUL_DEFAUT };
  for (const c of Object.keys(CUMUL_DEFAUT)) if (reglages[c] != null && Number.isFinite(Number(reglages[c]))) R[c] = Number(reglages[c]);
  const m = n => `${(n / 1e6).toFixed(1).replace('.', ',')} M`;
  if (auto && memeRelance(stats.dernier_texte, texte)) return { neuve: true, raison: 'même relance que la précédente (la session a déjà tourné en rond sur ce point)' };
  if (auto && R.reprise_cumul_auto_k > 0 && stats.cumul >= R.reprise_cumul_auto_k * 1000) return { neuve: true, raison: `relance automatique d'une session qui a déjà lu ${m(stats.cumul)} tokens (seuil ${m(R.reprise_cumul_auto_k * 1000)})` };
  if (R.reprise_cumul_k > 0 && stats.cumul >= R.reprise_cumul_k * 1000) return { neuve: true, raison: `session qui a déjà lu ${m(stats.cumul)} tokens (plafond ${m(R.reprise_cumul_k * 1000)})` };
  if (R.reprise_tours_max > 0 && stats.tours >= R.reprise_tours_max) return { neuve: true, raison: `${stats.tours} tours dans la même session (plafond ${R.reprise_tours_max})` };
  return { neuve: false, raison: 'sous les plafonds' };
}

/** Phrase du journal d'activité pour une session cumulée non reprise. */
export const texteRepriseCumulee = d => `Session non reprise : ${d.raison}. Le tour repart d'une session neuve avec la vue du fil (résumés et derniers messages), rien n'est supprimé.`;

/** Temps écoulé depuis la fin du dernier appel de cette session (runs.started_at + duree_ms), ou null. */
export function inactiviteSession(raw, { threadId, sessionId, maintenant = Date.now() } = {}) {
  if (!raw || !threadId || !sessionId) return null;
  try {
    const r = raw.prepare(`SELECT started_at, duree_ms FROM runs WHERE thread_id = ? AND session_id = ? ORDER BY id DESC LIMIT 1`).get(threadId, sessionId);
    const t = r ? Date.parse(r.started_at) + (Number(r.duree_ms) || 0) : NaN;
    return Number.isFinite(t) ? Math.max(0, maintenant - t) : null;
  } catch { return null; }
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
