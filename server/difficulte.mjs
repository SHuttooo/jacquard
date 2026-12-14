import { typeDemande, estSensible, estDemandeAchat } from './routage-leger.mjs';

// « Auto » par fournisseur (27/11, demande de l’utilisateur) : dans l'onglet Claude, Google ou Local du sélecteur, « Auto »
// choisit le modèle de ce fournisseur selon la difficulté de la question. Classement instantané, SANS appel de modèle :
// longueur, mots de raisonnement / d'audit, code ou pièces jointes, plusieurs questions, mode Tâche.

// Limites de mot qui comprennent les lettres accentuées (le \b de JavaScript les prend pour des séparateurs).
function mots(re) { return new RegExp('(?<![\\p{L}\\p{N}_])' + re.source + '(?![\\p{L}\\p{N}_])', 'giu'); }
const FORT = mots(/(audit\w*|architectur\w*|con[çc]oi[st]|concevoir|conception|refactor\w*|r[ée]organis\w*|d[ée]montr\w*|preuve|strat[ée]gi\w*|plan (d[ée]taill[ée]|complet)|analyse (compl[èe]te|approfondie|d[ée]taill[ée]e)|en d[ée]tail|[ée]tape par [ée]tape|impl[ée]ment\w*|migr(er|ation)\w*|optimis\w*|s[ée]curit[ée]|th[ée]or[èe]me|d[ée]rive\w*|mod[ée]lis\w*|compare\w*|comparaison|avantages et inconv[ée]nients)/);
const MOYEN = mots(/(corrig\w*|bugs?|erreurs?|d[ée]bug\w*|pourquoi|comment|explique\w*|r[ée]sume\w*|r[ée]dig\w*|[ée]cri[st]|code|script|fonction|cherche\w*|recherche\w*|conseill\w*|recommand\w*|propose\w*|liste\w*|calcul\w*|traduis\w*|v[ée]rifi\w*|choisir|lequel|laquelle)/);
const SIMPLE = /^\s*(salut|bonjour|bonsoir|coucou|hello|merci|ok|okay|oui|non|super|parfait|top|g[ée]nial|d'accord|ça marche|c'est bon|vas-y|go|continue)\b/i;
const QUESTION_EXPRESS = /\b(quelle heure|quel jour|quelle date|on est quel)\b/i;

