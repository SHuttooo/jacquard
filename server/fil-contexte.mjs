// Contexte d'un fil (A7, 25/11), dans l'esprit de Claude Code : compaction (automatique, /compact, « résumer jusqu'ici /
// à partir d'ici »), passation de relais (fiche) et retour arrière (/rewind). Rien n'est supprimé : les messages restent
// en base et dans l'archive ; un résumé ou un retour arrière change seulement ce que voit la PROCHAINE session du modèle.
//
// Modèle : une « compaction » couvre une plage de messages [de, a] du fil et la remplace, pour le modèle, par son résumé.
// La vue du fil = messages non masqués, chaque plage couverte remplacée par le résumé le plus récent qui la couvre.
// Une passation est une compaction dont le résumé est la fiche de passation.

import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { trouverSessionClaude, analyserSessionClaude, appliquerElagageSession, dossierSortiesFil } from './elagage.mjs';
import { cheminCarnet } from './carnet.mjs';

const ROLES_CONV = new Set(['user', 'assistant']);
export const CAR_PAR_TOKEN = 3.5; // français : ≈ 3,5 caractères par token (estimation quand le fournisseur ne mesure pas)
export const tokensDe = t => Math.ceil(String(t ?? '').length / CAR_PAR_TOKEN);
const labelDe = m => (m.role === 'user' ? (m.author === 'proprio' ? 'L’utilisateur' : m.author) : `Jacquard · ${m.author}${m.model ? ' ' + m.model : ''}`);

export const MARQUEUR_FICHE = '## Fiche de passation';
export const MARQUEUR_MEMOIRE = '### Mémoire du fil (réinjectée';

// Mémoire du fil (29/11) : identifiants de points suivis (R16, P4, Q12, R16c) et lignes de décision. Drapeau u et
// bornes en \p{L} : « \b(décidé|bloqué)\b » sans u ne reconnaissait jamais « décidé » (é n'est pas un caractère de mot).
export const RE_ID = /(?<![\p{L}\p{N}_])([RPQ]\d{1,3}[a-z]?)(?![\p{L}\p{N}_])/u;
const RE_ID_DEBUT = /^\**[RPQ]\d{1,3}[a-z]?\**\s*[.:)—–-]/u;
const RE_LIGNE_LISTE = /^([-*•]\s|\d+[.)]\s|#{1,6}\s|\|)/u;
export const RE_DECISION = /(?<!\p{L})(décid\p{L}*|décision\p{L}*|bloqu\p{L}*|validé\p{L}*|abandonn\p{L}*|reporté\p{L}*)(?!\p{L})/iu;

/** Famille d'un fournisseur (objet du registre, ou id / type tel que stocké dans le fil). */
export function familleFournisseur(provider) {
  const t = typeof provider === 'string' ? provider : (provider?.type || provider?.id || '');
  if (/^(agy-cli|antigravity|agy|gemini)$/.test(t)) return 'agy';
  if (/^(claude-cli|claude)$/.test(t)) return 'claude';
  if (/^(codex-cli|codex)$/.test(t)) return 'codex';
  return 'local';
}

/**
 * Fenêtre de SECOURS, quand le fournisseur n'a encore rien dit du modèle (29/11). La vraie fenêtre vient du fournisseur
 * (Claude Code : contextWindow de modelUsage, mémorisé par modèle) ; cette table n'est utilisée qu'avant le premier tour
 * mesuré, et reste prudente (plus petite = résumé plus tôt, jamais trop tard).
 */
export function fenetreModele(provider, model = '') {
  const f = familleFournisseur(provider);
  const m = String(model || (typeof provider === 'object' ? provider?.modele_defaut : '') || '').toLowerCase();
  if (f === 'agy' || /gemini/.test(m)) return 1000000;
  if (f === 'claude') return 200000;   // prudent ; Claude Code rend la vraie valeur (1 M pour Haiku, Sonnet, Opus en 11/2026)
  if (f === 'codex') return 256000;
  return 128000;
}

/** Fenêtre annoncée par le fournisseur dans un usage de fin de tour (Claude Code : modelUsage[modèle].contextWindow). */
export function fenetreDepuisUsage(usage, modeleExact = null) {
  let mu = usage?.model_usage_session ?? usage;
  if (typeof mu === 'string') { try { mu = JSON.parse(mu); } catch { return null; } }
  if (!mu || typeof mu !== 'object') return null;
  if (Number(usage?.fenetre) > 0) return Number(usage.fenetre);
  const cle = modeleExact || usage?.modele_exact;
  const e = (cle && mu[cle]) || (Object.keys(mu).length === 1 ? Object.values(mu)[0] : null);
  const n = Number(e?.contextWindow);
  return n > 0 ? n : null;
}

const pct = (v, d) => { const n = Number(v); return n > 0 ? (n > 1 ? n / 100 : n) : d; };

/**
 * Seuils et cibles de compaction (29/11), en POURCENTAGE de la fenêtre réelle, comme les harnais de référence (qwen-code
 * 85 %, cline 90 %, Claude Code près de la limite, gemini-cli 50 %) :
 * - compaction automatique à `compaction_pct` de la fenêtre (70 % par défaut) : jamais loin de la fenêtre ;
 * - passation en cours de tour à `passation_pct` (90 % par défaut) ;
 * - après compaction on vise `compaction_cible_tokens` (8 % de la fenêtre, entre 30 k et 100 k : 80 k sur 1 M), réparti
 *   en budgets en TOKENS : résumé 40 %, mémoire du fil réinjectée 25 %, derniers tours mot pour mot 35 %.
 * Modèles locaux (fenêtre réelle inconnue, souvent réglée plus bas dans LM Studio / Ollama) : compaction_tokens et
 * passation_tokens de regles.yaml restent des plafonds. Coordinateur : plafond optionnel compaction_tokens_coordinateur.
 * Le socle (consignes + outils, mesuré au premier tour d'une session neuve) n'est pas de la conversation : le seuil laisse
 * `compaction_marge` au-dessus, dans la limite du plafond du coordinateur.
 */
export function ciblesCompaction({ provider, model = '', regles = {}, socle = 0, fenetre = null, coordinateur = false, cibleCoordinateur = null } = {}) {
  const famille = familleFournisseur(provider);
  const F = Number(fenetre) > 0 ? Number(fenetre) : fenetreModele(provider, model);
  const source = Number(fenetre) > 0 ? 'fournisseur' : 'table';
  const grand = F >= 500000;
  let seuil = Math.round(F * pct(regles.compaction_pct, 0.70));
  let passation = Math.round(F * pct(regles.passation_pct, 0.90));
  if (famille === 'local') {
    if (regles.compaction_tokens) seuil = Math.min(seuil, regles.compaction_tokens);
    if (regles.passation_tokens) passation = Math.min(passation, regles.passation_tokens);
  }
  // Petite fenêtre (modèle local à 32 k, lot 3) : une marge fixe de 20 k repoussait la passation à 100 % de la fenêtre,
  // c'est-à-dire après le débordement. Sous 100 k, la marge est de 10 % de la fenêtre.
  const marge = regles.compaction_marge ?? (F < 100000 ? Math.round(F * 0.1) : Math.max(20000, Math.round(F * 0.05)));
  seuil = Math.min(Math.max(seuil, (socle || 0) + marge), Math.round(F * 0.9));
  // Le plafond explicite du pilote prime sur la marge dynamique, absente de la jauge entre deux tours.
  if (coordinateur && regles.compaction_tokens_coordinateur) seuil = Math.min(seuil, regles.compaction_tokens_coordinateur);
  passation = Math.max(passation, Math.min(seuil + marge, F));
  // #23 (30/11) : conversation principale et pilotes (coordinateurs) repartent plus léger après un résumé (40 k au lieu de
  // 80 k sur 1 M) : mesuré le 30/11, la principale repartait à ~160 k (dont ~65 k d'historique rejoué) et chaque session
  // neuve réécrit tout le cache. Le reste reste lisible (mémoire du fil sur disque, lire_fil). Réglage : jacquard.yaml,
  // compaction.cible_coordinateur_tokens (0 = comme les autres fils).
  const cibleBrute = regles.compaction_cible_tokens || (coordinateur && Number(cibleCoordinateur) > 0 ? Number(cibleCoordinateur) : Math.min(100000, Math.max(30000, Math.round(F * 0.08))));
  const cibleApresTokens = Math.min(cibleBrute, Math.round(seuil * 0.5));
  const budgetResumeTokens = Math.round(cibleApresTokens * 0.40);
  const budgetMemoireTokens = Math.round(cibleApresTokens * 0.25);
  const budgetRecentsTokens = regles.compaction_recents_tokens || Math.round(cibleApresTokens * 0.35);
  // Session neuve sans compaction récente (changement de modèle, session oubliée) : messages non résumés mot pour mot
  // jusqu'à 60 % du seuil, pour repartir sous le seuil.
  // Coordinateur (1/12) : même cible qu'après un résumé. Une session neuve de la conversation principale rejouait jusqu'à
  // 60 % du seuil (120 k) de messages mot pour mot : premier appel à ~140 k tokens (banc du 1/12, 110 k écrits en cache),
  // relus ensuite à chaque appel. Les plus anciens restent en une ligne chacun, et lire_fil donne leur texte complet.
  const budgetVueTokens = coordinateur && Number(cibleCoordinateur) > 0 ? cibleApresTokens : Math.max(cibleApresTokens, Math.round(seuil * 0.6));
  return {
    fenetre: F, source, grand, seuil, passation, cibleApresTokens, budgetResumeTokens, budgetMemoireTokens, budgetRecentsTokens, budgetVueTokens,
    maxResumeCar: Math.round(budgetResumeTokens * CAR_PAR_TOKEN), budgetRecentsCar: Math.round(budgetRecentsTokens * CAR_PAR_TOKEN),
  };
}

