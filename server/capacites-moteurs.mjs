// Capacités de chaque moteur (02/12/2026, principe de l’utilisateur : chaque moteur a les mêmes outils Jacquard ; quand un écart
// ne peut pas être comblé, la tâche part chez un moteur capable au lieu d'échouer). Table relue dans le code le 02/12
// (docs/outils-par-moteur.md) : par type de fournisseur, pour les capacités qu'un tour peut EXIGER d'emblée.
//   true     = le moteur le fait lui-même ;
//   'relais' = Jacquard le fait pour lui (ex. une image regardée par Claude et décrite) : suffisant, pas de bascule ;
//   false    = impossible dans ce moteur : le tour doit partir ailleurs.
// Consultée par le runner au choix du moteur (ordonnerParCapacites) et par les outils locaux (lire_fichier sur une image).

export const CAPACITES_MOTEURS = {
  // mails_agenda (04/12) : outils Google de Jacquard (chercher_mails, lire_agenda… server/mcp-google.mjs) par le MCP jacquard ;
  // un moteur sans les outils de Jacquard (outils_jacquard: false dans fournisseurs.yaml) ne les a pas (moteurPeut, plus bas).
  'claude-cli': { vision: true, recherche_web: true, lire_page: true, mails_agenda: true, google: true },
  // Gemini : images collées ouvertes par read_file, sinon lire_fichier → regardées par Claude (voir_image) ; search_web natif.
  'agy-cli': { vision: 'relais', recherche_web: true, lire_page: true, mails_agenda: true, google: true },
  // Codex : images collées passées par --image (02/12) ; pas de recherche web (réseau coupé, outil web non activé).
  // Codex : outils MCP de Jacquard approuvés d'office depuis le 04/12 (sinon Codex 0.172 refusait tout appel MCP).
  'codex-cli': { vision: true, recherche_web: false, lire_page: true, mails_agenda: true, google: true },
  // Modèle local : vision si le modèle la déclare, sinon image décrite par un abonnement (descripteur) ; aucune recherche web.
  // mails_agenda : par le pont des outils de Jacquard (chercher_mails essentiel de la conversation principale).
  'openai-local': { vision: 'relais', recherche_web: false, lire_page: true, mails_agenda: true, google: true },
};

const RE_RECHERCHE_WEB = /\b(sur (le )?(web|net|internet)|en ligne|recherche(s)? web|cherche[rz]? sur (google|le web|internet)|meilleurs? prix|prix (le )?plus bas|actualit[ée]s?|derni[eè]res? (nouvelles|infos|sorties?)|qu'est-ce qui se passe)\b/i;
// Mails et agenda (04/12) : « liste mes mails », « ma boîte », « mon agenda », « mes rendez-vous »…
const RE_MAILS_AGENDA = /\b(mails?|e-?mails?|courriels?|gmail|bo[iî]te (mail|de r[ée]ception|perso|pro)|agenda|calendrier|rendez-vous|rdv)\b/i;
// Drive, Docs, Sheets, Slides, Contacts, Tâches Google (06/12) : outils Google de Jacquard (server/mcp-google.mjs), mêmes
// conditions que mails_agenda (moteur avec les outils de Jacquard).
const RE_GOOGLE = /\b(google ?drive|drive|google ?docs?|google ?sheets?|google ?slides|gdoc|gsheet|feuilles? de calcul google|tableur google|mes contacts( google)?|google ?(tasks|t[aâ]ches))\b/i;
const RE_IMAGE = /\.(png|jpe?g|gif|webp|bmp)\b/i;
const RX_PJ = /\[Pièces jointes, dans le dossier du projet : ([^\]]+?)\. Lis-les avec Read si besoin\.\]/g;

/** Capacités qu'un tour exige d'emblée, d'après le texte de la demande : vision (image jointe), recherche_web, mails_agenda, google. */
export function besoinsDuTour(texte = '') {
  const t = String(texte || ''), b = new Set();
  for (const m of t.matchAll(RX_PJ)) if (m[1].split(/,\s*/).some(c => RE_IMAGE.test(c))) b.add('vision');
  if (RE_RECHERCHE_WEB.test(t.replace(RX_PJ, ''))) b.add('recherche_web');
  if (RE_MAILS_AGENDA.test(t.replace(RX_PJ, ''))) b.add('mails_agenda');
  if (RE_GOOGLE.test(t.replace(RX_PJ, ''))) b.add('google');
  return b;
}

