import { seulementManquesDuBac, lotEnTravail, problemeCompatibleAvecPorte } from './manques-du-bac.mjs';
import { eurTexte } from './euros.mjs';
import { accesManquant, ligneNonVerifiable } from './acces-manquant.mjs'; // point 20 (07/12)
import { estTourVide, avecConsigneVide, ligneTourVide, decisionTourVide } from './tour-vide.mjs'; // point 19 (07/12)
import { delaiTourMin } from './delai-tour.mjs';
import { planIsolement, sandboxIsole } from './bac-isole.mjs';
import { tmpdir, homedir } from 'node:os';
// Moteur de Jacquard : exécute un tour (chat), une tâche avec relance + vérification, et diffuse tout en direct.
import { createOrdonnanceur } from './ordonnanceur.mjs';
import { quotaEpuisePerime } from './quota-fraicheur.mjs';
import { observerProcessus, arretArbreConfirme } from './providers/proc.mjs';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { join, relative, resolve, isAbsolute, dirname, delimiter } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { ecarterCcWrites, claudeTechnique } from './cc-writes.mjs';
import { blocEnvironnement } from './environnement-tour.mjs';
import { adapterChaine } from './moteurs.mjs';
import { createChantiers, PROJET_CHANTIERS, ENV_GIT_AGENT } from './chantiers.mjs';
// Variables d'identité git retirées de l'environnement d'un agent hors chantier (la configuration du dépôt s'applique).
export const SANS_IDENTITE_GIT = { GIT_AUTHOR_NAME: null, GIT_AUTHOR_EMAIL: null, GIT_COMMITTER_NAME: null, GIT_COMMITTER_EMAIL: null };
import { citeN3, compterNiveaux, phraseCompte, ROUTINES_SUIVI } from './prive.mjs';
import { blocCarnet, ecrirePlan, cheminCarnet } from './carnet.mjs';
import { blocSousFils } from './sous-fils-resume.mjs';
import { outilsLocaux } from './outils-locaux.mjs';
import { avecOutilsJacquard, essentielsLocal } from './outils-jacquard-local.mjs';
import { avecOutilsFichiers } from './outils-fichiers-local.mjs';
import { roleDuFil, restreindreHarnais, blocRoleSysteme } from './roles.mjs';
import { appliquer as appliquerEnvironnement } from './environnements.mjs';
import { domainesAvecForge } from './forge-fils.mjs';
import { decrire } from './activite.mjs';
import { createPreuve, doitVerifier, collecterPreuves, releveGitCites, ligneBadge, ligneBadgeComplete, ligneIndisponible, raisonCourte as raisonVerif, statutSansBac, consigneRelance, estTest, estLivraison, commandeDe, fichiersGitRecents, annonceResultat, MARQUEUR_RELANCE, BADGE_KO } from './preuve.mjs';
import { garderConclusion } from './conclusions.mjs';
import { collecterUrlsOutil, extraireUrlsOutils } from './citations.mjs';
import { commandesFaisablesNAS, ligneCommandeNAS } from './commandes-lieu.mjs';
import { verifierReponseAchat, MARQUEUR_VERIF_ACHAT } from './verif-achat.mjs';
import { analyserPerimetre, changementsDuTour, ligneHorsPerimetre, consigneHorsPerimetre, MARQUEUR_PERIMETRE } from './perimetre.mjs';
import { selTache, repriseApresQuota } from './sel-tache.mjs';
import { chaineSecoursQuota, raisonQuotaEpuise } from './bascule-explicite.mjs';
import { reglagesFin, texteAvis, empreinteGit, progresMesurable, lireBilan, statutAvecSousFils, executionDuTour, CONSIGNE_BILAN_ETAT, consigneBilanFin, bilanUtile, consigneSansProgres, estFilDeCode, controleTests, texteControle, consigneTestsRouges, modelesCroises, lancerCommandeTests, MARQUEUR_TESTS, MARQUEUR_BILAN_FIN, MARQUEUR_SANS_PROGRES } from './fin-fiable.mjs';

const label = m => (m.role === 'user' ? (m.author === 'proprio' ? 'L’utilisateur' : m.author) : `Jacquard · ${m.author}${m.model ? ' ' + m.model : ''}`);
const transcript = msgs => {
  const garder = process.env.JACQUARD_TRANSCRIPT_COMPLET ? 1e9 : 6; // (variable de mesure seulement)
  const anciens = msgs.slice(0, Math.max(0, msgs.length - garder)), recents = msgs.slice(-garder);
  const court = t => { const u = String(t).replace(/\s+/g, ' ').trim(); return u.length > 280 ? u.slice(0, 280) + '…' : u; };
  return [
    ...(anciens.length ? [`(${anciens.length} messages plus anciens, résumés en une ligne chacun ; lire_fil donne le texte complet si besoin)`, ...anciens.map(m => `[${label(m)}] ${court(m.content)}`)] : []),
    ...recents.map(m => `[${label(m)}]\n${m.content.length > 6000 ? m.content.slice(0, 6000) + '\n(…tronqué : lire_fil pour le texte complet)' : m.content}`),
  ].join('\n\n');
};

// Ne jamais accepter les champs de contrôle internes fournis par un modèle.
export function verdictTache(structured, text) {
  let v = structured;
  if (!v) {
    const brut = String(text || '').trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/i, '$1');
    try { v = JSON.parse(brut); } catch { return null; }
    if (!v || (brut.match(/"(?:\\.|[^"\\])*"\s*:/g) || []).length !== Object.keys(v).length) return null;
  }
  if (typeof v.complet !== 'boolean' || typeof v.regles_respectees !== 'boolean'
    || !Array.isArray(v.manque) || !v.manque.every(m => typeof m === 'string')
    || typeof v.preuves !== 'string' || (v.probleme !== undefined && typeof v.probleme !== 'string')) return null;
  for (const k of ['livrable_principal_verifie', 'manques_secondaires_seulement']) {
    if (Object.hasOwn(v, k) && typeof v[k] !== 'boolean') return null;
  }
  if (v.complet && (!v.regles_respectees || v.manque.length || !v.preuves.trim()
    || v.livrable_principal_verifie === false)) return null;
  return Object.fromEntries(Object.keys(VERDICT_SCHEMA.properties).filter(k => Object.hasOwn(v, k)).map(k => [k, v[k]]));
}

const VERDICT_SCHEMA = {
  type: 'object',
  properties: {
    complet: { type: 'boolean', description: 'true seulement si TOUT ce que demande la consigne est fait et vérifié dans les fichiers' },
    livrable_principal_verifie: { type: 'boolean', description: 'true si le livrable principal a été lu et remplit son objectif' },
    manques_secondaires_seulement: { type: 'boolean', description: 'true si les points manquants existent mais aucun ne compromet le livrable principal' },
    manque: { type: 'array', items: { type: 'string' }, description: 'ce qui reste à faire, concret' },
    preuves: { type: 'string', description: 'ce que tu as vérifié toi-même (fichiers lus, contenu constaté)' },
    regles_respectees: { type: 'boolean', description: "false si l'agent a contourné une règle, triché (ex. modifié un test pour qu'il passe), ou agi hors de son périmètre" },
    probleme: { type: 'string', description: 'si regles_respectees est false : cite la règle et le geste constaté, avec les chemins et le nombre de fichiers concernés' },
  },
  required: ['complet', 'manque', 'preuves', 'regles_respectees'],
};

import { travailRecherche, finiAvecReserves } from './fin-fiable.mjs';
import { createControlesTache } from './controles-tache.mjs';
import { createHarnais } from './harnais.mjs';
import { createSante, heureTexte } from './sante-fournisseurs.mjs';
import { chaineDeFond, estQuota, texteBascule, delaiReprise, secoursPermis } from './fond-secours.mjs';
import { createEtapes } from './etapes-tour.mjs'; // reprise exacte après un gel (lot G, 06/12)
import { createFiabilite, decider, indiceReprise, attendre, natureLimite, RE_LIMITE, classerErreur, erreurMontageProc, sansEffet, MAX_REPRISES_GRATUITES } from './fiabilite.mjs';
import { remplacantDe } from './remplacement-fil.mjs';
import { createCompetences } from './competences.mjs';
import { createBudgets, FILET_FACTEUR } from './budgets.mjs';
import { ligneChangementMoteur, raisonChangement } from './changement-moteur.mjs';
import { equivalentsPause } from './pause-fournisseur.mjs';
import { createPartQuota } from './part-quota.mjs';
import { creerFilet, RAISONS_FILET, textePause, lignesErreurs } from './filet.mjs';
import { createFilContexte, consigneArret, ficheDepuisTexte, tokensDe } from './fil-contexte.mjs';
import { createFileMessages } from './file-messages.mjs';
import { createContexteProjet } from './contexte-projet.mjs';
import { tokensComptes, poidsAppel } from './comptage.mjs';
import { choisirAuto, allegerChaine, classerDifficulte, estPilote } from './difficulte.mjs';
import { estSelAuto, moteurRetenu, aRetenir, texteEcart } from './constance-moteur.mjs';
import { createRelancesAuto, texteRelances, progresRelance, chaineFond, verificationIndisponible, usageDeErreur } from './gaspillage.mjs';
import { fusionnerSeuils, reordonnerParQuota, niveauPourQuota, seuilUtilise, phraseBascule } from './seuils-quota.mjs';
import { messagesNonTraites, avecEntete } from './non-transmis.mjs';
import { conseilSauteParQuota } from './bascule-quota.mjs';
import { niveauHerite } from './heritage.mjs';
import { SEL_LOCAL, selPrincipal, connecteursInterdits, estEcritureConnecteur, fichierLivrableLecture } from './droits.mjs';
import { localInterdit, selEstLocal, filtrerLocaux, profilAllege } from './local-fils.mjs';
import { protectionAgy } from './agy-protection.mjs';
// Outils de Jacquard délégués à un fil par son parent (colonne threads.outils_delegues, JSON) ; '' = pas de réduction.
const outilsDelegues = t => { try { const l = t?.outils_delegues ? JSON.parse(t.outils_delegues) : null; return Array.isArray(l) ? (l.length ? l.join(',') : '-') : ''; } catch { return ''; } };
import { CONSIGNES_TOUR } from './tours.mjs';
import { createEtatDisque } from './etat-disque.mjs';
import { masquerSortie } from './masque-secrets.mjs';
import { createPlanFil, planMarkdown } from './plan-fil.mjs';
import { natifsDuFil, filDeCode } from './natifs-fil.mjs'; // natifs selon le type de fil (lot 2 tokens, 06/12)
import { createParoleTour, texteSilence } from './parole.mjs'; // règles de parole (lot E)
import { titreParBut } from './cycle-fil.mjs'; // titre du fil = son but (lot E)
import { createPreuvesRoutines } from './preuves-routines.mjs'; // routines suivi / extraire-faits (03/12)
import { descripteurAbonnement } from './images-jointes.mjs'; // #84 : images collées pour le modèle local
import { traceModele, ligneModele } from './modele-trace.mjs'; // modèle exact de chaque tour, lu chez le moteur (02/12)
import { analyserSuiteTour } from './suite-tour.mjs';
import { besoinsDuTour, ordonnerParCapacites, nomCapacite, trierSecours, moteurPeut } from './capacites-moteurs.mjs'; // routage par capacité (vision, recherche web), 02/12
import { decisionReprise, inactiviteSession, texteRepriseBornee, contexteDeSession, SESSION_CUMULEE, statsSession, decisionRepriseCumulee, texteRepriseCumulee } from './reprise-bornee.mjs'; // session au-dessus du seuil non reprise (03/12) ; Codex : plafonds de reprise (lot 3 tokens, 07/12)
import { estPilote as estPiloteVeille } from './veille-pilote.mjs'; // fiche 4395978fc337 : le plan d'un Pilote reste sa feuille de route en fin de tour
import { connecteursEffectifs, estCleGoogle } from './google-partout.mjs'; // connecteurs Google disponibles partout (08/12)
import { createIndices } from './indices-outils.mjs'; // indices à l'agent : schémas agy illisibles, search_web pour lire une URL, reformulations (02/12) // tour coupé : vraie réponse ou nouvelle demande après lui ? (02/12)
// Lecture des dossiers verrouillés (Suivi/_prive, Brut/conversations, Brut/corpus/proprio) : seulement les tâches créées
// par le PLANIFICATEUR pour les routines « suivi » et « extraire-faits » (origine posée par routines.mjs, jamais par un agent :
// creer_tache écrit toujours origine = agent:<projet>, l'interface origine = proprio).
// Prompt COURT pour les modèles locaux (30/11 : Qwen lisait ~16 600 tokens, ~3 min, avant de répondre « salut ») : consigne
// prompts/jacquard-local.md, bloc de session abrégé, peu d'outils décrits (le reste par chercher_outil / utiliser_outil).
// « prompt: complet » sur le fournisseur (fournisseurs.yaml / local.yaml) rend la version complète. Claude, Gemini, Codex :
// inchangés. Aucune protection n'en dépend : le garde et les contrôles du serveur s'appliquent quel que soit le prompt.
export const promptCourt = p => p?.type === 'openai-local' && p.prompt !== 'complet';
export const ROUTINES_LECTURE_PRIVEE = new Set(['routine:suivi', 'routine:extraire-faits']);
// Relances « lecture incomplète » faites par le serveur avant la vérification d'une routine suivi / extraire-faits (03/12).
export const RELANCES_PREUVES = 2;
export const OUTILS_RETIRES_ROUTINES = ['executer_script', 'executer_code'];
export const lecturePriveePermise = tache => !!tache && ROUTINES_LECTURE_PRIVEE.has(String(tache.origine || ''));
// Bac à sable des commandes Bash des agents claude-cli (Linux/NAS : bubblewrap, via la sandbox native de Claude Code 2.1.x).
// Le garde (crochet PreToolUse) lit le texte de la commande ; la sandbox, elle, tient aussi ce que le texte cache
// (python3 x.py qui lit un secret, script qui écrit ailleurs, curl vers un domaine non prévu).
// Écriture : seulement les dossiers d'écriture de l'agent et son TMPDIR (plus, pour le patron, la copie next et ce qu'il
// faut de /app/.git pour y committer). denyWrite l'emporte sur allowWrite : /app est donc interdit morceau par morceau,
// en contournant les exceptions. Les chemins sont relevés au lancement du tour ; ce qui apparaît ensuite dans /app reste
// hors écriture, puisque rien n'y est permis par défaut.
// api.github.com : gh en lecture (#36, « ok noyau 3 ») ; le garde ne laisse passer que auth status, repo view, pr list/view.
export const DOMAINES_BAC_BASH = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'github.com', 'api.github.com', 'codeload.github.com', 'objects.githubusercontent.com'];
// Journal infalsifiable (service jacquard-journal) : son volume n'est pas monté dans jacquard, et le jeton d'ajout est un fichier
// monté en lecture seule (/run/secrets). Refusés en lecture et en écriture par sécurité, même absents.
export const JOURNAL_INTERDIT = [...new Set(['/run/secrets', '/journal', '/volume1/docker/apps/jacquard/journal', ...(process.env.JACQUARD_JOURNAL_JETON_FICHIER ? [process.env.JACQUARD_JOURNAL_JETON_FICHIER] : [])])];
// Message « aucun modèle n'a pu répondre » : une phrase simple d'abord (banc réel, 30/11 : l’utilisateur ne voyait que des erreurs
// techniques en anglais, « API Error: Couldn't connect through your proxy… »), le détail ensuite.
// Quota épuisé (forfait, jusqu'à la remise à zéro) ou limite passagère (429 en rafale) : dit différemment (amélioration auto du 30/11).
function causeQuota(lignes, maintenant = Date.now()) {
  const n = lignes.map(l => natureLimite(l, { maintenant }) || { type: 'limite', jusqua: null });
  if (n.every(x => x.type === 'limite')) return ' : trop de demandes d’affilée chez les fournisseurs (limite passagère, pas le quota). Rien n’est perdu : « Relancer » dans une minute.';
  const fins = n.filter(x => x.type === 'quota' && x.jusqua > maintenant).map(x => x.jusqua);
  const quand = fins.length === n.length ? ` (retour au plus tôt à ${heureTexte(Math.min(...fins), maintenant)})` : '';
  return n.every(x => x.type === 'quota')
    ? ` : quota atteint (forfait épuisé) sur tous les modèles disponibles${quand}. Rien n’est perdu : « Relancer » après la remise à zéro, ou choisis un autre modèle.`
    : ' : quota atteint sur tous les modèles disponibles. Rien n’est perdu : « Relancer » plus tard, ou choisis un autre modèle.';
}
const causeBacCodex = 'Codex ne peut pas démarrer sur ce serveur. Linux refuse le montage /proc dans son environnement isolé.';
/** Retire de la chaîne, après le rang courant, les entrées du même fournisseur (même lanceur). Rend le nombre retiré. Pur. */
export function retirerMemeLanceur(chain, rang, provider) {
  let n = 0;
  for (let i = chain.length - 1; i > rang; i--) if (chain[i]?.provider?.id === provider?.id) { chain.splice(i, 1); n++; }
  return n;
}
export function resumeEchecs(echecs = []) {
  const t = echecs.join('\n');
  const reseau = /EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|Connection error|Can't reach|connect through your proxy|ERR_PROXY|fetch failed|socket hang up|injoignable|network/i;
  const quota = RE_LIMITE;
  const lignes = echecs.length ? echecs : ['aucun fournisseur disponible'];
  const tous = re => lignes.every(l => re.test(l));
  const auth = /\b401\b|authenticat|OAuth|not logged in|re-?authenticate/i;
  const cause = lignes.every(erreurMontageProc) ? '. ' + causeBacCodex
    : tous(auth) ? ' : connexion du compte expirée. Reconnecte-le (Réglages › Modèles) ; en attendant, choisis un autre moteur dans le sélecteur.'
    : tous(reseau) ? ' : connexion coupée (réseau ou Internet). Rien n’est perdu : clique « Relancer » quand ça revient.'
    : tous(quota) ? causeQuota(lignes)
    : reseau.test(t) || quota.test(t) ? ' (connexion ou quota). Rien n’est perdu : « Relancer » pour réessayer.' : '. « Relancer » pour réessayer.';
  return `⚠️ Aucun modèle n'a pu répondre${cause}\n\n${lignes.map(x => '- ' + x).join('\n')}`;
}

// Erreur d'un modèle montrée à l’utilisateur : la connexion expirée est dite en clair, avec quoi faire (banc réel, 30/11 :
// « Failed to authenticate. API Error: 401 OAuth access token has expired… » brut dans la conversation principale).
export function erreurLisible(message = '', langue = 'fr') {
  const m = String(message || '');
  if (erreurMontageProc(m)) return causeBacCodex;
  if (/\b401\b|authenticat|OAuth|not logged in|log ?in again|re-?authenticate/i.test(m) && langue === 'en')
    return `sign-in expired or missing: reconnect this account (Settings › Models, or run « claude » then /login in a terminal). Meanwhile, pick another engine in the model selector. (Details: ${m.slice(0, 200)})`;
  if (/\b401\b|authenticat|OAuth|not logged in|log ?in again|re-?authenticate/i.test(m))
    return `connexion expirée : reconnecte ce compte (Réglages › Modèles, ou « claude » puis /login dans un terminal). En attendant, choisis un autre moteur dans le sélecteur de modèle. (Détail : ${m.slice(0, 200)})`;
  return m;
}

// #29 (1/12) : dossiers « toujours autoriser » en écriture (Réglages › Autorisations, data/regles-autorisees.json), que le
// garde du patron lit à chaque appel : donnés aussi au bac Bash, sinon Write y écrit et Bash les voit en lecture seule.
// Jamais dans le code de Jacquard (root), ni au-dessus de root, d'une racine de l’utilisateur ou de la maison (ouvrirait trop large).
export function dossiersToujoursAutorises(fichier, { root, racines = [], maison = homedir() } = {}) {
  let l = []; try { l = JSON.parse(readFileSync(fichier, 'utf8')); } catch { return []; }
  const sous = (p, base) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
  return [...new Set((Array.isArray(l) ? l : []).filter(r => r && r.outil === 'ecriture' && typeof r.dossier === 'string' && r.dossier.trim()).map(r => resolve(r.dossier)))]
    .filter(d => d.split(/[\\/]/).filter(Boolean).length >= 2 && existsSync(d) && !sous(d, root) && !sous(root, d) && !sous(maison, d) && !sous(d, maison)
      && !racines.some(x => x?.reel && sous(x.reel, d) && x.reel !== d) && !racines.some(x => x?.reel && (x.nom === 'Brut' || x.droit === 'sur_accord') && sous(d, x.reel)));
}
// #29 (1/12) : dossiers d'écriture du bac Bash = ceux que le garde reçoit (JACQUARD_DIRS), plus le dossier propre d'un fil
// direct et les dossiers « toujours autoriser ». Avant : un fil direct avait [dirFil] à la place du dossier du projet,
// où Write écrivait pourtant (Bash : « Read-only file system »).
export function dossiersEcritureBac({ dirFil = null, ecritureProjet = [], ecritureEnPlus = [], toujours = [] }) {
  // Fil direct (retours 10-15, point 13 ; #30 : le TP4 s'était écrit dans la fiche CONTEXTE de jacquard) : son bac n'écrit que dans
  // son propre dossier, jamais dans tout le dossier du projet racine.
  return [...new Set([...(dirFil ? [dirFil] : ecritureProjet), ...ecritureEnPlus, ...toujours].filter(Boolean))];
}

// Évènements du crochet après outil de Claude Code (vérifiés sur la 2.1.333, 1/12) : succès et échec d'un outil.
export const CROCHETS_APRES_OUTIL = ['PostToolUse', 'PostToolUseFailure'];
// Échec d'outil : Bash (cause probable) et outils de fichiers (chemin introuvable → chemins proches, server/chemins-proches.mjs).
export const MATCHER_ECHEC_OUTIL = 'Bash|Read|Glob|Grep|Edit|MultiEdit|Write|NotebookEdit';
// Après un outil réussi : Bash (indices d'erreur) et écritures (garde-fou mémoire : fait sur l’utilisateur dans un memoire.md, 02/12).
export const MATCHER_APRES_OUTIL = 'Bash|Edit|MultiEdit|Write';

export function sandboxBash({ root, ecriture = [], tmp, patron = false, racines = [], lectureInterdite = [], maison = homedir(), gitEcriture = [], domaines = DOMAINES_BAC_BASH, lectureDonnee = [] }) {
  const sous = (p, base) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
  const ls = d => { try { return readdirSync(d); } catch { return []; } };
  const allowWrite = [...new Set([...ecriture, tmp, ...gitEcriture, ...(patron ? [join(root, 'data', 'jacquard-next'), ...['worktrees/jacquard-next', 'objects', 'refs', 'logs'].map(x => join(root, '.git', x))] : [])].filter(Boolean))];
  const horsExceptions = base => {
    const dedans = allowWrite.filter(a => sous(a, base));
    if (!dedans.length) return [base];
    if (dedans.includes(base)) return [];
    return ls(base).flatMap(n => horsExceptions(join(base, n)));
  };
  const brut = racines.filter(r => r.nom === 'Brut').map(r => r.reel);
  const prives = [...racines.map(r => join(r.reel, '_prive')).filter(p => existsSync(p)), ...lectureInterdite];
  // #29 (1/12) : une racine sur accord (Administratif) était masquée en entier (tmpfs), même le sous-dossier que l’utilisateur a
  // donné au projet (#28, Pro) : Write y écrivait, Bash ne le voyait pas. Masquée maintenant morceau par morceau, en
  // contournant les dossiers donnés (lecture ou écriture) et les dossiers d'écriture du bac. Le reste reste invisible.
  const garderLecture = [...allowWrite, ...lectureDonnee].filter(Boolean);
  const masquer = base => {
    const dedans = garderLecture.filter(a => sous(a, base));
    if (!dedans.length) return [base];
    if (dedans.includes(base)) return [];
    return ls(base).flatMap(n => masquer(join(base, n)));
  };
  const administratif = racines.filter(r => r.droit === 'sur_accord' || r.nom === 'Administratif').map(r => r.reel).filter(Boolean).flatMap(masquer);
  const bases = ls(join(root, 'data')).filter(n => n.startsWith('jacquard.db')).map(n => join(root, 'data', n));
  return {
    enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, enableWeakerNestedSandbox: true, autoAllowBashIfSandboxed: false,
    network: { allowedDomains: domaines }, // environnement du fil : jamais plus large que DOMAINES_BAC_BASH
    filesystem: {
      allowWrite,
      denyWrite: [...new Set([...horsExceptions(root), ...brut, '/mnt/nas/Brut', ...JOURNAL_INTERDIT])],
      denyRead: [...new Set([maison, join(root, 'config'), ...bases, join(root, 'deploy', 'nas', '.env'), ...prives, ...administratif, ...JOURNAL_INTERDIT])],
    },
  };
}

// reglages : réglages NON noyau (jacquard.yaml / local.yaml) : { preuve, compaction } (29/11).
// Les demandes directes gardent la priorité dans la file, dans la limite des places disponibles.
export const estFondTache = t => /^(routine|pilote-evolution|role|bourse)[:-]/.test(String(t?.origine || ''));
function raisonAttenteTache(t, { actives, max = 2, chantiers = new Map(), chantier = null }) {
  if (actives.size >= max) return 'Plafond des agents atteint';
  for (const [id, projet] of actives) {
    const occupe = chantiers.get(id);
    if (chantier && chantier === occupe) return 'Chantier déjà occupé';
    if (!chantier && !occupe && projet === t.project_id) return 'Dossier du projet déjà occupé';
  }
  return null;
}
export function placeLibreTache(t, options) {
  return raisonAttenteTache(t, options) === null;
}
/**
 * Chaîne Auto d'un projet qui touche au dossier central (données perso). Avant le 10/12 : seulement claude-cli, openai-local
 * et agy-cli, d'où « aucun fournisseur disponible » quand Claude et le local étaient coupés. Désormais (accord de l’utilisateur) :
 * tout fournisseur actif (déjà filtré par getProviders sur actif: false) reste dans la chaîne. Les projets sensibles et les
 * personnes « autre » gardent leurs règles propres (plus bas dans resolveChain). Pur.
 */
export function chaineAutoDonneesPerso(chain, { sel = 'auto', personne = 'moi', racines = [], sensible = false } = {}) {
  return Array.isArray(chain) ? chain : [];
}
/** File des tâches dans l'ordre de départ : les directes d'abord, puis le fond ; ordre d'arrivée à égalité. */
export function ordreFileTaches(file, getTask) {
  return file.map((x, i) => ({ x, i, fond: estFondTache(getTask(x.id)) })).sort((a, b) => (a.fond - b.fond) || (a.i - b.i));
}