/** Extrait la fiche de passation écrite par l'agent à la fin de sa réponse (ou null). */
export function ficheDepuisTexte(texte) {
  const i = String(texte || '').lastIndexOf(MARQUEUR_FICHE);
  if (i < 0) return null;
  const f = String(texte).slice(i).trim();
  return f.length > MARQUEUR_FICHE.length + 40 ? f.slice(0, 12000) : null;
}

/** Consigne d'arrêt propre donnée à l'agent en cours de tour (budget atteint ou contexte trop long). */
export function consigneArret(raison) {
  const pourquoi = raison === 'budget' ? 'le budget de ce travail est presque atteint' : raison === 'contexte' ? 'ton contexte arrive à sa limite'
    : raison === 'boucle' ? 'tu répètes le même appel d’outil à l’identique malgré l’avertissement (filet de sécurité)'
    : raison === 'emballement' ? 'ce tour dépasse le nombre d’appels raisonnable malgré l’avertissement (filet de sécurité)'
    : raison === 'erreurs' ? 'tes appels d’outil échouent les uns après les autres malgré l’avertissement (filet de sécurité)'
    : raison === 'acharnement' ? 'tu répètes le même outil sans avancer malgré l’avertissement (filet de sécurité)'
    : raison === 'conso' ? 'ce fil consomme le quota anormalement vite malgré l’avertissement (filet de sécurité) ; le fil sera mis en pause' : raison;
  return `⏸ JACQUARD — ARRÊT PROPRE DEMANDÉ : ${pourquoi}. Termine l'étape en cours sans en commencer de nouvelle (pas de nouvel outil, sauf pour finir une écriture déjà commencée). ` +
    `Puis écris, comme dernière réponse, une fiche de passation qui commence exactement par la ligne « ${MARQUEUR_FICHE} », avec ces rubriques : ` +
    `Objectif ; État (fait, en cours, reste à faire) ; Décisions ; Fichiers (créés ou modifiés) ; Prochaines étapes ; Points d'attention. Une nouvelle session repartira de cette fiche, de la mémoire du fil (messages de l’utilisateur, points suivis, décisions) et des derniers tours gardés mot pour mot.`;
}

// Consigne de résumé (29/11) : structure d'« instantané d'état » inspirée de qwen-code (<state_snapshot>, aligné sur le
// format de Claude Code), en gardant la règle de Jacquard : ne rien jeter de ce qui est demandé ou décidé. Les statuts sont
// datés « au moment du résumé » : la reprise ne doit jamais présenter un statut périmé comme actuel.
const RUBRIQUES_ETAT = `## Demandes et intention de l’utilisateur (exhaustif, dans l'ordre ; ses mots exacts quand l'intention est en jeu, toutes ses contraintes)
## Décisions, règles, corrections et préférences actées (ne rien jeter ; surtout quand l’utilisateur a demandé de faire autrement)
## Points suivis et état du travail (chaque point individuellement — R1…Rn, P1…Pn, Q1…Qn, #tâches — avec son DERNIER statut : fait avec commit/preuve, en cours, bloqué, reste à faire ; chaque statut suivi de « (au JJ/MM, à revérifier) » : la reprise relit l'état réel avant de l'affirmer)
## Erreurs rencontrées et corrections (message d'erreur exact quand il a été cité)
## Fichiers et code (créés, lus ou modifiés : pourquoi, ce qui y a été fait ; extraits utiles)
## Faits précis à garder (noms, nombres, codes, chemins, commandes, identifiants de fils et de tâches, adresses, hash)
## Travail en cours juste avant ce résumé (précisément, avec les derniers échanges)
## Prochaine étape (dans le prolongement DIRECT de la dernière demande de l’utilisateur ; ne relance pas un vieux sujet sans lui demander)`;

const CONSIGNE_RESUME = `Tu condenses une conversation de travail pour qu'un agent puisse la reprendre sans RIEN perdre de ce qui a été demandé, décidé ou listé. Ce résumé, la mémoire du fil réinjectée après lui et les derniers tours gardés mot pour mot seront sa SEULE mémoire de ce qui précède.
RÈGLE IMPÉRATIVE : ne jette AUCUNE demande de l’utilisateur, AUCUNE décision, correction ou préférence, ni AUCUN point d'une liste ou d'un tableau (R1…Rn, P1…Pn, Q1…Qn, #tâches, fichiers, commits, commandes, chiffres). Chaque point d'une liste reste présent individuellement avec son dernier statut exact. Adapte la longueur à la richesse du fil (jusqu'à plusieurs centaines de lignes si le fil contient beaucoup de points). Sois dense, sans bavardage.
Écris un instantané d'état en Markdown avec ces rubriques (omets une rubrique vide) :
${RUBRIQUES_ETAT}
N'invente rien. Recopie à l'identique les valeurs précises (codes, nombres, noms, chemins, hash). Pas de préambule.`;

const CONSIGNE_FICHE = `Tu écris la FICHE DE PASSATION d'un agent : une nouvelle session repartira de cette fiche, de la mémoire du fil réinjectée après elle et des derniers tours gardés mot pour mot.
Commence exactement par « ${MARQUEUR_FICHE} », puis ces rubriques (omets une rubrique vide) :
${RUBRIQUES_ETAT}
RÈGLE IMPÉRATIVE : ne jette AUCUNE demande de l’utilisateur, AUCUNE décision ni AUCUN point suivi. Recopie à l'identique les valeurs précises (codes, nombres, noms, chemins, identifiants). N'invente rien.`;

// Seconde passe (audit du 29/11, comme gemini-cli) : un petit modèle relit la conversation et le résumé, et liste ce qui
// manque. Sa réponse COMPLÈTE le résumé (rubrique ajoutée), elle ne le remplace pas.
export const MARQUEUR_COMPLEMENTS = '## Compléments (seconde passe : ce que le premier résumé avait oublié)';
const CONSIGNE_SECONDE_PASSE = `Tu relis un résumé de conversation de travail en le comparant à la conversation. Ta seule tâche : lister ce que le résumé a OUBLIÉ ou déformé et qui compte pour reprendre le travail : chemins et noms de fichiers, résultats (sorties de tests, commits, hash, chiffres), contraintes, demandes de l’utilisateur (ses mots exacts), décisions.
Réponds par une liste à puces courte, une puce par élément manquant, en recopiant les valeurs à l'identique. Rien d'autre : pas de préambule, pas de redite de ce qui est déjà dans le résumé. Si rien ne manque, réponds exactement : RIEN.`;
export const MARQUEUR_REPRISE = '### Reprise après résumé';

/** Réglages non noyau de la compaction (jacquard.yaml / local.yaml, section « compaction »), avec leurs valeurs par défaut. */
export function reglagesCompaction(r = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    seconde_passe: r.seconde_passe !== false,
    seconde_passe_max_car: n(r.seconde_passe_max_car, 120000),   // texte de la conversation donné à la seconde passe
    complements_max_car: n(r.complements_max_car, 8000),          // longueur gardée des compléments
    coupe_circuit: n(r.coupe_circuit, 3),                         // compactions ratées ou inutiles d'affilée avant l'arrêt
    gain_min_pct: n(r.gain_min_pct, 10),                          // en dessous : compaction « inutile »
    elagage_gain_min_tokens: n(r.elagage_gain_min_tokens, 20000), // élagage seul seulement s'il rapporte au moins ça
    elagage_proteger_tokens: n(r.elagage_proteger_tokens, 40000), // les sorties les plus récentes ne sont jamais élaguées
    // Validé le 01/12 sur un vrai claude --resume (session de l'oral d'anglais, 240 k tokens) : 38 sorties élaguées, la session
    // reprend sans erreur à 151 k et le modèle retrouve encore le sujet et les fichiers produits. Allumé par défaut.
    elagage_session: r.elagage_session !== false,                 // réécrire la session de Claude Code (sorties d'outils) avant de résumer
    // Élagage « à froid » (01/12) : quand la session n'a pas servi depuis plus longtemps que le cache du fournisseur (1 h chez
    // Claude), la reprise réécrit de toute façon tout le cache : on élague d'abord, le tour repart plus léger sans rien payer
    // de plus. Ex. réel : l'oral d'anglais repris le matin réécrivait 240 k tokens ; élagué, 151 k.
    elagage_froid: r.elagage_froid !== false,
    froid_minutes: n(r.froid_minutes, 65),                        // au-delà, le cache de la session est considéré froid
    froid_min_tokens: n(r.froid_min_tokens, 60000),               // en dessous, rien à gagner
    fichiers_reprise: n(r.fichiers_reprise, 5),
    cible_coordinateur_tokens: n(r.cible_coordinateur_tokens, 40000), // #23 : contexte visé après résumé d'un coordinateur
  };
}