/** Le moteur (type de fournisseur, et modèle local avec vision ou non) a-t-il cette capacité (ou son relais) ? */
export function moteurPeut(provider, capacite, { relaisVision = true } = {}) {
  const c = CAPACITES_MOTEURS[provider?.type]?.[capacite];
  if (capacite === 'vision' && provider?.type === 'openai-local' && (provider.vision === true || provider.vlm)) return true;
  // Outils de Jacquard coupés pour ce fournisseur (fournisseurs.yaml) : ni mails ni agenda.
  if ((capacite === 'mails_agenda' || capacite === 'google') && (provider?.outils_jacquard === false || provider?.outils_jacquard_local === false)) return false;
  if (c === 'relais') return capacite === 'vision' ? relaisVision : true;
  return c === undefined ? true : !!c; // fournisseur inconnu : on ne bloque rien
}

/**
 * Chaîne de modèles remise dans l'ordre des capacités exigées : d'abord ceux qui peuvent tout faire, puis les autres (en
 * secours). Si aucun maillon ne peut, les maillons capables de `secours` (la chaîne automatique du rôle) passent devant.
 * @returns {{ chain: Array<{provider, model}>, change: boolean, manque: string[], vers?: string }}
 */
export function ordonnerParCapacites(chain = [], besoins = new Set(), { secours = [], relaisVision = true } = {}) {
  const liste = [...besoins];
  if (!liste.length || !chain.length) return { chain, change: false, manque: [] };
  const ok = e => liste.every(c => moteurPeut(e.provider, c, { relaisVision }));
  const capables = chain.filter(ok), autres = chain.filter(e => !ok(e));
  const manque = liste.filter(c => !moteurPeut(chain[0].provider, c, { relaisVision }));
  if (!manque.length) return { chain, change: false, manque: [] };
  let nouvelle = [...capables, ...autres];
  if (!capables.length) {
    const cle = e => `${e.provider?.id}:${e.model}`, vus = new Set(chain.map(cle));
    const renforts = secours.filter(e => ok(e) && !vus.has(cle(e)));
    if (!renforts.length) return { chain, change: false, manque };
    nouvelle = [...renforts, ...chain];
  }
  return { chain: nouvelle, change: true, manque, vers: `${nouvelle[0].provider?.id}${nouvelle[0].model ? ':' + nouvelle[0].model : ''}` };
}

/** Nom lisible d'une capacité, pour la ligne d'activité « Capacités : … → … ». */
export const NOMS_CAPACITES = { vision: 'image jointe', recherche_web: 'recherche web', lire_page: 'lecture de page', mails_agenda: 'mails et agenda', google: 'Google Drive, Docs, Sheets' };
export const nomCapacite = c => NOMS_CAPACITES[c] || c;

/**
 * Réponse d'un moteur qui RENVOIE l’utilisateur vers un autre moteur au lieu de faire (04/12, fil « Jacquard » sur Codex :
 * « Gmail est indisponible dans ce fil avec Codex. Passe ce fil sur Claude ») ou qui signale un outil absent par la
 * consigne (« OUTIL_ABSENT: … »). Rend une raison courte (« outil absent : Gmail ») ou null. Seulement pour un début de
 * réponse court : une vraie réponse qui cite Claude en passant n'est pas un renvoi.
 */