// Recalibrage (lot 3 de l'audit tokens, 07/12) : 61 % des tours de conversation sortaient « difficile », surtout les tours
// automatiques, dont le texte est un modèle fixe de Jacquard (consigne de rôle, relance de preuve, tests rouges, en-tête de
// compte rendu) plein de mots « forts » (preuve, audit, implémenter…), de listes et de sorties collées. On classe désormais
// la PARTIE UTILE du texte, et une relance automatique (suite du même travail, même fil) reste « courant ». Rejeu hors
// ligne sur les tours réels du 30/11 au 07/12 : _audit-tokens/lot3.md. Les messages de l’utilisateur gardent les mêmes règles.
// Relance automatique de Jacquard : continuation d'un travail déjà classé au lancement (jamais une nouvelle demande).
const RELANCE_AUTO = /^\s*(\((V[ée]rification de preuve|Tests rouges|Suite automatique|Bilan obligatoire|Bilan de fin|V[ée]rification achat|P[ée]rim[èe]tre|Passation de relais|Ja(cquard|rvis) a [ée]t[ée] interrompu|l’utilisateur a repris ce fil|Compte rendu ci-dessus|Message automatique|Un sous-fil est rest[ée] muet)|Continue\s*:\s*[ée]tape suivante|C'est ton tour dans la file|\[Demande Q\d+ valid[ée]e|Le v[ée]rificateur a relu ton travail)/i;
const ENTETE_RELAIS = /^\s*(✓ Le fil|↻ Suite du fil|⚠️ Le fil|⏸ Le fil|\d+ fils ont répondu|📨 Message du fil)/u;
// Compte rendu de sous-fils (résultat d'un travail déjà lancé et classé) : même plafond qu'une relance. Un échec (⚠️), un
// blocage (⏸) ou un message d'un autre fil (📨, souvent une nouvelle demande) restent classés sur leur contenu.
const RELAIS_RESULTAT = /^\s*(✓ Le fil|↻ Suite du fil|\d+ fils ont répondu)/u;
/**
 * Partie utile d'un texte écrit par Jacquard (pur) : le modèle fixe est retiré, le contenu propre au travail reste.
 *  - consigne de rôle (« # Ton rôle : … ---  ## But … ») → ce qui suit le dernier « --- » ;
 *  - compte rendu relayé (« ✓ Le fil « … » a répondu — … : », « ↻ Suite du fil … : », « 📨 Message du fil … : ») → le corps ;
 *  - relance de preuve → seulement « Ce qui manque : … » ;
 *  - tests rouges → seulement la commande (la sortie collée n'est pas la demande).
 * Un message de l’utilisateur ne commence pas par ces modèles : il est rendu tel quel.
 */
// Lot 4 (08/12) : 83 % des tâches Claude restaient « difficile ». Le gabarit d'une tâche (« Travaille jusqu'à ce que TOUT
// soit fait… rapport de preuve… comment vérifier »), la méthode fixe d'un chantier Évolution (« REPRODUIS / CORRIGE hors
// noyau / TESTE… Auditeur… ») et la fin fixe d'une consigne de fil (« ## Compte rendu », « Fin de tour ») valaient à eux
// seuls +4 (preuve, auditeur, vérifier, liste de points, très long). Une consigne écrite par un agent est en plus TOUJOURS
// longue, cite des fichiers et numérote ses étapes : c'est le format, pas la difficulté. Rejeu : _audit-tokens/lot4.md.
const QUEUE_TACHE = /\n*Travaille jusqu'à ce que TOUT soit fait\.[\s\S]*$/;
const TRAVAIL_RECHERCHE = /\n*Utilise « telecharger » pour les sources publiques[^\n]*/;
const METHODE_EVOLUTION = /\n*Ton dossier de travail : [\s\S]*$/;
const FIN_SECONDE_PASSE = /\n*Corrige ce qui est fondé dans ton chantier[\s\S]*$/;
const FIN_DE_TOUR = /\n*Fin de tour : ne finis jamais un tour[^\n]*/g;
const SECTION_COMPTE_RENDU = /\n*## Compte rendu\n[\s\S]*?(?=\n## |$)/;
// Consigne écrite par un agent ou par Jacquard : tâche, rôle, brief de fil (« ## But »), message d'un fil, chantier Évolution.
const BRIEF = /^\s*(# Tâche #\d+ :|# Ton r[ôo]le\s*:|## But\b|📨 Message du fil|Chantier Évolution automatique|Seconde passe \(relecture croisée)/u;
export const estBrief = (texte = '') => BRIEF.test(String(texte || ''));
// Chemins, noms de fichiers et code entre accents graves : « architecture/ARCHITECTURE.md » n'est pas un mot de raisonnement.
// Et noms de produits (« même méthode que Claude Code »), ligne fixe « Fiche complète (lis-la d'abord) » d'Évolution.
// Noms d'outils (« chercher_conversations ») et étiquette fixe des remarques d'une seconde passe (« VÉRIFIE-LA dans le code
// avant de corriger… »).
const sansChemins = t => t.replace(/\[[^\]\n]*VÉRIFIE-LA dans le code avant de corriger[^\]\n]*\]/g, ' ').replace(/\b\w+_\w+\b/g, ' ').replace(/claude code|visual studio code/gi, 'outil').replace(/^Fiche complète \(lis-la d'abord\)[^\n]*$/gm, '').replace(/`[^`\n]*`/g, ' ').replace(/(?:[\w.-]+\/)+[\w.-]*|\b[\w-]+\.(mjs|js|ts|py|md|yaml|yml|json|ps1|txt|png|csv)\b/gi, ' ');

export function partieUtile(texte = '') {
  let t = String(texte || '');
  // Lot 4 : gabarit de tâche, méthode fixe d'un chantier Évolution, fin fixe d'une seconde passe ou d'une consigne de fil.
  if (/^\s*# Tâche #\d+ :/.test(t)) t = t.replace(QUEUE_TACHE, '').replace(TRAVAIL_RECHERCHE, '');
  if (/^\s*(# Tâche #\d+ :[^\n]*\n+)?Chantier Évolution automatique/.test(t)) t = t.replace(METHODE_EVOLUTION, '');
  if (/^\s*(# Tâche #\d+ :[^\n]*\n+)?Seconde passe \(relecture croisée/.test(t)) t = t.replace(FIN_SECONDE_PASSE, '');
  t = t.replace(FIN_DE_TOUR, '').replace(SECTION_COMPTE_RENDU, '');
  if (/^\s*# Ton r[ôo]le\s*:/.test(t)) { const l = [...t.matchAll(/\n---[ \t]*\n/g)].at(-1); if (l) t = t.slice(l.index + l[0].length); }
  if (/^\s*\(V[ée]rification de preuve/.test(t)) { const m = t.match(/Ce qui manque\s*:\s*([\s\S]*?)(\.{1,2}\s*Apporte cette preuve|$)/); return m ? m[1] : ''; }
  if (/^\s*\(Tests rouges/.test(t)) { const m = t.match(/Commande\s*:\s*(`[^`]*`)/); return m ? `tests rouges ${m[1]}` : 'tests rouges'; }
  if (ENTETE_RELAIS.test(t)) {
    t = t.replace(/^\s*\d+ fils ont répondu\s*:\s*/u, '')
      .replace(/(^|\n)(✓ Le fil|↻ Suite du fil|⚠️ Le fil|⏸ Le fil|📨 Message du fil)[^\n]*?(\]\([^)]*\)|pas l’utilisateur[^)]*\))\s*:[ \t]*/gu, '$1')
      .replace(/\(fil [0-9a-f-]{8,} : relis-le avec lire_fil si besoin\)/g, '')
      .replace(/\n---[ \t]*\n/g, '\n');
  }
  return t;
}

/** Rend { niveau: 'simple' | 'courant' | 'difficile', score, raisons[], relance? }. */
export function classerDifficulte({ texte = '', kind = 'chat', role = 'chat', tache = false } = {}) {
  const brut = String(texte || '');
  const relance = RELANCE_AUTO.test(brut) || (RELAIS_RESULTAT.test(brut) && !/(^|\n)(⚠️ Le fil|⏸ Le fil)/u.test(brut));
  const t = partieUtile(brut);
  const n = t.replace(/\s+/g, ' ').trim().length;
  const raisons = [];
  let score = 0;
  const ajoute = (pts, r) => { score += pts; raisons.push(`${pts > 0 ? '+' : ''}${pts} ${r}`); };
  // Une tâche n'est pas un « modèle fixe » au sens du routage léger (une tâche de l’utilisateur peut rester une demande simple).
  const modeleFixe = !/^\s*# Tâche #\d+ :/.test(brut) && t.length < brut.length - 40;
  if (modeleFixe) raisons.push('modèle fixe de Jacquard retiré');
  // Lot 4 : consigne écrite par un agent ou par Jacquard → mots comptés hors chemins et code, format non compté (ci-dessous).
  const brief = estBrief(brut);
  const tm = brief ? sansChemins(t) : t;
  const forts = [...new Set((tm.match(FORT) || []).map(m => m.toLowerCase()))];
  const moyens = [...new Set((tm.match(MOYEN) || []).map(m => m.toLowerCase()))];
  if (forts.length) ajoute(Math.min(4, 2 * forts.length), `raisonnement (${forts.slice(0, 3).join(', ')})`);
  if (moyens.length) ajoute(Math.min(2, moyens.length), `travail (${moyens.slice(0, 3).join(', ')})`);
  if (brief && /\b(?:page|interface|application|maquette)\s+(?:web\s+)?(?:animée|interactive)\b/iu.test(tm)) {
    ajoute(1, 'livrable visuel interactif');
  }
  if (n < 80) ajoute(-1, 'message court');
  if (n > 600 && !brief) ajoute(1, 'message long');
  if (n > 2000 && !brief) ajoute(1, 'très long');
  if (SIMPLE.test(t) && n < 80) ajoute(-2, 'salutation ou réponse brève');
  if (QUESTION_EXPRESS.test(t) && n < 120) ajoute(-1, 'question express');
  if (/```|^\s{4}\S|\bat \S+ \(.*:\d+:\d+\)|Traceback \(most recent/m.test(t)) ajoute(1, 'code ou trace');
  if (!brief && /\[Pièces jointes|\b[\w-]+\.(mjs|js|ts|py|m|cpp|c|h|yaml|yml|json|md|tex|pdf|csv|xlsx)\b/i.test(t)) ajoute(1, 'fichiers');
  if ((t.match(/\?/g) || []).length >= 3) ajoute(1, 'plusieurs questions');
  if (!brief && (t.match(/^\s*(\d+[.)]|[-*•])\s+\S/gm) || []).length >= 3) ajoute(1, 'liste de points');
  if (brief) raisons.push("consigne d'agent : longueur, fichiers et étapes non comptés (c'est le format)");
  if (tache || kind === 'tache' || ['tache', 'code', 'redaction'].includes(role)) ajoute(1, 'tâche');
  let niveau = score <= -1 ? 'simple' : score >= 3 ? 'difficile' : 'courant';
  // Consigne d'agent = vrai travail délégué : jamais « simple » (pas de Haiku pour un travail mal reconnu).
  if (brief && niveau === 'simple') { raisons.push("consigne d'agent : simple → courant"); niveau = 'courant'; }
  // Tâche du spécialiste « resume » (routines Suivi, Faits des conversations, Résumé de la journée) : relevé et résumé de
  // données collées dans la consigne, pas du raisonnement ; au plus « courant » (comme le genre « extraction » de #54).
  if (niveau === 'difficile' && /^\s*# Tâche #\d+ : [^\n]*\(spécialiste : (resume|extraction)\)/.test(brut)) { raisons.push('spécialiste résumé : difficile → courant'); niveau = 'courant'; }
  // Relance automatique : ni au-dessus ni en dessous de « courant » (elle continue un travail, ce n'est pas un bonjour).
  if (relance) { if (niveau !== 'courant') raisons.push(`relance automatique : ${niveau} → courant`); niveau = 'courant'; }
  return { niveau, score, raisons, ...(relance ? { relance: true } : {}), ...(modeleFixe ? { modele_fixe: true } : {}) };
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
export function rolePlancher({ role, kind, chantier = false, coordinateur = false } = {}) {
  // Lot 4 (08/12) : « kind » est le type du TOUR (chat, tache…), pas celui du fil ; un Pilote (fil « coordinateur » d'un
  // projet, rôle « chat ») n'était donc jamais reconnu et descendait sur Haiku/Sonnet selon la difficulté. → coordinateur.
  if (role === 'coordination' || kind === 'coordinateur' || coordinateur) return 'coordination';
  if (role === 'code' || (chantier && !['simple', 'resume'].includes(role))) return 'code';
  return null;
}

/**
 * « claude:auto » / « antigravity:auto » / « local:auto » → choix concret pour ce tour.
 * Rend { sel, effort, niveau, raisons, modele } ; effort seulement si l’utilisateur l'a laissé sur Auto.
 */
export async function choisirAuto(sel, { texte, kind, role, tache, chantier = false, coordinateur = false, pilote = false, effort = null, providers = {} } = {}) {
  const fid = String(sel).split(':')[0];
  if (fid !== 'local' && Object.keys(providers).length && (!providers[fid] || providers[fid].actif === false)) {
    throw new Error('Fournisseur absent ou désactivé : ' + fid);
  }
  const c = classerDifficulte({ texte, kind, role, tache });
  const rp0 = rolePlancher({ role, kind, chantier, coordinateur: coordinateur || pilote });
  // #54 : genre léger → niveau plafonné (jamais pour la coordination ; le plancher du code s'applique ensuite).
  const genre = rp0 === 'coordination' ? null : genreTravail(texte);
  if (genre && RANG_NIVEAU.indexOf(c.niveau) > RANG_NIVEAU.indexOf(PLAFOND_GENRE[genre])) { c.raisons.push(`travail ${genre.replace('_', ' ')} : ${c.niveau} → ${PLAFOND_GENRE[genre]}`); c.niveau = PLAFOND_GENRE[genre]; }
  c.genre = genre;
  // 03/12 (server/routage-leger.mjs) : type de demande simple (mails, achat, tri, vérification, résumé court, lecture) →
  // modèle léger et effort bas, même dans la conversation principale : ce n'est pas un travail de coordination, donc le
  // plancher Opus de la coordination ne s'y applique pas. Le plancher du code (≥ Sonnet / Argon) reste.
  // Texte de Jacquard (relance, compte rendu, consigne de rôle ; lot 3) : la suite d'un travail ou une consigne d'agent, jamais
  // une « demande simple » de l’utilisateur (pas de Haiku pour un pilote) ; le routage léger reste réservé à ses messages.
  // Lot 4 (08/12, règle de l’utilisateur « Opus pour décider et coordonner ») : un Pilote garde son moteur, même pour une
  // demande simple ; le routage léger reste à la conversation principale (messages de l’utilisateur, 03/12).
  const leger = c.relance || c.modele_fixe || pilote ? null : typeDemande(texte, { score: c.score });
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
    // Demande d'achat ou bons plans (essai réel 07/12) : jamais Haiku, au moins Sonnet.
    if (m === 'haiku' && estDemandeAchat(texte)) { m = 'sonnet'; c.raisons.push('demande d\'achat → sonnet'); }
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
    { const niv = famillesParNiveau(fam, p.auto); if (m && m === niv.simple && niv.courant && niv.courant !== m && (estSensible(texte) || estDemandeAchat(texte))) { m = niv.courant; c.raisons.push(`${estSensible(texte) ? 'sujet sensible' : 'demande d\'achat'} → ${m}`); } }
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
export function allegerChaine(chain, { texte = '', role = 'chat', kind = 'chat', tache = false, coordinateur = false, pilote = false, chantier = false } = {}) {
  if (!Array.isArray(chain) || !chain.length) return null;
  if (pilote) return null; // lot 4 : un Pilote garde sa chaîne (Opus par défaut) ; seule la bascule sur quota réel la change
  const coord = coordinateur || role === 'coordination';
  if (!coord && !CHEAP_ROLES.has(role)) return null;
  const tete = chain[0];
  const estClaude = tete?.provider?.type === 'claude-cli';
  if (!estClaude || !/opus/i.test(String(tete.model || ''))) return null;
  const c = classerDifficulte({ texte, kind, role, tache });
  // 03/12 : type de demande simple (server/routage-leger.mjs) → léger, y compris pour un coordinateur (principal ou
  // pilote) ; sans type simple reconnu, la coordination garde Opus (plancher de l’utilisateur).
  // Texte de Jacquard (relance, compte rendu, consigne de rôle ; lot 3) : la suite d'un travail ou une consigne d'agent, jamais
  // une « demande simple » de l’utilisateur (pas de Haiku pour un pilote) ; le routage léger reste réservé à ses messages.
  const leger = c.relance || c.modele_fixe ? null : typeDemande(texte, { score: c.score });
  if (coord && !leger) return null;
  const genre = coord ? null : genreTravail(texte);
  let vers = null, raison = null, effort = null;
  if (leger) { vers = leger.modele; raison = `type ${leger.nom}`; effort = leger.effort; }
  else if (genre) { vers = CLAUDE[PLAFOND_GENRE[genre]]; raison = `travail ${genre.replace('_', ' ')}`; }
  else if (role === 'code' && c.niveau !== 'difficile') { vers = 'sonnet'; raison = `code ${c.niveau}`; }
  if (!vers) return null;
  if ((role === 'code' || chantier) && vers === 'haiku') vers = 'sonnet'; // plancher code (rôle code ou chantier Jacquard)
  if (vers === 'haiku' && (estSensible(texte) || estDemandeAchat(texte))) vers = 'sonnet'; // sujet sensible ou achat : jamais Haiku
  const nouveau = { ...tete, model: vers };
  const reste = chain.filter((x, i) => !(i > 0 && x.provider === tete.provider && x.model === vers));
  return { chain: [nouveau, ...reste], de: tete.model, vers, raison, genre, niveau: c.niveau, effort, type_leger: leger?.type || null };
}

/** Pilote d'un projet (lot 4, 08/12) : fil « coordinateur » d'un projet qui n'est pas la racine (la racine = conversation
 *  principale de Jacquard). Il garde son moteur choisi (Opus par défaut) : ni routage par difficulté, ni routage léger. */
export const estPilote = (thread, project) => !!thread && thread.kind === 'coordinateur' && !!project?.parent_id;
