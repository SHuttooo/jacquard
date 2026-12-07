import { typeDemande, estSensible } from './routage-leger.mjs';

// « Auto » par fournisseur (27/11, demande de l’utilisateur) : dans l'onglet Claude, Google ou Local du sélecteur, « Auto »
// choisit le modèle de ce fournisseur selon la difficulté de la question. Classement instantané, SANS appel de modèle :
// longueur, mots de raisonnement / d'audit, code ou pièces jointes, plusieurs questions, mode Tâche.

// Limites de mot qui comprennent les lettres accentuées (le \b de JavaScript les prend pour des séparateurs).
function mots(re) { return new RegExp('(?<![\\p{L}\\p{N}_])' + re.source + '(?![\\p{L}\\p{N}_])', 'giu'); }
const FORT = mots(/(audit\w*|architectur\w*|con[çc]oi[st]|concevoir|conception|refactor\w*|r[ée]organis\w*|d[ée]montr\w*|preuve|strat[ée]gi\w*|plan (d[ée]taill[ée]|complet)|analyse (compl[èe]te|approfondie|d[ée]taill[ée]e)|en d[ée]tail|[ée]tape par [ée]tape|impl[ée]ment\w*|migr(er|ation)\w*|optimis\w*|s[ée]curit[ée]|th[ée]or[èe]me|d[ée]rive\w*|mod[ée]lis\w*|compare\w*|comparaison|avantages et inconv[ée]nients)/);
const MOYEN = mots(/(corrig\w*|bugs?|erreurs?|d[ée]bug\w*|pourquoi|comment|explique\w*|r[ée]sume\w*|r[ée]dig\w*|[ée]cri[st]|code|script|fonction|cherche\w*|recherche\w*|conseill\w*|recommand\w*|propose\w*|liste\w*|calcul\w*|traduis\w*|v[ée]rifi\w*|choisir|lequel|laquelle)/);
const SIMPLE = /^\s*(salut|bonjour|bonsoir|coucou|hello|merci|ok|okay|oui|non|super|parfait|top|g[ée]nial|d'accord|ça marche|c'est bon|vas-y|go|continue)\b/i;
const QUESTION_EXPRESS = /\b(quelle heure|quel jour|quelle date|on est quel)\b/i;