export function createFilContexte({ db, getRegles, resolveChain, contexte, emit, logActivity, socleFil = () => 0, contexteProjet = () => '', apresCompaction = () => {}, reglages = () => ({}), fichiersRecents = () => [], racineClaude = () => process.env.HOME || homedir(), dossierTmp = thread => join(tmpdir(), 'jacquard', String(thread.project_id).replace(/[^w-]/g, '_')) }) {
  const RC = () => reglagesCompaction(reglages() || {});
  // Coupe-circuit et élagage (29/11) : compteur gardé en base, par fil.
  try {
    const cols = db.raw.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
    if (!cols.includes('compaction_echecs')) db.raw.exec(`ALTER TABLE threads ADD COLUMN compaction_echecs INTEGER NOT NULL DEFAULT 0`);
    if (!cols.includes('compaction_coupee')) db.raw.exec(`ALTER TABLE threads ADD COLUMN compaction_coupee TEXT`);
    if (!cols.includes('elague_jusqua')) db.raw.exec(`ALTER TABLE threads ADD COLUMN elague_jusqua INTEGER`);
  } catch (e) { console.error('fil-contexte (colonnes)', e.message); }
  const elagueJusqua = threadId => { try { return db.raw.prepare(`SELECT elague_jusqua FROM threads WHERE id = ?`).get(threadId)?.elague_jusqua || 0; } catch { return 0; } };
  const enCours = new Map(); // fil → promesse de compaction en cours (la prochaine session l'attend)
  const actives = threadId => db.raw.prepare(`SELECT * FROM compactions WHERE thread_id = ? AND actif = 1 ORDER BY id DESC`).all(threadId);
  const messagesConv = threadId => db.listMessages(threadId).filter(m => ROLES_CONV.has(m.role));
  const oublierSessions = threadId => db.raw.prepare(`DELETE FROM provider_sessions WHERE thread_id = ?`).run(threadId);

  // Fenêtre réelle par modèle, telle que le fournisseur l'annonce (29/11) : mémoire du processus, sinon dernier tour
  // enregistré en base (runs.model_usage_session) ; la table de fenetreModele n'est qu'un secours.
  const fenetres = new Map();
  const cleFenetre = (provider, model) => `${typeof provider === 'string' ? provider : provider?.id || provider?.type || ''}:${String(model || '').toLowerCase()}`;
  function noterFenetre(provider, model, usage) {
    const f = fenetreDepuisUsage(usage);
    if (f) fenetres.set(cleFenetre(provider, model), f);
    return f;
  }
  function fenetre(provider, model) {
    const k = cleFenetre(provider, model);
    if (fenetres.has(k)) return fenetres.get(k);
    let f = null;
    try {
      const pid = typeof provider === 'string' ? provider : provider?.id;
      const r = db.raw.prepare(`SELECT model_usage_session, modele_exact FROM runs WHERE provider = ? AND COALESCE(model, '') = ? AND model_usage_session LIKE '%contextWindow%' ORDER BY id DESC LIMIT 1`).get(pid, model || '');
      if (r) f = fenetreDepuisUsage({ model_usage_session: r.model_usage_session, modele_exact: r.modele_exact });
    } catch {}
    fenetres.set(k, f);
    return f;
  }
  /** Seuils et cibles d'un fil (modèle du fil, ou celui du tour en cours). */
  function ciblesFil(thread, { provider = null, model = null, socle = socleFil(thread?.id) } = {}) {
    const p = provider || thread?.provider || '';
    const m = model ?? (thread?.model || '');
    // Fenêtre : annoncée par le fournisseur (mémoire ou dernier tour), sinon réglée pour lui (fournisseurs.yaml : fenetre).
    return ciblesCompaction({ provider: p, model: m, regles: getRegles().moteur || {}, socle, fenetre: fenetre(p, m) || (Number(p?.fenetre) > 0 ? Number(p.fenetre) : null), coordinateur: thread?.kind === 'coordinateur', cibleCoordinateur: RC().cible_coordinateur_tokens });
  }

  function evenement(thread, contenu, meta) {
    const m = db.addMessage({ thread_id: thread.id, role: 'evenement', author: 'jacquard', content: contenu, meta });
    emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
    return m;
  }

  /** Vue du fil pour le modèle : [{ type: 'resume', c }, { type: 'message', m }] dans l'ordre. */
  function vue(threadId, { exclure = new Set(), de = -Infinity, a = Infinity } = {}) {
    const comps = actives(threadId);
    const couvrant = id => comps.find(c => c.de_message <= id && id <= c.a_message) || null;
    const out = [], vus = new Set();
    for (const m of messagesConv(threadId)) {
      if (exclure.has(m.id) || m.id < de || m.id > a) continue;
      const c = couvrant(m.id);
      // Une plage qui déborde de [de, a] (résumer une partie seulement) : on reprend les messages bruts.
      if (c && c.de_message >= de && c.a_message <= a) { if (!vus.has(c.id)) { vus.add(c.id); out.push({ type: 'resume', c }); } continue; }
      out.push({ type: 'message', m });
    }
    return out;
  }

  const court = t => { const u = String(t).replace(/\s+/g, ' ').trim(); return u.length > 280 ? u.slice(0, 280) + '…' : u; };
  const outilsDe = m => { try { const meta = JSON.parse(m.meta || '{}'); const t = (meta.tools || []).map(x => x.fichier ? `${x.phrase || x.name} (${x.fichier})` : x.phrase || x.name).filter(Boolean); return t.length ? `\n(Actions : ${t.slice(0, 15).join(' ; ')})` : ''; } catch { return ''; } };
  const enteteResume = c => `[${c.declencheur === 'passation' ? 'Fiche de passation' : 'Résumé'} des messages #${c.de_message} à #${c.a_message}${c.consigne ? ` — consigne : ${c.consigne}` : ''}]`;

  // Chemin ABSOLU sur disque où la mémoire du fil est sauvegardée AVANT chaque compaction (R16c). Rien pour un fil
  // incognito (aucune trace écrite).
  // 01/12 (mémoire en arbre) : dans le dossier du fil, à côté de son CARNET.md (avant : donnees/memoire-fil-<id>.md, mêlée
  // aux fichiers du projet ; un ancien fichier est encore relu s'il est seul).
  function cheminMemoireFil(thread) {
    if (!contexte?.projectDir || !thread?.project_id || thread.incognito) return null;
    const ancien = join(resolve(contexte.projectDir(thread.project_id), 'donnees'), `memoire-fil-${thread.id}.md`);
    const c = cheminCarnet({ db, projectDir: contexte.projectDir }, thread);
    if (!c) return ancien;
    const d = dirname(c);
    try { mkdirSync(d, { recursive: true }); } catch {}
    const f = join(d, 'MEMOIRE-RESUME.md');
    try { if (!existsSync(f) && existsSync(ancien)) renameSync(ancien, f); } catch {}
    return f;
  }

  /**
   * Mémoire du fil (29/11, refaite) : sauvegardée sur disque AVANT de compacter, puis réinjectée après le résumé.
   * - TOUS les messages de l’utilisateur, en entier et dans l'ordre (comme all_user_messages de qwen-code) ;
   * - les points suivis (R16, P4, Q12…) dédoublonnés par identifiant, avec leur DERNIER statut et sa date ;
   * - les lignes de décision (décidé, bloqué, validé, abandonné…), dédoublonnées ;
   * - les fichiers touchés.
   * Tout est réinjecté ; au-delà du budget en tokens, on retire les entrées les plus ANCIENNES d'abord (le fichier sur
   * disque, lui, garde tout, avec les résumés précédents et les derniers tours mot pour mot).
   */
  function sauvegarderMemoireFil(thread, msgs, comps = [], { budgetTokens = 20000, ecrire = true } = {}) {
    const fichier = ecrire ? cheminMemoireFil(thread) : null;
    const jour = m => String(m.created_at || '').slice(0, 10);
    const jj = m => { const d = jour(m); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : ''; };
    const demandes = [], points = new Map(), decisions = new Map(), fichiers = new Map();
    for (const m of msgs) {
      const txt = String(m.content || '').trim();
      if (!txt) continue;
      if (m.role === 'user' && m.author === 'proprio') demandes.push(`#### [#${m.id}${jour(m) ? ' · ' + jour(m) : ''}]\n${txt}`);
      for (const l of txt.split('\n')) {
        const s = l.trim();
        if (!s || s.length > 600) continue;
        const id = (RE_LIGNE_LISTE.test(s) || RE_ID_DEBUT.test(s)) ? RE_ID.exec(s)?.[1] : null;
        if (id) { points.delete(id); points.set(id, `${s} _(#${m.id}, au ${jj(m)})_`); continue; }
        if (RE_DECISION.test(s)) { const k = s.toLowerCase().replace(/\s+/g, ' '); decisions.delete(k); decisions.set(k, `- ${s.replace(/^[-*•]\s*/, '')} _(#${m.id}, au ${jj(m)})_`); }
      }
      try { for (const t of JSON.parse(m.meta || '{}').tools || []) if (t.fichier) { fichiers.delete(t.fichier); fichiers.set(t.fichier, `- \`${t.fichier}\``); } } catch {}
    }
    const ordreId = (a, b) => a[0].localeCompare(b[0], 'fr', { numeric: true });
    const sections = {
      points: [...points.entries()].sort(ordreId).map(([, v]) => v),
      decisions: [...decisions.values()],
      demandes,
      fichiers: [...fichiers.values()],
    };
    const titres = {
      points: 'Points suivis (dernier statut connu, daté : à revérifier avant de l\'affirmer)',
      decisions: 'Décisions et blocages relevés',
      demandes: 'Messages de l’utilisateur (en entier, dans l\'ordre)',
      fichiers: 'Fichiers touchés',
    };
    const bloc = (k, liste, omis = 0) => liste.length || omis ? `#### ${titres[k]}${omis ? `\n_(${omis} entrée(s) plus ancienne(s) retirée(s) pour tenir le budget : voir le fichier sur disque)_` : ''}\n${liste.join(k === 'demandes' ? '\n\n' : '\n')}` : '';
    const derniersTours = msgs.slice(-8).map(m => `### [#${m.id} ${labelDe(m)}]\n${String(m.content || '')}`).join('\n\n');
    const anciensResumes = comps.map(c => `### Résumé précédent (#${c.de_message}–#${c.a_message}, ${String(c.cree_le || '').slice(0, 10)})\n${c.resume}`).join('\n\n');
    const doc = [
      `# Mémoire sur disque du fil « ${thread.title || thread.id} » (${thread.id})`,
      `_Sauvegardée automatiquement avant compaction le ${new Date().toISOString()} — source de vérité sur disque pour ne rien perdre._`,
      ...['demandes', 'points', 'decisions', 'fichiers'].map(k => bloc(k, sections[k]).replace(/^####/, '##')),
      anciensResumes ? `## Résumés précédents\n${anciensResumes}` : '',
      `## Derniers tours (mot pour mot)\n${derniersTours || '(aucun)'}`,
    ].filter(Boolean).join('\n\n') + '\n';
    if (fichier) { try { writeFileSync(fichier, doc, 'utf8'); } catch {} }
    // Réinjection : tout, puis on retire les entrées les plus anciennes de la section la plus lourde tant que le budget
    // est dépassé (les points suivis, compacts et à jour, en dernier).
    const omis = { points: 0, decisions: 0, demandes: 0, fichiers: 0 };
    const restes = Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, [...v]]));
    const poids = k => tokensDe(restes[k].join('\n'));
    const total = () => Object.keys(restes).reduce((n, k) => n + poids(k), 0);
    while (total() > budgetTokens) {
      const k = ['demandes', 'decisions', 'fichiers'].filter(x => restes[x].length).sort((x, y) => poids(y) - poids(x))[0] || (restes.points.length ? 'points' : null);
      if (!k) break;
      restes[k].shift(); omis[k]++;
    }
    const corps = ['points', 'decisions', 'demandes', 'fichiers'].map(k => bloc(k, restes[k], omis[k])).filter(Boolean);
    const reinjection = corps.length ? [
      `${MARQUEUR_MEMOIRE} après compaction, état au ${new Date().toISOString().slice(0, 10)})`,
      fichier ? `Mémoire complète sur disque : \`${fichier}\` (relis-la avec lire_fichier ou Read pour un détail exact).` : '',
      ...corps,
    ].filter(Boolean).join('\n\n') : '';
    return { fichier, doc, reinjection };
  }

  /**
   * Texte de la vue pour le <contexte> d'une session neuve (29/11). Les messages non résumés les plus récents sont donnés
   * MOT POUR MOT tant qu'ils tiennent dans budgetTokens — mesuré en tokens, pas en nombre de messages, et sans couper
   * chaque message ; au-delà, les plus anciens tiennent en une ligne (lire_fil donne le texte complet). Seul cas de coupe :
   * le tout dernier message dépasse à lui seul le budget.
   */
  function texteVue(items, { budgetTokens = 60000 } = {}) {
    const msgs = items.filter(x => x.type === 'message');
    const entiers = new Set();
    let t = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const n = tokensDe(msgs[i].m.content) + 10;
      if (t + n > budgetTokens && entiers.size) break;
      entiers.add(msgs[i].m.id); t += n;
    }
    const anciens = msgs.length - entiers.size;
    const max = Number.isFinite(budgetTokens) ? Math.round(budgetTokens * CAR_PAR_TOKEN) : Infinity;
    const lignes = [];
    if (anciens > 0) lignes.push(`(${anciens} message(s) plus ancien(s) non résumés, en une ligne chacun ; lire_fil donne le texte complet si besoin)`);
    // Fil allégé par élagage seul (29/11) : les vieilles sorties recopiées dans les réponses restent remplacées par un renvoi.
    const ej = elagueJusqua(msgs[0]?.m?.thread_id);
    const texteDe = m => (ej && m.id <= ej && m.role === 'assistant' ? elaguer(String(m.content || ''), m.id) : String(m.content || ''));
    for (const it of items) {
      if (it.type === 'resume') lignes.push(`${enteteResume(it.c)}\n${it.c.resume}`);
      else if (entiers.has(it.m.id)) { const c = texteDe(it.m); lignes.push(`[${labelDe(it.m)}]\n${c.length > max ? c.slice(0, max) + '\n(…tronqué : lire_fil pour le texte complet)' : c}`); }
      else lignes.push(`[${labelDe(it.m)}] ${court(it.m.content)}`);
    }
    return lignes.join('\n\n');
  }

  // Élagage des vieilles sorties (29/11, comme PRUNE_PROTECT d'opencode et codex) : les longs blocs de code ou de sortie
  // d'outil recopiés dans les réponses des agents sont remplacés par un renvoi, sauf dans les ~40 k tokens les plus récents.
  const elaguer = (c, id) => c.replace(/```[^\n]*\n[\s\S]*?```/g, b => (b.length > 1500 ? `[bloc de ${b.split('\n').length} lignes élagué (code ou sortie ancienne) — texte complet : lire_fil #${id}]` : b));
  // Un résumé précédent porte sa mémoire réinjectée : on ne la redonne pas au modèle de résumé (la nouvelle la remplace).
  const sansMemoire = r => { const i = String(r || '').indexOf(MARQUEUR_MEMOIRE); return i < 0 ? String(r || '') : String(r).slice(0, i).replace(/\n+-{3,}\n*$/, '').trimEnd(); };

  /**
   * Texte complet à résumer : résumés précédents (sans leur mémoire réinjectée), messages de l’utilisateur EN ENTIER, réponses
   * des agents élaguées de leurs vieux blocs de sortie puis plafonnées à maxCar caractères.
   */
  function texteAResumer(items, { maxCar = 16000, protegerTokens = 40000 } = {}) {
    const out = new Array(items.length);
    let recents = 0;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.type === 'resume') { out[i] = `${enteteResume(it.c)}\n${sansMemoire(it.c.resume)}`; continue; }
      const m = it.m, proprio = m.role === 'user' && m.author === 'proprio';
      let c = String(m.content || '');
      if (!proprio && recents > protegerTokens) c = elaguer(c, m.id);
      recents += tokensDe(m.content);
      if (!proprio && c.length > maxCar) c = `${c.slice(0, maxCar)}\n(… suite : lire_fil #${m.id})`;
      out[i] = `[#${m.id} ${labelDe(m)}]\n${c}${outilsDe(m)}`;
    }
    return out;
  }

  /** Appelle le modèle de résumé (rôle « resume » : Haiku, sinon local) ; découpe les très longs fils en morceaux successifs. */
  async function resumerTexte(blocs, { thread, consigne = null, fiche = false, memoireDisque = '', maxResumeCar = 120000 } = {}) {
    const project = db.getProject(thread.project_id);
    const chain = resolveChain('auto', { role: 'resume', project });
    const MAX = 140000;
    const morceaux = []; let cur = [];
    for (const b of blocs) { if (cur.join('\n\n').length + b.length > MAX && cur.length) { morceaux.push(cur); cur = []; } cur.push(b.slice(0, MAX)); }
    if (cur.length) morceaux.push(cur);
    let resume = '', modele = null;
    for (const [i, mc] of morceaux.entries()) {
      // Fiche de passation : elle part aussi du contexte projet (état, décisions, environnement), tenu à jour à part.
      const cp = fiche && i === 0 ? String(contexteProjet(thread.project_id) || '').trim() : '';
      // Mémoire du fil (déjà tenue dans son budget en tokens) : elle sera réinjectée telle quelle après le résumé ; le
      // modèle s'en sert pour ne rien oublier, sans avoir à la recopier mot pour mot.
      const mem = i === 0 && memoireDisque ? `Mémoire du fil extraite avant compaction (demandes de l’utilisateur, points suivis, décisions ; elle sera réinjectée telle quelle après ton texte : sers-t'en pour ne rien oublier, sans la recopier) :\n<<<\n${memoireDisque}\n>>>\n\n` : '';
      const prompt = `${cp ? `Contexte du projet (fiche tenue à jour, à reprendre dans la fiche de passation si utile) :\n<<<\n${cp}\n>>>\n\n` : ''}${mem}${resume ? `Résumé de la partie précédente :\n${resume}\n\n` : ''}${morceaux.length > 1 ? `Partie ${i + 1} sur ${morceaux.length} de la conversation :\n` : 'Conversation :\n'}<<<\n${mc.join('\n\n')}\n>>>\n\n${consigne ? `Consigne de l’utilisateur pour ce résumé : ${consigne}\n\n` : ''}${i < morceaux.length - 1 ? 'Écris le résumé à jour (toutes les parties vues jusqu\'ici, sans rien jeter des demandes, décisions et listes).' : fiche ? 'Écris la fiche de passation.' : 'Écris le résumé complet et structuré à jour de toute la conversation (ne jette aucune demande, décision ou liste).'}`;
      let ok = false, derniere = null;
      for (const { provider, model } of chain) {
        if (chain.length > 1 && !(await provider.status().catch(() => ({ ok: false }))).ok) continue;
        const t0 = Date.now();
        let text = '', usage = null;
        try {
          const req = provider.supportsHistory ? { history: [{ role: 'system', content: fiche ? CONSIGNE_FICHE : CONSIGNE_RESUME }, { role: 'user', content: prompt }] } : { prompt };
          const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
          for await (const ev of provider.chat({ ...req, systemPrompt: fiche ? CONSIGNE_FICHE : CONSIGNE_RESUME, model, cwd: contexte.projectDir(thread.project_id), agent })) {
            if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
          }
          db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'compaction', provider: provider.id, model, niveau: 'lecture', incognito: thread.incognito, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
            input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, cost_equiv_usd: usage?.cost_equiv_usd,
            modele_exact: usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id, model_usage_session: usage?.model_usage_session });
          if (text.trim()) { resume = text.trim(); modele = `${provider.id}${model ? ' ' + model : ''}`; ok = true; break; }
          derniere = new Error(`${provider.nom || provider.id} a rendu un résumé vide`);
        } catch (e) { derniere = e; db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'compaction', provider: provider.id, model, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
      }
      if (!ok) throw new Error(`résumé impossible : ${derniere?.message || 'aucun modèle de résumé disponible'}`);
    }
    if (fiche && !resume.startsWith(MARQUEUR_FICHE)) resume = `${MARQUEUR_FICHE}\n\n${resume}`;
    return { texte: resume.slice(0, maxResumeCar), modele };
  }

  /** Un appel court au modèle de résumé (rôle « resume » : Haiku, sinon local), sans outils. Rend { texte, modele }. */
  async function appelPetitModele(thread, { systeme, prompt }) {
    const chain = resolveChain('auto', { role: 'resume', project: db.getProject(thread.project_id) });
    let derniere = null;
    for (const { provider, model } of chain) {
      if (chain.length > 1 && !(await provider.status().catch(() => ({ ok: false }))).ok) continue;
      const t0 = Date.now();
      let text = '', usage = null;
      try {
        const req = provider.supportsHistory ? { history: [{ role: 'system', content: systeme }, { role: 'user', content: prompt }] } : { prompt };
        const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
        for await (const ev of provider.chat({ ...req, systemPrompt: systeme, model, cwd: contexte.projectDir(thread.project_id), agent })) {
          if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
        }
        db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'compaction', provider: provider.id, model, niveau: 'lecture', incognito: thread.incognito, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
          input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, cost_equiv_usd: usage?.cost_equiv_usd,
          modele_exact: usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id, model_usage_session: usage?.model_usage_session });
        if (text.trim()) return { texte: text.trim(), modele: `${provider.id}${model ? ' ' + model : ''}` };
        derniere = new Error(`${provider.nom || provider.id} a rendu une réponse vide`);
      } catch (e) { derniere = e; db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'compaction', provider: provider.id, model, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString() }); }
    }
    throw derniere || new Error('aucun modèle de résumé disponible');
  }

  /**
   * Seconde passe (29/11) : « qu'as-tu oublié (chemins, résultats, contraintes, demandes de l’utilisateur, décisions) ? ».
   * La conversation donnée est bornée (seconde_passe_max_car : le début et surtout la fin) ; la réponse complète le
   * résumé. Un échec ne casse pas la compaction : le résumé de la première passe est gardé tel quel.
   */
  async function secondePasse(thread, blocs, resume) {
    const R = RC();
    if (!R.seconde_passe || !String(resume || '').trim()) return { texte: resume, ajout: null };
    let conv = blocs.join('\n\n');
    const max = R.seconde_passe_max_car;
    if (conv.length > max) conv = `${conv.slice(0, Math.round(max * 0.3))}\n\n(… milieu de la conversation omis pour la seconde passe …)\n\n${conv.slice(-Math.round(max * 0.7))}`;
    try {
      const r = await appelPetitModele(thread, { systeme: CONSIGNE_SECONDE_PASSE, prompt: `Conversation :\n<<<\n${conv}\n>>>\n\nRésumé à contrôler :\n<<<\n${resume}\n>>>\n\nQu'as-tu oublié (chemins, résultats, contraintes, demandes de l’utilisateur, décisions) ? Liste seulement ce qui manque, ou RIEN.` });
      const ajout = String(r.texte || '').trim();
      if (!ajout || /^\W*rien\W*$/i.test(ajout)) return { texte: resume, ajout: null, modele: r.modele };
      return { texte: `${resume}\n\n${MARQUEUR_COMPLEMENTS}\n${ajout.slice(0, R.complements_max_car)}`, ajout, modele: r.modele };
    } catch (e) {
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Seconde passe du résumé impossible (résumé gardé tel quel) : ${e.message}`, niveau: 'info' });
      return { texte: resume, ajout: null };
    }
  }

  /** Derniers fichiers touchés dans le fil (outils d'écriture, et ceux que donne le moteur : chantier git), sans doublon. */
  function derniersFichiers(thread, n = 5) {
    const vus = new Map();
    const msgs = messagesConv(thread.id);
    for (let i = msgs.length - 1; i >= 0 && vus.size < n * 3; i--) {
      let tools = []; try { tools = JSON.parse(msgs[i].meta || '{}').tools || []; } catch {}
      for (let j = tools.length - 1; j >= 0; j--) {
        const f = tools[j]?.fichier; if (!f) continue;
        const abs = contexte?.projectDir ? resolve(contexte.projectDir(thread.project_id), f) : f;
        if (!vus.has(abs)) vus.set(abs, msgs[i].created_at || '');
      }
    }
    let autres = []; try { autres = fichiersRecents(thread) || []; } catch {}
    const liste = [...(autres || []).map(f => ({ f: String(f.chemin || f), quand: f.quand || '' })), ...[...vus.entries()].map(([f, quand]) => ({ f, quand }))];
    const out = [];
    for (const x of liste.sort((a, b) => String(b.quand).localeCompare(String(a.quand)))) if (!out.includes(x.f)) out.push(x.f);
    return out.slice(0, n);
  }

  /**
   * Message de reprise (29/11, comme Claude Code) : ajouté à la fin du texte gardé. La mémoire du fil est déjà réinjectée ;
   * on y joint la fiche du projet tenue à jour et la liste des derniers fichiers touchés, à relire avant d'affirmer leur état.
   */
  function blocReprise(thread) {
    const fiche = (() => { try { return String(contexteProjet(thread.project_id) || '').trim(); } catch { return ''; } })();
    const fichiers = derniersFichiers(thread, RC().fichiers_reprise);
    if (!fiche && !fichiers.length) return '';
    return [MARQUEUR_REPRISE,
      'Avant de reprendre : relis la mémoire du fil ci-dessus, la fiche du projet et, si tu dois en parler, les fichiers ci-dessous (leur état a pu changer depuis le résumé).',
      fiche ? `#### Fiche du projet (au ${new Date().toISOString().slice(0, 10)})\n${fiche.slice(0, 3000)}` : '',
      fichiers.length ? `#### ${fichiers.length} dernier(s) fichier(s) touché(s)\n${fichiers.map(f => `- \`${f}\``).join('\n')}` : '',
    ].filter(Boolean).join('\n\n');
  }

  /**
   * Élagage des vieilles sorties d'outils dans la SESSION de Claude Code (claude --resume), là où elles pèsent vraiment
   * (lot 1, 29/11) : les sorties plus anciennes que les `elagage_proteger_tokens` récents sont écrites sur disque (dossier du
   * fil) et remplacées par « [sortie de <outil> élaguée, N caractères, relire si besoin : <chemin>] ». Seulement si le
   * gain atteint `elagage_gain_min_tokens` ET fait repasser le contexte (tokens_avant − gain) sous le seuil : alors la
   * session continue telle quelle (pas de résumé, rien d'oublié). Sinon rien n'est modifié. Un tour suivant relit la session
   * réécrite : le cache du fournisseur est reconstruit une fois (coût d'une écriture de cache, bien moindre qu'un résumé).
   */
  function essayerElagageSession(thread, cibles, tokens_avant) {
    const R = RC();
    if (!R.elagage_session) return { fait: false, raison: 'réglage compaction.elagage_session coupé' };
    const avant = Number(tokens_avant) > 0 ? Number(tokens_avant) : Number(thread.contexte_tokens) > 0 ? Number(thread.contexte_tokens) : 0;
    if (!avant) return { fait: false, raison: 'contexte non mesuré' };
    let rows = [];
    try { rows = db.raw.prepare(`SELECT provider, session_id, last_message_id FROM provider_sessions WHERE thread_id = ? ORDER BY last_message_id DESC`).all(thread.id); } catch {}
    let fichier = null;
    for (const r of rows) { fichier = trouverSessionClaude(racineClaude(), r.session_id); if (fichier) break; }
    if (!fichier) return { fait: false, raison: 'pas de session Claude Code' };
    let a;
    try { a = analyserSessionClaude(fichier, { protegerTokens: R.elagage_proteger_tokens }); } catch (e) { return { fait: false, raison: `session illisible : ${e.message}` }; }
    const apres = avant - a.gain_tokens;
    if (a.gain_tokens < R.elagage_gain_min_tokens || apres > cibles.budgetVueTokens || apres >= cibles.seuil) return { fait: false, gain: a.gain_tokens, estime: apres };
    let r;
    try { r = appliquerElagageSession(a, { dossier: dossierSortiesFil(dossierTmp(thread), thread.id) }); }
    catch (e) { return { fait: false, raison: e.message }; }
    if (!r.elagues) return { fait: false, gain: 0 };
    const estime = Math.max(0, avant - r.gain_tokens);
    db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(estime, thread.id);
    const texteEv = `Contexte allégé sans résumé : ${r.elagues} vieille(s) sortie(s) d'outils retirée(s) de la session (≈ ${Math.round(r.gain_tokens / 1000)} k tokens gagnés), relisibles sur disque`;
    evenement(thread, texteEv, { elagage: { session: true, elagues: r.elagues, gain: r.gain_tokens, tokens_avant: avant, tokens_apres: estime, sorties: r.ecrits } });
    logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${texteEv} : ${Math.round(avant / 1000)} k → ≈ ${Math.round(estime / 1000)} k tokens` });
    emit({ type: 'compaction', thread_id: thread.id, project_id: thread.project_id, etat: 'fini', elagage: true });
    return { fait: true, gain: r.gain_tokens, estime, session: true };
  }

  /**
   * Élagage à froid (01/12) : avant un tour qui REPREND une session Claude Code restée inactive plus longtemps que son cache
   * (froid_minutes, d'après la date du fichier de session), les vieilles sorties d'outils sont élaguées si cela rapporte au
   * moins elagage_gain_min_tokens. Contrairement à l'élagage avant résumé, pas besoin de repasser sous le seuil : le cache
   * est perdu de toute façon, chaque token retiré est gagné sur la réécriture ET sur tous les appels suivants.
   * maintenant : horloge (tests). Rend { fait, gain, raison }.
   */
  function elaguerAFroid(thread, sessionId, { maintenant = Date.now() } = {}) {
    const R = RC();
    if (!R.elagage_session || !R.elagage_froid) return { fait: false, raison: 'coupé' };
    const avant = Number(thread?.contexte_tokens) || 0;
    if (avant < R.froid_min_tokens) return { fait: false, raison: 'contexte petit' };
    const fichier = trouverSessionClaude(racineClaude(), sessionId);
    if (!fichier) return { fait: false, raison: 'pas de session Claude Code' };
    let inactif_min = 0;
    try { inactif_min = (maintenant - statSync(fichier).mtimeMs) / 60000; } catch { return { fait: false, raison: 'session illisible' }; }
    if (inactif_min < R.froid_minutes) return { fait: false, raison: 'cache encore chaud' };
    let a;
    try { a = analyserSessionClaude(fichier, { protegerTokens: R.elagage_proteger_tokens, derniersEchanges: 1 }); } catch (e) { return { fait: false, raison: `session illisible : ${e.message}` }; }
    if (a.gain_tokens < R.elagage_gain_min_tokens) return { fait: false, raison: 'gain trop petit', gain: a.gain_tokens };
    let r;
    try { r = appliquerElagageSession(a, { dossier: dossierSortiesFil(dossierTmp(thread), thread.id) }); } catch (e) { return { fait: false, raison: e.message }; }
    if (!r.elagues) return { fait: false, raison: 'rien à élaguer' };
    const estime = Math.max(0, avant - r.gain_tokens);
    db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(estime, thread.id);
    const texteEv = `Contexte allégé à la reprise (session inactive depuis ${inactif_min >= 120 ? `${Math.round(inactif_min / 60)} h` : `${Math.round(inactif_min)} min`}) : ${r.elagues} vieille(s) sortie(s) d'outils retirée(s), ≈ ${Math.round(r.gain_tokens / 1000)} k tokens en moins, relisibles sur disque`;
    evenement(thread, texteEv, { elagage: { session: true, froid: true, elagues: r.elagues, gain: r.gain_tokens, tokens_avant: avant, tokens_apres: estime, sorties: r.ecrits } });
    logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${texteEv} : ${Math.round(avant / 1000)} k → ≈ ${Math.round(estime / 1000)} k tokens` });
    return { fait: true, gain: r.gain_tokens, estime };
  }

  /**
   * Élagage seul (29/11, comme opencode/Kilo) : avant de résumer, on regarde si remplacer les vieilles sorties recopiées
   * dans les réponses (hors des `elagage_proteger_tokens` les plus récents) suffit. Seulement si le gain dépasse
   * `elagage_gain_min_tokens` ET si le fil élagué tient alors mot pour mot dans une session neuve : dans ce cas, pas de
   * résumé du tout (rien n'est perdu, le texte complet reste en base et lisible par lire_fil). Rend null sinon.
   */
  function essayerElagage(thread, cibles, tokens_avant) {
    const R = RC();
    const rs = essayerElagageSession(thread, cibles, tokens_avant);
    if (rs.fait) return rs;
    const items = vue(thread.id);
    const msgs = items.filter(x => x.type === 'message').map(x => x.m);
    let recents = 0, gain = 0, jusqua = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (recents > R.elagage_proteger_tokens && m.role === 'assistant') {
        const avant = tokensDe(m.content), apres = tokensDe(elaguer(String(m.content || ''), m.id));
        if (apres < avant) { gain += avant - apres; jusqua = Math.max(jusqua, m.id); }
      }
      recents += tokensDe(m.content);
    }
    if (!jusqua || gain < R.elagage_gain_min_tokens) return { fait: false, gain };
    const ancien = elagueJusqua(thread.id);
    db.raw.prepare(`UPDATE threads SET elague_jusqua = ? WHERE id = ?`).run(Math.max(jusqua, ancien), thread.id);
    const estime = tokensDe(texteVue(vue(thread.id), { budgetTokens: Infinity })) + 15000;
    if (estime > cibles.budgetVueTokens || estime >= cibles.seuil) {
      db.raw.prepare(`UPDATE threads SET elague_jusqua = ? WHERE id = ?`).run(ancien || null, thread.id);
      return { fait: false, gain, estime };
    }
    oublierSessions(thread.id);
    db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(estime, thread.id);
    const texteEv = `Contexte allégé sans résumé : vieilles sorties retirées (≈ ${Math.round(gain / 1000)} k tokens gagnés), le fil reste mot pour mot`;
    evenement(thread, texteEv, { elagage: { jusqua, gain, tokens_avant, tokens_apres: estime } });
    logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${texteEv}${tokens_avant ? ` : ${Math.round(tokens_avant / 1000)} k → ≈ ${Math.round(estime / 1000)} k tokens` : ''}` });
    emit({ type: 'compaction', thread_id: thread.id, project_id: thread.project_id, etat: 'fini', elagage: true });
    return { fait: true, gain, estime, jusqua };
  }

  // ---------- Coupe-circuit (29/11, comme qwen-code et Hermes) ----------
  const etatCircuit = threadId => db.raw.prepare(`SELECT compaction_echecs, compaction_coupee FROM threads WHERE id = ?`).get(threadId) || {};
  function noterIssue(thread, { ok, raison = '' }) {
    if (ok) { db.raw.prepare(`UPDATE threads SET compaction_echecs = 0, compaction_coupee = NULL WHERE id = ?`).run(thread.id); return; }
    const n = (etatCircuit(thread.id).compaction_echecs || 0) + 1;
    const max = RC().coupe_circuit;
    db.raw.prepare(`UPDATE threads SET compaction_echecs = ? WHERE id = ?`).run(n, thread.id);
    if (max > 0 && n >= max) {
      db.raw.prepare(`UPDATE threads SET compaction_coupee = ? WHERE id = ?`).run(new Date().toISOString(), thread.id);
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte',
        texte: `Compaction automatique arrêtée pour ce fil : ${n} résumés ratés ou inutiles d'affilée (dernier : ${raison}). Le fil continue ; au besoin, la passation de relais prend le relais à la limite du contexte. Un /compact manuel réussi la réactive.` });
    }
  }

  /**
   * Derniers tours gardés MOT POUR MOT hors de la plage résumée (29/11) : mesurés en TOKENS (budgetRecentsTokens, ≈ 28 k
   * sur 1 M), par tours entiers (un message de l’utilisateur et les réponses qui suivent), et au plus la moitié des tours pour
   * que la compaction allège vraiment. Rend l'id du dernier message résumé, ou null (tout est résumé).
   */
  function finPlageResumee(msgs, budgetTokens) {
    const debuts = [];
    for (let i = 1; i < msgs.length; i++) if (msgs[i].role === 'user') debuts.push(i);
    const maxTours = Math.floor((debuts.length + 1) / 2);
    let tours = 0, t = 0, premierGarde = null;
    for (let k = debuts.length - 1; k >= 0 && tours < maxTours; k--) {
      const fin = k + 1 < debuts.length ? debuts[k + 1] : msgs.length;
      let n = 0; for (let i = debuts[k]; i < fin; i++) n += tokensDe(msgs[i].content) + 10;
      if (t + n > budgetTokens) break;
      t += n; tours++; premierGarde = debuts[k];
    }
    return premierGarde == null ? null : msgs[premierGarde - 1].id;
  }

  /**
   * Compaction d'une plage du fil (refaite le 29/11) :
   * - AVANT de compacter, la mémoire du fil est écrite sur disque (chemin absolu, sauf fil incognito) ;
   * - en compaction automatique, manuelle ou passation, les derniers tours restent MOT POUR MOT hors de la plage résumée ;
   * - le texte gardé = résumé (ou fiche) dans son budget + mémoire du fil réinjectée dans le sien : ~80 k tokens au plus
   *   sur un modèle à 1 M, jamais coupé au milieu de la mémoire. La passation suit exactement le même chemin.
   * declencheur : auto | manuel | avant (résumer jusqu'ici) | apres (résumer à partir d'ici) | passation | cli
   */
  function compacter(threadId, { declencheur = 'auto', consigne = null, de = null, a = null, tokens_avant = null, resume = null } = {}) {
    const prec = enCours.get(threadId) || Promise.resolve();
    const auto = declencheur === 'auto';
    const p = prec.catch(() => {}).then(async () => {
      const thread = db.getThread(threadId);
      // Coupe-circuit : compaction automatique arrêtée pour ce fil (3 ratées ou inutiles d'affilée). Rien n'est tenté.
      if (auto && etatCircuit(threadId).compaction_coupee) return null;
      let c = null;
      try { c = await compacterMaintenant(thread); }
      catch (e) { if (auto) noterIssue(thread, { ok: false, raison: `échec : ${String(e.message).slice(0, 160)}` }); throw e; }
      if (c?.elagage) { noterIssue(thread, { ok: true }); return null; }
      const avant = tokens_avant || null, apres = c ? db.getThread(threadId)?.contexte_tokens : null;
      const gainPct = avant && apres != null ? 100 * (avant - apres) / avant : null;
      if (auto && gainPct != null && gainPct < RC().gain_min_pct) noterIssue(thread, { ok: false, raison: `inutile : gain de ${Math.max(0, Math.round(gainPct))} % seulement` });
      else if (c) noterIssue(thread, { ok: true });
      return c;
    });
    async function compacterMaintenant(thread) {
      const msgs = messagesConv(threadId);
      if (!msgs.length) throw new Error('rien à résumer dans ce fil');
      const cibles = ciblesFil(thread);
      // Élagage seul d'abord (compaction automatique du fil entier) : s'il suffit, pas de résumé.
      if (auto && de == null && a == null && !resume) {
        const el = essayerElagage(thread, cibles, tokens_avant);
        if (el.fait) return { elagage: true, ...el };
      }
      let aId = a ?? msgs.at(-1).id;
      if (a == null && de == null && ['auto', 'manuel', 'passation'].includes(declencheur)) aId = finPlageResumee(msgs, cibles.budgetRecentsTokens) ?? aId;
      const deId = de ?? msgs[0].id;
      // Mémoire de la plage résumée (les messages suivants restent mot pour mot ou sont couverts ailleurs).
      const mem = sauvegarderMemoireFil(thread, msgs.filter(m => m.id >= deId && m.id <= aId), actives(threadId), { budgetTokens: cibles.budgetMemoireTokens });
      const items = vue(threadId, { de: deId, a: aId });
      if (!items.length) throw new Error('rien à résumer dans cette partie du fil');
      if (!resume) {
        logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Résumé du contexte en cours (${items.length} élément(s)${mem.fichier ? `, mémoire sauvegardée dans ${mem.fichier}` : ''})…` });
        emit({ type: 'compaction', thread_id: thread.id, project_id: thread.project_id, etat: 'en_cours' });
      }
      const blocs = resume ? null : texteAResumer(items, { maxCar: cibles.grand ? 24000 : 12000 });
      let r0 = resume ? { texte: String(resume).slice(0, cibles.maxResumeCar), modele: null } : await resumerTexte(blocs, { thread, consigne, fiche: declencheur === 'passation', memoireDisque: mem.reinjection, maxResumeCar: cibles.maxResumeCar });
      // Seconde passe « qu'as-tu oublié ? » (petit modèle) sur un résumé écrit par le modèle de résumé.
      let seconde = null;
      if (blocs && declencheur !== 'cli') { seconde = await secondePasse(thread, blocs, r0.texte); r0 = { ...r0, texte: seconde.texte }; }
      // Mémoire du fil réinjectée après le résumé ou la fiche, dans son propre budget (jamais coupée par la fin), puis le
      // message de reprise (fiche du projet, derniers fichiers touchés).
      const reprise = declencheur === 'cli' ? '' : blocReprise(thread);
      const r = { texte: [r0.texte, mem.reinjection ? `---\n${mem.reinjection}` : '', reprise ? `---\n${reprise}` : ''].filter(Boolean).join('\n\n'), modele: r0.modele };
      const ins = db.raw.prepare(`INSERT INTO compactions(thread_id, de_message, a_message, resume, consigne, declencheur, tokens_avant, modele, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(threadId, deId, aId, r.texte, consigne, declencheur, tokens_avant, r.modele, new Date().toISOString());
      const id = Number(ins.lastInsertRowid);
      oublierSessions(threadId);
      // Ancien champ « résumé glissant » (compatibilité) : le dernier résumé qui part du début du fil.
      if (deId <= msgs[0].id) db.raw.prepare(`UPDATE threads SET resume = ?, resume_jusqua = ? WHERE id = ?`).run(r.texte, aId, threadId);
      // Jauge : estimation jusqu'au prochain appel (résumé + messages restants + préfixe système et outils ≈ 15 k).
      const estime = tokensDe(texteVue(vue(threadId), { budgetTokens: cibles.budgetVueTokens })) + 15000;
      db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(estime, threadId);
      const texteEv = declencheur === 'passation' ? `Passation de relais : une nouvelle session repart de la fiche, de la mémoire du fil et des derniers tours` : declencheur === 'cli' ? 'Contexte résumé par Claude Code' : declencheur === 'avant' ? `Contexte résumé jusqu'au message #${aId}` : declencheur === 'apres' ? `Contexte résumé à partir du message #${deId}` : `Contexte résumé ici${consigne ? ` (consigne : ${consigne})` : ''}`;
      const ev = evenement(thread, texteEv, { compaction: { id, declencheur, de: deId, a: aId, tokens_avant, tokens_apres: estime, modele: r.modele, consigne, resume: r.texte } });
      db.raw.prepare(`UPDATE compactions SET message_id = ? WHERE id = ?`).run(ev.id, id);
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${texteEv}${tokens_avant ? ` : ${Math.round(tokens_avant / 1000)} k → ≈ ${Math.round(estime / 1000)} k tokens` : ''}` });
      emit({ type: 'compaction', thread_id: thread.id, project_id: thread.project_id, etat: 'fini', id });
      if (!thread.incognito && declencheur !== 'passation') apresCompaction(thread.project_id);
      return db.raw.prepare(`SELECT * FROM compactions WHERE id = ?`).get(id);
    }
    enCours.set(threadId, p);
    p.finally(() => { if (enCours.get(threadId) === p) enCours.delete(threadId); }).catch(() => {});
    return p;
  }
  /** La prochaine session attend une compaction en cours (sinon elle repartirait de l'ancien contexte). */
  async function attendre(threadId) { const p = enCours.get(threadId); if (p) await p.catch(e => logActivity({ thread_id: threadId, agent: 'jacquard', texte: `Résumé du contexte impossible : ${e.message}`, niveau: 'alerte' })); }

  /**
   * Passation de relais : fiche (écrite par l'agent, ou rédigée par le modèle de résumé), visible dans le fil. Alignée sur
   * la compaction (29/11) : la prochaine session repart de la fiche + la mémoire du fil réinjectée + les derniers tours
   * gardés mot pour mot (avant : fiche de 50 lignes seule).
   */
  async function passation(threadId, { raison = 'manuelle', fiche = null, task_id = null, tokens = null, cout_usd = null } = {}) {
    const thread = db.getThread(threadId);
    const msgs = messagesConv(threadId);
    if (!msgs.length) throw new Error('rien à transmettre dans ce fil');
    const c = await compacter(threadId, { declencheur: 'passation', consigne: `raison : ${raison}`, tokens_avant: tokens, resume: fiche });
    const r = db.raw.prepare(`INSERT INTO passations(thread_id, task_id, raison, fiche, tokens, cout_usd, message_id, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(threadId, task_id, raison, c.resume, tokens, cout_usd, c.message_id, new Date().toISOString());
    // La carte du fil porte aussi le numéro de passation.
    try { const m = db.raw.prepare(`SELECT meta FROM messages WHERE id = ?`).get(c.message_id); const meta = JSON.parse(m.meta || '{}'); meta.passation = { id: Number(r.lastInsertRowid), raison, ecrite_par: fiche ? 'agent' : 'résumé' }; db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), c.message_id); emit({ type: 'message_maj', thread_id: threadId, project_id: thread.project_id, id: c.message_id }); } catch {}
    return { id: Number(r.lastInsertRowid), fiche: c.resume, compaction: c.id };
  }

  /** /rewind : revenir juste après un message. La suite est masquée (archivée), pas supprimée ; annulable. */
  function rewind(threadId, apresId, { fichiers = [] } = {}) {
    const thread = db.getThread(threadId);
    const masques = db.raw.prepare(`SELECT id FROM messages WHERE thread_id = ? AND id > ? AND masque IS NULL`).all(threadId, apresId).map(x => x.id);
    if (!masques.length) throw new Error('rien après ce message : il n\'y a rien à défaire');
    const comps = db.raw.prepare(`SELECT id FROM compactions WHERE thread_id = ? AND actif = 1 AND a_message > ?`).all(threadId, apresId).map(x => x.id);
    const r = db.raw.prepare(`INSERT INTO retours(thread_id, apres_message, nb_masques, fichiers, cree_le) VALUES (?, ?, ?, ?, ?)`)
      .run(threadId, apresId, masques.length, JSON.stringify({ compactions: comps, fichiers }), new Date().toISOString());
    const id = Number(r.lastInsertRowid);
    db.raw.prepare(`UPDATE messages SET masque = ? WHERE thread_id = ? AND id > ? AND masque IS NULL`).run(id, threadId, apresId);
    if (comps.length) db.raw.prepare(`UPDATE compactions SET actif = 0 WHERE id IN (${comps.map(() => '?').join(',')})`).run(...comps);
    oublierSessions(threadId);
    const ev = evenement(thread, `↶ Retour au message #${apresId} : ${masques.length} message(s) archivé(s)${fichiers.length ? `, ${fichiers.length} fichier(s) remis comme avant` : ''}`, { retour: { id, apres: apresId, nb: masques.length, fichiers } });
    db.raw.prepare(`UPDATE retours SET message_id = ? WHERE id = ?`).run(ev.id, id);
    logActivity({ project_id: thread.project_id, thread_id: threadId, agent: 'jacquard', texte: `Retour arrière au message #${apresId} (${masques.length} message(s) archivé(s))` });
    return { id, masques: masques.length, message: ev };
  }
  function annulerRewind(threadId, retourId) {
    const thread = db.getThread(threadId);
    const r = db.raw.prepare(`SELECT * FROM retours WHERE id = ? AND thread_id = ? AND actif = 1`).get(retourId, threadId);
    if (!r) throw new Error('retour arrière introuvable ou déjà annulé');
    const n = db.raw.prepare(`UPDATE messages SET masque = NULL WHERE thread_id = ? AND masque = ?`).run(threadId, retourId).changes;
    let info = {}; try { info = JSON.parse(r.fichiers || '{}'); } catch {}
    if (info.compactions?.length) db.raw.prepare(`UPDATE compactions SET actif = 1 WHERE id IN (${info.compactions.map(() => '?').join(',')})`).run(...info.compactions);
    db.raw.prepare(`UPDATE retours SET actif = 0 WHERE id = ?`).run(retourId);
    oublierSessions(threadId);
    evenement(thread, `↷ Retour arrière annulé : ${n} message(s) rétabli(s)${info.fichiers?.length ? ' (les fichiers remis comme avant ne sont pas refaits)' : ''}`, { retour_annule: retourId });
    return { retablis: n };
  }

  /**
   * Estimation de la taille du contexte d'une session quand le fournisseur ne rend qu'un cumul (Antigravity, Codex) :
   * consignes + vue du fil telle que la session l'a reçue (résumé + messages non résumés, en entier) + sortie et résultats
   * d'outils du tour. ≈ 3,5 caractères par token (français).
   */
  /**
   * Changement de modèle en plein fil (idée T3 Code, 30/11) : dossier de reprise pour le NOUVEAU modèle, tiré du fil lui-même
   * (aucun appel de modèle) : décisions et points suivis, messages de l’utilisateur en entier, fichiers touchés, résumés déjà
   * faits, état du chantier git. Borné en tokens (budgetTokens) : au-delà, les entrées les plus anciennes sortent d'abord
   * (les messages de l’utilisateur restent tant qu'ils tiennent). Les derniers messages mot pour mot sont donnés à part (vue).
   */
  function dossierBascule(thread, { exclure = new Set(), de = null, vers = null, budgetTokens = 12000, etat = '', resumes: avecResumes = true } = {}) {
    const msgs = messagesConv(thread.id).filter(m => !exclure.has(m.id));
    if (!msgs.length) return '';
    // resumes: false (07/12, point 17) : la vue qui suit porte déjà le résumé actif ; le répéter ici le mettait 3 fois dans le contexte.
    const comps = avecResumes ? actives(thread.id).slice(0, 3) : [];
    const resumes = comps.map(c => `${enteteResume(c)}\n${sansMemoire(c.resume)}`).join('\n\n');
    const budgetResumes = Math.min(tokensDe(resumes), Math.round(budgetTokens * 0.35));
    const resumesTxt = resumes ? resumes.slice(0, Math.round(budgetResumes * CAR_PAR_TOKEN)) : '';
    // Même raison : le résumé de la vue contient déjà la mémoire du fil (messages de l’utilisateur, points, décisions, fichiers).
    const { reinjection } = !avecResumes ? { reinjection: "" } : sauvegarderMemoireFil(thread, msgs, [], { budgetTokens: Math.max(1500, budgetTokens - budgetResumes - tokensDe(etat) - 300), ecrire: false });
    const corps = String(reinjection || '').split('\n').filter(l => !l.startsWith(MARQUEUR_MEMOIRE)).join('\n').trim();
    const fichiers = derniersFichiers(thread, 8);
    const nom = x => x ? [x.provider, x.model].filter(Boolean).join(' · ') : null;
    return [
      `### Reprise du fil par un autre modèle${de ? ` (avant : ${nom(de)}${vers ? `, maintenant : ${nom(vers)}` : ''})` : ''}`,
      `Ce fil a été mené jusqu'ici par ${de ? nom(de) : 'un autre modèle'}. Voici, tiré du fil lui-même, ce qu'il faut savoir pour continuer sans rien perdre : décisions, demandes de l’utilisateur, fichiers, état. Les derniers messages suivent mot pour mot. Ne refais pas ce qui est fait ; relis un fichier avant d'affirmer son état.`,
      resumesTxt ? `#### Résumés déjà faits de ce fil\n${resumesTxt}` : '',
      corps,
      fichiers.length && !/#### Fichiers touchés/.test(corps) ? `#### Derniers fichiers touchés\n${fichiers.map(f => `- \`${f}\``).join('\n')}` : '',
      etat ? `#### État actuel\n${etat}` : '',
    ].filter(Boolean).join('\n\n');
  }

  function estimerContexte(threadId, { systemPrompt = '', sortie = '', outils = [] } = {}) {
    const vueTxt = texteVue(vue(threadId), { budgetTokens: Infinity });
    const outilsTxt = (outils || []).reduce((n, t) => n + String(t?.result || '').length + JSON.stringify(t?.input || '').length, 0);
    return tokensDe(String(systemPrompt || '')) + tokensDe(vueTxt) + tokensDe(String(sortie || '')) + Math.ceil(outilsTxt / CAR_PAR_TOKEN);
  }

  /** Jauge et historique du contexte d'un fil. */
  function etat(threadId) {
    const t = db.getThread(threadId);
    const c = ciblesFil(t);
    return {
      tokens: t?.contexte_tokens ?? null,
      seuil: c.seuil,
      passation: c.passation,
      fenetre: c.fenetre,
      fenetre_source: c.source,
      en_cours: enCours.has(threadId),
      compaction_echecs: t?.compaction_echecs || 0,
      compaction_coupee: t?.compaction_coupee || null,
      compactions: db.raw.prepare(`SELECT id, de_message, a_message, declencheur, consigne, tokens_avant, modele, actif, message_id, cree_le, resume FROM compactions WHERE thread_id = ? ORDER BY id DESC LIMIT 30`).all(threadId),
      passations: db.raw.prepare(`SELECT id, raison, fiche, tokens, cout_usd, message_id, cree_le FROM passations WHERE thread_id = ? ORDER BY id DESC LIMIT 20`).all(threadId),
      retours: db.raw.prepare(`SELECT id, apres_message, nb_masques, actif, cree_le FROM retours WHERE thread_id = ? ORDER BY id DESC LIMIT 20`).all(threadId),
    };
  }

  return { vue, texteVue, texteAResumer, estimerContexte, fenetre, noterFenetre, ciblesFil, resumerTexte, compacter, attendre, passation, rewind, annulerRewind, etat, evenement, oublierSessions, enCours, sauvegarderMemoireFil, cheminMemoireFil, secondePasse, essayerElagage, essayerElagageSession, elaguerAFroid, blocReprise, derniersFichiers, dossierBascule };
}