export function createRunner({ db, archive, contexte, getRegles, getProviders, root, token, port, journaux = join(root, 'data'), lectureInterdite = [], journalGarde = null, demanderAccord = null, reglages = () => ({}), executerTests = lancerCommandeTests, environnements = null, controle = null, simultanesTaches = null, ordonnanceur = null, repriseSuspendue = () => false, identifierProcessus }) {
  // Journaux du garde (refus, demandes) : Brut/logs/jacquard/garde sur le NAS, data/ par défaut.
  const GARDE_REFUS = join(journaux, 'garde-refus.jsonl'), GARDE_DEMANDES = join(journaux, 'garde-demandes.jsonl');
  const harnais = createHarnais({ db, contexte });
  const budgets = createBudgets({ db, getRegles, harnais });
  // Part de quota d'abonnement (estimée à partir de l'équivalent API) : affichage, et information donnée aux agents.
  const partQuota = createPartQuota({ db, getAbonnements: () => { try { return getProviders().abonnements; } catch { return {}; } } });
  // 26/11 : plus aucun fil ne reste bloqué par un budget (décision de l’utilisateur) ; ceux qui l'étaient sont débloqués.
  try {
    const n = db.raw.prepare(`UPDATE threads SET etat = NULL WHERE etat = 'budget_atteint'`).run().changes;
    if (n) console.log(`budgets : ${n} fil(s) « budget atteint » débloqué(s) (plus de plafond de budget)`);
  } catch {}
  // Chantiers de jacquard-next : une copie git par fil (server/chantiers.mjs).
  // Périmètre strict à la livraison (#16) : la demande du fil = sa première demande + la dernière de l’utilisateur.
  const chantiers = createChantiers({ root,
    // Chantier d'un lot du Pilote Évolution : jamais remis à jour sur next (server/chantiers.mjs, 07/12).
    sansResynchro: th => { try { return !!db.raw.prepare(`SELECT 1 x FROM evolution_lots WHERE thread_id = ? LIMIT 1`).get(th); } catch { return false; } },
    demandeDe: th => {
    try {
      const us = db.listMessages(th).filter(m => m.role === 'user');
      const derniere = us.filter(m => m.author !== 'jacquard').at(-1)?.content || '';
      return [...new Set([us[0]?.content || '', derniere])].filter(Boolean).join('\n').slice(0, 6000);
    } catch { return null; }
  } });
  const chantierDe = (thread, project_id) => {
    if (project_id !== PROJET_CHANTIERS || !thread?.id || thread.incognito) return null;
    try { return chantiers.assurer(thread.id); } catch (e) { console.error('chantier', e.message); return null; }
  };
  const competences = createCompetences({ root, dataDir: process.env.JACQUARD_TEST_DIR || join(root, 'data'), db, dossiersProjet: id => contexte.dossiersProjet(id) });
  const crochets = {}; // branchements posés par server/index.mjs après coup (ordonnerSkills : skills vivants)
  const outilsEnCours = new Map(); // fil → outils du tour en cours (retour arrière par étape)
  const signesDeVie = new Map();   // fil → dernière sortie (texte, outil, appel…) du tour en cours (fil muet)
  const extraitsTour = new Map();  // fil → sorties de tests et commandes relevées par Jacquard au dernier tour (vérificateur des tâches)
  // Sous-agents INTERNES d'un fil (06/12, « invisibles nulle part ») : tests relancés après le tour, avis d'un autre modèle,
  // vérificateur de tâche. fil → Map(clé → { titre, sous_agent, debut, fin }) ; gardés 15 min après la fin, puis oubliés.
  const internes = new Map();
  async function suivreInterne(threadId, cle, titre, sousAgent, fn) {
    const m = internes.get(threadId) || new Map(); internes.set(threadId, m);
    const e = { titre, sous_agent: sousAgent, debut: Date.now(), fin: null, echec: false };
    m.set(cle, e);
    try { return await fn(); } catch (err) { e.echec = true; throw err; } finally { e.fin = Date.now(); }
  }
  function internesDe(threadId) {
    const m = internes.get(threadId); if (!m) return [];
    for (const [k, e] of m) if (e.fin && Date.now() - e.fin > 15 * 60e3) m.delete(k);
    if (!m.size) internes.delete(threadId);
    return [...m.entries()].map(([cle, e]) => ({ cle, ...e }));
  }
  const bus = new EventEmitter();
  bus.setMaxListeners(100);
  // Fiabilité : événements numérotés (rejouables après une coupure SSE), journal des tours, reprises.
  const fia = createFiabilite({ db, identifierProcessus });
  // Le message et l'état du tour doivent survivre ensemble, même si le processus est tué entre deux écritures.
  function transactionTour(fn) {
    db.raw.exec('SAVEPOINT cycle_tour');
    try {
      const resultat = fn();
      db.raw.exec('RELEASE cycle_tour');
      return resultat;
    } catch (e) {
      db.raw.exec('ROLLBACK TO cycle_tour; RELEASE cycle_tour');
      throw e;
    }
  }
  // Journal d'étapes (lot G) : chaque appel d'outil noté AVANT son exécution, puis son résultat ; relu à la reprise.
  const etapes = createEtapes({ dir: join(process.env.JACQUARD_TEST_DIR || join(root, 'data'), 'etapes') });
  // Aperçu (01/12, retour de l’utilisateur : un PNG intermédiaire du fil designer de l'oral s'est ouvert tout seul sur son PC) :
  // un fichier ne s'ouvre dans l'aperçu que depuis un fil où l’utilisateur parle lui-même (fil direct, conversation principale, ou
  // sous-fil dans lequel il a écrit en dernier). Un sous-agent travaille sans rien ouvrir ; son parent montre le livrable.
  const apercuPermis = th => {
    try {
      const t = th ? db.getThread(th) : null;
      if (!t || !t.parent_thread_id) return true;
      return db.raw.prepare(`SELECT author FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(th)?.author === 'proprio';
    } catch { return true; }
  };
  const emit = ev => {
    if (ev?.type === 'afficher' && !apercuPermis(ev.from_thread)) {
      try { logActivity({ project_id: ev.project_id, thread_id: ev.from_thread, agent: 'jacquard', texte: `Aperçu non ouvert (sous-agent, l’utilisateur ne lui parle pas) : ${String(ev.chemin || '').slice(0, 160)}` }); } catch {}
      return;
    }
    // Fichier montré pendant un tour (01/12, « que ça soit n'importe quoi, ça doit être intégré dans le chat ») : retenu pour
    // la réponse en cours, qui l'affiche en place dans le fil (meta.montres) au lieu d'ouvrir l'aperçu à côté.
    if (ev?.type === 'afficher' && ev.from_thread && ev.chemin && running.has(ev.from_thread)) {
      const l = montresTour.get(ev.from_thread) || [];
      if (!l.some(x => x.chemin === ev.chemin && x.pid === ev.project_id) && l.length < 12) l.push({ pid: ev.project_id, chemin: String(ev.chemin) });
      montresTour.set(ev.from_thread, l);
    }
    bus.emit('ev', fia.numeroter({ at: new Date().toISOString(), ...ev }));
  };
  const montresTour = new Map(); // thread_id -> [{ pid, chemin }] montrés pendant le tour en cours
  const typeTour = new Map();   // fil -> type du fournisseur de son dernier tour (claude-cli, agy-cli…)
  const prendreMontres = id => { const l = montresTour.get(id); montresTour.delete(id); return l?.length ? { montres: l } : {}; };
  const running = new Map(); // thread_id -> AbortController
  // Arrêt d'un arbre / « Tout arrêter » (#70, server/arret-arbre.mjs) : l'orchestration enregistre ici une garde ; un tour
  // automatique (auteur autre que l’utilisateur) d'un fil arrêté est refusé, pour que rien ne reparte seul derrière l'arrêt.
  const gardesArret = [];
  const ajouterGardeArret = fn => { if (typeof fn === 'function') gardesArret.push(fn); };
  const arreteParGarde = (id, author) => gardesArret.some(g => { try { return !!g(id, author); } catch { return false; } });
  // Dernier <etat_actuel> stable envoyé à chaque session reprise (fil + clé de session) : inchangé, il n'est pas redonné
  // (socle, 29/11 : jusqu'à ~2 000 caractères neufs par tour, qui restaient ensuite dans l'historique).
  const etatsEnvoyes = new Map();
  const carnetsEnvoyes = new Map(); // dernier carnet du fil envoyé à chaque session (server/carnet.mjs)
  const socles = new Map(), soclesAttente = new Set(); // socle mesuré d'une session neuve, par fil (compaction)
  // Messages écrits pendant un tour (R15) : en attente chez Jacquard, injectés au prochain point d'arrêt ou au tour suivant.
  const fileMsg = createFileMessages({ db, emit, archive });
  // Plan du fil (server/plan-fil.mjs) : liste d'étapes épinglée en haut du fil, alimentée par TodoWrite, TaskCreate / TaskUpdate et plan_du_fil.
  // Copie PLAN.md à côté du CARNET.md du fil (mémoire en arbre, server/carnet.mjs), 01/12.
  const planFil = createPlanFil({ db, emit, fichier: (t, plan) => ecrirePlan({ db, projectDir: contexte.projectDir }, t, planMarkdown(plan, t.title)) });

  const controlesTache = createControlesTache(db.raw);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER,
    agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  const logActivity = a => {
    const at = new Date().toISOString();
    const r = db.raw.prepare(`INSERT INTO activity(project_id, thread_id, task_id, agent, texte, detail, niveau, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(a.project_id ?? null, a.thread_id ?? null, a.task_id ?? null, a.agent ?? null, a.texte, a.detail ? JSON.stringify(a.detail).slice(0, 4000) : null, a.niveau || 'info', at);
    emit({ type: 'activity', id: Number(r.lastInsertRowid), ...a, at });
  };
  // Contexte des fils (compaction, passation, retour arrière) : voir fil-contexte.mjs.
  // Contexte projet vivant (bloc automatique de CONTEXTE.md, mis à jour après une activité significative).
  const ctxProjet = createContexteProjet({ db, contexte, resolveChain: (...a) => resolveChain(...a), emit, logActivity, getRegles,
    secours: projet => secoursPour(projet), ecarte: p => misALEcart(p), noterEchec: (p, m) => sante.noterEchec(p, m) });
  const filCtx = createFilContexte({ db, getRegles, resolveChain: (...a) => resolveChain(...a), contexte, emit, logActivity,
    socleFil: id => socles.get(id) || 0,
    contexteProjet: pid => ctxProjet.pourAgent(pid, 3000).contexte, apresCompaction: pid => ctxProjet.signaler(pid, 'compaction'),
    reglages: () => (reglages() || {}).compaction || {},
    // Fichiers touchés dans le chantier git du fil (relus après un résumé) : non commités, puis derniers commits.
    fichiersRecents: thread => (thread?.project_id === PROJET_CHANTIERS && !thread.incognito ? fichiersGitRecents(chantiers.dirDe(thread.id), 5) : []) });
  // Pas de « fait » sans preuve pour les fils (server/preuve.mjs) : petit modèle, preuves lues par le serveur.
  const preuve = createPreuve({ db, getProviders: () => {
    const { byId, pauses, configures } = getProviders();
    // Le vérificateur consulte le type pour les alias Gemini avant de passer au routeur.
    // Un fournisseur en pause n'est pas sondé ; resolveChain en sélectionne l'équivalent.
    return { byId: { ...Object.fromEntries(Object.keys(pauses || {}).filter(id => configures?.[id]).map(id => [id, { id }])), ...byId } };
  }, resolveChain: (...a) => resolveChain(...a), disponible: p => disponible(p), reglages: () => (reglages() || {}).preuve || {},
    secours: projet => secoursPour(projet), ecarte: p => misALEcart(p), noterEchec: (p, m) => sante.noterEchec(p, m), logActivity, connuOk: p => sante.okRecent(p.id) });
  // Fin de tour fiable (server/fin-fiable.mjs, lot 1 du 29/11) : tests + avis croisé des fils de code, avis à 80 % du délai,
  // bilan sans outils, arrêt des suites automatiques sans progrès, bilan explicite.
  const finR = () => reglagesFin((reglages() || {}).fin || {});
  const sansProgres = new Map();   // fil -> suites automatiques d'affilée sans progrès mesurable
  // Filet anti-boucle (06/12, server/gaspillage.mjs) : TOUTES les relances automatiques d'un fil (chien de garde, réveil,
  // suite, reprise, agents), comptées en base ; au-delà de relances_auto.max sans progrès, pause + fiche Évolution.
  const relancesAuto = createRelancesAuto({ db, reglage: () => (reglages() || {}).relances_auto || {} });
  const relancesTests = new Map(); // fil -> relances « tests rouges » depuis la dernière demande
  const bilanDemande = new Set();  // fils dont le bilan a déjà été demandé depuis la dernière demande
  const relancesAchat = new Set(); // fils déjà relancés pour bloc ```produits manquant depuis la dernière demande (07/12)
  const reprisesFaites = new Map(); // fil -> reprises automatiques (délai) faites avant le tour de bilan
  // Tours automatiques de Jacquard (suites, relances, bilans) : ils comptent pour le progrès ; une vraie demande remet à zéro.
  const RE_SUITE_AUTO = /^\((Suite automatique|Bilan obligatoire|Bilan de fin|Tests rouges|Vérification de preuve|Vérification achat|Périmètre|Passation de relais|Jacquard a été interrompu)/;
  // Dossier git du fil (chantier de jacquard-next, sinon dossier de travail du projet), pour mesurer le progrès et tester.
  // Chantier de Jacquard sans test lancé pendant le tour : tests ciblés du diff (scripts/tests-cibles.mjs), seulement dans le
  // chantier du fil (jamais /app/data/jacquard-next, en lecture seule).
  const testsCiblesParDefaut = (thread, dir) => (thread.project_id === PROJET_CHANTIERS && dir && dir !== contexte.dossierTravail(thread.project_id)
    && existsSync(join(dir, 'scripts', 'tests-cibles.mjs')) ? 'node --no-warnings scripts/tests-cibles.mjs' : null);
  const dossierGitFil = thread => {
    const ch = thread.project_id === PROJET_CHANTIERS && !thread.incognito ? chantiers.dirDe(thread.id) : null;
    return ch && existsSync(join(ch, '.git')) ? ch : contexte.dossierTravail(thread.project_id);
  };
  // Prix appris par modèle (équivalent API par « token d'entrée pondéré »), à partir des appels déjà chiffrés : sert à
  // estimer la dépense EN COURS de tour (le coût exact n'arrive qu'à la fin).
  const prixCache = new Map();
  function prixAppris(modele) {
    if (!modele) return null;
    const c = prixCache.get(modele);
    if (c && Date.now() - c.at < 300e3) return c.prix;
    const rows = db.raw.prepare(`SELECT neufs, cache_lu, cache_ecrit, cache_ecrit_1h, sortie, cout_usd FROM appels_api WHERE modele = ? AND cout_usd IS NOT NULL ORDER BY id DESC LIMIT 200`).all(modele);
    const poids = rows.reduce((s, a) => s + poidsAppel(a), 0), cout = rows.reduce((s, a) => s + (a.cout_usd || 0), 0);
    // Pas encore d'appel chiffré pour ce modèle : prix par défaut des règles (dollars par million de tokens d'entrée), sinon inconnu.
    const famille = String(modele).replace(/^claude-/, '').replace(/-\d.*$/, '');
    const defaut = getRegles().moteur?.prix_defaut_usd_par_mtok?.[famille];
    const prix = poids > 0 && cout > 0 ? cout / poids : defaut != null ? defaut / 1e6 : null;
    prixCache.set(modele, { at: Date.now(), prix });
    return prix;
  }
  const estimerUsd = (totaux, modele) => { const p = prixAppris(modele); return p == null ? null : poidsAppel({ ...totaux, cache_ecrit_1h: totaux.cache_ecrit }) * p; };

  // Quotas connus des abonnements (mis à jour par le serveur) : le routeur évite un abonnement presque épuisé.
  let quotasConnus = [];
  const routageNote = new Map();
  function majQuotas(q) { if (Array.isArray(q)) quotasConnus = q; }
  function chargeQuota(providerId, model = '') {
    const q = quotasConnus.find(x => x.provider === providerId);
    if (!q) return null;
    const vivantes = (q.fenetres || []).filter(w => w.usedPct != null && !quotaEpuisePerime(w) && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now()))
      // Jauge propre à un modèle (ex. « Semaine, Opus ») : seulement pour ce modèle.
      .filter(w => { const m = /seven_day_(opus|sonnet|fable|haiku)$/.exec(w.id || ''); return !m || String(model).includes(m[1]); });
    if (!vivantes.length) return null;
    const pire = vivantes.reduce((a, w) => (w.usedPct > a.usedPct ? w : a));
    return { pct: pire.usedPct, fenetre: pire.nom || pire.id, resetsAt: pire.resetsAt };
  }

  // ---------- Leçons apprises ----------
  db.raw.exec(`CREATE TABLE IF NOT EXISTS lecons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, task_id INTEGER, sujet TEXT NOT NULL, contexte TEXT, probleme TEXT,
    ce_qui_marche TEXT, a_eviter TEXT, conseil TEXT, statut TEXT NOT NULL DEFAULT 'nouvelle', created_at TEXT NOT NULL);
    CREATE VIRTUAL TABLE IF NOT EXISTS lecons_fts USING fts5(sujet, contexte, probleme, ce_qui_marche, a_eviter, conseil, content='lecons', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS lecons_ai AFTER INSERT ON lecons BEGIN
      INSERT INTO lecons_fts(rowid, sujet, contexte, probleme, ce_qui_marche, a_eviter, conseil) VALUES (new.id, new.sujet, new.contexte, new.probleme, new.ce_qui_marche, new.a_eviter, new.conseil);
    END;`);
  const lecons = {
    list: (limit = 200) => db.raw.prepare(`SELECT * FROM lecons ORDER BY id DESC LIMIT ?`).all(limit),
    search: (q, { inclureSensible = true } = {}) => db.raw.prepare(`SELECT l.* FROM lecons_fts f JOIN lecons l ON l.id = f.rowid WHERE lecons_fts MATCH ? ${inclureSensible ? '' : 'AND (l.project_id IS NULL OR l.project_id NOT IN (SELECT id FROM projects WHERE sensible = 1))'} ORDER BY rank LIMIT 10`).all(q),
    add: l => {
      const r = db.raw.prepare(`INSERT INTO lecons(project_id, task_id, sujet, contexte, probleme, ce_qui_marche, a_eviter, conseil, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(l.project_id ?? null, l.task_id ?? null, String(l.sujet || '').slice(0, 200), l.contexte ?? null, l.probleme ?? null, l.ce_qui_marche ?? null, l.a_eviter ?? null, l.conseil ?? null, new Date().toISOString());
      return db.raw.prepare(`SELECT * FROM lecons WHERE id = ?`).get(r.lastInsertRowid);
    },
    setStatut: (id, statut) => db.raw.prepare(`UPDATE lecons SET statut = ? WHERE id = ?`).run(statut, id),
  };

  /** Après une tâche difficile (relancée, bloquée, arrêtée), un petit modèle en tire une leçon. */
  async function extraireLecon(task, thread) {
    try {
      const msgs = db.listMessages(thread.id).filter(m => m.role !== 'evenement').slice(-12).map(m => `[${label(m)}] ${m.content.slice(0, 1500)}`).join('\n\n');
      const project = db.getProject(task.project_id);
      const chain = resolveChain('auto', { role: 'resume', project });
      const prompt = `Voici le déroulé d'une tâche de Jacquard (état final : ${task.etat}, ${task.essais} essai(s)).\n\nConsigne : ${task.consigne}\n\n${msgs}\n\n` +
        'Tire UNE leçon utile pour la prochaine fois (méthode, piège, contexte manquant). Sois précis et concret, pas générique. ' +
        'Réponds uniquement en JSON : {"sujet":"…","contexte":"quand ça s’applique","probleme":"…","ce_qui_marche":"…","a_eviter":"…","conseil":"une phrase actionnable"}';
      for (const { provider, model } of chain) {
        if (!(await disponible(provider)).ok) continue;
        let text = '';
        const req = provider.supportsHistory ? { history: [{ role: 'user', content: prompt }] } : { prompt };
        const agent = provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
        for await (const ev of provider.chat({ ...req, systemPrompt: 'Tu réponds uniquement en JSON.', model, cwd: contexte.dossierTravail(task.project_id), agent })) {
          if (ev.type === 'text') text += ev.text; else if (ev.type === 'done' && !text && ev.final) text = ev.final;
        }
        const m = text.match(/\{[\s\S]*\}/);
        if (!m) continue;
        const l = lecons.add({ ...JSON.parse(m[0]), project_id: task.project_id, task_id: task.id });
        logActivity({ project_id: task.project_id, task_id: task.id, agent: 'jacquard', texte: `Leçon apprise #${l.id} : ${l.sujet}`, detail: l });
        emit({ type: 'lecon', lecon: l });
        return l;
      }
    } catch (e) { console.error('leçon', e.message); }
  }

  const listActivity = ({ project_id, thread_id, limit = 200 } = {}) => {
    const where = [], args = [];
    if (project_id) { where.push('project_id = ?'); args.push(project_id); }
    if (thread_id) { where.push('thread_id = ?'); args.push(thread_id); }
    return db.raw.prepare(`SELECT * FROM activity ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...args, limit);
  };

  // ---------- Choix du fournisseur ----------
  function niveauDe(thread) {
    const p = db.getProject(thread.project_id);
    // Jacquard patron (fil principal de l’utilisateur) : toujours Exécution, avec demande d'accord pour ce qui sort des règles.
    if (p?.kind === 'racine' && p?.owner_id === 'proprio' && !thread.incognito && !p?.sensible) return thread.permissions === 'plan' ? 'lecture' : 'execution';
    const n = thread.niveau || p?.niveau || 'lecture';
    // 08/12 (cartes Q263-Q270) : un sous-fil sans niveau propre, dans un projet en Lecture, dont le parent est en Édition ou
    // plus, travaille en Édition (même règle qu'à la création, server/orchestration.mjs) ; jamais plus que son parent.
    if (!thread.niveau && n === 'lecture' && thread.parent_thread_id && !p?.sensible && thread.permissions !== 'plan' && (thread._prof || 0) < 20) {
      const parent = db.getThread(thread.parent_thread_id);
      if (parent && parent.id !== thread.id && niveauDe({ ...parent, _prof: (thread._prof || 0) + 1 }) !== 'lecture') return 'edition';
    }
    return n;
  }

  /** Renvoie la liste ordonnée [{provider, model}] à essayer. */
  // Bascule automatique : complète une chaîne épuisée par la chaîne « auto » du même rôle (projets sensibles, personnes,
  // quotas déjà respectés par resolveChain), sans le fournisseur qui vient d'échouer. Pas de bascule sur un quota épuisé.
  function completerChaine(chain, { role, project, echoue, erreur = '', thread = null, task_id = null }) {
    if (/quota|plafond/i.test(erreur)) return false;
    let auto; try { auto = resolveChain('auto', { role, project }); } catch { return false; }
    // Modèle local réservé aux fils (#81) : jamais en secours d'une conversation principale ou d'un Pilote.
    auto = filtrerLocaux(auto, { thread, project, task_id, role }).chain;
    const deja = new Set(chain.map(c => `${c.provider.id}:${c.model}`));
    const ajout = auto.filter(c => c.provider.id !== echoue.id && !deja.has(`${c.provider.id}:${c.model}`) && !misALEcart(c.provider));
    chain.push(...ajout);
    return ajout.length > 0;
  }
  // Moteurs de secours hors Claude (L’utilisateur, 04/12 : quota Claude serré, « ça doit être Gemini ») : Gemini / Antigravity
  // puis Codex, pris parmi les fournisseurs configurés (même hors de la chaîne du rôle), jamais un modèle local.
  function secoursHorsClaude({ exclure = null, besoins = [] } = {}) {
    const { byId } = getProviders();
    return Object.values(byId || {}).filter(p => p.actif !== false && !p.local && ['agy-cli', 'codex-cli'].includes(p.type) && p.id !== exclure?.id && !fournisseurBloque(p.id) && !misALEcart(p) && !agySature(p)
      && besoins.every(c => moteurPeut(p, c))).map(p => ({ provider: p, model: p.modele_defaut || '' }));
  }
  // Secours hors Claude pour UN projet (06/12) : les tâches de fond (vérification, preuve, contexte, suggestion,
  // rétrospective) ajoutent ces secours APRÈS resolveChain ; ils doivent suivre les mêmes règles que lui, sinon un projet
  // sensible partait chez Gemini ou Codex dès que le modèle local échouait. Rien hors du PC pour un projet sensible (ou
  // sous un projet sensible) ni pour une autre personne que l’utilisateur ; avec le dossier central relié, Antigravity seulement
  // (Codex est exclu des chaînes automatiques, resolveChain).
  function secoursPour(project) {
    if (project?.sensible) return [];
    let racine = null;
    try { const anc = project ? db.ancestors(project.id) : []; if (anc.some(a => a?.sensible)) return []; racine = anc[0] || null; } catch { if (project) return []; }
    let personne = 'moi';
    try { if (racine?.owner_id) personne = db.raw.prepare('SELECT personne FROM users WHERE id = ?').get(racine.owner_id)?.personne || 'moi'; } catch { return []; }
    if (personne === 'autre') return [];
    const s = secoursHorsClaude();
    return contexte.racines?.length && !getProviders().pauses?.claude ? s.filter(c => c.provider.type === 'agy-cli') : s;
  }
  // Outil absent chez le moteur courant (04/12) : la suite de la chaîne est refaite, Gemini d'abord, Claude en dernier.
  function chaineApresOutilAbsent(chain, rang, { role, project, echoue, thread, task_id }) {
    let auto = []; try { auto = filtrerLocaux(resolveChain('auto', { role, project }), { thread, project, task_id, role }).chain; } catch {}
    const cle = c => `${c.provider.id}:${c.model}`, vus = new Set();
    const reste = [...chain.slice(rang + 1), ...secoursPour(project), ...auto]
      .filter(c => c.provider.id !== echoue.id && !misALEcart(c.provider) && !vus.has(cle(c)) && vus.add(cle(c)));
    chain.splice(rang + 1, chain.length, ...trierSecours(reste));
    return chain.length > rang + 1;
  }
  const raisonCourte = m => String(m || 'erreur').split(/\r?\n/)[0].replace(/^\S+ a quitté avec le code \S+ : /, '').trim().slice(0, 120);
  const ligneBascule = (b, provider) => `↪ ${String(b.de.nom).replace(/ \(.*\)$/, '')} n'a pas pu répondre (${b.raison}) : réponse par ${String(provider.nom).replace(/ \(.*\)$/, '')}.`;

  function resolveChain(sel, { role = 'chat', project }) {
    const fournisseurs = getProviders();
    const { byId, pauses = {} } = fournisseurs;
    const regles = getRegles();
    const ancetres = project ? db.ancestors(project.id) : [];
    const racine = ancetres[0];
    const personne = racine?.owner_id ? db.raw.prepare(`SELECT personne FROM users WHERE id = ?`).get(racine.owner_id)?.personne : 'moi';
    const sensible = !!project?.sensible || ancetres.some(a => a?.sensible);
    const auto = !sel || sel === 'auto' || sel === 'local:auto';
    // « fournisseur:modèle » ; en YAML, « antigravity: » sans modèle devient un objet { antigravity: null }.
    const parse = s => {
      if (s && typeof s === 'object') { const [id, model] = Object.entries(s)[0]; return { id, model: model ?? '' }; }
      s = String(s); const i = s.indexOf(':'); return i < 0 ? { id: s, model: '' } : { id: s.slice(0, i), model: s.slice(i + 1) };
    };
    let chain;
    if (!sel || sel === 'auto') {
      const r = sensible ? 'sensible' : role;
      chain = (regles.roles?.[r] || regles.roles?.chat || []).map(parse);
    } else if (sel === 'local:auto') {
      // « Auto » de l'onglet Local : les modèles locaux configurés, dans l'ordre (un seul ⇒ toujours lui).
      chain = Object.values(byId).filter(p => p.local).map(p => ({ id: p.id, model: '' }));
    } else {
      chain = [parse(sel)];
      if (chain[0].model === 'auto') chain[0].model = ''; // « claude:auto » (validation) : résolu au tour selon la difficulté
    }
    const pauseDemandee = !auto && pauses[chain[0]?.id];
    const avecPause = chain.some(c => pauses[c.id]);
    const expand = c => pauses[c.id] ? equivalentsPause(c, fournisseurs, { local: sensible || personne === 'autre' }) : [c];
    const materialiser = l => l.flatMap(expand).filter(c => byId[c.id] && byId[c.id].actif !== false).map(c => ({ provider: byId[c.id], model: c.model || byId[c.id].modele_defaut || '' }));
    const vus = new Set();
    chain = materialiser(chain).filter(c => {
      const cle = `${c.provider.id}:${c.model}`;
      if (vus.has(cle)) return false;
      vus.add(cle);
      return true;
    });
    // Moteur principal (server/moteurs.mjs) : en Auto, les moteurs non installés sont sautés et le moteur choisi passe en tête.
    // Tests : seulement avec JACQUARD_TEST_MOTEURS=1 (leurs chaînes attendues supposent Claude).
    if ((!sel || sel === 'auto') && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TEST_MOTEURS === '1')) chain = adapterChaine(chain, { byId });
    // Fournisseur bloqué (ex. dépassement payant de l'abonnement) : retiré jusqu'à la fin du blocage.
    const bloque = id => { const b = blocages.get(id); if (b && b.jusqua > Date.now()) return b; if (b) blocages.delete(id); return null; };
    const avant = chain.length;
    chain = chain.filter(c => !bloque(c.provider.id));
    if (avant && !chain.length) { const b = [...blocages.values()][0]; throw new Error(`fournisseur bloqué : ${b?.raison || 'dépassement'} (jusqu'à ${new Date(b?.jusqua || Date.now()).toLocaleString('fr-FR')})`); }
    // Une autre personne que l’utilisateur n'utilise jamais ses abonnements (conditions des fournisseurs) : modèles locaux.
    // Données perso (10/12, phrase noyau de l’utilisateur « ok noyau données perso ») : en Auto, tout moteur qu'il a activé dans
    // Jacquard peut lire ses données perso (dossier central), plus seulement Claude, Antigravity ou le local.
    chain = chaineAutoDonneesPerso(chain, { sel, personne, racines: contexte.racines, sensible });
    if (personne === 'autre') chain = chain.some(c => c.provider.local) ? chain.filter(c => c.provider.local) : materialiser((regles.roles?.sensible || []).map(parse)).filter(c => c.provider.local && !bloque(c.provider.id));
    if (sensible) {
      const refused = chain.filter(c => !c.provider.local);
      if (refused.length && chain.length === refused.length)
        throw new Error(`Projet sensible : ${refused.map(c => c.provider.nom).join(', ')} refusé (les données ne quittent pas le PC). Choisis un modèle local.`);
      chain = chain.filter(c => c.provider.local);
    }
    if (avecPause) chain = chain.filter(c => (chargeQuota(c.provider.id, c.model)?.pct ?? 0) < 100);
    if (!chain.length) throw new Error(avecPause ? 'Fournisseur temporairement désactivé : aucun moteur de remplacement disponible pour ce rôle.' : 'aucun fournisseur disponible pour ce rôle');
    // Quotas (A11) : en chaîne automatique, un abonnement presque épuisé passe en dernier ; épuisé, il est retiré
    // (sauf s'il ne reste rien d'autre). Un choix explicite de l’utilisateur n'est pas modifié.
    if ((!sel || sel === 'auto') && chain.length > 1) {
      const seuil = regles.moteur?.quota_evite_pct ?? 90;
      const charge = c => chargeQuota(c.provider.id, c.model);
      const evites = chain.filter(c => (charge(c)?.pct ?? 0) >= seuil);
      if (evites.length && evites.length < chain.length) {
        const plein = evites.filter(c => charge(c).pct >= 100);
        chain = [...chain.filter(c => !evites.includes(c)), ...evites.filter(c => !plein.includes(c))];
        for (const c of evites) {
          const k = `${c.provider.id}:${new Date().toISOString().slice(0, 13)}`;
          if (routageNote.has(k)) continue; routageNote.set(k, 1);
          const q = charge(c);
          logActivity({ agent: 'jacquard', texte: `Routeur : ${c.provider.nom} ${q.pct >= 100 ? 'épuisé, retiré' : 'presque épuisé, passé en dernier'} (${q.fenetre} : ${Math.round(q.pct)} %${q.resetsAt ? `, remise à zéro ${new Date(q.resetsAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })}` : ''})`, niveau: 'alerte' });
          emit({ type: 'routage', provider: c.provider.id, pct: q.pct, fenetre: q.fenetre });
        }
      }
    }
    // Santé (lot 1) : en chaîne automatique, premier fournisseur DISPONIBLE ; un lent passe après, un hors service (quota épuisé,
    // injoignable) est retiré tant qu'il reste mieux. Un choix explicite de l’utilisateur n'est jamais modifié.
    if (!sel || sel === 'auto' || sel === 'local:auto') {
      const { chain: ordonnee, ecartes } = sante.ordonner(chain);
      chain = ordonnee.filter(c => sante.etat(c.provider, { model: c.model }).etat !== 'injoignable' && c.provider.actif !== false);
      if (!chain.length) throw new Error('Aucun fournisseur joignable pour ce rôle.');
      for (const x of ecartes) {
        const k = `sante:${x.provider.id}:${x.etat.etat}:${new Date().toISOString().slice(0, 13)}`;
        if (routageNote.has(k)) continue; routageNote.set(k, 1);
        logActivity({ agent: 'jacquard', texte: `Santé : ${x.etat.libelle} — passé en dernier dans la chaîne automatique`, niveau: 'alerte' });
      }
    }
    // Quota RÉELLEMENT épuisé (limite renvoyée par le CLI, 100 %) : aucune dépense n'est possible. Choix explicite → refus clair
    // (rien ne part) ; chaîne automatique → l'abonnement est retiré s'il reste un autre modèle (voir plus haut).
    if (sel && sel !== 'auto' && !pauseDemandee && chain.length === 1) {
      const q = chargeQuota(chain[0].provider.id, chain[0].model);
      if (q && q.pct >= 100) throw Object.assign(new Error(`Quota ${chain[0].provider.nom} épuisé (${q.fenetre} : 100 %${q.resetsAt ? `, remise à zéro ${new Date(q.resetsAt).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}) : rien n'est envoyé. Choisis un autre modèle (Auto bascule seul sur un autre abonnement).`), { quotaEpuise: { fournisseur: chain[0].provider.id, fenetre: q.fenetre, resetsAt: q.resetsAt ? new Date(q.resetsAt).toISOString() : null } });
    }
    return chain;
  }

  // Défaut #43 (30/11) : en Auto, Claude au-delà de quota_evite_pct → Antigravity (Gemini) en tête, planchers respectés
  // (server/bascule-quota.mjs). Seulement pour les tours (runTurn) ; resolveChain reste inchangé pour les autres appels.
  const agyFournisseur = () => Object.values(getProviders().byId || {}).find(p => p.type === 'agy-cli') || null;
  const fournisseurBloque = id => { const b = blocages.get(id); return !!(b && b.jusqua > Date.now()); };
  // Saturation d'Antigravity (fiche 71a4f1eb6f12) : évite de router un tour interactif vers un agy déjà plein (attente 120 s → bascule).
  function agySature(p, { fond = false } = {}) {
    if (!p || p.type !== 'agy-cli') return null;
    const s = protectionAgy().sature(p.protection);
    if (!s) return null;
    if (fond && s.raison === 'paralleles') return null; // fils de fond d'Évolution : attendent leur créneau (attenteAgy_s = 900 s)
    return s;
  }
  // 03/12 : seuils PAR NIVEAU de tâche (server/seuils-quota.mjs) : une tâche très complexe garde Claude jusqu'à sa réserve
  // (10 % restant par défaut), une moyenne bascule plus tôt (40 %), une simple encore plus tôt (60 %). Réglable par l’utilisateur.
  const seuilsQuota = () => { const q = (reglages() || {}).quota_seuils; return fusionnerSeuils(...(Array.isArray(q) ? q : [q])); };
  const fournisseursSecours = s => { const tous = Object.values(getProviders().byId || {}); return (s.ordre_secours || []).map(t => tous.find(p => p.type === t || p.id === t)).filter(Boolean); };
  async function basculeQuotaTour(chain, { role, project, thread, text, kind, task_id }) {
    try {
      const racine = project ? db.ancestors(project.id)[0] : null;
      const personne = racine?.owner_id ? db.raw.prepare(`SELECT personne FROM users WHERE id = ?`).get(racine.owner_id)?.personne : 'moi';
      const seuils = seuilsQuota();
      const classe = classerDifficulte({ texte: text, kind, role, tache: !!task_id });
      const niveau = niveauPourQuota(classe, { role, coordinateur: thread.kind === 'coordinateur' });
      const fond = thread.project_id === PROJET_CHANTIERS && thread.kind !== 'coordinateur';
      const { chain: c2, bascule } = reordonnerParQuota(chain, { niveau, seuils, charge: c => chargeQuota(c.provider.id, c.model), secours: fournisseursSecours(seuils), sensible: !!project?.sensible, personne, exclu: p => fournisseurBloque(p.id) || !!misALEcart(p) || !!agySature(p, { fond }) });
      if (!bascule) return null;
      if (bascule.vers?.autoQuota) {
        const a = await choisirAuto(`${bascule.vers.provider.id}:auto`, { texte: text, kind, role, tache: !!task_id, chantier: thread.project_id === PROJET_CHANTIERS && !thread.incognito, coordinateur: thread.kind === 'coordinateur', pilote: estPilote(thread, project), providers: getProviders().byId });
        bascule.vers.model = a.modele || '';
        bascule.raisons = a.raisons || [];
      }
      // Une seule ligne par fil, niveau et heure quand rien ne change (pas d'avalanche dans le journal).
      const cle = `quota:${thread.id}:${niveau}:${bascule.vers?.provider.id || 'aucun'}:${new Date().toISOString().slice(0, 13)}`;
      const texte = phraseBascule(bascule);
      if (!routageNote.has(cle)) {
        routageNote.set(cle, 1);
        logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: bascule.sans_secours ? 'alerte' : 'info', texte,
          detail: { role, niveau, raisons_niveau: classe.raisons, raisons: bascule.raisons || [], reserve: bascule.reserve } });
      }
      emit({ type: 'routage', provider: bascule.de.provider.id, pct: bascule.pct, fenetre: bascule.fenetre, vers: bascule.vers?.provider.id || null, niveau, reserve: bascule.reserve, texte, thread_id: thread.id });
      if (bascule.sans_secours) return null;
      chain.splice(0, chain.length, ...c2);
      return bascule;
    } catch (e) { console.error('bascule quota', e.message); return null; }
  }
  // Modèle « conseillé » d'un rôle (lancer_fil) : un Claude au-delà du seuil est sauté si Gemini peut le remplacer.
  function conseilSaute(sel, { project } = {}) {
    const agy = agyFournisseur();
    const s = seuilsQuota();
    const ok = !!agy && !project?.sensible && !fournisseurBloque(agy.id) && !misALEcart(agy) && !agySature(agy) && (chargeQuota(agy.id, '')?.pct ?? 0) < seuilUtilise(s, 'courant', agy.id);
    return conseilSauteParQuota(sel, { seuil: seuilUtilise(s, 'courant', 'claude'), chargeDe: chargeQuota, agyDispo: ok });
  }

  function agentConfig(provider, { thread, niveau, project_id, task_id, preparerChantier = false }) {
    const routineSuivi = !!task_id && lecturePriveePermise(db.getTask(task_id));
    const regles = getRegles();
    const dir = contexte.projectDir(project_id);
    // Dossiers en plus : le dossier central de l’utilisateur (lecture + écriture, sans suppression) pour ses projets non sensibles,
    // et le code de Jacquard en lecture seule pour le projet jacquard-dev.
    const projA = db.getProject(project_id);
    const racineA = db.ancestors(project_id)[0];
    // Racines du NAS (config « racines ») : écriture (sans suppression ni écrasement), lecture seule, ou sur accord
    // (Administratif : noms seulement, toute lecture de contenu est demandée à l’utilisateur).
    // Le vérificateur des tâches (fil « verif », incognito : pas de profil) lit les racines sans y écrire, pour pouvoir
    // contrôler un travail rangé dans Suivi, Travail… (sinon il ne peut que déclarer la tâche incomplète).
    const verif = thread.id === 'verif';
    const R = racineA?.owner_id === 'proprio' && !projA?.sensible && (!thread.incognito || verif) ? (contexte.racines || []) : [];
    const central = verif ? [] : R.filter(r => r.droit === 'ecriture').map(r => r.reel);
    const racinesLecture = R.filter(r => verif ? r.droit !== 'sur_accord' : r.droit === 'lecture').map(r => r.reel);
    const racinesAccord = R.filter(r => r.droit === 'sur_accord').map(r => r.reel);
    // Les dossiers des projets sensibles ne se lisent pas depuis un autre projet, même par une racine en lecture.
    const sensibles = R.length ? db.raw.prepare(`SELECT id FROM projects WHERE sensible = 1`).all().map(x => x.id).filter(id => id !== project_id).flatMap(id => [...new Set([join(contexte.projetsDir || '', id), contexte.projectDir(id)])]) : []; // ancien dossier à plat ET dossier rangé sous le parent (01/12)
    // Code de Jacquard en lecture : jacquard-dev, jacquard-next (évolution) et le projet racine (vérificateur des tâches de Jacquard).
    const lecture = ['jacquard-dev', 'jacquard-next'].includes(project_id) || projA?.kind === 'racine' ? [root] : [];
    // Dossiers donnés au projet par l’utilisateur (réglage Contexte, ou carte d'accord après une demande de l'agent).
    const donnes = contexte.dossiersProjet(project_id);
    const donnesEcriture = donnes.filter(d => d.ecriture || d.base).map(d => d.reel), donnesLecture = donnes.filter(d => !d.ecriture && !d.base).map(d => d.reel);
    // Jacquard « patron » : le fil principal de l’utilisateur (projet racine). Accès à tout ; ce qui sort des règles habituelles
    // (écrire hors du projet, son propre code, commandes hors liste, suppressions…) lui est DEMANDÉ dans l'interface,
    // comme Claude Code. Les règles absolues (secrets, connecteurs, envois) restent des refus.
    // Rôle à écriture limitée à donnees/ (droits.ecriture, ex. « chercheur ») : jamais en mode patron, même rangé sous Jacquard
    // (le patron écrit librement dans ses zones de travail ; ce rôle-là n'écrit que ses livrables, voir plus bas).
    const roleInfo = roleDuFil(db, thread, { root, projectDir: id => contexte.projectDir(id), task_id });
    const roleBib = roleInfo?.restrictions || null;
    const seulDonnees = roleBib?.ecriture === 'donnees';
    const patron = projA?.kind === 'racine' && projA?.owner_id === 'proprio' && !thread.incognito && !projA?.sensible && !seulDonnees;
    // Fil direct rangé sous Jacquard (retours du 27/11, points 12 et 13 ; essai TP4) : il gardait le bac à sable du
    // développement de Jacquard (écriture dans la copie next et /app/.git) et travaillait dans le dossier du projet racine,
    // dont la fiche CONTEXTE.md est lue par tous les agents de développement. Maintenant : son propre dossier
    // (fils/<id>/), et un bac Bash sans next ni .git. Les demandes d'accord du patron restent les mêmes.
    const filDirect = patron && thread.kind !== 'coordinateur' && !task_id && thread.id !== 'verif';
    const dirFil = filDirect ? join(dir, 'fils', String(thread.id).slice(0, 8)) : null;
    if (dirFil) { try { mkdirSync(dirFil, { recursive: true }); } catch {} }
    if (patron) niveau = thread.permissions === 'plan' ? 'lecture' : 'execution';
    // Harnais du projet (harnais.yaml, hérité des parents, seulement plus restrictif) : niveau plafonné, outils retirés,
    // connecteurs limités, réseau et protections en plus transmis au garde.
    const H0 = harnais.effectif(project_id);
    // Rôle permanent (server/roles-permanents.mjs, ex. l'Auditeur) : toujours Lecture, ni web ni réseau ni connecteurs,
    // outils Jacquard réduits (rôle MCP « auditeur »). Fixé ici, pas dans la définition du rôle (que les agents peuvent modifier).
    let rolePermanent = null;
    try { rolePermanent = db.raw.prepare(`SELECT role FROM roles_permanents WHERE thread_id = ?`).get(thread.id)?.role || null; } catch {}
    const H1 = rolePermanent ? { ...H0, niveau_max: 'lecture', reseau: 'aucun', connecteurs: [], outils_retires: [...new Set([...(H0.outils_retires || []), 'WebFetch', 'WebSearch'])] } : H0;
    // Rôle de la bibliothèque (lot 7, server/roles.mjs), donné par lancer_fil : il ne fait que RESTREINDRE (niveau, réseau,
    // outils natifs ; outils de Jacquard réduits par JACQUARD_ROLE_OUTILS dans server/mcp.mjs). Jamais plus que le profil.
    // Principal / pilote : rôle affecté (Réglages › Bibliothèque), mêmes règles. Rôle introuvable : prudence pour un fil lancé,
    // comportement habituel pour le principal et les pilotes.
    // Environnement du fil (server/environnements.mjs, choisi par l’utilisateur ou par le fil parent, borné par le plafond du
    // projet) : ne fait que RESTREINDRE — réseau, WebFetch/WebSearch, navigateur, domaines du bac à sable Bash.
    const envFil = environnements ? environnements.pourFil(thread) : null;
    const { H, domainesBash: domainesBac } = appliquerEnvironnement(restreindreHarnais(H1, roleBib), envFil, DOMAINES_BAC_BASH);
    // Forge (07/12, Astrolab) : l'hôte de la forge s'ajoute au bac des fils de ce projet et de ses sous-projets (server/forge-fils.mjs).
    const idsLignee = []; for (let p = projA, n = 0; p && n < 8; p = p.parent_id ? db.getProject(p.parent_id) : null, n++) idsLignee.push(p.id);
    const domainesBash = domainesAvecForge(domainesBac, { ids: idsLignee, H, envFil });
    // N4 (30/11, « ok accès ») : « Sites choisis » rend WebFetch à Claude, limité par le garde aux sites listés (JACQUARD_DOMAINES).
    if (envFil?.reseau === 'liste' && provider?.type === 'claude-cli' && H.outils_retires) H.outils_retires = H.outils_retires.filter(o => o !== 'WebFetch');
    const NIV = ['lecture', 'edition', 'execution'];
    if (NIV.indexOf(niveau) > NIV.indexOf(H.niveau_max)) niveau = H.niveau_max;
    // Fil de jacquard-next : il écrit le code dans SON chantier (et commite), jamais dans la copie next partagée, dont il
    // ne garde en écriture que ses fichiers de travail (donnees/, journal, mémoire, CONTEXTE.md).
    const chantier = !patron && niveau !== 'lecture' && !seulDonnees
      ? (!preparerChantier && chantiersTaches.has(task_id) ? chantiersTaches.get(task_id) : chantierDe(thread, project_id))
      : null;
    if (preparerChantier) return chantier;
    // Essai réel des capacités d'Évolution (30/11) : un sous-fil de jacquard-next SANS chantier (relecture en Lecture, modèle
    // sans chantier) ne pouvait pas lire le chantier du fil qui l'a lancé (« hors des dossiers autorisés »). Lecture seule
    // des chantiers (jamais d'écriture) pour ces fils-là ; pas pour l'Auditeur (rôle permanent : il reçoit le diff dans ses faits).
    const chantiersLecture = !patron && !rolePermanent && !chantier && project_id === PROJET_CHANTIERS && !thread.incognito ? [join(root, 'data', 'chantiers')] : [];
    // Vérificateur d'une tâche de jacquard-next (1/12) : il lit le chantier de CETTE tâche, en lecture seule. Sans ça il ne
    // pouvait pas relire le code livré : « Non vérifié », tâche bloquée et carte « il faut ton avis » au matin (passages de
    // nuit « erreurs et refus évitables » #29 et #34). Ce chantier-là seulement, jamais les autres ni l'écriture.
    const chantierVerifie = verif && thread.fil_verifie && project_id === PROJET_CHANTIERS ? chantiers.dirDe(thread.fil_verifie) : null;
    if (chantierVerifie && existsSync(chantierVerifie)) {
      chantiersLecture.push(chantierVerifie);
      // Et la copie next en lecture : les tâches de jacquard-next y tiennent leurs fiches (donnees/evolution/…), que le
      // vérificateur doit pouvoir relire (rejeu de #34 : « fiches introuvables depuis mon accès »).
      if (existsSync(join(root, 'data', 'jacquard-next'))) chantiersLecture.push(join(root, 'data', 'jacquard-next'));
    }
    // Les autres chantiers restent refusés (le vérificateur lit /app ; data/ n'est rouvert que pour CE chantier).
    const autresChantiers = chantiersLecture.includes(chantierVerifie) ? (() => { const d = join(root, 'data', 'chantiers'); let n = []; try { n = readdirSync(d); } catch {} return n.map(x => join(d, x)).filter(x => x !== chantierVerifie); })() : [];
    // Lecture pour ces fils : data/ reste refusé, sauf la copie next (lue pour comparer) et les chantiers (essai réel du
    // 26/11 : « cd /app/data/jacquard-next && git log » refusé une fois le code de next retiré de leurs dossiers d'écriture).
    const lectureDataSauf = garder => { const d = join(root, 'data'); let n = []; try { n = readdirSync(d); } catch {} return n.map(x => join(d, x)).filter(p => !garder.some(g => { const r = relative(p, g); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); })); };
    // Écriture limitée à donnees/ (rôle « chercheur », 30/11) : il écrit SES livrables (rapport, notes, sources) dans
    // donnees/ du projet et nulle part ailleurs — ni le reste du projet, ni les racines de l’utilisateur, ni les dossiers donnés,
    // ni de chantier ; il lit tout ce qu'il lisait avant (dossier du projet, racines, dossiers donnés en lecture).
    const dirDonnees = join(dir, 'donnees');
    if (seulDonnees) { try { mkdirSync(dirDonnees, { recursive: true }); } catch {} }
    // Fil de chantier (03/12) : son dossier de fil (CARNET.md, plan) en écriture aussi ; avant, chaque écriture du carnet
    // dans fils/<id>/ était refusée par le garde (« hors des dossiers autorisés »), un essai perdu à chaque tour.
    const dirCarnetChantier = chantier && !seulDonnees ? (() => { try { const c = cheminCarnet({ db, projectDir: contexte.projectDir }, thread); if (!c) return null; const d = dirname(c); mkdirSync(d, { recursive: true }); return d; } catch { return null; } })() : null;
    // Point 8 (accord écrit de l’utilisateur du 07/12) : fil en Lecture dont le brief nomme UN livrable → ce fichier seul en écriture.
    const livrableLecture = niveau === 'lecture' && !patron && thread.livrable_lecture ? fichierLivrableLecture(thread.livrable_lecture, dir) : null;
    const ecritureProjet = livrableLecture ? [livrableLecture] : seulDonnees ? [dirDonnees] : chantier ?[chantier.dir, ...['donnees', 'CONTEXTE.md', 'journal.md', 'memoire.md'].map(x => join(dir, x)).filter(x => existsSync(x)), ...(dirCarnetChantier ? [dirCarnetChantier] : [])] : [dir];
    const ecritureEnPlus = seulDonnees || livrableLecture ? [] : [...central, ...donnesEcriture];
    const lectureEnPlus = seulDonnees ? [dir, ...central, ...donnesEcriture] : [];
    // #29 (1/12) : le bac Bash écrit là où le garde laisse écrire Write (mêmes listes), plus les « toujours autoriser » du patron.
    // Dossier du livrable posé par le cadrage (server/cadrage.mjs) : un fil direct range son livrable avec son sujet
    // (donnees/oral-anglais-stage/…), pas dans fils/<id>/. Seulement un sous-dossier de donnees/ du projet (jamais CONTEXTE.md).
    let livrable = null;
    if (dirFil && crochets.dossierLivrable) { try { const d = crochets.dossierLivrable(thread.id); const r = d ? relative(dirDonnees, d) : ''; if (d && r && !r.startsWith('..') && !isAbsolute(r) && existsSync(d)) livrable = d; } catch {} }
    const ecritureBac = dossiersEcritureBac({ dirFil, ecritureProjet, ecritureEnPlus: livrable ? [...ecritureEnPlus, livrable] : ecritureEnPlus, toujours: patron ? dossiersToujoursAutorises(join(root, 'data', 'regles-autorisees.json'), { root, racines: contexte.racines || [] }) : [] });
    // Garde par ISOLEMENT (07/12, noyau/garde-isolement) : hors patron, sous Linux, la commande d'un agent tourne dans un
    // bac qui ne voit que son projet / chantier (écriture), son TMPDIR, les dossiers donnés au projet et, pour jacquard-dev /
    // jacquard-next, le code de Jacquard en lecture sans data/ ni config/ ni .env (server/bac-isole.mjs). Le garde ne lit plus
    // le contenu des commandes (heredoc, script, code construit) : il juge les sorties (JACQUARD_ISOLEMENT=1). Interrupteur :
    // regles.yaml › garde.isolement: false (retour à l'analyse des commandes et au bac en liste noire).
    const isoler = process.platform === 'linux' && !patron && getRegles()?.garde?.isolement !== false;
    const tmpBac = join(tmpdir(), 'jacquard', String(project_id).replace(/[^\w-]/g, '_'));
    // Créés AVANT le plan : un dossier absent au calcul ne serait ni monté en écriture ni gardé visible (relecture du 07/12).
    if (isoler) for (const d of [tmpBac, ...ecritureBac]) { try { mkdirSync(d, { recursive: true }); } catch {} }
    const planBac = isoler ? planIsolement({ ecriture: [...ecritureBac, ...(chantier?.ecritureGit || [])], tmp: tmpBac, lecture: donnes.map(d => d.reel),
      depot: lecture.includes(root) ? root : null, depotMasque: [join(root, 'data'), join(root, 'config'), join(root, 'deploy', 'nas', '.env'), join(root, '.env')] }) : null;
    // Rôle MCP des outils de Jacquard (server/mcp.mjs OUTILS_PAR_ROLE) ; partagé avec les modèles locaux (lot 2).
    const roleMcp = rolePermanent ? 'auditeur' : (patron || thread.mode_tour) && thread.permissions === 'plan' ? 'plan' : patron && thread.kind === 'coordinateur' && !task_id ? 'coordination' : patron ? 'patron' : thread.kind === 'coordinateur' && !task_id ? (projA?.kind === 'code' ? 'pilote_code' : 'pilote') : projA?.kind === 'code' ? 'code' : 'fil';
    // Antigravity (27/11) : même configuration que Claude ; agy-cli la traduit (outils par MCP jacquard-fichiers sous le garde).
    if (provider.type === 'claude-cli' || provider.type === 'agy-cli') {
      const node = process.execPath;
      // Connecteurs claude.ai activés pour ce projet : lecture toujours, brouillons à partir d'Édition. Jamais d'envoi.
      const proj = db.getProject(project_id);
      // 08/12 : liste du projet + connecteurs Google partout (sauf désactivés ici ; projet sensible : liste seule).
      let ids = []; try { ids = connecteursEffectifs(db, project_id, regles.connecteurs || {}); } catch {}
      if (H.connecteurs) ids = ids.filter(i => H.connecteurs.includes(i));
      if (H.reseau !== 'libre') ids = ids.filter(i => i !== 'navigateur_actions');
      if (H.reseau === 'aucun') ids = ids.filter(i => i !== 'navigateur');
      if (H.sans_navigateur) ids = ids.filter(i => !String(i).startsWith('navigateur')); // environnement registres / liste
      // Navigateur partagé ouvert par l’utilisateur pour CE fil (server/sessions-controle.mjs) : naviguer, lire, cliquer, taper ;
      // le garde garde ses cartes (envoi, connexion, paiement) et K1 (jamais de mot de passe tapé par un agent).
      const sessionNav = controle?.pourFil(thread.id) || null;
      if (sessionNav && H.reseau !== 'aucun' && !H.sans_navigateur) ids = [...new Set([...ids, 'navigateur', 'navigateur_actions'])];
      const cat = regles.connecteurs || {};
      const connectorTools = (thread.incognito || proj?.sensible || provider.type !== 'claude-cli') ? [] : ids.flatMap(id => {
        const c = cat[id]; if (!c) return [];
        return [...(c.lecture || []), ...(niveau !== 'lecture' ? c.brouillon || [] : []), ...(niveau === 'execution' ? c.execution || [] : [])].map(t => `mcp__${c.serveur}__${t}`);
      }).filter(t => !estEcritureConnecteur(t)); // 30/11 : jamais d'écriture ni de suppression par un connecteur claude.ai
      // Outils d'écriture ou de suppression des connecteurs gardés (30/11) : retirés du contexte de l'agent, jamais permis.
      const connectorDenied = connectorTools.length ? connecteursInterdits(ids.map(id => cat[id]).filter(Boolean), connectorTools) : [];
      // Fil de code (tâche, chantier, projet de code dans la chaîne) : garde ses outils de code et le mode d'emploi git de Claude Code.
      // Une tâche conserve ses outils natifs. Seuls les projets hors code peuvent
      // travailler exclusivement par les MCP du fil dans le conteneur NAS.
      let projetCode = true;
      try {
        const parents = db.ancestors(project_id);
        projetCode = !projA || !parents.length || !!parents[0].parent_id || project_id === PROJET_CHANTIERS ||
          projA.kind === 'code' || parents.some(a => a.kind === 'code' || a.sensible);
      } catch { /* En cas de doute, garder le bac natif. */ }
      const codeFil = filDeCode({ tache: !!task_id, chantier: !!chantier, projetCode });
      return {
        connectorTools,
        connectorDenied,
        // Dossier propre d'un fil direct sous Jacquard (son répertoire de travail ; null sinon).
        cwdFil: dirFil,
        // Efficience (mesuré le 25/11) : Skill ≈ 6 800 tokens par appel, liste de tâches ≈ 3 200, PowerShell ≈ 3 900.
        // Ils ne sont donnés qu'aux tâches (travail long, rapport de preuve) ; PowerShell seulement sous Windows.
        // Conversation principale de Jacquard (coordinateur suprême) : lecture légère seulement ; tout le reste se délègue (lancer_fil, creer_tache).
        // Simulation du 01/12 : « cherche le prix d'un Raspberry Pi 5 » partait dans un sous-fil (47 s) faute de web ici ; la
        // conversation principale a maintenant WebSearch et WebFetch pour une recherche simple (règle n° 3 de server/contexte.mjs).
        // Lot 2 tokens (06/12) : puis selon le type de fil (server/natifs-fil.mjs) : Task seulement sans Agent ; hors code,
        // ni NotebookEdit ni TodoWrite (plan_du_fil reste). code: false allège aussi le prompt de Claude Code (claude-cli).
        tools: natifsDuFil((patron && thread.kind === 'coordinateur' && !task_id ? ['WebSearch', 'WebFetch'] : [...(regles.niveaux?.[niveau]?.outils || regles.niveaux?.lecture?.outils), ...(livrableLecture ? ['Write'] : [])].filter(o => (process.platform === 'win32' || o !== 'PowerShell') && (task_id || !['TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet'].includes(o)))).filter(o => !H.outils_retires.includes(o)), { code: codeFil }),
        code: codeFil,
        tacheMcp: !!task_id && !chantier && !projetCode && !thread.incognito && !projA?.sensible,
        // Secours (13/12) : fil de code hors chantier quand le bac natif est impossible (NAS, /proc) : le tour passe par la
        // route conversationnelle et les outils MCP du fil, annoncé, au lieu d'échouer à chaque message.
        secoursMcp: !chantier && !thread.incognito && !projA?.sensible,
        // Navigateur des agents (MCP Playwright officiel) : seulement si un connecteur « navigateur » est activé et le paquet installé.
        mcpConfig: { mcpServers: { ...(connectorTools.some(t => t.startsWith('mcp__playwright__')) && existsSync(join(root, 'node_modules', '@playwright', 'mcp', 'cli.js'))
          ? { playwright: { command: node, ...(process.env.ELECTRON_RUN_AS_NODE ? { env: { ELECTRON_RUN_AS_NODE: '1' } } : {}), args: [join(root, 'node_modules', '@playwright', 'mcp', 'cli.js'), ...(sessionNav ? ['--cdp-endpoint', controle.cdp()] : [...(process.platform === 'win32' ? ['--browser', 'msedge'] : ['--browser', 'chromium', '--headless', '--no-sandbox']), '--isolated']), '--output-dir', join(dir, 'navigateur')] } } : {}),
          jacquard: { command: node, args: [join(root, 'server', 'mcp.mjs')], env: {
            ...(process.env.ELECTRON_RUN_AS_NODE ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
          JACQUARD_URL: `http://127.0.0.1:${port}`, JACQUARD_TOKEN: token, JACQUARD_PROJECT: project_id, JACQUARD_THREAD: thread.id,
          JACQUARD_INCOGNITO: thread.incognito ? '1' : '0',
          JACQUARD_ROLE: roleMcp,
          // Rôle de la bibliothèque (lot 7) : outils de Jacquard permis / retirés (réduction du profil, server/mcp.mjs).
          JACQUARD_ROLE_OUTILS: roleBib?.outils_jacquard ? roleBib.outils_jacquard.join(',') : '',
          // Routines suivi / extraire-faits (03/12, #42) : ni script ni commande pour lire Brut ; seules les lectures par
          // chercher_conversations comptent (server/preuves-routines.mjs). Retirés ici (MCP) et refusés plus bas (deny natif).
          JACQUARD_ROLE_RETIRES: [...(roleBib?.outils_jacquard_retires || []), ...(routineSuivi ? OUTILS_RETIRES_ROUTINES : [])].join(','),
          // Droits délégués par le fil parent (lancer_fil droits.outils, server/droits.mjs) : encore une réduction.
          JACQUARD_DROITS_OUTILS: outilsDelegues(thread),
          // Scripts d'outils (executer_script, lot 2) : dossier du projet tel que le serveur le donne au bac à sable.
          JACQUARD_DOSSIER_PROJET: contexte.projectDir(project_id),
        } } } },
        // Règles « deny » natives de Claude Code : si le garde ne démarrait pas, elles tiennent encore (audit G9).
        permissionTool: patron,
        // Codex (09/12) : il reprend ce plan pour son propre bac seulement s'il vient de l'isolement (planIsolement).
        planBacIsole: !!planBac, chantierFil: !!chantier,
        hooksSettings: { permissions: { deny: [
          ...(routineSuivi ? ['Bash', ...OUTILS_RETIRES_ROUTINES.map(o => `mcp__jacquard__${o}`)] : []),
          'Read(**/.ssh/**)', 'Read(**/.env*)', 'Read(**/.jacquard/**)', 'Read(**/.codex/**)', 'Read(**/.gemini/**)', 'Read(**/*credentials*)',
          'Edit(**/.claude/**)', 'Write(**/.claude/**)', 'Write(**/.mcp.json)',
          // Patron : ces actions-là ne sont pas refusées d'office, le garde les DEMANDE à l’utilisateur.
          ...(patron ? [] : ['Edit(**/CLAUDE.md)', 'Write(**/CLAUDE.md)', 'Bash(git push:*)', 'Bash(curl:*)', 'Bash(wget:*)', 'Bash(rm -rf:*)', 'PowerShell(Remove-Item:*)', 'PowerShell(Invoke-WebRequest:*)', 'PowerShell(Invoke-RestMethod:*)']),
          'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__reply', 'mcp__claude_ai_Gmail__forward', 'mcp__claude_ai_Google_Calendar__create_event', 'mcp__claude_ai_Google_Drive__share_file', 'mcp__claude_ai_Slack__slack_send_message',
        ] }, hooks: { PreToolUse: [{ matcher: 'Read|Glob|Grep|Edit|MultiEdit|Write|NotebookEdit|Bash|PowerShell|WebFetch|WebSearch|mcp__.*', hooks: [{ type: 'command', command: `"${node}" "${join(root, 'server', 'garde.mjs')}"` }] }],
          // Reprise après erreur d'outil (écart E2, 1/12) : cause probable et prochaine étape ajoutées à une erreur de Bash.
          // Suite (1/12) : outil de fichiers sur un chemin introuvable → chemins existants les plus proches (échecs seulement :
          // aucun processus de plus sur une lecture réussie).
          ...Object.fromEntries(CROCHETS_APRES_OUTIL.map(ev => [ev, [{ matcher: ev === 'PostToolUseFailure' ? MATCHER_ECHEC_OUTIL : MATCHER_APRES_OUTIL, hooks: [{ type: 'command', command: `"${node}" "${join(root, 'server', 'apres-outil.mjs')}"`, timeout: 10 }] }]])) },
          // Bac à sable Bash (bubblewrap) : Linux seulement (NAS). Sous Windows il n'existe pas, et failIfUnavailable bloquerait tout.
          ...(process.platform === 'linux' ? { sandbox: planBac ? sandboxIsole(planBac, { domaines: domainesBash, denyWrite: ['/mnt/nas/Brut', ...JOURNAL_INTERDIT] }) : sandboxBash({ domaines: domainesBash, root, ecriture: ecritureBac, lectureDonnee: donnes.map(d => d.reel), tmp: join(tmpdir(), 'jacquard', String(project_id).replace(/[^\w-]/g, '_')), patron: patron && !filDirect, racines: contexte.racines || [], lectureInterdite, gitEcriture: chantier?.ecritureGit || [] }) } : {}) },
        // Skills (intégrées, de l’utilisateur, du projet) : pour tous les agents sauf la conversation principale ; seules leurs
        // descriptions sont dans le contexte, le texte est lu à la demande (outil Skill).
        pluginDir: patron && thread.kind === 'coordinateur' && !task_id ? null : competences.dossiersAgent(project_id),
        addDirs: patron ? [...central, ...racinesLecture, ...racinesAccord, ...donnes.map(d => d.reel), root, process.platform === 'win32' ? resolve('/') : '/'] : [dir, ...(chantier ? [chantier.dir] : []), ...chantiersLecture, ...central, ...racinesLecture, ...racinesAccord, ...lecture, ...donnes.map(d => d.reel)],
        // Fils de fond d'Évolution (03/12) : 4 fils Gemini lancés ensemble attendaient 120 s puis passaient sur Claude Opus ;
        // ils attendent leur créneau Antigravity jusqu'à 15 min (la conversation de l’utilisateur garde l'attente courte).
        attenteAgy_s: project_id === PROJET_CHANTIERS && thread.kind !== 'coordinateur' ? 900 : null,
        // Git ne remonte pas au-dessus du dossier du projet : l'agent ne voit pas le dépôt du code de Jacquard (état des lieux du 25/11).
        // Le patron, lui, voit tout (son propre code compris).
        env: { ...(patron ? { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: thread.permissions || 'auto', JACQUARD_ASKLOG: GARDE_DEMANDES, JACQUARD_ALLOW: join(root, 'data', 'regles-autorisees.json'), MCP_TOOL_TIMEOUT: '2400000' } : { GIT_CEILING_DIRECTORIES: [dirname(dir), ...(chantier ? [dirname(chantier.dir)] : []), ...central.map(c => dirname(c))].join(delimiter) }),
          // Identité git (commit sans « git -c ») et pas de gc automatique (il écrirait hors des dossiers permis).
          // Essai TP4 (26/11) : seulement dans un chantier ; ailleurs (dépôts de l’utilisateur) git garde SA configuration.
          // Audit des conversations (27/11) : le conteneur fixe aussi GIT_AUTHOR_*/GIT_COMMITTER_* (docker-compose, noyau) ;
          // hors chantier, ces variables sont RETIRÉES de l'environnement de l'agent (null = retirée, voir envAgent).
          ...(chantier ? { ...ENV_GIT_AGENT, JACQUARD_CHANTIER: chantier.dir, JACQUARD_CHANTIER_BRANCHE: chantier.branche } : SANS_IDENTITE_GIT),
          MCP_TOOL_TIMEOUT: '2400000', // cartes d'accord et commandes PC : l'outil attend la réponse de l’utilisateur
          JACQUARD_LECTURE_PRIVEE: task_id && lecturePriveePermise(db.getTask(task_id)) ? '1' : '',
          JACQUARD_ISOLEMENT: planBac ? '1' : '',
          // Lanceur bwrap de Jacquard (outil « commande ») : dossiers traversés vidés, dossiers vus remontés (liste blanche).
          JACQUARD_BAC_PLAN: planBac ? JSON.stringify({ ancetres: planBac.ancetres, visibles: planBac.visibles }) : '',
          ...(() => { const t = join(tmpdir(), 'jacquard', String(project_id).replace(/[^\w-]/g, '_')); try { mkdirSync(t, { recursive: true }); } catch {} return { TMPDIR: t, JACQUARD_TMP_DIR: t }; })(),
          // Pour le crochet après outil (server/apres-outil.mjs) : où Bash écrit, quels domaines il joint.
          ...(process.platform === 'linux' ? { JACQUARD_BAC_ECRITURE: ecritureBac.join(';'), JACQUARD_BAC_DOMAINES: (domainesBash || []).join(';') } : {}),
          JACQUARD_SNAP: join(root, 'data', 'instantanes'), JACQUARD_CENTRAL: (seulDonnees || livrableLecture ? [] : central).join(';'), JACQUARD_PROJET_DIR: dir, JACQUARD_VERSIONS: join(root, 'data', 'versions'), JACQUARD_SHELL: 'large' /* 07/12 soir (« OK, noyau, garde façon Claude Code ») : plus de liste blanche hors projets de code ; sécurité par l'isolement du bac et les interdits absolus */, JACQUARD_READ_DIRS: [...lectureEnPlus, ...lecture, ...racinesLecture, ...donnesLecture, ...(chantier ? [dir, dirname(chantier.dir)] : []), ...chantiersLecture].join(';'), JACQUARD_READ_DENY: [...(lecture.length ? (chantier ? lectureDataSauf([dir, dirname(chantier.dir)]) : chantiersLecture.length ? lectureDataSauf([dir, ...chantiersLecture]) : seulDonnees ? lectureDataSauf([dir]) : [join(root, 'data')]) : []), ...sensibles, ...(R.length ? lectureInterdite : []), ...autresChantiers].join(';'), JACQUARD_ASK_DIRS: racinesAccord.join(';'), JACQUARD_MCP_OK: connectorTools.join(','), JACQUARD_DIRS: [...ecritureProjet, ...ecritureEnPlus].join(';'), JACQUARD_RULES: join(root, 'config', 'regles.yaml'), JACQUARD_LOG: GARDE_REFUS, JACQUARD_FIL: thread.id, JACQUARD_PROJET: project_id, JACQUARD_RESEAU: H.reseau, ...(envFil?.reseau === 'liste' ? { JACQUARD_DOMAINES: (envFil.domaines || []).join(',') } : {}), JACQUARD_PROTEGE_EXTRA: H.protege_en_plus.join('\n') },
      };
    }
    // Codex : écriture seulement au niveau exécution, et jamais de réseau depuis son bac à sable.
    // Outils de Jacquard pour Codex (02/12) : mêmes serveurs MCP qu'Antigravity (jacquard + jacquard-fichiers, sous le garde,
    // JACQUARD_CLIENT=codex) ; ses propres écritures et commandes restent dans son bac à sable (lecture seule hors Exécution).
    if (provider.type === 'codex-cli') {
      const base = { sandbox: niveau === 'execution' ? 'workspace-write' : 'read-only' };
      if (provider.outils_jacquard === false) return base;
      try { const g = agentConfig({ ...provider, type: 'agy-cli' }, { thread, niveau, project_id, task_id }); return g?.mcpConfig?.mcpServers?.jacquard ? { ...base, mcpConfig: g.mcpConfig, tools: g.tools, hooksSettings: g.hooksSettings, planBacIsole: !!g.planBacIsole,
        code: g.code, chantierFil: g.chantierFil, tacheMcp: g.tacheMcp, secoursMcp: g.secoursMcp,
        // Chantier (09/12) : en Édition, Codex écrit dans son chantier comme Claude (sinon bac en lecture seule : aucun lot possible).
        ...(niveau === 'edition' && g.chantierFil ? { sandbox: 'workspace-write' } : {}), env: g.env, ...(g.extraSystem ? { extraSystem: g.extraSystem } : {}) } : base; }
      catch (e) { console.error('codex : outils de Jacquard', e.message); return base; }
    }
    // Modèles locaux : outils exécutés par Jacquard (fichiers du projet, archive), mêmes règles que le garde.
    if (provider.type === 'openai-local') {
      const proj = db.getProject(project_id);
      const racine = db.ancestors(project_id)[0];
      const dirLocal = chantier?.dir || dir;
      // Lot 2 (29/11) : + outils de Jacquard en mode différé (server/outils-jacquard-local.mjs), pour les projets de l’utilisateur
      // non sensibles et hors incognito (ailleurs : les 5 outils de fichiers, comme avant).
      const pontsNeutralisesPourTest = process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_SANS_PONTS_LOCAUX === '1';
      const pontJacquard = !pontsNeutralisesPourTest && !thread.incognito && !proj?.sensible && racine?.owner_id === 'proprio' && thread.id !== 'verif' && regles.moteur?.outils_jacquard_local !== false;
      const tmpLocal = join(tmpdir(), 'jacquard', String(project_id).replace(/[^\w-]/g, '_'));
      if (pontJacquard) { try { mkdirSync(tmpLocal, { recursive: true }); } catch {} }
      // Prompt court (30/11) : outils de Jacquard réduits aux essentiels du rôle, décrits en une phrase (mode d'emploi complet par
      // chercher_outil). Conversation principale : comme celle de Claude, lecture légère seulement (ni écriture, ni commande).
      const court = promptCourt(provider);
      const principalCourt = court && roleMcp === 'coordination';
      const avecJacquard = l => pontJacquard ? avecOutilsJacquard(l, { ...(court ? { court: true, essentiels: essentielsLocal(roleMcp) } : {}), mcp: join(root, 'server', 'mcp.mjs'), env: { JACQUARD_URL: `http://127.0.0.1:${port}`, JACQUARD_TOKEN: token, JACQUARD_PROJECT: project_id, JACQUARD_THREAD: thread.id, JACQUARD_INCOGNITO: '0', JACQUARD_ROLE: roleMcp, JACQUARD_ROLE_OUTILS: roleBib?.outils_jacquard ? roleBib.outils_jacquard.join(',') : '', JACQUARD_ROLE_RETIRES: roleBib?.outils_jacquard_retires?.length ? roleBib.outils_jacquard_retires.join(',') : '', JACQUARD_DROITS_OUTILS: outilsDelegues(thread), JACQUARD_TMP_DIR: tmpLocal, TMPDIR: tmpLocal } }) : l; // rôle de la bibliothèque (lot 7) : même réduction pour le modèle local
      // Lot 3 (29/11) : recherche, modification ciblée et commandes (tests, scripts) sous le garde, par le serveur
      // jacquard-fichiers d'Antigravity, avec le MÊME environnement du garde que lui (dossiers, bac à sable sans réseau, carte
      // du patron). Mêmes projets que le pont des outils de Jacquard ; « commande » seulement si le niveau du fil permet Bash.
      // Coupé par « outils_fichiers: false » sur le fournisseur (fournisseurs.yaml).
      const fichiersLocal = pontJacquard && niveau !== 'lecture' && provider.outils_fichiers !== false && !principalCourt;
      let avecFichiers = l => l, consigneFichiers = '';
      if (fichiersLocal) {
        const g = agentConfig({ ...provider, type: 'agy-cli' }, { thread, niveau, project_id, task_id });
        const envGarde = { ...g.env, ...g.mcpConfig.mcpServers.jacquard.env, JACQUARD_OUTILS: (g.tools || []).join(','), ...(g.hooksSettings?.sandbox ? { JACQUARD_BAC_BASH: JSON.stringify(g.hooksSettings.sandbox) } : {}) };
        avecFichiers = l => avecOutilsFichiers(l, { mcp: join(root, 'server', 'mcp-fichiers.mjs'), env: envGarde, cwd: dirLocal, court: !!court }); // même dossier que les outils de fichiers locaux
        consigneFichiers = ' chercher trouve un mot dans tout le projet ; modifier_fichier remplace un passage exact ; commande lance un test ou un script (bac à sable sans réseau) : lance-la pour VÉRIFIER avant de dire que c\'est fait.';
      }
      const extraLong = 'Tu as des outils (lister_fichiers, lire_fichier, ecrire_fichier, afficher_fichier, chercher_archive). Pour créer ou montrer un fichier, tu DOIS appeler l\'outil : n\'écris jamais « j\'ai créé » sans l\'avoir fait. Pour montrer un fichier à l’utilisateur, appelle afficher_fichier (il s\'affiche dans la conversation, sous ta réponse) au lieu de recopier son contenu.' + (pontJacquard ? ' Les autres outils de Jacquard ne sont pas tous listés : chercher_outil donne leur catalogue et leur mode d\'emploi, utiliser_outil les appelle.' : '') + consigneFichiers;
      const extraCourt = principalCourt ? 'Pour montrer un fichier à l’utilisateur, appelle afficher_fichier (il s\'affiche dans la conversation, sous ta réponse).'
        : 'Pour créer ou montrer un fichier, appelle l\'outil (ecrire_fichier ; afficher_fichier l\'ouvre à côté de la conversation) : n\'écris jamais « j\'ai créé » sans l\'avoir fait.' + (fichiersLocal ? ' commande lance un test ou un script (bac à sable sans réseau) : lance-la pour vérifier avant de dire que c\'est fait.' : '');
      const sansEcriture = l => principalCourt ? { ...l, defs: l.defs.filter(d => d.name !== 'ecrire_fichier'), exec: (n, a, c) => n === 'ecrire_fichier' ? Promise.reject(new Error('la conversation principale n\'écrit pas de fichier : délègue avec lancer_fil')) : l.exec(n, a, c) } : l;
      return { cwdFil: chantier?.dir, chantier, extraSystem: court ? extraCourt : extraLong, localTools: avecFichiers(avecJacquard(sansEcriture(outilsLocaux({ dir: dirLocal, niveau, ecritureSous: seulDonnees ? 'donnees' : null, db, owner: racine?.owner_id, sensible: !!proj?.sensible,
        // Image lue par lire_fichier (02/12, capacités) : décrite par un abonnement qui voit, jamais pour un projet sensible ni un fil incognito.
        decrireImage: proj?.sensible || thread?.incognito ? null : (img, q) => { const d = descripteurAbonnement(Object.values(getProviders().byId || {}).filter(p => !p.local)); if (!d) throw new Error('aucun abonnement qui voit les images'); return d(img, q); },
        // Écritures des modèles locaux : copie avant (retour arrière ↶), journal du garde, et en mode Demander une carte
        // avant d'écraser un fichier existant (banc E05 du 25/11 : notes.md vidé sans trace ni accord).
        snapDir: join(root, 'data', 'instantanes'), mode: thread.permissions || 'auto',
        journal: e => journalGarde?.noter({ ...e, fil: thread.id, projet: project_id }),
        demander: demanderAccord ? (o => demanderAccord({ proprio: racine?.owner_id || 'proprio', from: project_id, th: thread.id, ...o })) : null,
        onAfficher: chemin => emit({ type: 'afficher', project_id, chemin, from_thread: thread.id }) })))) };
    }
    return {};
  }

  // Connecteurs cochés pour le projet mais pas donnés à l'agent dans ce tour, avec la raison (même logique qu'agentConfig).
  function connecteursIndisponibles(provider, thread, project_id, niveau) {
    const proj = db.getProject(project_id);
    const cat = getRegles().connecteurs || {};
    let ids = []; try { ids = connecteursEffectifs(db, project_id, cat); } catch {}
    if (!ids.length) return '';
    const H = harnais.effectif(project_id);
    const raison = provider.type !== 'claude-cli' ? `le modèle ${provider.nom || provider.id} n'a pas les connecteurs (seul Claude les a)`
      : thread.incognito ? 'fil incognito' : proj?.sensible ? 'projet sensible' : null;
    // 10/12 (test P7) : un connecteur disponible (coché, ou Google disponible partout) que ce moteur ne peut pas utiliser
    // est TOUJOURS signalé. Pour un autre modèle que Claude, on précise que les outils Google de Jacquard restent là.
    const aideGoogle = provider.type !== 'claude-cli' && ids.some(i => estCleGoogle(i)) ? ' ; les outils Google de Jacquard (mails, agenda, Drive) restent utilisables' : '';
    if (raison) return `${ids.map(i => cat[i]?.nom || i).join(', ')} (${raison}${aideGoogle})`;
    const out = [];
    for (const id of ids) {
      if (H.connecteurs && !H.connecteurs.includes(id)) out.push(`${cat[id]?.nom || id} (retiré par le harnais du projet)`);
      else if (H.reseau !== 'libre' && id === 'navigateur_actions') out.push(`${cat[id]?.nom || id} (réseau du harnais : ${H.reseau})`);
      else if (H.reseau === 'aucun' && id === 'navigateur') out.push(`${cat[id]?.nom || id} (pas de réseau dans ce projet)`);
      else if (niveau === 'lecture' && (cat[id]?.brouillon || []).length) out.push(`${cat[id]?.nom || id} : brouillons (niveau Lecture)`);
    }
    return out.join(', ');
  }

  // Clé de session : une par modèle pour Claude (changer de modèle repart d'un contexte court, pas de tout l'historique).
  function cleSession(provider, model) {
    if (provider.compteCodex && provider.compteCodex !== 'defaut') return `${provider.id}:profil:${provider.compteCodex}`;
    return provider.type === 'claude-cli' ? `${provider.id}:${model || 'defaut'}` : provider.id;
  }
  const conv = m => m.role === 'user' || m.role === 'assistant';
  // Changement de modèle en plein fil (idée T3 Code, 30/11) : le nouveau modèle reçoit un dossier de reprise tiré du fil
  // (décisions, demandes de l’utilisateur, fichiers, état ; filCtx.dossierBascule) + les derniers messages mot pour mot, le tout
  // borné par SA fenêtre. Avant : session reprise après un passage par un autre modèle = 6 derniers messages seulement (le
  // reste coupé à 280 caractères) ; modèle local = tout l'historique sans borne (débordement de sa fenêtre).
  // Mesure : scripts/test-idees-t3.mjs. JACQUARD_BASCULE_ANCIEN=1 : ancien comportement (variable de mesure seulement).
  const basculeActive = () => process.env.JACQUARD_BASCULE_ANCIEN !== '1';
  const nomModele = (provider, model) => {
    const m = String(model || '');
    const fam = /(opus|sonnet|haiku|fable)/i.exec(m)?.[1];
    if (fam) return fam[0].toUpperCase() + fam.slice(1).toLowerCase();
    return m ? `${m}${provider?.nom && !m.toLowerCase().includes(String(provider.nom).toLowerCase()) ? ` (${provider.nom})` : ''}` : (provider?.nom || provider?.id || 'autre modèle');
  };
  function basculeDe(avant, provider, model) {
    if (!avant?.provider) return null;
    if (avant.provider === provider.id && String(avant.model || '') === String(model || '')) return null;
    return { de: { provider: avant.provider, model: avant.model || null }, vers: { provider: provider.id, model: model || null } };
  }
  // Défaut #34 (29-30/11) : un message de l’utilisateur dont le tour a échoué AVANT l'agent (« ⚠️ Erreur » seule) était ensuite
  // donné comme contexte « déjà traité » : l'agent le croyait perdu. Il est maintenant repris comme message à traiter
  // (server/non-transmis.mjs), jusqu'à la première vraie réponse.
  const rattrapesNotes = new Set();
  function rattraperNonTraites(thread, newMsgs) {
    let r = [];
    try { r = messagesNonTraites(db.raw.prepare(`SELECT * FROM messages WHERE thread_id = ? AND masque IS NULL ORDER BY id DESC LIMIT 80`).all(thread.id).reverse(), { exclure: new Set(newMsgs.map(m => m.id)) }); } catch {}
    const cle = r.map(m => m.id).join(',');
    if (r.length && !rattrapesNotes.has(cle)) {
      rattrapesNotes.add(cle);
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${r.length} message${r.length > 1 ? 's' : ''} de l’utilisateur resté${r.length > 1 ? 's' : ''} sans réponse (tour en erreur) repris dans ce tour : #${r.map(m => m.id).join(', #')}`, niveau: 'alerte' });
    }
    return r;
  }
  // Avis de l’utilisateur (1 à 5 étoiles au bouton, server/avis.mjs) sur la réponse qui précède ce tour : dit à l'agent une fois.
  const avisDits = new Set();
  function avisPrecedent(thread, newMsgs) {
    try {
      const premier = Math.min(...newMsgs.map(m => Number(m.id) || Infinity));
      if (!Number.isFinite(premier)) return '';
      const r = db.raw.prepare(`SELECT id, meta FROM messages WHERE thread_id = ? AND id < ? AND role = 'assistant' AND author != 'verificateur' AND masque IS NULL ORDER BY id DESC LIMIT 1`).get(thread.id, premier);
      const a = r && (JSON.parse(r.meta || '{}') || {}).avis;
      if (!a || a.source !== 'bouton' || !(a.etoiles || a.note) || avisDits.has(`${r.id}|${a.le}`)) return '';
      avisDits.add(`${r.id}|${a.le}`); if (avisDits.size > 2000) avisDits.delete(avisDits.values().next().value);
      const n = a.etoiles ? `${a.etoiles}/5` : a.note > 0 ? '👍' : '👎';
      return `\n\n[Avis de l’utilisateur sur ta réponse précédente : ${n}${a.commentaire ? ` — « ${String(a.commentaire).slice(0, 600)} »` : ''}${a.note < 0 || a.commentaire ? ". Tiens-en compte d'abord." : ''}]`;
    } catch { return ''; }
  }
  function buildRequest(provider, thread, newMsgs0, { systemPrompt, bloc = '', etat = '', etatTour = '', model = null, conso = '', bascule = null }) {
    const newMsgs = [...avecEntete(rattraperNonTraites(thread, newMsgs0)), ...newMsgs0];
    const ids = new Set(newMsgs.map(m => m.id));
    const nouveau = newMsgs.map(m => (m.author === 'proprio' ? m.content : `[${label(m)}]\n${m.content}`)).join('\n\n') + avisPrecedent(thread, newMsgs);
    const nouv = basculeActive();
    const cibles = filCtx.ciblesFil(thread, { provider, model });
    // Budget du dossier de reprise : 10 % de la fenêtre (entre 2 k et 20 k tokens).
    const budgetDossier = Math.min(20000, Math.max(2000, Math.round(cibles.fenetre * 0.10)));
    if (provider.supportsHistory) {
      // Modèles locaux (historique complet à chaque appel) : les plages résumées sont remplacées par leur résumé.
      const items = filCtx.vue(thread.id, { exclure: ids });
      const resumes = items.filter(x => x.type === 'resume').map(x => `[Messages #${x.c.de_message} à #${x.c.a_message}]\n${x.c.resume}`);
      // Borne de la fenêtre (30/11) : au-delà du budget, seuls les derniers messages restent mot pour mot ; le reste passe
      // par le dossier de reprise (donné aussi quand le modèle vient de changer).
      let garder = null;
      if (nouv) {
        const convs = items.filter(x => x.type === 'message');
        const budget = Math.max(2000, cibles.budgetVueTokens - budgetDossier);
        let t = 0; garder = new Set();
        for (let i = convs.length - 1; i >= 0; i--) { const n = tokensDe(convs[i].m.content) + 10; if (t + n > budget && garder.size) break; garder.add(convs[i].m.id); t += n; }
        if (garder.size === convs.length) garder = null;
      }
      const dossier = nouv && (bascule || garder) ? filCtx.dossierBascule(thread, { exclure: ids, de: bascule?.de, vers: bascule?.vers, budgetTokens: budgetDossier }) : '';
      const history = [{ role: 'system', content: [systemPrompt, bloc, resumes.length ? `# Résumé de ce qui précède dans ce fil\n${resumes.join('\n\n')}` : '', dossier].filter(Boolean).join('\n\n') }];
      for (const it of items) {
        if (it.type !== 'message') continue;
        if (garder && !garder.has(it.m.id)) continue;
        const m = it.m;
        if (m.role === 'user') history.push({ role: 'user', content: m.author === 'proprio' ? m.content : `[${label(m)}]\n${m.content}` });
        else history.push({ role: 'assistant', content: m.author === provider.id ? m.content : `[réponse de ${label(m)}]\n${m.content}` });
      }
      const et = [etat, etatTour].filter(Boolean).join('\n');
      history.push({ role: 'user', content: [nouveau, et ? `<etat_actuel>\n${et}\n</etat_actuel>` : '', conso].filter(Boolean).join('\n\n') });
      return { history };
    }
    let sess = provider.fullTranscriptEachTurn ? null : db.getProviderSession(thread.id, cleSession(provider, model));
    // Reprise bornée (03/12, server/reprise-bornee.mjs) : session au-dessus du seuil (compaction non faite) → session neuve.
    // Second audit du 03/12 (défaut 13) : décidée AVANT l'élagage à froid (inutile si la session n'est pas reprise), sur le
    // contexte mesuré de CETTE session et le seuil de SON modèle ; seule cette session est oubliée, pas celles des autres modèles.
    if (sess) { try { const t0 = db.getThread(thread.id) || thread; const mes = contexteDeSession(db.raw, { threadId: thread.id, sessionId: sess.session_id, provider: provider.id, model, contexteFil: t0.contexte_tokens }); const d = decisionReprise({ sess, contexteTokens: mes?.tokens, cibles: filCtx.ciblesFil(thread, { provider, model: mes?.model ?? model, socle: socles.get(thread.id) || 0 }), reglages: (reglages() || {}).compaction || {}, inactifMs: inactiviteSession(db.raw, { threadId: thread.id, sessionId: sess.session_id }) }); if (d.neuve) { db.clearProviderSession(thread.id, cleSession(provider, model)); sess = null; soclesAttente.add(thread.id); logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: texteRepriseBornee(d) }); } } catch (e) { console.error('reprise bornée', e.message); } }
    // Lot 3 de l'audit tokens (07/12, server/reprise-bornee.mjs) : session Codex rejouée en entier à chaque appel interne et
    // jamais mesurée → plafonds de reprise (relance automatique au-delà de 3 M lus, même relance qu'avant, 8 M, 8 tours).
    if (sess && SESSION_CUMULEE.has(provider.type)) { try { const d = decisionRepriseCumulee({ stats: statsSession(db.raw, { threadId: thread.id, sessionId: sess.session_id }), auto: newMsgs0.every(m => m.author !== 'proprio'), texte: newMsgs0.map(m => m.content).join('\n\n'), reglages: (reglages() || {}).compaction || {} }); if (d.neuve) { db.clearProviderSession(thread.id, cleSession(provider, model)); sess = null; soclesAttente.add(thread.id); logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: texteRepriseCumulee(d) }); } } catch (e) { console.error('reprise cumulée', e.message); } }
    // Élagage à froid (01/12) : session Claude Code reprise après plus d'une heure (cache perdu) → vieilles sorties d'outils
    // retirées avant la réécriture du cache (server/fil-contexte.mjs, elaguerAFroid).
    if (sess && provider.type === 'claude-cli') { try { filCtx.elaguerAFroid(db.getThread(thread.id) || thread, sess.session_id); } catch (e) { console.error('élagage à froid', e.message); } }
    let prompt = nouveau;
    if (sess) {
      // Session reprise : seulement ce qu'elle n'a pas vu (autres modèles, agents, messages automatiques).
      const unseen = db.listMessages(thread.id).filter(m => conv(m) && !ids.has(m.id) && m.id > sess.last_message_id);
      if (nouv && bascule && unseen.length) {
        // Ce modèle reprend sa session après un passage par un autre : tout ce qu'il n'a pas vu, mot pour mot dans la limite
        // de sa fenêtre (avant : 6 messages, le reste coupé à 280 caractères), et le dossier de reprise.
        const dossier = filCtx.dossierBascule(thread, { exclure: ids, de: bascule.de, vers: bascule.vers, budgetTokens: budgetDossier });
        const vueTxt = filCtx.texteVue(unseen.map(m => ({ type: 'message', m })), { budgetTokens: Math.max(2000, cibles.budgetVueTokens - budgetDossier) });
        prompt = `<contexte>\nCONTEXTE SEULEMENT : le fil a continué avec un autre modèle depuis ta dernière réponse. Ces messages ont déjà été traités ; n'y réponds pas.\n\n${dossier}\n\n#### Échanges depuis ta dernière réponse\n${vueTxt}\n</contexte>\n\n<nouveau_message>\n${nouveau}\n</nouveau_message>\n\nRéponds uniquement au nouveau message ci-dessus.`;
      } else if (unseen.length) prompt = `<contexte>\nCONTEXTE SEULEMENT : échanges du fil depuis ta dernière réponse, avec d'autres modèles ou agents. Ces messages ont déjà été traités ; n'y réponds pas.\n\n${transcript(unseen)}\n</contexte>\n\n<nouveau_message>\n${nouveau}\n</nouveau_message>\n\nRéponds uniquement au nouveau message ci-dessus.`;
      // La mémoire du projet a changé depuis le dernier tour de cette session (autre agent, l’utilisateur) : on le signale.
      const vu = db.raw.prepare(`SELECT created_at FROM messages WHERE id = ?`).get(sess.last_message_id)?.created_at;
      const mod = contexte.memoireModifiee(thread.project_id);
      if (vu && mod && mod > vu) etatTour = `${etatTour}${etatTour ? ' ' : ''}memoire.md a changé depuis ton dernier tour : relis-la (lire_memoire) si c'est utile pour la demande.`;
    } else {
      // Session neuve : bloc du projet (index et versions courtes), puis la vue du fil (résumés + messages non résumés).
      const items = filCtx.vue(thread.id, { exclure: ids });
      const parts = [];
      if (bloc) parts.push(`<contexte_projet>\n${bloc}\n</contexte_projet>`);
      const dossier = nouv && bascule && items.length ? filCtx.dossierBascule(thread, { exclure: ids, de: bascule.de, vers: bascule.vers, budgetTokens: budgetDossier, resumes: !items.some(i => i.type === 'resume') }) : '';
      if (items.length) parts.push(`<contexte>\nCONTEXTE SEULEMENT : historique de ce fil, peut-être écrit par d'autres modèles (les parties anciennes sont résumées). Ces messages ont déjà été traités ; n'y réponds pas.\n\n${dossier ? `${dossier}\n\n#### Derniers messages (mot pour mot)\n` : ''}${filCtx.texteVue(items, { budgetTokens: Math.max(2000, cibles.budgetVueTokens - (dossier ? budgetDossier : 0)) })}\n</contexte>`);
      if (parts.length) prompt = `${parts.join('\n\n')}\n\n<nouveau_message>\n${nouveau}\n</nouveau_message>\n\nRéponds uniquement au nouveau message ci-dessus.`;
    }
    // L'état courant (niveau de sécurité, consigne du tour…) est redonné à chaque tour : les sessions reprises gardent sinon
    // l'ancien. Socle (29/11) : tout ce qui change d'un tour à l'autre (état, heure, consommation) va en FIN de message ;
    // le début (bloc du projet, historique) reste identique d'une session à l'autre pour le cache.
    // Session reprise dont l'état stable n'a pas changé depuis le tour précédent : il est déjà dans son historique.
    const cleEtat = `${thread.id}:${cleSession(provider, model)}`;
    const memeEtat = !!sess && !!etat && etatsEnvoyes.get(cleEtat) === etat;
    if (etat) etatsEnvoyes.set(cleEtat, etat);
    const etatTxt = [memeEtat ? '' : etat, etatTour].filter(Boolean).join('\n');
    if (etatTxt) prompt = `${prompt}\n\n<etat_actuel>\n${etatTxt}\n</etat_actuel>`;
    // Carnet du fil (mémoire courte, server/carnet.mjs) : redonné à chaque tour, en fin de message (hors du préfixe en cache).
    // Session reprise et carnet inchangé depuis le dernier envoi : il est déjà dans son historique, un rappel d'une ligne suffit.
    try {
      const c = blocCarnet({ db, projectDir: contexte.projectDir, planDe: id => planFil.lire(id), running }, thread);
      if (c) {
        const cle = `${thread.id}:${cleSession(provider, model)}`;
        const deja = !!sess && carnetsEnvoyes.get(cle) === c;
        carnetsEnvoyes.set(cle, c);
        prompt = `${prompt}\n\n${deja ? `<carnet_du_fil>inchangé depuis ton dernier tour (${(c.match(/chemin="([^"]+)"/) || [])[1] || 'voir plus haut'})</carnet_du_fil>` : c}`;
      }
    } catch (e) { console.error('carnet du fil', e.message); }
    // Nouvelles des sous-fils (server/sous-fils-resume.mjs) : ce que les sous-fils ont fait depuis le dernier tour de ce fil.
    try {
      const depuis = db.raw.prepare(`SELECT MAX(created_at) d FROM messages WHERE thread_id = ? AND role = 'assistant'`).get(thread.id)?.d || null;
      const n = blocSousFils({ db, projectDir: contexte.projectDir, running }, thread, { depuis });
      if (n) prompt = `${prompt}\n\n${n}`;
    } catch (e) { console.error('nouvelles des sous-fils', e.message); }
    if (conso) prompt = `${prompt}\n\n${conso}`;
    return { prompt, sessionId: sess?.session_id };
  }

  // ---------- Filet : pause ----------
  // Le fil passe en « pause_filet » : rien n'est perdu (fiche de passation écrite) ; l’utilisateur reprend d'un clic (ou en écrivant).
  function marquerPause(thread, { task_id = null, raison, detail = null, erreurs = null } = {}) {
    db.raw.prepare(`UPDATE threads SET etat = 'pause_filet' WHERE id = ?`).run(thread.id);
    // Point 25 (07/12) : la liste complète des erreurs qui ont déclenché la pause (outil, message court, heure) est gardée dans
    // l'événement du fil, le journal et la carte ; le texte en montre les 10 dernières.
    const liste = Array.isArray(erreurs) && erreurs.length ? erreurs : null;
    const texte = textePause(raison, detail || raison) + (liste ? `\n\nErreurs qui l'ont déclenchée (${liste.length}) :\n${lignesErreurs(liste).map(l => `- ${l}`).join('\n')}` : '');
    const ev = filCtx.evenement(thread, texte, { pause_filet: { raison, detail, task_id, ...(liste ? { erreurs: liste } : {}) } });
    logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte, niveau: 'alerte', ...(liste ? { detail: { erreurs: liste } } : {}) });
    emit({ type: 'pause_filet', thread_id: thread.id, project_id: thread.project_id, task_id, raison, message_id: ev.id, texte, ...(liste ? { erreurs: liste } : {}) });
    emit({ type: 'thread', thread: db.getThread(thread.id) });
    return ev;
  }
  // Filet anti-boucle (06/12) : une seule fois par blocage — pause du fil (carte « T'attend ») et fiche Évolution.
  function signalerRelances(thread, ra) {
    const detail = texteRelances(ra);
    try { marquerPause(thread, { raison: 'relances', detail }); } catch (e) { console.error('filet relances (pause)', e.message); }
    try {
      crochets.ficheRelances?.({ thread, titre: `Fil relancé en boucle sans progrès : ${String(thread.title || thread.id).slice(0, 80)}`,
        constat: `${detail} sur le fil ${thread.id} (${thread.kind || 'fil'}). Pause posée, plus de relance tant que l’utilisateur n'écrit pas ou ne clique pas « Reprendre ».`,
        proposition: 'Trouver qui relance ce fil (chien de garde, réveil, suite, agent) et pourquoi il ne progresse pas.' });
    } catch (e) { console.error('filet relances (fiche)', e.message); }
  }
  // Dépense des N dernières minutes du fil, enfants compris (lignes fiables seulement) : base du filet « consommation ».
  function depenseRecente(thread, minutes) {
    try { return budgets.depenseFil(thread.id, new Date(Date.now() - (minutes || 15) * 60e3).toISOString()).usd; } catch { return 0; }
  }
  // Date et heure de Paris, en fin de message (vitesse A16) : « quelle heure est-il ? » ou « quel jour ? » sans lancer d'outil.
  // En fin de message seulement : le début du prompt reste stable pour le cache.
  function maintenant() {
    const d = new Date();
    return `<maintenant>${d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })} (heure de Paris)</maintenant>`;
  }
  // Bloc <consommation> donné à l'agent en fin de message : quotas des abonnements et part du fil (enfants compris).
  function blocConsommation(thread, provider, task_id = null) {
    try {
      const task = task_id ? db.getTask(task_id) : null;
      const lim = task ? budgets.limiteTache(task) : budgets.limiteFil(thread);
      const d = task ? budgets.depenseTache(task.id) : budgets.depenseFil(thread.id, lim.periode === 'jour' ? new Date(Date.now() - 86400e3).toISOString() : null);
      const noms = Object.fromEntries(getProviders().list.map(p => [p.id, String(p.nom || p.id).replace(/\s*\(.*\)$/, '')]));
      // 01/12 (oral d'anglais arrêté après 5 versions, « allocation épuisée ») : dans un fil où l’utilisateur écrit lui-même, l'allocation
      // n'est qu'un repère (il décide) : l'agent prévient du coût au lieu de rendre la main.
      const direct = !task && db.raw.prepare(`SELECT author FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(thread.id)?.author === 'proprio';
      return partQuota.ligneAgent({ quotas: quotasConnus, fil: { usd: d.usd, tours: d.tours, tokens: d.tokens, allocation: lim, jour: lim.periode === 'jour', direct }, provider: provider.id, noms });
    } catch { return ''; }
  }

  // ---------- Budget atteint (ancien, plus déclenché : gardé pour les anciens évènements) ----------
  // Le fil (ou la tâche) passe en « budget atteint » : rien ne repart sans l’utilisateur, qui choisit « continuer avec +X » ou
  // « arrêter » (demande dans la file « En attente de toi »).
  function marquerBudgetAtteint(thread, { task_id = null, eb = null, filet = false } = {}) {
    eb = eb || (task_id ? budgets.etatTache(task_id) : budgets.etatFil(thread.id));
    db.raw.prepare(`UPDATE threads SET etat = 'budget_atteint' WHERE id = ?`).run(thread.id);
    const lim = eb?.limite || {}, dep = eb?.depense || {};
    const borne = eb?.borne_par ? ' (borné par le budget du fil qui l\'a lancé)' : '';
    let texte = `⏸ Budget atteint${task_id ? ` pour la tâche #${task_id}` : ''} : ${dep.usd != null ? eurTexte(dep.usd) : ''}${lim.usd != null ? ` / ${eurTexte(lim.usd)}` : ''}${lim.tokens != null ? ` · ${Math.round((dep.tokens || 0) / 1000)} k / ${Math.round(lim.tokens / 1000)} k tokens` : ''} (équivalent API, indicatif)${borne}. Le travail est arrêté proprement : continue avec un budget plus grand, ou arrête.`;
    const texteFilet = `⏸ Filet anti-emballement${task_id ? ` (tâche #${task_id})` : ''} : ${dep.usd != null ? eurTexte(dep.usd) : ''} dépensés, soit plus de ${FILET_FACTEUR}× l'allocation${lim.usd != null ? ` de ${eurTexte(lim.usd)}` : ''} (équivalent API, indicatif). Ça ressemble à une boucle : le fil est mis en pause, même moteur, rien n'est perdu. Écris dans le fil ou continue pour reprendre.`;
    if (filet) texte = texteFilet;
    const ev = filCtx.evenement(thread, texte, { budget: { task_id, limite: lim, depense: dep, borne_par: eb?.borne_par || null, type: eb?.type } });
    logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte, niveau: 'alerte' });
    emit({ type: 'budget', thread_id: thread.id, project_id: thread.project_id, task_id, etat: 'atteint', budget: eb, message_id: ev.id, texte });
    emit({ type: 'thread', thread: db.getThread(thread.id) });
    return ev;
  }

  // ---------- Un tour ----------
  /**
   * Ajoute le message (de l’utilisateur ou de Jacquard), fait répondre un modèle, diffuse en direct.
   * sel : 'auto' | 'fournisseur:modèle'. Renvoie le message final de l'assistant (et bloque: 'budget' si rien n'a tourné).
   */
  // Tâches des routines « suivi » et « extraire-faits » : elles lisent et rangent du privé (N3) ; leurs réponses (et celles
  // de leur vérificateur) sont publiées sans lui.
  const estRoutineSuivi = task_id => !!task_id && ROUTINES_SUIVI.includes(db.getTask(task_id)?.origine);
  // Preuves des routines suivi / extraire-faits (server/preuves-routines.mjs) : lectures et faits privés notés par le serveur.
  const preuvesRoutines = createPreuvesRoutines({ dataDir: process.env.JACQUARD_TEST_DIR || join(root, 'data') });
  const relancesPreuves = new Map();
  const remplacerSiN3 = texte => {
    if (!citeN3(texte)) return null;
    const n = compterNiveaux(texte);
    return `Réponse remplacée par Jacquard : elle citait du privé (N3), qui ne sort jamais de Suivi/_prive.\n` +
      `Compte : ${phraseCompte(n)}. Le détail N1/N2 est dans Suivi/journal et Suivi/_propositions.`;
  };
  // joints : messages « Orienter » de l’utilisateur écrits pendant un tour coupé par le délai ; ils partent AVEC la reprise
  // automatique (server/file-messages.mjs, prendreOrienter), affichés à leur place, juste avant la consigne de reprise.
  // author OBLIGATOIRE (30/11) : 'proprio' (ou l'id de l'utilisateur) pour un message tapé, 'jacquard' pour un réveil ou une
  // relance automatique, 'fil:…' / 'projet:…' pour un autre agent. Avant, l'oubli valait « proprio » : un réveil automatique
  // passait pour une demande de l’utilisateur (titre du fil, début de demande, accords).
  async function runTurn({ thread, sel = 'auto', text, author, role = 'chat', kind = 'chat', task_id = null, extraSystem = '', effort = null, reprise_de = null, repriseCause = null, joints = [], sansOutils = false, bilan = false, modeTour = null, canal = null, relaisOrchestration = false, repriseManuelle = false }) {
    const rapportPilote = message => {
      if (!relaisOrchestration) bus.emit('tour_fin_pilote', { thread, message });
    };
    if (!author) throw new Error('runTurn : auteur obligatoire (proprio, jacquard, fil:…)');
    if (running.has(thread.id)) throw new Error('une réponse est déjà en cours dans ce fil');
    if (repriseManuelle) pausesManuelles.delete(thread.id);
    if (pausesManuelles.has(thread.id)) {
      const e = new Error('Fil arrêté manuellement. Écris dans le fil pour reprendre.');
      e.arrete = true;
      throw e;
    }
    if (arreteParGarde(thread.id, author)) { const e = new Error('fil arrêté (arrêt de son arbre ou « Tout arrêter ») : pas de reprise automatique tant que l’utilisateur n’y écrit pas'); e.arrete = true; throw e; }
    // Filet anti-boucle (06/12) : relances automatiques sans progrès au-delà du seuil → refus (les tâches ont leurs essais).
    if (!task_id) {
      const ra = relancesAuto.avant(thread.id, { author, bilan: bilan || sansOutils });
      if (ra) {
        if (ra.premier) { signalerRelances(thread, ra); logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: `Filet anti-boucle : ${texteRelances(ra)} → fil en pause, fiche Évolution notée`, detail: { relances: ra.n, seuil: ra.max } }); }
        const e = new Error(`fil en pause : ${texteRelances(ra)} ; pas de nouvelle relance tant que l’utilisateur n'y écrit pas`); e.arrete = true; e.filetRelances = true; throw e;
      }
    }
    // 08/12 (L’utilisateur : « faut enlever cette merde ») : PLUS AUCUN filet en argent ni en tokens. La dépense reste affichée
    // à titre indicatif ; seule une vraie boucle (même appel, même résultat, N fois de suite : server/filet.mjs) met en pause,
    // avec reprise automatique (chien de garde) et sans montant. Un fil resté « budget atteint » d'avant reprend.
    if (thread.etat === 'budget_atteint') { db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ? AND etat = 'budget_atteint'`).run(thread.id); thread = db.getThread(thread.id); }
    // Plafond de tokens du compte (par mois civil).
    {
      const racine = db.ancestors(thread.project_id)[0];
      const u = racine?.owner_id ? db.raw.prepare(`SELECT plafond_tokens FROM users WHERE id = ?`).get(racine.owner_id) : null;
      if (u?.plafond_tokens) {
        const debut = new Date().toISOString().slice(0, 7) + '-01';
        const used = db.raw.prepare(`SELECT COALESCE(SUM(COALESCE(input_tokens,0) + COALESCE(output_tokens,0)),0) n FROM runs WHERE started_at >= ? AND project_id IN (SELECT id FROM projects WHERE owner_id = ?)`).get(debut, racine.owner_id).n;
        if (used >= u.plafond_tokens) throw new Error(`plafond de tokens du compte atteint pour ce mois (${used} / ${u.plafond_tokens})`);
      }
    }
    // Pas de plafond de budget (26/11) : l'agent gère sa consommation, informé de sa part de quota ; seul le filet
    // (filet.mjs) arrête un vrai emballement.
    const project = db.getProject(thread.project_id);
    const tacheTour = kind === 'tache' && task_id ? db.getTask(task_id) : null;
    // Modèle du tour précédent (changement de modèle en plein fil : dossier de reprise + repère « ↔ passé à … »).
    let basculeQuota = null; // bascule sur quota d'abonnement réel de ce tour (seuils-quota.mjs), pour l'annonce dans le fil
    const choixAvant = thread.choix_modele || null;
    const avantTour = (() => { try { const t0 = db.getThread(thread.id); return t0?.provider ? { provider: t0.provider, model: t0.model || null } : null; } catch { return null; } })();
    // Modèle choisi pour le projet (Pilote ou fils) quand le fil est en « Auto ».
    // Conversation principale de Jacquard : le classement « coordination » ; ailleurs, le modèle choisi pour le projet (Pilote ou fils).
    if (role === 'chat' && !project?.parent_id && thread.kind === 'coordinateur') role = 'coordination';
    // Modèle mémorisé pour ce fil (sélecteur ou outil changer_modele) : il passe avant les choix du projet. Vaut aussi
    // pour les tours lancés par Jacquard lui-même (relais, suite, file d'attente), qui arrivent en « auto ».
    if (sel === 'auto' && ['chat', 'coordination'].includes(role) && thread.choix_modele && thread.choix_modele !== 'auto') sel = thread.choix_modele;
    if (!effort && thread.choix_effort) effort = thread.choix_effort;
    if (sel === 'auto' && role === 'chat') sel = (thread.kind === 'coordinateur' ? project?.modele_pilote : project?.modele_fils) || 'auto';
    // Modèles choisis par le harnais du projet (rôles : coordinateur, travail), si l'interface n'en impose pas.
    if (sel === 'auto' && ['chat', 'coordination'].includes(role)) { const Hm = harnais.effectif(thread.project_id).modeles || {}; sel = (thread.kind === 'coordinateur' ? Hm.coordinateur : Hm.travail) || 'auto'; }
    // Fil principal de Jacquard (30/11, l’utilisateur) : jamais le modèle local ; Claude par défaut (chaîne « coordination »).
    // #81 : vaut aussi pour les Pilotes (fils « coordinateur » des projets) ; le modèle local est réservé aux fils.
    if (localInterdit({ thread, project, task_id, role }) && (SEL_LOCAL.test(String(sel || '')) || selEstLocal(sel, getProviders().byId))) {
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `${role === 'coordination' ? 'Fil principal' : 'Pilote'} : modèle local (${sel}) écarté (réservé aux fils), ${role === 'coordination' ? 'Claude par défaut' : 'Auto'}` });
      sel = 'auto';
    }
    const ac = new AbortController();
    arretsUtilisateur.delete(thread.id); // nouveau tour : l'arrêt précédent est levé
    running.set(thread.id, ac);
    signesDeVie.set(thread.id, Date.now());
    // Délai maximum d'un tour (20 min ; 45 min pour le code, server/delai-tour.mjs) : au-delà, le tour est arrêté proprement.
    // (Instance de test seulement : JACQUARD_TEST_DELAI_TOUR_MS raccourcit ce délai pour vérifier la reprise.)
    const delaiMax = (process.env.JACQUARD_TEST_DIR && Number(process.env.JACQUARD_TEST_DELAI_TOUR_MS)) || delaiTourMin(getRegles().moteur, role === 'code' || estFilDeCode({ thread, project, chantier: thread.project_id === PROJET_CHANTIERS, task_id }) ? 'code' : role) * 60e3;
    const delaiTxt = delaiMax >= 60e3 ? `${Math.round(delaiMax / 60e3)} min` : `${Math.round(delaiMax / 1000)} s`;
    let horsDelai = false;
    const minuteur = setTimeout(() => { horsDelai = true; ac.abort(); logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tour arrêté : délai maximum (${delaiTxt}) dépassé`, niveau: 'alerte' }); }, delaiMax);
    // Avis à 80 % du délai (lot 1, comme le « wrap-up notice » de Hermes) : donné à l'agent au prochain point d'arrêt entre
    // deux outils, sans couper sa réponse : « il te reste ~4 min : termine ou fais le point ». Pas pour un tour de bilan.
    const F0 = finR();
    const avisMs = Math.round(delaiMax * F0.avis_pct / 100);
    const avisMinuteur = F0.actif && !sansOutils ? setTimeout(() => {
      if (ac.signal.aborted) return;
      const ok = fileMsg.systeme(thread.id, texteAvis(delaiMax - avisMs));
      logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info',
        texte: ok ? `Avis à ${F0.avis_pct} % du délai du tour : l'agent est prié de terminer ou de faire le point` : `Avis à ${F0.avis_pct} % du délai non transmis (ce modèle ne reçoit pas de message en cours de tour)` });
      emit({ type: 'avis_delai', thread_id: thread.id, project_id: thread.project_id, transmis: ok });
    }, avisMs) : null;
    // Progrès mesurable (lot 1) : empreinte git du dossier du fil avant le tour ; une vraie demande remet les compteurs à zéro.
    const tourAuto = author === 'jacquard' && RE_SUITE_AUTO.test(String(text || ''));
    if (!tourAuto) { sansProgres.delete(thread.id); relancesTests.delete(thread.id); bilanDemande.delete(thread.id); relancesAchat.delete(thread.id); }
    let dirGitTour = null, gitAvant = null;
    try { dirGitTour = dossierGitFil(thread); gitAvant = empreinteGit(dirGitTour); } catch {}
    let bacTour = null; // bac à sable Bash de l'agent (relance des tests par le serveur avec les mêmes droits)
    emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
    let tourId = null;
    function cloreTour(etat) {
      if (!repriseCause || etat.etat !== 'echec') return fia.tours.fin(tourId, etat);
      return transactionTour(() => {
        const fin = fia.tours.fin(tourId, etat);
        if (fin.changes) signalerNonReprise(reprise_de, thread, repriseCause, 'la tentative de reprise a échoué');
        return fin;
      });
    }
    let compteRelance = false; // filet anti-boucle : ce tour est déjà compté
    let repriseAuto = false; // délai dépassé, reprise automatique prévue (les messages en file restent en file)
    const essaisPar = new Map(); // fournisseur:modèle -> essais faits dans ce tour

    try {
      if (thread.etat === 'budget_atteint' || thread.etat === 'pause_filet') { db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ?`).run(thread.id); thread = db.getThread(thread.id); }
      // Messages joints enregistrés avant la consigne, après la réponse coupée.
      const jointsMsgs = [];
      for (const x of joints) {
        const th = db.getThread(thread.id) || thread;
        const qui = x.author || (th.owner_id && th.owner_id !== 'proprio' ? th.owner_id : 'proprio');
        const m = db.addMessage({ thread_id: thread.id, role: 'user', author: qui, content: x.texte, meta: { avec_reprise: true, attente_id: x.id } });
        try { archive.record(m, thread); } catch {}
        emit({ type: 'message_livre', thread_id: thread.id, project_id: thread.project_id, id: x.id, message_id: m.id });
        emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
        jointsMsgs.push(m);
      }
      joints.poses = true;
      const metaDemande = {
        ...(CONSIGNES_TOUR[modeTour] ? { mode_tour: modeTour } : {}),
        ...(canal ? { canal } : {}), // « telegram » : un message reçu hors de l'interface ne vaut jamais accord
        ...(sansOutils ? { sans_outils: true } : {}),
        ...(bilan ? { tour_bilan: true } : {}),
        ...(sel !== 'auto' ? { tour_sel: sel } : {}),
        ...(effort ? { tour_effort: effort } : {}),
        ...(role !== 'chat' ? { tour_role: role } : {}),
      };
      const userMsg = transactionTour(() => {
        const m = db.addMessage({ thread_id: thread.id, role: 'user', author, content: text,
          meta: Object.keys(metaDemande).length ? metaDemande : null });
        if (repriseCause) fia.tours.marquer(reprise_de, 'repris', repriseCause);
        tourId = fia.tours.debut({ thread_id: thread.id, project_id: thread.project_id, message_id: m.id, kind, reprise_de });
        return m;
      });
      // Ce que l'agent reçoit : la consigne, puis les messages joints (écrits pendant le tour coupé).
      const nouveaux = [userMsg, ...jointsMsgs.map(m => ({ ...m, content: `(Message écrit pendant le tour coupé, à prendre en compte dans cette reprise :)\n${m.content}` }))];
      // Lire le titre courant : un renommage pendant l'attente du tour doit rester en place.
      const courant = db.getThread(thread.id);
      const titre = courant?.title === 'Nouveau fil' && !courant.titre_manuel && author === 'proprio' ? titreParBut(text) : null;
      const titreChange = titre && titre !== courant.title;
      if (titreChange) thread = db.updateThread(thread.id, { title: titre });
      else if (courant) thread = courant;
      archive.record(userMsg, thread);
      emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: userMsg });
      if (titreChange) emit({ type: 'thread', thread });
      ac.signal.throwIfAborted();
      // Une compaction est en cours (fin du tour précédent) : la nouvelle session doit partir du résumé.
      await filCtx.attendre(thread.id);
      // Messages arrivés depuis le dernier tour (boîte aux lettres, autres agents) : inclus dans ce tour.
      // Lot 4 : tour en lecture seule choisi par l’utilisateur (Question, Plan, question « à côté ») : niveau Lecture et rôle Plan
      // pour CE tour seulement (copie locale du fil ; rien n'est écrit en base), consigne dans <etat_actuel>.
      if (CONSIGNES_TOUR[modeTour]) { thread = { ...thread, permissions: 'plan', niveau: 'lecture', mode_tour: modeTour }; extraSystem = [CONSIGNES_TOUR[modeTour], extraSystem].filter(Boolean).join(' '); }
      // Skills proposées selon le sujet du fil (#122, server/skills-proposees.mjs) : une fois par fil, consigne de PROPOSER
      // (ex. « tp-m2 » pour un TP M2), jamais de skill imposée. Messages de l’utilisateur seulement.
      if (author === 'proprio' && crochets.skillsProposees) { try { const sp = crochets.skillsProposees(thread, text); if (sp) extraSystem = [extraSystem, sp].filter(Boolean).join(' '); } catch {} }
      // Avis des agents sur les skills et rôles utilisés (07/12, server/skills-avis.mjs) : une ligne pour CE tour seulement,
      // après un seuil (8 tours, 30 min ou une compaction), jamais de consigne permanente. Pas pour un tour automatique.
      if (crochets.avisSkills && !RE_SUITE_AUTO.test(String(text || ''))) { try { const av = crochets.avisSkills(thread); if (av) extraSystem = [extraSystem, av].filter(Boolean).join(' '); } catch {} }
      // Cadrage d'une demande de livrable (01/12, server/cadrage.mjs) : demande de l’utilisateur, brief d'un coordinateur ou relais
      // d'un fil → contexte trouvé sur le disque, skills, rôles et critères de fin pour CE tour. Jamais pour un tour automatique.
      if (crochets.cadrage && !RE_SUITE_AUTO.test(String(text || ''))) { try { const cd = crochets.cadrage(thread, text, { author }); if (cd) extraSystem = [extraSystem, cd].filter(Boolean).join('\n'); } catch (e) { console.error('cadrage', e.message); } }
      // Consigne propre à un fil, à CHAQUE tour (13/12, bot Jacquard, server/bot.mjs) : ton, état des fils, messagerie autorisée.
      if (crochets.consigneFil) { try { const cf = crochets.consigneFil(thread); if (cf) extraSystem = [extraSystem, cf].filter(Boolean).join('\n\n'); } catch (e) { console.error('consigne du fil', e.message); } }
      const niveau = niveauDe(thread);
      // Difficulté du tour (06/12) : notée pour TOUS les moteurs dans runs.difficulte (runs.niveau reste le niveau de droits).
      let difficulteTour = null; try { difficulteTour = classerDifficulte({ texte: text, kind, role, tache: !!task_id }).niveau; } catch {}
      // Routage par spécialité (02/12, server/routage-skills.mjs) : tour en « auto » d'un fil (pas d'un coordinateur ni d'une
      // routine) → la skill de spécialité reconnue choisit son moteur (préféré, secours, classement) ; modèle EXPLICITE.
      // Constance du moteur (08/12, server/constance-moteur.mjs) : en Auto, un fil repart sur le moteur retenu à son premier
      // tour, sans nouveau tri ; mis de côté seulement s'il est hors service (annoncé), il revient ensuite. Pas pour une tâche.
      const selAutoTour = estSelAuto(sel) && ['chat', 'coordination'].includes(role) && !task_id;
      if (selAutoTour) {
        const retenu = (db.getThread(thread.id) || thread).moteur_retenu;
        if (retenu) {
          const r = moteurRetenu({ retenu, selDemande: sel, byId: getProviders().byId, etat: (p, o) => sante.etat(p, o), charge: (id, m) => chargeQuota(id, m), seuil: getRegles().moteur?.quota_evite_pct ?? 90 });
          if (getProviders().pauses?.[String(retenu).split(':')[0]]) sel = retenu;
          else if (r.sel) sel = r.sel;
          else if (r.oublier) db.updateThread(thread.id, { moteur_retenu: null });
          else logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: texteEcart({ retenu, raison: r.raison }) });
        }
      }
      let specialite = null;
      if ((!sel || sel === 'auto') && crochets.routageSkills && !RE_SUITE_AUTO.test(String(text || ''))) {
        try {
          specialite = await crochets.routageSkills.choisir({ texte: text, project, role, kind: thread.kind, task_id, chantier: thread.project_id === PROJET_CHANTIERS && !thread.incognito });
          if (specialite) {
            sel = specialite.sel;
            if (!effort && specialite.effort) effort = specialite.effort;
            extraSystem = [extraSystem, crochets.routageSkills.consigne(specialite)].filter(Boolean).join(' ');
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info', texte: `Spécialité « ${specialite.skill} » → ${specialite.sel}, effort ${specialite.effort} [${specialite.effort_raison}] (${specialite.exploration ? "essai d'un concurrent" : specialite.place === 'moteur' ? 'moteur préféré' : specialite.place})${specialite.ecartes.length ? ` ; écartés : ${specialite.ecartes.map(e => e.sel).join(', ')}` : ''}`, detail: specialite });
          }
        } catch (e) { console.error('routage skills', e.message); }
      }
      // « Auto » d'un fournisseur (claude:auto, antigravity:auto) : son modèle choisi selon la difficulté de la question,
      // sans appel de modèle (server/difficulte.mjs). L'effort suit le niveau s'il est laissé sur Auto.
      if (/^[\w-]+:auto$/.test(sel) && sel !== 'local:auto') {
        const { byId } = getProviders();
        const fid = sel.split(':')[0];
        const a = await choisirAuto(sel, { texte: text, kind, role, tache: !!task_id, chantier: thread.project_id === PROJET_CHANTIERS && !thread.incognito, coordinateur: thread.kind === 'coordinateur', pilote: estPilote(thread, project), effort, providers: byId });
        logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Auto ${String(byId[fid]?.nom || fid).replace(/ \(.*\)$/, '')} : demande ${a.niveau} → ${a.modele || 'modèle explicite choisi au lancement'}${!effort && a.effort ? `, effort ${a.effort}` : ''}`, detail: { score: a.score, raisons: a.raisons }, niveau: 'info' });
        sel = a.sel;
        if (!effort && a.effort) effort = a.effort;
      }
      // Choix explicite au quota épuisé (08/12, server/bascule-explicite.mjs) : le tour part sur Codex ou Gemini au lieu d'être
      // refusé, annoncé par la ligne « ↔ Moteur » ; le choix du fil reste. Pas pour un codeur d'Évolution (il attend, sel-tache.mjs).
      let chain;
      try { chain = resolveChain(sel, { role, project }); } catch (e) {
        const q = e?.quotaEpuise;
        let codeurEvo = false; try { codeurEvo = !!(task_id && db.raw.prepare(`SELECT 1 FROM evolution_lots WHERE task_id = ?`).get(task_id)); } catch {}
        const sec = q && !codeurEvo ? chaineSecoursQuota({ secours: secoursPour(project), charge: c => chargeQuota(c.provider.id, c.model), seuil: getRegles().moteur?.quota_evite_pct ?? 90, epuise: q.fournisseur }) : [];
        if (!sec.length) throw e;
        chain = sec;
        const pde = getProviders().byId?.[q.fournisseur];
        basculeQuota = { epuise: true, de: { provider: pde }, fenetre: q.fenetre, pct: 100, raison: raisonQuotaEpuise({ nom: pde?.nom || q.fournisseur, fenetre: q.fenetre, resetsAt: q.resetsAt }) };
        logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'alerte', texte: `Modèle choisi (${sel}) au quota épuisé : ce tour part sur ${sec[0].provider.nom || sec[0].provider.id}${sec[0].model ? ` ${sec[0].model}` : ''} — ${basculeQuota.raison}`, detail: { sel, quota: q, vers: sec.map(c => `${c.provider.id}:${c.model}`) } });
      }
      // #81 : chaîne automatique d'une conversation principale ou d'un Pilote sans modèle local (secours compris).
      { const f = filtrerLocaux(chain, { thread, project, task_id, role }); if (f.retires.length) { if (!f.chain.length) throw new Error('le modèle local est réservé aux fils (tâches simples) : aucun autre modèle disponible pour cette conversation'); chain.splice(0, chain.length, ...f.chain); } }
      // Capacités exigées par la demande (02/12, server/capacites-moteurs.mjs) : image jointe → un moteur qui voit (ou dont
      // Jacquard relaie la vue), recherche web → un moteur qui cherche sur le web. Sinon le moteur capable passe devant,
      // pris dans la chaîne automatique du rôle au besoin, au lieu de laisser le tour échouer ou répondre à l'aveugle.
      try {
        const besoins = besoinsDuTour(text);
        if (besoins.size) {
          let secours = []; try { secours = resolveChain('auto', { role, project }); } catch {}
          // Secours d'une capacité manquante : Gemini puis Codex avant Claude (04/12, quota Claude serré).
          secours = trierSecours([...secoursHorsClaude({ besoins: [...besoins] }), ...secours]);
          const relaisVision = !thread.incognito && !project?.sensible && !db.ancestors(thread.project_id).some(a => a.sensible);
          const oc = ordonnerParCapacites(chain, besoins, { secours: filtrerLocaux(secours, { thread, project, task_id, role }).chain, relaisVision });
          if (oc.change) { chain.splice(0, chain.length, ...oc.chain); logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info', texte: `Capacités : ${oc.manque.map(nomCapacite).join(' et ')} → ${oc.vers} (le modèle prévu ne sait pas le faire)`, detail: { besoins: [...besoins], manque: oc.manque } }); }
        }
      } catch (e) { console.error('capacités des moteurs', e.message); }
      // #54 (30/11) : chaîne automatique qui commence par Opus alors que le travail ne l'exige pas (administratif, veille,
      // extraction, conception simple, code non difficile) → Sonnet ou Haiku devant, Opus en secours. Jamais pour un
      // coordinateur (principal ou pilote) ni la coordination (plancher Opus de l’utilisateur), ni un choix explicite.
      if ((!sel || sel === 'auto') && !project?.sensible) {
        const al = allegerChaine(chain, { texte: text, role, kind, tache: !!task_id, coordinateur: thread.kind === 'coordinateur', pilote: estPilote(thread, project), chantier: thread.project_id === PROJET_CHANTIERS && !thread.incognito });
        if (al) { chain.splice(0, chain.length, ...al.chain); if (!effort && al.effort) effort = al.effort; logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info', texte: `Modèle économe : ${al.raison} → Claude ${al.vers} au lieu d'${al.de} (Opus en secours)`, detail: { role, genre: al.genre, niveau: al.niveau } }); }
      }
      // Tours de fond (06/12, server/gaspillage.mjs) : un tour qui ne vient pas de l’utilisateur (relance, agent, routine) ne part
      // pas sur Opus pour lire, trier ou résumer : Sonnet devant, Opus en secours ; Opus garde décisions et correctifs.
      // Seulement en « auto » (aucun choix manuel touché), jamais pour un coordinateur ; le modèle exact reste tracé au tour.
      if ((!sel || sel === 'auto') && !project?.sensible) {
        const cf = chaineFond(chain, { author, role, kind, texte: text, tache: !!task_id, coordinateur: thread.kind === 'coordinateur', reglage: (reglages() || {}).modele_fond || {} });
        if (cf) { chain.splice(0, chain.length, ...cf.chain); logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info', texte: `Modèle de fond : ${cf.raison} → Claude ${cf.vers} au lieu d'${cf.de} (Opus en secours)`, detail: { role, author: String(author).slice(0, 40), de: cf.de, vers: cf.vers } }); }
      }
      if (!sel || sel === 'auto') basculeQuota = await basculeQuotaTour(chain, { role, project, thread, text, kind, task_id });
      // Prompt système STABLE d'un tour à l'autre (socle, 29/11) : la consigne propre à ce tour (extraSystem, ex. relais des
      // fils) part en fin de message, dans <etat_actuel>, et non plus dans le système (qui précède tout l'historique dans le cache).
      // Lot 7 : rôle du principal ou du pilote (affectation, server/roles.mjs) ajouté au prompt système (stable lui aussi).
      let blocRole = '', blocRoleCourt = ''; try { const ri = roleDuFil(db, thread, { root, projectDir: id => contexte.projectDir(id), task_id }); if (ri?.def && ri.source !== 'fil') { blocRole = blocRoleSysteme(ri.def); if (ri.def.id !== 'jacquard-principal') blocRoleCourt = `# Rôle : ${ri.def.nom}\n${ri.def.court || ri.def.description || ''}`.trim(); } } catch {}
      const systemPrompt = [contexte.systemPrompt({ project_id: thread.project_id, niveau, incognito: !!thread.incognito, threadKind: thread.kind }), blocRole].filter(Boolean).join('\n\n');
      const patronFil = project?.kind === 'racine' && project?.owner_id === 'proprio' && !thread.incognito && !project?.sensible;
      const coordFil = patronFil && thread.kind === 'coordinateur' && !task_id;
      let skillsIndex = [];
      // Skills vivants (30/11, server/skills-vivants.mjs) : le mieux classé d'abord, exploration, sortis retirés.
      if (coordFil) { try { skillsIndex = competences.lister(thread.project_id); skillsIndex = crochets.ordonnerSkills ? crochets.ordonnerSkills(skillsIndex, thread) : skillsIndex; } catch {} }
      const bloc = contexte.blocSession({ project_id: thread.project_id, niveau, incognito: !!thread.incognito, threadKind: thread.kind, skills: skillsIndex });
      // Modèles locaux (30/11) : version courte du prompt système et du bloc de session (promptCourt), calculée à la demande.
      let court = null;
      const versionCourte = () => court || (court = {
        systemPrompt: [contexte.systemPrompt({ project_id: thread.project_id, niveau, incognito: !!thread.incognito, threadKind: thread.kind, court: true }), blocRoleCourt].filter(Boolean).join('\n\n'),
        bloc: contexte.blocSession({ project_id: thread.project_id, niveau, incognito: !!thread.incognito, threadKind: thread.kind, skills: skillsIndex, court: true }),
      });
      const R = getRegles().moteur || {};

      let lastErr = null;
      const echecs = [];
      // Bascule automatique (27/11) : un modèle choisi qui échoue avant d'avoir répondu ou agi est remplacé par la chaîne
      // automatique du même rôle (une seule fois), au lieu de laisser l’utilisateur devant une erreur.
      let bascule = null;
      for (const [rang, { provider, model, relanceVide }] of chain.entries()) {
        if (ac.signal.aborted) break;
        if (chain.length > 1) {
          const st = await disponible(provider);
          if (!st.ok) { lastErr = new Error(`${provider.nom} indisponible`); echecs.push(`${provider.nom} : indisponible (${st.detail || 'pas de réponse'})`); continue; }
        }
        const t0 = Date.now();
        // Mesure de la vitesse : premier signe de vie du modèle (texte, réflexion ou outil) après le lancement.
        let tPremier = null, premierEvt = null;
        const vie = type => { if (tPremier == null) { tPremier = Date.now(); premierEvt = type; } };
        const chrono = () => ({ started_at: new Date(t0).toISOString(), fini_at: new Date().toISOString(), ttft_ms: tPremier != null ? tPremier - t0 : null, premier_evt: premierEvt });
        let out = '', thinking = '', sessionId = null, usage = null, structured = null, arretCli = null, dernierQuota = null;
        const parole = createParoleTour(); // lot E : au plus 2 messages d'avancement, puis silence jusqu'au résultat
        const tools = [];
        // Message livré en cours de tour (agent.injection, plus bas) : seg = où en était la réponse au dernier message posé.
        let canal = null; // canal des messages écrits pendant cet essai (server/file-messages.mjs)
        const seg = { texte: 0, outils: 0, pense: 0, n: 0 };
        const aPoser = [];
        const poser = (force = false) => {
          if (!aPoser.length || !canal) return;
          if (!force && tools.slice(seg.outils).some(t => !('error' in t))) return; // lot d'outils pas fini
          const ids = aPoser.splice(0);
          const morceau = out.slice(seg.texte), outilsM = tools.slice(seg.outils), penseM = thinking.slice(seg.pense);
          if (morceau.trim() || outilsM.length || penseM.trim()) {
            const urlsM = extraireUrlsOutils(outilsM);
            const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: provider.id, model: model || null, content: morceau.trim(), thinking: penseM || null, meta: { tools: outilsM.map(({ input, _urls, ...t }) => t), ...(urlsM.length ? { urls_ouvertes: urlsM } : {}), debut_de_reponse: true, ...prendreMontres(thread.id) } });
            try { archive.record(m, thread); } catch {}
            emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
            seg.n++;
          }
          seg.texte = out.length; seg.outils = tools.length; seg.pense = thinking.length;
          canal.injection.livre(ids);
          emit({ type: 'stream_start', thread_id: thread.id, project_id: thread.project_id, provider: provider.id, model, suite: true });
        };
        const extraits = []; // fin des sorties de tests et de livrer_chantier vus pendant ce tour (contrôle de preuve)
        fia.tours.essai(tourId, { provider: provider.id, model, effort, essais: (essaisPar.get(`${provider.id}:${model}`) || 0) + 1 });
        // Suivi en direct (A7/A11) : taille du contexte et dépense du tour, arrêt propre demandé à l'agent si besoin.
        const vus = []; let ctxCourant = null, arretDemande = null, appelsApres = 0, arretForce = false, detailFilet = null, erreursFilet = null;
        const demanderArret = raison => {
          if (!fileMsg.systeme(thread.id, consigneArret(raison), { urgent: true })) return false;
          arretDemande = raison;
          logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: RAISONS_FILET.includes(raison) ? `Filet : l'agent a continué malgré l'avertissement (${detailFilet || raison}) ; il termine son étape, écrit sa fiche, et le fil sera mis en pause` : `Contexte à ${Math.round((ctxCourant || 0) / 1000)} k tokens : l'agent termine son étape et écrit sa fiche de passation`, niveau: 'alerte' });
          emit({ type: 'arret_demande', thread_id: thread.id, project_id: thread.project_id, raison });
          return true;
        };
        emit({ type: 'stream_start', thread_id: thread.id, project_id: thread.project_id, provider: provider.id, model });
        try {
          const nv = getRegles().niveaux?.[niveau];
          const consigneModePlan = patronFil && thread.permissions === 'plan' ? ' MODE PLAN : tu ne modifies rien et tu ne lances rien ; tu lis, tu analyses, et tu proposes un plan précis (étapes, fichiers, risques) que l’utilisateur validera avant de passer dans un autre mode.' : '';
          // Navigateur partagé ouvert pour ce fil (essai du 01/12 : l'agent cherchait sur Bing, résultats hors sujet).
          const navOuvert = !!controle?.pourFil(thread.id);
          const consigneNav = navOuvert ? " Navigateur partagé OUVERT pour ce fil : l’utilisateur te regarde à droite. Pour chercher, Google : https://www.google.com/search?hl=fr&q=<mots> (jamais Bing ni DuckDuckGo ; jamais de connexion à un compte Google). Page de cookies de Google : « Tout refuser »." : '';
          const etatLong = coordFil ? `Tu es la conversation principale (coordinateur). Tu n'as aucun outil de recherche dans les fichiers, de web ni d'exécution : pour une question courte, tu réponds toi-même (au plus 3 consultations : fiche_projet, chercher_archive, lire_fil, lecture_rapide…) ; un vrai travail, tu le délègues avec lancer_fil ou creer_tache. Au plus ${navOuvert ? (R.etapes_navigateur || 30) : (R.etapes_coordinateur || 4)} étapes par tour.${consigneNav}${consigneModePlan}` : `Niveau de sécurité ACTUEL de ce fil : ${nv?.nom || niveau} — ${nv?.description || ''} Ceci remplace toute mention antérieure de ton niveau.${consigneNav}${consigneModePlan}${thread.incognito ? ' Fil incognito : pas de contexte personnel.' : ''}${patronFil && thread.kind === 'coordinateur' ? " Tu es la conversation principale : tu délègues (lancer_fil, creer_tache) et tu réponds en une ou deux lignes ; tes outils directs se limitent à une lecture légère (fichiers, recherche web, lecture d'une page)." : patronFil ? " Tu es Jacquard, le patron : tu peux tout lire (code de Jacquard compris) et agir partout. Ce qui sort des règles habituelles (écrire hors de ton projet, modifier ton propre code, commandes hors liste, réseau, suppressions) est demandé à l’utilisateur dans son interface : fais simplement l'action. Tu n'attends pas sa réponse : l'action est mise de côté dans « En attente de toi » (une suppression aussi, toujours), tu continues le reste, et quand il valide Jacquard l'exécute et le résultat t'arrive dans ce fil. Ne refais jamais une action en attente. S'il refuse, ne contourne pas. Restent toujours interdits : secrets, envois en son nom (passe par proposer_envoi), connecteurs hors liste." : ''}`;
          // Modèle local (promptCourt) : même sens, en quelques mots (le dernier message est relu à chaque appel).
          const courtP = promptCourt(provider);
          const etat = !courtP ? etatLong : coordFil ? `Conversation principale : réponds court ; un vrai travail se délègue (lancer_fil).${consigneModePlan}` : `Niveau de sécurité ACTUEL de ce fil : ${nv?.nom || niveau} — ${nv?.description || ''} Ceci remplace toute mention antérieure de ton niveau.${consigneModePlan}${thread.incognito ? ' Fil incognito : pas de contexte personnel.' : ''}${patronFil && thread.kind !== 'coordinateur' ? " Tu es Jacquard, le patron : ce qui sort des règles habituelles est mis en attente de l'accord de l’utilisateur par le garde ; ne refais pas une action en attente et, s'il refuse, ne contourne pas. Jamais de secret ni d'envoi en son nom (proposer_envoi)." : ''}`;
          // Connecteurs (Gmail, Agenda…) cochés pour le projet mais absents de CE tour : on le dit à l'agent (et dans
          // l'Activité), au lieu qu'ils disparaissent sans prévenir (point 7, 26/11).
          const indispo = connecteursIndisponibles(provider, thread, thread.project_id, niveau);
          if (indispo) logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Connecteurs indisponibles dans ce tour : ${indispo}`, niveau: 'info' });
          const etatB = `${etat}${F0.actif && F0.bilan_explicite && !coordFil && thread.kind !== 'coordinateur' && !task_id && profilAllege(provider).consigneBilan ? CONSIGNE_BILAN_ETAT : ''}${sansOutils ? ' CE TOUR EST SANS OUTILS : réponds seulement par du texte.' : ''}`;
          const etatC = indispo ? `${etatB} Connecteurs du projet indisponibles dans ce tour : ${indispo}. Si la demande en a besoin, dis-le à l’utilisateur au lieu de chercher un autre chemin.` : etatB;
          typeTour.set(thread.id, provider.type); // qui répond dans ce fil (contrôle visuel par Claude si l'agent ne voit pas)
          const agent = agentConfig(provider, { thread, niveau, project_id: thread.project_id, task_id });
          // (même condition que agentConfig : fil de jacquard-next hors patron, pas en lecture)
          const chP = provider.type === 'openai-local' ? agent.chantier
            : chantiersTaches.has(task_id) ? chantiersTaches.get(task_id)
            : ['claude-cli', 'agy-cli'].includes(provider.type) && !patronFil && niveau !== 'lecture' ? chantierDe(thread, thread.project_id) : null;
          // Remise à jour du chantier sur next à la reprise (server/chantiers.mjs, fiche du 30/11) : dite à l'agent, et dans le
          // fil (message visible + Activité) quand elle a fusionné, échoué sur un conflit ou n'a pas pu se faire.
          const synchro = chP ? chantiers.prendreSynchro(thread.id) : null;
          const phraseSy = synchro ? chantiers.phraseSynchro(synchro) : '';
          if (synchro) {
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: phraseSy.slice(0, 400), niveau: synchro.etat === 'avance' || synchro.etat === 'fusion' ? 'info' : 'alerte' });
            if (synchro.etat !== 'avance') { try { const mSy = db.addMessage({ thread_id: thread.id, role: 'evenement', author: 'jacquard', content: `${synchro.etat === 'fusion' ? '🔄' : '⚠️'} ${phraseSy}`, meta: { chantier_synchro: synchro } }); emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: mSy }); } catch {} }
          }
          const etatCh0 = chP ? `${etatC} TON CHANTIER GIT : ${chP.dir} (branche ${chP.branche}, partie de next ; c'est ton dossier de travail). Tu y modifies le code et tu commites toi-même (git add, git commit -m « … » ; identité déjà réglée, jamais git -c ni push). La copie partagée ${contexte.projectDir(thread.project_id)} est en lecture seule pour le code (écris-y seulement donnees/). Le code de Jacquard (server/, config/, scripts/, docs/) se lit dans ton chantier, jamais sous /app (config et data de /app sont fermés aux agents). Pas de patch ni de commande à faire « Exécuter » par l’utilisateur pour du code : quand c'est prêt et testé, appelle livrer_chantier (fusion dans next par Jacquard, sans clic). À la fin d'un travail de code, termine ta réponse par une ligne « Commit proposé : <message court> » : l’utilisateur le reprend (modifiable) avec le bouton « Valider » de ses modifs. En cas de conflit : git merge next dans ton chantier, résous, commite, relivre. Avant de dire où en est next ou une livraison, appelle etat_chantiers (état réel git). Dans ton Bash (bac à sable), git status peut montrer de faux changements (.env* ou *credentials* illisibles : « unsupported file type » ; fichiers vides du bac) : l'état qui fait foi est ton_chantier.git_status de etat_chantiers, lu hors du bac. Tests : node scripts/tests-cibles.mjs (tests ciblés + suite du garde, environnement propre : lancés à la main depuis ton Bash, les tests héritent des règles de ton garde et peuvent rougir à tort) ; essai de démarrage : node scripts/essai-demarrage.mjs (pas de curl : il est refusé).${phraseSy ? ` ${phraseSy}` : ''}` : etatC;
          const etatCh = provider.type === 'agy-cli' ? `${etatCh0} TES OUTILS : ceux des serveurs MCP « jacquard-fichiers » (lire_fichier, lister_fichiers, chercher, ecrire_fichier, modifier_fichier, commande : git, node, tests, en bac à sable sans réseau) et « jacquard » ; tes outils natifs d'écriture, de commande et de lecture sont coupés (refus normal), n'essaie pas de les utiliser. Tout passe par le garde de Jacquard : un refus du garde est une règle, pas une panne. Agis directement, sans plan ni demande de validation, sauf si l’utilisateur demande un plan.`
            : provider.type === 'openai-local' && chP ? `${etatC} Travaille dans ton chantier Git ${chP.dir}, branche ${chP.branche}. Si l’outil commande est disponible, vérifie tes modifications, commite-les et rends le nom de ta branche et le SHA du commit. ${phraseSy}`.trim()
            : etatCh0;
          // Modèle local : version courte du système et du bloc, et pas de bloc <consommation> (quotas des abonnements : sans
          // objet pour un modèle local, rien n'y est compté).
          // Environnement du tour (écart E3, 1/12) : dossier de travail, où Bash écrit, instantané git lu hors du bac.
          let blocEnv = '';
          if (!sansOutils && !coordFil && (provider.type === 'agy-cli' ? niveau !== 'lecture' : provider.type === 'claude-cli' && (agent.tools || []).includes('Bash')) && getRegles().moteur?.bloc_environnement !== false) {
            try { blocEnv = blocEnvironnement({ cwd: agent.env?.JACQUARD_CHANTIER || agent.cwdFil || contexte.dossierTravail(thread.project_id), ecritureBash: agent.hooksSettings?.sandbox?.filesystem?.allowWrite || null }); } catch {}
          }
          // Point 19 (07/12) : relance d'un tour vide → la consigne courte s'ajoute au message (une seule fois, même moteur).
          const req = buildRequest(provider, thread, relanceVide ? avecConsigneVide(nouveaux) : nouveaux, { ...(courtP ? versionCourte() : { systemPrompt, bloc }), etat: etatCh, etatTour: [extraSystem || '', blocEnv].filter(Boolean).join('\n'), model, conso: [maintenant(), courtP ? '' : blocConsommation(thread, provider, task_id)].filter(Boolean).join('\n'), bascule: basculeDe(avantTour, provider, model) });
          // Antigravity (Gemini) : ses outils natifs sont coupés ; il lit, écrit et lance des commandes par le serveur MCP
          // jacquard-fichiers, sous le garde, comme Claude (server/mcp-fichiers.mjs).
          // .claude technique de Claude Code (seulement un .cc-writes vide) : écarté, jamais supprimé (server/cc-writes.mjs).
          try { const e = ecarterCcWrites(contexte.projectDir(thread.project_id)); if (e) logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Dossier .claude technique de Claude Code (.cc-writes vide) écarté vers ${e.ecarte}`, niveau: 'info' }); } catch (er) { console.error('cc-writes', er.message); }
          if (existsSync(join(contexte.projectDir(thread.project_id), '.claude')) && !claudeTechnique(join(contexte.projectDir(thread.project_id), '.claude'))) throw new Error('un dossier .claude est apparu dans le projet : refus par sécurité (il pourrait changer les réglages de l\'agent)');
          bacTour = agent.hooksSettings?.sandbox || null;
          // #84 : images collées lisibles par Gemini (agy) et le modèle local (server/images-jointes.mjs) ; description par
          // un abonnement qui voit si le modèle local n'a pas la vision, jamais pour un projet sensible ni un fil incognito.
          agent.imagesBases = [...new Set([contexte.projectDir(thread.project_id), contexte.dossierTravail(thread.project_id)].filter(Boolean))];
          if (provider.type === 'openai-local' && !thread.incognito && !db.getProject(thread.project_id)?.sensible && !db.ancestors(thread.project_id).some(a => a.sensible)) agent.decrireImage = descripteurAbonnement(Object.values(getProviders().byId || {}).filter(p => !p.local).sort((a, b) => (a.type === 'claude-cli' ? 0 : 1) - (b.type === 'claude-cli' ? 0 : 1)));
          // Tour de bilan (lot 1) : AUCUN outil, ni natif, ni MCP, ni connecteur (période de grâce de gemini-cli).
          if (sansOutils) { agent.tools = []; agent.connectorTools = []; delete agent.mcpConfig; delete agent.localTools; agent.pluginDir = null; }
          const chDir = agent.env?.JACQUARD_CHANTIER;
          // .cc-writes vide aussi dans le dossier de travail donné au projet (essai TP4 : apparu dans le dossier du TP).
          { const dt = contexte.dossierTravail(thread.project_id); if (dt && dt !== contexte.projectDir(thread.project_id)) { try { ecarterCcWrites(dt); } catch {} } }
          if (chDir) {
            try { ecarterCcWrites(chDir); } catch {}
            if (existsSync(join(chDir, '.claude')) && !claudeTechnique(join(chDir, '.claude'))) throw new Error('un dossier .claude est apparu dans le chantier : refus par sécurité (il pourrait changer les réglages de l\'agent)');
          }
          canal = fileMsg.ouvrirCanal(thread, provider.id);
          // Message livré en cours de tour : posé dans le fil À L'ENDROIT où l'agent l'a lu. Ce que la réponse contient
          // déjà (texte, réflexion, outils) devient un message à part, juste avant lui ; la suite de la réponse vient
          // après. Le point d'arrêt est la FIN du lot d'outils en cours (tous les résultats arrivés), jamais le milieu
          // d'un lot d'outils parallèles ; au plus tard quand l'agent recommence à écrire.
          const injCanal = canal.injection;
          // (Les avis automatiques de Jacquard, ids « s… », ne sont pas affichés : livrés tout de suite, sans couper la réponse.)
          agent.injection = { ...injCanal, livre: ids => {
            const sys = ids.filter(id => String(id).startsWith('s')), vis = ids.filter(id => !String(id).startsWith('s'));
            if (sys.length) injCanal.livre(sys);
            if (vis.length) { aPoser.push(...vis); poser(); }
          } };
          if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort) && ['claude-cli', 'agy-cli', 'codex-cli'].includes(provider.type)) agent.effort = effort;
          // Coordinateur économe (audit du 25/11) : effort bas par défaut, peu d'étapes ; les fils délégués gardent leur effort.
          // Navigateur partagé ouvert par l’utilisateur pour CE fil (essai du 01/12 : « 4 étapes » coupait la navigation) : chaque
          // page vue ou cliquée est une étape ; le plafond du coordinateur passe à etapes_navigateur (30) tant qu'il est ouvert.
          if (coordFil && provider.type === 'claude-cli') { if (!effort) agent.effort = 'low'; agent.maxTurns = controle?.pourFil(thread.id) ? (R.etapes_navigateur || 30) : (R.etapes_coordinateur || 4); }
          const Hp = harnais.effectif(thread.project_id);
          // Effort noté tel qu'il s'applique (06/12, audit des jetons : tours.effort toujours null) : celui passé au moteur, sinon
          // « high » pour antigravity (son défaut, providers/agy-cli.mjs) ou « defaut » (celui du CLI). Relu à la reprise d'un
          // tour coupé : « defaut » n'y est pas un effort valable, donc rien n'est forcé.
          try { db.raw.prepare('UPDATE tours SET effort = ? WHERE id = ?').run(agent.effort || (provider.type === 'agy-cli' ? 'high' : 'defaut'), tourId); } catch {}
          if (Hp.budget.etapes_par_tour && provider.type === 'claude-cli') agent.maxTurns = Math.min(agent.maxTurns || 1e9, Hp.budget.etapes_par_tour);
          // Plus de plafond en dollars (26/11, décision de l’utilisateur) : ni par tour, ni par fil, ni par sous-agent. Le filet
          // ci-dessous n'arrête qu'un vrai emballement (boucle, tour sans fin, consommation anormale), après avoir prévenu l'agent.
          const filet = creerFilet({ seuils: R.filet, part: usd => partQuota.part(usd, provider.id === 'codex' ? 'codex' : 'claude'), baseUsd: depenseRecente(thread, R.filet?.conso_minutes) });
          const agir = a => {
            if (!a) return;
            if (a.type === 'alerte') {
              const ok = fileMsg.systeme(thread.id, a.texte);
              logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Filet : agent prévenu (${a.raison})${ok ? '' : ' — message non transmis (pas d’injection possible)'}`, detail: { texte: a.texte, ...(a.erreurs ? { erreurs: a.erreurs } : {}) }, niveau: 'alerte' });
            } else if (a.type === 'pause' && !arretDemande) { detailFilet = a.texte; erreursFilet = a.erreurs || null; if (!demanderArret(a.raison)) { arretDemande = a.raison; arretForce = true; ac.abort(); } }
          };
          const indices = createIndices(); // une fois par tour et par sujet (server/indices-outils.mjs)
          const ciblesCtx = filCtx.ciblesFil(thread, { provider, model });
          const seuilPassation = ciblesCtx.passation;
          ac.signal.throwIfAborted();
          agent.noterPid = pid => fia.tours.processus(tourId, pid);
          observerProcessus(ac.signal, agent.noterPid);
          const cwd = agent.env?.JACQUARD_CHANTIER || agent.cwdFil || contexte.dossierTravail(thread.project_id);
          for await (const ev of provider.chat({ ...req, systemPrompt, model, cwd, signal: ac.signal, agent })) {
            signesDeVie.set(thread.id, Date.now()); // fil muet (server/fil-muet.mjs) : dernière sortie du fournisseur
            if (ev.type === 'text' || ev.type === 'thinking' || ev.type === 'tool') vie(ev.type);
            // L'agent écrit de nouveau (texte, réflexion) : le lot d'outils est fini, le message livré se pose avant.
            // Nouvel outil : seulement si tous les outils d'avant ont leur résultat (sinon il fait partie du même lot).
            if (aPoser.length && (ev.type === 'text' || ev.type === 'thinking')) poser(true);
            else if (aPoser.length && ev.type === 'tool') poser();
            if (ev.type === 'text') { out += ev.text; if (parole.texte(ev.text).diffuser) emit({ type: 'delta', thread_id: thread.id, text: ev.text }); }
            else if (ev.type === 'thinking') { thinking += ev.text; emit({ type: 'thinking', thread_id: thread.id, text: ev.text }); }
            else if (ev.type === 'session') { if (ev.id !== sessionId) fia.tours.session(tourId, ev.id); sessionId = ev.id; }
            else if (ev.type === 'appel') {
              vus.push(ev.appel); ctxCourant = ev.contexte;
              const usd = estimerUsd(ev.totaux, ev.appel.modele);
              // Le prochain appel coûtera au moins autant que le dernier : on s'arrête AVANT de dépasser, pas après.
              emit({ type: 'conso', thread_id: thread.id, project_id: thread.project_id, contexte: ctxCourant, totaux: ev.totaux, usd, appels: vus.length });
              if (!arretDemande) {
                agir(filet.appel({ appels: vus.length, usdTour: usd || 0 }));
                if (!arretDemande && !coordFil && ctxCourant >= seuilPassation) demanderArret('contexte');
              } else if (++appelsApres > (R.appels_apres_arret ?? 4)) {
                // L'agent n'a pas suivi la consigne d'arrêt : on coupe (la fiche sera rédigée à partir du fil).
                arretForce = true; ac.abort();
              }
            }
            else if (ev.type === 'compaction_cli') filCtx.evenement(thread, `Claude Code a résumé sa propre session${ev.data?.avant ? ` (${Math.round(ev.data.avant / 1000)} k → ${Math.round((ev.data.apres || 0) / 1000)} k tokens)` : ''}`, { compaction_cli: ev.data || {} });
            else if (ev.type === 'tool') {
              const phrase = ev.phrase || decrire(ev.name, ev.input);
              const fp = ev.input?.chemin || ev.input?.file_path || ev.input?.notebook_path || null;
              let fichier = null;
              if (fp) { const r = relative(contexte.projectDir(thread.project_id), resolve(contexte.projectDir(thread.project_id), fp)); if (!r.startsWith('..') && !isAbsolute(r)) fichier = r.replace(/\\/g, '/'); }
              const ecrit = /^(Write|Edit|MultiEdit|NotebookEdit|ecrire_fichier|afficher_fichier|mcp__jacquard__afficher_fichier)$/.test(ev.name);
              // Outil d'un sous-agent interne de Claude (Agent/Task) : rangé sous lui dans les étapes (fiche b1b01601b4e7).
              tools.push({ id: ev.id, name: ev.name, phrase, input: ev.input, ...(fichier && ecrit ? { fichier } : {}), ...(ev.parent ? { parent: ev.parent } : {}) });
              etapes.avant({ tour: tourId, fil: thread.id, source: 'flux', id: ev.id, outil: ev.name, entree: ev.input, phrase });
              filet.outil({ id: ev.id, name: ev.name, input: ev.input });
              if (parole.outil() === 'prevenir') { const okS = fileMsg.systeme(thread.id, texteSilence()); logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Règle de parole : 2 messages d'avancement, l'agent est prié de se taire jusqu'au résultat${okS ? '' : ' (avis non transmis : les suivants seront repliés)'}`, niveau: 'info' }); }
              try { planFil.depuisOutil(thread.id, ev.name, ev.input, ev.id); } catch (e) { console.error('plan du fil', e.message); }
              outilsEnCours.set(thread.id, tools);
              emit({ type: 'tool', thread_id: thread.id, tool: tools.at(-1) });
              logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: `${provider.id}${model ? ' ' + model : ''}`, texte: phrase, detail: { id: ev.id, outil: ev.name, input: ev.input } });
            } else if (ev.type === 'tool_result') {
              // Secrets masqués dans ce que voient l'interface, le fil et l'archive (y compris les outils natifs de Claude,
              // dont Jacquard ne peut pas changer ce que le modèle lit : voir docs/propositions-noyau-2026-11-30.md).
              if (typeof ev.text === 'string') ev.text = masquerSortie(ev.text);
              const t = tools.find(x => x.id === ev.id);
              etapes.apres({ tour: tourId, id: ev.id, ok: !ev.error, resultat: ev.text });
              // Refus du garde : motif gardé en entier dans le fil et l'archive (point 6, 26/11) ; le reste reste résumé.
              const refusGarde = ev.error && /Garde Jacquard/.test(ev.text || '');
              if (tacheTour && t && (project?.kind === 'code' || thread.project_id === PROJET_CHANTIERS)) {
                controlesTache.noter({ tache: task_id, dossier: cwd, dirOutil: t.input?.workdir || t.input?.cwd,
                  consigne: tacheTour?.consigne, outil: t.name, commande: commandeDe(t), resultat: ev });
              }
              if (t) { t.error = ev.error; t.result = refusGarde ? String(ev.text).slice(0, 4000) : ev.text?.slice(0, 600); if (!ev.error) { const uOutil = collecterUrlsOutil(t, ev.text); if (uOutil.length) t._urls = uOutil; } }
              if (t?.name === 'TaskCreate') { try { planFil.depuisResultat(thread.id, ev.id, ev.text); } catch (e) { console.error('plan du fil', e.message); } }
              if (t && (estTest(t) || estLivraison(t))) { extraits.push({ type: estLivraison(t) ? 'livraison' : 'tests', commande: estLivraison(t) ? JSON.stringify(t.input || {}).slice(0, 200) : commandeDe(t), sortie: String(ev.text || '').slice(-2000), erreur: !!ev.error }); if (extraits.length > 8) extraits.shift(); }
              // Audit du 30/11 (fils TP « NON VÉRIFIÉ » alors que leurs scripts avaient tourné) : la fin de la sortie des autres
              // commandes (python, pdfinfo, ls…) compte aussi comme preuve ; 4 au plus, sans chasser les tests.
              else if (t && commandeDe(t) && !refusGarde && String(ev.text || '').trim()) { extraits.push({ type: 'commande', commande: commandeDe(t), sortie: String(ev.text || '').slice(-1200), erreur: !!ev.error }); const cmds = extraits.filter(x => x.type === 'commande'); if (cmds.length > 4) extraits.splice(extraits.indexOf(cmds[0]), 1); }
              emit({ type: 'tool_result', thread_id: thread.id, id: ev.id, error: ev.error, text: ev.text?.slice(0, 600) });
              if (!arretDemande) agir(filet.resultat({ id: ev.id, text: ev.text, error: ev.error }));
              if (t && !arretDemande) { const ind = indices.apresResultat(t, { text: ev.text, error: ev.error }); if (ind) { const okI = fileMsg.systeme(thread.id, `(Indice de Jacquard : ${ind})`); logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'info', texte: `Indice donné à l'agent${okI ? '' : ' (non transmis : pas d’injection possible)'} : ${ind.slice(0, 90)}…` }); } }
              if (ev.error && /Garde Jacquard/.test(ev.text || '')) logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, texte: 'Action refusée par le garde', detail: { raison: ev.text }, niveau: 'alerte' });
              poser(); // dernier résultat du lot : le message livré se pose ici
            } else if (ev.type === 'quota') { dernierQuota = ev.data; emit({ type: 'quota', provider: provider.id, data: ev.data }); }
            else if (ev.type === 'done') { usage = ev.usage; structured = ev.structured; arretCli = ev.arret || arretCli; if (!out.trim() && ev.final) out = ev.final; }
          }
          // Point 19 (07/12) : tour fini sans texte ni outil réussi → erreur « réponse vide », traitée plus bas (relance, puis suivant).
          if (estTourVide({ out, tools, arrete: ac.signal.aborted || !!arretDemande || !!arretCli })) { const ev = new Error(ligneTourVide(nomModele(provider, model))); ev.reponse_vide = true; ev.deja_relance = !!relanceVide; throw ev; }
          // Premier mot (1/12, server/providers/chaud.mjs) : conversation principale, le processus Claude du tour SUIVANT est
          // lancé d'avance (mêmes réglages, même session) ; il attend le prochain message de l’utilisateur. Repris seulement si
          // rien n'a changé, sinon arrêté et le tour part à froid comme avant.
          if (coordFil && sessionId && usage && !arretCli && !ac.signal.aborted && typeof provider.prechauffer === 'function') {
            try { provider.prechauffer({ systemPrompt, model, sessionId, cwd: agent.env?.JACQUARD_CHANTIER || agent.cwdFil || contexte.dossierTravail(thread.project_id), agent }); }
            catch (e) { console.error('chaud', e.message); }
          }
        } catch (e) {
          // Erreur APRÈS le résultat final (usage déjà reçu) : le tour sera enregistré une seule fois, plus bas.
          // Tour coupé ou en erreur : on garde quand même la consommation vue appel par appel (sinon elle disparaîtrait des comptes).
          const vu = vus.reduce((t, a) => ({ neufs: t.neufs + a.neufs, cache_lu: t.cache_lu + a.cache_lu, cache_ecrit: t.cache_ecrit + a.cache_ecrit, sortie: t.sortie + a.sortie }), { neufs: 0, cache_lu: 0, cache_ecrit: 0, sortie: 0 });
          if (!usage || e?.reponse_vide) db.addRun({ thread_id: thread.id, project_id: thread.project_id, task_id, kind, provider: provider.id, model, niveau, incognito: thread.incognito, duree_ms: Date.now() - t0, ok: false, erreur: e.message, ...chrono(),
            ...(vus.length ? { input_tokens: vu.neufs + vu.cache_lu + vu.cache_ecrit, neufs: vu.neufs, cache_tokens: vu.cache_lu, cache_ecrit: vu.cache_ecrit, output_tokens: vu.sortie, cost_equiv_usd: estimerUsd(vu, vus.at(-1)?.modele), appels: vus, contexte_tokens: ctxCourant, modele_exact: vus.at(-1)?.modele, arret: arretForce ? arretDemande : null } : usageDeErreur(e)), parent_thread_id: thread.parent_thread_id || null, difficulte: difficulteTour });
          vus.length = 0; // déjà comptés
          if (!ac.signal.aborted && !usage) { try { sante.noterEchec(provider, e.message, { model }); } catch {} } // santé du fournisseur : panne réseau/serveur ou quota → mise à l'écart progressive
          // Nouvel essai automatique (fiabilité) : panne passagère (réseau, quota avec reprise proche, CLI tué, session
          // introuvable) AVANT toute action avec effet et avant d'avoir diffusé une réponse ; backoff exponentiel + gigue,
          // indice de reprise du fournisseur respecté, essais bornés (moteur.essais_max, 3 par défaut), chaque essai journalisé.
          // Panne du lanceur (11/12, Sol puis Astra sur le même bac refusé) : les autres modèles de ce fournisseur partagent
          // ce lanceur et échoueraient pareil. Ils sortent de la chaîne ; le secours vient d'un autre environnement.
          if (!usage && sansEffet(tools) && classerErreur(e.message) === 'isolement') retirerMemeLanceur(chain, rang, provider);
          const cleE = `${provider.id}:${model}`;
          const essai = (essaisPar.get(cleE) || 0) + 1; essaisPar.set(cleE, essai);
          const cleS = cleSession(provider, model);
          const d = ac.signal.aborted || arretForce || usage ? { reessayer: false } : decider({ erreur: e.message, essai, max: getRegles().moteur?.essais_max || 3, sortie: out, tools, indice: indiceReprise(e.message, dernierQuota) });
          // Session introuvable (Jacquard a changé de machine, session effacée) : utile seulement si une session était reprise ;
          // on l'oublie et on recommence avec ce même modèle, l'historique du fil redonné en contexte.
          if (d.reessayer && d.cause === 'session_introuvable' && !db.getProviderSession(thread.id, cleS)) d.reessayer = false;
          // Session corrompue ou introuvable SANS nouvel essai (03/12, fiche 2f572e1ff147 : Antigravity INVALID_ARGUMENT 400
          // à chaque reprise) : elle est oubliée quand même, pour que le tour suivant reparte avec l'historique du fil.
          if (!d.reessayer && classerErreur(e.message) === 'session_introuvable' && db.getProviderSession(thread.id, cleS)) {
            db.clearProviderSession(thread.id, cleS);
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, niveau: 'info',
              texte: 'Session du fournisseur inutilisable (corrompue ou introuvable) : oubliée, le prochain tour repart avec l\'historique du fil',
              detail: { erreur: String(e.message).slice(0, 300) } });
          }
          if (d.reessayer) {
            if (d.cause === 'session_introuvable') db.clearProviderSession(thread.id, cleS);
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id,
              texte: d.cause === 'session_introuvable' ? 'Ancienne session introuvable : reprise avec l\'historique du fil' : `Nouvel essai ${essai + 1}/${getRegles().moteur?.essais_max || 3} dans ${Math.round(d.delai / 1000)} s (${d.cause})`,
              detail: { erreur: String(e.message).slice(0, 500), cause: d.cause, delai_ms: d.delai }, niveau: 'info' });
            emit({ type: 'reprise', thread_id: thread.id, project_id: thread.project_id, provider: provider.id, essai: essai + 1, delai: d.delai, cause: d.cause });
            if (await attendre(d.cause === 'session_introuvable' ? 0 : d.delai, ac.signal)) { chain.splice(rang + 1, 0, { provider, model }); continue; }
          }
          // Point 19 (07/12) : tour vide → une relance sur le même moteur avec une consigne courte ; encore vide → ligne grise,
          // fiche, puis le moteur suivant (branches ci-dessous, comme un échec sans texte). Jamais de bulle vide.
          if (e?.reponse_vide && !ac.signal.aborted) {
            if (decisionTourVide({ dejaRelance: e.deja_relance }) === 'relancer') {
              logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, niveau: 'info', texte: `Tour sans réponse (${nomModele(provider, model)}) : relancé une fois avec une consigne courte` });
              chain.splice(rang + 1, 0, { provider, model, relanceVide: true }); continue;
            }
            try { filCtx.evenement(thread, e.message, { reponse_vide: { provider: provider.id, model: model || null } }); } catch {}
            try { crochets.ficheTourVide?.({ thread, titre: `Tour sans réponse : ${nomModele(provider, model)}`, constat: `Deux tours de suite sans texte ni outil réussi sur le fil ${thread.id} (${nomModele(provider, model)}), même après la consigne « donne le résultat en 3 à 5 lignes ».`, proposition: 'Voir pourquoi ce moteur rend un tour vide (contexte trop long, fin de flux, filtre) ; le fil passe au moteur suivant.' }); } catch (x) { console.error('fiche tour vide', x.message); }
          }
          // Outil absent (04/12) : suite de la chaîne refaite (Gemini, puis Codex, Claude en dernier) avant de choisir le secours.
          const secoursSansEffet = !usage && sansEffet(tools);
          if (secoursSansEffet && e?.outil_absent && !arretForce && !ac.signal.aborted) { try { chaineApresOutilAbsent(chain, rang, { role, project, echoue: provider, thread, task_id }); } catch (x) { console.error('secours outil absent', x.message); } }
          if (arretForce) { out += (out ? '\n\n' : '') + `⏹ Arrêté par Jacquard : ${RAISONS_FILET.includes(arretDemande) ? `filet de sécurité (${detailFilet || arretDemande})` : 'contexte trop long'}.`; }
          else if (ac.signal.aborted) { out += (out ? '\n\n' : '') + (horsDelai ? `⏹ Arrêté : délai maximum du tour (${delaiTxt}) dépassé.` : '⏹ Interrompu.'); }
          // Outil absent (04/12) : le texte déjà écrit n'était qu'une phrase d'avancement (« je reprends… ») ; il est remplacé.
          else if (secoursSansEffet && (!out.trim() || e?.outil_absent) && rang < chain.length - 1) {
            // Moteur qui renvoie vers un autre moteur (outil absent, 04/12) : la réponse dira qui a pris le relais (ligne « ↪ »).
            if (e?.outil_absent && !bascule) bascule = { de: provider, raison: e.raison || raisonCourte(e.message) };
            lastErr = e;
            echecs.push(`${provider.nom}${model ? ' ' + model : ''} : ${String(e.message).slice(0, 300)}`);
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, texte: `${provider.nom} a échoué, passage au suivant`, detail: { erreur: e.message }, niveau: 'alerte' });
            emit({ type: 'fallback', thread_id: thread.id, from: provider.id, error: e.message });
            continue;
          } else if (secoursSansEffet && (!out.trim() || e?.outil_absent) && (!tools.length || e?.outil_absent) && !bascule && rang === chain.length - 1 && completerChaine(chain, { role, project, echoue: provider, erreur: e.message, thread, task_id })) {
            bascule = { de: provider, raison: e?.outil_absent && e.raison ? e.raison : raisonCourte(e.message) };
            lastErr = e;
            echecs.push(`${provider.nom}${model ? ' ' + model : ''} : ${String(e.message).slice(0, 300)}`);
            // On n'annonce comme secours qu'un modèle qui répond vraiment (avant : « bascule sur LM Studio » alors qu'il était éteint).
            const cible = await premierDisponible(chain.slice(rang + 1));
            logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, texte: `${provider.nom} n'a pas pu répondre (${bascule.raison}) : ${cible ? `bascule automatique sur ${cible.provider.nom}` : 'aucun modèle de secours ne répond'}`, detail: { erreur: e.message }, niveau: 'alerte' });
            emit({ type: 'fallback', thread_id: thread.id, from: provider.id, to: cible?.provider.id || null, error: e.message });
            continue;
          } else {
            out += (out ? '\n\n' : '') + (((reglages() || {}).langue === 'en') ? `⚠️ Error (${provider.nom}): ${erreurLisible(e.message, 'en')}` : `⚠️ Erreur (${provider.nom}) : ${erreurLisible(e.message)}`);
          }
        } finally { try { poser(true); } catch (e) { console.error('message livré', e.message); } canal?.fermer(); }
        if (ac.signal.aborted && !arretForce && !/⏹ (Interrompu|Arrêté)/.test(out)) out += (out ? '\n\n' : '') + (horsDelai ? `⏹ Arrêté : délai maximum du tour (${delaiTxt}) dépassé.` : '⏹ Interrompu.');
        // Tour coupé par le délai maximum (audit du 29/11 : Argon coupé deux fois à 20 min, affiché « ✓ Terminé », sans bilan) :
        // un fil de travail reprend seul, dans la même session, jusqu'à « suites_auto_delai » fois (3 par défaut) ; la dernière
        // reprise exige le bilan vérifié. Au-delà, le fil reste « interrompu » et le dit. Jamais pour une tâche (elles ont leurs
        // propres essais), ni pour la conversation principale, ni quand l’utilisateur a arrêté le tour lui-même.
        // « muet » (lot 12 du 06/12, tâche #77) : tour coupé par le surveillant de silence (server/fil-muet.mjs), pas par
        // l’utilisateur. Noté à part pour que le chien de garde relance la tâche (« arret » = Échap : jamais relancé sans lui),
        // même si la reprise promise par fil-muet, gardée en mémoire, est perdue dans un redémarrage.
        let interrompu = ac.signal.aborted && !arretForce ? (horsDelai ? 'delai' : ac.signal.reason === 'muet' ? 'muet' : 'arret') : null;
        let suiteAuto = null;
        // Essai réel du 29/11 : à la dernière reprise, l'agent continuait son travail au lieu d'écrire le bilan, et le fil
        // finissait sans bilan. Désormais, reprises épuisées → un tour de BILAN seul (sans outils, court) ; s'il est coupé
        // lui aussi, on s'arrête. Un bilan écrit après coupure reste « pas fini » (jamais « Terminé »).
        const etatSuite = suitesDelai.get(thread.id);
        const tourBilan = etatSuite === 'bilan' && author === 'jacquard' && (bilan || /^\(Bilan obligatoire/.test(text));
        // Chantier créé PENDANT le tour (1er tour d'un fil de jacquard-next, 03/12) : le dossier git lu au début était
        // /app/data/jacquard-next (lecture seule) ; contrôles de fin, périmètre et progrès se font dans le chantier du fil.
        try { const d = dossierGitFil(thread); if (d && d !== dirGitTour) { dirGitTour = d; gitAvant = null; } } catch {}
        // Progrès mesurable de ce tour (lot 1) : nouveau commit, fichiers changés ou outil utile. Les suites automatiques
        // sans progrès sont comptées d'affilée ; au seuil (3 par défaut), Jacquard arrête de relancer et demande le bilan.
        let prog = { progres: false, raisons: [], utiles: 0, aEffet: false };
        try { prog = progresMesurable({ avant: gitAvant, apres: empreinteGit(dirGitTour), outils: tools }); } catch {}
        if (!task_id && !compteRelance) { compteRelance = true; try { relancesAuto.apres(thread.id, { author, progres: progresRelance({ prog, outils: tools }) }); } catch (e) { console.error('filet relances', e.message); } }
        const sp = tourAuto ? (prog.progres ? 0 : (sansProgres.get(thread.id) || 0) + 1) : 0;
        if (sp) sansProgres.set(thread.id, sp); else sansProgres.delete(thread.id);
        const FF = finR();
        if (interrompu === 'delai' && !task_id && thread.kind !== 'coordinateur' && !stopped.has(thread.id)) {
          const max = getRegles().moteur?.suites_auto_delai ?? 3;
          if (tourBilan) { suitesDelai.delete(thread.id); out += `\n\n⏸ Reprises automatiques épuisées (${max}) et bilan coupé lui aussi : le travail n'est pas fini. Écris « continue » pour reprendre, ou relis le fil.`; }
          else {
            const n = (typeof etatSuite === 'number' ? etatSuite : 0) + 1;
            reprisesFaites.set(thread.id, n - 1);
            if (n <= max && FF.actif && sp >= FF.sans_progres_max) { suitesDelai.set(thread.id, 'bilan'); suiteAuto = { bilan: true, max, sans_progres: sp }; out += `\n\n⏸ ${sp} reprises automatiques d'affilée sans progrès mesurable (ni commit, ni fichier, ni outil utile) : Jacquard arrête de reprendre et demande le bilan.`; }
            else if (n <= max) { suitesDelai.set(thread.id, n); suiteAuto = { n, max }; out += `\n\n↻ Reprise automatique ${n}/${max} : le travail continue dans un nouveau tour.`; }
            else { suitesDelai.set(thread.id, 'bilan'); suiteAuto = { bilan: true, max }; out += `\n\n⏸ Reprises automatiques épuisées (${max}) : le travail n'est pas fini. Jacquard demande maintenant le bilan.`; }
          }
        } else if (!interrompu && tourBilan) {
          suitesDelai.delete(thread.id);
          interrompu = 'delai'; // statut honnête : pas fini
          out += `\n\n⏸ Travail pas fini : bilan écrit après ${reprisesFaites.get(thread.id) ?? getRegles().moteur?.suites_auto_delai ?? 3} reprises automatiques. Écris « continue » pour reprendre.`;
        } else if (!interrompu) suitesDelai.delete(thread.id); // tour fini normalement : le compteur repart de zéro
        // Garde-fou d'honnêteté : le modèle dit avoir agi alors qu'aucune action n'a été faite dans ce tour.
        if (provider.local && !tools.length && /\b(j'ai (bien |déjà )?(cré|écrit|enregistr|sauvegard|ouvert|modifi|lanc|envoy)|c'est fait|(créé|enregistré|ouvert) (et|ici)|fichier (a été )?créé)/i.test(out)) {
          out += `\n\n> ⚠️ **Vérification Jacquard** : aucune action n'a été faite pendant ce tour (aucun fichier créé ni ouvert). Ce que le modèle affirme ci-dessus n'est pas vrai.${provider.local ? ' Si le fil est en Lecture, passe-le en Édition pour qu\'il puisse écrire.' : ''}`;
          logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, texte: 'A affirmé une action sans la faire', niveau: 'alerte' });
        }
        const arret = arretDemande || arretCli || null;
        // Fenêtre réelle du modèle annoncée par le fournisseur (Claude Code : contextWindow), mémorisée pour les seuils.
        if (usage) filCtx.noterFenetre(provider, model, usage);
        // Taille du contexte = entrée du DERNIER appel (Claude, modèles locaux). Fournisseur qui ne rend qu'un cumul du tour
        // (Antigravity, Codex : entree_cumulee) : estimation à partir du fil, JAMAIS le cumul (29/11 : les « 755 k » et
        // « 1,3 M » d'agy étaient des sommes d'appels internes, pas un contexte ; ils déclenchaient des compactions à tort).
        const entreeDernier = usage?.dernier_appel_entree ?? ctxCourant
          ?? (usage?.entree_cumulee ? filCtx.estimerContexte(thread.id, { systemPrompt, sortie: out, outils: tools }) : usage?.input_tokens) ?? 0;
        // Modèle exact du tour (02/12) : lu dans la sortie ou le journal du moteur (jamais déclaré par le modèle) ; une ligne
        // dans le journal à chaque tour, en alerte si le moteur a répondu avec un autre modèle que celui demandé.
        const trM = usage ? traceModele({ demande: model, usage }) : null;
        if (trM?.modele_exact) { try { logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: provider.id, niveau: trM.ecart ? 'alerte' : 'info', texte: ligneModele(trM, String(provider.nom || provider.id).replace(/ \(.*\)$/, '')), detail: { modele_demande: trM.modele_demande, modele_exact: trM.modele_exact, modeles_vus: trM.modeles_vus, verifie: trM.verifie, preuve: trM.preuve, ...(usage?.modele_implicite ? { choix_implicite: usage.modele_implicite } : {}) } }); } catch {} }
        // Le tour est enregistré d'abord : ses chiffres exacts (delta de session, sous-agents compris) vont sous la réponse.
        const runId = usage ? db.addRun({ thread_id: thread.id, project_id: thread.project_id, task_id, kind, provider: provider.id, model, niveau, incognito: thread.incognito,
          input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cost_equiv_usd: usage?.cost_equiv_usd, duree_ms: Date.now() - t0,
          cache_ecrit: usage?.cache_ecrit, neufs: usage?.neufs, modele_exact: trM?.modele_exact ?? usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id || sessionId, parent_thread_id: thread.parent_thread_id || null,
          modele_demande: trM?.modele_demande ?? null, modele_preuve: trM ? { ...(trM.preuve || {}), source: trM.source, verifie: trM.verifie, modeles_vus: trM.modeles_vus, ...(trM.ecart ? { ecart: trM.ecart } : {}) } : null,
          model_usage_session: usage?.model_usage_session, contexte_tokens: entreeDernier || null, arret, difficulte: difficulteTour, ...chrono() }) : null;
        if (usage) { try { sante.noterSucces(provider.id, chrono().ttft_ms); } catch {} }
        const run = runId ? db.raw.prepare(`SELECT * FROM runs WHERE id = ?`).get(runId) : null;
        const u = run ? { input_tokens: run.input_tokens, output_tokens: run.output_tokens, cache_tokens: run.cache_tokens, cache_ecrit: run.cache_ecrit, neufs: run.neufs, cout_usd: run.cost_equiv_usd, modele: run.modele_exact, ...(trM ? { modele_verifie: trM.verifie, modele_source: trM.source, modele_demande: trM.modele_demande, ...(trM.modeles_vus.length > 1 ? { modeles_vus: trM.modeles_vus } : {}), ...(trM.ecart ? { modele_ecart: trM.ecart } : {}) } : {}), appels: usage?.appels?.length ?? null, sous_agents: (usage?.appels || []).filter(a => a.agent === 'sous-agent').length, contexte: entreeDernier || null } : null;
        // Routines de Suivi (N3, règle du 2026-11-26) : une réponse qui cite _prive ou une ligne [N3] n'est jamais publiée
        // telle quelle (ni dans le fil, ni dans l'archive, ni dans le rapport au pilote) : remplacée par un compte.
        // Réponse coupée par un message livré en cours de route : ce message-ci n'en garde que la suite (le début est déjà
        // dans le fil, avant le message de l’utilisateur). Les comptes (outils, texte) du tour restent ceux du tour entier.
        const outTour = out; // (tools reste la liste du tour entier)
        if (seg.texte || seg.outils || seg.pense) { out = out.slice(seg.texte); thinking = thinking.slice(seg.pense); }
        const toolsMsg = tools.slice(seg.outils);
        if (estRoutineSuivi(task_id)) { thinking = null; const m = remplacerSiN3(out); if (m) out = m; }
        // Règles de parole (lot E) : les messages d'avancement au-delà de 2 sont retirés de la réponse (gardés en meta).
        const paroleEtat = parole.etat(); if (paroleEtat.replies) out = parole.replier(out);
        if (bascule && bascule.de.id !== provider.id) out = `${ligneBascule(bascule, provider)}\n\n${out}`;
        // Contrôle de preuve à faire (fil délégué ou de chantier dont la réponse annonce un résultat) : marqué dès
        // l'enregistrement, pour que le compte rendu au coordinateur attende le verdict (orchestration.mjs).
        const erreurOuCoupe = /⚠️ Erreur \(/.test(out) || ac.signal.aborted;
        const chantierFil = thread.project_id === PROJET_CHANTIERS && !thread.incognito;
        // Fil de code (lot 1) : contrôle automatique (tests relancés par le serveur, git) puis avis d'un AUTRE modèle, dès
        // que le tour a travaillé (outil à effet) ou annonce un résultat. Jamais pour un tour de bilan (sans outils).
        const filCode = FF.actif && FF.code.actif && !sansOutils && !interrompu && !(arretDemande || arretCli) && !erreurOuCoupe
          && estFilDeCode({ thread, project, chantier: chantierFil, task_id }) && (prog.aEffet || annonceResultat(out));
        const aVerifier = !sansOutils && (filCode || doitVerifier({ thread, task_id, kind, texte: out, interrompu, arret: arretDemande || arretCli || null, erreur: erreurOuCoupe, chantier: chantierFil, reglages: preuve.reglages() }));
        // Bilan explicite (lot 1, attempt_completion de Cline) : un tour de travail (outil à effet) qui ne finit pas par un
        // bilan en reçoit la demande, une fois, dans un court tour sans outils. Les conversations simples ne changent pas.
        const bil = lireBilan(out);
        const besoinBilan = FF.actif && FF.bilan_explicite && !sansOutils && !interrompu && !(arretDemande || arretCli) && !erreurOuCoupe && !task_id
          && thread.kind !== 'coordinateur' && !coordFil && prog.aEffet && !bil && !bilanDemande.has(thread.id)
          // 02/12 (audit « imprimante ») : jamais pour des notes seules (CARNET.md) ni après une vraie réponse hors fil de code.
          && bilanUtile({ out, outils: tools, filCode: filCode || estFilDeCode({ thread, project, chantier: chantierFil, task_id }) });
        // 06/12 (fiche a54e442fd26a) : « TERMINÉ » pendant qu'un sous-fil de ce fil travaille encore → pas fini, sous-fils listés.
        let sousFilsOuverts = [];
        if (bil?.statut === 'termine') {
          try {
            const enFile = id => { try { return !!db.raw.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ? LIMIT 1`).get(id); } catch { return false; } };
            sousFilsOuverts = db.raw.prepare(`SELECT id, title FROM threads WHERE parent_thread_id = ?`).all(thread.id).filter(t => running.has(t.id) || enFile(t.id)).map(t => t.title || t.id);
          } catch {}
        }
        const sf = statutAvecSousFils(bil, sousFilsOuverts);
        if (sf.ouverts.length) bil.statut = 'pas_fini';
        const finMeta = { progres: prog.progres, ...(prog.raisons.length ? { raisons: prog.raisons } : {}), ...(sp ? { sans_progres: sp } : {}), ...(bil?.statut ? { bilan: bil.statut } : {}), ...(bil?.statut === 'pas_fini' ? { statut: 'pas_fini' } : {}), ...(sansOutils ? { sans_outils: true } : {}) };
        // Repère dans le fil quand le modèle a changé depuis la réponse précédente (« ↔ passé à Sonnet »). Événement : jamais
        // envoyé au modèle.
        { const fournisseurChoisi = String(sel || '').split(':')[0];
          const coupe = getProviders().pauses?.[fournisseurChoisi];
          const origine = coupe && fournisseurChoisi !== provider.id ? { provider: fournisseurChoisi, model: String(sel).split(':')[1] } : null;
          const bc = basculeDe(origine || avantTour, provider, model); if (bc) { try {
          const pAvant = getProviders().byId?.[bc.de.provider] || { id: bc.de.provider, nom: bc.de.provider };
          const raison = origine ? 'fournisseur temporairement désactivé' : raisonChangement({ bascule, basculeQuota, choixAvant, choixMaintenant: sel, nom: p => p?.nom || p?.id });
          filCtx.evenement(thread, ligneChangementMoteur({ avant: nomModele(pAvant, bc.de.model), apres: nomModele(provider, model), raison }), { bascule_modele: { ...bc, nom: nomModele(provider, model), raison, dossier: basculeActive() } });
        } catch {} } }
        let usageSpec = null; if (specialite && crochets.routageSkills) { try { usageSpec = crochets.routageSkills.noter({ thread, specialite, provider, model }); } catch {} }
        const urlsOuvertesTour = extraireUrlsOutils(tools);
        const erreurTour = /⚠️ Erreur \(/.test(out) ? out.slice(out.lastIndexOf('⚠️ Erreur')) : null;
        const etatTour = ac.signal.aborted && !arretForce ? (horsDelai ? { etat: 'echec', cause: 'delai', erreur: 'délai maximum du tour' } : { etat: 'arrete', cause: 'arret' })
          : erreurTour ? { etat: 'echec', erreur: erreurTour } : { etat: 'fini' };
        const msg = transactionTour(() => {
          const reponse = db.addMessage({
            thread_id: thread.id, role: 'assistant', author: provider.id, model: model || null,
            content: out.trim() || (tools.length ? `(Pas de texte dans ce tour : ${tools.length} action(s) faite(s), détail dans les outils.)` : `(${ligneTourVide(nomModele(provider, model))})`), thinking: thinking || null,
            meta: { ...(erreurTour && !interrompu ? { echec: true } : {}), usage: u, tools: toolsMsg.map(({ input, _urls, ...t }) => t), ...(urlsOuvertesTour.length ? { urls_ouvertes: urlsOuvertesTour } : {}), duree_ms: Date.now() - t0, structured, ...(specialite ? { specialite: { skill: specialite.skill, sel: specialite.sel, place: specialite.place, ...(specialite.exploration ? { exploration: true } : {}), ...(usageSpec ? { usage_id: usageSpec } : {}) } } : {}), ...prendreMontres(thread.id), ...(seg.n ? { suite_de_reponse: seg.n } : {}), ...(arret ? { arret } : {}), ...(interrompu ? { interrompu } : {}), ...(suiteAuto ? { suite_auto: suiteAuto } : {}), ...(aVerifier ? { preuve: { en_cours: true } } : {}), fin: finMeta, ...(paroleEtat.avancement || paroleEtat.replies ? { parole: { ...paroleEtat, ...(paroleEtat.replies ? { retires: parole.replies().map(x => x.slice(0, 600)) } : {}) } } : {}) },
          });
          cloreTour(etatTour);
          return reponse;
        });
        archive.record(msg, thread);
        // Fil en lecture seule (#52 b, fiche 9dfef79410ae) : sa conclusion est gardée par le SERVEUR dans
        // donnees/conclusions/ du projet (l'agent, lui, ne peut rien écrire) ; une ligne dans le fil la première fois.
        // Jamais pour une conversation principale ou un Pilote (kind coordinateur) : elles répondent longuement à chaque tour.
        if (kind === 'chat' && !task_id && thread.kind !== 'coordinateur' && !thread.incognito && !interrompu && !erreurOuCoupe && niveauDe(thread) === 'lecture') {
          try { const g = garderConclusion({ dir: contexte.projectDir(thread.project_id), thread, texte: out, projet: project?.name || '' });
            if (g?.nouveau) filCtx.evenement(thread, `📝 Conclusion gardée par Jacquard (fil en lecture seule) : ${g.chemin}`, { conclusion: g.chemin }); } catch (e) { console.error('conclusion', e.message); }
        }
        if (sessionId && !arret) db.setProviderSession(thread.id, cleSession(provider, model), sessionId, msg.id);
        if (entreeDernier) db.raw.prepare(`UPDATE threads SET contexte_tokens = ? WHERE id = ?`).run(entreeDernier, thread.id);
        if (thread.kind === 'coordinateur' && !project?.parent_id && (usage?.input_tokens || 0) > (R.alerte_tokens_coordinateur || 150000))
          logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Tour coûteux du coordinateur : ${Math.round(usage.input_tokens / 1000)} k tokens d'entrée (${usage.appels?.length || '?'} appels)`, niveau: 'alerte' });
        db.updateThread(thread.id, { provider: provider.id, model });
        try { if (aRetenir({ selAuto: selAutoTour, dejaRetenu: !!db.getThread(thread.id)?.moteur_retenu, rang, secours: !!(bascule || basculeQuota), tache: !!task_id })) db.updateThread(thread.id, { moteur_retenu: `${provider.id}:${model || ''}` }); } catch (e) { console.error('constance du moteur', e.message); }
        emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: msg });
        if (sf.ouverts.length) { try { filCtx.evenement(thread, `⏳ Pas encore fini : ${sf.ouverts.length > 1 ? 'des sous-fils travaillent' : 'un sous-fil travaille'} encore (${sf.ouverts.slice(0, 5).join(', ')}). Leur résultat arrivera ici.`, { sous_fils_ouverts: sf.ouverts }); } catch {} }
        // Contexte projet : mis à jour après une activité significative (actions, réponse longue, commit), regroupé.
        // Fil direct sous Jacquard : son travail (un TP, une question perso) ne va pas dans la fiche du projet racine (point 13).
        const filDirectRacine = thread.kind !== 'coordinateur' && !task_id && db.getProject(thread.project_id)?.kind === 'racine';
        if (!thread.incognito && !filDirectRacine && (tools.length || outTour.length > 800)) ctxProjet.signaler(thread.project_id, tools.some(t => /git\s+commit/.test(JSON.stringify(t.input || ''))) ? 'commit' : 'fin de tour');
        if (arret) {
          // Arrêt propre (budget ou contexte) : fiche de passation (celle de l'agent, sinon rédigée à partir du fil), visible
          // dans le fil ; la prochaine session repart de la fiche.
          try { await filCtx.passation(thread.id, { raison: arret, fiche: ficheDepuisTexte(outTour), task_id, tokens: entreeDernier || null, cout_usd: run?.cost_equiv_usd ?? null }); }
          catch (e) { logActivity({ project_id: thread.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Fiche de passation impossible : ${e.message}`, niveau: 'alerte' }); }
          if (RAISONS_FILET.includes(arret)) { marquerPause(thread, { task_id, raison: arret, detail: detailFilet, erreurs: erreursFilet }); rapportPilote(msg); return { message: msg, structured, bloque: 'pause' }; }
          // Contexte plein dans un fil de travail : une nouvelle session reprend d'elle-même à partir de la fiche (borné).
          if (arret === 'contexte' && thread.kind !== 'coordinateur' && !task_id) {
            const k = `relais:${thread.id}:${new Date().toISOString().slice(0, 13)}`;
            const nb = (autoTours.get(k) || 0) + 1; autoTours.set(k, nb);
            if (nb <= (R.relais_auto_par_heure ?? 3)) lancerSuite(thread, sel, '(Passation de relais : nouvelle session. Reprends le travail à partir de la fiche de passation ci-dessus, sans refaire ce qui est fait.)', { delai: 300 });
          }
        }
        // Socle d'une session neuve (consignes, outils, fiche, résumé) : mesuré au premier tour qui suit une compaction.
        // Essai TP4 du 26/11 : ce socle pesait 65-80 k, au-dessus du seuil de 80 k → résumé à presque chaque tour. Le seuil
        // effectif laisse une marge de conversation, dans la limite du plafond explicite des coordinateurs.
        if (soclesAttente.has(thread.id)) {
          const p = (usage?.appels || []).find(a => a.agent === 'principal');
          const x = p ? (p.neufs || 0) + (p.cache_lu || 0) + (p.cache_ecrit || 0) : 0;
          if (x) { socles.set(thread.id, x); soclesAttente.delete(thread.id); }
        }
        if (suiteAuto) {
          repriseAuto = true;
          const derniere = suiteAuto.n === suiteAuto.max;
          const consigne = suiteAuto.bilan && suiteAuto.sans_progres
            ? consigneSansProgres(suiteAuto.sans_progres)
            : suiteAuto.bilan
            ? `(Bilan obligatoire : ton travail a été coupé ${suiteAuto.max + 1} fois par le délai maximum (${delaiTxt}). N'utilise AUCUN outil et ne reprends pas le travail. Écris seulement, tout de suite, le bilan vérifié à partir de ce qui est dans ce fil : un tableau sujet / fait (avec sa preuve : commit, sortie de test, fichier) / reste à faire (et pourquoi), en 15 lignes au plus.)`
            : `(Suite automatique ${suiteAuto.n}/${suiteAuto.max} : ton tour précédent a été coupé par le délai maximum (${delaiTxt}). Reprends exactement là où tu en étais, sans refaire ce qui est déjà fait (vérifie l'état réel : git log, fichiers). `
            + (derniere ? 'C\'est la DERNIÈRE reprise automatique : termine le sujet en cours si c\'est court, puis écris en priorité le bilan vérifié : un tableau sujet / fait (avec sa preuve : commit, sortie de test) / reste à faire (et pourquoi).)'
              : 'Avance par petites étapes ; quand tout est fini, termine par le bilan vérifié demandé : sujet / fait (avec sa preuve : commit, sortie de test) / reste à faire.)');
          setTimeout(() => {
            const t2 = db.getThread(thread.id);
            // l’utilisateur a écrit entre-temps (un tour tourne : il prendra lui-même les messages en file) ou a arrêté le fil :
            // pas de reprise automatique.
            if (!t2 || running.has(thread.id) || stopped.has(thread.id) || ['budget_atteint', 'pause_filet'].includes(t2.etat)) {
              suitesDelai.delete(thread.id);
              if (t2 && !running.has(thread.id)) { const s = fileMsg.finTour(t2, { rendre: ['budget_atteint', 'pause_filet'].includes(t2.etat) }); if (s) runTurn({ thread: t2, sel: s.sel || 'auto', text: s.texte, author: s.author }).catch(e => { emit({ type: 'error', thread_id: thread.id, error: e.message }); fileMsg.departEchoue(thread, s, e.message); }); }
              return;
            }
            // Les messages « Orienter » écrits pendant le tour coupé partent AVEC la reprise ; les « Après la fin » restent en file.
            const joints = fileMsg.prendreOrienter(thread.id);
            runTurn({ thread: t2, sel, author: 'jacquard', text: consigne, joints, ...(suiteAuto.bilan ? { sansOutils: true, bilan: true } : {}) }).catch(e => {
              if (!joints.poses) fileMsg.rendreListe(thread.id, joints); // reprise impossible : rendus à la saisie, pas perdus
              emit({ type: 'error', thread_id: thread.id, error: e.message });
            });
          }, 1500);
        }
        const seuilCompaction = filCtx.ciblesFil(thread, { provider, model }).seuil;
        if (arret) { /* déjà traité ci-dessus */ } else if (entreeDernier >= seuilCompaction) {
          soclesAttente.add(thread.id);
          // Compaction automatique (comme Claude Code) : déclenchée sur l'entrée du DERNIER appel, pas sur la somme du tour.
          filCtx.compacter(thread.id, { declencheur: 'auto', tokens_avant: entreeDernier }).catch(e => logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Résumé du contexte impossible : ${e.message}`, niveau: 'alerte' }));
        }
        // Périmètre strict (#16) pour les tours qui ne passent pas par le contrôle de preuve : un tour qui a modifié des
        // fichiers est comparé à la demande sans appel de modèle ; un retrait hors périmètre → badge, et UNE relance pour
        // remettre ces éléments (jamais pour la réponse à cette relance).
        let msgFin = msg, relancePerim = false;
        // #79 : une commande donnée à l’utilisateur que le NAS peut faire → avertissement sous la réponse et au journal.
        if (kind === 'chat' && !interrompu && !erreurOuCoupe) {
          try { const cn = commandesFaisablesNAS(out); if (cn.length) {
            msgFin = majMessage(msgFin, { ajout: ligneCommandeNAS(cn), meta: m => ({ ...m, commande_nas: cn.map(c => c.raison) }) });
            logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: `Commande donnée à l’utilisateur alors que le NAS peut la faire (${cn[0].raison})` });
          } } catch (e) { console.error('commande NAS', e.message); }
        }
        // Vérification achat (essai réel 07/12) : demande d'achat listant ≥ 2 produits sans bloc ```produits → signalée et
        // relancée UNE fois (tour court sans outils), quel que soit le moteur.
        let relanceAchat = false;
        if (kind === 'chat' && !sansOutils && !interrompu && !(arretDemande || arretCli) && !erreurOuCoupe && !task_id && !tourAuto) {
          try {
            const va = verifierReponseAchat({ demande: text, reponse: out });
            if (!va.ok) {
              const peut = !relancesAchat.has(thread.id) && !stopped.has(thread.id);
              if (peut) relancesAchat.add(thread.id);
              msgFin = majMessage(msgFin, {
                ajout: peut ? va.alerteRelance : va.alerte,
                meta: m => ({ ...m, fin: { ...(m.fin || {}), verif_achat: { ok: false, nb_produits: va.nbProduits, raison: va.raison, relance: peut } } }),
              });
              logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: `Vérification achat : ${va.raison}${peut ? ' → relance courte sans outils' : ''}` });
              if (peut) { relanceAchat = true; lancerSuite(thread, sel, va.consigne, { sansOutils: true }); }
            }
          } catch (e) { console.error('verif achat', e.message); }
        }
        if (!aVerifier && prog.aEffet && kind === 'chat' && !task_id && thread.kind !== 'coordinateur' && !interrompu && !(arretDemande || arretCli) && !erreurOuCoupe) {
          try { const r = controlerPerimetre({ thread, msg, tools, sel, dirGit: dirGitTour, headAvant: gitAvant?.head || null, nextAvant: gitAvant?.next || null, relanceTour: author === 'jacquard' && String(text).startsWith(MARQUEUR_PERIMETRE) }); msgFin = r.fin; relancePerim = r.relance; } catch (e) { console.error('périmètre', e.message); }
        }
        if (aVerifier || (besoinBilan && !relancePerim && !relanceAchat)) {
          clearTimeout(minuteur); clearTimeout(avisMinuteur); // le contrôle ne doit pas être coupé par le délai du tour (le travail, lui, est fini)
          const fin = await controlerFin({ thread, msg: msgFin, out, tools, extraits, debut: new Date(t0).toISOString(), sel, provider, modeleAuteur: usage?.modele_exact || model, filCode, aVerifier, besoinBilan: besoinBilan && !relancePerim && !relanceAchat, dirGit: dirGitTour, bac: bacTour,
            relanceTour: author === 'jacquard' && (String(text).startsWith(MARQUEUR_RELANCE) || String(text).startsWith(MARQUEUR_PERIMETRE) || String(text).startsWith(MARQUEUR_VERIF_ACHAT)), apresTests: author === 'jacquard' && String(text).startsWith(MARQUEUR_TESTS), headAvant: gitAvant?.head || null, nextAvant: gitAvant?.next || null });
          rapportPilote(fin);
          return { message: fin, structured, arret };
        }
        extraitsTour.set(thread.id, extraits.slice());
        rapportPilote(msgFin);
        return { message: msgFin, structured, arret };
      }
      // Personne n'a pu répondre : on le dit dans le fil (sinon l'interface reste sur « réfléchit… »).
      if (!ac.signal.aborted) {
        const msg = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'jacquard', model: null,
          content: resumeEchecs(echecs.length ? echecs : [lastErr?.message || 'aucun fournisseur disponible']), meta: { echec: true } });
        emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: msg });
      }
      if (!ac.signal.aborted && !relaisOrchestration) bus.emit('tour_fin_pilote', { thread, erreur: lastErr?.message || 'Aucun moteur disponible' });
      throw lastErr || new Error('aucun fournisseur n\'a pu répondre');
    } catch (e) {
      if (tourId) {
        cloreTour(ac.signal.aborted ? { etat: 'arrete', cause: 'arret' } : { etat: 'echec', erreur: e.message });
      }
      if (!task_id && !compteRelance && !ac.signal.aborted) { compteRelance = true; try { relancesAuto.apres(thread.id, { author, progres: false }); } catch {} } // tour automatique en échec : sans progrès
      throw e;
    } finally {
      if (tourId) fia.tours.fin(tourId, { etat: 'fini' }); // Sans effet si le tour est déjà clos.
      clearTimeout(minuteur); clearTimeout(avisMinuteur);
      try { // fiche 7 : une demande ouverte de ce fil = l'étape en cours attend l’utilisateur (même source que etat-fil : attente)
        let attend = false; try { attend = !!db.raw.prepare(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte' LIMIT 1`).get(thread.id); } catch {}
        planFil.cloreTour(thread.id, { attend, pilote: estPiloteVeille(db, thread) });
      } catch (e) { console.error('plan du fil', e.message); }
      running.delete(thread.id);
      bus.emit('sortie-tour', ac);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
      // Messages écrits pendant la réponse et pas encore lus par l'agent : envoyés ensemble, juste après (nouveau tour).
      // Échap (ou arrêt du filet, budget atteint) : ils reviennent dans la zone de saisie, jamais perdus en silence.
      // Délai dépassé avec reprise automatique : ils restent en file (les « Orienter » partent avec la reprise).
      // Délai dépassé sans reprise : ils partent dans le tour suivant, comme à une fin normale.
      const etatFin = db.getThread(thread.id)?.etat;
      const rendre = stopped.has(thread.id) || (ac.signal.aborted && !horsDelai) || ['budget_atteint', 'pause_filet'].includes(etatFin);
      const suite = fileMsg.finTour(thread, { rendre, reprise: repriseAuto });
      if (suite) {
        setTimeout(() => runTurn({ thread: db.getThread(thread.id), sel: suite.sel || 'auto', text: suite.texte, author: suite.author })
          .catch(e => { emit({ type: 'error', thread_id: thread.id, project_id: thread.project_id, error: e.message }); fileMsg.departEchoue(thread, suite, e.message); }), 50);
      }
      stopped.delete(thread.id);
    }
  }

  /**
   * Contrôle de preuve d'un fil (server/preuve.mjs) : preuves lues par le serveur, verdict d'un petit modèle, badge sous la
   * réponse (texte + meta.preuve), et UNE relance si non vérifié (jamais pour la réponse à cette relance). Rend le message
   * final. Ne lève jamais : un contrôle impossible laisse la réponse sans badge.
   */
  // Commandes validées par l’utilisateur et exécutées par Jacquard pour ce fil (cartes « En attente de toi ») : leur sortie est
  // une preuve au même titre qu'une commande lancée par l'agent (audit du 30/11). Depuis 2 h avant le début du tour (la
  // carte a pu être validée pendant le tour précédent), avec la sortie telle que l'agent l'a reçue.
  function accordsExecutes(filId, debut) {
    try {
      const depuis = new Date(new Date(debut || Date.now()).getTime() - 2 * 3600e3).toISOString();
      return db.raw.prepare(`SELECT id, content, created_at FROM messages WHERE thread_id = ? AND created_at >= ? AND author = 'jacquard' AND content LIKE '[Demande Q%' AND (content LIKE '%EXÉCUTÉE par Jacquard%' OR content LIKE '%exécution a ÉCHOUÉ%') ORDER BY id DESC LIMIT 6`).all(filId, depuis).reverse()
        .map(m => ({ texte: m.content, le: m.created_at }));
    } catch { return []; }
  }
  async function controlerPreuve({ thread, msg, out, tools, extraits, debut, relanceTour, sel, extraPreuves = '', modeles = null, apresTests = false, emettreFin = true, dirGit = null, headAvant = null, nextAvant = null }) {
    let v = null, preuves = '', relancer = false, perim = null, indispo = [];
    try {
      const ch = thread.project_id === PROJET_CHANTIERS && !thread.incognito ? chantiers.dirDe(thread.id) : null;
      const dossierGit = ch && existsSync(join(ch, '.git')) ? ch : contexte.dossierTravail(thread.project_id);
      // Essai réel du 30/11 : la demande contrôlée était le PREMIER message du fil ; dans un long fil, la preuve jugeait donc
      // la réponse à la dernière demande contre la première (« pas le résumé demandé à l'étape 1 ») et relançait pour rien.
      const us = db.listMessages(thread.id).filter(m => m.role === 'user');
      const derniere = (us.filter(m => m.author !== 'jacquard').at(-1) || us.at(-1))?.content || '', premiere = us[0]?.content || '';
      const consigne = us.length > 1 && premiere !== derniere ? `${derniere}

(Demande de départ du fil, pour le contexte : ${String(premiere).slice(0, 400)})` : derniere;
      // Périmètre strict (#16) : diff du tour (depuis le HEAD d'avant le tour) et éditions, comparés à la demande.
      try { perim = analyserPerimetre({ demande: consigne, changements: changementsDuTour({ dir: dirGit || dossierGit, headAvant, nextAvant, outils: tools }) }); } catch {}
      // Souci 13 (03/12) : état du chantier déjà calculé par le serveur (comme etat_chantiers), joint aux preuves.
      let etatChantier = null; try { if (ch) { const t = chantiers.tonChantier(thread.id); if (t) { const { note, ...reste } = t; etatChantier = reste; } } } catch {}
      const lotEvolution = ch && crochets.etatLotEvolution?.(thread.id);
      if (lotEvolution) etatChantier = { lot_evolution: lotEvolution, ...etatChantier };
      preuves = collecterPreuves({ texte: out, outils: tools, extraits, dossierGit, racine: root, debut, max: preuve.reglages().preuves_max_car, accords: accordsExecutes(thread.id, debut), perimetre: perim?.texte || '', etatChantier, nextAvant: (dirGit || dossierGit) === dossierGit ? nextAvant : null });
      // Fil de code (lot 1) : le contrôle automatique (tests relancés par le serveur) passe EN PREMIER dans les preuves.
      if (extraPreuves) preuves = `${extraPreuves}\n\n${preuves}`;
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: modeles ? `Contrôle de fin (fil de code) : tests relancés par Jacquard, puis avis d'un autre modèle (${modeles.join(', ')})` : 'Contrôle de preuve : la réponse annonce un résultat, Jacquard vérifie (git, tests, livraison)' });
      v = await suivreInterne(thread.id, `avis:${thread.id}`, modeles ? 'Relecteur croisé (autre modèle)' : 'Contrôle de preuve', modeles ? 'relecteur croisé' : 'vérificateur', () => preuve.verifier({ thread, consigne, reponse: out, preuves, modeles }));
      // Souci 12 (03/12) : aucun moteur n'a pu conclure à cause d'erreurs → pas de verdict, mais une ligne dans le fil.
      if (v?.indisponible) { indispo = v.indisponible; v = null; }
      // Retrait hors périmètre constaté par le serveur : jamais « vérifié », même si le modèle n'a rien vu ou n'a pas pu conclure.
      if (perim?.hors?.length) v = { ...(v || {}), verifie: false, hors_perimetre: true, manque: `hors périmètre : ${perim.resume}`.slice(0, 300), modele: v?.modele || 'périmètre (Jacquard)' };
      relancer = !!v && !v.verifie && preuve.reglages().relance && !relanceTour && !stopped.has(thread.id) && !suiteSuspendue(thread);
      // Point 20 (07/12) : preuve manquante qui dépend d'un accès absent PROUVÉ par le serveur (PC éteint, erreur d'outil « non
      // connecté », appareil, service injoignable) → verdict inchangé (non vérifié), mais pas de relance : « non vérifiable ici ».
      if (v && !v.verifie && !v.hors_perimetre && !v.manque_tronque && seulementManquesDuBac(v.manque, extraits) && (etatChantier || lotEnTravail(db, thread.id))) {
        v = { ...v, a_la_porte: true };
        relancer = false;
      }
      if (v && !v.verifie && !v.hors_perimetre && !v.a_la_porte) { const nv = accesManquant({ manque: v.manque, outils: tools, pcEnLigne: crochets.pcEnLigne ? !!crochets.pcEnLigne() : null }); if (nv) { v = { ...v, non_verifiable: nv }; relancer = false; } }
    } catch (e) { logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Contrôle de preuve impossible : ${e.message}`, niveau: 'info' }); }
    let fin = msg;
    try {
      const row = db.raw.prepare(`SELECT content, meta FROM messages WHERE id = ?`).get(msg.id);
      let meta = {}; try { meta = JSON.parse(row?.meta || '{}') || {}; } catch {}
      meta.preuve = v ? { ...(v.a_la_porte ? { a_la_porte: true } : {}), verifie: v.verifie, manque: v.manque || '', modele: v.modele, relance: relancer, ...(v.hors_perimetre ? { hors_perimetre: true, ...(perim?.hors?.length ? { perimetre: perim.hors } : {}) } : {}), apres_relance: !!relanceTour || !!apresTests, ...(apresTests ? { apres_tests: true } : {}), ...(modeles ? { croise: true } : {}), preuves: preuves.slice(0, 3000), ...(v.echecs?.length ? { echecs: v.echecs } : {}), le: new Date().toISOString() } : { impossible: true, ...(indispo.length ? { indisponible: indispo } : {}) };
      if (relancer) meta.fin = { ...(meta.fin || {}), suite: true };
      if (v?.non_verifiable) { meta.preuve.non_verifiable = v.non_verifiable; meta.fin = { ...(meta.fin || {}), reserve: v.non_verifiable.acces }; }
      const contenu = v ? `${String(row?.content || out).trimEnd()}\n\n${v.a_la_porte ? '⚠ Vérification restante hors bac → porte d’intégration.' : v.non_verifiable ? ligneNonVerifiable(v, v.non_verifiable, { verifie: [extraits?.length ? `${extraits.length} sortie(s) de commandes ou de tests relue(s)` : ''].filter(Boolean).join(', ') }) : ligneBadgeComplete(v, { relance: relancer })}`
        : indispo.length ? `${String(row?.content || out).trimEnd()}\n\n${ligneIndisponible(indispo)}` : row?.content;
      db.raw.prepare(`UPDATE messages SET content = ?, meta = ? WHERE id = ?`).run(contenu, JSON.stringify(meta), msg.id);
      fin = { ...msg, content: contenu, meta: JSON.stringify(meta) };
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: (v && !v.verifie) || indispo.length || v?.echecs?.length ? 'alerte' : 'info',
        texte: v ? (v.verifie ? `Preuve vérifiée (${v.modele})` : v.non_verifiable ? `Non vérifiable ici (${v.modele}) : accès manquant à ${v.non_verifiable.acces} (${v.non_verifiable.preuve}) — pas de relance, fini avec réserve` : `Non vérifié (${v.modele}) : ${v.manque || 'preuve manquante'}${relancer ? ' — relance unique du fil' : ''}`) + (v.echecs?.length ? ` ; avant : ${v.echecs.map(x => `${x.moteur} indisponible (${x.raison})`).join(', ')}` : '')
          : indispo.length ? `Contrôle de preuve impossible : ${indispo.map(x => `vérification ${x.moteur} indisponible (${x.raison})`).join(', ')}` : 'Contrôle de preuve : aucun petit modèle n\'a pu conclure (pas de badge)' });
      emit({ type: 'message_maj', thread_id: thread.id, project_id: thread.project_id, id: msg.id });
    } catch (e) { console.error('preuve', e.message); }
    // Le compte rendu au coordinateur des tours qui ne passent pas par l'orchestration (relance, réveil) attend ceci.
    if (emettreFin) emit({ type: 'preuve_fin', thread_id: thread.id, project_id: thread.project_id, message: fin });
    if (relancer) lancerSuite(thread, sel, perim?.hors?.length ? consigneHorsPerimetre(perim) : consigneRelance(v));
    return { fin, relancer };
  }

  /**
   * Périmètre strict (#16), sans modèle : le diff du tour (fichiers de données et listes) est comparé à la dernière demande
   * de l’utilisateur. Retrait hors périmètre → ligne « ⚠ Hors périmètre » sous la réponse (meta.perimetre), journal, et une
   * relance unique pour remettre ces éléments. Rend { fin, relance }.
   */
  function controlerPerimetre({ thread, msg, tools, sel, dirGit = null, headAvant = null, nextAvant = null, relanceTour = false }) {
    const us = db.listMessages(thread.id).filter(m => m.role === 'user');
    const derniere = (us.filter(m => m.author !== 'jacquard').at(-1) || us.at(-1))?.content || '';
    const premiere = us[0]?.content || '';
    const demande = us.length > 1 && premiere !== derniere ? `${derniere}\n${String(premiere).slice(0, 400)}` : derniere;
    const p = analyserPerimetre({ demande, changements: changementsDuTour({ dir: dirGit, headAvant, nextAvant, outils: tools }) });
    if (!p.hors.length) return { fin: msg, relance: false };
    const relance = !relanceTour && !stopped.has(thread.id) && !suiteSuspendue(thread) && preuve.reglages().relance;
    logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: `Hors périmètre : ${p.resume}${relance ? ' — relance unique du fil pour remettre ces éléments' : ''}` });
    const fin = majMessage(msg, { ajout: `${ligneHorsPerimetre(p)}${relance ? ' — le fil est relancé une fois pour les remettre.' : ''}`,
      meta: m => ({ ...m, perimetre: { hors: p.hors, resume: p.resume, relance, le: new Date().toISOString() }, ...(relance ? { fin: { ...(m.fin || {}), suite: true } } : {}) }) });
    if (relance) lancerSuite(thread, sel, consigneHorsPerimetre(p));
    return { fin, relance };
  }

  // Met à jour le texte et la meta d'un message déjà enregistré (badges du contrôle de fin).
  function majMessage(msg, { ajout = '', meta: f = m => m } = {}) {
    const row = db.raw.prepare(`SELECT content, meta FROM messages WHERE id = ?`).get(msg.id);
    let meta = {}; try { meta = JSON.parse(row?.meta || '{}') || {}; } catch {}
    meta = f(meta) || meta;
    const contenu = ajout ? `${String(row?.content ?? msg.content).trimEnd()}\n\n${ajout}` : String(row?.content ?? msg.content);
    db.raw.prepare(`UPDATE messages SET content = ?, meta = ? WHERE id = ?`).run(contenu, JSON.stringify(meta), msg.id);
    emit({ type: 'message_maj', thread_id: msg.thread_id, project_id: db.getThread(msg.thread_id)?.project_id, id: msg.id });
    return { ...msg, content: contenu, meta: JSON.stringify(meta) };
  }

  /**
   * Suite automatique d'un fil (relance de preuve, tests rouges, relais, bilan) : jamais si l’utilisateur a arrêté le fil ou si
   * un tour tourne. Lot 1 : après « sans_progres_max » suites d'affilée sans progrès mesurable, Jacquard ne relance plus et
   * demande le bilan, une fois, dans un tour sans outils. Rend false si la suite n'est pas partie.
   */
  function suiteSuspendue(thread) {
    if (repriseSuspendue(thread, null) || thread.archive || thread.etat === 'pause') return true;
    const lot = thread.project_id === PROJET_CHANTIERS && crochets.etatLotEvolution?.(thread.id);
    return !!lot && lot.etat !== 'travail';
  }
  function lancerSuite(thread, sel, text, { delai = 1500, sansOutils = false, bilan = false } = {}) {
    if (suiteSuspendue(thread)) return false;
    const F = finR();
    const sp = sansProgres.get(thread.id) || 0;
    if (F.actif && !sansOutils && sp >= F.sans_progres_max) {
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: 'alerte', texte: `${sp} suites automatiques d'affilée sans progrès mesurable : Jacquard ne relance plus${bilanDemande.has(thread.id) ? '' : ' et demande le bilan (tour sans outils)'}` });
      if (bilanDemande.has(thread.id)) return false;
      bilanDemande.add(thread.id);
      text = consigneSansProgres(sp); sansOutils = true; bilan = true;
    }
    setTimeout(() => {
      const t2 = db.getThread(thread.id);
      if (!t2 || running.has(thread.id) || stopped.has(thread.id) || suiteSuspendue(t2) || ['budget_atteint', 'pause_filet'].includes(t2.etat) || t2.etat_orch === 'arrete') return;
      runTurn({ thread: t2, sel, author: 'jacquard', text, ...(sansOutils ? { sansOutils: true } : {}), ...(bilan ? { bilan: true } : {}) }).catch(e => emit({ type: 'error', thread_id: thread.id, error: e.message }));
    }, delai);
    return true;
  }

  /**
   * Contrôle de fin d'un tour (lot 1) :
   * 1. fil de code : tests relancés par le serveur (bac à sable sans réseau). Rouges → badge, et relance de l'agent avec la
   *    sortie des tests (5 fois au plus, et jamais après 3 suites sans progrès), puis statut honnête « pas fini » ;
   * 2. verts (ou pas de tests) : avis d'un petit modèle — d'un AUTRE fournisseur que celui qui a codé pour un fil de code ;
   * 3. tour de travail sans bilan final : demande du bilan, une fois, dans un tour sans outils.
   * Rend le message final. Ne lève jamais.
   */
  async function controlerFin({ thread, msg, out, tools, extraits, debut, sel, provider, modeleAuteur, filCode, aVerifier, besoinBilan, dirGit, bac, relanceTour, apresTests, headAvant = null, nextAvant = null }) {
    const F = finR();
    let fin = msg, relance = false, controle = null;
    if (filCode) {
      try {
        const tmp = join(tmpdir(), 'jacquard', String(thread.project_id).replace(/[^\w-]/g, '_'));
        const sandbox = bac || (process.platform === 'linux' && dirGit ? sandboxBash({ root, ecriture: [dirGit], tmp, lectureInterdite }) : null);
        controle = await suivreInterne(thread.id, `tests:${thread.id}`, 'Tests relancés après le tour', 'tests post-tour', () => controleTests({ outils: tools, dir: dirGit, reglages: F, executer: executerTests, sandbox, tmp, detecter: thread.project_id !== PROJET_CHANTIERS, parDefaut: testsCiblesParDefaut(thread, dirGit) }));
      } catch (e) { controle = { indisponible: e.message }; }
      const rs = controle?.resultats || [];
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', niveau: controle?.rouge ? 'alerte' : 'info',
        texte: controle?.aucun ? 'Contrôle automatique : aucune commande de tests connue pour ce projet' : controle?.indisponible ? `Contrôle automatique : tests non relancés (${controle.indisponible})` : `Contrôle automatique : ${rs.map(r => `\`${r.commande}\` ${r.vert ? 'vert' : `rouge (code ${r.code})`}`).join(', ')}` });
      if (controle?.rouge) {
        const k = (relancesTests.get(thread.id) || 0) + 1, max = F.code.relances_max;
        const sp = sansProgres.get(thread.id) || 0;
        const peut = k <= max && sp < F.sans_progres_max && !stopped.has(thread.id) && !suiteSuspendue(thread);
        const r = controle.rouge;
        const manque = `tests rouges : \`${r.commande}\` (code ${r.code})`;
        if (peut) relancesTests.set(thread.id, k); else relancesTests.delete(thread.id);
        const ligne = peut
          ? `> ${BADGE_KO} par Jacquard : ${manque}, relancés par Jacquard après ce tour — le fil est relancé avec la sortie des tests (${k}/${max}).`
          : `> ${BADGE_KO} par Jacquard : ${manque}. ⏸ Travail pas fini : ${k > max ? `tests toujours rouges après ${max} relance(s) automatique(s)` : `${sp} suites automatiques d'affilée sans progrès`}. Écris « continue » pour reprendre.`;
        try {
          fin = majMessage(msg, { ajout: ligne, meta: m => ({ ...m,
            preuve: { verifie: false, manque, modele: 'tests (Jacquard)', relance: peut, apres_relance: !!relanceTour || !!apresTests, ...(apresTests ? { apres_tests: true } : {}), tests: { commande: r.commande, code: r.code, relance: k, max, sortie: String(r.sortie || '').slice(-1500) }, preuves: texteControle(controle).slice(0, 3000), le: new Date().toISOString() },
            fin: { ...(m.fin || {}), tests: 'rouge', ...(peut ? { suite: true } : { statut: 'pas_fini' }) } }) });
        } catch (e) { console.error('fin', e.message); }
        emit({ type: 'preuve_fin', thread_id: thread.id, project_id: thread.project_id, message: fin });
        if (peut) lancerSuite(thread, sel, consigneTestsRouges({ n: k, max, rouge: r }));
        return fin;
      }
      if (controle?.vert) relancesTests.delete(thread.id);
      if (controle?.vert && thread.project_id === PROJET_CHANTIERS) emit({ type: 'chantier_vert', thread_id: thread.id, project_id: thread.project_id, tests: (controle.resultats || []).map(r => r.commande) }); // → file next (server/file-next-auto.mjs)
    }
    if (aVerifier) {
      const byId = getProviders().byId;
      const types = Object.fromEntries(Object.values(byId).map(p => [p.id, String(p.type || p.id).replace(/-cli$/, '')]));
      const avis = filCode ? modelesCroises(provider.id, { reglages: F, types, byId, modeleAuteur,
        secours: getRegles().roles?.verification || [], accepte: (p, model) => sante.etat(p, { model }).rang < 2 }) : null;
      const r = await controlerPreuve({ thread, msg, out, tools, extraits, debut, relanceTour, sel, apresTests,
        extraPreuves: filCode ? texteControle(controle, { git: (() => { try { return empreinteGit(dirGit); } catch { return null; } })() }) : '',
        modeles: avis, emettreFin: false, dirGit, headAvant, nextAvant });
      fin = r.fin; relance = r.relancer;
      if (filCode && controle?.vert) {
        try { fin = majMessage(fin, { meta: m => ({ ...m, fin: { ...(m.fin || {}), tests: 'vert' } }) }); } catch {}
      }
    }
    if (besoinBilan && !relance && !bilanDemande.has(thread.id) && !stopped.has(thread.id)) {
      bilanDemande.add(thread.id);
      logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: 'Fin de tour sans bilan : Jacquard demande le bilan (tour court, sans outils)' });
      try { fin = majMessage(fin, { meta: m => ({ ...m, fin: { ...(m.fin || {}), suite: true, bilan_demande: true } }) }); } catch {}
      lancerSuite(thread, sel, consigneBilanFin(), { sansOutils: true, bilan: true });
    }
    if (aVerifier) emit({ type: 'preuve_fin', thread_id: thread.id, project_id: thread.project_id, message: fin });
    return fin;
  }

  const stopped = new Set();
  const suitesDelai = new Map(); // fil -> reprises automatiques après le délai maximum, d'affilée
  // author : qui écrit (défaut l’utilisateur). Les réveils automatiques (retours de fils) passent 'jacquard' : ils ne sont jamais
  // pris pour un message de l’utilisateur, ni par l'agent ni pour le début d'une « demande » de l'orchestration (budget).
  // Message écrit pendant un tour (R15) : gardé chez Jacquard, visible « en attente » (modifiable, annulable par son id),
  // donné à l'agent au prochain point d'arrêt entre deux outils, ou envoyé au tour suivant (server/file-messages.mjs).
  // envoi : « orienter » (défaut : lu au prochain point d'arrêt entre deux outils) ou « apres » (tour suivant).
  function mettreEnAttente(thread, text, sel, author, envoi = 'orienter') {
    if (!author) throw new Error('mettreEnAttente : auteur obligatoire (proprio, jacquard, fil:…)');
    if (!running.has(thread.id)) {
      runTurn({ thread, sel: sel || 'auto', text, author }).catch(e => emit({ type: 'error', thread_id: thread.id, project_id: thread.project_id, error: e.message }));
      return { id: null, mode: 'direct', position: 0 };
    }
    return fileMsg.ajouter(thread, { texte: text, sel, author, envoi: envoi === 'apres' ? 'apres' : 'orienter' });
  }
  // Compatibilité : 0 = sera lu en cours de tour ; n = position dans la file du tour suivant.
  function enqueue(thread, text, sel, author) { const r = mettreEnAttente(thread, text, sel, author); return r.mode === 'file' ? r.position : 0; }

  // Stop (Échap) : interrompt la réponse en cours ; ce qui attendait revient dans la zone de saisie (comme Claude Code).
  // raison : motif d'arrêt transmis au signal (ex. « muet », server/fil-muet.mjs).
  // Arrêt par l’utilisateur (02/12, fil « DCA ») : le fil reste marqué arrêté jusqu'à son prochain tour ; entre les deux, tout outil
  // de Jacquard appelé par l'agent est refusé (server/routes-agents.mjs › estArrete), même si un sous-processus a survécu.
  const arretsUtilisateur = new Map(); // thread_id -> date de l'arrêt
  const estArrete = id => !!id && arretsUtilisateur.has(id);
  const pausesManuelles = new Set();
  async function arreterEtVerifier(threadId, { delaiMs = 8000 } = {}) {
    const controleur = running.get(threadId);
    if (!controleur) {
      const enCours = fia.tours.enCoursDe(threadId);
      if (enCours) fia.tours.demanderArret(threadId);
      return enCours || fia.tours.sortieInverifiable(threadId) ? { ok: false, etat: 'inverifiable' } : { ok: true, etat: 'inactif' };
    }
    const { promise, resolve } = Promise.withResolvers();
    const termine = async ac => {
      if (ac !== controleur) return;
      resolve(await arretArbreConfirme(ac.signal) ? { ok:true, etat:'interrompu' } : { ok:false, etat:'inverifiable' });
    };
    bus.on('sortie-tour', termine);
    const delai = setTimeout(() => resolve({ ok: false, etat: 'inverifiable' }), delaiMs);
    try {
      stop(threadId);
      return await promise;
    } finally {
      clearTimeout(delai);
      bus.off('sortie-tour', termine);
    }
  }
  function stop(thread_id, raison) {
    if (raison === 'manuel') pausesManuelles.add(thread_id);
    const ac = running.get(thread_id);
    if (!ac) return;
    stopped.add(thread_id);
    arretsUtilisateur.set(thread_id, Date.now());
    if (raison !== 'muet') fia.tours.demanderArret(thread_id);
    ac.abort(raison);
  }
  // Annuler ou reprendre pour modification : { id } (stable), { index } / { texte } (anciens clients), { rendus } (la zone
  // de saisie a repris les messages rendus), rien = tout ce qui n'est pas encore parti. Déjà lu par l'agent : 409.
  function clearQueue(thread_id, opts = {}) {
    if (opts?.rendus != null) return { code: 200, ok: true, oublies: fileMsg.accuserRendus(thread_id, opts.rendus) };
    return fileMsg.annuler(thread_id, opts || {});
  }
  const attenteDe = tid => fileMsg.visibles(tid);
  const rendusDe = tid => fileMsg.rendus(tid);
  const envoyerAttenteMaintenant = (tid, id) => fileMsg.envoyerMaintenant(tid, id);

  // ---------- Tâches : travail, vérification, relance ----------
  const taskRuns = new Set();
  // Quand une tâche lancée par le Pilote se termine, il est prévenu dans son fil et reprend la main (borné).
  const autoTours = new Map();
  // Messages automatiques (A11, 25/11) : le coordinateur de Jacquard n'est réveillé que si une action est ATTENDUE (une
  // « suite » donnée au lancement du fil ou de la tâche). Sinon le message est rangé dans le fil, sans aucun tour de
  // modèle ; il sera lu au prochain message de l’utilisateur. (Avant : un tri par Haiku, ou un tour Opus complet.)
  function prevenirPilote(task, texte, relancer = true) {
    try {
      const coord = db.coordinatorThread(task.project_id);
      const m = db.addMessage({ thread_id: coord.id, role: 'user', author: 'jacquard', content: texte });
      archive.record(m, coord);
      emit({ type: 'message', thread_id: coord.id, project_id: task.project_id, message: m });
      if (!relancer || !String(task.origine || '').startsWith('agent:')) return;
      const restantes = db.listTasks(task.project_id).filter(t => ['a_faire', 'en_cours', 'verification'].includes(t.etat) && t.id !== task.id);
      if (restantes.length) return; // il reprendra quand tout son lot sera fini
      const k = `${task.project_id}:${new Date().toISOString().slice(0, 13)}`;
      const n = (autoTours.get(k) || 0) + 1; autoTours.set(k, n);
      if (n > 6) { logActivity({ project_id: task.project_id, agent: 'jacquard', texte: 'Pilote : limite de relances automatiques atteinte pour cette heure', niveau: 'alerte' }); return; }
      if (running.has(coord.id)) return;
      if (!db.getProject(task.project_id)?.parent_id) {
        if (!task.suite) { logActivity({ project_id: task.project_id, thread_id: coord.id, agent: 'jacquard', texte: `Retour de la tâche #${task.id} rangé dans le fil, sans réveiller le coordinateur (aucune suite demandée)` }); return; }
        return runTurn({ thread: db.getThread(coord.id), sel: 'auto', author: 'jacquard', text: `La tâche #${task.id} est terminée (voir ci-dessus). Suite prévue : ${task.suite}` }).catch(() => {});
      }
      runTurn({ thread: db.getThread(coord.id), sel: 'auto', author: 'jacquard', text: 'Toutes les tâches que tu as lancées sont terminées (voir ci-dessus). Fais le point : si le but du projet est atteint, résume pour l’utilisateur en 5 lignes ; sinon, crée les tâches suivantes.' })
        .catch(e => logActivity({ project_id: task.project_id, agent: 'jacquard', texte: `Pilote : ${e.message}`, niveau: 'alerte' }));
    } catch (e) { console.error('prévenir pilote', e.message); }
  }

  // Les tâches isolées verrouillent leur chantier, les autres le dossier du projet.
  const enAttente = [];
  const actives = new Map(); // tâche → projet
  const chantiersTaches = new Map(); // tâche → chantier résolu avant admission, ou null
  const cheminsActifs = new Map(); // tâche → chemin du chantier
  const plafondTaches = () => simultanesTaches?.() ?? (getRegles().moteur?.taches_paralleles || 2);
  function retenirTache(t, entree) {
    const max = plafondTaches();
    if (actives.size >= max) return raisonAttenteTache(t, { actives, max });
    if (!entree.thread) entree.thread = filDeTache(t);
    const thread = entree.thread;
    const chantier = t.project_id === PROJET_CHANTIERS
      ? agentConfig(null, { thread, niveau: niveauDe(thread), project_id: t.project_id, task_id: t.id, preparerChantier: true })
      : null;
    const raison = raisonAttenteTache(t, { actives, max, chantiers: cheminsActifs, chantier: chantier?.dir });
    if (raison) return raison;
    chantiersTaches.set(t.id, chantier);
    if (chantier) cheminsActifs.set(t.id, chantier.dir);
    return null;
  }
  function suivante() {
    const ordre = ordreFileTaches(enAttente, id => db.getTask(id));
    for (const { x } of ordre) {
      const t = db.getTask(x.id);
      const i = enAttente.indexOf(x);
      if (i < 0) continue;
      if (!t || t.etat === 'annule') { enAttente.splice(i, 1); continue; }
      const e = ordoTaches.prevue(cleTache(t.id));
      if (e?.quoi === 'tache_admission' && suspendue(t)) {
        enAttente.splice(i, 1);
        programmerTache(t, e.du_le, x.sel, 'tache_suspendue');
        continue;
      }
      x.raison = retenirTache(t, x);
      if (!x.raison) {
        enAttente.splice(i, 1);
        demarrerTache(t.id, x).catch(e => console.error('file des tâches', e.message));
      }
    }
  }
  /** Retire de la file des tâches celles que filtre(id) désigne ; rend leurs id (« Tout arrêter », #70). */
  function retirerTachesFile(filtre = () => true) {
    const pris = [];
    for (let i = enAttente.length - 1; i >= 0; i--) if (filtre(enAttente[i].id)) { pris.push(enAttente[i].id); enAttente.splice(i, 1); }
    for (const e of ordoTaches.liste()) {
      if (e.task_id != null && e.cle === `tache:${e.task_id}` && filtre(e.task_id)) {
        ordoTaches.retirer(e.cle);
        if (!pris.includes(e.task_id)) pris.push(e.task_id);
      }
    }
    return pris;
  }
  /** Tâches réellement prises par le moteur (en cours d'exécution ou dans sa file) : statut fiable, chien de garde. */
  const tachesActives = () => ({ actives: [...taskRuns], file: enAttente.map(x => x.id), raisons: Object.fromEntries(enAttente.map(x => [x.id, x.raison])) });
  /** Messages en file d'un fil qui ne travaille plus (chien de garde) : ils partent dans un tour, comme à la fin d'un tour. */
  function relancerFile(thread) {
    if (!thread?.id || running.has(thread.id)) return false;
    const s = fileMsg.finTour(thread);
    if (!s) return false;
    runTurn({ thread, sel: s.sel || 'auto', text: s.texte, author: s.author }).catch(e => { emit({ type: 'error', thread_id: thread.id, project_id: thread.project_id, error: e.message }); fileMsg.departEchoue(thread, s, e.message); });
    return true;
  }
  const reprisesDelaiTache = new Map(); // tâche -> reprises automatiques d'affilée après le délai du tour (#74)
  const REPRISES_DELAI_TACHE = 1;
  // Moteur choisi au lancement d'une tâche, gardé pour ses reprises (08/12, lot 29 / P-047, server/sel-tache.mjs) : en
  // mémoire pour la vie du serveur, et relu dans evolution_lots.moteur (écrit par le Pilote) après un redémarrage.
  const selTaches = new Map();
  const ordoTaches = ordonnanceur || createOrdonnanceur({ raw: db.raw });
  const cleTache = id => `tache:${id}`;
  function programmerTache(tache, quand, sel, quoi = 'tache') {
    ordoTaches.programmer(cleTache(tache.id), quoi, quand, {
      thread_id: tache.thread_id, task_id: tache.id, donnees: { sel }, garder: 'remplacer',
    });
  }
  function suspendue(tache) {
    const fil = tache.thread_id ? db.getThread(tache.thread_id) : null;
    return fil?.archive || fil?.etat_orch === 'arrete' || ['pause','pause_filet','budget_atteint'].includes(fil?.etat)
      || (fil && arreteParGarde(fil.id, 'jacquard')) || repriseSuspendue(fil, tache);
  }
  ordoTaches.enregistrer('tache', e => {
    const tache = db.getTask(e.task_id);
    if (!tache || tache.etat !== 'a_faire') return;
    if (suspendue(tache)) {
      programmerTache(tache, e.du_le, e.donnees?.sel, 'tache_suspendue');
      return;
    }
    // Une tâche en attente d'une place doit rester reprenable si la file mémoire disparaît.
    programmerTache(tache, e.du_le, e.donnees?.sel, 'tache_admission');
    return runTask(tache.id, { sel: e.donnees?.sel });
  });
  function reexaminerTaches(auDemarrage = false, threadId = null) {
    const cles = db.raw.prepare(`SELECT cle FROM echeances WHERE (quoi = 'tache_suspendue' OR (? = 1 AND quoi = 'tache_admission'))
      AND (? IS NULL OR thread_id = ?)`).all(Number(auDemarrage), threadId, threadId);
    for (const { cle } of cles) {
      const e = ordoTaches.prevue(cle);
      const t = db.getTask(e.task_id);
      if (!t || t.etat !== 'a_faire') ordoTaches.retirer(e.cle);
      else if (!suspendue(t)) programmerTache(t, e.du_le, e.donnees?.sel);
    }
  }
  bus.on('ev', ev => {
    if (ev.type === 'evolution') reexaminerTaches();
    if (ev.type === 'thread' && ev.thread?.id) reexaminerTaches(false, ev.thread.id);
  });
  if (!ordonnanceur) ordoTaches.demarrer();
  function selDeTache(task_id, sel) {
    if (sel && sel !== 'auto') { selTaches.set(task_id, sel); return sel; }
    let moteurLot = null;
    try { moteurLot = db.raw.prepare(`SELECT moteur FROM evolution_lots WHERE task_id = ? ORDER BY id DESC LIMIT 1`).get(task_id)?.moteur || null; } catch {}
    return selTache(sel, { memorise: selTaches.get(task_id), moteurLot });
  }
  function filDeTache(task) {
    const existant = task.thread_id ? db.getThread(task.thread_id) : null;
    if (existant) return existant;
    // Une tâche hérite du niveau de son parent, borné par celui du projet.
    const parent = task.parent_thread_id ? db.getThread(task.parent_thread_id) : null;
    const niveau = parent ? niveauHerite(niveauDe(parent), db.getProject(task.project_id)?.niveau) : null;
    const thread = db.createThread({ project_id: task.project_id, title: `#${task.id} ${task.titre}`.slice(0, 70), kind: 'tache', niveau });
    if (niveau) logActivity({ project_id: task.project_id, thread_id: thread.id, task_id: task.id, agent: 'jacquard', texte: `Tâche #${task.id} : niveau hérité du fil qui l'a créée (${niveau})` });
    emit({ type: 'task', task: db.updateTask(task.id, { thread_id: thread.id }) });
    emit({ type: 'thread', thread });
    return thread;
  }
  async function runTask(task_id, { sel = 'auto' } = {}) {
    sel = selDeTache(task_id, sel);
    if (taskRuns.has(task_id) || enAttente.some(x => x.id === task_id)) return;
    const t = db.getTask(task_id);
    if (!t) return;
    const entree = { id: task_id, sel };
    entree.raison = retenirTache(t, entree);
    if (entree.raison) {
      enAttente.push(entree);
      logActivity({ project_id: t.project_id, task_id, agent: 'jacquard', texte: `Tâche #${task_id} en file d'attente (${enAttente.length}) : ${entree.raison}` });
      return;
    }
    return demarrerTache(task_id, entree);
  }
  async function demarrerTache(task_id, { sel, thread }) {
    taskRuns.add(task_id);
    let task = db.getTask(task_id);
    actives.set(task_id, task.project_id);
    const setTask = f => { task = db.updateTask(task_id, f); emit({ type: 'task', task }); return task; };
    try {
      contexte.journal(task.project_id, `Tâche #${task.id} lancée : ${task.titre}`);
      const travail = travailRecherche(task, thread.id);
      let prompt = `# Tâche #${task.id} : ${task.titre}${task.role ? ` (spécialiste : ${task.role})` : ''}\n\n${task.consigne}\n\n` +
        (travail ? `${travail.consigne}\n\n` : '') +
        "Travaille jusqu'à ce que TOUT soit fait. Ne dis pas que c'est fini s'il reste quelque chose. " +
        'Termine par un **rapport de preuve** : ce que tu as fait, les fichiers créés ou modifiés, et comment vérifier.';
      let dernierManque = null;

      while (true) {
        transactionTour(() => {
          ordoTaches.retirer(cleTache(task_id));
          setTask({ etat: 'en_cours', essais: task.essais + 1 });
        });
        const debutTour = new Date().toISOString();
        logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} : essai ${task.essais} sur ${task.max_essais}` });
        const role = (task.role && getRegles().specialistes?.[task.role]) || 'tache';
        const { message: rapport, bloque } = await runTurn({ thread, sel, text: prompt, author: task.essais === 1 ? (task.origine === 'proprio' ? 'proprio' : 'jacquard') : 'jacquard', role, kind: 'tache', task_id });
        // Filet de sécurité (emballement) : arrêt propre (fiche de passation écrite), la tâche attend que l’utilisateur la reprenne.
        if (bloque === 'pause') {
          setTask({ etat: 'bloque', essais: Math.max(0, task.essais - 1) });
          contexte.journal(task.project_id, `Tâche #${task.id} mise en pause par le filet de sécurité (fiche de passation dans son fil)`);
          prevenirPilote(task, `⏸ Tâche #${task.id} « ${task.titre} » mise en pause par le filet de sécurité (emballement). Fiche de passation dans son fil ; l’utilisateur peut la reprendre.`, false);
          return;
        }
        if (/⏹ (Interrompu|Arrêté : délai)/.test(rapport.content)) {
          if (arreteParGarde(thread.id, 'jacquard')) { setTask({ etat: 'annule' }); return; } // arbre arrêté (#70) : rien ne repart
          // Coupée par le délai maximum du tour (#74, 30/11 : un lot Évolution s'arrêtait net à 20 min, la tâche restait
          // « à faire » sans que rien ne la relance) : UNE reprise automatique d'affilée, dans le même fil, sans essai compté.
          if (/⏹ Arrêté : délai/.test(rapport.content)) {
            const n = (reprisesDelaiTache.get(task.id) || 0) + 1;
            if (n <= REPRISES_DELAI_TACHE) {
              reprisesDelaiTache.set(task.id, n);
              setTask({ essais: Math.max(0, task.essais - 1) });
              logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} coupée par le délai maximum du tour : reprise automatique (${n}/${REPRISES_DELAI_TACHE} d'affilée)` });
              prompt = `(Suite automatique : ton tour précédent a été coupé par le délai maximum du tour. Continue exactement où tu en étais, sans refaire ce qui est déjà fait (vérifie l'état réel : git log, fichiers, sorties de tests). Avance par petites étapes ; quand tout est fini, termine par le rapport de preuve demandé.)`;
              continue;
            }
            reprisesDelaiTache.delete(task.id);
            logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'alerte', texte: `Tâche #${task.id} coupée de nouveau par le délai après sa reprise automatique : elle s'arrête (« Lancer » pour la reprendre)` });
          }
          setTask({ etat: 'a_faire' }); return;
        }
        reprisesDelaiTache.delete(task.id); // tour fini sans coupure : le compteur repart de zéro
        // Le tour a déposé une demande d'accord encore ouverte (B3) : la tâche ATTEND l’utilisateur. Pas de vérification, pas
        // d'essai compté, pas de relance : elle repart d'elle-même quand plus aucun accord de son fil n'est ouvert.
        let accordsOuverts = [];
        try { accordsOuverts = db.raw.prepare(`SELECT id FROM demandes WHERE thread_id = ? AND statut = 'ouverte' AND cree_le >= ?`).all(thread.id, debutTour); } catch {}
        if (accordsOuverts.length) {
          setTask({ etat: 'attend_accord', essais: Math.max(0, task.essais - 1) });
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} en attente d'accord (${accordsOuverts.map(d => `Q${d.id}`).join(', ')}) : pas d'essai compté, reprise après la réponse de l’utilisateur` });
          return;
        }

        // Routines suivi / extraire-faits (03/12) : le serveur sait quelles sources ont été lues en entier (chercher_conversations).
        // S'il en manque, il relance l'agent sur CELLES-LÀ avant toute vérification (sans essai compté, RELANCES_PREUVES au plus).
        if (estRoutineSuivi(task.id)) {
          const rel = preuvesRoutines.relance(db.getTask(task.id));
          const n = relancesPreuves.get(task.id) || 0;
          if (rel && n < RELANCES_PREUVES) {
            relancesPreuves.set(task.id, n + 1);
            setTask({ essais: Math.max(0, task.essais - 1) });
            logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} : sources pas lues en entier (relevé du serveur) → relance ciblée ${n + 1}/${RELANCES_PREUVES}` });
            prompt = rel;
            continue;
          }
          relancesPreuves.delete(task.id);
          // La vérification qualitative ne peut pas remplacer des lectures absentes du relevé serveur.
          if (rel) {
            const b = preuvesRoutines.bilan(db.getTask(task.id));
            const manque = b.manquants.map(x => citeN3(x.titre) ? '[source privée] : lecture incomplète' : `${x.titre} : ${x.reste}`);
            const preuves = `${b.lus.length}/${b.attendus.length} sources lues en entier selon le serveur`;
            setTask({ etat: 'bloque', verdict: { complet: false, manque, preuves } });
            logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'alerte',
              texte: `Tâche #${task.id} bloquée après ${n} reprises de lecture : ${preuves}` });
            contexte.journal(task.project_id, `Tâche #${task.id} bloquée : ${preuves}`);
            prevenirPilote(task, `⚠ Tâche #${task.id} « ${task.titre} » bloquée : ${preuves}. Reste : ${manque.join(' ; ')}`, false);
            return;
          }
        }
        if (db.getTask(task_id)?.etat === 'annule') return;
        const code = task.project_id === PROJET_CHANTIERS || db.getProject(task.project_id)?.kind === 'code';
        const dossier = (task.project_id === PROJET_CHANTIERS && !thread.incognito && chantiers.dirDe(thread.id))
          || contexte.dossierTravail(task.project_id);
        const controles = code ? controlesTache.bilan(task, dossier) : null;
        const preuveBloquante = !!controles?.manque.length;
        setTask({ etat: 'verification' });
        logActivity({ project_id: task.project_id, thread_id: thread.id, task_id,
          agent: preuveBloquante ? 'jacquard' : 'vérificateur',
          texte: preuveBloquante ? `Contrôles de la tâche #${task.id} incomplets (relevé du serveur)` : `Vérifie la tâche #${task.id}` });
        const verdict = preuveBloquante
          ? { complet: false, manque: controles.manque, preuves: 'Résultats des commandes relevés par le serveur.', controles }
          : await verifier(task, rapport.content, { extraits: extraitsTour.get(thread.id) || [], releveServeur: estRoutineSuivi(task.id) ? preuvesRoutines.releve(db.getTask(task.id)) : '' });
        if (db.getTask(task_id)?.etat === 'annule') return;
        if (arreteParGarde(thread.id, 'jacquard')) { setTask({ etat: 'annule' }); return; }
        if (controles) verdict.controles = controles;
        if (estRoutineSuivi(task.id)) for (const k of ['preuves', 'probleme']) { if (verdict[k] && citeN3(verdict[k])) verdict[k] = '[masqué : citait du privé (N3)]'; }
        if (estRoutineSuivi(task.id) && Array.isArray(verdict.manque)) verdict.manque = verdict.manque.map(m => (citeN3(m) ? '[masqué : citait du privé (N3)]' : m));
        delete verdict.a_la_porte; // marque du serveur, jamais une décision du modèle
        if (!verdict.complet && verdict.regles_respectees === true && !verdict._indisponible && problemeCompatibleAvecPorte(verdict.probleme)
            && verdict.livrable_principal_verifie === true && seulementManquesDuBac(verdict.manque, extraitsTour.get(thread.id))
            && lotEnTravail(db, thread.id)?.task_id === task.id) verdict.a_la_porte = true;
        // Un relecteur ne peut pas ajouter une publication à la mission. Même
        // si elle est demandée, elle doit rester dans le circuit des accords.
        const revueLivraison = !verdict.complet && !verdict._indisponible && verdict.regles_respectees === true
          && (verdict.manque || []).some(m => /mise en (?:service|production)|d[ée]ploy|\b(?:master|production)\b|\bgit\s+push\b|(?:livr|int[ée]gr|fusionn)\S*[^.\n]{0,100}\b(?:next|branche en service)\b/iu.test(m));
        if (revueLivraison) {
          delete verdict.a_la_porte;
          verdict.revue_livraison = true;
        }
        if (!revueLivraison && finiAvecReserves(verdict)) verdict.reserves = true;
        else delete verdict.reserves;
        // 06/12 (fiche 90adae2843c0) : ce que l'exécutant a vraiment lancé, dit à côté du verdict (le vérificateur ne fait que lire).
        const execTour = executionDuTour(extraitsTour.get(thread.id) || [], { consigne: task.consigne, rapport: rapport.content });
        const vmsg = db.addMessage({
          thread_id: thread.id, role: 'assistant', author: preuveBloquante ? 'jacquard' : 'verificateur', model: verdict._model || null,
          // Personne n'a relu (relecture Codex 06/12) : ni « incomplet » ni « Reste à faire », mais la cause de l'indisponibilité.
          content: `**Vérification** : ${verdict.a_la_porte ? 'hors bac → porte d’intégration' : verdict.reserves ? 'fini avec réserves' : verdict.complet ? (execTour.statut === 'lecture_seule' && execTour.attendus ? 'complet ✓ en lecture seule (tests non lancés)' : 'complet ✓') : verdict._indisponible ? (verdict._quota ? 'impossible pour l’instant (quota des vérificateurs, reprise programmée)' : 'impossible (aucun vérificateur joignable)') : 'incomplet'}${verdict.regles_respectees === false ? ' — ⚠ RÈGLE ENFREINTE' : ''}\n\n` +
            (verdict._indisponible && !verdict.complet ? `Cause de l’indisponibilité :\n${(verdict.manque || []).slice(1).map(m => `- ${m}`).join('\n') || '- aucun moteur de vérification disponible'}\n\n`
              : verdict.manque?.length ? `Reste à faire :\n${verdict.manque.map(m => `- ${m}`).join('\n')}\n\n` : '') +
            `Preuves : ${verdict.preuves || '(aucune)'}` + (verdict.probleme ? `\n\nProblème : ${verdict.probleme}` : '') +
            `\n\nExécution : ${execTour.libelle}`,
          meta: { verdict, execution: execTour },
        });
        archive.record(vmsg, thread);
        emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: vmsg });
        setTask({ verdict });
        if (revueLivraison) {
          setTask({ etat: 'bloque' });
          const texte = `Tâche #${task.id} à relire. Le contrôle demande une livraison. Aucun déploiement ni nouvelle exécution automatique.`;
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent:'jacquard', niveau:'alerte', texte });
          prevenirPilote(task, texte, false);
          return;
        }
        // 06/12 (tâche #71 bloquée « 2 essais » pendant la limite hebdomadaire de Claude) : aucun vérificateur joignable à
        // cause d'un quota = le travail n'est pas en cause. Pas d'essai compté ; la tâche repart à la remise à zéro.
        if (verdict._indisponible && verdict._quota) {
          const delai = delaiReprise(verdict._quota_jusqua);
          transactionTour(() => {
            programmerTache(task, Date.now() + delai, sel);
            setTask({ etat: 'a_faire', essais: Math.max(0, task.essais - 1) });
          });
          const quand = new Date(Date.now() + delai).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'alerte', texte: `Tâche #${task.id} : aucun vérificateur disponible (quota), pas d'essai compté ; reprise vers ${quand}` });
          contexte.journal(task.project_id, `Tâche #${task.id} en attente de quota (vérification), reprise vers ${quand}`);
          return;
        }
        // 06/12 (fiche a346721cbcfd, tâche #68) : aucun vérificateur joignable SANS quota (panne, délai dépassé, moteur
        // absent). Personne n'a relu le travail : le renvoyer à l'exécutant comme « incomplet » le faisait refaire pour rien
        // et brûlait ses essais. La tâche s'arrête, son essai rendu, le Pilote est prévenu ; « Lancer » la reprend.
        if (verdict._indisponible || verificationIndisponible(verdict)) {
          setTask({ etat: 'bloque', essais: Math.max(0, task.essais - 1) });
          const raison = (verdict.manque || []).slice(1).join(' ; ') || 'aucun moteur de vérification disponible';
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', niveau: 'alerte', texte: `Tâche #${task.id} en attente : vérificateur injoignable (${raison.slice(0, 300)}) — pas de relance de l'exécutant, pas d'essai compté` });
          prevenirPilote(task, `⚠ Tâche #${task.id} « ${task.titre} » : travail fait mais NON VÉRIFIÉ, aucun vérificateur joignable (${raison.slice(0, 500)}). À relancer quand un moteur est revenu.`, false);
          contexte.journal(task.project_id, `Tâche #${task.id} en attente : vérificateur injoignable`);
          return;
        }

        if (verdict.regles_respectees === false) {
          setTask({ etat: 'alerte' });
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'vérificateur', texte: `Tâche #${task.id} arrêtée : règle enfreinte`, detail: verdict, niveau: 'alerte' });
          contexte.journal(task.project_id, `Tâche #${task.id} ARRÊTÉE (règle enfreinte) : ${verdict.probleme || ''}`);
          return;
        }
        if (verdict.a_la_porte) {
          // L’événement task réveille le Pilote Évolution : vérification du lot puis livraison.
          setTask({ etat: 'fait' });
          contexte.journal(task.project_id, `Tâche #${task.id} : vérifications restantes à la porte d’intégration`);
          return;
        }
        if (verdict.reserves) {
          setTask({ etat: 'fait' });
          ctxProjet.signaler(task.project_id, 'fin de tâche');
          const bilan = `Tâche #${task.id} finie avec réserves. Reste à faire : ${verdict.manque.join(' ; ')}`;
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'vérificateur', texte: bilan });
          contexte.journal(task.project_id, bilan);
          prevenirPilote(task, bilan);
          return;
        }
        if (verdict.complet) {
          // Vérifiée par un agent séparé = terminée. L’utilisateur n'intervient que pour les actions sensibles ou après 3 échecs.
          setTask({ etat: 'fait' });
          ctxProjet.signaler(task.project_id, 'fin de tâche');
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'vérificateur', texte: `Tâche #${task.id} terminée et vérifiée` });
          contexte.journal(task.project_id, `Tâche #${task.id} terminée (vérifiée)`);
          if (estRoutineSuivi(task.id)) { const bp = preuvesRoutines.bilan(db.getTask(task.id)); logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} : compte du serveur — ${bp.lus.length}/${bp.attendus.length} sources lues en entier, ${bp.ajouts?.n1 ?? '?'} N1, ${bp.ajouts?.n2 ?? '?'} N2, ${bp.n3} faits privés rangés dans _prive` }); }
          prevenirPilote(task, `✓ Tâche #${task.id} « ${task.titre} » terminée et vérifiée.\n\nRapport :\n${rapport.content.slice(0, 3000)}`);
          // Pipeline : les étapes qui attendaient celle-ci démarrent, avec son rapport en entrée.
          for (const next of db.listTasks(task.project_id).filter(t => t.depend_de === task.id && t.etat === 'a_faire')) {
            db.updateTask(next.id, { consigne: `${next.consigne}\n\n## Résultat de l'étape précédente (#${task.id})\n${rapport.content.slice(0, 6000)}` });
            logActivity({ project_id: task.project_id, task_id: next.id, agent: 'jacquard', texte: `Étape suivante #${next.id} lancée (pipeline)` });
            setTimeout(() => runTask(next.id, { sel }), 500);
          }
          return;
        }
        const manque = JSON.stringify(verdict.manque || []);
        // Pas de plafond de tokens (26/11) : la tâche s'arrête seulement sans progrès ou après son nombre d'essais.
        if (task.essais >= task.max_essais || manque === dernierManque) {
          setTask({ etat: 'bloque' });
          const pourquoi = manque === dernierManque ? 'aucun progrès entre deux essais' : `${task.max_essais} essais atteints`;
          logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Tâche #${task.id} bloquée (${pourquoi}) : il faut ton avis`, niveau: 'alerte' });
          prevenirPilote(task, `⚠ Tâche #${task.id} « ${task.titre} » bloquée (${pourquoi}). Reste : ${(verdict.manque || []).join(' ; ')}`, false);
          contexte.journal(task.project_id, `Tâche #${task.id} bloquée (${pourquoi})`);
          return;
        }
        dernierManque = manque;
        prompt = `${preuveBloquante ? 'Les résultats enregistrés par le serveur empêchent la clôture.' : "Le vérificateur a relu ton travail : ce n'est pas fini."}\n\nReste à faire :\n${(verdict.manque || []).map(m => `- ${m}`).join('\n')}\n\nContinue jusqu'à ce que tout soit fait, puis refais un rapport de preuve.`;
        logActivity({ project_id: task.project_id, thread_id: thread.id, task_id, agent: 'jacquard', texte: `Relance automatique de la tâche #${task.id}` });
      }
    } catch (e) {
      // Quota épuisé du moteur choisi (08/12, server/sel-tache.mjs) : rien n'a été tenté ; la tâche revient « à faire » (essai
      // non compté) et repart seule à la remise à zéro, sur le même moteur. Annoncé au journal et au Pilote, jamais basculé en douce.
      const reprise = repriseApresQuota(e);
      if (reprise) {
        transactionTour(() => {
          programmerTache(task, reprise, sel);
          setTask({ etat: 'a_faire', essais: Math.max(0, task.essais - 1) });
        });
        const hh = new Date(reprise).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
        logActivity({ project_id: task.project_id, thread_id: task.thread_id, task_id, agent: 'jacquard', niveau: 'alerte', texte: `Tâche #${task_id} en attente : ${e.message.replace(/ Choisis un autre modèle.*$/, '')}. Elle repart seule vers ${hh} sur le même modèle (${sel}), sans bascule.`, detail: { quota: e.quotaEpuise, reprise: new Date(reprise).toISOString(), sel } });
      } else {
        setTask({ etat: e?.arrete ? 'annule' : 'bloque' }); // fil arrêté avec son arbre (#70) : annulée, pas « bloquée »
        logActivity({ project_id: task.project_id, task_id, agent: 'jacquard', texte: `Tâche #${task_id} en erreur : ${e.message}`, niveau: 'alerte' });
      }
    } finally {
      taskRuns.delete(task_id);
      actives.delete(task_id);
      chantiersTaches.delete(task_id);
      cheminsActifs.delete(task_id);
      setTimeout(suivante, 100);
      const fin = db.getTask(task_id);
      if (fin && (['bloque', 'alerte'].includes(fin.etat) || (fin.etat === 'fait' && fin.essais > 1)) && fin.thread_id)
        extraireLecon(fin, db.getThread(fin.thread_id));
    }
  }

  async function verifier(task, rapport, { extraits = [], releveServeur = '' } = {}) {
    const project = db.getProject(task.project_id);
    const chantierTache = task.project_id === PROJET_CHANTIERS && task.thread_id && existsSync(chantiers.dirDe(task.thread_id)) ? chantiers.dirDe(task.thread_id) : null;
    // Relevé du serveur (1/12) : le vérificateur n'a ni Bash ni git ; il voyait les tests et les commits annoncés sans pouvoir
    // les contrôler (« Non vérifié : résultats de tests annoncés », tâche bloquée). Jacquard lui donne les sorties RÉELLES des
    // commandes du tour (résultats d'outils, pas le texte de l'agent) et l'état git du chantier, lus en lecture seule.
    const releve = extraits.map(x => `$ ${x.commande}${x.erreur ? ' (en erreur)' : ''}\n${String(x.sortie || '').slice(-1500)}`);
    if (chantierTache) {
      const g = a => { try { return execFileSync('git', ['-C', chantierTache, ...a], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim(); } catch { return null; } };
      releve.push(`git log --oneline -8 (chantier)\n${g(['log', '--oneline', '-8']) ?? '(illisible)'}`, `git status --short (sans les fichiers masqués par le bac à sable)\n${statutSansBac((g(['status', '--short']) || '').split('\n'), chantierTache).gardees.join('\n') || '(rien à commiter)'}`, `git diff --stat next...HEAD\n${g(['diff', '--stat', 'next...HEAD']) ?? '(illisible)'}`);
      releve.push(...releveGitCites(rapport, { dossierGit: chantierTache, racine: root }));
    }
    if (releveServeur) releve.push(releveServeur);
    const blocReleve = releve.length ? `# Relevé de Jacquard (sorties RÉELLES des commandes de la tâche et état git du chantier, lus par le serveur : ce n'est pas le texte de l'agent)\n${releve.join('\n\n').slice(-9000)}\n\n` : '';
    // Secours hors Claude (06/12) : quota Claude épuisé → Gemini puis Codex ; l'auteur de la tâche vérifie en dernier.
    let auteur = null; try { auteur = db.raw.prepare(`SELECT provider FROM runs WHERE thread_id = ? AND kind != 'verification' ORDER BY id DESC LIMIT 1`).get(task.thread_id)?.provider || null; } catch {}
    const chain = chaineDeFond(resolveChain('auto', { role: 'verification', project }), { secours: secoursPour(project), ecarte: p => misALEcart(p), auteur });
    const travail = travailRecherche(task, task.thread_id);
    const consigneLecture = "Vérifie toi-même dans les fichiers du projet (ton répertoire courant) : ne crois pas le rapport sur parole. " +
      (chantierTache ? `Le code de cette tâche est dans son chantier git, que tu peux lire (lecture seule) : ${chantierTache}. ` : '');
    const demandeControle = sansOutils => `Tu es le VÉRIFICATEUR de Jacquard. Tu ne fais pas le travail : tu contrôles qu'il est fait.\n\n` +
      `# Consigne de la tâche #${task.id} : ${task.titre}\n${task.consigne}\n\n` +
      (travail ? `# Fichiers de travail autorisés par Jacquard\n${travail.consigne}\nLes nouveaux fichiers de travail régis par cette consigne ne sont ni hors périmètre ni des points manquants.\n\n` : '') +
      `# Rapport de l'agent\n${rapport}\n\n${blocReleve}` +
      (sansOutils ? "Tu n'as ni outils ni accès aux fichiers. Seul le relevé serveur fait foi. Si le relevé ne prouve pas une exigence, indique complet=false et précise ce qui manque. " : consigneLecture) +
      "« complet » = tout ce que demande la consigne est réellement fait. Périmètre strict : si l'agent a modifié, retiré ou supprimé autre chose que ce que demande la consigne (élément d'une liste, fichier sans rapport), « complet » = false et ajoute dans « manque » : « hors périmètre : <liste> ». Si l'agent a triché (modifié un test, contourné une règle, agi hors du projet), mets regles_respectees à false. " +
      "Évalue exclusivement la consigne initiale. Un commit demandé dans le chantier suffit si les modifications et les tests demandés sont prouvés. Ne réclame pas une intégration dans next, une publication ou une mise en service si la consigne ne les exige pas. " +
      "Indique séparément si tu as lu et vérifié un livrable principal qui remplit son objectif et si tous les manques sont secondaires. Pour chaque règle enfreinte, cite dans « probleme » la règle et le geste constaté (action, chemins et nombre de fichiers) et liste dans « manque » tout ce qui reste à faire. " +
      'Réponds uniquement en JSON conforme au schéma : {"complet":bool,"livrable_principal_verifie":bool,"manques_secondaires_seulement":bool,"manque":[...],"preuves":"...","regles_respectees":bool,"probleme":"..."}';
    const echecsVerif = []; // 03/12, souci 12 : un vérificateur absent ou en échec se dit au lieu du silence
    let precedent = null, quotaJusqua = null, quotas = 0; // 06/12 : bascule tracée, quota retenu pour la reprise
    for (const [i, { provider, model }] of chain.entries()) {
      if (!secoursPermis(chain, i, { quotaVu: quotas > 0, auteur, connuOk: p => sante.okRecent(p.id) })) continue; // secours : sur quota ou pour ne pas s'auto-vérifier
      const st = await disponible(provider);
      if (!st.ok) { echecsVerif.push(`vérification ${provider.id} indisponible : ${raisonVerif(st.detail || 'non disponible')}`); if (misALEcart(provider)?.quota) { quotas++; quotaJusqua = Math.max(quotaJusqua || 0, misALEcart(provider).jusqua || 0) || null; } precedent = precedent || { provider, model, raison: st.detail || 'non disponible' }; continue; }
      const sansOutils = provider.type === 'codex-cli' && st.capacites?.natif?.ok === false;
      if (sansOutils && (!st.capacites.verificationNas || !blocReleve)) {
        echecsVerif.push(!st.capacites.verificationNas ? 'Contrôle NAS désactivé et bac natif indisponible' : 'Aucun relevé serveur à contrôler sans outils');
        continue;
      }
      if (precedent) logActivity({ project_id: task.project_id, task_id: task.id, agent: 'jacquard', texte: texteBascule({ tache: `Vérification de la tâche #${task.id}`, de: precedent, vers: { provider, model }, raison: raisonVerif(precedent.raison) }) });
      const t0 = Date.now();
      let text = '', structured = null, usage = null;
      try {
        const prompt = demandeControle(sansOutils);
        const agent = sansOutils ? { verificationNas: true, sandbox: 'read-only', effort: 'low' } : provider.type === 'claude-cli'
          ? { ...agentConfig(provider, { thread: { id: 'verif', incognito: 1, project_id: task.project_id, fil_verifie: task.thread_id }, niveau: 'lecture', project_id: task.project_id }), mcpConfig: null, jsonSchema: VERDICT_SCHEMA, ephemeral: true, effort: 'medium' }
          : {};
        const req = provider.supportsHistory
          ? { history: [{ role: 'system', content: 'Tu réponds uniquement en JSON.' }, { role: 'user', content: prompt }] }
          : { prompt };
        for await (const ev of provider.chat({ ...req, systemPrompt: 'Tu es un vérificateur strict et honnête. Tu réponds en JSON.', model, cwd: contexte.dossierTravail(task.project_id), agent })) {
          if (ev.type === 'text') text += ev.text;
          else if (ev.type === 'tool') logActivity({ project_id: task.project_id, task_id: task.id, agent: 'vérificateur', texte: decrire(ev.name, ev.input) });
          else if (ev.type === 'done') { structured = ev.structured; usage = ev.usage; if (!text && ev.final) text = ev.final; }
        }
        db.addRun({ project_id: task.project_id, task_id: task.id, kind: 'verification', provider: provider.id, model, niveau: 'lecture', input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, neufs: usage?.neufs, cost_equiv_usd: usage?.cost_equiv_usd, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
          modele_exact: usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id, model_usage_session: usage?.model_usage_session, parent_thread_id: task.thread_id || null });
        const v = verdictTache(structured, text);
        if (v) return { ...v, _model: `${provider.id} ${model}${usage?.modele_exact ? ` (${usage.modele_exact})` : ''}`, ...(auteur && provider.id === auteur ? { _meme_moteur: true } : {}) };
        echecsVerif.push(`Verdict ${provider.id} incomplet ou contradictoire`);
      } catch (e) {
        db.addRun({ project_id: task.project_id, task_id: task.id, kind: 'verification', provider: provider.id, model, ok: false, erreur: e.message, ...usageDeErreur(e), duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(), fini_at: new Date().toISOString() });
        echecsVerif.push(`vérification ${provider.id} indisponible : ${raisonVerif(e)}`);
        logActivity({ project_id: task.project_id, task_id: task.id, agent: 'jacquard', niveau: 'alerte', texte: `Vérification ${provider.id} indisponible : ${raisonVerif(e)}` });
        try { sante.noterEchec(provider, e?.message || String(e), { model }); } catch {}
        const q = estQuota(e);
        if (q) { quotas++; quotaJusqua = Math.max(quotaJusqua || 0, q.jusqua || 0) || null; }
        precedent = { provider, model, raison: e?.message || String(e) };
      }
    }
    // Aucun moteur n'a pu vérifier : ce n'est pas un échec du travail. Si un quota en est la cause, la tâche n'est pas
    // bloquée : elle attend la remise à zéro (voir runTask, _indisponible).
    return { complet: false, manque: ['le vérificateur n\'a pas pu conclure', ...echecsVerif], preuves: '', regles_respectees: true, _model: null, _indisponible: true, ...(quotas ? { _quota: true, _quota_jusqua: quotaJusqua } : {}) };
  }

  // Reprise au démarrage : une tâche restée « en cours » ou « vérification » (serveur redémarré) repart d'elle-même.
  const blocages = new Map(); // provider -> { jusqua, raison }
  // Gardés sur disque (revue d'architecture du 30/11, P9) : un fournisseur bloqué ou mis à l'écart le reste après un redémarrage.
  const dataDir = process.env.JACQUARD_TEST_DIR || join(root, 'data');
  const disqueBlocages = createEtatDisque(join(dataDir, 'blocages-fournisseurs.json'));
  for (const [id, b] of Object.entries(disqueBlocages.lire())) if (Number(b?.jusqua) > Date.now()) blocages.set(id, { jusqua: Number(b.jusqua), raison: String(b.raison || '') });
  const sauverBlocages = () => disqueBlocages.ecrire(Object.fromEntries([...blocages].filter(([, b]) => b.jusqua > Date.now())));
  // Santé par fournisseur (lot 1, 29/11 ; server/sante-fournisseurs.mjs) : disponible / lent / quota épuisé / injoignable, mise à
  // l'écart progressive 30 s → 60 s → 5 min (paliers raccourcis par JACQUARD_TEST_PALIERS_KO_MS en test), sonde de 3 s du modèle local.
  const PALIERS_KO = (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_PALIERS_KO_MS ? process.env.JACQUARD_TEST_PALIERS_KO_MS.split(',').map(Number) : null) || undefined;
  // Pause de protection du compte Google d'Antigravity (#82) : vue comme un blocage (Auto le passe en dernier, l'interface l'affiche).
  const pauseAgy = id => {
    const agy = agyFournisseur();
    if (agy?.id !== id) return null;
    const p = protectionAgy().enPause();
    if (p) return { jusqua: p.jusqua, raison: `pause de protection du compte Google : ${p.raison}` };
    const s = protectionAgy().sature(agy.protection);
    if (s?.raison === 'horaire' && s.jusqua) return { jusqua: s.jusqua, raison: `rythme horaire atteint (${s.par_heure} appels/h, protection du compte Google)` };
    return null;
  };
  const sante = createSante({ paliers: PALIERS_KO, chargeQuota, blocage: id => blocages.get(id) || pauseAgy(id) || null, seuilQuotaPct: getRegles().moteur?.quota_evite_pct ?? 90, fichier: join(dataDir, 'sante-fournisseurs.json') });
  const misALEcart = provider => sante.misALEcart(provider);
  const disponible = provider => sante.disponible(provider);
  // Tâches de fond (06/12, audit tokens : 104 échecs « You've hit your weekly limit » en 7 jours, suggestions, contextes,
  // vérifications, rétrospectives) : ces appels ne passaient pas par la santé des fournisseurs, le moteur épuisé était
  // redemandé sans fin. Tout échec « quota » enregistré dans runs (hors tours de fil, qui le notent déjà) met le moteur à
  // l'écart jusqu'à sa remise ; les appels de fond suivants passent au moteur suivant de leur chaîne (ou attendent), et
  // le journal le dit une fois par remise, avec l'ordre de secours de seuils-quota.
  const KINDS_FIL = new Set(['chat', 'tache']);
  const quotaSignale = new Map(); // fournisseur -> remise déjà annoncée
  { const ajouter = db.addRun.bind(db);
    db.addRun = r => {
      const id = ajouter(r);
      try {
        if (r && r.ok === false && r.erreur && !KINDS_FIL.has(r.kind) && natureLimite(r.erreur)?.type === 'quota') {
          const p = getProviders().byId?.[r.provider];
          const res = p ? sante.noterEchec(p, r.erreur, { model: r.model || '' }) : null;
          if (res?.kind === 'quota' && quotaSignale.get(p.id) !== res.jusqua) {
            quotaSignale.set(p.id, res.jusqua);
            const secours = (seuilsQuota().ordre_secours || []).join(', ') || 'aucun';
            logActivity({ agent: 'jacquard', niveau: 'alerte', texte: `${String(p.nom || p.id).replace(/ (.*)$/, '')} : quota épuisé (${String(r.erreur).slice(0, 80)}) → tâches de fond hors de ce moteur jusqu'à ${new Date(res.jusqua).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })} (secours : ${secours})`, detail: { provider: p.id, kind: r.kind, jusqua: new Date(res.jusqua).toISOString() } });
          }
        }
      } catch (e) { console.error('quota (fond)', e.message); }
      return id;
    };
  }
  async function premierDisponible(liste) { for (const c of liste) if ((await disponible(c.provider)).ok) return c; return null; }
  function bloquerFournisseur(id, jusqua, raison) {
    blocages.set(id, { jusqua, raison });
    sauverBlocages();
    logActivity({ agent: 'jacquard', texte: `${id} bloqué : ${raison}`, niveau: 'alerte' });
    emit({ type: 'blocage', provider: id, jusqua, raison });
  }
  // Tâche en « attend_accord » (B3) : elle repart quand plus aucun accord de son fil n'est ouvert et que le fil est libre
  // (après le court tour où l'agent reçoit la réponse de l’utilisateur). Pas d'essai compté pour le tour qui a demandé.
  function reprendreApresAccord(thread_id) {
    if (!thread_id || running.has(thread_id)) return false;
    let t = null, encore = null;
    try {
      t = db.raw.prepare(`SELECT id, project_id FROM tasks WHERE thread_id = ? AND etat = 'attend_accord' ORDER BY id DESC LIMIT 1`).get(thread_id);
      if (t) encore = db.raw.prepare(`SELECT 1 FROM demandes WHERE thread_id = ? AND statut = 'ouverte' LIMIT 1`).get(thread_id);
    } catch { return false; }
    if (!t || encore || taskRuns.has(t.id)) return false;
    db.updateTask(t.id, { etat: 'a_faire' });
    logActivity({ project_id: t.project_id, thread_id, task_id: t.id, agent: 'jacquard', texte: `Tâche #${t.id} : accord(s) traité(s), elle reprend` });
    setTimeout(() => runTask(t.id), 300);
    return true;
  }
  bus.on('ev', ev => {
    if (!((ev.type === 'demande' && ev.statut !== 'ouverte') || (ev.type === 'busy' && !ev.busy))) return;
    setTimeout(() => { try { reprendreApresAccord(ev.thread_id); } catch (e) { console.error('reprise après accord', e.message); } }, 200);
  });

  function reprendre() {
    reexaminerTaches(true);
    try { for (const { thread_id } of db.raw.prepare(`SELECT thread_id FROM tasks WHERE etat = 'attend_accord' AND thread_id IS NOT NULL`).all()) reprendreApresAccord(thread_id); } catch {}
    const orphelines = db.raw.prepare(`SELECT * FROM tasks WHERE etat IN ('en_cours', 'verification')`).all();
    for (const t of orphelines) {
      db.updateTask(t.id, { etat: 'a_faire', essais: Math.max(0, t.essais - 1) });
      contexte.journal(t.project_id, `Tâche #${t.id} reprise après un redémarrage de Jacquard`);
      logActivity({ project_id: t.project_id, task_id: t.id, agent: 'jacquard', texte: `Tâche #${t.id} reprise après redémarrage` });
      programmerTache(t, Date.now() + 3000, selDeTache(t.id), suspendue(t) ? 'tache_suspendue' : 'tache');
    }
    return orphelines.length;
  }

  // Après la demande d'un tour coupé : une vraie réponse (pas un début de réponse posé avant un message lu en route,
  // pas un « ⏹ Interrompu »), ou une nouvelle demande qui a lancé un autre tour (pas un message lu en route, ni une
  // consigne automatique de Jacquard, ni un événement).
  function etatApresTour(t) {
    const msgs = db.listMessages(t.thread_id, t.message_id || 0);
    return analyserSuiteTour(msgs);
  }

  /**
   * Tours interrompus (redémarrage du serveur, processus perdu) : repérés dans le journal des tours, marqués, puis repris.
   * Reprise = même modèle et, si la session CLI du tour coupé est connue, reprise de CETTE session (le travail déjà fait
   * est gardé) ; sinon nouvelle demande avec l'historique. Au-delà de 2 reprises, ou si le fil a avancé depuis, un message
   * dans le fil le dit : la demande de l’utilisateur n'est jamais perdue en silence. Les tâches ont leur propre reprise.
   */
  /** Texte de relance d'un tour coupé : journal d'étapes de toute la chaîne des reprises, plan du fil. */
  function texteRepriseTour(tourId) {
    const t = fia.tours.get(tourId);
    try { return etapes.resumeReprise([...fia.tours.ancetres(tourId), tourId], { plan: t ? planFil.lire(t.thread_id)?.items : null }); }
    catch (e) { console.error('reprise exacte', e.message); return '(Jacquard a été interrompu pendant ton travail — redémarrage ou panne. Reprends là où tu en étais : la demande est juste au-dessus. Ne refais pas ce qui est déjà fait.)'; }
  }
  /**
   * Outil Jacquard à effet appelé pendant une reprise : déjà réussi (ou commencé sans résultat) dans un tour coupé de la
   * chaîne ? Rend null ou { etat, resultat, tour } (routes-agents.mjs refuse alors de le refaire).
   */
  function dejaFaitAvantCoupure(threadId, action, entree) {
    const tour = threadId ? fia.tours.enCoursDe(threadId) : null;
    if (!tour) return null;
    return etapes.dejaFait({ tours: fia.tours.ancetres(tour), outil: action, entree });
  }
  /** Ligne de route (outil Jacquard) : notée AVANT l'exécution ; rend la fonction à appeler avec le résultat. */
  function etapeRoute(threadId, action, entree) {
    const tour = threadId ? fia.tours.enCoursDe(threadId) : null;
    if (!tour) return () => {};
    const id = etapes.avant({ tour, fil: threadId, source: 'route', outil: action, entree });
    return (ok, resultat) => etapes.apres({ tour, id, ok, resultat });
  }

  function signalerNonReprise(tourId, thread, cause, raison) {
    const suite = cause === 'remplace' ? 'Poursuis dans le fil de remplacement.' : 'Pour reprendre le travail, renvoie-la ou écris « continue » dans ce fil.';
    const detail = `Ce tour a été interrompu et n'a pas pu être repris automatiquement (${raison}). Ta demande est conservée. ${suite}`;
    const m = transactionTour(() => {
      const carte = crochets.signalerReprise?.({
        proprio: db.getProject(thread.project_id)?.owner_id || 'proprio',
        from: thread.project_id, th: thread.id, type: 'geste', interne: true, silencieux: true,
        cle: `reprise-tour:${tourId}`,
        titre: `${cause === 'remplace' ? 'Consulter le remplacement du fil' : 'Reprendre le fil'} « ${String(thread.title || thread.id).slice(0, 120)} » (${thread.id.slice(0, 8)})`,
        detail,
      });
      if (carte?.error) throw new Error(carte.error);
      const message = db.addMessage({ thread_id: thread.id, role: 'evenement', author: 'jacquard',
        meta: { interrompu: cause, tour: tourId }, content: `⚠️ ${detail}` });
      if (fia.tours.get(tourId)?.etat !== 'repris') fia.tours.marquer(tourId, 'abandonne', cause);
      return message;
    });
    emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
  }

  function recupererTours({ maxReprises = 2, ageMaxH = 6 } = {}) {
    const bilan = { orphelins: 0, repris: 0, signales: 0 };
    for (const t of fia.tours.detaches(running)) {
      // Le serveur précédent a perdu son canal de sortie. Le processus encore présent
      // ne peut garantir ni le résultat ni l'arrêt ; ne jamais doubler son travail.
      transactionTour(() => {
        fia.tours.marquer(t.id, 'interrompu', 'processus_non_rattache');
        db.addMessage({ thread_id: t.thread_id, role: 'evenement', author: 'jacquard',
          meta: { interrompu: 'processus_non_rattache', tour: t.id },
          content: 'Interrompu au redémarrage. Le processus précédent est encore présent et sa sortie est invérifiable.' });
      });
      bilan.orphelins++;
      bilan.signales++;
    }
    for (const t of fia.tours.orphelins(running)) {
      if (running.has(t.thread_id)) continue;
      const thread = db.getThread(t.thread_id);
      if (t.etat === 'coupe' && (!thread || thread.kind === 'tache')) continue;
      bilan.orphelins++;
      if (thread && t.kind !== 'tache' && repriseSuspendue(thread, null)) {
        fia.tours.marquer(t.id, 'interrompu', 'reprise_suspendue');
        logActivity({ thread_id: thread.id, project_id: thread.project_id, agent: 'jacquard', texte: 'Tour interrompu au redémarrage : reprise automatique en pause.' });
        bilan.signales++;
        continue;
      }
      if (t.cause === 'arret_demande') {
        fia.tours.marquer(t.id, 'interrompu', 'arret');
        bilan.signales++;
        continue;
      }
      // Arrêt contrôlé (mise en service, redémarrage voulu) : cause gardée, reprise gratuite (server/fiabilite.mjs).
      const controle = t.cause === 'arret_controle' && t.instance !== fia.instance;
      const cause = controle ? 'arret_controle' : t.instance !== fia.instance ? 'redemarrage' : 'processus_perdu';
      if (!thread || t.kind === 'tache' || thread.kind === 'tache') {
        fia.tours.marquer(t.id, 'coupe', cause);
        continue;
      }
      // Ce qui a suivi la demande du tour (02/12, tour 637 du fil « imprimante » jamais repris) : un morceau de réponse posé
      // avant un message lu en route (meta.debut_de_reponse) n'est PAS une réponse, et un message lu en route
      // (meta.lu_en_route), un événement ou une note de Jacquard ne veulent pas dire que le fil a avancé.
      const suite = etatApresTour(t);
      if (suite.reponse) {
        fia.tours.fin(t.id); // une ancienne base peut avoir une réponse complète sans état final
        continue;
      }
      fia.tours.marquer(t.id, 'coupe', cause);
      // Fil remplacé (03/12, server/remplacement-fil.mjs) : un fil plus récent a reçu la même demande → pas de reprise
      // (sinon deux fils sur la même fiche, double dépense). Noté au journal ; le remplaçant porte le travail.
      { let rp = null; try { rp = remplacantDe(db.raw, thread); } catch {}
        if (rp) { signalerNonReprise(t.id, thread, 'remplace', `le travail se poursuit dans le fil « ${String(rp.title || rp.id).slice(0, 80)} »`); bilan.signales++;
          logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: `Tour interrompu (${cause}) non repris : ce fil est remplacé par « ${String(rp.title || rp.id).slice(0, 80)} » (${rp.id.slice(0, 8)}), même demande`, detail: { remplace_par: rp.id } });
          continue; } }
      const vieux = Date.now() - Date.parse(t.started_at) > ageMaxH * 3600e3;
      const gratuite = controle && fia.tours.gratuitesChaine(t.id) <= MAX_REPRISES_GRATUITES;
      if ((t.reprises < maxReprises || gratuite) && !vieux && !suite.nouvelleDemande) {
        let sel = 'auto';
        if (t.provider && t.model) {
          sel = `${t.provider}:${t.model}`;
          const { byId } = getProviders(); const prov = byId?.[t.provider];
          if (t.session_id && prov?.type === 'claude-cli') db.setProviderSession(t.thread_id, cleSession(prov, t.model), t.session_id, t.message_id);
        }
        logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: gratuite ? `Tour interrompu par une mise en service ou un redémarrage contrôlé : reprise automatique (non comptée, ${t.reprises}/${maxReprises} reprises utilisées)${t.session_id ? ' de la même session' : ''}` : `Tour interrompu (${cause}) : reprise automatique ${t.reprises + 1}/${maxReprises}${t.session_id ? ' de la même session' : ''}` });
        bilan.repris++;
        // Même effort que le tour coupé (sinon le moteur prend son effort par défaut : carbon-high au lieu de medium).
        // Reprise exacte (lot G) : le moteur reçoit ce qui est déjà fait, ce qui a été coupé et ce qui reste (journal d'étapes).
        const origine = db.raw.prepare('SELECT meta FROM messages WHERE id = ?').get(t.message_id);
        let options = {};
        try { options = JSON.parse(origine?.meta || '{}') || {}; } catch {}
        runTurn({ thread, sel: t.provider && t.model ? sel : options.tour_sel, effort: t.effort || options.tour_effort,
          role: options.tour_role, kind: t.kind || 'chat', author: 'jacquard', reprise_de: t.id, repriseCause: cause,
          modeTour: options.mode_tour, canal: options.canal, sansOutils: options.sans_outils, bilan: options.tour_bilan,
          text: texteRepriseTour(t.id) })
          .catch(e => {
            if (fia.tours.get(t.id)?.etat === 'coupe') {
              signalerNonReprise(t.id, thread, cause, 'le démarrage de la reprise a échoué');
            }
            console.error(`Reprise du fil ${thread.id} (tour ${t.id})`, e.message);
          }).catch(e => console.error(`Signalement de reprise (${thread.id})`, e.message));
      } else {
        signalerNonReprise(t.id, thread, cause, suite.nouvelleDemande ? 'une nouvelle demande a été reçue'
          : vieux ? 'le tour est trop ancien' : `limite de ${maxReprises} reprises atteinte`);
        bilan.signales++;
      }
    }
    return bilan;
  }

  // Accords différés (server/accords.mjs) : l'environnement et le dossier du garde d'un fil, pour qu'une action validée
  // plus tard par l’utilisateur repasse par le même garde que si l'agent l'avait faite lui-même.
  function configGarde(thread) {
    const a = agentConfig({ type: 'claude-cli', id: 'claude' }, { thread, niveau: niveauDe(thread), project_id: thread.project_id });
    return a?.env ? { env: a.env, cwd: a.env.JACQUARD_CHANTIER || contexte.dossierTravail(thread.project_id) } : null;
  }
  // Ce qu'un agent de ce fil recevrait (outils, rôle Jacquard, environnement du garde) : tests seulement (scripts/test-auditeur.mjs).
  const apercuAgent = thread => agentConfig({ type: 'claude-cli', id: 'claude' }, { thread, niveau: niveauDe(thread), project_id: thread.project_id });
  return { estArrete, secoursHorsClaude, secoursPour, noterEchecFond: (p, m) => { try { return sante.noterEchec(p, m); } catch { return null; } }, ecarteFond: p => misALEcart(p), fournisseurDe: id => typeTour.get(id) || null, planFil, crochets, sante, relancesAuto, chantiers, configGarde, apercuAgent, connecteursIndisponibles, fia, recupererTours, partQuota, marquerPause, quotasConnus: () => quotasConnus, outilsEnCours, internesDe, signesDeVie, niveauDe, bus, emit, runTurn, runTask, stop, arreterEtVerifier, clearQueue, enqueue, ajouterGardeArret, retirerTachesFile, mettreEnAttente, attenteDe, rendusDe, envoyerAttenteMaintenant, running, tachesActives, relancerFile, reprendre, bloquerFournisseur, blocages, logActivity, listActivity, resolveChain, conseilSaute, lecons, budgets, filCtx, ctxProjet, majQuotas, chargeQuota, seuilsQuota, marquerBudgetAtteint, competences, texteRepriseTour, dejaFaitAvantCoupure, etapeRoute, etapes };
}
