// Coordinateur léger (lot 2, 29/11) : ce que coûte une délégation, borné aux deux bouts.
// - À l'aller : un BRIEF (but, contexte, critère de fin) obligatoire quand un coordinateur (Jacquard ou un Pilote) lance un
//   fil ; le nouveau fil ne voit pas la conversation, le brief lui évite de tout relire (et de rendre autre chose).
// - Le modèle : fixé par type de travail quand le coordinateur n'en choisit pas (recherche → Haiku puis Gemini Auto,
//   code → Sonnet, conception → Opus), au lieu de la chaîne générale du rôle qui commence souvent par Opus.
// - Au retour : un compte rendu plafonné à ~2 000 tokens (début et fin gardés, le reste dans le fil, lire_fil).
// Réglable dans les règles (facultatif) : delegation: { brief_obligatoire, retour_max_tokens, modeles_par_type }.

import { typeDemande, plancherSensible, plancherAchat } from './routage-leger.mjs';

export const RETOUR_MAX_TOKENS = 2000;
// Forme commune des réponses et des comptes rendus (07/12, demande forte de l’utilisateur : « comme Claude », pas de pavés).
export const FORMAT_COMPTE_RENDU = "3 à 5 lignes : le résultat d'abord, puis le livrable (chemin ou lien), puis ce qui reste ou ce que l’utilisateur doit faire. Le détail va dans le livrable, ou dans un bloc replié à la fin (<details><summary>Détails</summary> … </details>), jamais en tête.";
const CAR_PAR_TOKEN = 3.5; // texte français + JSON (même estimation que scripts/mesure-socle.mjs)
export const MODELES_PAR_TYPE = {
  recherche: ['claude:haiku', 'antigravity:auto'],
  code: ['claude:sonnet', 'antigravity:auto'],
  conception: ['claude:opus', 'antigravity:auto'],
  // #54 (30/11, demande de l’utilisateur) : travail léger → pas Opus. Sonnet (ou Gemini Auto, qui choisit Argon / Flash) ;
  // Haiku pour l'extraction mécanique. Opus reste pour la coordination et le code difficile (« conception »).
  administratif: ['claude:sonnet', 'antigravity:auto'],
  veille: ['claude:sonnet', 'antigravity:auto', 'claude:haiku'],
  extraction: ['claude:haiku', 'antigravity:auto', 'claude:sonnet'],
  document: ['claude:sonnet', 'antigravity:auto'],
  // 03/12 (server/routage-leger.mjs) : types de demande simples → modèle léger (Haiku pour tri, vérification, résumé court).
  mails: ['claude:sonnet', 'antigravity:auto'],
  achat: ['claude:sonnet', 'antigravity:auto'],
  lecture: ['claude:sonnet', 'antigravity:auto'],
  tri: ['claude:haiku', 'antigravity:auto', 'claude:sonnet'],
  verification: ['claude:haiku', 'antigravity:auto', 'claude:sonnet'],
  resume_court: ['claude:haiku', 'antigravity:auto', 'claude:sonnet'],
};
// Genre reconnu dans le brief (server/difficulte.mjs genreTravail) → type de travail de lancer_fil.
export const TYPE_PAR_GENRE = { administratif: 'administratif', veille: 'veille', extraction: 'extraction', conception_simple: 'document' };
export const CHAMPS_BRIEF = { but: 'le résultat attendu, vérifiable', contexte: 'ce que le fil doit savoir (décisions, fichiers, contraintes ; « aucun » si rien)', fini_quand: 'le critère de fin : comment savoir que c’est fini' };

const txt = v => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim();

/** Champs du brief manquants (liste vide = brief complet). */
export function briefManquant(b = {}) {
  return Object.keys(CHAMPS_BRIEF).filter(k => !txt(b[k]));
}

/** Erreur claire rendue au coordinateur quand le brief manque (il rappelle lancer_fil avec les champs). */
export function erreurBrief(manque) {
  return `brief incomplet : ${manque.join(', ')} manquant(s). Un coordinateur délègue avec un brief : ${Object.entries(CHAMPS_BRIEF).map(([k, v]) => `${k} (${v})`).join(' ; ')}. consigne = les détails en plus. Le fil lancé ne voit PAS ta conversation.`;
}

/** Consigne envoyée au fil : brief structuré, détails, et forme du compte rendu (borné). */
export function composerConsigne(b = {}, { maxTokens = RETOUR_MAX_TOKENS } = {}) {
  const but = txt(b.but), ctx = txt(b.contexte), fin = txt(b.fini_quand), detail = txt(b.consigne);
  if (!but && !fin && !ctx) return detail; // ancien format (fils de travail, workflows) : inchangé
  return [
    but && `## But\n${but}`,
    ctx && `## Contexte\n${ctx}`,
    fin && `## Fini quand\n${fin}`,
    detail && `## Consigne\n${detail}`,
    `## Compte rendu\nTermine par un compte rendu court (${maxTokens} tokens au plus) : ${FORMAT_COMPTE_RENDU} Il remonte tel quel au fil qui t'a lancé ; le détail reste ici (lisible avec lire_fil).`,
  ].filter(Boolean).join('\n\n');
}

/**
 * Compte rendu plafonné (~maxTokens), sans perte silencieuse (07/12, point 12 Astrolab : le Pilote devait relire le fil pour
 * avoir la fin). 1) Le détail replié (<details>…</details>) est retiré en premier : les lignes visibles restent entières.
 * 2) S'il faut encore couper : le début (le résultat) et la FIN (ce qui reste, le bilan) sont gardés, la fin en priorité ;
 * les livrables cités dans la partie coupée (chemins entre backticks, liens) sont listés ; ce qui manque est dit.
 */