/** Rend { niveau: 'simple' | 'courant' | 'difficile', score, raisons[] }. */
export function classerDifficulte({ texte = '', kind = 'chat', role = 'chat', tache = false } = {}) {
  const t = String(texte || '');
  const n = t.replace(/\s+/g, ' ').trim().length;
  const raisons = [];
  let score = 0;
  const ajoute = (pts, r) => { score += pts; raisons.push(`${pts > 0 ? '+' : ''}${pts} ${r}`); };
  const forts = [...new Set((t.match(FORT) || []).map(m => m.toLowerCase()))];
  const moyens = [...new Set((t.match(MOYEN) || []).map(m => m.toLowerCase()))];
  if (forts.length) ajoute(Math.min(4, 2 * forts.length), `raisonnement (${forts.slice(0, 3).join(', ')})`);
  if (moyens.length) ajoute(Math.min(2, moyens.length), `travail (${moyens.slice(0, 3).join(', ')})`);
  if (n < 80) ajoute(-1, 'message court');
  if (n > 600) ajoute(1, 'message long');
  if (n > 2000) ajoute(1, 'très long');
  if (SIMPLE.test(t) && n < 80) ajoute(-2, 'salutation ou réponse brève');
  if (QUESTION_EXPRESS.test(t) && n < 120) ajoute(-1, 'question express');
  if (/```|^\s{4}\S|\bat \S+ \(.*:\d+:\d+\)|Traceback \(most recent/m.test(t)) ajoute(1, 'code ou trace');
  if (/\[Pièces jointes|\b[\w-]+\.(mjs|js|ts|py|m|cpp|c|h|yaml|yml|json|md|tex|pdf|csv|xlsx)\b/i.test(t)) ajoute(1, 'fichiers');
  if ((t.match(/\?/g) || []).length >= 3) ajoute(1, 'plusieurs questions');
  if ((t.match(/^\s*(\d+[.)]|[-*•])\s+\S/gm) || []).length >= 3) ajoute(1, 'liste de points');
  if (tache || kind === 'tache' || ['tache', 'code', 'redaction'].includes(role)) ajoute(1, 'tâche');
  const niveau = score <= -1 ? 'simple' : score >= 3 ? 'difficile' : 'courant';
  return { niveau, score, raisons };
}

// Genre de travail « léger » (#54, 30/11, demande de l’utilisateur) : administratif, veille (lecture de pages), extraction
// mécanique et documents de conception simples ne demandent pas Opus. Sonnet ou Haiku (Gemini Argon ou Flash) suffisent ;
// Opus reste pour la coordination et le code difficile. Reconnu sur le texte de la demande, sans appel de modèle.
const GENRES = {
  administratif: mots(/(administrati\w*|factur\w*|devis|attestations?|formulaires?|d[ée]marches?|imp[ôo]ts?|urssaf|caf|mutuelle|assurances?|contrats?|courriers?|d[ée]clarations?|inscriptions?|quittances?|r[ée]silier|r[ée]siliation|micro-entreprise|auto-entrepreneur|siret|kbis|cerfa|justificatifs?|ranger (un|le|ce|les) (pdf|document|papier)s?)/),
  veille: mots(/(veille|actualit[ée]s?|nouveaut[ée]s?|quoi de neuf|changelog|lis (la|cette|ces|les) pages?|lire (la|cette|ces|les) pages?|r[ée]sume (la|cette|ces) pages?|articles? de blog|parcours (le|ce|les) sites?)/),
  extraction: mots(/(extrai[st]\w*|extraire|extraction|rel[èe]ve (les|tous)|recopie\w*|transcri\w*|liste (les|tous les|toutes les)|fais (la|une) liste|tableau (des|de tous)|convertis|convertir|renomme\w*|trie (les|ces)|classe (les|ces) (fichiers|mails|documents|photos)|compte (les|le nombre))/),
  conception_simple: mots(/(cahier des charges|note de cadrage|fiche (de conception|projet|technique)|document de conception|plan (simple|court|rapide)|[ée]bauche|brouillon|maquette (simple|rapide)|sp[ée]cification courte|mini[- ]sp[ée]c)/),
};
// Signes de code ou de raisonnement lourd : le genre léger ne s'applique pas (le classement par difficulté décide).
const LOURD = /```|\bat \S+ \(.*:\d+:\d+\)|Traceback \(most recent/;
const LOURD_MOTS = mots(/(code|script|bugs?|d[ée]bug\w*|refactor\w*|impl[ée]ment\w*|architectur\w*|s[ée]curit[ée]|migr(er|ation)\w*|algorithm\w*|d[ée]montr\w*|preuve|th[ée]or[èe]me|optimis\w*|audit\w*)/);
// Niveau maximal par genre (le classement ne monte pas au-dessus) : Haiku/Flash pour l'extraction, Sonnet/Argon sinon.
export const PLAFOND_GENRE = { administratif: 'courant', veille: 'courant', extraction: 'simple', conception_simple: 'courant' };
const RANG_NIVEAU = ['simple', 'courant', 'difficile'];

/** Genre de travail léger reconnu dans le texte (administratif, veille, extraction, conception_simple) ou null. */
export function genreTravail(texte = '') {
  const t = String(texte || '').replace(/claude code|visual studio code|code\.claude\.com/gi, 'outil'); // noms de produits, pas du code
  if (!t.trim() || LOURD.test(t) || (t.match(LOURD_MOTS) || []).length) return null;
  let best = null, n = 0;
  for (const [g, re] of Object.entries(GENRES)) { const k = (t.match(re) || []).length; if (k > n) { best = g; n = k; } }
  return best;
}

const EFFORT = { simple: 'low', courant: 'medium', difficile: 'high' };
const CLAUDE = { simple: 'haiku', courant: 'sonnet', difficile: 'opus' };

/**
 * Familles Gemini (status().familles d'agy, dans l'ordre de « agy models ») → modèle par niveau.
 * La plus forte = la première qui va jusqu'à « xhigh » ; la plus légère = « flash » / « lite » ; l'intermédiaire = la
 * première qui n'est ni l'une ni l'autre. Remplaçable par « auto: { simple, courant, difficile } » dans la config du fournisseur.
 */
export function famillesParNiveau(familles = {}, surcharge = null) {
  const ids = Object.keys(familles);
  const fort = ids.find(id => familles[id].niveaux?.includes('xhigh')) || ids[0];
  const leger = ids.find(id => /flash|lite/i.test(id)) || ids.at(-1);
  const argon = ids.find(id => /argon/i.test(id) && id !== fort && id !== leger);
  const moyen = argon || ids.find(id => id !== fort && id !== leger) || fort;
  const { plancher, ...niv } = surcharge || {};
  return { simple: leger, courant: moyen, difficile: fort, ...niv };
}

// Plancher par rôle (27/11, demande de l’utilisateur) : le pilote/coordinateur et le travail de code sur Jacquard ne
// descendent jamais sous ce modèle en Auto ; Flash/Haiku restent aux sous-fils légers. Remplaçable par
// « auto: { plancher: { coordination: …, code: … } } » dans la config du fournisseur.
const CLAUDE_RANG = ['haiku', 'sonnet', 'opus'];
const PLANCHER_CLAUDE = { coordination: 'opus', code: 'sonnet' };
const PLANCHER_GOOGLE = { coordination: 'argon', code: 'argon' }; // motif cherché dans les familles agy

/** Rôle de plancher du tour : 'coordination', 'code' ou null. */
export function rolePlancher({ role, kind, chantier = false } = {}) {
  if (role === 'coordination' || kind === 'coordinateur') return 'coordination';
  if (role === 'code' || (chantier && !['simple', 'resume'].includes(role))) return 'code';
  return null;
}

/**
 * « claude:auto » / « antigravity:auto » / « local:auto » → choix concret pour ce tour.
 * Rend { sel, effort, niveau, raisons, modele } ; effort seulement si l’utilisateur l'a laissé sur Auto.
 */
export async function choisirAuto(sel, { texte, kind, role, tache, chantier = false, effort = null, providers = {} } = {}) {
  const fid = String(sel).split(':')[0];
  const c = classerDifficulte({ texte, kind, role, tache });
  const rp0 = rolePlancher({ role, kind, chantier });
  // #54 : genre léger → niveau plafonné (jamais pour la coordination ; le plancher du code s'applique ensuite).
  const genre = rp0 === 'coordination' ? null : genreTravail(texte);
  if (genre && RANG_NIVEAU.indexOf(c.niveau) > RANG_NIVEAU.indexOf(PLAFOND_GENRE[genre])) { c.raisons.push(`travail ${genre.replace('_', ' ')} : ${c.niveau} → ${PLAFOND_GENRE[genre]}`); c.niveau = PLAFOND_GENRE[genre]; }
  c.genre = genre;
  // 03/12 (server/routage-leger.mjs) : type de demande simple (mails, achat, tri, vérification, résumé court, lecture) →
  // modèle léger et effort bas, même dans la conversation principale : ce n'est pas un travail de coordination, donc le
  // plancher Opus de la coordination ne s'y applique pas. Le plancher du code (≥ Sonnet / Argon) reste.
  const leger = typeDemande(texte, { score: c.score });
  if (leger) { c.raisons.push(`type ${leger.nom} → ${leger.modele}, effort ${leger.effort}`); c.niveau = leger.niveau; }
  c.type_leger = leger?.type || null;
  const rp = leger && rp0 === 'coordination' ? null : rp0;
  const eff = effort || (leger ? leger.effort : EFFORT[c.niveau]);
  if (fid === 'claude') {
    const p = providers.claude;
    let m = p?.auto?.[c.niveau] || CLAUDE[c.niveau];
    const pl = rp && (p?.auto?.plancher?.[rp] || PLANCHER_CLAUDE[rp]);
    if (pl && CLAUDE_RANG.indexOf(m) >= 0 && CLAUDE_RANG.indexOf(m) < CLAUDE_RANG.indexOf(pl)) { m = pl; c.raisons.push(`plancher ${rp} → ${pl}`); }
    // Sujet sensible (garde, sécurité, accords, noyau, déploiement… ; second audit du 03/12, défaut 21) : jamais Haiku.
    if (m === 'haiku' && estSensible(texte)) { m = 'sonnet'; c.raisons.push('sujet sensible → sonnet'); }
    return { ...c, sel: `claude:${m}`, effort: eff, modele: m };
  }
  if (fid === 'local') return { ...c, sel: 'local:auto', effort, modele: null }; // un seul modèle local par fournisseur : la chaîne des locaux
  const p = providers[fid];
  if (!p) return { ...c, sel: `${fid}:`, effort, modele: null };
  if (p.type === 'agy-cli') {
    const st = await p.status?.().catch(() => null);
    const fam = st?.familles || {};
    let m = famillesParNiveau(fam, p.auto)[c.niveau];
    const ids = Object.keys(fam);
    const motif = rp && (p.auto?.plancher?.[rp] || PLANCHER_GOOGLE[rp]);
    if (motif) {
      // Les familles sont rangées de la plus forte à la plus légère (« agy models ») : sous le plancher = plus loin dans la liste.
      const pl = ids.find(id => id === motif) || ids.find(id => id.toLowerCase().includes(String(motif).toLowerCase())) || famillesParNiveau(fam, p.auto).difficile;
      if (pl && (ids.indexOf(m) < 0 || ids.indexOf(m) > ids.indexOf(pl))) { m = pl; c.raisons.push(`plancher ${rp} → ${pl}`); }
    }
    { const niv = famillesParNiveau(fam, p.auto); if (m && m === niv.simple && niv.courant && niv.courant !== m && estSensible(texte)) { m = niv.courant; c.raisons.push(`sujet sensible → ${m}`); } }
    return { ...c, sel: `${fid}:${m || ''}`, effort: eff, modele: m || null };
  }
  const m = p.auto?.[c.niveau] || '';
  return { ...c, sel: `${fid}:${m}`, effort, modele: m || null };
}

// Rôles dont la chaîne automatique commence par Opus sans que le travail l'exige (#54) : code non difficile, rédaction,
// conversation d'un fil (pas d'un coordinateur). Jamais : coordination, choix explicite, projet sensible (modèles locaux).
const CHEAP_ROLES = new Set(['chat', 'code', 'redaction', 'tache', 'recherche', 'simple', 'verification', 'resume', 'long_document']);
/**
 * Chaîne automatique allégée (#54) : si elle commence par Claude Opus et que le travail ne l'exige pas, un modèle Claude
 * moins cher passe devant (Opus reste juste derrière, en secours). Pure : rend { chain, de, vers, raison } ou null.
 *   - genre léger (administratif, veille, extraction, conception simple) → Sonnet, ou Haiku pour l'extraction ;
 *   - code (rôle « code ») non difficile → Sonnet (plancher code de l’utilisateur) ;
 *   - type de demande simple (server/routage-leger.mjs : mails, achat, tri, vérification, résumé court, lecture) →
 *     Haiku ou Sonnet avec effort bas, y compris pour un coordinateur (ce n'est pas un travail de coordination) ;
 *   - coordination, coordinateur (principal ou pilote) sans type simple → inchangé (plancher Opus).
 */
export function allegerChaine(chain, { texte = '', role = 'chat', kind = 'chat', tache = false, coordinateur = false, chantier = false } = {}) {
  if (!Array.isArray(chain) || !chain.length) return null;
  const coord = coordinateur || role === 'coordination';
  if (!coord && !CHEAP_ROLES.has(role)) return null;
  const tete = chain[0];
  const estClaude = tete?.provider?.type === 'claude-cli';
  if (!estClaude || !/opus/i.test(String(tete.model || ''))) return null;
  const c = classerDifficulte({ texte, kind, role, tache });
  // 03/12 : type de demande simple (server/routage-leger.mjs) → léger, y compris pour un coordinateur (principal ou
  // pilote) ; sans type simple reconnu, la coordination garde Opus (plancher de l’utilisateur).
  const leger = typeDemande(texte, { score: c.score });
  if (coord && !leger) return null;
  const genre = coord ? null : genreTravail(texte);
  let vers = null, raison = null, effort = null;
  if (leger) { vers = leger.modele; raison = `type ${leger.nom}`; effort = leger.effort; }
  else if (genre) { vers = CLAUDE[PLAFOND_GENRE[genre]]; raison = `travail ${genre.replace('_', ' ')}`; }
  else if (role === 'code' && c.niveau !== 'difficile') { vers = 'sonnet'; raison = `code ${c.niveau}`; }
  if (!vers) return null;
  if ((role === 'code' || chantier) && vers === 'haiku') vers = 'sonnet'; // plancher code (rôle code ou chantier Jacquard)
  if (vers === 'haiku' && estSensible(texte)) vers = 'sonnet'; // sujet sensible : jamais Haiku (second audit du 03/12)
  const nouveau = { ...tete, model: vers };
  const reste = chain.filter((x, i) => !(i > 0 && x.provider === tete.provider && x.model === vers));
  return { chain: [nouveau, ...reste], de: tete.model, vers, raison, genre, niveau: c.niveau, effort, type_leger: leger?.type || null };
}