export function renvoiVersAutreMoteur(texte = '') {
  const t = String(texte || '').trim();
  if (!t) return null;
  const abs = t.match(/^OUTIL_ABSENT\s*:\s*(.{1,120})/m);
  if (abs) return `outil absent : ${abs[1].trim().replace(/[.\s]+$/, '')}`;
  if (t.length > 900) return null;
  const MOTEUR = '(Claude|Gemini|Antigravity|Opus|Sonnet|un autre (mod[eè]le|moteur))';
  // Phrases à l'impératif adressées à l’utilisateur (« passe ce fil sur Claude », « reprends la demande avec Claude ») ; une phrase
  // à la première personne (« je lance le fil avec Claude Opus ») est le travail de l'agent, pas un renvoi.
  const phrases = t.split(/(?<=[.!?])\s+|\n+/).filter(x => !/^\s*(je|j['’]|nous|on)\b/i.test(x));
  const reRenvoi = new RegExp(`\\b(passe[rz]?|bascule[rz]?|change[rz]?|mets|relance[rz]?|reprend[sz]?|reprenez|refai[st]|refaites|utilise[rz]?|essaie[rz]?|essaye[rz]?|demande[rz]?|lance[rz]?)\\b[^.!?\\n]{0,70}\\b(sur|vers|à|avec|en|par)\\s+${MOTEUR}\\b`, 'i');
  const renvoi = phrases.some(x => reRenvoi.test(x));
  const indispo = /\b(indisponible|pas (accès|disponible)|n'ai pas (accès|les outils?)|ne (peux|sais) pas (y )?acc[ée]der|ne permet pas)\b[^.!?\n]{0,80}\b(avec|dans|depuis|sous|ici|cette session)\b[^.!?\n]{0,30}\b(Codex|ChatGPT|GPT|Gemini|Antigravity|ce (fil|moteur|mod[eè]le)|de le valider)\b/i.test(t);
  if (!renvoi && !indispo) return null;
  const quoi = (t.match(/\b(Gmail|mails?|agenda|calendrier|Drive|navigateur|recherche web|web|PC)\b/i) || [])[1];
  return quoi ? `outil absent : ${quoi}` : 'renvoi vers un autre moteur';
}

/** Erreur levée par un fournisseur qui renvoie vers un autre moteur : le runner passe la tâche à un moteur capable. */
export class ErreurOutilAbsent extends Error {
  constructor(raison, moteur = '') { super(`${raison}${moteur ? ` (${moteur})` : ''} : la tâche passe à un moteur capable`); this.name = 'ErreurOutilAbsent'; this.outil_absent = true; this.raison = raison; }
}

// Ordre de secours (L’utilisateur, 04/12 : « ça doit être Gemini » ; quota Claude serré). Quand un moteur ne peut pas (outil
// absent, capacité manquante), la tâche part d'abord chez un autre moteur capable HORS Claude, Gemini / Antigravity en
// premier (mêmes outils de Jacquard : mails, agenda, lancer_fil…), puis Codex ; Claude seulement en dernier recours.
export const ORDRE_SECOURS = ['agy-cli', 'codex-cli', 'mistral-vibe', 'claude-cli'];
const rangSecours = e => { const i = ORDRE_SECOURS.indexOf(e?.provider?.type); return i < 0 ? ORDRE_SECOURS.length - 1 : i; };
/** Candidats de secours rangés : Gemini, puis les autres hors Claude, Claude en dernier (tri stable : l'ordre d'origine reste entre égaux). */
export const trierSecours = (liste = []) => liste.map((e, i) => [e, i]).sort((a, b) => rangSecours(a[0]) - rangSecours(b[0]) || a[1] - b[1]).map(x => x[0]);

// TP et devoirs (L’utilisateur, 04/12 : « ne fais pas le TP, ça doit être Gemini ») : un fil lancé pour un TP, un devoir, un
// HW, un rendu de cours part chez Gemini / Antigravity, sauf si le brief nomme lui-même un autre moteur.
const RE_DEVOIR = /\b(TP ?\d*|TD ?\d*|HW ?\d*|homework|devoirs?|travaux pratiques|compte[- ]rendu de (TP|cours)|rendu de (TP|cours)|exercices? de cours|partiel|examen)\b/i;
const RE_AUTRE_MOTEUR = /\b(claude|opus|sonnet|haiku|codex|chatgpt|gpt|qwen|mistral)\b/i;
export const estDevoir = (texte = '') => RE_DEVOIR.test(String(texte || ''));
export const nommeAutreMoteur = (texte = '') => RE_AUTRE_MOTEUR.test(String(texte || ''));
