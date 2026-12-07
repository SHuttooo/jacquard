// Messages de l’utilisateur restés sans réponse (défaut #34, soirée du 29-30/11, 00:48, 00:52 et 00:53 heure de Paris).
// Ce qui s'est passé : le tour qui devait répondre a échoué AVANT d'atteindre l'agent (refus « un dossier .claude est
// apparu dans le projet », cause corrigée par 7137d37 puis 9a004c4). Le fil a reçu « ⚠️ Erreur (…) » à la place d'une
// réponse, la session de l'agent n'a jamais vu ces messages, et au tour suivant ils lui étaient donnés dans <contexte>
// avec « Ces messages ont déjà été traités ; n'y réponds pas » : l'agent les a pris pour perdus et a demandé à l’utilisateur
// de les renvoyer (message 1036).
// Ici : un message tapé par une personne, suivi seulement de réponses « erreur seule » (aucun texte, aucun outil, aucun
// usage : l'agent n'a rien reçu), est RATTRAPÉ : le tour suivant le reçoit comme message à traiter, pas comme contexte.
// Dès qu'une vraie réponse suit, il n'est plus rattrapé (pas de doublon).

const AUTEURS_AUTO = /^(jacquard|verificateur|fil:|projet:|tache:|role:)/;

const metaDe = m => { if (!m?.meta) return {}; if (typeof m.meta === 'object') return m.meta; try { return JSON.parse(m.meta) || {}; } catch { return {}; } };

/** Message tapé par une personne (L’utilisateur ou un autre compte), pas un message automatique de Jacquard ou d'un agent. */
export function estMessageHumain(m) {
  if (m?.role !== 'user') return false;
  if (AUTEURS_AUTO.test(String(m.author || ''))) return false;
  const meta = metaDe(m);
  return !meta.automatique && !meta.relais;
}

/** Réponse qui n'est qu'une erreur de lancement : l'agent n'a rien reçu ni rien fait. */
export function estErreurSeule(m) {
  if (m?.role !== 'assistant') return false;
  const meta = metaDe(m);
  if (meta.usage || (meta.tools || []).length) return false;
  return /^⚠️ Erreur \(/.test(String(m.content || '').trim());
}

/**
 * messages : messages du fil, dans l'ordre (id croissant). Rend les messages humains à rattraper (même ordre), hors
 * `exclure` (ids du tour en cours) et plus vieux que `depuisMs` (24 h par défaut).
 */
export function messagesNonTraites(messages, { exclure = new Set(), depuisMs = 24 * 3600e3, maintenant = Date.now(), max = 5 } = {}) {
  let attente = [];
  for (const m of messages || []) {
    if (m.role === 'user') { if (estMessageHumain(m)) attente.push({ m, echoue: false }); continue; }
    if (m.role !== 'assistant') continue; // événements : sans effet
    if (estErreurSeule(m)) { for (const x of attente) x.echoue = true; continue; }
    attente = []; // une vraie réponse : tout ce qui précède a été vu par un agent
  }
  return attente
    .filter(x => x.echoue && !exclure.has(x.m.id) && !(Date.parse(x.m.created_at) < maintenant - depuisMs))
    .map(x => x.m)
    .slice(-max);
}

export const ENTETE_RATTRAPE = '(Message de l’utilisateur resté SANS RÉPONSE : le tour qui devait y répondre a échoué avant de te parvenir. Il n\'a pas été traité : traite-le maintenant, sans lui demander de le renvoyer.)';

/** Copie des messages à rattraper, avec l'en-tête qui dit à l'agent de les traiter. */
export const avecEntete = msgs => msgs.map(m => ({ ...m, content: `${ENTETE_RATTRAPE}\n${m.content}` }));
