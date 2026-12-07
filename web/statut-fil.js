// Statut d'un fil en français simple, et son rangement dans le panneau de droite (01/12/2026, demande de l’utilisateur : « la
// barre de droite n'est pas encore faite », modèle : la vue Threads des projets Claude Code).
//   - Le statut montré sous le titre ne nomme JAMAIS un modèle ni un outil : « Vérifié », « À vérifier », « Échoué : Claude
//     indisponible »… Le texte brut (modèle, preuve, erreur) reste au survol, dans le détail.
//   - Rangement d'un fil qui ne travaille pas et n'attend pas l’utilisateur :
//       « visible » (Inactifs) : à relire non résolu depuis moins de 48 h, échec ou arrêt de moins d'1 h (avec Relancer) ;
//       « termine » (Terminés, replié) : tout le reste — résolu, fini, échec ou arrêt de plus d'1 h (« Échoué », sans rouge),
//                                vieux. Pas de rouge qui reste des heures.
// Module sans dépendance : testé sans navigateur (scripts/test-panneau-cc.mjs).

const H = 3600e3;
export const ECHEC_VISIBLE_H = 1, RELIRE_VISIBLE_H = 48, ARRETE_VISIBLE_H = 1;

// Noms de modèles, de fournisseurs et d'outils : jamais dans un statut.
const MOTEURS = /\b(claude|anthropic|sonnet|opus|haiku|antigravity|agy|gemini|codex|openai|gpt[\w.-]*|qwen[\w.-]*|lm ?studio|ollama|llama[\w.-]*|mistral|deepseek|argon)\b(?:-[\w.]+)*(?:\s+\d[\d.]*\b)?/gi;
const TECHNIQUE = /[\w-]+\/[\w./-]+|\b[\w-]+\.(?:m?js|ts|py|sh|json|ya?ml|css|html|md|db|log)\b|\b(?:exit|code) \d+|\bE[A-Z]{3,}\b|\b(?:stack|stderr|stdout|mcp|sqlite|npm|node|git|docker|ssh)\b/i;

/** Enlève les parenthèses techniques « (antigravity gemini-3.8-flash) » et les noms de modèles d'une phrase. */
export function sansJargon(t) {
  return String(t || '').replace(/\s*\((?=[^)]*\b(?:claude|anthropic|sonnet|opus|haiku|antigravity|gemini|codex|gpt|qwen|ollama|lm ?studio|abonnement|api)\b)[^)]*\)/gi, '')
    .replace(MOTEURS, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.:;])/g, '$1').trim();
}

/** Cause d'un échec, en mots simples (vide si on ne sait pas la dire sans jargon). */
export function causeEchec(t) {
  const s = String(t || '');
  const panne = /[ée]chou|indisponible|quota|limite|overload|surcharg|529|rate.?limit|plus de cr[ée]dit|hors service|passage au suivant|ne r[ée]pond/i;
  if (/aucun mod[eè]le/i.test(s)) return 'aucun modèle disponible';
  if (/claude|anthropic|sonnet|opus|haiku/i.test(s) && panne.test(s)) return 'Claude indisponible';
  if (/gemini|antigravity|\bagy\b/i.test(s) && panne.test(s)) return 'Gemini indisponible';
  if (/codex|openai|\bgpt/i.test(s) && panne.test(s)) return 'Codex indisponible';
  if (/qwen|lm ?studio|ollama|mod[eè]le local/i.test(s) && panne.test(s)) return 'modèle local indisponible';
  if (/d[ée]lai|timeout|timed out|trop long/i.test(s)) return 'trop long';
  if (/connexion refus|ECONNREFUSED|fetch failed|r[ée]seau|injoignable|ENOTFOUND/i.test(s)) return 'connexion impossible';
  if (/refus|interdit|garde|permission|non autoris/i.test(s)) return 'action refusée';
  if (/tests?\b.*(rouge|[ée]chou|fail)|(rouge|fail).*tests?\b/i.test(s)) return 'tests en échec';
  if (/introuvable|not found|ENOENT|absent/i.test(s)) return 'outil ou fichier introuvable';
  if (/interrompu|arr[êe]t[ée]/i.test(s)) return 'interrompu';
  return '';
}

const age = (iso, maintenant) => { const t = Date.parse(iso || ''); return t ? (maintenant - t) / H : Infinity; };

/**
 * Statut simple d'un fil (nœud du panneau) : { texte, detail }.
 * n : { etat, resume (texte brut du dernier état), sousActif (un descendant travaille), fin (pas_fini, interrompu : fin
 *     honnête du dernier tour, plus forte qu'un badge « vérifié ») }.
 */
export function statutSimple(n) {
  const brut = String(n?.resume || '').replace(/\s+/g, ' ').trim();
  const e = n?.etat;
  let texte;
  if (e === 'en_cours' || e === 'verification') texte = 'Travaille';
  else if (n?.sousActif) texte = 'Un sous-fil travaille';
  else if (e === 'file') texte = n.position ? `En file (${n.position}e)` : 'En file';
  else if (e === 'attend') texte = 'Attend ta réponse';
  else if (e === 'echec') { const c = causeEchec(brut); texte = c ? `Échoué : ${c}` : 'Échoué'; }
  else if (e === 'arrete') texte = 'Arrêté';
  // Fin honnête en mots clairs (01/12 : « Pas fini » seul ne disait ni quoi, ni quoi faire).
  else if (n?.fin === 'pas_fini') texte = n.reste?.rien ? 'Pas commencé : à relancer' : n.reste?.reste ? `Pas fini : reste ${sansJargon(n.reste.reste)}` : 'Pas fini : à reprendre';
  else if (n?.fin === 'interrompu') texte = 'Interrompu avant la fin';
  else if (/\bnon v[ée]rifi[ée]/i.test(brut)) texte = 'À vérifier';
  else if (/preuve v[ée]rifi[ée]e|^v[ée]rifi[ée]\b/i.test(brut)) texte = 'Vérifié';
  else {
    // Une vraie phrase de résultat, sans jargon : on la garde ; sinon le mot simple.
    const ph = sansJargon(brut);
    texte = ph && ph.length >= 8 && !TECHNIQUE.test(ph) && !/^(fil|tour|contr[ôo]le)\b/i.test(ph) ? ph : e === 'a_relire' ? 'À relire' : 'Terminé';
  }
  return { texte, detail: brut };
}

/**
 * Rangement d'un fil inactif (ni au travail, ni en attente de l’utilisateur) : 'visible' (Inactifs) ou 'termine' (Terminés, replié).
 * n : { etat, quand (dernière activité), resolu_le }.
 */
export function rangement(n, maintenant = Date.now()) {
  if (n?.resolu_le) return 'termine';
  const h = age(n?.quand, maintenant);
  if (n?.etat === 'echec') return h < ECHEC_VISIBLE_H ? 'visible' : 'termine';
  if (n?.etat === 'a_relire') return h < RELIRE_VISIBLE_H ? 'visible' : 'termine';
  if (n?.etat === 'arrete') return h < ARRETE_VISIBLE_H ? 'visible' : 'termine';
  return 'termine';
}