export function plafonnerRetour(texte, maxTokens = RETOUR_MAX_TOKENS) {
  let t = String(texte || '');
  const max = Math.max(200, Math.round(maxTokens * CAR_PAR_TOKEN));
  if (t.length <= max) return t;
  const RE_DETAILS = /<details>[\s\S]*?<\/details>/gi;
  const replie = t.match(RE_DETAILS) || [];
  if (replie.length) {
    const sans = t.replace(RE_DETAILS, '').replace(/\n{3,}/g, '\n\n').trim();
    const note = `\n\n[Détail replié non transmis (${replie.join('').length} caractères) : lire_fil pour le lire]`;
    if (sans.length + note.length <= max) return sans + note;
    t = sans;
  }
  const livrables = l => [...new Set([...l.matchAll(/`([^`\n]{2,160}\.[a-z0-9]{1,8}(?::\d+)?)`|\]\(([^)\s]{3,300})\)/gi)].map(m => m[1] || m[2]))].slice(0, 12);
  const nd = Math.floor(max * 0.35), nf = Math.floor(max * 0.55);
  const debut = t.slice(0, nd).replace(/\s+\S*$/, '');
  const fin = t.slice(t.length - nf).replace(/^\S*\s+/, '');
  const coupe = t.slice(debut.length, t.length - fin.length);
  const liv = livrables(coupe).filter(x => !debut.includes(x) && !fin.includes(x));
  return `${debut}\n\n[… milieu du compte rendu coupé (${coupe.length} caractères sur ${t.length}) : le texte complet reste dans le fil, lire_fil …${liv.length ? `\nLivrables cités dans la partie coupée : ${liv.map(x => `\`${x}\``).join(', ')}` : ''}]\n\n${fin}`;
}

/**
 * Modèle fixé pour un type de travail quand le coordinateur n'en donne pas : le premier candidat que le serveur sait
 * résoudre (essayer(sel) lève une erreur sinon : fournisseur absent, bloqué, interdit pour un projet sensible…).
 * null = garder la chaîne habituelle du rôle (Auto).
 */
/** Type de travail déduit du brief quand le coordinateur n'en donne pas (#54) : un genre léger, sinon null. */
export function typeDuBrief(b = {}, genreTravail = () => null) {
  const t = [b.but, b.contexte, b.consigne, b.titre].map(txt).filter(Boolean).join(' ');
  const l = typeDemande(t); // 03/12 : type de demande simple (mails, achat, tri, vérification, résumé, lecture) d'abord
  if (l) return l.type;
  const g = genreTravail(t);
  return g ? TYPE_PAR_GENRE[g] || null : null;
}

/**
 * Opus demandé par un AGENT (lancer_fil, ouvrir_fil) pour un travail léger (#54) : ramené à Sonnet (Haiku pour
 * l'extraction). Opus reste permis pour la coordination et le code difficile : seul un genre léger reconnu dans le texte
 * (administratif, veille, extraction, conception simple) déclenche la baisse. → { sel, raison } ou null (inchangé).
 */
export function opusEconome(sel, texte, genreTravail = () => null) {
  if (!/^claude:opus\b/.test(String(sel || ''))) return null;
  const l = typeDemande(texte); // 03/12 : type de demande simple d'abord (même ordre que choisirAuto)
  if (l) return { sel: `claude:${l.modele}`, raison: `Opus demandé pour un travail simple (${l.nom}) : ${l.modele} suffit (Opus reste pour la coordination et le code difficile)` };
  const g = genreTravail(texte);
  if (!g) return null;
  const vers = g === 'extraction' && !plancherSensible('claude:haiku', texte) && !plancherAchat('claude:haiku', texte) ? 'claude:haiku' : 'claude:sonnet';
  return { sel: vers, raison: `Opus demandé pour un travail ${g.replace('_', ' ')} : ${vers.slice(7)} suffit (Opus reste pour la coordination et le code difficile)` };
}

export function modeleParType(type, { essayer, regles = {} } = {}) {
  const table = { ...MODELES_PAR_TYPE, ...(regles.delegation?.modeles_par_type || {}) };
  for (const sel of [].concat(table[type] || [])) {
    try { essayer?.(sel); return sel; } catch {}
  }
  return null;
}

/** Suite par défaut d'un fil lancé par la conversation principale (banc réel du 30/11, scénario « roles ») : quand c'est
 *  L’utilisateur qui a demandé le travail, il veut être prévenu au retour des fils, même si le modèle a oublié « suite ».
 *  Sans cette suite, les comptes rendus étaient rangés dans le fil principal sans réveil (A11) : aucun point pour l’utilisateur.
 *  Ne vaut que pour la conversation principale (coordinateur du projet racine) et pour une demande de l’utilisateur (pas pour
 *  un réveil automatique, une routine ou un autre agent : ceux-là donnent « suite » eux-mêmes s'ils doivent agir).
 *  @returns {string|null} la suite à enregistrer (celle donnée par l'appelant si elle existe) */
export const SUITE_PRINCIPAL = 'faire le point pour l’utilisateur : une ligne par fil revenu (résultat, lien, ce qui reste ou a échoué)';
export function suiteParDefaut({ suite = null, appelant = null, projetAppelant = null, auteurDemande = null } = {}) {
  const s = String(suite ?? '').trim();
  if (s) return s.slice(0, 1000);
  const principal = appelant?.kind === 'coordinateur' && !!projetAppelant && !projetAppelant.parent_id;
  return principal && auteurDemande === 'proprio' ? SUITE_PRINCIPAL : null;
}
