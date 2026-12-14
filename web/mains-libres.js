// Mains libres du bot Jacquard (13/12, docs/bot.md) : l’utilisateur parle, la dictée Whisper existante transcrit, le message
// part tout seul après un silence (1,5 s par défaut, réglable), puis le micro se rouvre quand la réponse est arrivée.
// « stop » (ou « coupe le micro ») coupe le mode. Le texte reste toujours affiché.
// Lecture des réponses à voix haute (Piper) : plus tard, pas dans ce lot.
//
// Garde-fou : une phrase d'accord (« ok Q12 », « envoie E7 », « ok next », « je valide ») ne part JAMAIS seule : elle
// reste dans la saisie, l’utilisateur l'envoie lui-même (clic ou « envoie »), comme pour toute validation.
// Module sans dépendance, testé sans navigateur (test/mains-libres.test.mjs).

const norm = s => String(s || '').toLowerCase().normalize('NFC').replace(/[’`]/g, '\'').replace(/[.!?,;:…«»"]+/g, ' ').replace(/\s+/g, ' ').trim();
const FORMES_STOP = ['stop', 'stop micro', 'stop le micro', 'coupe', 'coupe le micro', 'coupe micro', 'arrête d\'écouter', 'arrête de m\'écouter', 'arrête l\'écoute', 'fin de l\'écoute', 'jacquard stop', 'stop jacquard', 'c\'est tout', 'mains libres stop'];

/** Le texte dicté demande-t-il de couper l'écoute ? (dit seul, ou en dernier morceau après une ponctuation). Pur. */
export function demandeStop(texte) {
  const t = norm(texte);
  if (!t) return false;
  if (FORMES_STOP.includes(t)) return true;
  const fin = norm(String(texte).split(/[.!?…]\s*/).filter(x => x.trim()).at(-1));
  return FORMES_STOP.includes(fin) && fin !== t ? 'fin' : false;
}
/** Texte sans la commande « stop » finale. Pur. */
export function sansStop(texte) {
  const morceaux = String(texte || '').split(/(?<=[.!?…])\s*/).filter(x => x.trim());
  if (morceaux.length && FORMES_STOP.includes(norm(morceaux.at(-1)))) morceaux.pop();
  return morceaux.join(' ').trim();
}

// Phrases d'accord (même famille que server/accords-exterieurs.mjs et server/accord-deploiement.mjs, version large).
const RE_ACCORD = /\b(ok|oui|d'accord|valide|validé|accord|go|envoie|envoyer)\s*[,:]?\s*(q|e)\s?\d+\b|\bok\s+(next|déploie|deploie|mise en service)\b|\b(je valide|je confirme|j'autorise|j'accepte)\b/i;
/** Une phrase qui ressemble à un accord : ne part jamais seule en mains libres. Pur. */
export const ressembleAccord = texte => RE_ACCORD.test(String(texte || ''));

/**
 * Faut-il envoyer maintenant ? Pur. silenceEch : échantillons de silence depuis la dernière parole ; sr : fréquence ;
 * silenceS : seuil (s) ; aParle : au moins un mot dit depuis l'ouverture du micro ; dejaEnvoye : envoi déjà déclenché.
 */
export function doitEnvoyer({ silenceEch = 0, sr = 16000, silenceS = 1.5, aParle = false, dejaEnvoye = false } = {}) {
  return !!aParle && !dejaEnvoye && silenceEch >= Math.max(0.6, Number(silenceS) || 1.5) * sr;
}

/**
 * Décision après la transcription d'un tour mains libres. Pur.
 * → { action: 'couper' | 'garder' | 'envoyer' | 'rien', texte, raison? }
 *   couper : « stop » (le texte qui précède reste dans la saisie, non envoyé) ; garder : phrase d'accord (pas d'envoi seul) ;
 *   envoyer : message normal ; rien : rien d'audible.
 */
export function decisionMainsLibres(texte) {
  const t = String(texte || '').trim();
  if (!t) return { action: 'rien', texte: '' };
  const st = demandeStop(t);
  if (st) return { action: 'couper', texte: st === 'fin' ? sansStop(t) : '' };
  if (ressembleAccord(t)) return { action: 'garder', texte: t, raison: 'accord' };
  return { action: 'envoyer', texte: t };
}
