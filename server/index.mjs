import { candidatsDuRole } from './moteurs-par-role.mjs';
// Serveur Jacquard : API + flux d'événements en direct + interface.
import http from 'node:http';
import { delaiTourMaxMin } from './delai-tour.mjs';
import { validerSeuils, seuilUtilise, NIVEAUX, SEUILS_DEFAUT } from './seuils-quota.mjs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { watch, createReadStream, readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync, realpathSync, renameSync, appendFileSync, rmSync } from 'node:fs';
import { protegerAppel, stockagePauses } from './pause-fournisseur.mjs';
import { join, resolve, extname, isAbsolute, basename, relative, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { brotliCompressSync, gzipSync, brotliCompress, constants as ZC } from 'node:zlib';
import YAML from 'yaml';

import { openDb } from './db.mjs';
import { createArchive } from './archive.mjs';
import { createContexte } from './contexte.mjs';
import { eurTexte, eurVersUsd } from './euros.mjs';
import { createRunner } from './runner.mjs';
import { statutFinTour } from './statut-tour.mjs';
import { createVersions } from './versions.mjs';
import { createMisesAJour, restaurationEnAttente, CLES_A_CHAUD } from './mises-a-jour.mjs';
import { definirChoix, etatMoteurs, principalEffectif, installe as moteurInstalle } from './moteurs.mjs';
import { createPromotion } from './promotion.mjs';
import { createAccords as createAccordsDeploiement, reglagesAccord } from './accord-deploiement.mjs';
import { createRoutines } from './routines.mjs';
import { createBourse } from './bourse.mjs';
import { createSecurite, confianceBoucleAutorisee, enConteneur } from './securite.mjs';
import { decrire } from './activite.mjs';
import { estimerPortee } from './portee.mjs';
import { resumerAccord } from './resume-accord.mjs';
import { createPush } from './push.mjs';
import { resoudre as resoudreFichier, servir as servirFichier } from './fichier-telechargeable.mjs';
import { servirZip } from './archive-zip.mjs';
import { apercu as apercuBureautique, pagePdf, convertirFichier, nomSortie, cheminLibre, genreDe as genreBureautique, FORMATS as FORMATS_BUREAUTIQUE } from './bureautique.mjs';
import { createHarnais, lireHarnais } from './harnais.mjs';
import { createCompetences } from './competences.mjs';
import { createRolesFils, choisirModele, consigneAvecRole, allocationEffort, roleDuFil as roleEffectifDuFil } from './roles.mjs';
import { createCatalogue } from './catalogue.mjs';
import { createGmail, verifierDestinataires, ErreurGoogle, CHEMIN_RETOUR as RETOUR_GOOGLE } from './gmail.mjs';
import { CONSEIL_GOOGLE, actualiserCartesGoogle, deposerEcheances } from './echeances-google.mjs';
import { googleDisponible, compteAvecDroit, estCleGoogle, listeJson, connecteursEffectifs } from './google-partout.mjs'; // Google sans interrupteur par projet (08/12)
import { preparerProposition, SERVICES as SERVICES_GOOGLE, ACTIONS_ECRITURE, SERVICE_LECTURE, OUTILS_ECRITURE_EXTERIEURS, TYPES_IMPORT, ECRITURES_DIRECTES, ECRITURES_CARTE } from './google-apis.mjs';
import { reponseDeEnvoi, reponsePourAgent } from './messagerie.mjs';
import { createRoutesMessagerie } from './messagerie-routes.mjs';
import { createRoutesBoite } from './messages-routes.mjs';
import { createRoutesPersonnes } from './personnes-routes.mjs';
import { createRoutesBaseTables } from './base-tables.mjs';
import { createVeilleHarnais } from './veille-harnais.mjs';
import { createCandidatures, createRoutesCandidatures } from './candidatures.mjs';
import { lireModulesExternes } from './modules-externes.mjs';
import { createSkillsProposees } from './skills-proposees.mjs';
import { createCadrage } from './cadrage.mjs';
import { createRoutesImages } from './routes-images.mjs';
import { createVignettes } from './vignettes.mjs'; // vignettes des composants de chat (02/12)
import { createVerificateurLiens } from './citations.mjs'; // citations vérifiées : contrôle de liens morts (07/12, G7)
import { createBrouillon } from './brouillon.mjs'; // brouillon de gros projets (01/12)
import { createRoutesArchivesConv } from './routes-archives-conv.mjs';
import { createRoutesMisesAJour } from './routes-mises-a-jour.mjs';
import { createRoutesTelephone } from './routes-telephone.mjs';
import { createRoutesPC } from './routes-pc.mjs';
import { createNavigateurPC } from './navigateur-pc.mjs';
import { createAppliMaj } from './appli-maj.mjs';
import { createAcces } from './acces.mjs';
import { brancherReactions, basculerReaction } from './reactions.mjs';
import { auteurDuMessage } from './auteur-message.mjs'; // fiche 15 : vrai auteur d'un message posté par un relais ou un agent
import { sousArbreFil, deplacerSousArbre } from './sous-arbre-fil.mjs';   // un fil déplacé emporte ses sous-fils (01/12)
import { createSessionsControle } from './sessions-controle.mjs';
import { createFilsReglables } from './fils-reglables.mjs';
import { createEnvironnements } from './environnements.mjs';
import { routesAgents } from './routes-agents.mjs';
import { trancherChoixEnAttente } from './choix-auto.mjs'; // filet des choix A/B (07/12)
import { routeFileNextUI, fileNextDe, createAlerteFilePleine, prevenirFil } from './routes-file-next.mjs';
import { createRetourPorte } from './retour-porte.mjs'; // file de déploiement de next (03/12)
import { createFileNextAuto } from './file-next-auto.mjs';
import { createRecalageFile } from './recalage-file.mjs';
import { suggerer as adressesProches } from './adresses-proches.mjs';
import { createCouts } from './couts.mjs';
import { createOrchestration, titresProches, estPassageDeMain } from './orchestration.mjs';
import { createOrdonnanceur } from './ordonnanceur.mjs';
import { createReveilsDifferes, TEXTE_REVEIL_DIFFERE } from './reveil-differe.mjs';
import { filRemplacant } from './attente-remplacee.mjs';
import { createChargeNas } from './charge-nas.mjs';
import { remonterAuParent } from './carnet.mjs';
import { createRangementMemoires, petitModele, reglagesRangement } from './memoire-rangement.mjs';
import { createSanteProfonde, verifierMcp } from './sante-profonde.mjs';
import { briefManquant, erreurBrief, composerConsigne, modeleParType, suiteParDefaut, RETOUR_MAX_TOKENS } from './delegation.mjs';
import { trouverInstructions, lireInstructions } from './instructions-projet.mjs';
import { createEnCours, coutsAgents } from './en-cours.mjs';
import { createRecents } from './recents.mjs';
import { createLivrables } from './livrables.mjs';
import { injecterPont, estPage, lireEtat, ecrireEtat, versions as versionsPage, lireVersion } from './pages-pont.mjs';
import { createArretArbre } from './arret-arbre.mjs';
import { createArchivageAuto } from './archivage-auto.mjs';
import { createRedemarrageAuto } from './redemarrage-auto.mjs';
import { demandesSansTour, createReprisesRedemarrage, TEXTE_REPRISE, RE_REPRISE } from './reprise-redemarrage.mjs';
import { MAX_REPRISES_GRATUITES } from './fiabilite.mjs';
import { createYamlVivant } from './config-vivante.mjs';
import { createCarte } from './carte.mjs';
import { createRolesPermanents } from './roles-permanents.mjs';
import { resoudreFil, enrichirChantiers } from './fils-ids.mjs';
import { createSurveillanceMuet } from './fil-muet.mjs';
import { createRemontees, PROJET_REMONTEES } from './remontees.mjs';
import { createAutoAmelioration, PROJET_EVOLUTION, SUJET_AUTO } from './auto-amelioration.mjs';
import { createFeedbackErreurs, SUJET_FEEDBACK } from './feedback-erreurs.mjs';
import { createRetrospective } from './retrospective.mjs';
import { createClassement } from './classement.mjs';
import { createSkillsVivants } from './skills-vivants.mjs';
import { createSkillsModule } from './skills-module.mjs';
import { gardeConnait as gardeConnaitOutil } from './mcp-evolution.mjs'; // noter_skill montré seulement si le garde le connaît
import { createRoutageSkills } from './routage-skills.mjs';
import { createRetoursEvolution } from './retours-evolution.mjs';
import { createFermetureFiches, resultatsEnregistres } from './fermeture-fiches.mjs';
import { createAvis } from './avis.mjs';                       // 👍 / 👎 sous chaque réponse (02/12)
import { createPiloteEvolution, SUJET_PILOTE, SUJET_RELECTURE } from './pilote-evolution.mjs';
import { createAppelMoteur, createDeuxiemeAvis } from './relecture-croisee.mjs';
import { createMiseEnServiceAuto } from './mise-en-service-auto.mjs';
import { createSuggestion } from './suggestion.mjs';
import { createAppelPetitModele } from './messages-acces-ia.mjs';
import { createVeilleur, sourcesParDefaut as sourcesVeilleur } from './veilleur.mjs'; // lot A : veilleur proactif (docs/veilleur.md)
import { createObjectifs, createRoutesObjectifs, lireCommande as lireCommandeObjectif } from './objectifs.mjs';
import { createRoutesComptesExternes } from './comptes-externes-routes.mjs';
import { comptesExternesPartages } from './comptes-externes.mjs';
import { createPasserelle, adaptateurTelegram } from './telegram.mjs'; // lot F : parler à Jacquard par Telegram (docs/telegram.md) // lot D : IMAP, CalDAV / .ics, clés d'API (docs/comptes-externes.md)
import { createOubli, lireCommandeOubli, mdDe } from './memoire-oubli.mjs'; // lot E : « oublie X » (docs/memoire.md) // lot B : objectifs longs (docs/objectifs.md)
import { appelerModele } from './petit-modele.mjs';
import { createBot } from './bot.mjs';                              // bot Jacquard : assistant perso, traducteur dev → simple (docs/bot.md)
import { apercuMessagerie, texteApercu } from './bot-messagerie.mjs'; // messagerie selon les réglages d'accès IA
import { peutAttendre } from '../web/attente-tri.js';                 // point du bot : « peut attendre », même règle que le panneau
import { raisonsImportante } from '../web/demandes-boite.js';
import { createWorkflows } from './workflows.mjs';
import { createJournalGarde } from './journal-garde.mjs';
import { createCorbeille } from './corbeille.mjs';
import { createAccords, NATIFS_EXECUTABLES, evaluerGarde } from './accords.mjs';
import { trouverFichier } from './trouver-fichier.mjs';
import { reglePC } from './pc-sans-carte.mjs';
import { viseAilleurs } from './bac-juge.mjs'; // 08/12 : bac à sable jugé comme l'agent, sauf chemin hors du projet
import { reconnaitrePhrase, empreinteEnvoi, estExterieur, prefixeExterieur, PREFIXE_EXTERIEUR, MARQUE_EXT } from './accords-exterieurs.mjs';
import { createAttente, decrireCondition } from './attente.mjs';
import { eleverFil } from './execution-fil.mjs'; // simulation du 01/12 : carte « Exécution pour ce fil »
import { createOpenAILocal } from './providers/openai-local.mjs';
import { createClaudeCli } from './providers/claude-cli.mjs';
import { createCodexCli, homeCodex } from './providers/codex-cli.mjs';
import { fournisseurBancCode } from './permis-parcours-code.mjs';
import { creerProfilsCodex, reglerProfilCodex } from './profils-codex.mjs';
import { createMistralVibe } from './providers/mistral-vibe.mjs';
import { createAgyCli } from './providers/agy-cli.mjs';
import { outilImporter as importerConversations } from './archives-conversations.mjs';
import { createInstance, VerrouPris } from './instance.mjs';
import { createExecuteurs } from './executeurs.mjs';
import { createCommandesPC } from './commandes-pc.mjs';
import { createPcEnAttente, demandeAttente as demandeAttentePC, gardeParDefaut as gardePCParDefaut, appelInterneParDefaut as appelInternePCParDefaut, prevenirParDefaut as prevenirPCParDefaut } from './pc-en-attente.mjs'; // point C
import { suivrePresencePC } from './presence-pc.mjs';
import { receptionPC } from './recuperation-pc.mjs';
import { createExplorateur } from './explorateur.mjs';
import { lireProfil as lireProfilMachine } from './portabilite.mjs';
import { createCloudClaude, lireConfCloud, decider as deciderLieu } from './cloud-claude.mjs';
import { lirePlafond, droitsParent, creerSousHarnais, RefusHarnais } from './sous-harnais.mjs';
import { lireEnvironnement } from './environnement.mjs';
import { classerDifficulte } from './difficulte.mjs';
import { compteursBase, empreinteMemoire, memoiresProjets, sha256Fichier } from './portabilite.mjs';
import { DatabaseSync } from 'node:sqlite';
import { confPrive, ROUTINES_SUIVI } from './prive.mjs';
import { lireConfEpingles, appliquerEpingles, entreeProjet, racinesProjet, listerDossier, listerMd, lireFichier } from './projets-epingles.mjs';
import { detecteurN3 } from './prive.mjs';
import { createImages, ALIAS_IMAGES } from './images.mjs';
import { mesurer as mesure3Axes } from './mesure-3-axes.mjs';
import { creerOrdreBarre, deplacerProjet } from './ordre-barre.mjs';
import { createTours, CONSIGNES_TOUR } from './tours.mjs';
import { createModifsFil } from './modifs-fil.mjs';
import { createHistoriqueProjets } from './historique-projets.mjs';
import { createRoutesHistorique } from './routes-historique.mjs';
import { chaineParents, remonteeDe } from './remontee-accords.mjs';
import { ecritureImpossible } from './dossier-ecriture.mjs';
import { initReveils, verifierReveils } from './reveils.mjs';   // lot E : réveils par condition, mise de côté
import { demarrerRecurrents, routeRecurrentsUtilisateur } from './recurrents.mjs'; // tâches récurrentes créées par un agent (point B, 03/12)
import { createCycleFil } from './cycle-fil.mjs';               // lot E : fil résolu tout seul, ligne de résumé au coordinateur
import { createChienDeGarde } from './chien-de-garde.mjs';     // 01/12 : le travail avance sans que l’utilisateur regarde
import { suiteReponseChoix, messageDejaRepondu, libelleOptionChoisie } from './decision.mjs'; // lot E + fiche 11 : réponse et « déjà répondu »
import { creerAbsence, detecterAbsencePhrase, detecterRetourPhrase, formaterJusqu } from './absence.mjs'; // fiche 11 : mode absent
import { brancherProtectionAgy } from './agy-protection.mjs';
import { refusChoixLocal } from './local-fils.mjs';
import { installerExecuteursNas } from './nas-routes.mjs'; // services du NAS et Docker (01/12) : exécuteurs des cartes

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const abs = p => (isAbsolute(p) || p.startsWith('\\\\') ? p : join(ROOT, p));
const yaml = f => YAML.parse(readFileSync(join(ROOT, 'config', f), 'utf8'));

const conf = yaml('jacquard.yaml');
// Réglages propres à cette machine (NAS, PC…) : config/local.yaml (hors git) remplace les valeurs de jacquard.yaml.
let LOCAL = existsSync(join(ROOT, 'config', 'local.yaml')) ? (yaml('local.yaml') || {}) : {};
Object.assign(conf, LOCAL.jacquard || {});
// Tests : une instance isolée (autre port, autre base, pas de NAS).
// Banc réel (scripts/banc-reel) : JACQUARD_TEST_REEL=1 garde les dossiers de config/local.yaml (racines, profil, Suivi, Brut,
// projets), que le conteneur du banc monte sur des COPIES ; seuls la base, le port et les copies NAS/serveur changent.
if (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_REEL === '1') Object.assign(conf, { port: Number(process.env.JACQUARD_PORT || 7799), base: join(process.env.JACQUARD_TEST_DIR, 'jacquard.db'), archive_nas: null, journal_serveur: null });
else if (process.env.JACQUARD_TEST_DIR) Object.assign(conf, { port: Number(process.env.JACQUARD_PORT || 7799), base: join(process.env.JACQUARD_TEST_DIR, 'jacquard.db'), archive_locale: join(process.env.JACQUARD_TEST_DIR, 'archive'), archive_nas: null, dossier_projets: join(process.env.JACQUARD_TEST_DIR, 'projets'), profil: process.env.JACQUARD_TEST_PROFIL ? process.env.JACQUARD_TEST_PROFIL.split(",") : [], racines: [], brut: process.env.JACQUARD_TEST_BRUT || null, journaux_garde: process.env.JACQUARD_TEST_DIR, journal_serveur: null, suivi: process.env.JACQUARD_TEST_SUIVI || null });
const PORT = conf.port || 7777;
const TOKEN = (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_TOKEN) || randomBytes(24).toString('hex'); // jeton des agents (serveur MCP), renouvelé à chaque démarrage

// Identité et verrou d'instance (A13) : pris AVANT d'ouvrir la base ; deux Jacquard n'écrivent jamais les mêmes données.
let instance;
try { instance = createInstance({ dir: process.env.JACQUARD_TEST_DIR || abs('data'), machine: LOCAL.machine || null }); }
catch (e) { if (e instanceof VerrouPris) { console.error(`Jacquard ne démarre pas : ${e.message}`); process.exit(75); } throw e; }
if (!instance.actif('routines') || !instance.actif('messagerie')) console.log(`Instance ${instance.id} : routines ${instance.actif('routines') ? 'actives' : 'DÉSACTIVÉES'}, messagerie ${instance.actif('messagerie') ? 'active' : 'DÉSACTIVÉE'} (Réglages › Instance)`);
// Retour arrière avec « base d'avant » : restaurée ici, avant que le serveur n'ouvre la base (l'actuelle est gardée).
if (!process.env.JACQUARD_TEST_DIR) try { restaurationEnAttente(abs('data'), abs(conf.base || 'data/jacquard.db')); } catch (e) { console.error('restauration de la base', e.message); }
const db = openDb(abs(conf.base || 'data/jacquard.db'));
// Projets épinglés (config/projets-epingles.yaml, relu à chaud) : créés s'ils manquent, rang d'épinglage appliqué.
let epinglesAppliques = null;
function majEpingles() {
  const c = lireConfEpingles(ROOT);
  if (c === epinglesAppliques) return;
  epinglesAppliques = c;
  try { const ch = appliquerEpingles(db, c); if (ch.length) console.log('projets épinglés :', ch.join(', ')); } catch (e) { console.error('projets épinglés', e.message); }
}
majEpingles();
// Journal du serveur (ce que montre « docker logs ») recopié jour par jour : Brut/logs/jacquard/serveur/AAAA/MM/AAAA-MM-JJ.log.
if (conf.journal_serveur) {
  const dossier = abs(conf.journal_serveur);
  const jour = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date());
  for (const k of ['log', 'error', 'warn']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => {
      orig(...a);
      try { const j = jour(), f = join(dossier, j.slice(0, 4), j.slice(5, 7), `${j}.log`); mkdirSync(dirname(f), { recursive: true }); appendFileSync(f, `${new Date().toISOString()} ${k === 'log' ? '' : k.toUpperCase() + ' '}${a.map(x => x instanceof Error ? (x.stack || x.message) : typeof x === 'string' ? x : JSON.stringify(x)).join(' ')}\n`); } catch {}
    };
  }
}
// Archive brute (AAAA/MM/<fil>.jsonl) : sur le NAS, Brut/conversations/jacquard. archive_nas vide = pas de seconde copie.
const archive = createArchive({ localDir: abs(conf.archive_locale || 'data/archive/conversations'), nasDir: conf.archive_nas || null, secoursDir: abs('data'), prive: t => !!t?.incognito || !!(t?.project_id && db.ancestors(t.project_id).some(a => a.sensible)) });
// Journaux du garde (refus, demandes d'accord) : sur le NAS, Brut/logs/jacquard/garde.
const JOURNAUX = abs(conf.journaux_garde || 'data');
const GARDE_REFUS = join(JOURNAUX, 'garde-refus.jsonl'), GARDE_DEMANDES = join(JOURNAUX, 'garde-demandes.jsonl');
try { mkdirSync(JOURNAUX, { recursive: true }); } catch {}
// Racines du NAS données aux agents (Suivi, Travail, Projets…) : droit = ecriture | lecture | sur_accord.
const RACINES = (conf.racines || []).filter(r => r && r.chemin).map(r => ({ nom: r.nom || basename(r.chemin), chemin: r.chemin, reel: abs(r.chemin), droit: ['ecriture', 'lecture', 'sur_accord'].includes(r.droit) ? r.droit : 'lecture' }));
// Réglages relus à chaud, gardés tant que le fichier ne change pas, dernière version lisible si le YAML casse (server/config-vivante.mjs).
const yamlVivant = createYamlVivant(join(ROOT, 'config'), { parse: t => YAML.parse(t) });
const getRegles = () => yamlVivant('regles.yaml');
// Moteur principal (Réglages › Général, ou jacquard.moteur_principal dans config/local.yaml) : auto = le premier moteur installé.
definirChoix(() => conf.moteur_principal || 'auto');

const factories = { 'openai-local': createOpenAILocal, 'claude-cli': createClaudeCli, 'codex-cli': createCodexCli, 'agy-cli': createAgyCli, 'mistral-vibe': createMistralVibe };
const pausesFournisseurs = stockagePauses(join(process.env.JACQUARD_TEST_DIR || abs('data'), 'pauses-fournisseurs.json'));
const profilsCodex = creerProfilsCodex({ raw: db.raw, config: () => LOCAL.profils_codex,
  dossier: join(process.env.JACQUARD_TEST_DIR || join(homedir(), '.jacquard'), 'profils-codex'), homeDefaut: homeCodex });
const bancCodeIsole = process.env.JACQUARD_BANC_11 === '1';
if (bancCodeIsole && (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TEST_REEL === '1' || !process.env.JACQUARD_TEST_CODEX)) {
  throw new Error('Le parcours 11 exige une instance de test et un binaire Codex explicite.');
}

function getProviders() {
  const y = yamlVivant('fournisseurs.yaml');
  // local.yaml peut changer l'adresse d'un fournisseur (ex. LM Studio du PC vu depuis le NAS via Tailscale) ou le désactiver.
  const local = existsSync(join(ROOT, 'config', 'local.yaml')) ? yamlVivant('local.yaml') : null;
  const loc = { ...(local?.fournisseurs || {}) };
  // Tests seulement (instance isolée) : LM Studio remplacé par un faux modèle local.
  if (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_LMSTUDIO) loc.lmstudio = { ...(loc.lmstudio || {}), url: process.env.JACQUARD_TEST_LMSTUDIO, demarrage: '', modele_defaut: 'faux' };
  // Tests seulement : faux CLI Codex / Antigravity (scripts/test-images-modeles.mjs).
  if (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_CODEX) loc.codex = { ...(loc.codex || {}), actif: true, commande: process.env.JACQUARD_TEST_CODEX };
  if (process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_AGY) loc.antigravity = { ...(loc.antigravity || {}), actif: true, commande: process.env.JACQUARD_TEST_AGY };
  if (bancCodeIsole) {
    const cfg = y.fournisseurs.find(f => f.id === 'codex' && f.type === 'codex-cli');
    const codex = fournisseurBancCode(process.env.JACQUARD_TEST_DIR, createCodexCli({ ...cfg, ...loc.codex }, { profil: profilsCodex.actif() }));
    return { list: [codex], byId: { codex }, configures: { codex: { id: codex.id, nom: codex.nom, type: codex.type, local: false } }, pauses: {}, defaut: 'codex', abonnements: {}, images: {} };
  }
  const pauses = pausesFournisseurs.lire();
  const configs = (y.fournisseurs || []).map(f => ({ ...f, ...(loc[f.id] || {}) })).filter(f => factories[f.type] && f.actif !== false);
  const configures = Object.fromEntries(configs.map(f => [f.id, { id: f.id, nom: f.nom, type: f.type, local: f.type === 'openai-local' }]));
  const list = configs.filter(f => !pauses[f.id]).map(f => protegerAppel(f.type === 'codex-cli' ? createCodexCli(f, { profil: profilsCodex.actif() }) : factories[f.type](f), pausesFournisseurs.lire));
  return { list, byId: Object.fromEntries(list.map(p => [p.id, p])), configures, pauses, defaut: y.defaut, abonnements: y.abonnements || {}, images: { ...(y.images || {}), ...(LOCAL.images || {}) } };

}

const contexte = createContexte({
  root: ROOT,
  projetsDir: abs(conf.dossier_projets || 'data/projets'),
  profilFiles: (conf.profil || []).map(abs),
  langue: () => conf.langue || (process.env.JACQUARD_TEST_DIR ? 'fr' : 'en'),
  racines: RACINES,
  chemins: conf.chemins || {},
  db,
  getRegles,
});
mkdirSync(abs('data'), { recursive: true });
// Jamais lus par un agent (hors patron), même sous une racine en lecture : fils privés de l'archive, sessions brutes des agents.
// Messagerie unifiée (30/11, server/messages-boite.mjs) : archive chiffrée Brut/messages + index data/boite-messages.db.
// « Tu ne devras pas les lire, juste les stocker » : aucun agent ne lit ni l'archive ni l'index (refus du bac à sable).
const DATA_BOITE = process.env.JACQUARD_TEST_DIR || abs('data');
const BOITE = { archive: conf.brut ? join(abs(conf.brut), 'messages') : join(DATA_BOITE, 'messages-archive'), index: join(DATA_BOITE, 'boite-messages.db'),
  cles: process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'cles-messages') : join(process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard'), 'messages') };
const LECTURE_INTERDITE = [join(abs(conf.archive_locale || 'data/archive/conversations'), '_prive'), ...(conf.brut ? [join(abs(conf.brut), 'conversations', 'claude-code', 'nas')] : []),
  BOITE.archive, BOITE.index, `${BOITE.index}-wal`, `${BOITE.index}-shm`];
// Journal du garde (refus, demandes, décisions de l’utilisateur) : avec les autres journaux du garde ; corbeille d'executer_code : data/.
const journalGarde = createJournalGarde({ dataDir: JOURNAUX });
const corbeille = createCorbeille({ dataDir: join(ROOT, 'data') });
// Environnements de travail (server/environnements.mjs) : plafond par projet et définition « Personnalisé » réglés par
// l’utilisateur (Réglages › Environnements) ; environnement de chaque fil lancé, jamais plus large (vérifié ici, pas par le modèle).
const environnements = createEnvironnements({ db, securite: { audit: (r, x) => securite.audit(r, x) }, json, readBody, ancetres: id => db.ancestors(id) });
// Navigateur partagé (« OK, navigateur, K1, K2, K3. », 30/11) : ouvert et arrêté par l’utilisateur seul, vu en direct.
const controle = createSessionsControle({ db, securite: { audit: (r, x) => securite.audit(r, x) }, json, readBody, dossier: process.env.JACQUARD_TEST_DIR || abs('data'),
  envFil: t => environnements.pourFil(t), journal: x => { try { runner.logActivity({ agent: 'jacquard', ...x }); } catch {} },
  arreterAgent: th => runner.stop(th, 'L’utilisateur a repris la main dans le navigateur partagé'),
  interdits: () => { try { return getRegles()?.garde?.domaines_interdits || []; } catch { return []; } },
  reseauLocal: !!process.env.JACQUARD_TEST_DIR }); // bancs d'essai seulement : leur site de test est local
// Seuils de quota par niveau de tâche (03/12, server/seuils-quota.mjs) : réglés dans Usage › Quotas et routeur,
// gardés dans data/quota-seuils.json (non noyau), au-dessus de jacquard.yaml / local.yaml › quota_seuils.
const FICHIER_SEUILS_QUOTA = join(process.env.JACQUARD_TEST_DIR || abs('data'), 'quota-seuils.json');
function lireSeuilsQuota() { try { return JSON.parse(readFileSync(FICHIER_SEUILS_QUOTA, 'utf8')); } catch { return null; } }
const ordonnanceur = createOrdonnanceur({ raw: db.raw });
function evolutionEnPause({ thread, tache }) {
  if (tache && /^pilote-evolution/.test(String(tache.origine || ''))) return !pilote.actif();
  return thread?.project_id === PROJET_EVOLUTION && (thread.kind === 'coordinateur' || !!pilote.lotDuFil(thread.id)) && !pilote.actif();
}
const runner = createRunner({ ordonnanceur, repriseSuspendue: (thread, tache) => !instance.actif('routines') || evolutionEnPause({ thread, tache }), controle, db, archive, contexte, getRegles, getProviders, root: ROOT, token: TOKEN, port: PORT, journaux: JOURNAUX, lectureInterdite: LECTURE_INTERDITE, journalGarde, environnements,
  simultanesTaches: () => filsReglables.effectif(),
  // Réglages non noyau (29/11) : contrôle de preuve des fils et compaction ; jacquard.yaml (au démarrage), local.yaml (à chaud).
  reglages: () => ({ langue: conf.langue || (process.env.JACQUARD_TEST_DIR ? 'fr' : 'en'), quota_seuils: [conf.quota_seuils, LOCAL.quota_seuils, lireSeuilsQuota()], preuve: { ...(conf.preuve || {}), ...(LOCAL.preuve || {}) }, compaction: { ...(conf.compaction || {}), ...(LOCAL.compaction || {}) }, fin: { ...(conf.fin || {}), ...(LOCAL.fin || {}), code: { ...(conf.fin?.code || {}), ...(LOCAL.fin?.code || {}) } }, relances_auto: { ...(conf.relances_auto || {}), ...(LOCAL.relances_auto || {}) }, modele_fond: { ...(conf.modele_fond || {}), ...(LOCAL.modele_fond || {}) } }),
  demanderAccord: o => {
  // Modèles locaux (écraser un fichier en mode Demander) : accord différé, l'écriture est faite par Jacquard à la validation.
  if (DIFFERE && o.outil === 'ecrire_fichier') { const r = accords.deposer({ ...o, raison: o.raison }); return Promise.resolve({ behavior: 'deny', en_attente: true, message: r.texte }); }
  return demanderAccord(o);
} });
// Choix de modèle vérifié avant d'être gardé ou envoyé (08/12) : un quota épuisé n'est PAS un refus, le tour bascule
// sur Codex ou Gemini en l'annonçant (runner, bascule-explicite.mjs) ; les autres refus (projet sensible, inconnu) restent.
function verifierChoixModele(sel, project) {
  try { runner.resolveChain(sel, { role: 'chat', project }); } catch (e) { if (!e?.quotaEpuise) throw e; }
}
const carte = createCarte({ db, running: runner.running, tachesActives: () => runner.tachesActives?.() });
import('./journal-externe.mjs').then(m => m.brancherJournalExterne({ runner, journaux: JOURNAUX, dataDir: join(ROOT, 'data') })).catch(e => console.error('journal externe :', e.message)); // journal infalsifiable (service jacquard-journal)
const versions = createVersions({ root: ROOT, db, contexte, emit: runner.emit });
// Images (26/11) : bibliothèque dans le dossier « images » à côté des projets de Jacquard (NAS : Projets/jacquard/images).
const images = createImages({ db, dossier: abs(conf.dossier_images || join(dirname(abs(conf.dossier_projets || 'data/projets')), 'images')), travail: join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'images-travail'),
  getProviders, chargeQuota: (...a) => runner.chargeQuota(...a), logActivity: (...a) => runner.logActivity(...a), emit: (...a) => runner.emit(...a) });
// Noms courts des modèles pour l'agent et l’utilisateur (« passe sur ChatGPT ») → « fournisseur:modèle ».
const ALIAS_MODELES = { chatgpt: 'codex:', openai: 'codex:', gpt: 'codex:', codex: 'codex:', gemini: 'antigravity:', google: 'antigravity:', antigravity: 'antigravity:', claude: 'claude:', opus: 'claude:opus', sonnet: 'claude:sonnet', haiku: 'claude:haiku', fable: 'claude:fable', local: 'lmstudio:', lmstudio: 'lmstudio:', ollama: 'ollama:', auto: 'auto' };
// Choix de modèle possibles pour un fil (fournisseurs configurés), pour les messages d'erreur de lancer_fil.
const choixModeles = () => { let ids = []; try { ids = Object.keys(getProviders().byId || {}); } catch {} return `donne « auto », un alias (gemini, chatgpt, claude, opus, sonnet, haiku, local) ou « fournisseur:modèle » (ex. antigravity:auto, antigravity:gemini-4-argon, claude:auto, claude:sonnet)${ids.length ? ` ; fournisseurs : ${ids.join(', ')}` : ''}`; };
const selDe = v => { const x = String(v || '').trim(); const k = x.toLowerCase(); return ALIAS_MODELES[k] ?? (x.includes(':') ? x : null); };
// Références d'une image : ids de la bibliothèque, ou fichiers du projet (chemins relatifs vérifiés). Rend des chemins absolus.
function referencesImages(refs, { owner, project_id }) {
  const out = [];
  for (const r of (Array.isArray(refs) ? refs : refs ? [refs] : []).slice(0, 4)) {
    const s = String(r);
    const f = images.fichier(s.replace(/^image:/, ''), owner);
    if (f) { out.push(f); continue; }
    if (!project_id) throw new Error(`référence introuvable : ${s}`);
    const base = contexte.projectDir(project_id);
    const full = resolve(base, s.replace(/\\/g, '/').replace(/^\/+/, ''));
    if (!existsSync(full) || !/\.(png|jpe?g|webp|gif)$/i.test(full)) throw new Error(`référence introuvable ou pas une image : ${s}`);
    const rr = relative(realpathSync(base), realpathSync(full));
    if (rr.startsWith('..') || isAbsolute(rr)) throw new Error(`référence hors du projet : ${s}`);
    out.push(full);
  }
  return out;
}

// ---------- Rechargement à chaud (banc A21) ----------
// Interface (web/) : lue sur le disque à chaque requête ; les écrans ouverts sont prévenus et se rechargent.
// Config : regles, fournisseurs, routines, gabarits sont relus à chaque usage ; dans jacquard.yaml / local.yaml, seules
// les clés CLES_A_CHAUD sont appliquées sans redémarrer (les autres sont prises au démarrage, et c'est signalé).
function rechargerConfig() {
  const n = yaml('jacquard.yaml');
  const L = existsSync(join(ROOT, 'config', 'local.yaml')) ? (yaml('local.yaml') || {}) : {};
  Object.assign(n, L.jacquard || {});
  const lentes = [];
  for (const k of new Set([...Object.keys(n), ...Object.keys(conf)])) {
    if (JSON.stringify(n[k]) === JSON.stringify(conf[k])) continue;
    if (CLES_A_CHAUD.includes(k)) conf[k] = n[k]; else if (!process.env.JACQUARD_TEST_DIR) lentes.push(k);
  }
  LOCAL = L;
  return { ok: true, a_redemarrer: lentes };
}
function recharger(c = {}) {
  const r = rechargerConfig();
  runner.emit({ type: 'version', partie: (c.chaud || []).some(f => f.startsWith('web/')) ? 'client' : 'config', a_redemarrer: r.a_redemarrer });
  return r;
}
const maj = createMisesAJour({ root: ROOT, dataDir: abs('data'), dbPath: abs(conf.base || 'data/jacquard.db'), getConfig: () => conf, emit: runner.emit, journal: t => { try { contexte.journal('jacquard', t); } catch {} }, recharger });
// Modification faite directement sur le disque (git pull à la main, éditeur) : même rechargement, sans attendre.
{
  const minuteurs = {};
  const surveiller = (dossier, partie, opts = {}) => {
    try {
      watch(dossier, opts, (_, f) => {
        if (f && /(^|[\\/])\.|~$|\.swp$|\.tmp$/.test(String(f))) return;
        clearTimeout(minuteurs[partie]);
        minuteurs[partie] = setTimeout(() => { try { const r = partie === 'config' ? rechargerConfig() : null; runner.emit({ type: 'version', partie, fichier: f ? String(f) : null, ...(r ? { a_redemarrer: r.a_redemarrer } : {}) }); } catch (e) { console.error('rechargement', e.message); } }, 700);
      });
    } catch (e) { console.error(`surveillance de ${dossier} impossible : ${e.message}`); }
  };
  surveiller(join(ROOT, 'web'), 'client', { recursive: true });
  surveiller(join(ROOT, 'config'), 'config');
}

// Règle « toujours autoriser » tirée d'une demande : début de commande (« git push », « npm install ») ou dossier d'écriture.
function regleDe(d) {
  // Action vers l'extérieur (raison « EXTÉRIEUR » du garde) : jamais de « toujours », chaque envoi a son propre accord (29/11).
  if (estExterieur(d.raisons)) return null;
  // Commande PC (07/12 soir, « Toujours pour ce projet ») : même préfixe (deux premiers mots), limité au projet de la demande.
  if (d.outil === 'executer_sur_pc') {
    const r = reglePC(d.input?.commande, d.project_id);
    return r && !PREFIXE_EXTERIEUR.test(r.prefixe) ? r : null;
  }
  if (/^(Bash|PowerShell)$/.test(d.outil)) {
    const mots = String(d.input?.command || '').trim().split(/\s+/);
    const prefixe = mots[0] + (mots[1] && /^[a-z][\w-]*$/i.test(mots[1]) ? ' ' + mots[1] : '');
    // Pas de « toujours » pour un interpréteur, une affectation, ou une commande composée (audit global S2).
    if (/^([A-Za-z_]\w*=|(bash|sh|zsh|cmd|powershell|pwsh|python3?|node|deno|bun|perl|ruby)\b)/i.test(prefixe) || /[;&|`<>]|\$\(/.test(String(d.input?.command || ''))) return null;
    return prefixe && !PREFIXE_EXTERIEUR.test(prefixe) ? { outil: d.outil, prefixe } : null;
  }
  const p = d.input?.file_path || d.input?.notebook_path;
  return p ? { outil: 'ecriture', dossier: resolve(p, '..') } : null;
}
// Règles « toujours autoriser » : au démarrage, on retire celles qui ne sont plus admises (interpréteur, affectation,
// caractères de shell), audit global S2. La liste est visible et révocable dans Réglages › Autorisations.
const REGLES_AUTO = join(ROOT, 'data', 'regles-autorisees.json');
try {
  const l = JSON.parse(readFileSync(REGLES_AUTO, 'utf8'));
  const ok = l.filter(r => !r.prefixe || (!/^([A-Za-z_]\w*=|(bash|sh|zsh|cmd|powershell|pwsh|python3?|node|deno|bun|perl|ruby)\b)/i.test(r.prefixe) && !/[(){};=|&<>`$]/.test(r.prefixe) && !PREFIXE_EXTERIEUR.test(r.prefixe)));
  if (ok.length !== l.length) { writeFileSync(REGLES_AUTO, JSON.stringify(ok, null, 1)); console.log(`${l.length - ok.length} règle(s) « toujours autoriser » retirée(s) (non admises)`); }
} catch {}
// Un seul projet pour faire évoluer Jacquard (25/11) : « Jacquard — évolution » (copie next) ; jacquard-dev archivé, rien supprimé.
try {
  const nx = db.getProject('jacquard-next');
  // Nom public « Jacquard » (V1 visuelle, 06/12) : seuls les noms AFFICHÉS changent ; les identifiants (jacquard, jacquard-next,
  // jacquard-<compte>) restent. Retour arrière : remettre « Jacquard » ici et au-dessous.
  for (const p of db.listProjects()) if (!p.parent_id && p.name === 'Jacquard') db.updateProject(p.id, { name: 'Jacquard' });
  db.raw.prepare(`UPDATE threads SET title = 'Jacquard' WHERE kind = 'coordinateur' AND title = 'Jacquard'`).run();
  if (nx && nx.name !== 'Jacquard — évolution') db.updateProject('jacquard-next', { name: 'Jacquard — évolution', but: 'Faire évoluer Jacquard (code, interface, règles, architecture) dans la copie next, tester, puis demander à l’utilisateur la mise en service.' });
  const dv = db.getProject('jacquard-dev');
  if (dv && !dv.archive) db.updateProject('jacquard-dev', { archive: 1 });
} catch (e) { console.error('migration évolution', e.message); }
const push = createPush({ db });
{ const envoyer = push.envoyer; push.envoyer = (...a) => instance.actif('messagerie') ? envoyer(...a) : undefined; }
// ---------- Exécuteur PC : Jacquard (sur le NAS) fait lancer une commande sur le PC de l’utilisateur ----------
// Chaque commande est montrée à l’utilisateur sur une carte (Autoriser/Refuser) ; l'appli Jacquard du PC vient chercher le
// travail autorisé (elle sort vers le NAS : aucun port ouvert sur le PC), revérifie avec son garde local, exécute dans
// un dossier permis (Documents\Projets), et renvoie le résultat. Jeton propre au PC, gardé haché côté NAS.
db.raw.exec(`CREATE TABLE IF NOT EXISTS pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, project_id TEXT, thread_id TEXT, commande TEXT NOT NULL, dossier TEXT,
  statut TEXT NOT NULL DEFAULT 'pret', sortie TEXT, code INTEGER, cree_le TEXT NOT NULL, fini_le TEXT)`);
const PC = { vu: 0, os: 'windows', capacites: [], fichier: join(process.env.JACQUARD_GMAIL_DIR ? resolve(process.env.JACQUARD_GMAIL_DIR, '..') : (process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard')), 'pc-jeton.sha256') };
// Exécutants interchangeables (A13) : bac à sable du NAS, PC (file pc_travaux), local, cloud plus tard — config/executeurs.yaml.
// Le PC passe par la même file que l'outil executer_sur_pc ; la carte d'accord est demandée AVANT (outil executer_code).
const executeurs = createExecuteurs({ root: ROOT, machine: LOCAL.machine || null, deps: { pc: {
  // Même PC physique, deux systèmes (double démarrage) : l'appli annonce le sien (x-pc-os) ; un seul est en ligne à la fois.
  disponible: e => existsSync(PC.fichier) && Date.now() - PC.vu < 20000 && (!e?.os || e.os === PC.os),
  async executer(t, w) {
    const id = db.raw.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(t.proprio || 'proprio', t.project_id || null, t.thread_id || null, t.commande, t.dossier_pc || 'C:\\Users\\Camille\\Documents\\Projets', new Date().toISOString()).lastInsertRowid;
    cmdPC.reveiller();
    w.arreter = () => db.raw.prepare(`UPDATE pc_travaux SET statut = 'expire' WHERE id = ? AND statut IN ('pret', 'en_cours')`).run(id);
    const fin = Date.now() + 10 * 60e3;
    while (Date.now() < fin) {
      const r = db.raw.prepare(`SELECT statut, sortie, code FROM pc_travaux WHERE id = ?`).get(id);
      if (['fini', 'refuse', 'expire'].includes(r.statut)) return { code: r.code, sortie: r.sortie || '', erreurs: '', statut: r.statut };
      await new Promise(ok => setTimeout(ok, 1000));
    }
    w.arreter(); throw new Error('pas de résultat du PC en 10 minutes');
  },
} } });
// Bouton « Exécuter » des blocs de commande (server/commandes-pc.mjs) : même file pc_travaux, origine « bouton ».
const pcEnLigne = () => Date.now() - PC.vu < 20000;
const cmdPC = createCommandesPC({ db, emit: ev => runner.emit(ev), pc: () => ({ associe: existsSync(PC.fichier), en_ligne: pcEnLigne(), os: PC.os, capacites: PC.capacites }),
  audit: (extra, req) => securite.audit(req || { method: 'PC', url: '/api/pc/travail', headers: {}, socket: {} }, extra) });
// Délégation au cloud Claude (26/11) : sessions Claude Code cloud sur l'abonnement ; tout est rangé dans Brut/cloud par le
// serveur (jamais par l'agent). Règle de routage : cloud si gratuit et pratique, sinon NAS, PC en dernier (cloud-claude.mjs).
const cloud = createCloudClaude({ root: ROOT, dossier: process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'cloud') : (conf.brut ? join(abs(conf.brut), 'cloud') : abs('data/cloud')), bin: process.env.JACQUARD_TEST_CLAUDE || 'claude' });
// Part de la semaine de Claude déjà utilisée (null si inconnue) : au-delà du seuil de cloud.yaml, le cloud n'est plus « gratuit ».
const cloudPret = cf => !pausesFournisseurs.lire().claude && (cf.creation !== 'declencheur' || (!!cf.declencheur?.url && existsSync(cf.declencheur.jeton_fichier || '')));
async function quotaSemaineClaude() {
  try { const q = quotaMod?.lireQuotas ? await quotaMod.lireQuotas({ db, fournisseurs: getProviders().list }) : []; return q.find(x => x.provider === 'claude')?.fenetres?.find(f => f.id === 'seven_day')?.usedPct ?? null; } catch { return null; }
}
const pcJetonOk = j => { try { return !!j && createHash('sha256').update(String(j)).digest('hex') === readFileSync(PC.fichier, 'utf8').trim(); } catch { return false; } };

const competences = createCompetences({ root: ROOT, dataDir: process.env.JACQUARD_TEST_DIR || abs('data'), db, dossiersProjet: id => contexte.dossiersProjet(id) });
// Bibliothèque de rôles préconçus et catalogue des skills (lot 7, server/roles.mjs, server/catalogue.mjs).
const rolesBib = createRolesFils({ db, root: ROOT, projectDir: id => contexte.projectDir(id), etats: competences.etats });
// Rôle porté par chaque fil (07/12, barre de gauche : icône et fils à rôle en tête) : rôle donné au lancement
// (roles_fils) ou rôle permanent du projet (roles_permanents, ex. Auditeur). → { ...fil, role, role_nom }.
function avecRoles(fils, project_id) {
  const m = new Map();
  try { for (const r of db.raw.prepare(`SELECT thread_id, role FROM roles_fils`).all()) m.set(r.thread_id, r.role); } catch {}
  try { for (const r of db.raw.prepare(`SELECT thread_id, role FROM roles_permanents WHERE thread_id IS NOT NULL`).all()) m.set(r.thread_id, r.role); } catch {}
  const noms = new Map();
  const nom = id => { if (!noms.has(id)) { let n = null; try { n = rolesBib.get(id, project_id, { toutes: true })?.nom || null; } catch {} noms.set(id, n || id.charAt(0).toUpperCase() + id.slice(1)); } return noms.get(id); };
  // Les fils hors pilote et les fils anciens ne figurent pas toujours dans l'instantané global.
  // Lecture indexée, sans exposer de contenu ou de métadonnées supplémentaires au client.
  const dernier = db.raw.prepare("SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1");
  const finDuFil = id => {
    const message = dernier.get(id);
    return message ? statutFinTour(message).statut : null;
  };
  return fils.map(t => ({ ...t, fin_tour: finDuFil(t.id), pilote_id: db.piloteDuFil(t), ...(botJacquard?.estBot(t.id) ? { bot: true } : {}),
    ...(m.has(t.id) ? { role: m.get(t.id), role_nom: nom(m.get(t.id)) } : {}) }));
}
// Classement vivant (30/11, server/classement.mjs) : notes bayésiennes, compétition et exploration pour tout ce qui est
// interchangeable (skills, modèles par tâche, rôles, outils, MCP) ; skills vivants + veille (server/skills-vivants.mjs).
// Réglages (non noyau) : jacquard.yaml / local.yaml › classement et › veille_skills.
const classement = createClassement({ db, runner, reglages: () => ({ ...(conf.classement || {}), ...(LOCAL.classement || {}) }),
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard-next', agent: 'jacquard', texte }); } catch {} } });
classement.brancher({ roleDuFil: t => { try { return db.raw.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(t.id)?.role || null; } catch { return null; } },
  // Usages réels des rôles (08/12) : créneau principal / pilote et rôle permanent d'un projet (auditeur), sous-agents nommés
  // comme un rôle ; comptés pour le rôle seulement (le classement des modèles garde sa tâche habituelle).
  roleCreneau: t => {
    try { const r = roleEffectifDuFil(db, t, { root: ROOT, projectDir: id => contexte.projectDir(id) }); if (r?.id && r.source !== 'fil') return r.id; } catch {}
    try { return rolesPermanents.roleDuFil(t.id) || null; } catch { return null; }
  },
  estRole: id => { try { return !!rolesBib.get(id, null, { toutes: true }); } catch { return false; } } });
const vivants = createSkillsVivants({ db, classement, competences, runner, dataDir: process.env.JACQUARD_TEST_DIR || abs('data'), getProviders, resolveChain: (...a) => runner.resolveChain(...a),
  reglages: () => ({ ...(conf.veille_skills || {}), ...(LOCAL.veille_skills || {}) }),
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard-next', agent: 'jacquard', texte }); } catch {} } });
runner.crochets.ordonnerSkills = l => vivants.ordonner(l);
// Routage par spécialité (02/12) : skills « moteur: / secours: » → modèle explicite, couple (skill, moteur) classé.
const routageSkills = createRoutageSkills({ competences, classement, getProviders, logActivity: a => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', ...a }); } catch {} } });
runner.crochets.routageSkills = routageSkills;
// Skills proposées selon le sujet du fil (#122) : « tp-m2 » proposée une fois par fil de TP M2, jamais imposée.
const skillsProposees = createSkillsProposees({ db, existe: nom => { try { return competences.lister(null).some(k => k.nom === nom); } catch { return false; } } });
runner.crochets.skillsProposees = (th, txt) => skillsProposees.pourTour(th, txt, { projet: (() => { try { return db.ancestors(th.project_id).map(p => p.name).join(' › '); } catch { return ''; } })(), dossiers: (() => { try { return contexte.dossiersProjet(th.project_id).map(d => d.reel || d); } catch { return []; } })() });
// Cadrage automatique d'une demande de livrable (01/12, server/cadrage.mjs, config/cadrage.yaml).
const cadrage = createCadrage({ db, root: ROOT, contexte, competences,
  journal: ({ thread, texte, detail }) => { try { runner.logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte, detail, niveau: 'info' }); } catch {} } });
runner.crochets.cadrage = (th, txt, o) => cadrage.pourTour(th, txt, o);
runner.crochets.dossierLivrable = th => cadrage.dossierLivrable(th);
const catalogue = createCatalogue({ competences, roles: rolesBib, vivants });
// Module « Skills et rôles » (07/12, server/skills-module.mjs) : cartes, notes par compétence, activée/désactivée,
// chercher_skill, « À relire » (imports toujours désactivés jusqu'à la validation de l’utilisateur), passage de la semaine.
const skillsModule = createSkillsModule({ db, competences, roles: rolesBib, classement, vivants,
  reglages: () => ({ ...(conf.skills_module || {}), ...(LOCAL.skills_module || {}) }),
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard-next', agent: 'jacquard', texte }); } catch {} },
  emit: e => { try { runner.emit(e); } catch {} }, bus: runner.bus,
  // Âge d'un rôle intégré (revue de la semaine) : fichier le plus récent de son dossier ; les skills ont déjà leur date.
  dateDe: (type, x) => { if (type !== 'role' || x.portee !== 'integre') return null; const d = join(ROOT, 'prompts', 'roles', x.nom);
    try { const m = Math.max(...readdirSync(d).map(f => statSync(join(d, f)).mtimeMs)); return Number.isFinite(m) ? new Date(m).toISOString() : null; } catch { return null; } }, outilConnu: (() => { let v = null; return () => (v ??= gardeConnaitOutil('noter_skill')); })() });
runner.crochets.avisSkills = th => skillsModule.avisPourTour(th);

// ---------- File « En attente de toi » (audit global P1, modèle du site relais) ----------
// Tout ce qui attend l’utilisateur (accords, suppressions, messages proposés, questions à options) a un numéro Qn stable,
// vit en base (survit au redémarrage) et garde son historique. Seul l’utilisateur répond ; le coordinateur peut seulement lire.
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
  cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
// Mobilité : une demande d'accord survit au redémarrage et au délai de 30 min. L'agent ne l'attend plus (vivante = 0),
// mais elle reste ouverte et listée : « Autoriser » relance alors le fil pour qu'il refasse l'action (le garde redemande).
// La réponse garde l'appareil et l'heure (par_appareil, repondu_le).
for (const c of ['vivante INTEGER NOT NULL DEFAULT 1', 'par_appareil TEXT']) { try { db.raw.exec(`ALTER TABLE demandes ADD COLUMN ${c}`); } catch {} }
db.raw.prepare(`UPDATE demandes SET vivante = 0 WHERE statut = 'ouverte' AND type IN ('permission', 'suppression')`).run();
// Au-delà de 7 jours sans réponse, une demande orpheline est close (« expirée »), visible dans l'historique.
// (Les accords différés ont leur propre expiration, réglable : server/accords.mjs.)
db.raw.prepare(`UPDATE demandes SET statut = 'expiree', repondu_le = ? WHERE statut = 'ouverte' AND vivante = 0 AND cree_le < ? AND (detail IS NULL OR detail NOT LIKE '%"differee":1%')`).run(new Date().toISOString(), new Date(Date.now() - 7 * 86400e3).toISOString());
// Appareil qui répond : type d'appareil (user-agent) + appareil de la session (pc, compte Tailscale).
const appareilDe = req => {
  const ua = String(req.headers['user-agent'] || '');
  const t = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'inconnu';
  return `${t}${/Electron/.test(ua) ? ' (appli)' : ''} · ${req.appareil || '?'}`.slice(0, 120);
};
const demande = {
  ouvrir(cle, o) { try { db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, options, recommandation, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(cle, o.type, o.owner || 'proprio', o.project_id || null, o.thread_id || null, o.priorite || 'normale', String(o.titre).slice(0, 300), o.detail ? JSON.stringify(o.detail) : null, o.options ? JSON.stringify(o.options) : null, o.recommandation ?? null, new Date().toISOString()); } catch (e) { console.error('demande', e.message); } },
  fermer(cle, statut, reponse = null, appareil = null) { const r = db.raw.prepare(`UPDATE demandes SET statut = ?, reponse = COALESCE(?, reponse), repondu_le = ?, par_appareil = COALESCE(?, par_appareil) WHERE cle = ? AND statut = 'ouverte'`).run(statut, reponse, new Date().toISOString(), appareil, cle); if (r.changes) runner.emit({ type: 'demande', cle, statut }); },
  // L'agent n'attend plus (délai de 30 min, arrêt du fil) : la demande reste ouverte, orpheline.
  orpheline(cle) { if (db.raw.prepare(`UPDATE demandes SET vivante = 0 WHERE cle = ? AND statut = 'ouverte'`).run(cle).changes) runner.emit({ type: 'demande', cle, statut: 'ouverte' }); },
  fermerType(prefixe, statut, reponse = null) { db.raw.prepare(`UPDATE demandes SET statut = ?, reponse = COALESCE(?, reponse), repondu_le = ? WHERE cle LIKE ? AND statut = 'ouverte'`).run(statut, reponse, new Date().toISOString(), `${prefixe}%`); },
};
// 26/11 : plus de plafond de budget ; les demandes « budget atteint » encore ouvertes n'ont plus d'objet.
try { demande.fermerType('budget:', 'repondue', 'plus de plafond de budget (26/11)'); } catch {}
// Filet des choix (07/12, server/choix-auto.mjs) : un choix réversible sans réponse depuis 10 min prend l'option recommandée.
setInterval(() => { try { const f = trancherChoixEnAttente({ db, demande, runner }); if (f.length) console.log(`Choix tranchés d'office : ${f.map(x => 'Q' + x.id).join(', ')}`); } catch (e) { console.error('choix auto', e.message); } }, 60e3).unref?.();
// Réactions (1/12, comme le coordinateur Claude Code) : 👀 sur le message de l’utilisateur pendant un travail, retirée à la réponse.
brancherReactions({ db, bus: runner.bus, emit: e => runner.emit(e) });
runner.bus.on('ev', ev => {
  try {
    if (ev.type === 'permission' && ev.permission) { const d = ev.permission; demande.ouvrir(`perm:${d.id}`, { type: d.suppression ? 'suppression' : 'permission', owner: d.owner, project_id: d.project_id, thread_id: d.thread_id, priorite: 'bloquante', titre: d.phrase, detail: { outil: d.outil, cible: d.cible, raisons: d.raisons, id: d.id } }); }
    else if (ev.type === 'permission_fin') demande.orpheline(`perm:${ev.id}`);
    // Budget atteint (A11) : l’utilisateur choisit « continuer avec +X » ou « arrêter ».
    else if (ev.type === 'budget' && ev.etat === 'atteint') demande.ouvrir(`budget:${ev.thread_id}:${ev.message_id}`, { type: 'budget', project_id: ev.project_id, thread_id: ev.thread_id, priorite: 'haute', titre: ev.texte || 'Budget atteint', detail: { thread_id: ev.thread_id, task_id: ev.task_id || null, limite: ev.budget?.limite || null, depense: ev.budget?.depense || null } });
    // Filet de sécurité (emballement) : le fil est en pause, l’utilisateur le reprend quand il veut.
    // Point 24 (07/12) : pause d'un fil que son Pilote a déjà relancé (fil plus récent qui le cite) → pas de carte, une ligne.
    else if (ev.type === 'pause_filet') { const rp = (() => { try { const t = db.getThread(ev.thread_id); return t ? filRemplacant(db.raw, t, new Date().toISOString()) : null; } catch { return null; } })();
      if (rp) runner.logActivity({ project_id: ev.project_id, thread_id: ev.thread_id, agent: 'jacquard', texte: `Pause du filet sans carte : le travail a déjà été relancé dans « ${rp.title || rp.id.slice(0, 8)} » (${rp.id.slice(0, 8)})` });
      else demande.ouvrir(`pause:${ev.thread_id}:${ev.message_id}`, { type: 'pause', project_id: ev.project_id, thread_id: ev.thread_id, priorite: 'haute', titre: ev.texte || 'Fil mis en pause', detail: { thread_id: ev.thread_id, task_id: ev.task_id || null, raison: ev.raison, ...(ev.erreurs ? { erreurs: ev.erreurs } : {}) } }); }
    else if (ev.type === 'envoi' && ev.envoi) { const e = ev.envoi; if (e.statut === 'en_attente') demande.ouvrir(`envoi:${e.id}`, { type: 'envoi', project_id: e.project_id, thread_id: e.thread_id, priorite: 'haute', titre: `Message à ${e.destinataires}${e.objet ? ' — ' + e.objet : ''}`, detail: { envoi: e.id } }); else demande.fermer(`envoi:${e.id}`, 'repondue', e.statut); }
    else if (ev.type === 'message' && ev.message?.meta) { let meta = ev.message.meta; if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch { meta = {}; } } const c = meta?.choix; if (c && !c.reponse) demande.ouvrir(`choix:${ev.message.id}`, { type: 'choix', project_id: ev.project_id, thread_id: ev.thread_id, priorite: 'normale', titre: c.question, options: c.options, recommandation: String(c.recommande || ''), detail: { message: ev.message.id } }); }
  } catch (e) { console.error('file d’attente', e.message); }
});
// ---------- Notifications sur le téléphone (Web Push) ----------
// Deux familles : « a besoin de toi » (accord, suppression, message proposé, question) et « terminé » (un tour long fini,
// un échec, une tâche finie ou bloquée). Titre du fil + une ligne, une étiquette par fil (les notifications d'un même fil
// se remplacent), et l'adresse exacte du fil (ou de la carte à ouvrir). Aucun bouton « Autoriser » dans la notification :
// accepter demande d'ouvrir la carte complète ; « Refuser » est permis.
const lienFil = (pid, tid) => `/#/p/${encodeURIComponent(pid || 'jacquard')}${tid ? `/t/${tid}` : ''}`;
let botJacquard = null; // server/bot.mjs, créé plus bas (après la messagerie et le veilleur)
const cycleFil = createCycleFil({ db, runner, lienFil: (p, t) => lienFil(p, t).replace(/^\//, ''), archiver: (m, t) => archive.record(m, t), exclure: id => !!botJacquard?.estBot(id) });
const titreFil = tid => { const t = tid && db.getThread(tid); if (!t) return 'Jacquard'; const p = db.getProject(t.project_id); return t.kind === 'coordinateur' ? (p?.parent_id ? `Pilote · ${p.name}` : 'Jacquard') : (t.title || 'Fil'); };
const notifPrefs = () => ({ fin_apres_s: 20, ...(conf.notifications || {}), ...(LOCAL.notifications || {}) });
// Mode absent (fiche 11) : aucune question ni notification push pendant l'absence ; les accords écrits sont mis de côté et présentés au retour.
const absence = creerAbsence(db.raw, {
  surRetour: ({ userId, auto, mises_de_cote }) => {
    try { runner.emit({ type: 'absence', user_id: userId, actif: false, retour: true, auto, mises_de_cote }); } catch {}
    if (!mises_de_cote.length) return;
    const resume = mises_de_cote.map(x => `${x.demande_id ? `Q${x.demande_id} ` : ''}${x.titre}`).join(' ; ').slice(0, 300);
    if (auto) {
      try {
        const coord = db.coordinatorThread('jacquard');
        if (coord) {
          const m = db.addMessage({ thread_id: coord.id, role: 'evenement', author: 'jacquard', content: `Bon retour · ${mises_de_cote.length} accord${mises_de_cote.length > 1 ? 's' : ''} mis de côté pendant ton absence : ${resume}`, meta: { absence_retour: mises_de_cote.map(x => x.demande_id || x.id) } });
          runner.emit({ type: 'message', thread_id: coord.id, project_id: coord.project_id, message: m });
        }
      } catch {}
    }
    try {
      notifier(userId, { retour: true, type: 'attente', titre: 'Bon retour · Jacquard', corps: `${mises_de_cote.length} accord${mises_de_cote.length > 1 ? 's' : ''} mis de côté : ${resume}`, url: '/#/attente', tag: 'absence-retour' });
    } catch {}
  },
});
setInterval(() => { try { absence.verifierEcheances(); } catch {} }, 30e3).unref?.();
function notifier(owner, n) {
  const uid = owner || 'proprio';
  if (!n?.retour && absence.estAbsent(uid)) return Promise.resolve([]);
  return push.envoyer(uid, n).catch(e => console.error('push', e.message));
}
function notifierDemande(cle, fallbackOwner) {
  const d = db.raw.prepare(`SELECT * FROM demandes WHERE cle = ?`).get(cle); if (!d || d.statut !== 'ouverte') return;
  const uid = d.owner || ownerOf(d.project_id) || fallbackOwner || 'proprio';
  if (absence.estAbsent(uid)) {
    if (['permission', 'suppression', 'envoi'].includes(d.type)) {
      try { absence.mettreDeCote(uid, { demande_id: d.id, cle: d.cle, type: d.type, titre: d.titre, thread_id: d.thread_id, project_id: d.project_id }); } catch {}
    }
    return;
  }
  const quoi = { permission: 'Accord', suppression: 'Suppression', envoi: 'Message à valider', choix: 'Question' }[d.type] || 'Demande';
  return notifier(uid, { type: 'attente', titre: `Jacquard a besoin de toi · ${titreFil(d.thread_id)}`, corps: `${quoi} Q${d.id} : ${d.titre}`,
    url: `/#/attente/${d.id}`, tag: d.thread_id ? `fil-${d.thread_id}` : `q-${d.id}`, thread_id: d.thread_id, demande: d.id,
    refusable: ['permission', 'suppression', 'envoi'].includes(d.type) });
}
const debutTour = new Map(), tachesNotifiees = new Set();
db.raw.exec(`CREATE TABLE IF NOT EXISTS dernier_fil (user_id TEXT PRIMARY KEY, project_id TEXT, thread_id TEXT, appareil TEXT, at TEXT)`);
const ordreBarre = creerOrdreBarre(db); // ordre de la barre de gauche, par personne (glisser-déposer)
runner.bus.on('ev', ev => {
  try {
    if (ev.type === 'permission' && ev.permission) setTimeout(() => { notifierDemande(`perm:${ev.permission.id}`, ev.permission.owner); try { const d = db.raw.prepare(`SELECT id, titre FROM demandes WHERE cle = ? AND statut = 'ouverte'`).get(`perm:${ev.permission.id}`); if (d && ev.permission.thread_id) cycleFil.bloque(ev.permission.thread_id, d); } catch (e) { console.error('cycle du fil', e.message); } }, 50);
    else if (ev.type === 'envoi' && ev.envoi?.statut === 'en_attente' && !ev.envoi.modifie) setTimeout(() => notifierDemande(`envoi:${ev.envoi.id}`), 50);
    else if (ev.type === 'busy' && ev.busy) { debutTour.set(ev.thread_id, Date.now()); try { cycleFil.rouvrir(ev.thread_id); } catch (e) { console.error('cycle du fil', e.message); } }
    else if (ev.type === 'busy' && !ev.busy) {
      const t0 = debutTour.get(ev.thread_id); debutTour.delete(ev.thread_id);
      // Lot E : fil résolu tout seul s'il n'attend plus rien ; une ligne « Fil « X » : résultat » dans la conversation principale
      // quand il finit ou se bloque (pas pour une réponse courte que l’utilisateur suit en direct).
      try { cycleFil.planifier(ev.thread_id, { long: !t0 || (Date.now() - t0) / 1000 >= Number(notifPrefs().fin_apres_s) }); } catch (e) { console.error('cycle du fil', e.message); }
      const t = db.getThread(ev.thread_id); if (!t || !t0) return;
      if ((Date.now() - t0) / 1000 < Number(notifPrefs().fin_apres_s)) return; // tour court : l’utilisateur est sans doute devant
      const der = db.raw.prepare(`SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id);
      // Statut honnête (audit du 29/11) : un tour coupé (délai, arrêt) n'est jamais annoncé « Terminé » ; s'il reprend tout
      // seul (suite automatique après le délai), rien n'est annoncé : le travail continue.
      const st = statutFinTour(der);
      if (st.suite) return;
      const ligne = st.ligne;
      notifier(ownerOf(t.project_id), { type: 'fin', titre: `${st.titre} · ${titreFil(t.id)}`, corps: ligne, url: lienFil(t.project_id, t.id), tag: `fil-${t.id}`, thread_id: t.id });
      // (La ligne dans la conversation principale est écrite par server/cycle-fil.mjs : une par fil, regroupées, lot E.)
    } else if (ev.type === 'task' && ev.task && ['fait', 'bloque', 'alerte'].includes(ev.task.etat)) {
      const tk = ev.task, cle = `${tk.id}:${tk.etat}`; if (tachesNotifiees.has(cle)) return; tachesNotifiees.add(cle);
      notifier(ownerOf(tk.project_id), { type: tk.etat === 'fait' ? 'fin' : 'attente', titre: `${{ fait: 'Tâche terminée', bloque: 'Tâche bloquée : ton avis', alerte: 'Tâche arrêtée' }[tk.etat]} · #${tk.id}`, corps: tk.titre,
        url: lienFil(tk.project_id, tk.thread_id), tag: tk.thread_id ? `fil-${tk.thread_id}` : `tache-${tk.id}`, thread_id: tk.thread_id });
    }
  } catch (e) { console.error('notifications', e.message); }
});
// Classement des modèles par type de travail : écrit dans config/regles.yaml (commentaires conservés).
function ecrireClassement(role, chaine) {
  const r = getRegles();
  if (!/^[a-z_]{2,30}$/.test(String(role || ''))) throw new Error('type de travail invalide');
  if (!Array.isArray(chaine) || !chaine.length || chaine.length > 8) throw new Error('il faut entre 1 et 8 modèles');
  const fournisseurs = new Set(getProviders().list.map(p => p.id).concat(yaml('fournisseurs.yaml').fournisseurs.map(f => f.id)));
  for (const c of chaine) if (!fournisseurs.has(String(c).split(':')[0])) throw new Error(`fournisseur inconnu : ${c}`);
  if (role === 'sensible' && chaine.some(c => !yaml('fournisseurs.yaml').fournisseurs.find(f => f.id === String(c).split(':')[0])?.local)) throw new Error('« sensible » n\'accepte que des modèles locaux');
  const file = join(ROOT, 'config', 'regles.yaml');
  const doc = YAML.parseDocument(readFileSync(file, 'utf8'));
  const seq = doc.createNode(chaine.map(String)); seq.flow = true;
  doc.setIn(['roles', role], seq);
  writeFileSync(file, doc.toString(), 'utf8');
  runner.emit({ type: 'regles' });
}
// Demande d'accord générique (carte dans l'interface), utilisée par les outils de gestion de Jacquard.
function decisionDe(rep) { return rep?.behavior === 'allow' ? 'accordé' : /pas de réponse/.test(rep?.message || '') ? 'expiré' : 'refusé par l’utilisateur'; }
// Portée d'une action (fichiers, octets, réversible, hors projet) : server/portee.mjs.
const SEUIL_FICHIERS = 20, SEUIL_OCTETS = 500 * 1024 * 1024;
const renforcer = po => !!po && (po.fichiers > SEUIL_FICHIERS || po.octets > SEUIL_OCTETS);
function demanderAccord({ proprio, from, th, outil, input, phrase, raison, suppression = false, cible, portee = null }) {
  const po = portee || (() => { try { return estimerPortee(outil, input, contexte.projectDir(from)); } catch { return null; } })();
  const d = { id: randomBytes(6).toString('hex'), owner: proprio, project_id: from, thread_id: th, outil, input, phrase, raisons: [raison], suppression, cible: cible || phrase, at: new Date().toISOString(), portee: po, renforce: renforcer(po), attendu: renforcer(po) ? String(po.fichiers) : null };
  const jg = { fil: th, projet: from, outil, cible: d.cible, regle: `${raison || ''}${suppression ? ' (SUPPRESSION)' : ''}` };
  journalGarde.noter({ ...jg, decision: 'demandé' });
  return new Promise(ok => { permissions.set(d.id, { ...d, resolve: ok }); runner.emit({ type: 'permission', permission: d, project_id: from, thread_id: th }); setTimeout(() => ok({ behavior: 'deny', message: 'pas de réponse en 30 min' }), 30 * 60e3); })
    .then(rep => { permissions.delete(d.id); runner.emit({ type: 'permission_fin', id: d.id, project_id: from, thread_id: th }); journalGarde.noter({ ...jg, decision: decisionDe(rep) }); return rep; });
}
// ---------- Accords différés : l'agent n'attend plus (server/accords.mjs) ----------
// Une action qui demande l'accord de l’utilisateur est figée dans « En attente de toi » et l'agent continue ; à la validation,
// le serveur l'exécute (exécuteurs ci-dessous, remplis plus bas), écrit le résultat dans le fil et le relance.
// accords.differes: false dans jacquard.yaml (ou local.yaml) remet l'ancienne carte qui bloque le tour.
// Garde v2 (30/11) : deux modes seulement, « Auto » et « Lecture seule » (plan). Les fils réglés sur un ancien mode
// (Demander, Classique, Turbo) passent en Auto : le garde v2 classe lui-même ce qui est libre, à accorder ou interdit.
try { const n = db.raw.prepare(`UPDATE threads SET permissions = 'auto' WHERE permissions IS NULL OR permissions = 'classique'`).run().changes; if (n) console.log(`modes : ${n} fil(s) → Classique`); /* 07/12 : Demander et Turbo sont revenus, on ne les efface plus au démarrage */ } catch (e) { console.error('modes', e.message); }
const DIFFERE = (conf.accords?.differes ?? LOCAL.accords?.differes) !== false;
const EXECUTEURS = {};
installerExecuteursNas(EXECUTEURS, ROOT);
// Point D (03/12) : un message de l’utilisateur transmis tel quel par un autre fil peut valoir accord (server/accord-transmis.mjs,
// NOYAU). Inerte tant que ce module n'est pas en service et que config/protege.yaml (version en service) ne l'active pas.
const accordTransmisMod = existsSync(join(ROOT, 'server', 'accord-transmis.mjs')) ? await import(pathToFileURL(join(ROOT, 'server', 'accord-transmis.mjs')).href).catch(e => { console.error('accord-transmis', e.message); return null; }) : null;
let accordsTransmis = null;
try { accordsTransmis = accordTransmisMod?.createAccordsTransmis?.({ raw: db.raw, reglages: () => accordTransmisMod.reglagesTransmis(maj.tryGit(['show', 'HEAD:config/protege.yaml'])) }) || null; } catch (e) { console.error('accord-transmis', e.message); }
const accords = createAccords({ db, runner, root: ROOT, executeurs: EXECUTEURS, journalGarde, transmis: accordsTransmis,
  estimer: (outil, input, from) => { const po = estimerPortee(String(outil).replace(/^natif:/, ''), input, contexte.projectDir(from)); return po ? { portee: po, renforce: renforcer(po), attendu: renforcer(po) ? String(po.fichiers) : null } : null; }, reglages: () => ({ ...(conf.accords || {}), ...(LOCAL.accords || {}) }),
  surFin: (attenteId, ok, info) => attente.apresAccord(attenteId, ok, info), absence,
  notifier: (owner, n) => notifier(owner, n), titreFil: tid => titreFil(tid), lienFil: (pid, tid) => lienFil(pid, tid) });
// Chrome du PC (07/12, server/navigateur-pc.mjs) : extension « Jacquard » dans le Chrome de l’utilisateur, pilotée par les
// mêmes outils navigateur_* (ou: "pc") pour tous les moteurs ; bouton qui envoie = carte, exécutée ici après son clic.
const navigateurPC = createNavigateurPC({ dossier: process.env.JACQUARD_TEST_DIR || abs('data'), accords, securite: { audit: (r, x) => securite.audit(r, x) },
  interdits: () => { try { return getRegles()?.garde?.domaines_interdits || []; } catch { return []; } },
  journal: x => { try { runner.logActivity({ agent: 'jacquard', ...x }); } catch {} } });
EXECUTEURS.navigateur_pc_clic = input => navigateurPC.executerCarte(input);
// « En attente de toi » au complet (server/attente.mjs) : gestes, questions, relectures déposés par les agents, cochés à la
// main, par leur commande (bouton Exécuter), par une condition vérifiée ou par l'agent d'origine. Le bouton Exécuter suit
// le chemin normal : garde, puis file d'accords si le garde (ou une suppression) le demande ; jamais de contournement.
const SUPPR_BAC = /\b(rm|rmdir|unlink|shred|truncate|find\b.*-delete|git\s+(clean|reset\s+--hard))\b/;
const SUPPR_PC = /\b(Remove-Item|rm|del|erase|rmdir|rd)\b/i;
// auto : passage automatique de Jacquard sur la liste (attente.traiterAuto). Rien d'autre que ce que le garde permet tel
// quel en mode « demander » (le plus strict) : ce qui demanderait un accord, une suppression ou le PC (où le clic de
// l’utilisateur vaut accord) est LAISSÉ à l’utilisateur ({ etat: 'laisse' }), sans rien déposer dans la file d'accords.
async function lancerAttente(d, appareil, { auto = false } = {}) {
  const det = d.detailJ, cmd = String(det.commande || ''), from = d.project_id || 'jacquard', proprio = d.owner || 'proprio';
  const th = d.thread_id || db.coordinatorThread(from)?.id || null;
  const ctx = { id: `att${d.id}`, project_id: from, thread_id: th, proprio, appareil };
  const viaAccord = (outil, input, phrase, raison, suppression) => { const r = accords.deposer({ proprio, from, th, outil, input, phrase, raison, suppression, cible: cmd.slice(0, 300), attente_id: d.id }); return { etat: 'accord', demande: r.id, info: r.texte }; };
  const resultat = r => ({ etat: r?.ok ? 'fait' : 'echec', info: String(r?.info || (r?.ok ? 'fait' : 'échec')), sortie: r?.sortie });
  if (det.ou === 'bac') {
    const o = gardeBac(from, th, cmd);
    if (o.permissionDecision === 'deny') return { etat: auto ? 'laisse' : 'echec', info: String(o.permissionDecisionReason || 'refusé par le garde') };
    const suppr = SUPPR_BAC.test(cmd);
    if (auto && (o.permissionDecision === 'ask' || suppr)) return { etat: 'laisse', info: suppr ? 'suppression : à l’utilisateur' : 'le garde demande son accord' };
    if (o.permissionDecision === 'ask' || suppr) return viaAccord('executer_code', { commande: cmd, dossier: det.dossier || '.', delai_s: null }, `Exécuter dans le bac à sable : ${cmd.slice(0, 300)}`, suppr ? 'suppression de fichiers' : String(o.permissionDecisionReason || 'commande sensible').replace(/^À confirmer par l’utilisateur : /, ''), suppr);
    let choix = null; try { choix = await executeurs.choisir({ besoins: [] }); } catch {}
    if (!choix?.executeur || choix.executeur.carte === 'toujours') return { etat: 'echec', info: 'bac à sable indisponible' };
    return resultat(await EXECUTEURS.executer_code({ commande: cmd, dossier: det.dossier || '.', executeur: choix.executeur.id, besoins: [] }, ctx));
  }
  if (det.ou === 'nas') {
    // Sur le serveur Jacquard (NAS) : même garde qu'une commande Bash de l'agent du fil.
    const t = th && db.getThread(th); const g = t && runner.configGarde ? runner.configGarde(t) : null;
    if (!g) return { etat: 'echec', info: 'garde indisponible pour ce fil : commande non lancée' };
    const v = await evaluerGarde({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: g.cwd, env: { ...process.env, ...g.env, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ASKLOG: '' }, tool_use_id: `attente-Q${d.id}` }, ROOT);
    if (v.type === 'refus') return { etat: auto ? 'laisse' : 'echec', info: String(v.motif || 'refusé par le garde').replace(/ N'essaie pas.*$/, '') };
    const suppr = SUPPR_BAC.test(cmd);
    if (auto && (v.type === 'accord' || suppr)) return { etat: 'laisse', info: suppr ? 'suppression : à l’utilisateur' : 'le garde demande son accord' };
    if (v.type === 'accord' || suppr) return viaAccord('natif:Bash', { command: cmd }, `Sur le NAS : ${cmd.slice(0, 300)}`, suppr ? 'suppression de fichiers' : String(v.motif || 'commande sensible').replace(/^À confirmer par l’utilisateur : /, ''), suppr);
    return resultat(await accords.natif({ command: cmd }, { ...ctx, outil: 'Bash' }));
  }
  if (det.ou === 'pc' && auto) return { etat: 'laisse', info: 'commande sur le PC : son clic vaut accord, jamais automatique' };
  if (det.ou === 'pc') {
    // Sur le PC : le clic de l’utilisateur sur la commande affichée vaut accord (comme « Valider ») ; une suppression passe
    // par la file d'accords (confirmation) ; le garde du PC revérifie de son côté.
    const dossier = det.dossier || 'C:\\Users\\Camille\\Documents\\Projets\\_jacquard'; // dossier dédié de Jacquard (#59)
    if (SUPPR_PC.test(cmd)) return viaAccord('executer_sur_pc', { commande: cmd, dossier }, `Sur ton PC, dans ${dossier} : ${cmd.slice(0, 400)}`, 'suppression sur le PC', true);
    return resultat(await EXECUTEURS.executer_sur_pc({ commande: cmd, dossier }, ctx));
  }
  return { etat: 'echec', info: 'commande à lancer à la main (pas d’exécution par Jacquard)' };
}
// Exécuteur disponible maintenant ? Le bouton « Exécuter » n'apparaît que si oui (sinon : commande à taper soi-même) ;
// l'état du bac à sable est sondé en arrière-plan (sonde réseau), celui du PC est immédiat.
const BAC_DISPO = { ok: true, vu: 0, raison: null };
async function sonderBac() { try { const c = await executeurs.choisir({ besoins: [] }); const ok = !!c?.executeur && c.executeur.carte !== 'toujours'; const avant = BAC_DISPO.ok; Object.assign(BAC_DISPO, { ok, vu: Date.now(), raison: ok ? null : 'bac à sable indisponible' }); if (avant !== ok) runner.emit({ type: 'executeurs', project_id: 'jacquard', bac: ok }); } catch {} }
setInterval(sonderBac, 30000).unref?.(); setTimeout(sonderBac, 2000).unref?.();
function disponibiliteExecuteur(ou) {
  if (ou === 'pc') return !existsSync(PC.fichier) ? { ok: false, raison: 'aucun PC associé' } : Date.now() - PC.vu > 20000 ? { ok: false, raison: 'PC éteint ou appli Jacquard fermée' } : { ok: true };
  if (ou === 'bac') return BAC_DISPO.ok ? { ok: true } : { ok: false, raison: BAC_DISPO.raison };
  return { ok: true }; // nas : le serveur Jacquard lui-même
}
// Fils vides oubliés (07/12) : un « Nouveau fil » sans aucun message depuis 3 h est effacé (onglet fermé, appli quittée…).
function purgerFilsVides() { try { const avant = new Date(Date.now() - 3 * 3600e3).toISOString(); for (const id of db.filsVidesAvant(avant)) if (!runner.running.has(id)) db.effacerFilVide(id); } catch (e) { console.error('fils-vides', e.message); } }
if (!process.env.JACQUARD_TEST_DIR) { setInterval(purgerFilsVides, 3600e3).unref?.(); setTimeout(purgerFilsVides, 60e3).unref?.(); }
// Point C (03/12) : gestes PC en attente (PC éteint + si_pc_absent:'attendre'), rejoués au retour de l'appli du PC, hors jeu.
// Branché sur l'objet PC (PC.attente) pour ne pas allonger les signatures partagées (routes-agents).
PC.attente = createPcEnAttente({ db, runner, attente: { deposer: s => attente.deposer(s) }, surDepot: () => presencePC.reveiller(), pcEnLigne: () => existsSync(PC.fichier) && Date.now() - PC.vu < 20000,
  jeuEnCours: () => PC.jeu === true, executeur: (outil, args, ctx) => EXECUTEURS[outil](args, ctx), garde: gardePCParDefaut({ db, runner, root: ROOT }),
  // Garde « accord » au rejeu d'un geste pc_* : carte d'accord ponctuel (l'agent refait l'appel exact, il passe une fois).
  deposerAccord: (rec, args, motif) => accords.deposer({ proprio: rec.owner || 'proprio', from: rec.project_id, th: rec.thread_id, outil: `natif:mcp__jacquard__${rec.action}`, input: args, ponctuel: true, phrase: `Sur ton PC (au retour du PC) : ${rec.action} ${JSON.stringify(args).slice(0, 300)}`, raison: String(motif).slice(0, 300), cible: JSON.stringify(args).slice(0, 300) }),
  appelInterne: appelInternePCParDefaut({ url: `http://127.0.0.1:${PORT}`, token: TOKEN }), prevenir: prevenirPCParDefaut({ db, runner }),
  reglages: () => ({ ...(conf.pc_en_attente || {}), ...(LOCAL.pc_en_attente || {}) }) });
// Les boutons d'exécution reçoivent les changements de présence sur le flux SSE du projet racine.
const presencePC = suivrePresencePC({ pc: PC, associe: () => existsSync(PC.fichier), file: PC.attente,
  publier: pc => runner.emit({ type: 'executeurs', project_id: 'jacquard', pc }) });
const verifierEtatPC = presencePC.verifier;
runner.bus.on('ev', ev => {
  if (ev.type === 'demande' && ev.statut !== 'ouverte' && ev.cle?.startsWith('pc-attente:')) presencePC.reveiller();
});
queueMicrotask(verifierEtatPC);
const attente = createAttente({ db, runner, lancer: lancerAttente, auto: () => process.env.JACQUARD_ATTENTE_AUTO !== '0' && (conf.attente?.traiter_auto ?? LOCAL.attente?.traiter_auto) !== false, disponibilite: disponibiliteExecuteur, dataDir: process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'),
  sonde: { appliBureau: () => existsSync(PC.fichier) && Date.now() - PC.vu < 20000, abonnementsPush: owner => push.nb(owner || 'proprio'),
    // Commit présent dans une branche (état réel git) : « service » = la version qui tourne (HEAD du dépôt).
    commitDans: (hash, branche) => { try { execFileSync('git', ['merge-base', '--is-ancestor', hash, branche === 'service' ? 'HEAD' : branche], { cwd: ROOT, stdio: 'ignore', windowsHide: true, timeout: 20000 }); return true; } catch { return false; } } },
  reglages: () => ({ ...(conf.accords || {}), ...(LOCAL.accords || {}) }), absence,
  notifier: (owner, n) => notifier(owner, n), titreFil: tid => titreFil(tid), lienFil: (pid, tid) => lienFil(pid, tid) });
// Protection du compte Google d'Antigravity (#82) : pause gardée sur disque ; une erreur d'abus, de compte ou un 429 dépose
// un GESTE (pas un accord) dans « En attente de toi » ; cocher le geste lève la pause (server/agy-protection.mjs).
brancherProtectionAgy({
  fichier: join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'agy-protection.json'),
  alerter: ({ titre, detail }) => { const r = attente.deposer({ proprio: 'proprio', from: 'jacquard', th: null, type: 'geste', titre, detail, lien: 'https://myaccount.google.com/', interne: true }); return r?.id ?? null; },
  demandeFermee: id => { const d = db.raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(Number(id)); return !d || d.statut !== 'ouverte'; },
  journal: (texte, niveau = 'info') => { try { runner.logActivity({ agent: 'jacquard', texte, niveau }); } catch {} },
});
// Exécuteurs : chacun revérifie tout au moment d'agir (le projet existe encore, le PC est allumé, le garde ne refuse pas…)
// puis fait exactement l'action figée. Ils rendent { ok, info, sortie? }.
Object.assign(EXECUTEURS, {
  // gerer_projet : archiver, désarchiver, déplacer, renommer, supprimer (corbeille, récupérable).
  async projet(b, ctx) {
    const cible = db.getProject(b.projet);
    if (!cible || ownerOf(cible.id) !== ctx.proprio) return { ok: false, info: 'projet introuvable (supprimé ou déplacé entre-temps ?)' };
    if (!cible.parent_id) return { ok: false, info: 'le projet racine (Jacquard) ne se range pas' };
    return appliquerProjet(cible, b, { from: ctx.project_id, th: ctx.thread_id, proprio: ctx.proprio });
  },
  async dossier(b, ctx) {
    let v; try { v = verifierDossier(b.chemin); } catch (e) { return { ok: false, info: e.message }; }
    // #26 : dossier rattaché à un autre projet (b.projet) ; revérifié au moment d'agir (même compte, toujours là).
    const pr = db.getProject(b.projet || ctx.project_id); if (!pr || (b.projet && ownerOf(pr.id) !== ctx.proprio)) return { ok: false, info: 'projet introuvable' };
    let l = []; try { l = JSON.parse(pr.dossiers || '[]'); } catch {}
    const ecr = !!b.ecriture || !!b.base;
    const nouv = normaliserDossiers([...l.filter(d => d.chemin.toLowerCase() !== v.chemin.toLowerCase()).map(d => b.base ? { ...d, base: false } : d), { chemin: v.chemin, ecriture: ecr, base: !!b.base }]);
    const up = db.updateProject(pr.id, { dossiers: nouv }); runner.emit({ type: 'project', project: up });
    // Accord validé sur un dossier où l'écriture est impossible (montage « :ro ») : le dire, sinon l'agent bute sur EROFS.
    const ro = ecr ? ecritureImpossible(v.reel) : null;
    if (ro) return { ok: true, ecriture_impossible: true, info: `accès donné à ${v.chemin}, mais en pratique en LECTURE seule : ${ro}. Pour y ranger un fichier, garde-le dans ton projet et propose à l’utilisateur la copie exacte.` };
    return { ok: true, info: `accès donné à ${v.chemin} (${ecr ? 'lecture et écriture' : 'lecture seule'}) ; il vaut à partir du prochain tour` };
  },
  async connecteurs(b, ctx) {
    const cible = db.getProject(b.projet);
    if (!cible || ownerOf(cible.id) !== ctx.proprio) return { ok: false, info: 'projet introuvable' };
    if (cible.sensible) return { ok: false, info: 'projet sensible : aucun connecteur' };
    const cat = getRegles().connecteurs || {};
    const l = (b.connecteurs || []).filter(c => cat[c]);
    // 08/12 : les connecteurs Google désactivés sur ce projet (connecteurs_off) font partie de l'accord s'ils sont fournis.
    const off = Array.isArray(b.connecteurs_off) ? b.connecteurs_off.filter(c => estCleGoogle(c)) : null;
    db.updateProject(cible.id, { connecteurs: l, ...(off ? { connecteurs_off: off } : {}) }); runner.emit({ type: 'project', project: db.getProject(cible.id) });
    return { ok: true, info: `connecteurs : ${l.map(c => cat[c]?.nom || c).join(', ') || 'aucun'}${off?.length ? ` ; Google désactivé ici : ${off.map(c => cat[c]?.nom || c).join(', ')}` : ''} (actifs dès le prochain message du projet)` };
  },
  // Modèle local : écrire (écraser) un fichier du projet, copie gardée avant (retour arrière ↶).
  async ecrire_fichier(b, ctx) {
    const base = contexte.projectDir(ctx.project_id), full = resolve(base, String(b.chemin || ''));
    const rel = relative(base, full);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return { ok: false, info: 'chemin hors du projet' };
    try { mkdirSync(join(ROOT, 'data', 'instantanes'), { recursive: true }); if (existsSync(full)) { const copie = join(ROOT, 'data', 'instantanes', `accord-Q${ctx.id}.bak`); writeFileSync(copie, readFileSync(full)); appendFileSync(join(ROOT, 'data', 'instantanes', 'index.jsonl'), JSON.stringify({ at: new Date().toISOString(), id: `accord-Q${ctx.id}`, chemin: full, existait: true, copie }) + '\n'); } }
    catch (e) { return { ok: false, info: `copie de sécurité impossible (${e.message}) : rien n'est écrit` }; }
    mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, String(b.contenu ?? ''), 'utf8');
    return { ok: true, info: `fichier écrit : ${rel} (copie de l'ancien gardée)` };
  },
  async classement(b) { ecrireClassement(b.role, b.chaine); return { ok: true, info: `classement « ${b.role} » : ${(b.chaine || []).join(' → ')}` }; },
  async executer_code(b, ctx) {
    const rel = relative(abs(conf.dossier_projets || 'data/projets'), contexte.projectDir(ctx.project_id));
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return { ok: false, info: 'ce projet n’est pas dans le dossier des projets' };
    const o = gardeBac(ctx.project_id, ctx.thread_id, String(b.commande || ''));
    if (o.permissionDecision === 'deny') return { ok: false, info: String(o.permissionDecisionReason || 'refusé par le garde') };
    // Carte « Exécution pour ce fil » validée (server/execution-fil.mjs) : le fil passe en Exécution.
    if (b.elever_fil) eleverFil(db, ctx.thread_id);
    const r = await executerBac(ctx.project_id, ctx.thread_id, b, rel, { executeur: b.executeur || null, besoins: Array.isArray(b.besoins) ? b.besoins : [], proprio: ctx.proprio || 'proprio' });
    const s = r.sortie || {};
    return { ok: r.status < 400 && !s.error && (s.code == null || s.code === 0), info: s.error || `commande terminée${s.code != null ? ` (code ${s.code})` : ''}`, sortie: JSON.stringify(s).slice(0, 8000) };
  },
  async executer_sur_pc(b, ctx) {
    // pris: false = le PC n'a certainement pas pris la commande (pc-en-attente peut alors la remettre en attente).
    if (!existsSync(PC.fichier)) return { ok: false, pris: false, info: 'aucun PC associé' };
    // Point C : carte validée PC éteint, demandée avec si_pc_absent:'attendre' → gardée et rejouée au retour du PC (sans nouvelle carte).
    if (Date.now() - PC.vu > 20000 && demandeAttentePC(b) && PC.attente) { const r = PC.attente.mettreEnAttente({ proprio: ctx.proprio, from: ctx.project_id, th: ctx.thread_id, action: 'executer_sur_pc', args: b, voie: 'executeur', ctx: { id: ctx.id ?? null } }); return { ok: true, en_attente_pc: true, info: r.info }; }
    if (Date.now() - PC.vu > 20000) return { ok: false, pris: false, info: 'le PC est éteint ou l’appli Jacquard y est fermée : rien n’a été lancé' };
    const id = db.raw.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(ctx.proprio, ctx.project_id, ctx.thread_id, b.commande, b.dossier, new Date().toISOString()).lastInsertRowid;
    if (b.titre) try { db.raw.prepare(`UPDATE pc_travaux SET titre = ? WHERE id = ?`).run(String(b.titre).slice(0, 120), id); } catch {}
    const fin = Date.now() + 10 * 60e3;
    while (Date.now() < fin) {
      const t = db.raw.prepare(`SELECT statut, sortie, code FROM pc_travaux WHERE id = ?`).get(id);
      if (t.statut === 'fini') return { ok: t.code === 0 || t.code == null, info: `terminé sur le PC (code ${t.code ?? '?'})`, sortie: t.sortie };
      if (t.statut === 'refuse') return { ok: false, info: 'refusé par le garde du PC : change de méthode (pas la même commande retouchée)', sortie: t.sortie };
      await new Promise(r => setTimeout(r, 1000));
    }
    // Jamais pris (resté « pret ») : retiré avant que le PC ne le prenne → pris: false ; sinon le PC a pu le faire.
    const jamaisPris = db.raw.prepare(`UPDATE pc_travaux SET statut = 'expire' WHERE id = ? AND statut = 'pret'`).run(id).changes > 0;
    if (!jamaisPris) db.raw.prepare(`UPDATE pc_travaux SET statut = 'expire' WHERE id = ? AND statut = 'en_cours'`).run(id);
    return { ok: false, pris: !jamaisPris, info: jamaisPris ? 'pas de résultat du PC en 10 minutes : la commande n’a pas été prise (rien n’a été lancé)' : 'pas de résultat du PC en 10 minutes' };
  },
});
// Modifs d'un fil de code (server/modifs-fil.mjs, idée T3 Code) : diff, commit local sur clic, PR par la carte d'accord.
const modifsFil = createModifsFil({ db, root: ROOT, chantiers: runner.chantiers, projectDir: id => contexte.projectDir(id), reglages: () => ({ ...(conf.pr || {}), ...(LOCAL.pr || {}) }) });
// Ouvrir la PR : seulement après le clic de l’utilisateur sur la carte (accords.repondre → executer). Contenu figé, revérifié.
EXECUTEURS.ouvrir_pr = async b => modifsFil.executerPR(b);
// Historique Git de chaque projet (07/12, server/historique-projets.mjs) : un dépôt par projet à côté du dossier des projets,
// un commit regroupé après les tours d'agent, poussé sur Forgejo (privé, sauf projet sensible) ; onglet « Historique ».
const historiqueProjets = createHistoriqueProjets({ db, projectDir: id => contexte.projectDir(id),
  dossier: conf.historique_projets?.dossier ? abs(conf.historique_projets.dossier) : join(dirname(abs(conf.dossier_projets || 'data/projets')), 'historique-projets'),
  reglages: () => ({ ...(conf.historique_projets || {}), ...(LOCAL.historique_projets || {}), forgejo: { ...(conf.historique_projets?.forgejo || {}), ...(LOCAL.historique_projets?.forgejo || {}) } }),
  journal: (pid, ligne) => { try { contexte.journal(pid, ligne); } catch {} }, emit: e => runner.emit(e), delaiMs: Number(process.env.JACQUARD_HISTORIQUE_DELAI_MS || 15000) });
runner.bus.on('ev', ev => { if (ev?.type === 'message' && ev.message?.role === 'assistant' && ev.project_id) { try { historiqueProjets.signaler(ev.project_id, { fil: ev.thread_id }); } catch (e) { console.error('historique projet', e.message); } } });
// Range un projet (gerer_projet) : utilisé tout de suite (Turbo, ou accord déjà donné) et par l'accord différé.
function appliquerProjet(cible, b, { from, th }) {
  const action = String(b.action || ''), nom = String(b.nom || '').replace(/\s+/g, ' ').trim();
  if (!['archiver', 'desarchiver', 'deplacer', 'renommer', 'supprimer'].includes(action)) return { ok: false, info: 'action inconnue' };
  if (action === 'deplacer') {
    const sous = db.getProject(b.sous || 'jacquard');
    if (!sous || ownerOf(sous.id) !== ownerOf(cible.id)) return { ok: false, info: 'projet de destination inconnu' };
    if (sous.id === cible.id || db.ancestors(sous.id).some(a => a.id === cible.id)) return { ok: false, info: 'impossible : ce serait le mettre dans lui-même' };
  }
  if (action === 'renommer' && (!nom || nom.length > 120)) return { ok: false, info: 'nouveau nom manquant ou trop long' };
  const phrase = action === 'renommer' ? `Renommer « ${cible.name} » en « ${nom} » (id ${cible.id} inchangé)` : action === 'deplacer' ? `Déplacer « ${cible.name} » sous « ${db.getProject(b.sous || 'jacquard').name} »` : action === 'supprimer' ? `Supprimer le projet « ${cible.name} » (mis à la corbeille, récupérable)` : `${action === 'archiver' ? 'Archiver' : 'Désarchiver'} le projet « ${cible.name} »`;
  if (action === 'archiver' || action === 'desarchiver') db.updateProject(cible.id, { archive: action === 'archiver' ? 1 : 0 });
  if (action === 'deplacer') db.updateProject(cible.id, { parent_id: b.sous || 'jacquard' });
  if (action === 'renommer') db.updateProject(cible.id, { name: nom });
  if (action === 'supprimer') {
    // Rien n'est effacé : le dossier va à la corbeille, le projet et ses sous-projets sont archivés et marqués.
    const corb = join(abs(conf.dossier_projets || 'data/projets'), '_corbeille'); mkdirSync(corb, { recursive: true });
    const dir = contexte.projectDir(cible.id);
    const horodatage = new Date().toISOString().slice(0, 19).replace(/[:]/g, '-');
    if (dir.startsWith(abs(conf.dossier_projets || 'data/projets'))) try { renameSync(dir, join(corb, `${cible.id}-${horodatage}`)); } catch {}
    for (const p of [cible, ...db.raw.prepare('SELECT * FROM projects').all().filter(x => x.id !== cible.id && db.ancestors(x.id).some(a => a.id === cible.id))]) db.updateProject(p.id, { archive: 1, name: p.name.startsWith('🗑') ? p.name : `🗑 ${p.name}` });
  }
  runner.emit({ type: 'project', project: db.getProject(cible.id) });
  runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: phrase });
  return { ok: true, info: phrase };
}
// Réveils programmés : « rappelle-moi demain 8 h », ou une action à relancer plus tard. À l'heure dite, Jacquard écrit
// dans le fil d'origine (notification sur le téléphone) et, si une consigne est donnée, reprend le travail lui-même.
initReveils(db);
demarrerRecurrents({ db, runner, actif: () => instance.actif('routines') }); // tâches récurrentes : échéances vérifiées chaque minute
setInterval(() => {
  if (!instance.actif('routines')) return; // instance importée : rien ne se déclenche tant que l’utilisateur n'a pas activé
  try { verifierReveils({ db, runner, notifier, titreFil, lienFil }); } catch (e) { console.error('rappels', e.message); }
}, 30000).unref?.();
// Bac à sable : lance une commande déjà passée par le garde (et, si besoin, accordée par l’utilisateur). Copie du projet avant.
function gardeBac(from, th, cmd) {
  // 08/12 (cartes Q261, Q272, Q273 : « écrit hors de tes dossiers (« / ») » sur un script python du projet) : le bac à
  // sable est d'abord jugé comme une commande Bash de l'agent dans son projet (le même script lancé par l'agent passait
  // sans carte). Seulement si ce jugement n'est pas « libre », on garde l'ancien jugement « patron » (doute → carte,
  // jamais un refus sec de plus qu'avant).
  const juger = mode => {
    const g = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: contexte.projectDir(from), session_id: null }), encoding: 'utf8', timeout: 60000,
      env: { ...process.env, JACQUARD_DIRS: contexte.projectDir(from), JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: mode ? GARDE_REFUS : '', JACQUARD_SHELL: 'large', JACQUARD_MODE: mode, JACQUARD_PERMISSIONS: 'demander', JACQUARD_FIL: th || '', JACQUARD_PROJET: from, JACQUARD_ALLOW: '' } });
    let o = {}; try { o = JSON.parse(g.stdout || '{}').hookSpecificOutput || {}; } catch {}
    if (g.error) o = { permissionDecision: 'deny', permissionDecisionReason: `garde injoignable (${g.error.message})` };
    return o;
  };
  const agent = juger('');
  // Le bac monte TOUS les projets : un chemin absolu ou « ../ » (commande ou script lancé) garde le jugement d'avant.
  if ((!agent.permissionDecision || agent.permissionDecision === 'allow') && !viseAilleurs(cmd, contexte.projectDir(from))) return agent;
  return juger('patron');
}
async function executerBac(from, th, b, rel, { executeur = null, besoins = [], proprio = 'proprio' } = {}) {
  runner.logActivity({ project_id: from, thread_id: th, agent: executeur || 'bac à sable', texte: `Exécute : ${String(b.commande).slice(0, 120)}` });
  // Copie de sécurité du projet avant la commande : ce qu'elle supprime ou modifie (même par un script) reste
  // récupérable dans data/corbeille/executer/ (banc E05 du 25/11 : rm -r accepté effaçait pour de bon).
  let snap = null; try { snap = corbeille.avant(contexte.projectDir(from), from); } catch {}
  try {
    // Seulement l'exécutant montré à l’utilisateur (pas de repli silencieux vers un autre endroit).
    const autres = executeur ? executeurs.liste().map(x => x.id).filter(x => x !== executeur) : [];
    const r = await executeurs.executer({ projet: rel.split(/[/]/).join('/'), dossier: b.dossier || '.', commande: String(b.commande), delai_s: b.delai_s, proprio, project_id: from, thread_id: th }, { besoins, exclure: autres, repli: false });
    if (r.statut !== 'fini') { try { if (snap) corbeille.apres(snap); } catch {} return { status: 502, sortie: { error: `${executeur || r.executeur || 'exécutant'} : ${r.erreur || r.statut}`, executeur: r.executeur } }; }
    const sortie = { executeur: r.executeur, code: r.code, signal: r.signal, duree_ms: r.duree_ms, sortie: r.sortie, erreurs: r.erreurs, hors_delai: r.hors_delai };
    let cb = null; try { cb = snap && corbeille.apres(snap); } catch {}
    if (cb?.dossier) {
      const dossierRel = relative(ROOT, cb.dossier).split(/[\/]/).join('/');
      const resume = cb.fichiers.slice(0, 20).map(x => `${x.fichier} (${x.etat})`).join(', ');
      journalGarde.noter({ fil: th, projet: from, outil: 'executer_code', cible: String(b.commande).slice(0, 300), decision: 'corbeille', regle: `${cb.nb} fichier(s) supprimé(s) ou modifié(s), copie gardée : ${resume}`, detail: { dossier: dossierRel } });
      runner.logActivity({ project_id: from, thread_id: th, agent: 'bac à sable', texte: `${cb.nb} fichier(s) supprimé(s) ou modifié(s) : copie dans la corbeille`, detail: { dossier: dossierRel, fichiers: cb.fichiers.slice(0, 50) }, niveau: 'alerte' });
      sortie.corbeille = { dossier: dossierRel, fichiers: cb.fichiers.slice(0, 50), info: 'les fichiers supprimés ou modifiés par la commande sont gardés ici, récupérables' };
    }
    if (snap?.incomplet) sortie.corbeille_incomplete = 'projet trop gros : copie de sécurité partielle avant la commande';
    return { status: 200, sortie };
  } catch (e) { try { if (snap) corbeille.apres(snap); } catch {} return { status: 502, sortie: { error: `exécutant injoignable : ${e.message}` } }; }
}
// Demandes d'autorisation en attente (Jacquard patron) : id -> { ..., resolve }.
const permissions = new Map();
// Le garde note pourquoi il demande (raisons, suppression) dans garde-demandes.jsonl (journaux_garde), avec l'id de l'appel d'outil.
function lireDemandeGarde(toolUseId) {
  if (!toolUseId) return null;
  try {
    const lignes = readFileSync(GARDE_DEMANDES, 'utf8').trim().split('\n').slice(-200).reverse();
    for (const l of lignes) { try { const j = JSON.parse(l); if (j.tool_use_id === toolUseId) return j; } catch {} }
  } catch {}
  return null;
}

// Modules optionnels (écrits à part) : transcription et quotas.
const optional = async f => (existsSync(join(ROOT, 'server', f)) ? import(pathToFileURL(join(ROOT, 'server', f)).href).catch(e => { console.error(f, e); return null; }) : null);
const transcribeMod = await optional('transcribe.mjs');
transcribeMod?.definirDossierLexique?.(RACINES.find(r => /^suivi$/i.test(r.nom))?.reel); // lexique personnel de la dictée
const quotaMod = bancCodeIsole ? null : await optional('quota.mjs');
// Au démarrage, on recharge la dernière mesure connue de chaque fournisseur.
for (const prov of ['claude', 'antigravity']) { const snap = db.lastQuotaSnapshot(prov); if (snap) try { quotaMod?.notePlanEvent?.(prov, snap); } catch {} }
// Chaque événement de quota vu pendant un tour (ex. rate_limit_event de Claude) met à jour le module quota.
// Tour en cours, gardé côté serveur : après un rechargement de la page, l'interface retrouve le texte et les étapes.
const enCours = new Map();
runner.bus.on('ev', ev => {
  const L = ev.thread_id && enCours.get(ev.thread_id);
  if (ev.type === 'stream_start') enCours.set(ev.thread_id, { provider: ev.provider, model: ev.model, text: '', thinking: '', tools: [] });
  else if (ev.type === 'delta' && L) L.text += ev.text;
  else if (ev.type === 'thinking' && L) L.thinking = (L.thinking + ev.text).slice(-4000);
  else if (ev.type === 'tool' && L) L.tools.push({ ...ev.tool, input: undefined });
  else if (ev.type === 'tool_result' && L) { const t = L.tools.find(x => x.id === ev.id); if (t) { t.error = ev.error; t.result = ev.text; } }
  else if (ev.type === 'fallback' && L) L.text = '';
  else if ((ev.type === 'busy' && !ev.busy) || (ev.type === 'message' && ev.message?.role === 'assistant')) enCours.delete(ev.thread_id);
});
runner.bus.on('ev', ev => {
  if (ev.type !== 'quota') return;
  try { quotaMod?.notePlanEvent?.(ev.provider, ev.data); db.addQuotaSnapshot(ev.provider, ev.data); } catch {}
  // Jamais de dépassement payant : si l'abonnement passe en « crédits d'usage », on arrête ce fournisseur (audit global B6).
  const info = ev.data?.rate_limit_info || ev.data || {};
  if (info.isUsingOverage === true) {
    const fin = info.resetsAt ? info.resetsAt * 1000 : Date.now() + 5 * 3600e3;
    runner.bloquerFournisseur(ev.provider, fin, 'dépassement payant de l\'abonnement détecté (crédits d\'usage) — Jacquard arrête ce fournisseur jusqu\'à la remise à zéro');
  }
});

// État des fournisseurs, mis en cache (voir /api/providers).
const etatsFournisseurs = new Map();
function etatFournisseur(f, { autostart = false, attenteMax = 1500, forcer = false } = {}) {
  const cle = f.compteCodex ? f.id + ':' + f.compteCodex : f.id;
  const c = etatsFournisseurs.get(cle);
  // Un POST rejoint la sonde en cours. Après une actualisation forcée, garder son résultat 10 s.
  if (forcer && !c?.enCours && Date.now() < c?.prochainForcage) return Promise.resolve(c.val);
  const rafraichir = () => {
    if (c?.enCours) return c.enCours;
    const enCours = Promise.resolve().then(() => f.status({ autostart, rafraichir: forcer })).catch(e => ({ ok: false, detail: e.message, models: [] }))
      .then(val => {
        if (etatsFournisseurs.get(cle)?.enCours === enCours) {
          const at = Date.now();
          etatsFournisseurs.set(cle, { at, val, prochainForcage: forcer ? at + 10000 : c?.prochainForcage });
        }
        return val;
      });
    etatsFournisseurs.set(cle, { ...(c || {}), enCours });
    return enCours;
  };
  if (c?.val && !autostart && !forcer) { if (Date.now() - c.at > 30e3) rafraichir(); return Promise.resolve(c.val); }
  const p = rafraichir();
  return Promise.race([p, new Promise(r => setTimeout(() => r({ ok: false, detail: 'vérification en cours…', models: f.modeles || (f.modele_defaut ? [f.modele_defaut] : []), en_cours: true }), autostart ? 20000 : attenteMax).unref?.())]);
}

// Allocation d'un agent lancé (26/11) : en % de la semaine de Claude (converti en équivalent API) ou en tokens ; par défaut,
// la valeur des règles. Une cible que l'agent voit dans son contexte, jamais un arrêt imposé par le harnais.
const arrondiPct = p => (p == null ? null : Math.round(p * 1000) / 1000);
function allocationDemandee(b, th, type, seulementDemandee = false) {
  const pct = b.allocation_pct != null && Number(b.allocation_pct) > 0 ? Number(b.allocation_pct) : null;
  const tokens = b.allocation_tokens != null && Number(b.allocation_tokens) > 0 ? Math.round(Number(b.allocation_tokens)) : b.budget_tokens != null ? Number(b.budget_tokens) : null;
  const usd = pct != null ? +(runner.partQuota.usdDePart(pct) ?? 0).toFixed(4) || null : b.budget_usd != null ? Number(b.budget_usd) : null;
  if (usd != null || tokens != null || seulementDemandee) return { usd, tokens };
  const d = getRegles().moteur?.budgets?.[type] || {};
  return { usd: d.usd ?? null, tokens: d.tokens ?? null };
}
function decrireAllocation(lim) {
  if (!lim || (lim.usd == null && lim.tokens == null)) return 'aucune allocation';
  const p = lim.usd != null ? runner.partQuota.part(lim.usd) : null;
  return [p != null ? `≈ ${arrondiPct(p)} % de la semaine Claude` : null, lim.tokens != null ? `${lim.tokens} tokens` : null].filter(Boolean).join(' ou ');
}

// Quotas des abonnements pour le routeur (A11) : relus toutes les 2 minutes et après chaque événement de quota.
function garderQuotas(fournisseurs, quotas) {
  const compte = fournisseurs.find(f => f.type === 'codex-cli')?.compteCodex;
  if (compte && compte !== profilsCodex.actif().id) return;
  runner.majQuotas(quotas.filter(q => q.provider));
}
const rafraichirQuotas = () => {
  // Le comparatif n'autorise que ses tours consommant un permis explicite.
  // Un événement quota du tour ne doit pas déclencher une sonde CLI de fond.
  if (bancCodeIsole) return null;
  if (!quotaMod?.lireQuotas) return null;
  const fournisseurs = getProviders().list;
  return quotaMod.lireQuotas({ db, fournisseurs }).then(q => garderQuotas(fournisseurs, q)).catch(() => {});
};
if (!process.env.JACQUARD_TEST_DIR) { setTimeout(rafraichirQuotas, 5000); setInterval(rafraichirQuotas, 120000).unref?.(); }
let quotaT = null;
runner.bus.on('ev', ev => { if (ev.type === 'quota') { clearTimeout(quotaT); quotaT = setTimeout(rafraichirQuotas, 1000); } });

const securite = createSecurite({
  port: PORT, hotes: (conf.hotes_autorises || []).map(h => String(h).toLowerCase()), db,
  // Confiance « locale » par la seule adresse 127.0.0.1 : sur le PC seulement ; sur le NAS / en conteneur, jeton interne exigé.
  confianceBoucle: confianceBoucleAutorisee({ conteneur: enConteneur(), machine: LOCAL.machine || process.env.JACQUARD_MACHINE || null, test: !!process.env.JACQUARD_TEST_DIR, env: process.env }),
  // Nouveau compte : sa propre racine « Jacquard ». Le tout premier compte (L’utilisateur) reprend la racine existante et ses projets.
  onNewUser: u => {
    if (u.id === 'proprio') { db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE owner_id IS NULL`).run(); return 'jacquard'; }
    const p = db.createProject({ id: `jacquard-${u.id}`, name: 'Jacquard', parent_id: null, kind: 'racine', but: `Assistant personnel de ${u.nom}.`, owner_id: u.id });
    contexte.projectDir(p.id); db.coordinatorThread(p.id);
    return p.id;
  },
});
if (securite.modeLocal === 'jeton') console.log('Confiance « PC » : jeton interne exigé (NAS / conteneur) ; 127.0.0.1 seul ne suffit pas');
let promo = createPromotion({ maj, reprendreTacheInterrompue: true, root: ROOT, dataDir: abs('data'), dbPath: abs(conf.base || 'data/jacquard.db'), port: PORT, emit: runner.emit, journal: t => { try { contexte.journal('jacquard', t); } catch {} }, verifierPhrase: (u, ph) => securite.verifierPhrase(u, ph), redemarrer: id => redemarrerPlusTard(id) });
// Déploiement par l'agent sur l'accord écrit de l’utilisateur (« ok next » dans un fil de Jacquard — évolution, règle du 29/11) :
// réglages lus dans le config/protege.yaml EN SERVICE (noyau), accord lié au commit de next du moment.
const accordsDeploiement = createAccordsDeploiement({ dir: maj.dir, reglages: () => reglagesAccord(maj.tryGit(['show', 'HEAD:config/protege.yaml'])), nextHead: () => maj.commitDe('next') });
// Circuit d'accord : les agents PROPOSENT un envoi, l’utilisateur décide. Aucun agent n'a d'outil d'envoi.
db.raw.exec(`CREATE TABLE IF NOT EXISTS envois (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, thread_id TEXT, canal TEXT NOT NULL,
  destinataires TEXT NOT NULL, cc TEXT, objet TEXT, texte TEXT NOT NULL, raison TEXT, statut TEXT NOT NULL DEFAULT 'en_attente', resultat TEXT, created_at TEXT NOT NULL, decided_at TEXT)`);
// Colonnes ajoutées : compte d'envoi (perso / pro) et pièces jointes (chemins dans le dossier du projet).
for (const [c, d] of [['compte', 'TEXT'], ['pieces_jointes', "TEXT NOT NULL DEFAULT '[]'"], ['modifie', 'INTEGER NOT NULL DEFAULT 0'], ['suggestions', "TEXT NOT NULL DEFAULT '[]'"], ['reponse_a', 'TEXT'], ['empreinte', 'TEXT']]) { try { db.raw.exec(`ALTER TABLE envois ADD COLUMN ${c} ${d}`); } catch {} }
const gmail = (() => {
  // Tests : faux serveur Google (JACQUARD_TEST_GOOGLE = son adresse), jamais en service.
  const fg = process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_TEST_GOOGLE;
  // Tests : JACQUARD_TEST_DECALAGE_H avance l'horloge des échéances de jetons (dates simulées), jamais en service.
  const decalage = process.env.JACQUARD_TEST_DIR ? Number(process.env.JACQUARD_TEST_DECALAGE_H || 0) * 36e5 : 0;
  const g = createGmail({ dossier: process.env.JACQUARD_GMAIL_DIR || conf.dossier_gmail || undefined, maintenant: () => Date.now() + decalage,
    bases: fg ? { auth: `${fg}/auth`, token: `${fg}/token`, gmail: `${fg}/gmail/v1/users/me`, agenda: `${fg}/calendar/v3`, drive: `${fg}/drive/v3`, upload: `${fg}/upload/drive/v3`, tasks: `${fg}/tasks/v1`, people: `${fg}/people/v1`, youtube: `${fg}/youtube/v3`, sheets: `${fg}/sheets/v4`, docs: `${fg}/docs/v1` } : {} });
  // Instance importée : messagerie coupée tant que l’utilisateur ne l'a pas activée (seul l'état reste lisible).
  return new Proxy(g, { get: (o, k) => (typeof o[k] === 'function' && k !== 'etat' && !instance.actif('messagerie')) ? () => { throw new Error('messagerie désactivée sur cette instance (importée) : Réglages › Instance'); } : o[k] });
})();
// Comptes Google : identifiants libres (registre de server/gmail.mjs), plus de « perso / pro » codés en dur.
const compteParDefaut = () => { try { return gmail.parDefaut(); } catch { return null; } };
const compteExiste = c => { try { return gmail.comptes().includes(c); } catch { return false; } };
const listeComptes = () => { try { return gmail.comptes().join(', ') || 'aucun'; } catch { return 'aucun'; } };
// Messagerie unifiée (lot 5, server/messagerie-routes.mjs) : lecture perso + pro, réponses = brouillons à valider (aucun envoi).
const routesArchivesConv = createRoutesArchivesConv({ conf, ROOT, abs, journalGarde, json });
const routesImages = createRoutesImages({ images, referencesImages, json, readBody, copieLocalePermise: image => {
  const chemin = image.project_id ? db.ancestors(image.project_id) : [];
  if (!chemin.length || chemin.some(p => p.sensible || p.archive)) return false;
  if (!image.thread_id) return true;
  const fil = db.getThread(image.thread_id);
  return !!fil && !fil.archive && fil.project_id === image.project_id && !db.filDeLigneePrivee(fil);
} });
const vignettes = createVignettes({ dataDir: process.env.JACQUARD_TEST_DIR || abs('data') });
const citations = createVerificateurLiens({ dataDir: process.env.JACQUARD_TEST_DIR || abs('data') });
// Brouillon de gros projets (01/12, server/brouillon.mjs) : brouillon.md dans le dossier du fil, panneau de droite, outil « brouillon ».
const brouillon = createBrouillon({ db, contexte, emit: e => runner.emit(e), planFil: runner.planFil, root: ROOT });
const routesMessagerie = createRoutesMessagerie({ gmail, comptes: () => gmail.comptes(), db, owns: (u, p) => owns(u, p), emit: e => runner.emit(e), readBody: r => readBody(r), json: (r, c, o) => json(r, c, o), audit: (r, x) => securite.audit(r, x), journal: (p, t) => contexte.journal(p, t), noterEmpreinte: id => noterEmpreinteEnvoi(id) });
// Messagerie unifiée multi-réseaux (30/11, server/messages-routes.mjs) : WhatsApp, Discord, Telegram… par imports d'export,
// Gmail synchronisé ; une seule boîte, réponses = cartes à valider, tâches automatiques qui ne font que lire et résumer.
const routesBoite = createRoutesBoite({ dossierArchive: BOITE.archive, fichierIndex: BOITE.index, dossierCles: BOITE.cles, gmail, comptesGmail: () => { try { return gmail.comptes(); } catch { return []; } },
  adressesGmail: () => { try { return gmail.etat().comptes.map(c => c.adresse).filter(Boolean); } catch { return []; } }, db, owns: (u, p) => owns(u, p), emit: e => runner.emit(e), readBody: r => readBody(r), json: (r, c, o) => json(r, c, o),
  audit: (r, x) => securite.audit(r, x), journal: (p, t) => contexte.journal(p, t), dossierProjet: pid => contexte.projectDir(pid), noterEmpreinte: id => noterEmpreinteEnvoi(id), prive: () => confPrive(ROOT), niveaux: () => LOCAL.messagerie?.niveaux || {}, mesNoms: () => (Array.isArray(LOCAL.messagerie?.moi) ? LOCAL.messagerie.moi.map(String) : []),
  // v2 (06/12) : noms des comptes Gmail pour la colonne Comptes ; petit modèle SANS outil pour « Suggérer une réponse »
  // (seulement sur une conversation que l’utilisateur a autorisée, server/messages-acces-ia.mjs).
  infosGmail: () => { try { return gmail.etat().comptes.map(c => ({ id: c.compte, nom: c.nom, adresse: c.adresse || null, connecte: !!c.connecte })); } catch { return []; } },
  appelerModele: o => createAppelPetitModele({ db, getProviders, resolveChain: (...a) => runner.resolveChain(...a) })(o),
  notifier: n => notifier('proprio', n), silencieux: () => { try { return push.silence('proprio').actif; } catch { return false; } }, discordActif: () => (LOCAL.discord?.actif ?? conf.discord?.actif) === true, discordBot: () => { try { const f = join(BOITE.cles, 'discord-bot.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; } } });
const gmailAgent = routesBoite.pourAgent(gmail);
// Annuaire des personnes (#60, server/annuaire.mjs) : fiches tirées de la boîte, rangées dans son index (NAS, refusé aux agents).
const routesPersonnes = createRoutesPersonnes({ boite: () => routesBoite.boite(), json: (r, c, o) => json(r, c, o), readBody: r => readBody(r), audit: (r, x) => securite.audit(r, x) });
// Tables de jacquard.db en lecture seule pour #/base (#105, server/base-tables.mjs) : connexion readOnly à part, colonnes sensibles masquées.
const routesBaseTables = createRoutesBaseTables({ chemin: abs(conf.base || 'data/jacquard.db'), json: (r, c, o) => json(r, c, o) });
// Candidatures (#125, server/candidatures.mjs) : Suivi/candidatures (N2) ; relances proposées dans « En attente », jamais d'envoi.
const candidatures = createCandidatures({ dossier: () => conf.suivi ? join(abs(conf.suivi), 'candidatures') : join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'candidatures'), reglages: () => ({ ...(conf.candidatures || {}), ...(LOCAL.candidatures || {}) }), attente });
const routesCandidatures = createRoutesCandidatures({ store: () => candidatures, json: (r, c, o) => json(r, c, o), readBody: r => readBody(r), audit: (r, x) => securite.audit(r, x) });
if (!process.env.JACQUARD_TEST_DIR) setInterval(() => { if (instance.actif('routines')) try { candidatures.verifierRelances(); } catch (e) { console.error('candidatures : relances', e.message); } }, 3600e3).unref?.();
// Tâches automatiques de la messagerie (résumé du soir, rappels) : lire / résumer seulement, toutes les 5 minutes.
if (!process.env.JACQUARD_TEST_DIR) setInterval(() => { if (instance.actif('routines') && existsSync(BOITE.index)) try { routesBoite.tourner(); } catch (e) { console.error('messagerie : tâches', e.message); } }, 5 * 60e3).unref?.();
// Messagerie lot 2 : Instagram + comptes mail IMAP relus toutes les 10 min (lecture seule) ; bot Discord en passerelle.
if (!process.env.JACQUARD_TEST_DIR) {
  setInterval(() => { if (instance.actif('routines')) routesBoite.synchroConnecteurs().catch(e => console.error('messagerie : connecteurs', e.message)); }, 10 * 60e3).unref?.();
  setTimeout(() => { if (instance.actif('routines')) try { routesBoite.demarrerDiscord(); } catch (e) { console.error('messagerie : bot Discord', e.message); } }, 15e3).unref?.();
}
// Compte Google manquant, expiré ou sans la bonne autorisation (29/11) : au lieu de disparaître en silence, l'agent reçoit
// un message clair et l’utilisateur UNE carte dans « En attente de toi » (même titre = même carte, quel que soit le fil).
// Elle se coche toute seule quand le compte est (re)connecté.
const TITRES_GOOGLE = {
  client_absent: () => 'Créer le client Google de Jacquard (une seule fois)',
  non_connecte: c => `Connecter le compte Google « ${c} » à Jacquard`,
  expire: c => `Reconnecter le compte Google « ${c} » (autorisation expirée)`,
  portee: (c, service = null, niveau = 'lecture') => `Reconnecter le compte Google « ${c} » pour autoriser ${service && SERVICES_GOOGLE[service] ? `${SERVICES_GOOGLE[service].nom}${niveau === 'ecriture' ? ' (écriture)' : ''}` : 'l’agenda'}`,
  aucun_compte: () => 'Ajouter un compte Google à Jacquard',
};
function carteGoogle(err, { from, th, proprio, compte }) {
  const c = err.compte || compte;
  // carte_serveur (08/12) : LA carte de reconnexion, déposée par Jacquard ; seules les demandes d'agent d'accès Google sont refusées.
  return attente.deposer({ proprio: proprio || 'proprio', from, th, type: 'geste', carte_serveur: true, titre: TITRES_GOOGLE[err.code](c, err.service, err.niveau), lien: '#/reglages/messagerie',
    detail: err.code === 'client_absent'
      ? 'Une seule fois, dans la console Google Cloud : projet, écran de consentement, client OAuth « Application Web » avec l’adresse de retour de Jacquard. Étapes exactes : docs/connecter-google-2026-11-29.md. Puis Réglages › Messagerie › Choisir le fichier JSON.'
      : err.code === 'aucun_compte' ? 'Réglages › Connecteurs › Comptes Google › Ajouter un compte : donne-lui un nom, Google s’ouvre, tu choisis le compte, tu acceptes. Une minute.'
      : err.code === 'expire' ? CONSEIL_GOOGLE
      : err.code === 'portee' ? `Réglages › Connecteurs › Comptes Google › compte ${c} › ${SERVICES_GOOGLE[err.service]?.nom || 'Agenda'} : « Autoriser ${err.niveau === 'ecriture' ? 'les propositions d’écriture' : 'la lecture'} ». Google s’ouvre, tu acceptes. Les droits déjà donnés restent.`
      : `Réglages › Connecteurs › Comptes Google › Connecter (compte ${c}) : Google s’ouvre, tu choisis le compte, tu acceptes. Une minute.` });
}
function reponseGoogle(res, err, ctx) {
  if (!(err instanceof ErreurGoogle) || !TITRES_GOOGLE[err.code]) return json(res, 400, { error: err.message });
  const d = carteGoogle(err, ctx);
  return json(res, 409, { google: err.code, ...(err.service ? { service: err.service, niveau: err.niveau } : {}), demande: d.numero || null,
    error: `${err.message}. ${d.numero ? `L’utilisateur a une carte pour régler ça (${d.numero}${d.deja ? ', déjà déposée' : ''}) ; une ligne suffit dans ta réponse. ` : ''}N'essaie pas un autre moyen (navigateur, autre connecteur, autre compte) : continue sans, ou termine en le signalant.` });
}
function fermerCartesGoogle(compte) {
  // Cartes « autoriser … » : fermées seulement si le droit est maintenant accordé (une reconnexion pour Drive ne ferme pas YouTube).
  let cpt = null; try { cpt = gmail.etat().comptes.find(c => c.compte === compte); } catch {}
  const titres = [TITRES_GOOGLE.client_absent(), TITRES_GOOGLE.aucun_compte(), ...['non_connecte', 'expire'].map(k => TITRES_GOOGLE[k](compte)), ...(cpt?.agenda ? [TITRES_GOOGLE.portee(compte)] : []),
    ...Object.entries(cpt?.services || {}).flatMap(([sv, n]) => ['lecture', 'ecriture'].filter(x => n[x]).map(x => TITRES_GOOGLE.portee(compte, sv, x)))];
  for (const d of db.raw.prepare(`SELECT id, titre FROM demandes WHERE statut = 'ouverte'`).all()) if (titres.includes(d.titre) || d.titre.startsWith(`Reconnecter le compte Google « ${compte} » avant `)) { try { attente.cocher(d.id, { par: 'auto', info: `compte Google « ${compte} » connecté` }); } catch {} }
}
// Client Google en mode Test : jetons valables 7 jours. 24 h avant l'échéance, UNE carte « Reconnecter avant le … » (date et
// heure) dans « En attente de toi » ; échéance passée : la carte « autorisation expirée ». Contrôle au démarrage puis toutes
// les heures ; les cartes se cochent à la reconnexion (fermerCartesGoogle).
// #107 : une seule entrée (et une seule notification) PAR JETON, même si l’utilisateur l'efface (server/echeances-google.mjs).
function verifierEcheancesGoogle() {
  let et; try { et = gmail.etat(); } catch { return; }
  try { actualiserCartesGoogle(et.comptes, db.raw, id => attente.cocher(id, { par: 'auto', info: 'Limite de 7 jours levée' })); }
  catch (e) { console.error('Cartes Google', e.message); }
  deposerEcheances(et.comptes, { deposer: s => attente.deposer(s), titreExpire: TITRES_GOOGLE.expire });
}
setTimeout(verifierEcheancesGoogle, process.env.JACQUARD_TEST_DIR ? 3000 : 60e3).unref?.();
setInterval(verifierEcheancesGoogle, 3600e3).unref?.();
// Adresse de retour OAuth : celle par laquelle l’utilisateur ouvre Jacquard (https://<nas>.ts.net:8444/oauth/google), ou réglage
// google.adresse_retour (jacquard.yaml / local.yaml) s'il faut la fixer.
function retourGoogle(req) {
  const fixe = conf.google?.adresse_retour || LOCAL.google?.adresse_retour;
  if (fixe) return String(fixe);
  const hote = String(req.headers.host || '').toLowerCase();
  const proto = /\.ts\.net(:\d+)?$/.test(hote) ? 'https' : (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (req.socket?.encrypted ? 'https' : 'http'));
  return `${proto}://${hote}${RETOUR_GOOGLE}`;
}
// ---------- Drive, Tâches, Contacts, YouTube (lot 5, server/google-apis.mjs) ----------
// Lecture : outils des agents (droit « lecture » du service accordé au compte + connecteur du projet s'il existe au catalogue).
// ÉCRITURE : proposer_google ne fait que déposer une carte (accords.deposer) ; l'exécuteur google_<action> ne tourne que sur
// le clic de l’utilisateur (/api/demandes/:id, session de l'interface, que les agents n'ont pas). Exception du 06/12 (plus bas) :
// écritures directes dans un fichier privé de l’utilisateur (ECRITURES_DIRECTES).
// Effet extérieur (partage à un tiers, publication YouTube) : input.effet_exterieur = true, outils OUTILS_ECRITURE_EXTERIEURS.
const CONNECTEUR_GOOGLE = { drive: 'drive', sheets: 'drive', docs: 'drive', tasks: 'taches', contacts: 'contacts', youtube: 'youtube' };
const MAX_LECTURE_INLINE = 12000;
for (const a of Object.keys(ACTIONS_ECRITURE)) {
  EXECUTEURS[`google_${a}`] = async b => {
    // Garde « Vers l'extérieur » (intégration 29/11) : une action à effet extérieur (OUTILS_ECRITURE_EXTERIEURS) ne s'exécute
    // que depuis une carte déposée comme telle (effet_exterieur figé dans l'empreinte de la carte, raison « EXTÉRIEUR »).
    if (OUTILS_ECRITURE_EXTERIEURS.includes(`google_${a}`) && b?.effet_exterieur !== true) return { ok: false, info: 'action vers l’extérieur sans carte « Vers l’extérieur » : rien n’est fait' };
    try {
      const { compte, effet_exterieur, ...i } = b;
      // Bureautique : le fichier validé est relu, son empreinte vérifiée (inchangé depuis la carte), puis converti au format Office.
      if (a === 'drive_importer') {
        const base = contexte.projectDir(i.projet), full = resolve(base, i.chemin);
        const rr = relative(realpathSync(base), realpathSync(full)); if (rr.startsWith('..') || isAbsolute(rr)) throw new Error('fichier hors du projet');
        if (createHash('sha256').update(readFileSync(full)).digest('hex') !== i.empreinte) throw new Error('le fichier a changé depuis la proposition : rien n’est envoyé (refais la proposition)');
        const f = TYPES_IMPORT[i.type_google].format;
        const donnees = full.toLowerCase().endsWith(`.${f}`) ? readFileSync(full) : (await convertirFichier(full, f, { racines: [base] })).donnees;
        return { ok: true, info: await gmail.ecrireGoogle(a, compte, { ...i, donnees }) };
      }
      if (a === 'drive_exporter') {
        const r = await gmail.ecrireGoogle(a, compte, i);
        const base = contexte.projectDir(i.projet), dossier = resolve(base, i.dossier || '.');
        const rr = relative(base, dossier); if (rr.startsWith('..') || isAbsolute(rr)) throw new Error('dossier hors du projet');
        mkdirSync(dossier, { recursive: true });
        const cible = cheminLibre(join(dossier, r.nom)); writeFileSync(cible, r.donnees);
        const rel = relative(base, cible).split(sep).join('/');
        contexte.journal(i.projet, `Export Google : ${rel}`);
        return { ok: true, info: `fichier Google exporté dans le projet : ${rel}` };
      }
      return { ok: true, info: await gmail.ecrireGoogle(a, compte, i) };
    }
    catch (e) { return { ok: false, info: e.message }; }
  };
}
// Drive (06/12) : ECRITURES_DIRECTES (drive_creer, drive_modifier, sheets_ecrire, docs_ajouter_texte, taches_ajouter) faites
// tout de suite si la cible reste dans le compte de l’utilisateur (gmail.cibleEcriture) ; sinon carte, comme proposer_google.
// ECRITURES_CARTE (drive_partager, drive_supprimer) : toujours une carte. Écritures directes notées au journal du projet.
async function routeGoogleApis(res, action, b, { from, th, proprio }) {
  const directe = ECRITURES_DIRECTES[action] || null, parCarte = ECRITURES_CARTE[action] || null;
  if (directe || parCarte) b = { ...b, action: directe || parCarte };
  const ecriture = action === 'proposer_google' || !!directe || !!parCarte;
  let prop = null, service;
  try {
    if (ecriture && b.action === 'drive_importer') {
      // Fichier du projet à importer : vérifié ici (dans le projet, format convertible), puis figé par son empreinte.
      const base = contexte.projectDir(from), rel = String(b.chemin || '').replace(/\\/g, '/').replace(/^\/+/, ''), full = resolve(base, rel);
      if (!rel || !existsSync(full) || !statSync(full).isFile()) throw new Error(`fichier introuvable dans le projet : ${rel}`);
      const rr = relative(realpathSync(base), realpathSync(full)); if (rr.startsWith('..') || isAbsolute(rr)) throw new Error('fichier hors du projet');
      const g = genreBureautique(basename(full), /\.xml$/i.test(full) ? readFileSync(full, 'utf8').slice(0, 5000) : '');
      b = { ...b, chemin: rr.split(sep).join('/'), type_google: { classeur: 'tableur', document: 'document', presentation: 'presentation' }[g] };
    }
    if (ecriture) { prop = preparerProposition(String(b.action || ''), b); service = prop.service; } else service = SERVICE_LECTURE[action];
    if (prop?.action === 'drive_importer') prop.input = { ...prop.input, projet: from, empreinte: createHash('sha256').update(readFileSync(join(contexte.projectDir(from), prop.input.chemin))).digest('hex') };
    if (prop?.action === 'drive_exporter') prop.input = { ...prop.input, projet: from };
  }
  catch (e) { return json(res, 400, { error: e.message }); }
  // 08/12 : plus d'interrupteur par projet. Disponible partout dès que le compte a le droit (gmail.exiger plus bas) ;
  // un projet peut se l'interdire (connecteurs_off) ; projet sensible ou d'une autre personne : comme avant.
  const dispo = googleDisponible(db, from, CONNECTEUR_GOOGLE[service]);
  if (!dispo.ok) return json(res, 403, { error: dispo.raison, connecteur: dispo.code });
  const ids = (() => { try { return gmail.comptes(); } catch { return []; } })();
  if (b.compte && !ids.includes(String(b.compte)) && gmail.typeClient()) return json(res, 400, { error: `compte inconnu : « ${b.compte} ». Comptes disponibles : ${ids.join(', ') || 'aucun'} (comptes_google)` });
  // Sans compte demandé : le premier compte qui a ce droit (avant : toujours le premier compte, même sans le droit).
  const niveauVoulu = ecriture ? (ACTIONS_ECRITURE[prop.action]?.niveau || 'ecriture') : 'lecture';
  const compte = ids.includes(String(b.compte)) ? String(b.compte) : (() => { try { return compteAvecDroit(gmail.etat(), service, niveauVoulu, ids); } catch { return ids[0] || null; } })();
  try {
    if (!gmail.typeClient()) throw new ErreurGoogle('client_absent', 'client OAuth Google pas encore enregistré', compte || 'aucun');
    if (!compte) throw new ErreurGoogle('aucun_compte', 'aucun compte Google ajouté à Jacquard', 'aucun');
    if (!gmail.existe(compte)) throw new ErreurGoogle('non_connecte', `compte Google « ${compte} » pas connecté à Jacquard`, compte);
    gmail.exiger(compte, service, ecriture ? (ACTIONS_ECRITURE[prop.action]?.niveau || 'ecriture') : 'lecture');
    let pourquoiCarte = null;
    if (directe) {
      const cible = await gmail.cibleEcriture(compte, prop.action, prop.input);
      if (cible.prive) {
        if (agentQuota(from, 'google_ecriture_directe', 60)) return json(res, 429, { error: 'trop d’écritures Google cette heure-ci' });
        const info = await gmail.ecrireGoogle(prop.action, compte, prop.input);
        try { contexte.journal(from, `Google (${compte}) : ${String(info).slice(0, 300)}`); } catch {}
        return json(res, 200, { ok: true, compte, info });
      }
      pourquoiCarte = cible.raison;
    }
    if (ecriture) {
      if (agentQuota(from, 'google_ecriture', 20)) return json(res, 429, { error: 'trop de propositions Google cette heure-ci' });
      let phrase = prop.phrase;
      if (/^(drive_(modifier|partager|corbeille)|sheets_ecrire|docs_ajouter_texte)$/.test(prop.action)) { const nom = (await gmail.driveMeta(compte, prop.input.id).catch(() => null))?.name; if (nom) phrase = phrase.replace(new RegExp(`(Drive|Sheet|Doc) ${prop.input.id.replace(/[^\w-]/g, '')}`), `$1 « ${nom} »`); }
      phrase = `${prop.exterieur ? 'Action extérieure — ' : ''}${pourquoiCarte ? `(${pourquoiCarte}) ` : ''}${phrase} [compte ${compte}]`;
      const detail = ['contenu', 'notes', 'texte'].map(k => prop.input[k] ? `${k} : ${String(prop.input[k]).slice(0, 300)}` : '').concat(prop.input.valeurs ? [`valeurs : ${JSON.stringify(prop.input.valeurs).slice(0, 300)}`] : []).filter(Boolean).join(' — ');
      const r = accords.deposer({ proprio, from, th, outil: prop.outil, input: { compte, ...prop.input, effet_exterieur: prop.exterieur }, phrase, raison: b.raison ? `Google : ${String(b.raison).slice(0, 200)}` : `${SERVICES_GOOGLE[service].nom} : proposition d’écriture${prop.exterieur ? ' (effet extérieur)' : ''}`,
        // Effet extérieur : raison marquée « EXTÉRIEUR » comme celles du garde (jamais de règle « toujours », accord explicite
        // de l’utilisateur par clic ou phrase « ok Q<n> » ; contenu figé dans l'empreinte de la carte).
        ...(prop.exterieur ? { raisons: [`${MARQUE_EXT} — ${SERVICES_GOOGLE[service].nom} : ${phrase.slice(0, 200)}`, b.raison ? `Google : ${String(b.raison).slice(0, 200)}` : 'proposition d’écriture (effet extérieur)'] } : {}), cible: `${phrase}${detail ? ` — ${detail}` : ''}` });
      return json(res, 200, { ok: false, en_attente: true, demande: r.numero, info: r.texte });
    }
    if (agentQuota(from, 'google_lecture', 200)) return json(res, 429, { error: 'trop de lectures Google cette heure-ci' });
    switch (action) {
      case 'drive_chercher': return json(res, 200, await gmail.driveChercher(compte, { requete: b.requete, type: b.type, dossier_id: b.dossier_id, filtre: b.filtre, max: b.max }));
      case 'drive_recents': return json(res, 200, await gmail.driveRecents(compte, { type: b.type, max: b.max }));
      case 'sheets_lire': return json(res, 200, await gmail.sheetsLire(compte, { id: String(b.id || ''), plage: b.plage }));
      case 'drive_telecharger': {
        // Vers le dossier du projet (sur le NAS) ; jamais par-dessus un fichier existant.
        const base = contexte.projectDir(from), dossier = resolve(base, String(b.dossier || 'drive').replace(/\\/g, '/'));
        const rr = relative(base, dossier); if (rr.startsWith('..') || isAbsolute(rr)) return json(res, 400, { error: 'dossier : sous-dossier du projet' });
        const f = await gmail.driveOctets(compte, String(b.id || ''), b.format);
        mkdirSync(dossier, { recursive: true });
        const cible = cheminLibre(join(dossier, f.nom)); writeFileSync(cible, f.donnees);
        const rel = relative(base, cible).split(sep).join('/');
        try { contexte.journal(from, `Drive (${compte}) téléchargé : ${rel}`); } catch {}
        return json(res, 200, { ok: true, chemin: rel, taille: f.donnees.length, lien: f.lien });
      }
      case 'drive_lire': {
        let r = await gmail.driveLire(compte, String(b.id || ''));
        // PDF, Word, OpenDocument (06/12) : téléchargé dans le projet puis converti en Markdown par l'atelier (MarkItDown, Pandoc).
        if (r.lisible === false && (/\.(pdf|docx?|odt|rtf)$/i.test(String(r.nom || '')) || r.type === 'application/pdf')) {
          try {
            const f = await gmail.driveOctets(compte, r.id);
            const base = contexte.projectDir(from), plein = join(base, 'google-lectures', `${compte}-${r.id}-${f.nom}`);
            mkdirSync(dirname(plein), { recursive: true }); writeFileSync(plein, f.donnees);
            const t = (await convertirFichier(plein, 'md', { racines: [base] })).donnees.toString('utf8');
            const { note: _n, lisible: _l, ...meta } = r;
            r = { ...meta, lisible: true, note: 'converti en texte par l’atelier (mise en page approximative)', longueur: t.length, texte_complet: t };
          } catch (e) { r = { ...r, note: `${r.note || ''} ; conversion en texte impossible (${e.message})` }; }
        }
        if (r.texte_complet == null) return json(res, 200, r);
        const { texte_complet: t, ...reste } = r;
        const out = { ...reste, texte: t.slice(0, MAX_LECTURE_INLINE), tronque: t.length > MAX_LECTURE_INLINE };
        if (out.tronque) {
          // Gros résultat sur disque (dans le dossier du projet) : l'agent le lit par morceaux avec ses outils de fichiers.
          const rel = `google-lectures/${compte}-${r.id}.txt`, plein = join(contexte.projectDir(from), rel);
          mkdirSync(dirname(plein), { recursive: true }); writeFileSync(plein, t);
          out.fichier = rel; out.note = `${out.note ? `${out.note} ` : ''}Texte complet (${r.longueur} caractères) dans ${rel}.`;
        }
        return json(res, 200, out);
      }
      case 'taches_google': return json(res, 200, await gmail.taches(compte, { liste: b.liste, terminees: !!b.terminees, max: b.max }));
      case 'contacts': return json(res, 200, await gmail.contacts(compte, { requete: b.requete, max: b.max }));
      case 'youtube_chercher': return json(res, 200, await gmail.youtubeChercher(compte, { requete: b.requete, type: b.type, max: b.max }));
      case 'youtube_lire': return json(res, 200, await gmail.youtubeLire(compte, { video_id: b.video_id, playlist_id: b.playlist_id, commentaires: !!b.commentaires, max: b.max }));
    }
  } catch (e) { return reponseGoogle(res, e, { from, th, proprio, compte }); }
}
// Événement d'agenda validé par l’utilisateur sur sa carte : seul chemin de création (aucun invité, aucune invitation).
EXECUTEURS.evenement_agenda = async b => {
  try { const r = await gmail.creerEvenement(b.compte, b); return { ok: true, info: `événement « ${b.titre} » créé dans l'agenda ${b.compte}${r.lien ? ` (${r.lien})` : ''}` }; }
  catch (e) { return { ok: false, info: e.message }; }
};
// Pièces jointes d'un envoi : seulement des fichiers du dossier du projet (pas de secrets, pas d'ailleurs).
function piecesEnvoi(e) {
  let l = []; try { l = JSON.parse(e.pieces_jointes || '[]'); } catch {}
  const base = contexte.projectDir(e.project_id);
  return l.map(rel => {
    const full = resolve(base, String(rel));
    const r = relative(base, full);
    if (r.startsWith('..') || isAbsolute(r) || !existsSync(full) || !statSync(full).isFile()) throw new Error(`pièce jointe introuvable dans le projet : ${rel}`);
    if (/\.env|\.ssh|token|credentials|\.db$/i.test(full)) throw new Error(`pièce jointe refusée (fichier sensible) : ${rel}`);
    return full;
  });
}
// Empreinte du message proposé (contenu + pièces jointes, server/accords-exterieurs.mjs), notée en base. null si une pièce
// jointe a disparu (l'envoi la refusera de toute façon).
function noterEmpreinteEnvoi(id) {
  const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(Number(id)); if (!e) return null;
  let emp = null; try { emp = empreinteEnvoi(e, contexte.projectDir(e.project_id)); } catch {}
  db.raw.prepare(`UPDATE envois SET empreinte = ? WHERE id = ?`).run(emp, e.id);
  return emp;
}
// Envoi réel d'un mail proposé, sur l'accord explicite de l’utilisateur (clic sur la carte, ou phrase « envoie E<n> »).
// vu = empreinte du contenu que l’utilisateur a eu sous les yeux : si le contenu (ou un fichier joint) a changé depuis, rien ne part.
async function envoyerEnvoi(e, req, vu, relu = false) {
  const parBoite = routesBoite.CANAUX_ENVOI?.includes(e.canal); // messagerie unifiée lot 2 : Instagram, bot Discord, mail IMAP/SMTP
  if (e.canal !== 'gmail' && !parBoite) return { ok: false, code: 400, error: 'envoi direct impossible pour ce canal : « Copier » puis colle-le dans l’application' };
  let actuelle; try { actuelle = empreinteEnvoi(e, contexte.projectDir(e.project_id)); } catch (err) { return { ok: false, code: 400, error: err.message }; }
  if (e.empreinte && actuelle !== e.empreinte) {
    db.raw.prepare(`UPDATE envois SET empreinte = ?, modifie = 1 WHERE id = ?`).run(actuelle, e.id);
    runner.emit({ type: 'envoi', project_id: e.project_id, envoi: { ...e, empreinte: actuelle, modifie: 1 } });
    securite.audit(req, { alerte: 'envoi refusé : contenu changé depuis la carte', envoi: e.id });
    return { ok: false, code: 409, error: 'une pièce jointe a changé depuis que la carte t’a été montrée : rien n’est parti. Revérifie la carte (mise à jour) puis renvoie.', change: true };
  }
  if (!vu || String(vu) !== actuelle) return { ok: false, code: 409, error: 'la carte affichée n’est plus à jour (contenu changé ou page ancienne) : rien n’est parti. Recharge, revérifie, puis renvoie.', change: true };
  const mailRelu = relu && ['mail', 'gmail'].includes(e.canal);
  if (parBoite) {
    if (!mailRelu && !securite.confiance(req)) return { ok: false, code: 403, error: 'envoyer un message depuis le téléphone demande de retaper ta phrase', confiance: true };
    try { return { ok: true, resultat: await routesBoite.envoyer(e, { fichiers: piecesEnvoi(e) }) }; } catch (err) { return { ok: false, code: 500, error: err.message }; }
  }
  const compte = e.compte || compteParDefaut();
  if (!compte || !gmail.existe(compte)) return { ok: false, code: 409, error: `compte « ${compte} » pas connecté : Réglages › Messagerie (ou crée le brouillon)` };
  if (!mailRelu && !securite.confiance(req)) return { ok: false, code: 403, error: 'envoyer un mail depuis le téléphone demande de retaper ta phrase', confiance: true };
  try { verifierDestinataires(e.destinataires); verifierDestinataires(e.cc, { obligatoire: false }); } catch (err) { return { ok: false, code: 400, error: err.message }; }
  try { const r = await gmail.envoyer(compte, { a: e.destinataires, cc: e.cc || '', objet: e.objet || '', texte: e.texte, fichiers: piecesEnvoi(e), reponse: reponseDeEnvoi(e) }); return { ok: true, resultat: `envoyé depuis ${r.de || compte}` }; }
  catch (err) { return { ok: false, code: 500, error: err.message }; }
}
function finirEnvoi(e, statut, resultat, req) {
  db.raw.prepare(`UPDATE envois SET statut = ?, resultat = ?, decided_at = ? WHERE id = ?`).run(statut, resultat, new Date().toISOString(), e.id);
  securite.audit(req, { action: 'decision-envoi', envoi: e.id, decision: statut, a: e.destinataires, appareil: appareilDe(req) });
  demande.fermer(`envoi:${e.id}`, 'repondue', statut, appareilDe(req));
  contexte.journal(e.project_id, `Envoi #${e.id} à ${e.destinataires} : ${resultat}`);
  runner.emit({ type: 'envoi', project_id: e.project_id, envoi: { ...e, statut } });
}
// Phrase d'accord tapée (ou dictée) par l’utilisateur dans l'interface : « ok Q12 » valide la demande Q12 (action figée, exécutée
// par le serveur, comme son clic) ; « envoie E7 » envoie le message proposé n°7 tel que sa carte le montre. Appelée
// SEULEMENT par la route POST /api/threads/:id/messages, avec la session de l’utilisateur. Rend le texte d'une ligne pour le fil.
async function accordParPhrase(ph, U, req) {
  const ici = `phrase (${appareilDe(req)})`;
  if (ph.type === 'demande') {
    const d = db.raw.prepare(`SELECT * FROM demandes WHERE id = ?`).get(ph.id);
    if (!d || (d.project_id && !owns(U, d.project_id)) || (d.owner && d.owner !== U.id)) return `Q${ph.id} : demande introuvable, rien n'est validé.`;
    const detail = d.detail ? JSON.parse(d.detail) : {};
    if (d.statut !== 'ouverte') return `Q${ph.id} : déjà traitée (${d.statut}), rien de plus n'est fait.`;
    if (!detail.differee) return `Q${ph.id} : réponds depuis sa carte (celle-ci ne se valide pas par une phrase).`;
    if (detail.renforce) return `Q${ph.id} : action importante, valide-la depuis sa carte (il faut taper le nombre de fichiers).`;
    // PR (vers l'extérieur, idée T3 Code) : seul le clic sur la carte, qui montre le commit, le titre et le texte, l'ouvre.
    if (detail.outil === 'ouvrir_pr') return `Q${ph.id} : une PR s'ouvre seulement d'un clic sur sa carte (qui montre le commit, le titre et le texte) ; rien n'est parti.`;
    const r = accords.repondre(d.id, { oui: true, appareil: ici });
    if (r.code === 200) securite.audit(req, { action: 'accord-differe-valide', par: 'phrase', demande: d.id, outil: detail.outil, cible: detail.cible, appareil: ici });
    return r.code === 200 ? `Accord donné par ta phrase pour Q${d.id} : « ${String(d.titre).slice(0, 160)} » — Jacquard exécute exactement cette action.` : `Q${ph.id} : ${r.error || 'non validée'}.`;
  }
  const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(ph.id);
  if (!e || !owns(U, e.project_id)) return `Message E${ph.id} : introuvable, rien n'est parti.`;
  if (e.statut !== 'en_attente') return `Message E${ph.id} : déjà décidé (${e.statut}), rien n'est parti.`;
  // Ce que la carte montre : l'empreinte notée (création ou dernière modification par l’utilisateur).
  const r = await envoyerEnvoi(e, req, e.empreinte || noterEmpreinteEnvoi(e.id));
  if (!r.ok) return `Message E${e.id} pas envoyé : ${r.error}`;
  finirEnvoi(e, 'envoye', `${r.resultat} (phrase « envoie E${e.id} »)`, req);
  return `Message E${e.id} envoyé à ${e.destinataires} (${r.resultat}), sur ta phrase.`;
}
async function creerBrouillonGmail(e) {
  const cpt = e.compte || compteParDefaut();
  if (cpt && gmail.existe(cpt)) { const r = await gmail.brouillon(cpt, { a: e.destinataires, cc: e.cc || '', objet: e.objet || '', texte: e.texte, fichiers: piecesEnvoi(e), reponse: reponseDeEnvoi(e) }); return `brouillon créé dans ${r.adresse || cpt} (rien n'est parti)`; }
  // Ne jamais transmettre au modèle de secours une réponse privée préparée dans la boîte.
  const reponse = JSON.parse(e.reponse_a || '{}');
  if ((reponse?.conv || reponse?.transfert) && routesBoite.boite().brouillonPrive(reponse))
    throw new Error('Reconnecte Gmail pour enregistrer ce brouillon de la messagerie sans passer par un modèle.');
  // Un agent dédié n'a qu'un seul outil : créer un brouillon (jamais envoyer). Contenu imposé, mot pour mot.
  const { byId } = getProviders();
  const claude = byId.claude;
  if (!claude) throw new Error('Claude indisponible pour créer le brouillon');
  const outil = 'mcp__claude_ai_Gmail__create_draft';
  const donnees = { to: e.destinataires, cc: e.cc || '', subject: e.objet || '', body: e.texte };
  let fin = '', appel = null;
  for await (const ev of claude.chat({
    prompt: `Crée UN brouillon Gmail avec l'outil create_draft, avec EXACTEMENT ces valeurs (ne change pas un mot, ne l'envoie pas) :\n${JSON.stringify(donnees, null, 1)}\nPuis réponds « brouillon créé ».`,
    systemPrompt: 'Tu crées un brouillon Gmail, rien d\'autre. Tu n\'envoies jamais.', model: 'haiku', cwd: abs('data'),
    agent: { tools: [], connectorTools: [outil], ephemeral: true, hooksSettings: { permissions: { deny: ['mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__reply', 'mcp__claude_ai_Gmail__forward'] } } },
  })) { if (ev.type === 'tool') appel = ev; if (ev.type === 'text') fin += ev.text; if (ev.type === 'done' && !fin) fin = ev.final || ''; }
  if (!appel || appel.name !== outil) throw new Error('le brouillon n\'a pas pu être créé');
  return fin.trim() || 'brouillon créé';
}

// Coûts en euros (part d'abonnement consommée).
const couts = createCouts({ db, getAbonnements: () => getProviders().abonnements, getQuotas: async () => quotaMod?.lireQuotas ? quotaMod.lireQuotas({ db, fournisseurs: getProviders().list }) : [], tauxUsdEur: conf.taux_usd_eur || 0.86 });
const descendants = pid => { const out = [pid]; for (let i = 0; i < out.length; i++) out.push(...db.children(out[i]).map(c => c.id)); return out; };

// Cloisonnement : chaque compte ne voit que ses projets (et tout ce qui en dépend).
const ownerOf = pid => db.getProject(pid)?.owner_id ?? null;
const owns = (user, pid) => !!user && !!pid && ownerOf(pid) === user.id;
const isAdmin = user => user?.role === 'admin';

// ---------- Utilitaires HTTP ----------
const LECTURES_TOUR = new WeakMap(); // lectures directes du coordinateur, par tour (clé : contrôleur du tour en cours)
const STATIQUE = new Map(); // fichiers de l'interface déjà compressés
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
// Après un déploiement qui touche le serveur : réponse envoyée, puis UN redémarrage (Docker « unless-stopped » ou l'appli
// de bureau relancent le processus). Sans superviseur, Jacquard le dit et attend qu'on le relance.
// Porte de promotion : Appliquer en tâche asynchrone, noyau à part (phrase écrite), santé et retour arrière auto.
const redemarrerPlusTard = id => { if (!maj.redemarrageAuto()) { console.log(`Déploiement ${id} : redémarre Jacquard pour l'appliquer`); return; } console.log(`Redémarrage pour le déploiement ${id}`); runner.emit({ type: 'version', partie: 'serveur', statut: 'redemarrage', deploiement: id }); setTimeout(() => process.exit(0), 1500); };
function sante() {
  const c = {};
  try { c.base = db.raw.prepare('SELECT 1 AS x').get().x === 1; } catch { c.base = false; }
  c.interface = existsSync(join(ROOT, 'web', 'index.html')) && existsSync(join(ROOT, 'web', 'app.js'));
  try { yaml('regles.yaml'); yaml('fournisseurs.yaml'); c.config = true; } catch { c.config = false; }
  // Version du schéma de la base : information (une base plus récente que le code, après un retour arrière, ne bloque pas).
  const s = db.schema || {};
  // Évolution sans lot (09/12, fiche 006b7053202e) : information, ne change pas « ok » (la santé reste celle du serveur).
  let evolution = null; try { const x = pilote.sansLot(); if (x?.alerte) evolution = { alerte: `aucun lot d'Évolution lancé depuis ${x.heures} h (passages refusés)`, ...x }; } catch {}
  return { ok: Object.values(c).every(Boolean), ...c, schema: { version: s.version, attendue: s.attendue, ...(s.alerte ? { alerte: s.alerte } : {}) }, ...(evolution ? { evolution } : {}) };
}
function redemarrerApres(res, r) {
  const auto = maj.redemarrageAuto();
  json(res, 200, { ...r, redemarrage: r.redemarrer ? (auto ? 'automatique' : 'a_faire') : 'aucun' });
  if (r.redemarrer && auto) { console.log(`Redémarrage pour le déploiement ${r.id}`); setTimeout(() => process.exit(0), 1500); }
}
// Vitesse A16 (c) : les réponses JSON de plus de 4 Ko partent compressées (gzip rapide, niveau 4) : le fil principal,
// les tâches et l'activité pèsent 70 à 200 Ko chacun à l'ouverture, 5 à 10 fois moins sur le réseau du téléphone.
function json(res, code, body) {
  const txt = JSON.stringify(body);
  const gz = txt.length > 4096 && /\bgzip\b/.test(String(res.req?.headers['accept-encoding'] || ''));
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(gz ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : {}) });
  res.end(gz ? gzipSync(txt, { level: 4 }) : txt);
}
async function readRaw(req, max = 50 * 1024 * 1024) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new Error('fichier trop gros'); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readBody(req) {
  // JSON seulement avec le bon type : un formulaire ou un text/plain venu d'un site web est refusé.
  if (!/^application\/json/i.test(req.headers['content-type'] || '')) { const b = await readRaw(req, 1024); if (b.length) throw Object.assign(new Error('type de contenu refusé'), { code: 415 }); return {}; }
  const b = await readRaw(req, 5 * 1024 * 1024); return b.length ? JSON.parse(b.toString('utf8')) : {};
}

function projectSummary(p, unread, busyProjects) {
  const tasks = db.listTasks(p.id);
  return {
    ...p,
    non_lus: unread[p.id] || 0,
    occupe: busyProjects.has(p.id),
    taches: { total: tasks.length, actives: tasks.filter(t => ['en_cours', 'verification'].includes(t.etat)).length, attente: tasks.filter(t => ['verifie', 'bloque', 'alerte'].includes(t.etat)).length },
    fils: db.listThreads(p.id).length,
  };
}
function busyProjects() {
  const s = new Set();
  for (const id of runner.running.keys()) { const t = db.getThread(id); if (t) s.add(t.project_id); }
  return s;
}

// Limite les créations par agent (anti boucle / injection).
const agentCounts = new Map();
function agentQuota(from, kind, max) {
  const k = `${from}:${kind}:${new Date().toISOString().slice(0, 13)}`;
  const n = (agentCounts.get(k) || 0) + 1; agentCounts.set(k, n);
  return n > max;
}

// Orchestration bornée et visible (banc A1/A2) : profondeur, fils simultanés (file au-delà), budgets, arbre en direct ;
// workflows rejouables (.agents/workflows/<nom>.yaml, validés une fois par l’utilisateur).
// Retour des fils au parent (A11) : un coordinateur n'est réveillé que si un des fils revenus porte une « suite » à faire ;
// sinon le compte rendu est rangé dans son fil, sans tour de modèle. Un fil de travail, lui, reprend toujours la main.
// Accès réels d'un fil (fiche_projet acces=true) : niveau, dossiers, connecteurs, comptes, PC, réseau. Rien n'est modifié.
function etatAcces(from, th, proprio) {
  const p = db.getProject(from), t = th ? db.getThread(th) : null;
  const R = getRegles() || {};
  const niveau = t ? runner.niveauDe(t) : (p?.niveau || 'lecture');
  const nv = R.niveaux?.[niveau];
  const cat = R.connecteurs || {};
  let cx = []; try { cx = connecteursEffectifs(db, from, cat, { internes: true }); } catch {} // 08/12 : Google disponible partout
  const prive = !!p?.sensible || !!t?.incognito;
  const droitTxt = d => (d === 'ecriture' ? 'lecture et écriture' : d === 'lecture' ? 'lecture seule' : "noms seulement (lire un fichier demande l'accord de l’utilisateur)");
  return {
    projet: { id: from, nom: p?.name || from, sensible: !!p?.sensible },
    niveau: { id: niveau, nom: nv?.nom || niveau, description: nv?.description || '' },
    patron: p?.kind === 'racine' && proprio === 'proprio' && !prive,
    dossiers_du_projet: contexte.dossiersProjet(from).map(d => ({ chemin: d.chemin, droit: droitTxt(d.droit || (d.ecriture ? 'ecriture' : 'lecture')) })),
    dossiers_de_proprio: proprio === 'proprio' && !prive ? (contexte.racines || []).map(r => ({ nom: r.nom, chemin: r.reel || r.chemin, droit: droitTxt(r.droit) })) : [],
    connecteurs_du_projet: prive ? [] : cx.map(c => cat[c]?.nom || c),
    comptes_google: prive ? [] : (() => { try { return gmail.comptes(); } catch { return []; } })(),
    pc: { relie: existsSync(PC.fichier), en_ligne: pcEnLigne() },
    reseau: 'commandes en bac à sable SANS réseau ; pages web seulement par les outils de recherche et de lecture de pages',
    github: "aucun accès : pas d'outil GitHub, et « gh » est refusé par le garde (proposition noyau en attente de l’utilisateur)",
    envois: "jamais sans l'accord de l’utilisateur (proposer_envoi : carte dans « En attente de toi »)",
  };
}
// Trois fils lancés pour une même synthèse portent la même « suite » (simulation du 01/12 : « Synthèse globale … » trois
// fois) : elle n'est dite qu'une fois.
const suitesUniques = l => [...new Set(l.map(x => String(x.suite || '').trim()).filter(Boolean))];
function notifierParent(th, texte, consigneAgent = null, { reveil = false, ranger = false } = {}) {
  const suites = db.raw.prepare(`SELECT id, title, suite FROM threads WHERE parent_thread_id = ? AND suite IS NOT NULL AND suite_faite IS NULL`).all(th).filter(x => !runner.running.has(x.id));
  // ranger (lot 3) : rien de nouveau → pas de tour, sauf si une suite prévue attend ce retour (elle est faite comme avant).
  if (ranger && !suites.length && !reveil) return reveiller(th, texte, 'jacquard', { ranger: true });
  if (suites.length) db.raw.prepare(`UPDATE threads SET suite_faite = 1 WHERE id IN (${suites.map(() => '?').join(',')})`).run(...suites.map(x => x.id));
  // reveil (01/12) : réponse à un message que ce fil avait envoyé (ecrire_a_un_fil) : le coordinateur est réveillé pour la relayer.
  return reveiller(th, texte, 'jacquard', { action: suites.length > 0 || !!reveil, consigne: suites.length ? `(Compte rendu ci-dessus. Suite prévue : ${suitesUniques(suites).join(' ; ').slice(0, 1500)})` : null, consigneAgent });
}
// Fils en même temps (Réglages, « ok fils réglables » 30/11) : choix de l’utilisateur, adapté au quota Claude et à la mémoire.
const filsReglables = createFilsReglables({ db, securite: { audit: (r, x) => securite.audit(r, x) }, json, readBody, getRegles,
  quotaPct: () => { if (pausesFournisseurs.lire().claude) return null; const l = (runner.quotasConnus?.() || []).filter(q => q.provider === 'claude').flatMap(q => (q.fenetres || []).filter(w => w.usedPct != null && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now()) && !/seven_day_(opus|fable|haiku)$/.test(w.id || '')).map(w => w.usedPct)); return l.length ? Math.max(...l) : null; } });
// Charge du NAS (07/12) : verrou des charges lourdes + charge moyenne ; seuil réglable (orchestration.charge_max).
const chargeNas = createChargeNas({ root: ROOT, seuil: () => getRegles()?.orchestration?.charge_max });
const orchestration = createOrchestration({ charge: chargeNas, simultanes: () => filsReglables.effectif(), db, runner, getRegles, notifier: (th, texte, consigneAgent, o) => notifierParent(th, texte, consigneAgent, o), getLive: id => enCours.get(id) || null,
  machine: LOCAL.machine || process.env.JACQUARD_MACHINE || null, fournisseurs: () => { try { return getProviders().list; } catch { return []; } }, dossierEtat: process.env.JACQUARD_TEST_DIR || abs('data'),
  remontee: (t, texte) => remonterAuParent({ db, projectDir: id => contexte.projectDir(id) }, t, texte) });
const enCoursPanneau = createEnCours({ db, runner, orchestration, executeurs });
// Chien de garde (01/12, server/chien-de-garde.mjs) : toutes les 5 min, un fil au repos qui a encore du travail prévu et
// n'attend pas l’utilisateur est relancé sur son élément suivant (borné) ; les bloqués vont au point du matin (et dans
// « T'attend » s'il peut les débloquer). Réglages : jacquard.yaml / local.yaml › chien_de_garde ; interrupteur : /api/chien-de-garde.
// La boucle du Pilote Évolution reste un réglage à part : coupée, ses fils et ses tâches ne sont pas relancés.
const chien = createChienDeGarde({ ordonnanceur, db, runner, orchestration, planFil: runner.planFil,
  // Veille des Pilotes (09/12) : le Pilote du projet d'Évolution est relancé tant que des fiches ou des lots restent.
  travailExterne: t => {
    let w = null; try { w = pilote.travailRestant(); } catch { return []; }
    if (!w || !w.actif || t.project_id !== w.projet) return [];
    const x = [];
    // Seulement s'il reste une place : sinon les lots en cours occupent tout, et c'est leur retour qui réveille le Pilote.
    if (w.fiches > 0 && w.libres > 0) x.push(`${w.fiches} fiche(s) Évolution ouvertes à prendre (liste-corrections, priorités)`);
    return x;
  },
  reglages: () => ({ ...(conf.chien_de_garde || {}), ...(LOCAL.chien_de_garde || {}) }),
  actifInstance: () => instance.actif('routines'),
  exclure: evolutionEnPause,
  // Fils du Pilote Évolution (boucle allumée) : jamais en pause sur une carte « Reprendre » ; relance longue sur un autre moteur (07/12).
  autonome: ({ thread: t }) => {
    let actif = false; try { actif = !!pilote.actif(); } catch {}
    return !!(actif && t && t.project_id === PROJET_EVOLUTION && (t.kind === 'coordinateur' || (() => { try { return !!pilote.lotDuFil(t.id); } catch { return false; } })()));
  },
  ouvrirDemande: (cle, o) => { demande.ouvrir(cle, o); const d = db.raw.prepare(`SELECT id, statut FROM demandes WHERE cle = ?`).get(cle); if (d?.statut === 'ouverte') { runner.emit({ type: 'demande', cle, nouvelle: true, thread_id: o.thread_id, project_id: o.project_id, titre: o.titre }); notifierDemande(cle); } },
  // Point 23 (07/12) : un compte rendu repris par le chien de garde RÉVEILLE le parent (tour s'il est libre, glissé dans son
  // tour sinon) ; avant, un coordinateur (Pilote) le rangeait sans tour et restait figé avec son plan à faire.
  reveillerParent: (parent, texte) => notifierParent(parent, texte, null, { reveil: true }),
  verifierReveils: () => verifierReveils({ db, runner, notifier, titreFil, lienFil }),
  lienFil: (p, t) => lienFil(p, t).replace(/^\//, '') });
if (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TEST_REEL || process.env.JACQUARD_TEST_CHIEN) chien.demarrer();
// Arrêt d'un arbre de fils et « Tout arrêter » (#70) : fils, sous-fils, tâches, commandes PC, travaux (server/arret-arbre.mjs).
// Rangé aussi sur l'orchestration pour l'outil arreter_fil des agents (server/routes-agents.mjs). Le chien de garde y note
// les fils arrêtés (jamais relancés tant que l’utilisateur n'y écrit pas) ; « Tout arrêter » arrête aussi les fils au repos qui
// ont encore du travail prévu.
const arretArbre = createArretArbre({ db, runner, orchestration, executeurs, chien });
orchestration.arret = arretArbre;
// Archivage automatique des fils finis depuis plus de 48 h, rien d'ouvert, réversible (#92, server/archivage-auto.mjs).
const archivageAuto = createArchivageAuto({ db, runner });
// Vue « Récents » (server/recents.mjs) : dernières conversations, tous projets, avec leur état réel. Une demande qui se
// ferme n'a pas de projet dans son événement : on le retrouve ici pour que la liste se mette à jour en direct.
const recents = createRecents({ db, runner, orchestration });
// Galerie « Livrables » (server/livrables.mjs) : pages, documents, classeurs, présentations et PDF de tous les projets.
// Chemin du projet SANS le créer (contexte.projectDir crée CONTEXTE.md et donnees/ : pas pour une simple liste).
const livrables = createLivrables({ db, projectDir: id => { const d = contexte.traduire(db.getProject(id)?.dossier) || join(contexte.projetsDir, id); return existsSync(d) ? d : null; } });
runner.bus.on('ev', ev => {
  if (ev.type !== 'demande' || ev.project_id || !ev.cle) return;
  try { const d = db.raw.prepare(`SELECT project_id, thread_id FROM demandes WHERE cle = ?`).get(ev.cle); if (d?.project_id) runner.emit({ type: 'recents', project_id: d.project_id, thread_id: d.thread_id }); } catch {}
});
// Lot 4 : points de restauration par tour, diff des fichiers d'une réponse, questions « à côté » (server/tours.mjs).
const tours = createTours({ db, runner, root: ROOT, projectDir: id => contexte.projectDir(id), securite });
// Fil muet (B8 + fiche 9, 07/12) : vérifié avec la reprise des tours, chaque minute (réglages : regles.yaml › moteur › fil_muet).
const surveillanceMuet = createSurveillanceMuet({
  db, runner, orchestration,
  reglages: () => getRegles().moteur?.fil_muet,
  reveillerParent: (parentId, texte) => reveiller(parentId, texte, 'jacquard', { action: true, consigne: '(Un sous-fil est resté muet même après relance : regarde son état avec lire_fil, puis relance-le autrement, fais la suite ou préviens l’utilisateur.)' }),
});
// Bugs du harnais (outil signaler_bug_harnais, erreurs 500 des outils) : fiches dans jacquard-next/donnees/remontees.
// prevenir : UNE ligne « Signalé à Évolution : … » dans le fil d'origine (autoAm.prevenir, créé plus bas ; #2, 30/11).
const remontees = createRemontees({ db, journal: texte => runner.logActivity({ project_id: 'jacquard-next', agent: 'jacquard', texte, niveau: 'alerte' }),
  prevenir: (th, texte, cle) => autoAm.prevenir(th, texte, cle),
  dossier: () => join(db.getProject(PROJET_REMONTEES) ? contexte.projectDir(PROJET_REMONTEES) : join(ROOT, 'data'), 'donnees', 'remontees') });
// Redémarrages automatiques hors noyau (décidés par l'hôte : deploy/nas/maj.sh auto) : commit chargé, activité, annonces.
const redemAuto = createRedemarrageAuto({ root: ROOT, dataDir: abs('data'), emit: runner.emit, journal: t => { try { contexte.journal('jacquard', t); } catch {} },
  notifier: n => notifier('proprio', n),
  occupe: () => {
    const fils = runner.running?.size || 0;
    const taches = db.raw.prepare(`SELECT COUNT(*) n FROM tasks WHERE etat IN ('en_cours', 'verification')`).get().n;
    let pc = 0; try { pc = db.raw.prepare(`SELECT COUNT(*) n FROM pc_travaux WHERE statut IN ('en_cours', 'analyse_en_cours')`).get().n; } catch {}
    return { n: fils + taches + pc, detail: `${fils} fil(s) au travail, ${taches} tâche(s), ${pc} commande(s) PC` };
  } });
// Un seul travail de mise à jour à la fois : Appliquer, file d'intégration, déploiement/retour, redémarrage annoncé par l'hôte.
function majOccupee() {
  if (promo.etatTache()?.statut === 'en_cours') return 'Appliquer : tests en cours';
  if (maj.etat().integration_en_cours) return 'file d’intégration : tests en cours';
  const a = redemAuto.etat().annonce;
  if (a && ['annonce', 'redemarrage'].includes(a.etat) && Date.now() - new Date(a.le).getTime() < 15 * 60e3) return 'redémarrage automatique annoncé';
  return null;
}
const refusOccupee = res => { const o = majOccupee(); return o ? (json(res, 409, { error: `une mise à jour est déjà en cours (${o}) : réessaie après`, occupee: o }), true) : false; };
// Rôles permanents (26/11) : l'Auditeur du projet « Jacquard — évolution » (server/roles-permanents.mjs, docs/auditeur.md).
// L'auditeur n'a accès ni à la base ni au panneau En cours : Jacquard lui écrit ces faits (projets sensibles exclus).
const rolesPermanents = createRolesPermanents({ root: ROOT, db, runner, contexte,
  journal: texte => runner.logActivity({ project_id: 'jacquard-next', agent: 'jacquard', texte, niveau: 'alerte' }),
  faits: async ({ sujet } = {}) => {
    if (sujet === SUJET_AUTO) return autoAm.faits(); // passage d'auto-amélioration : seulement les signaux (server/auto-amelioration.mjs)
    if (sujet === SUJET_FEEDBACK) return feedbackErreurs.faits(); // erreurs et refus évitables (server/feedback-erreurs.mjs)
    if (sujet === SUJET_RELECTURE) return pilote.faitsRelecture(); // relecture d'un chantier du Pilote Évolution avant livraison
    const depuis = new Date(Date.now() - 7 * 86400e3).toISOString();
    const sensibles = new Set(db.raw.prepare(`SELECT id FROM projects WHERE sensible = 1`).all().map(x => x.id));
    const ok = pid => !pid || !sensibles.has(pid);
    const essai = f => { try { return f(); } catch (e) { return `indisponible : ${e.message}`; } };
    const f = {};
    try { f['Santé détaillée'] = await santeDetaillee(); } catch (e) { f['Santé détaillée'] = `indisponible : ${e.message}`; }
    f['Version en service et copie next'] = essai(() => { const v = versions.etat(); return { version: v.version, branche: v.branche_principale, next: { commits_en_avance: v.suivante.commits.length, non_commite: v.suivante.non_commite, diff: v.suivante.diff, fichiers_securite: v.suivante.fichiers_securite } }; });
    f['En attente de toi (ouvertes)'] = essai(() => db.raw.prepare(`SELECT id, type, priorite, titre, project_id, cree_le FROM demandes WHERE statut = 'ouverte' ORDER BY id`).all().filter(x => ok(x.project_id)).map(x => `Q${x.id} [${x.type}${x.priorite !== 'normale' ? ', ' + x.priorite : ''}] ${x.titre} (${x.project_id || '-'}, depuis ${String(x.cree_le).slice(0, 16)})`));
    f['Panneau En cours'] = essai(() => { const e = enCoursPanneau.instantane(ok); return { agents: e.agents.map(a => `${a.titre} (${a.projet}, ${a.etat}${a.moteur ? ', ' + a.moteur : ''})`), taches: e.taches.map(t => `#${t.id} ${t.titre} (${t.etat}, essai ${t.essais}/${t.max_essais})`),
      processus: e.processus.map(p => `${p.origine || '?'} · ${p.projet_nom || '-'} · ${String(p.commande || p.cmd || p.nom || '').slice(0, 100)}`), orphelins: e.orphelins, commandes_pc: e.pc.length, travaux: e.travaux.length, finis_24h: e.compte_finis, echecs_24h: e.compte_echecs }; });
    f['Taux d’échec sur 7 jours (Claude)'] = essai(() => runner.fia.tauxEchec({ heures: 168, provider: 'claude' }));
    f['Tâches bloquées ou en alerte'] = essai(() => db.raw.prepare(`SELECT id, project_id, titre, etat, essais, updated_at FROM tasks WHERE etat IN ('bloque', 'alerte') ORDER BY id DESC LIMIT 40`).all().filter(x => ok(x.project_id)).map(x => `#${x.id} [${x.project_id}] ${x.titre} : ${x.etat}, ${x.essais} essai(s), ${String(x.updated_at).slice(0, 16)}`));
    f['Tâches de la semaine (état)'] = essai(() => db.raw.prepare(`SELECT etat, COUNT(*) n FROM tasks WHERE created_at >= ? GROUP BY etat`).all(depuis));
    f['Exécutions en échec de la semaine'] = essai(() => db.raw.prepare(`SELECT r.id, r.project_id, r.provider, r.kind, substr(r.erreur, 1, 160) erreur, r.started_at FROM runs r WHERE r.ok = 0 AND (r.arret IS NULL OR r.arret = 0) AND r.started_at >= ? ORDER BY r.id DESC LIMIT 60`).all(depuis).filter(x => ok(x.project_id)).map(x => `${String(x.started_at).slice(0, 16)} [${x.project_id}] ${x.provider} ${x.kind} : ${x.erreur || '?'}`));
    f['Routines (dernier passage)'] = essai(() => routines.list().map(r => `${r.id} (${r.quand}${r.actif === false ? ', désactivée' : ''}) : ${r.dernier ? `${r.dernier.jour}${r.dernier.task_id ? ' tâche #' + r.dernier.task_id : ''}` : 'jamais passée'}`));
    // Journal du garde (29/11) : l'auditeur ne peut pas lire garde-refus.jsonl (règle du garde) ; le serveur lui écrit les
    // dernières entrées des TROIS journaux (refus, demandes d'accord, décisions), avec fil et cible, sans limite de date
    // (avant : refus seuls, 7 jours, sans cible). Projets sensibles exclus.
    f['Journal du garde (150 dernières entrées : refus, demandes, décisions)'] = essai(() => {
      const l = journalGarde.lire({ limit: 150, visible: e => ok(e.projet) });
      const compte = l.reduce((m, e) => { const k = e.decision === 'refusé' ? 'refus' : e.decision === 'demandé' ? 'demandes' : 'décisions'; m[k] = (m[k] || 0) + 1; return m; }, {});
      return [`Répartition : ${Object.entries(compte).map(([k, n]) => `${n} ${k}`).join(', ') || 'aucune entrée'} ; depuis ${l.length ? String(l.at(-1).at).slice(0, 16) : '-'}`,
        ...l.map(e => `${String(e.at).slice(0, 16)} ${e.decision} · ${e.outil} [${e.projet || '-'}${e.fil ? ' · fil ' + String(e.fil).slice(0, 8) : ''}] ${e.cible ? `« ${String(e.cible).slice(0, 120)} » ` : ''}: ${String(e.regle || '').slice(0, 160)}`)];
    });
    f['Journaux lisibles directement'] = [`Garde : ${JOURNAUX}`, conf.journal_serveur ? `Serveur : ${abs(conf.journal_serveur)}` : null, conf.brut ? `Santé des archives : ${join(abs(conf.brut), 'logs', 'archives')}` : null, `Résultats de tests : ${join(ROOT, 'test', 'resultats')} et ${join(ROOT, 'docs')} (rapport-tests-*)`].filter(Boolean);
    return f;
  } });
try { rolesPermanents.assurer(); } catch (e) { console.error('rôles permanents :', e.message); }
// Auto-amélioration (29/11, server/auto-amelioration.mjs) : signaux lus sur le bus, skills écrits par le serveur après
// contrôles, fiches « Jacquard Évolution » dans jacquard-next/donnees/evolution, une ligne dans le fil concerné.
const autoAm = createAutoAmelioration({ db, competences, runner, lancerAudit: o => rolesPermanents.lancer('auditeur', o),
  dossierEvolution: () => join(db.getProject(PROJET_EVOLUTION) ? contexte.projectDir(PROJET_EVOLUTION) : (process.env.JACQUARD_TEST_DIR || join(ROOT, 'data')), 'donnees', 'evolution'),
  journal: (texte, pid) => { try { runner.logActivity({ project_id: pid || PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
// Filet anti-boucle (06/12, server/gaspillage.mjs) : fil relancé sans progrès au-delà du seuil → une fiche Évolution.
runner.crochets.pcEnLigne = () => pcEnLigne(); // point 20 (07/12) : accès PC absent → « non vérifiable ici »
runner.crochets.ficheTourVide = o => autoAm.evolution({ titre: o.titre, constat: o.constat, proposition: o.proposition, gravite: 'genant', origine: 'serveur', project_id: o.thread?.project_id || null, thread_id: o.thread?.id || null, prevenirFil: false }); // point 19 (07/12)
runner.crochets.ficheRelances = o => autoAm.evolution({ titre: o.titre, constat: o.constat, proposition: o.proposition, gravite: 'genant', origine: 'serveur', project_id: o.thread?.project_id || null, thread_id: o.thread?.id || null, prevenirFil: false });
// Erreurs et refus du garde remontés d'office (30/11, server/feedback-erreurs.mjs) : refus et cartes (journal du garde,
// sans toucher au garde), tours en échec, outils en erreur, fournisseurs, erreurs JS de l'interface → fiches Jacquard
// Évolution regroupées (refus normaux comptés à part), vue de la semaine, point du matin, banc et passage de nuit.
// Réglages : jacquard.yaml / local.yaml › feedback_erreurs (actif, nuit, fiches_par_heure…).
const feedbackErreurs = createFeedbackErreurs({ db, autoAm, runner, journaux: JOURNAUX,
  dossierEvolution: () => join(db.getProject(PROJET_EVOLUTION) ? contexte.projectDir(PROJET_EVOLUTION) : (process.env.JACQUARD_TEST_DIR || join(ROOT, 'data')), 'donnees', 'evolution'),
  dossierBanc: () => join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'banc-nuit'),
  reglages: () => ({ ...(conf.feedback_erreurs || {}), ...(LOCAL.feedback_erreurs || {}) }),
  journal: (texte, pid) => { try { runner.logActivity({ project_id: pid || PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
feedbackErreurs.demarrer(Number(process.env.JACQUARD_FEEDBACK_MS) || 5000);
// Boîte « Retours → Évolution » (30/11, server/retours-evolution.mjs) : TOUTES les sources (erreurs, garde, 👎, critiques,
// rétrospectives, banc, bouton « Envoyer à Évolution », outils d'agents) dans les fiches de Jacquard Évolution, avec leur source
// et leur lien ; rien d'un projet sensible ne sort (résumé neutre). Branché sur autoAm.evolution (toutes les sources y passent).
const retours = createRetoursEvolution({ db, autoAm, runner, fermeture: createFermetureFiches({ autoAm, root: ROOT, resultatsTests: () => resultatsEnregistres(db), tourActif: () => (runner.running?.size || 0) > 0, journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } }),
  dossierEvolution: () => join(db.getProject(PROJET_EVOLUTION) ? contexte.projectDir(PROJET_EVOLUTION) : (process.env.JACQUARD_TEST_DIR || join(ROOT, 'data')), 'donnees', 'evolution'),
  dossierBanc: () => join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'banc-nuit'),
  journal: (texte, pid) => { try { runner.logActivity({ project_id: pid || PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } }).brancher();
retours.demarrer();
// Avis de l’utilisateur sur chaque réponse (02/12, server/avis.mjs) : 👍 / 👎 sous la réponse, ou déduit de son message suivant ;
// un 👎 devient un retour pour Évolution, le bouton nourrit le classement vivant.
const avis = createAvis({ db, retours, classement, emit: ev => runner.emit(ev) });
runner.bus.on('ev', ev => { if (ev?.type === 'message' && ev.message?.role === 'user') { try { avis.surMessage(ev); } catch (e) { console.error('avis', e.message); } } });
// Pilote Évolution (30/11, server/pilote-evolution.mjs) : fiches prioritaires → un chantier par fiche → tests ciblés + garde,
// essai de démarrage, banc si l'interface change, relecture de l'Auditeur → livré dans next → résumé, « ok next ».
// Interrupteur : Réglages du projet › Évolution ; réglages : jacquard.yaml / local.yaml › evolution.
function moteursDuRole(role, preferences, project, secoursAuto = true) {
  const { candidats } = candidatsDuRole({ preferences, role, project, byId: getProviders().byId, secoursAuto, completer: true,
    resolveChain: runner.resolveChain, accepte: c => runner.sante.etat(c.provider, { model: c.model }).rang < 2 });
  return candidats.map(c => c.provider.id + ':' + c.model);
}
const appelerMoteurDirect = createAppelMoteur({ db, getProviders, disponible: p => runner.sante.disponible(p) });
async function appelerMoteur(options) {
  const id = String(options.selection || '').split(':')[0];
  if (options.run?.kind !== 'tri_fiche' || !getProviders().pauses[id]) return appelerMoteurDirect(options);
  let chain;
  try { chain = runner.resolveChain(options.selection, { role: 'tri', project: db.getProject(options.run.project_id) }); }
  catch (e) { return { ok: false, raison: e.message }; }
  let resultat;
  for (const { provider, model } of chain) {
    resultat = await appelerMoteurDirect({ ...options, selection: `${provider.id}:${model}` });
    if (resultat.ok || options.signal?.aborted) break;
  }
  return resultat;
}
const pilote = createPiloteEvolution({ placesAgents: filsReglables.effectif, charge: chargeNas, db, runner, autoAm, retours, attente, root: ROOT, miseEnServiceAttend: () => { try { return miseEnServiceAuto.attend(); } catch { return false; } }, // 07/12 : livraison au fil de l'eau // attente : carte « noyau » de la semaine (03/12)
   chantiers: runner.chantiers, dbPath: abs(conf.base || 'data/jacquard.db'),
  lancerAudit: o => rolesPermanents.lancer('auditeur', o),
  // Relecture croisée (03/12, server/relecture-croisee.mjs) : autres moteurs que le codeur, en parallèle, lecture seule.
  appelerMoteur, classement, moteursDuRole: (role, prefs, secoursAuto) => moteursDuRole(role, prefs, db.getProject(PROJET_EVOLUTION), secoursAuto), typesFournisseurs: () => { try { return Object.fromEntries(getProviders().list.map(p => [p.id, p.type])); } catch { return {}; } },
  fournisseursActifs: () => {
    const { list, pauses } = getProviders();
    return Object.keys(pauses).length ? list.filter(p => !p.local).map(p => p.id) : null;
  },

  dossierEvolution: () => join(db.getProject(PROJET_EVOLUTION) ? contexte.projectDir(PROJET_EVOLUTION) : (process.env.JACQUARD_TEST_DIR || join(ROOT, 'data')), 'donnees', 'evolution'),
  dossierBanc: () => join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'banc-nuit'),
  reglages: () => ({ ...(conf.evolution || {}), ...(LOCAL.evolution || {}) }), fileNext: fileNextDe({ db, runner, maxVerts: () => LOCAL.file_next?.max_verts ?? conf.file_next?.max_verts ?? 3 }),
  journal: (texte, pid) => { try { runner.logActivity({ project_id: pid || PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
pilote.demarrer();
runner.crochets.etatLotEvolution = pilote.etatLot;
// Branches vertes → file next d'elles-mêmes (03/12, server/file-next-auto.mjs) : chantier aux tests verts, livrer_chantier,
// rattrapage toutes les 30 min. Jamais de déploiement : le lot attend « ok next ».
const fileNextAuto = createFileNextAuto({ db, fileNext: fileNextDe({ db, runner }), root: ROOT, chantiers: runner.chantiers, estLotPilote: th => !!pilote.lotDuFil(th),
  emit: ev => runner.emit(ev), journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
runner.bus.on('ev', ev => fileNextAuto.observer(ev));
// Recalage après chaque mise en service (03/12, server/recalage-file.mjs) : les lots encore en attente sont recalés sur le
// nouveau master ; conflit ou tests rouges → sortis de la file, chantier à refaire, fiche rouverte ; sinon revérifiés.
// Porte qui refuse un lot (10/12, server/retour-porte.mjs) : sortie exacte dans la fiche + fil du chantier relancé ; dépôts
// d'une porte hors serveur (intégration groupée) dans data/retours-porte/*.json, lus chaque minute.
const retourPorte = createRetourPorte({ resoudreFil: id => resoudreFil(db, id) /* lot hors file : fil retrouvé par sa branche chantier/<id> (10/12) */, dossier: () => join(ROOT, 'data', 'deploiements', 'retours-porte') /* intouchable par les agents (protege.yaml) : seule la porte y dépose (10/12) */, dossierFiches: () => { try { return join(db.getProject(PROJET_EVOLUTION) ? contexte.projectDir(PROJET_EVOLUTION) : (process.env.JACQUARD_TEST_DIR || join(ROOT, 'data')), 'donnees', 'evolution'); } catch { return null; } },
  prevenir: prevenirFil({ db, runner }), suivreFiche: (id, o) => autoAm.suivreFiche(id, o),
  trouverLot: ({ id, branche }) => { const ls = fileNextDe({ db, runner }).lots(); return ls.filter(l => (id != null && l.id === Number(id)) || (branche && l.branche === branche)).sort((a, b) => b.id - a.id)[0] || null; },
  journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
{ const i = setInterval(() => { try { retourPorte.passer(); } catch (e) { console.error('retours de porte', e.message); } }, 60e3); i.unref?.(); }
const recalage = createRecalageFile({ fileNext: fileNextDe({ db, runner }), root: ROOT,
  base: () => { try { return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).trim() || 'master'; } catch { return 'master'; } },
  relancerTests: o => pilote.relancerTests(o), emit: ev => runner.emit(ev), agentActif: l => !!(l.fil && runner.running?.has?.(l.fil)),
  aRefaire: (l, raison, { sortie = '' } = {}) => {
    try { pilote.aRefaire(l.id, raison); } catch {}
    // Retour exact au fil du chantier (relancé) et dans la fiche (10/12, server/retour-porte.mjs).
    const rp = retourPorte.signaler({ lot: l, porte: 'recalage de la file next', raison, sortie });
    const r = l.fiche ? (rp.fiche ? { ok: true } : autoAm.suivreFiche(l.fiche, { statut: 'nouveau', raison, par: 'recalage' })) : null;
    if (!r?.ok) autoAm.evolution({ titre: `Recalage impossible : « ${String(l.titre).slice(0, 80)} » (${l.branche}) à refaire sur le nouveau master`, constat: raison, gravite: 'genant', origine: 'serveur', prevenirFil: false });
  },
  journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
fileNextDe({ db, runner }).reglerApresService(() => { recalage.lancer().catch(e => console.error('recalage file next', e.message)); });
{ const i = setInterval(() => { try { if (fileNextDe({ db, runner }).voir().lots.some(l => l.etat === 'a_reverifier')) recalage.lancer().catch(() => {}); } catch {} }, 30 * 60e3); i.unref?.(); }
// File next pleine (03/12) : une seule ligne dans « En attente de toi », écartée quand la file redescend.
const alerteFilePleine = createAlerteFilePleine({ db, fileNext: fileNextDe({ db, runner }), attente, demande: false, journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
runner.bus.on('ev', ev => { if (ev?.type === 'file-next') { try { alerteFilePleine.verifier(ev.doublons?.length ? { raison: ev.doublons.map(d => `lot ${d.lot} (${d.branche}) déjà en service sous ${d.sous}`).join(' ; ') } : {}); } catch (e) { console.error('file next pleine', e.message); } } });
// Lots déjà en service sous un autre sha (06/12 : 888770a4 et ebf4993a recopiés dans master, 3 jours dans la file) : retirés
// d'office au démarrage puis toutes les 30 min ; leur place revient au Pilote et la demande « ok next » se ferme avec le sha.
{ const doublons = () => recalage.retirerDoublons().catch(e => console.error('file next (doublons)', e.message));
  const t = setTimeout(doublons, 90e3); t.unref?.(); const i = setInterval(doublons, 30 * 60e3); i.unref?.(); }
// File de déploiement (audit croisé du 03/12) : verrou laissé par un redémarrage pendant un déploiement non abouti → libéré.
{ const m = setTimeout(() => { try { fileNextDe({ db, runner }).recupererAuDemarrage({ journal: texte => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} },
  abouti: l => { if (!l.deploye_commit) return null; try { execFileSync('git', ['merge-base', '--is-ancestor', l.deploye_commit, 'HEAD'], { cwd: ROOT, stdio: 'ignore', windowsHide: true, timeout: 20000 }); return true; } catch { return false; } } }); } catch (e) { console.error('file next au démarrage', e.message); } }, 5000); m.unref?.(); }
{ const r = () => { try { fileNextAuto.rattraper(); } catch (e) { console.error('rattrapage file next', e.message); } }; const m = setTimeout(r, 6000); m.unref?.(); const i = setInterval(r, 30 * 60e3); i.unref?.(); }
// Deuxième avis (03/12, outil deuxieme_avis) : Codex et Gemini en parallèle sur un plan d'Évolution, lecture seule, synthèse.
const deuxiemeAvis = createDeuxiemeAvis({ appeler: appelerMoteur, reglages: () => ({ ...(conf.evolution?.deuxieme_avis || {}), ...(LOCAL.evolution?.deuxieme_avis || {}) }),
  quota: () => { try { return { depasse: !!pilote.quotaMesure().depasse }; } catch { return { depasse: true }; } }, classement, // mesuré à l'appel (pas l'état figé du passage)
  journal: t => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte: t }); } catch {} } });
// Mise en service seule « si vert » (P2, 02/12, server/mise-en-service-auto.mjs) : inactive tant que protege.yaml (version
// en service) dit accord_deploiement.mode: ok_next. Même chemin que deployer_next (promo.appliquer), résumé après coup.
const miseEnServiceAuto = createMiseEnServiceAuto({ db, root: ROOT, promo: () => promo, protegeYaml: () => maj.tryGit(['show', 'HEAD:config/protege.yaml']) || '',
  sante: () => sante().ok === true, santeProfonde: () => santeProfonde.verifier(), autoAm, suiteNuit: () => { try { return pilote.etat().suite_nuit; } catch { return null; } }, emit: ev => runner.emit(ev),
  journal: t => { try { runner.logActivity({ project_id: PROJET_EVOLUTION, agent: 'jacquard', texte: t }); } catch {} } });
miseEnServiceAuto.demarrer();
// Rangements du démarrage (01/12, réversibles) pour le panneau de droite : lots « zombies » du Pilote coupé (tâche « à faire »
// dont le chantier est déjà dans next → « faite ailleurs »), puis les fils déjà finis avant le lot E marqués résolus.
{ const m = setTimeout(() => { try { pilote.rangerZombies(); } catch (e) { console.error('rangement des lots zombies', e.message); } try { cycleFil.rattraper(); } catch (e) { console.error('rattrapage des fils résolus', e.message); } }, Number(process.env.JACQUARD_RANGEMENT_MS ?? 4000)); m.unref?.(); }
// Bugs signalés par les agents (signaler_bug_harnais) : aussi une remontée (les erreurs 500 arrivent déjà par le bus).
{ const remonter = remontees.remonter; remontees.remonter = spec => { const r = remonter(spec); if ((spec?.source || 'agent') !== 'serveur') { try { feedbackErreurs.bugSignale({ outil: spec.outil, erreur: spec.erreur, projet: spec.from, fil: spec.th }); } catch {} } return r; }; }
// Rétrospective automatique (29/11, server/retrospective.mjs) : fin de tâche / de fil / de projet non trivial → une passe
// d'un petit modèle sur un résumé compact → skill auto, fiche Évolution ou leçon (via autoAm). Réglages : jacquard.yaml › retrospective.
const retro = createRetrospective({ db, runner, autoAm, lecons: runner.lecons, getProviders, resolveChain: (...a) => runner.resolveChain(...a), disponible: p => runner.sante.disponible(p),
  reglages: () => ({ ...(conf.retrospective || {}), ...(LOCAL.retrospective || {}) }), ignorer: t => !!rolesPermanents.roleDuFil(t.id), surVerdict: o => classement.retrospective(o),
  journal: (texte, pid) => { try { runner.logActivity({ project_id: pid || PROJET_EVOLUTION, agent: 'jacquard', texte }); } catch {} } });
// Suggestion de prochain message dans la saisie (29/11, server/suggestion.mjs) : texte proposé seulement, route de l'interface.
const suggestion = createSuggestion({ db, runner, getProviders, resolveChain: (...a) => runner.resolveChain(...a), disponible: p => runner.sante.disponible(p), reglages: () => ({ ...(conf.suggestion || {}), ...(LOCAL.suggestion || {}) }) });
// Veilleur proactif (lot A, 06/12, server/veilleur.mjs) : 08:00 et 19:00 (réglable), mails 24 h + agenda 48 h + rappels +
// mémoire → au plus 5 propositions (gestes) dans « En attente de toi », une notification sans contenu. Lecture seule : aucun
// envoi, aucun brouillon, aucun outil d'agent. Réglages : jacquard.yaml / local.yaml › veilleur (actif, heures, max).
// Objectifs longs (lot B, 06/12, server/objectifs.mjs) : objectifs + jalons à critère vérifiable, plan proposé puis relu par
// un autre moteur (jamais appliqué sans l’utilisateur), bilan hebdomadaire dans « En attente de toi ». Copie lisible dans Suivi.
const objectifs = createObjectifs({ db, attente, notifier: (o, n) => notifier(o, n),
  dossier: () => conf.suivi ? join(abs(conf.suivi), 'objectifs') : join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'objectifs'),
  dossierPrive: () => conf.suivi ? join(abs(conf.suivi), '_prive', 'objectifs') : join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'objectifs', '_prive'),
  appelerModele: o => appelerModele({ ...o, db, getProviders, resolveChain: (...a) => runner.resolveChain(...a) }),
  moteurDuFil: tid => { if (!tid) return null; try { const r = db.raw.prepare(`SELECT provider, model FROM runs WHERE thread_id = ? AND kind IS NOT 'suggestion' ORDER BY id DESC LIMIT 1`).get(tid); return r?.provider ? `${r.provider}:${r.model || ''}` : null; } catch { return null; } },
  estN3: t => { try { return detecteurN3(confPrive(ROOT)).test(t); } catch { return false; } },
  reglages: () => ({ ...(conf.objectifs || {}), ...(LOCAL.objectifs || {}) }),
  journal: (texte, niveau = 'info') => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte, niveau }); } catch {} } });
// « Oublie X » (lot E, 06/12, server/memoire-oubli.mjs) : retire un souvenir de toutes les mémoires (profil, Suivi, memoire.md
// et memoire/*.md des projets), sur demande de l’utilisateur, en deux temps (aperçu puis confirmation). Journal sans contenu.
const oubli = createOubli({
  fichiers: () => {
    const out = [];
    const suivi = conf.suivi ? abs(conf.suivi) : null;
    const etiq = f => suivi && f.startsWith(suivi) ? `Suivi/${relative(suivi, f).replace(/\\/g, '/')}` : basename(f);
    for (const f of (conf.profil || []).map(x => abs(x))) out.push({ chemin: f, etiquette: etiq(f) });
    if (suivi) for (const f of mdDe(suivi)) out.push({ chemin: f, etiquette: etiq(f), prive: /[\\/]_prive[\\/]/.test(f) });
    for (const p of db.listProjects()) {
      let d; try { d = contexte.projectDir(p.id); } catch { continue; }
      for (const n of ['memoire.md', 'memoire.propose.md']) out.push({ chemin: join(d, n), etiquette: `${p.name}/${n}` });
      for (const f of mdDe(join(d, 'memoire'))) out.push({ chemin: f, etiquette: `${p.name}/memoire/${basename(f)}` });
    }
    return out;
  },
  registre: abs('data/memoire-oublis.jsonl'),
  journal: texte => { try { contexte.journal('jacquard', texte); } catch {} try { runner.logActivity({ agent: 'jacquard', texte }); } catch {} },
});
// Comptes externes (lot D, 06/12) : boîte IMAP, agenda CalDAV / .ics (lecture seule, par chercher_mails / lire_mail /
// lire_agenda) et clés des services déclarés dans config/services-cles.yaml (par services_nas). Secrets chiffrés hors de
// portée des agents ; Réglages › Comptes et clés.
const routesComptesExternes = createRoutesComptesExternes({ root: ROOT, json: (r, c, o) => json(r, c, o), readBody: r => readBody(r), audit: (r, x) => securite.audit(r, x), reservesEnPlus: () => { try { return gmail.comptes(); } catch { return []; } } });
const routesObjectifs = createRoutesObjectifs({ store: () => objectifs, json: (r, c, o) => json(r, c, o), readBody: r => readBody(r), audit: (r, x) => securite.audit(r, x) });
setInterval(() => { if (!instance.actif('routines')) return; try { objectifs.tick(); } catch (e) { console.error('objectifs', e.message); } }, 60e3).unref?.();
// Telegram (lot F, 06/12, server/telegram.mjs) : bot officiel en long polling (aucun port ouvert), relié à la conversation
// principale. Seul l'identifiant Telegram de l’utilisateur est accepté ; un message reçu par là ne vaut jamais accord (il ne passe
// pas par la route de l'interface). Jeton chiffré hors de portée des agents (Réglages › Connecteurs › Telegram).
const reglagesTelegram = () => ({ autorise: comptesExternesPartages().lire('telegram')?.autorise || null, adresse: LOCAL.telegram?.adresse || conf.telegram?.adresse || '' });
const adaptateurTg = () => { try { const c = comptesExternesPartages().pourConnexion('telegram'); return c?.secret ? adaptateurTelegram({ jeton: c.secret, base: process.env.JACQUARD_TELEGRAM_API || 'https://api.telegram.org' }) : null; } catch { return null; } };
const telegram = createPasserelle({ adaptateur: adaptateurTg, reglages: reglagesTelegram, db, runner, filPrincipal: () => db.coordinatorThread('jacquard'),
  estN3: t => { try { return detecteurN3(confPrive(ROOT)).test(t); } catch { return false; } },
  journal: texte => { try { runner.logActivity({ agent: 'jacquard', texte }); } catch {} } });
runner.bus.on('ev', ev => { telegram.surEvenement(ev).catch(() => {}); });
if (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TELEGRAM === '1') setTimeout(() => { telegram.demarrer({ actifFn: () => instance.actif('routines') && (LOCAL.telegram?.actif ?? conf.telegram?.actif) === true }).catch(e => console.error('telegram', e.message)); }, 20e3).unref?.();
// Messagerie pour la veille et le bot (13/12) : compteurs toujours ; contenu seulement là où les réglages d'accès IA le
// permettent (compte en « auto » ou conversation autorisée « toujours »), lecture notée dans « Ce que Jacquard a lu ».
const lecturesNoteesBot = new Map();
const apercuBoite = declencheur => { try { return apercuMessagerie({ boite: routesBoite.boite(), acces: routesBoite.acces(), declencheur, dejaNotes: lecturesNoteesBot, modele: declencheur === 'veille' ? 'veilleur (petit modèle)' : 'bot Jacquard (modèle du fil)' }); } catch { return null; } };
// « En attente de toi » pour le point du bot (comme le panneau) : demandes ouvertes hors « À plus tard », hors projets sensibles et
// N3 ; tâches de fond bloquées ou en alerte (hors reports). Lecture seule.
function attentePourPoint() {
  const n3 = (() => { try { return detecteurN3(confPrive(ROOT)); } catch { return null; } })();
  const sensible = pid => { if (!pid) return false; try { return !!db.getProject(pid)?.sensible || db.ancestors(pid).some(a => a.sensible); } catch { return false; } };
  // « Peut attendre » : même règle que le panneau (web/attente-tri.js peutAttendre + web/demandes-boite.js raisonsImportante).
  const demandes = db.raw.prepare(`SELECT id, cle, type, titre, priorite, project_id, thread_id, statut, cree_le, detail FROM demandes WHERE statut = 'ouverte' AND COALESCE(owner, 'proprio') = 'proprio'
    AND id NOT IN (SELECT demande_id FROM attente_plus_tard) ORDER BY id DESC LIMIT 200`).all().filter(d => !sensible(d.project_id) && !n3?.test(d.titre || ''))
    .map(d => { let detail = null; try { detail = d.detail ? JSON.parse(d.detail) : null; } catch {} const x = { ...d, detail };
      return { id: d.id, type: d.type, titre: d.titre, priorite: d.priorite, veilleur: /^veilleur:/.test(d.cle || ''), attendre: peutAttendre(x, { raisons: raisonsImportante(x) }) }; });
  let taches = []; try { taches = attente.tachesEnAttente().filter(t => !t.plus_tard && ['bloque', 'alerte'].includes(t.etat) && !sensible(t.project_id) && !n3?.test(t.titre || '')); } catch {}
  return { demandes, taches };
}
const veilleur = createVeilleur({ db, getProviders, resolveChain: (...a) => runner.resolveChain(...a),
  deposer: s => attente.deposer(s), notifier: (o, n) => notifier(o, n),
  // Le point de chaque passage, aussi dans la conversation du bot de l’utilisateur (docs/bot.md).
  posterBilan: (texte, meta) => { const b = botJacquard; if (!b) return; b.filDe('proprio', 'jacquard'); b.poster('proprio', texte, { point: meta?.veilleur || true }); },
  estN3: t => { try { return detecteurN3(confPrive(ROOT)).test(t); } catch { return false; } },
  sources: { fils: (r, depuis) => botJacquard ? botJacquard.etatDesFils({ racine: 'jacquard', depuis, limite: 40 }) : [], messagerie: () => apercuBoite('veille'),
   attente: () => attentePourPoint(),
   ...sourcesVeilleur({ gmail: gmailAgent, db, profil: () => (conf.profil || []).map(f => abs(f)), jalons: n => objectifs.jalonsProches(n),
    dossiersMemoire: () => db.raw.prepare(`SELECT id FROM projects WHERE archive = 0 AND COALESCE(sensible, 0) = 0`).all()
      .filter(p => { try { return !db.ancestors(p.id).some(a => a.sensible); } catch { return false; } }).slice(0, 40)
      .map(p => { try { return join(contexte.projectDir(p.id), 'memoire'); } catch { return null; } }).filter(Boolean) }) },
  reglages: () => ({ ...(conf.veilleur || {}), ...(LOCAL.veilleur || {}) }),
  journal: (texte, niveau = 'info') => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte, niveau }); } catch {} } });
const tickVeilleur = () => { if (!instance.actif('routines')) return; try { veilleur.tick()?.catch?.(e => console.error('veilleur', e.message)); } catch (e) { console.error('veilleur', e.message); } };
setTimeout(tickVeilleur, 45e3).unref?.(); // rattrapage au démarrage (une fois, le créneau le plus récent)
setInterval(tickVeilleur, 60e3).unref?.();
// Bot Jacquard (13/12, server/bot.mjs, docs/bot.md) : conversation d'assistant perso en haut du menu, une par personne.
// Modèle léger par défaut (rôle « simple » des règles) ; consigne à chaque tour (crochet consigneFil) ; traducteur des fins
// de tour en phrases simples ; « fais-moi le point » = passage du veilleur à la demande (route des messages).
const modelesBot = () => { const r = { ...(conf.bot || {}), ...(LOCAL.bot || {}) }; return Array.isArray(r.modeles) && r.modeles.length ? r.modeles.map(String) : (getRegles()?.roles?.simple || []); };
botJacquard = createBot({ db, runner, cycleFil, regles: () => getRegles(), reglages: () => ({ ...(conf.bot || {}), ...(LOCAL.bot || {}) }),
  lienFil: (p, t) => lienFil(p, t),
  appeler: ({ systeme, prompt }) => appelerModele({ modeles: modelesBot(), getProviders, resolveChain: (...a) => runner.resolveChain(...a), db, kind: 'bot', systeme, prompt, delai_s: 30, effort: 'low' }),
  messagerie: proprio => proprio === 'proprio' ? texteApercu(apercuBoite('bot Jacquard')) : '',
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte }); } catch {} } });
runner.crochets.consigneFil = th => botJacquard?.estBot(th.id) ? botJacquard.consigneTour(th) : null;
runner.bus.on('ev', ev => { try { botJacquard?.surEvenement(ev); } catch (e) { console.error('bot', e.message); } });
const workflows = createWorkflows({ db, contexte, orchestration, runner, notifier: (th, texte) => reveiller(th, texte), ouvrirDemande: (cle, o) => { demande.ouvrir(cle, o); runner.emit({ type: 'competence', project_id: o.project_id }); } });

// Réveiller un fil avec un message : donné en cours de route s'il travaille, sinon un nouveau tour.
// Bornes : 10 réveils automatiques par fil et par heure (pas de ping-pong sans fin entre agents).
// Coordinateurs (fil principal, Pilotes) : un message automatique ne réveille un tour de modèle que si une ACTION est
// attendue (suite demandée au lancement, question qui attend une réponse). Sinon il est rangé dans le fil, sans tour :
// le coordinateur le lira au prochain message de l’utilisateur (A11, audit du 25/11 : 0,5 à 5 $ par réveil inutile).
const reveils = new Map();
// Réveil différé (point 23, server/reveil-differe.mjs) : à l'heure dite, le fil est relu ; au travail, archivé ou
// coordinateur sans action attendue → rien (les messages restent lisibles dans le fil).
const reveilsDifferes = createReveilsDifferes({ ordonnanceur, relancer: (id, o) => {
  const x = db.getThread(id); if (!x || x.archive || runner.running.has(id)) return;
  if (x.etat_orch === 'arrete' || !instance.actif('routines')) return;
  if (x.project_id === PROJET_EVOLUTION && !pilote.actif() && (x.kind === 'coordinateur' || pilote.lotDuFil(id))) return;
  if (x.kind === 'coordinateur' && !o.action) return;
  reveiller(id, TEXTE_REVEIL_DIFFERE, 'jacquard', { action: true, consigne: o.consigne || TEXTE_REVEIL_DIFFERE, consigneAgent: o.consigneAgent });
} });
// ranger (lot 3 de l'audit tokens, 07/12) : message sans rien de nouveau (tri sans modèle de server/orchestration.mjs) →
// rangé dans le fil, lisible au prochain tour, sans réveiller le modèle (ni compter dans la limite de réveils).
function reveiller(threadId, texte, author = 'jacquard', { action = false, consigne = null, consigneAgent = null, ranger = false } = {}) {
  const t = db.getThread(threadId);
  if (!t) return false;
  if (ranger && !runner.running.has(t.id)) {
    const m = db.addMessage({ thread_id: t.id, role: 'user', author, content: texte, meta: { automatique: true, action: false, range: true } });
    archive.record(m, t); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: 'Compte rendu sans rien de nouveau rangé dans le fil, sans réveiller le modèle (lisible au prochain tour)' });
    return true;
  }
  const k =`${threadId}:${new Date().toISOString().slice(0, 13)}`;
  const n = (reveils.get(k) || 0) + 1; reveils.set(k, n);
  if (n > 10) {
    // Point 23 Astrolab (07/12) : la limite ne perd plus rien. Avant, « return false » jetait le compte rendu (déjà retiré de la
    // file de l'orchestration). Fil au travail : glissé dans son tour ; sinon gardé dans le fil, et UN réveil à l'heure suivante.
    if (runner.running.has(t.id)) { runner.enqueue(t, texte, 'auto', author); return true; }
    const m = db.addMessage({ thread_id: t.id, role: 'user', author, content: texte, meta: { automatique: true, action, differe: true } });
    archive.record(m, t); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    const d = reveilsDifferes.differer(t.id, { action: action || t.kind !== 'coordinateur', consigne, consigneAgent });
    if (d.nouveau) runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: `Limite de réveils automatiques atteinte pour cette heure : messages gardés dans le fil, réveil à ${d.a.slice(11, 16)} UTC`, niveau: 'alerte' });
    return true;
  }
  if (t.kind === 'coordinateur') {
    if (runner.running.has(t.id) && action) { runner.enqueue(t, texte, 'auto', author); return true; }
    const m = db.addMessage({ thread_id: t.id, role: 'user', author, content: texte, meta: { automatique: true, action } });
    archive.record(m, t); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m });
    if (!action || runner.running.has(t.id)) { runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: 'Message automatique rangé dans le fil, sans réveiller le coordinateur (aucune action attendue)' }); return true; }
    runner.runTurn({ thread: db.getThread(t.id), sel: 'auto', author: 'jacquard', text: consigne || '(Message automatique ci-dessus : fais la suite attendue, brièvement.)', extraSystem: consigneAgent || '' }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
    return true;
  }
  if (runner.running.has(t.id)) { runner.enqueue(t, texte, 'auto', author); return true; }
  // Fil délégué réveillé par le retour de ses fils : il garde le modèle qu'on lui avait donné (ex. haiku), pas le modèle par défaut.
  const selReveil = t.parent_thread_id && t.provider && t.model ? `${t.provider}:${t.model}` : 'auto';
  runner.runTurn({ thread: t, sel: selReveil, text: texte, author, extraSystem: consigneAgent || '' }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
  return true;
}
function deliverMail({ from_project, from_thread, to_project, texte, attend_reponse = false, passer_la_main = false, rattacher_sous_fils = null, livrable = null }) {
  const target = db.getProject(to_project);
  if (!target) throw new Error(`projet inconnu : ${to_project}`);
  const mail = db.sendMail({ from_project, from_thread, to_project, texte });
  const coord = db.coordinatorThread(to_project);
  const from = db.getProject(from_project);
  // Passage de main (fiches 9 et 10, 07/12) : rattache les sous-fils en cours au coordinateur destinataire et transfère le registre pilotes.
  let rattaches = [];
  const estPassage = !!passer_la_main || Array.isArray(rattacher_sous_fils) || estPassageDeMain(texte);
  if (from_thread && coord && coord.id !== from_thread && orchestration?.rattacherSousFils && (estPassage || target.parent_id === from_project)) {
    rattaches = orchestration.rattacherSousFils(from_thread, coord.id, { fils: Array.isArray(rattacher_sous_fils) ? rattacher_sous_fils : null, texte: String(texte || ''), cibleProjet: to_project, tous: !!passer_la_main || estPassageDeMain(texte), livrable }).rattaches || [];
  }
  const noteRatt = rattaches.length ? `\n\n[Jacquard : ${rattaches.length} sous-fil(s) en cours rattaché(s) à ce pilote : ${rattaches.map(x => `« ${x.titre} » (${x.id})`).join(', ')} — leur retour te réveillera directement.]` : '';
  const contenu = `📨 Message du projet « ${from?.name || from_project} » :\n\n${texte}${noteRatt}`;
  const doitReveiller = !!attend_reponse || estPassage || rattaches.length > 0;
  const consigne = attend_reponse
    ? `(Le projet « ${from?.name || from_project} » t'a écrit ci-dessus et attend une réponse : réponds-lui avec ecrire_a_un_projet, brièvement.)`
    : (estPassage || rattaches.length > 0)
      ? '(Passage de main ci-dessus : prends le pilotage. Les sous-fils en cours rattachés te réveilleront directement à leur retour.)'
      : null;
  if (from_project === to_project || !reveiller(coord.id, contenu, `projet:${from_project}`, { action: doitReveiller, consigne })) {
    const msg = db.addMessage({ thread_id: coord.id, role: 'user', author: `projet:${from_project}`, content: contenu, meta: { mail_id: mail.id } });
    archive.record(msg, coord);
    runner.emit({ type: 'message', thread_id: coord.id, project_id: to_project, message: msg });
  }
  runner.emit({ type: 'mail', to_project, from_project });
  runner.logActivity({ project_id: from_project, thread_id: from_thread, agent: from_project, texte: `Écrit au projet ${target.name}${rattaches.length ? ` (${rattaches.length} sous-fil(s) rattaché(s))` : ''}`, detail: { texte } });
  return rattaches.length ? { ...mail, sous_fils_rattaches: rattaches } : mail;
}

async function createProjectFlow(b) {
  const parent = db.getProject(b.parent_id || 'jacquard');
  // Projet créé par un agent à la demande de l’utilisateur (retours du 27/11, point 10) : en Édition (limité à son dossier),
  // sinon le premier travail demandé est refusé. Jamais plus que le parent (un sous-projet d'un projet en Lecture reste en
  // Lecture) ; jamais Exécution d'office ; projet sensible : Lecture.
  const RANG = { lecture: 0, edition: 1, execution: 2 };
  const plafond = parent?.parent_id ? (parent?.niveau || 'lecture') : 'edition'; // sous Jacquard (racine) : Édition
  const niveauAgent = parent?.sensible || b.sensible ? 'lecture' : (RANG[plafond] >= RANG.edition ? 'edition' : 'lecture');
  const p = db.createProject({ name: b.name.trim(), parent_id: parent?.id || 'jacquard', kind: b.kind || 'general', but: b.but || '', description: b.description || '', niveau: b.parAgent ? niveauAgent : (b.niveau || 'lecture'), sensible: !!b.sensible || !!parent?.sensible, architecture: b.architecture || 'pilote' });
  contexte.projectDir(p.id);
  const coord = db.coordinatorThread(p.id);
  contexte.journal(p.id, `Projet créé${b.but ? ` — but : ${b.but}` : ''}`);
  runner.emit({ type: 'project', project: p });
  if (b.rediger !== false) {
    // Jacquard rédige lui-même le contexte et le but du projet, en niveau Édition, limité au dossier du projet.
    const t = db.updateThread(coord.id, { niveau: 'edition' });
    runner.runTurn({
      thread: t, sel: 'auto', role: 'simple', author: 'jacquard', kind: 'redaction',
      text: `Nouveau projet « ${p.name} ».\nBut donné par l’utilisateur : ${b.but || '(non précisé)'}\nDescription : ${b.description || '(aucune)'}\n\n` +
        "Réécris le fichier CONTEXTE.md de ce dossier : un but clair et vérifiable, le contexte utile, ce qui est hors périmètre, les règles propres au projet, et 3 à 5 premières tâches proposées (sans les lancer). " +
        "Utilise l'archive (chercher_archive) si l’utilisateur a déjà parlé de ce sujet. Puis résume en 5 lignes ce que tu as écrit et pose au plus 3 questions utiles.",
    }).then(() => db.updateThread(coord.id, { niveau: null })).catch(e => console.error('rédaction', e.message));
  }
  return { project: p, coordinateur: coord };
}

// Dossiers consultables dans l'onglet Base (lecture seule).
function baseRoots() {
  // Onglets : Projets Jacquard, puis les racines du NAS (Projets, Suivi, Travail, Cours, Etudes, Administratif en noms
  // seulement), l'archive brute (Brut), les skills et la documentation. Conversations et Leçons viennent de la base.
  const r = {}, nomOnglet = { Suivi: 'Suivi (moi)', Administratif: 'Administratif (noms seulement)' };
  r.projets = { nom: 'Projets Jacquard', dir: abs(conf.dossier_projets || 'data/projets') };
  for (const x of RACINES) {
    if (resolve(x.reel) === resolve(abs(dirname(conf.dossier_projets || 'data/projets'))) || x.nom === 'Brut') continue; // Projets/jacquard = l'onglet Projets Jacquard
    r[`nas-${x.nom.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`] = { nom: nomOnglet[x.nom] || x.nom, dir: x.reel, nomsSeulement: x.droit === 'sur_accord' };
  }
  if (conf.brut) {
    r['brut-conversations'] = { nom: 'Brut : conversations', dir: join(abs(conf.brut), 'conversations') };
    r['brut-logs'] = { nom: 'Brut : logs', dir: join(abs(conf.brut), 'logs') };
  } else r.archive = { nom: 'Archive brute', dir: abs(conf.archive_locale || 'data/archive/conversations') };
  r.skills = { nom: 'Skills', dir: join(ROOT, 'plugin', 'skills') };
  r.docs = { nom: 'Documentation', dir: join(ROOT, 'docs') };
  return r;
}

// Dossiers donnés à un projet (comme --add-dir de Claude Code) : il doit exister, être un dossier, et ne pas être la
// racine d'un disque ni un endroit qui contient des secrets ou les données internes de Jacquard.
function verifierDossier(chemin) {
  const brut = String(chemin || '').trim().replace(/[\\/]+$/, '');
  if (!brut) throw new Error('chemin vide');
  const reel = resolve(contexte.traduire(brut));
  if (!existsSync(reel) || !statSync(reel).isDirectory()) throw new Error(`dossier introuvable : ${brut}`);
  if (reel === resolve('/') || /^[a-z]:\\?$/i.test(reel)) throw new Error('la racine du disque entier ne peut pas être donnée');
  if (/[\\/](\.ssh|\.jacquard|\.codex|\.gemini|\.claude|\.config|AppData|\.git)([\\/]|$)|credentials|^\/(etc|proc|sys|root|home\/node)([\\/]|$)/i.test(reel)) throw new Error('dossier sensible (secrets ou réglages) : refusé');
  const dataJ = resolve(abs('data')), projetsJ = resolve(abs(conf.dossier_projets || 'data/projets'));
  const sous = (a, b) => a === b || a.startsWith(b + (b.endsWith('\\') || b.endsWith('/') ? '' : process.platform === 'win32' ? '\\' : '/'));
  if (sous(reel, dataJ) && !sous(reel, projetsJ)) throw new Error('données internes de Jacquard : refusé');
  return { chemin: brut, reel };
}
function normaliserDossiers(liste) {
  const vus = new Set(); let base = false;
  return (Array.isArray(liste) ? liste : []).map(d => { const v = verifierDossier(d.chemin); return { chemin: v.chemin, ecriture: !!d.ecriture || !!d.base, base: !!d.base && !base && (base = true) }; })
    .filter(d => !vus.has(d.chemin.toLowerCase()) && vus.add(d.chemin.toLowerCase()));
}

// Bourse (v2, 29/11) : Ghostfolio sur le NAS + carnet local de secours, cours et radar mis à jour seuls, convictions,
// conseils IA lancés comme une tâche du projet « Bourse » (sensible : hors résumés). Aucun ordre réel, aucune API payante.
const bourse = createBourse({
  db, dataDir: abs('data'), suiviDir: conf.suivi ? abs(conf.suivi) : null, confFichier: join(ROOT, 'config', 'bourse.yaml'),
  actif: () => instance.actif('routines'),
  etatTache: id => db.raw.prepare('SELECT id, etat, titre, project_id, thread_id, updated_at FROM tasks WHERE id = ?').get(id) || null,
  lancerAnalyse: async ({ titre, consigne }) => {
    if (!db.getProject('bourse')) {
      const p = db.createProject({ id: 'bourse', name: 'Bourse', parent_id: 'jacquard', but: 'Conseils Bourse : portefeuille, convictions, radar (jamais d’ordre)', niveau: 'edition', sensible: 1, architecture: 'solo' });
      contexte.projectDir(p.id); db.coordinatorThread(p.id); runner.emit({ type: 'project', project: p });
    }
    const t = db.createTask({ project_id: 'bourse', titre, consigne, origine: 'bourse:conseils', role: 'analyste' });
    runner.emit({ type: 'task', task: t }); contexte.journal('bourse', `Conseils Bourse : tâche #${t.id} lancée`);
    runner.runTask(t.id);
    return t;
  },
});
if (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TEST_BOURSE_AUTO) bourse.demarrer(); // instance de test : pas de mises à jour en tâche de fond

// Routines planifiées (veille, résumé du soir…).
// Veille des harnais (#127, server/veille-harnais.mjs) : routine du lundi sans agent ni modèle ; ≤ 3 idées → boîte Retours
// (source « veille »). Clones lus sans rien tirer ni installer ; pages publiques en GET (liste fermée) sauf réseau: false.
const veilleHarnais = createVeilleHarnais({ dossierEtat: () => join(process.env.JACQUARD_TEST_DIR || join(ROOT, 'data'), 'veille-harnais'),
  dossierClones: () => (conf.harnais_opensource ? abs(conf.harnais_opensource) : ['/mnt/nas/Projets/harnais-opensource'].find(d => existsSync(d))) || null,
  dossierVeille: () => (db.getProject('veille') ? contexte.dossierTravail('veille') : null), retours, fetchFn: globalThis.fetch,
  reseau: () => !process.env.JACQUARD_TEST_DIR && ({ ...(conf.veille_harnais || {}), ...(LOCAL.veille_harnais || {}) }).reseau !== false,
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte }); } catch {} } });
// Rangement de nuit des mémoires de projets (M3, 01/12, server/memoire-rangement.mjs) : routine « ranger-memoires » (04:00).
const rangementMemoires = createRangementMemoires({ db, root: ROOT, dataDir: process.env.JACQUARD_TEST_DIR || abs('data'), projectDir: id => contexte.projectDir(id),
  reglages: () => ({ ...(conf.memoire_rangement || {}), ...(LOCAL.memoire_rangement || {}) }),
  modele: petitModele({ db, getProviders, resolveChain: (...a) => runner.resolveChain(...a), disponible: p => runner.sante.disponible(p), modeles: () => reglagesRangement({ ...(conf.memoire_rangement || {}), ...(LOCAL.memoire_rangement || {}) }).modeles }),
  journal: texte => { try { runner.logActivity({ project_id: 'jacquard', agent: 'jacquard', texte }); } catch {} } });
const routines = createRoutines({ root: ROOT, db, runner, contexte, langue: () => conf.langue || (process.env.JACQUARD_TEST_DIR ? 'fr' : 'en'), veilleHarnais: (r, now) => veilleHarnais.passer({ date: now.date }), rangerMemoires: () => rangementMemoires.passer(), actif: () => instance.actif('routines'), enPlus: () => [...rolesPermanents.routines(), ...autoAm.routines(), ...feedbackErreurs.routines(), ...pilote.routines()], lancerRolePermanent: (role, o) => o?.sujet === SUJET_AUTO ? autoAm.passage(o) : o?.sujet === SUJET_PILOTE ? pilote.passage(o) : o?.sujet === SUJET_FEEDBACK ? feedbackErreurs.passageNuit(o) : rolesPermanents.lancer(role, o), enTeteMatin: () => [...feedbackErreurs.lignesMatin(), ...(() => { try { return chien.lignesMatin(); } catch { return []; } })(), ...(() => { try { return rangementMemoires.lignesMatin(); } catch { return []; } })()], journaux: JOURNAUX, brut: conf.brut ? abs(conf.brut) : null, suivi: conf.suivi ? abs(conf.suivi) : null, notifier: n => notifier('proprio', n), createProject: b => { const p = db.createProject({ name: b.name, parent_id: b.parent_id || 'jacquard', but: b.but || '', niveau: b.niveau || 'edition', architecture: b.architecture || 'solo', id: b.name === 'Veille' ? 'veille' : null }); contexte.projectDir(p.id); db.coordinatorThread(p.id); runner.emit({ type: 'project', project: p }); return p; } });

// Compteurs de contrôle (mêmes calculs que scripts/exporter.mjs) : nombres de projets, fils, messages ; empreinte mémoire.
function compteursInstance() {
  const c = compteursBase(abs(conf.base || 'data/jacquard.db'), DatabaseSync);
  const profil = (conf.profil || []).map((p, i) => ({ p: abs(p), chemin: `profil/${i}-${basename(String(p).replace(/\\/g, '/'))}` })).filter(x => existsSync(x.p)).map(x => ({ chemin: x.chemin, sha256: sha256Fichier(x.p) }));
  const mem = empreinteMemoire([...memoiresProjets(abs(conf.dossier_projets || 'data/projets')), ...profil]);
  let regles = 0; try { regles = JSON.parse(readFileSync(REGLES_AUTO, 'utf8')).length; } catch {}
  return { instance: instance.id, machine: instance.info.machine || null, projets: c.projets, projets_actifs: c.projets_actifs, conversations: c.conversations, messages: c.messages, taches: c.taches, regles_autorisees: regles, memoire: { n: mem.n, sha256: mem.sha256 }, tables: c.tables };
}

// ---------- Santé (fiabilité) ----------
// /healthz (sans connexion, pour le HEALTHCHECK Docker) = sante() de la porte de promotion (base, interface, config).
// /api/sante/detail (connecté) : modèles, quotas, file, tours bloqués, dernière erreur, échecs 24 h.
const demarreLe = new Date().toISOString();
async function santeDetaillee() {
  const r = { ok: true, instance: runner.fia.instance, demarre_le: demarreLe, problemes: [] };
  try { db.raw.prepare('SELECT 1').get(); r.base = 'ok'; } catch (e) { r.ok = false; r.base = e.message; r.problemes.push('base'); }
  const { list } = getProviders();
  r.modeles = await Promise.all(list.filter(f => /-cli$/.test(f.type)).map(async f => {
    const st = await Promise.race([f.status().catch(e => ({ ok: false, detail: e.message })), new Promise(ok => setTimeout(() => ok({ ok: false, detail: 'pas de réponse en 5 s' }), 5000))]);
    const b = runner.blocages.get(f.id);
    const qs = f.compteCodex ? runner.quotasConnus().find(q => q.provider === f.id) : db.lastQuotaSnapshot(f.id);
    return { id: f.id, ok: !!st.ok, detail: String(st.detail || '').slice(0, 120), bloque_jusqua: b && b.jusqua > Date.now() ? new Date(b.jusqua).toISOString() : null, quota: qs ? { at: qs.at, fenetres: (qs.fenetres || []).map(w => ({ nom: w.nom || w.id, pct: w.usedPct })) } : null };
  }));
  if (r.modeles.length && !r.modeles.some(x => x.ok)) r.problemes.push('aucun modèle CLI disponible');
  const delai = delaiTourMaxMin(getRegles().moteur) + 5; // le plus long délai d'un tour (n° 74)
  r.tours_en_cours = runner.running.size;
  r.file_taches = db.raw.prepare(`SELECT COUNT(*) n FROM tasks WHERE etat = 'a_faire'`).get().n;
  r.tours_bloques = db.raw.prepare(`SELECT id, thread_id, started_at FROM tours WHERE etat = 'en_cours' AND started_at < ?`).all(new Date(Date.now() - delai * 60e3).toISOString());
  r.tours_orphelins = runner.fia.tours.orphelins(runner.running).length;
  if (r.tours_bloques.length) r.problemes.push(`${r.tours_bloques.length} tour(s) bloqué(s)`);
  r.derniere_erreur = db.raw.prepare(`SELECT started_at, provider, model, substr(erreur, 1, 300) erreur FROM runs WHERE ok = 0 ORDER BY id DESC LIMIT 1`).get() || null;
  r.echecs_24h = runner.fia.tauxEchec({ heures: 24, provider: 'claude' });
  r.ok = r.ok && !r.problemes.length;
  return r;
}

// ---------- Routes ----------
// Vitesse A16 (c) : brotli au niveau 11 (défaut) prenait 0,7 à 1,2 s pour app.js sur le NAS chargé, à la première
// ouverture après chaque redémarrage, et bloquait le serveur. À la demande : niveau 5 (quelques ms) ; au démarrage, les
// fichiers de l'interface sont compressés au niveau 11 en arrière-plan (fil de zlib, sans bloquer) et gardés en mémoire.
const BR_RAPIDE = { params: { [ZC.BROTLI_PARAM_QUALITY]: 5 } };
function prechaufferInterface() {
  for (const f of ['index.html', 'app.js', 'style.css', 'bourse.js', 'sw.js', 'manifest.webmanifest', 'offline.html', 'icon.svg']) {
    const file = join(ROOT, 'web', f);
    try {
      const st = statSync(file), etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`, brut = readFileSync(file);
      if (brut.length <= 1024) continue;
      STATIQUE.set(file + 'gzip' + etag, gzipSync(brut));
      brotliCompress(brut, (e, c) => { if (!e) STATIQUE.set(file + 'br' + etag, c); });
    } catch {}
  }
}
const routesHistorique = createRoutesHistorique({ historique: historiqueProjets, owns, json, readBody, securite });
const routesMisesAJour = createRoutesMisesAJour({ versions, promo, maj, redemAuto, securite, json, readBody, refusOccupee, majOccupee, redemarrerApres, redemarrerPlusTard });
const routesTelephone = createRoutesTelephone({ push, notifPrefs, appareilDe, securite, db, owns, titreFil, ordreBarre, absence, runner, json, readBody });
// Accès au PC (menu Mode › Accès, server/acces.mjs) : changés seulement par un clic de l’utilisateur, envoyés avec chaque travail du PC.
const acces = createAcces({ db, securite, json, readBody, racines: RACINES, envPC: tid => { const t = tid && db.getThread(tid); return t ? environnements.pourFil(t).pc : 'menu'; }, dossierPC: 'C:\\Users\\Camille\\Documents\\Projets' });
const RECEPTION_PC = receptionPC(ROOT); // fichiers de Téléchargements en attente de rangement (accord B)
const routesPC = createRoutesPC({ PC, pcJetonOk, verifierEtatPC, cmdPC, securite, db, owns, appareilDe, json, readBody, acces, readRaw, reception: RECEPTION_PC, root: ROOT, logAlerte: texte => runner.logActivity({ project_id: null, thread_id: null, agent: 'PC', texte, niveau: 'alerte' }) });
// Mise à jour de l'appli PC (03/12) : fichiers publiés dans le dossier des installeurs du NAS (server/appli-maj.mjs).
// 07/12 : dossier renommé Projets/jacquard/installeurs (l'ancien Projets/jacquard/installeurs reste lu s'il est seul).
const appliMaj = createAppliMaj({ dossier: () => process.env.JACQUARD_INSTALLEURS || conf.installeurs || ['/mnt/nas/Projets/jacquard/installeurs', '/mnt/nas/Projets/jacquard/installeurs'].find(d => existsSync(d)) || '/mnt/nas/Projets/jacquard/installeurs' });
// Explorateur de fichiers (01/12, module « Fichiers ») : NAS lu dans les racines de Jacquard, PC par son appli (server/explorateur.mjs).
const routesExplorateur = (() => {
  let nas = { racines: {}, hote: {} }; try { nas = lireProfilMachine(ROOT, 'nas'); } catch {}
  const nasProfil = Object.fromEntries(Object.entries(nas.racines || {}).map(([k, v]) => [k, v[0]]));
  const hote = { ...(nas.hote || {}), maison: '/volume1/@home/utilisateur' };
  return createExplorateur({ racines: RACINES, root: ROOT, traduireConf: p => contexte.traduire(p), hote, nasProfil, dossierProjet: pid => contexte.projectDir(pid), owns,
    copieLocaleDossier: (U, dossier) => {
      const appartient = (racine, chemin) => {
        const r = relative(racine, chemin);
        return !r || (!isAbsolute(r) && r !== '..' && !r.startsWith('..' + sep));
      };
      const cible = realpathSync(dossier);
      let connu = false;
      const projets = db.raw.prepare('SELECT id FROM projects WHERE owner_id = ?').all(U.id);
      for (const { id } of projets) {
        const pr = db.getProject(id);
        const sources = [contexte.projectDir(id), ...contexte.dossiersProjet(id).map(f => f.reel)];
        const prive = db.ancestors(id).some(p => p.sensible || p.archive);
        for (const source of sources) {
          if (!source || !existsSync(source)) continue;
          const racine = realpathSync(source);
          if (prive && (appartient(racine, cible) || appartient(cible, racine))) return false;
          if (!prive && pr.parent_id && appartient(racine, cible)) connu = true;
        }
      }
      return connu;
    },
    PC, cmdPC, reception: RECEPTION_PC, cacheDir: join(RECEPTION_PC, '..', 'explorateur-cache'), apercuBureautique, pagePdf, json, readBody, db,
    audit: (req, extra) => securite.audit(req, extra) });
})();
// Santé profonde (01/12, E4, server/sante-profonde.mjs) : /api/sante/profonde, sans connexion comme /api/sante (contrôle de
// l'hôte après une mise à jour) ; mini-tour d'agent réel au plus toutes les 10 min, résultat en cache ; rien de personnel.
const santeProfonde = createSanteProfonde({
  conversationCodexDemandee: () => getProviders().list.some(p => p.type === 'codex-cli' && p.conversationNasDemandee),
  controles: {
    base: () => db.raw.prepare('SELECT 1 AS x').get().x === 1,
    config: () => { const s = sante(); return { ok: !!s.config, detail: s.config ? 'regles.yaml et fournisseurs.yaml lus' : 'config illisible' }; },
    file: () => {
      const delai = delaiTourMaxMin(getRegles().moteur) + 5;
      const bloques = db.raw.prepare(`SELECT COUNT(*) n FROM tours WHERE etat = 'en_cours' AND started_at < ?`).get(new Date(Date.now() - delai * 60e3).toISOString()).n;
      let plusVieux = null; try { plusVieux = db.raw.prepare(`SELECT MIN(cree_le) d FROM orch_file`).get()?.d || null; } catch {}
      const coincee = plusVieux && Date.now() - Date.parse(plusVieux) > 30 * 60e3 && runner.running.size === 0;
      return { ok: !bloques && !coincee, detail: bloques ? `${bloques} tour(s) bloqué(s)` : coincee ? 'file des fils immobile depuis plus de 30 min, aucun tour au travail' : `${runner.running.size} tour(s) au travail` };
    },
    pilote: () => { const e = pilote.etat(); return { ok: true, detail: `chargé (boucle ${e.actif ? 'active' : 'coupée'})` }; },
    chien: () => { chien.etat?.(); return { ok: true, detail: 'chargé' }; },
  },
  mcp: () => verifierMcp({ mcp: join(ROOT, 'server', 'mcp.mjs'), env: { JACQUARD_URL: `http://127.0.0.1:${PORT}`, JACQUARD_TOKEN: TOKEN, JACQUARD_PROJECT: 'jacquard', JACQUARD_THREAD: '', JACQUARD_INCOGNITO: '0', JACQUARD_ROLE: 'chat' } }),
  // Instance de test (essai de démarrage, bancs) : jamais d'appel de modèle réel, sauf JACQUARD_SANTE_TOUR=1.
  miniTour: process.env.JACQUARD_TEST_DIR && process.env.JACQUARD_SANTE_TOUR !== '1' ? async () => 'ok (instance de test : mini-tour sauté)'
    : (() => { const m = petitModele({ db, getProviders, resolveChain: (...a) => runner.resolveChain(...a), disponible: p => runner.sante.disponible(p), modeles: () => moteursDuRole('verification', [], null), delai_s: () => 60, kind: 'sante-profonde' }); return () => m({ systeme: 'Contrôle de santé de Jacquard. Réponds exactement : ok', prompt: 'Réponds seulement « ok ».' }); })(),
});
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const q = k => url.searchParams.get(k);
  let m;
  if (p === '/healthz') { const s = sante(); res.writeHead(s.ok ? 200 : 503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); return res.end(JSON.stringify(s)); }
  try {
    // Contrôle de portabilité (A13) : compteurs et empreintes SEULEMENT (aucun contenu), depuis la machine elle-même,
    // avec le jeton de contrôle de l'instance (etat/instance.json). Sert à comparer deux instances après un import.
    if (p === '/api/portabilite/compteurs' && req.headers['x-jacquard-controle']) {
      const ra = req.socket.remoteAddress || '';
      if (!/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(ra) || req.headers['x-forwarded-for'] || req.headers['x-jacquard-controle'] !== instance.jetonControle()) return json(res, 403, { error: 'refusé' });
      return json(res, 200, compteursInstance());
    }
    if (p === '/api/sante' && req.method === 'GET') return json(res, sante().ok ? 200 : 503, sante());
    if (p === '/api/sante/profonde' && req.method === 'GET') { const r = await santeProfonde.verifier(); return json(res, r.ok ? 200 : 503, r); }
    if (securite.garde(req, res, url)) return;
    if (p === RETOUR_GOOGLE && req.method === 'GET') {
      const page = (ok, t) => { res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Jacquard · Google</title><body style="font:16px system-ui;padding:24px;max-width:520px"><h2>${ok ? 'Compte Google connecté' : 'Connexion Google impossible'}</h2><p>${String(t).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p><p><a href="/#/reglages/messagerie">Retour à Jacquard</a></p></body>`); };
      try {
        const r = await gmail.terminerConnexion({ code: q('code'), state: q('state'), error: q('error') });
        securite.audit(req, { action: 'mail-connecte', compte: r.compte }); fermerCartesGoogle(r.compte);
        return page(true, `Compte ${r.compte} : ${r.adresse}. Gmail et Agenda sont disponibles pour tous les modèles de Jacquard.`);
      } catch (e) { return page(false, e.message); }
    }
    if (p.startsWith('/api/login') && await securite.routes(req, res, url, readBody, json)) return;
    const U = req.user;
    if (U) res.setHeader('X-Jacquard-Compte', encodeURIComponent(JSON.stringify([U.id, U.role, U.racine])));
    if (p.startsWith('/api/comptes') && await securite.comptes(req, res, url, readBody, json)) return;
    if (p === '/api/version-en-service') return json(res, 200, { commit: maj.etat().en_service.commit, ...(bancCodeIsole ? { permis_parcours_11: true, sandbox_windows: process.env.JACQUARD_BANC_WINDOWS_SANDBOX || null } : {}) });
    if (p === '/api/moi') return json(res, 200, { id: U.id, nom: U.nom, identifiant: U.identifiant, role: U.role, personne: U.personne, racine: U.racine, appareil: req.appareil });
    // Modules réservés au compte principal (ses données personnelles) : bourse, mémoire du NAS, versions, routines, usage.
    const principal = U && U.id === 'proprio';
    if (p === '/api/lectures-locales/etat') {
      res.setHeader('Cache-Control', 'no-store');
      const projets = db.raw.prepare(`SELECT id, parent_id, sensible, archive FROM projects WHERE owner_id = ? ORDER BY id`).all(U.id);
      const fils = db.raw.prepare(`SELECT t.id, t.project_id, t.parent_thread_id, t.incognito, t.archive FROM threads t
        JOIN projects p ON t.project_id = p.id WHERE p.owner_id = ? ORDER BY t.id`).all(U.id);
      const revision = createHash('sha256').update(JSON.stringify([projets, fils])).digest('hex');
      return json(res, 200, { revision });
    }
    if (p === '/api/profils-codex') {
      const [code, resultat] = await reglerProfilCodex({ registre: profilsCodex, principal, methode: req.method,
        lire: () => readBody(req), surChoix: () => {
          runner.majQuotas(runner.quotasConnus().filter(q => q.provider !== 'codex'));
          securite.audit(req, { action: 'profil-codex', profil: profilsCodex.actif().id });
        }, quotas: async () => {
          const codex = getProviders().byId.codex;
          if (!codex || !quotaMod?.lireQuotas) return null;
          const [q] = await quotaMod.lireQuotas({ db, fournisseurs: [codex] });
          if (q && codex.compteCodex === profilsCodex.actif().id) runner.majQuotas([...runner.quotasConnus().filter(x => x.provider !== codex.id), q]);
          return q;
        } });
      return json(res, code, resultat);

    }
    if (U && !principal && /^\/api\/(bourse|base|versions|mises-a-jour|routines|usage|runs|lecons|abonnements|images|archives-conv|chien-de-garde)(\/|$)/.test(p)) return json(res, 403, { error: 'réservé au compte principal' });
    if (p.startsWith('/api/bourse/') && await bourse.handle(req, res, url)) return;
    if (p.startsWith('/api/tours/') && await tours.routes(req, res, { p, q, U, owns, json, readBody })) return;

    if (p.startsWith('/api/archives-conv') && await routesArchivesConv(req, res, { p, q })) return; // conversations archivées : server/routes-archives-conv.mjs

    if (p.startsWith('/api/images') && await routesImages(req, res, { p, q, U })) return; // images : server/routes-images.mjs
    if (/^\/api\/projects\/[\w-]+\/historique/.test(p) && await routesHistorique(req, res, { p, q, U })) return; // historique Git : server/routes-historique.mjs
    if (p === '/api/vignette' && req.method === 'GET') return vignettes.route(req, res, { q }); // image d'un produit ou d'un lien (server/vignettes.mjs)
    if (p === '/api/citation-lien' && req.method === 'GET') return citations.route(req, res, { q }); // contrôle de lien mort (server/citations.mjs)
    if (p.startsWith('/api/fils/') && p.includes('/brouillon') && await brouillon.routes(req, res, { p, U, owns, json, readBody })) return; // brouillon : server/brouillon.mjs

    // Flux d'événements en direct (SSE) : messages, outils, activité, tâches, quotas.
    // Fiabilité : chaque événement porte un id (« instance:numéro ») ; après une coupure (502 du proxy, téléphone en veille,
    // redémarrage), le client revient avec Last-Event-ID (ou ?depuis=) et reçoit ce qu'il a manqué, ou « resync » si le
    // tampon ne remonte plus jusque-là (autre instance = serveur redémarré). Battement « ping » toutes les 15 s : garde la
    // connexion ouverte à travers Tailscale serve et permet au client de repérer une connexion morte.
    if (p === '/api/events') {
      securite.suivreFlux(req, res);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(`retry: 2000\n: ok\n\n`);
      const projOf = ev => ev.project_id || ev.task?.project_id || ev.thread?.project_id || ev.project?.id || ev.to_project || (ev.thread_id && db.getThread(ev.thread_id)?.project_id) || null;
      const visible = ev => ev.type === 'quota' || ev.type === 'version' || (() => { const pid = projOf(ev); return pid && owns(U, pid); })();
      const ecrire = ev => { const { _id, ...e } = ev; res.write(`id: ${runner.fia.idSse(ev)}\ndata: ${JSON.stringify(e)}\n\n`); };
      const dernier = req.headers['last-event-id'] || q('depuis');
      const manques = runner.fia.depuis(dernier);
      res.write(`event: hello\ndata: ${JSON.stringify({ instance: runner.fia.instance, id: `${runner.fia.instance}:${runner.fia.seq}`, rejoue: manques ? manques.length : null })}\n\n`);
      if (dernier && manques === null) res.write(`event: resync\ndata: {}\n\n`);
      for (const ev of manques || []) if (visible(ev)) ecrire(ev);
      const on = ev => { if (visible(ev)) ecrire(ev); };
      runner.bus.on('ev', on);
      const ping = setInterval(() => res.write(`event: ping\ndata: ${Date.now()}\n\n`), 15000);
      req.on('close', () => { runner.bus.off('ev', on); clearInterval(ping); });
      return;
    }
    // Santé détaillée (connecté) : base, CLI des modèles, file, tours bloqués, dernière erreur, taux d'échec 24 h.
    if (p === '/api/sante/detail') return json(res, 200, await santeDetaillee());
    // Taux d'échec par cause : /api/fiabilite?heures=48&provider=claude
    if (p === '/api/fiabilite') return json(res, 200, runner.fia.tauxEchec({ heures: Number(q('heures')) || 48, provider: q('provider') ?? 'claude', kind: q('kind') || null }));
    // Mesure des 3 axes (contexte, fiabilité, vitesse), lecture seule : même JSON que scripts/mesure-3-axes.mjs --json.
    if (p === '/api/mesure-3-axes') { const d = q('depuis'); return json(res, 200, mesure3Axes(db.raw, { depuis: d ? (/T/.test(d) ? d : `${d}T00:00:00.000Z`) : null, fil: q('fil') || null })); }

    // ----- Fournisseurs, rôles, règles, quotas -----
    if (p === '/api/providers/pause' && req.method === 'PUT') {
      if (!principal) return json(res, 403, { error: 'réservé au compte principal' });
      const b = await readBody(req);
      if (!Object.hasOwn(getProviders().configures, b?.id)) return json(res, 404, { error: 'fournisseur inconnu' });
      let pause;
      try { pause = pausesFournisseurs.regler(b.id, b); }
      catch (e) { if (e instanceof TypeError) return json(res, 400, { error: e.message }); throw e; }
      securite.audit(req, { action: 'pause-fournisseur', fournisseur: b.id, pause });
      return json(res, 200, { pause });
    }
    // Moteur principal : GET pour tout le monde (Réglages) ; POST pour l'administrateur, écrit config/local.yaml (commentaires gardés).
    if (p === '/api/moteur-principal') {
      const tous = { ...Object.fromEntries((yaml('fournisseurs.yaml').fournisseurs || []).map(f => ({ ...f, ...((LOCAL.fournisseurs || {})[f.id] || {}) })).map(f => [f.id, f])), ...getProviders().byId };
      const etat = () => { const e = etatMoteurs(tous); const actifs = getProviders().byId; e.effectif = principalEffectif(actifs)?.id || null; e.moteurs = e.moteurs.filter(x => !tous[x.id]?.optionnel || x.id === e.choix).map(x => ({ ...x, actif: !!actifs[x.id] })); /* optionnel (Ollama) : masqué, comme dans la liste des fournisseurs */ return e; };
      if (req.method === 'GET') return json(res, 200, etat());
      if (req.method !== 'POST') return json(res, 405, { error: 'méthode' });
      if (!isAdmin(U)) return json(res, 403, { error: 'réservé à l’administrateur' });
      const b = await readBody(req), v = String(b.id || 'auto');
      if (v !== 'auto' && !tous[v]) return json(res, 400, { error: 'moteur inconnu' });
      const fl = process.env.JACQUARD_TEST_DIR ? join(process.env.JACQUARD_TEST_DIR, 'local.yaml') : join(ROOT, 'config', 'local.yaml'); // tests : jamais le local.yaml du code
      const doc = YAML.parseDocument(existsSync(fl) ? readFileSync(fl, 'utf8') : '');
      if (!doc.contents) doc.contents = doc.createNode({});
      doc.setIn(['jacquard', 'moteur_principal'], v);
      if (v !== 'auto' && doc.getIn(['fournisseurs', v, 'actif']) === false) doc.setIn(['fournisseurs', v, 'actif'], true);
      writeFileSync(fl, doc.toString());
      securite.audit(req, { action: 'moteur-principal', valeur: v });
      rechargerConfig();
      if (process.env.JACQUARD_TEST_DIR) conf.moteur_principal = v;
      for (const [k, x] of Object.entries((LOCAL.fournisseurs || {}))) if (tous[k]) Object.assign(tous[k], x);
      return json(res, 200, { ...etat(), installe: v === 'auto' ? true : moteurInstalle(tous[v]) });
    }
    const actualiser = p === '/api/providers/rafraichir' && req.method === 'POST';
    if (p === '/api/providers' || actualiser) {
      // Vitesse (26/11) : l'état de chaque fournisseur est gardé en mémoire ; la réponse part tout de suite avec le dernier état
      // connu et se rafraîchit en arrière-plan (au-delà de 30 s). Un fournisseur lent (LM Studio injoignable, CLI qui tarde)
      // ne bloque plus l'ouverture des Réglages : au plus 1,5 s d'attente la toute première fois.
      const { list, defaut, pauses, configures } = getProviders();
      const autostart = !actualiser && q('autostart') === '1';
      const out = await Promise.all(list.map(async f => {
        const st = await etatFournisseur(f, { autostart, forcer: actualiser });
        // Local éteint (30/11) : « optionnel » = masqué tant qu'il ne répond pas ; « allumer » = le geste pour l'allumer.
        return { id: f.id, nom: f.nom, type: f.type, local: !!f.local, modele_defaut: f.modele_defaut || '', ...(f.sans_outils ? { sans_outils: true } : {}), ...(f.outils_jacquard === false ? { outils_jacquard: false } : {}), ...(f.optionnel ? { optionnel: true } : {}), ...(f.allumer ? { allumer: String(f.allumer) } : {}), noms: f.noms, familles: f.familles, ...st };
      }));
      const suspendus = Object.values(configures).filter(f => pauses[f.id]).map(f => ({ ...f, pause: pauses[f.id], ok: false }));
      return json(res, 200, { fournisseurs: [...out, ...suspendus], defaut, gerer_pauses: !!principal });
    }
    if (p === '/api/regles') {
      const r = getRegles();
      return json(res, 200, { connecteurs: Object.fromEntries(Object.entries(r.connecteurs || {}).map(([k, v]) => [k, { nom: v.nom, lecture: v.lecture?.length || 0, brouillon: v.brouillon?.length || 0 }])), roles: r.roles, types_de_travail: r.types_de_travail || {}, architectures: Object.fromEntries(Object.entries(r.architectures || {}).map(([k, v]) => [k, { nom: v.nom, description: v.description }])), niveaux: Object.fromEntries(Object.entries(r.niveaux || {}).map(([k, v]) => [k, { nom: v.nom, description: v.description }])), taches: r.taches });
    }
    // Santé par fournisseur (lot 1) : disponible / lent / quota épuisé (hors service jusqu'à HH:MM) / injoignable, fenêtre de
    // contexte réelle du modèle local. Sonde légère de 3 s au plus (jamais de chargement de modèle) ; ?sonde=1 force la sonde.
    if (p === '/api/sante/fournisseurs') {
      const { list } = getProviders();
      const etats = await runner.sante.etatsComplets(list, { forcer: q('sonde') === '1' });
      return json(res, 200, { fournisseurs: etats, at: new Date().toISOString() });
    }
    // Quotas sans relancer aucun CLI (dernière lecture gardée par le serveur) : pour l'en-tête du fil, instantané.
    if (p === '/api/quotas/rapide') {
      const etalons = { claude: runner.partQuota.etalon('claude'), codex: runner.partQuota.etalon('codex') };
      return json(res, 200, { quotas: runner.quotasConnus().filter(q => q.provider && q.plan !== 'local').map(q => ({ provider: q.provider, plan: q.plan, fenetres: q.fenetres || [] })), etalons });
    }
    if (p === '/api/quota-seuils' && req.method === 'GET') return json(res, 200, { seuils: runner.seuilsQuota(), defaut: SEUILS_DEFAUT, fichier: lireSeuilsQuota() });
    if (p === '/api/quota-seuils' && req.method === 'PUT') {
      const b = await readBody(req);
      const v = validerSeuils(b || {});
      if (!v.ok) return json(res, 400, { error: v.erreur });
      const nouveau = b?.remettre ? {} : { ...(lireSeuilsQuota() || {}), ...v.seuils };
      try { mkdirSync(dirname(FICHIER_SEUILS_QUOTA), { recursive: true }); writeFileSync(FICHIER_SEUILS_QUOTA, JSON.stringify(nouveau, null, 2)); } catch (e) { return json(res, 500, { error: e.message }); }
      securite.audit(req, { action: 'quota-seuils', seuils: nouveau });
      runner.logActivity({ agent: 'jacquard', niveau: 'info', texte: `Réserves de quota réglées : ${NIVEAUX.map(n => `${n} ${runner.seuilsQuota()[n]} %`).join(', ')}` });
      return json(res, 200, { seuils: runner.seuilsQuota() });
    }
    if (p === '/api/quotas') {
      const { list } = getProviders();
      if (!quotaMod?.lireQuotas) return json(res, 200, { quotas: [], detail: 'module quota absent' });
      const quotas = await quotaMod.lireQuotas({ db, fournisseurs: list }).catch(e => [{ erreur: e.message }]);
      garderQuotas(list, quotas);
      // Routeur (A11) : ce qui est évité en ce moment, et compteur local (appels et tokens enregistrés par Jacquard) par fenêtre.
      const seuil = getRegles().moteur?.quota_evite_pct ?? 90;
      const local = (prov, h) => db.raw.prepare(`SELECT COUNT(*) appels, COALESCE(SUM(COALESCE(neufs, MAX(0, COALESCE(input_tokens,0) - COALESCE(cache_tokens,0) - COALESCE(cache_ecrit,0))) + COALESCE(cache_ecrit,0) + COALESCE(output_tokens,0)),0) tokens, COALESCE(SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END),0) usd FROM runs WHERE provider = ? AND started_at >= ?`).get(prov, new Date(Date.now() - h * 3600e3).toISOString());
      for (const q of quotas) if (q.provider) {
        const c = runner.chargeQuota(q.provider);
        q.routage = c && c.pct >= seuil ? { evite: true, pct: c.pct, fenetre: c.fenetre, seuil } : { evite: false, seuil };
        { const sq = runner.seuilsQuota(); q.routage.niveaux = Object.fromEntries(NIVEAUX.map(n => [n, { reserve: 100 - seuilUtilise(sq, n, q.provider), ok: !c || c.pct < seuilUtilise(sq, n, q.provider) }])); q.routage.restant = c ? Math.max(0, Math.round(100 - c.pct)) : null; }
        q.compteur_local = { cinq_heures: local(q.provider, 5), semaine: local(q.provider, 168) };
      }
      return json(res, 200, { quotas, seuil_evite_pct: seuil });
    }
    if (p === '/api/usage') {
      const since = new Date(Date.now() - 30 * 86400e3).toISOString();
      const A = (sql, ...a) => db.raw.prepare(sql).all(...a);
      const par_modele = A(`SELECT provider, model, COUNT(*) runs, COALESCE(SUM(input_tokens),0) input_tokens, COALESCE(SUM(output_tokens),0) output_tokens, SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END) cost_usd
                            FROM runs WHERE started_at >= ? GROUP BY provider, model ORDER BY input_tokens + output_tokens DESC`, since);
      const par_fil = A(`SELECT r.thread_id, r.project_id, t.title, COUNT(*) runs, COALESCE(SUM(r.input_tokens),0) input_tokens, COALESCE(SUM(r.output_tokens),0) output_tokens, COALESCE(SUM(r.input_tokens),0) + COALESCE(SUM(r.output_tokens),0) tokens, COALESCE(SUM(r.cache_tokens),0) cache, SUM(CASE WHEN r.neufs IS NOT NULL THEN r.cost_equiv_usd END) cost_usd
                         FROM runs r LEFT JOIN threads t ON t.id = r.thread_id WHERE r.started_at >= ? AND r.thread_id IS NOT NULL GROUP BY r.thread_id ORDER BY tokens DESC LIMIT 50`, since);
      const par_jour = A(`SELECT substr(started_at, 1, 10) jour, COUNT(*) runs, COALESCE(SUM(input_tokens),0) + COALESCE(SUM(output_tokens),0) tokens, COALESCE(SUM(cache_tokens),0) cache, COALESCE(SUM(output_tokens),0) sortie, SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END) cost_usd
                          FROM runs WHERE started_at >= ? GROUP BY jour ORDER BY jour DESC`, since);
      const { list, abonnements } = getProviders();
      const quotas = quotaMod?.lireQuotas ? await quotaMod.lireQuotas({ db, fournisseurs: list }).catch(() => []) : [];
      const abos = Object.entries(abonnements).map(([provider, a]) => {
        const q = quotas.find(x => x.provider === provider);
        const w = q?.fenetres?.find(f => /seven_day$|secondary|semaine/i.test(f.id) || /^Semaine/.test(f.nom || ''));
        const semaine_pct = w?.usedPct ?? null;
        const prix = a.prix_mensuel_eur ?? null;
        return { provider, plan: a.plan, prix_mensuel_eur: prix, semaine_pct, part_eur: prix != null && semaine_pct != null ? (semaine_pct / 100) * (prix / 4.345) : null };
      });
      const par_projet = A(`SELECT r.project_id, p.name, COUNT(*) runs, COALESCE(SUM(r.input_tokens),0) input_tokens, COALESCE(SUM(r.output_tokens),0) output_tokens, SUM(CASE WHEN r.neufs IS NOT NULL THEN r.cost_equiv_usd END) cost_usd
                             FROM runs r LEFT JOIN projects p ON p.id = r.project_id WHERE r.started_at >= ? GROUP BY r.project_id ORDER BY input_tokens + output_tokens DESC`, since);
      const par_type = A(`SELECT kind, COUNT(*) runs, COALESCE(SUM(input_tokens),0) + COALESCE(SUM(output_tokens),0) tokens, SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END) cost_usd FROM runs WHERE started_at >= ? GROUP BY kind ORDER BY tokens DESC`, since);
      // Quatre catégories de tokens (A11) et totaux par agent : conversation principale, Pilotes, fils, tâches, vérificateur,
      // résumés de contexte, et sous-agents de Claude Code (outil Agent, lus dans appels_api).
      const NEUFS = `COALESCE(r.neufs, MAX(0, COALESCE(r.input_tokens,0) - COALESCE(r.cache_tokens,0) - COALESCE(r.cache_ecrit,0)))`;
      const categories = db.raw.prepare(`SELECT COALESCE(SUM(${NEUFS}),0) neufs, COALESCE(SUM(r.cache_tokens),0) cache_lu, COALESCE(SUM(r.cache_ecrit),0) cache_ecrit, COALESCE(SUM(r.output_tokens),0) sortie, COALESCE(SUM(CASE WHEN r.neufs IS NOT NULL THEN r.cost_equiv_usd END),0) cout_usd FROM runs r WHERE r.started_at >= ?`).get(since);
      const typeAgent = `CASE WHEN r.kind = 'verification' THEN 'Vérificateur' WHEN r.kind IN ('compaction', 'resume') THEN 'Résumés de contexte' WHEN r.kind = 'redaction' THEN 'Rédaction de projets'
        WHEN t.kind = 'coordinateur' AND p.parent_id IS NULL THEN 'Jacquard (conversation principale)' WHEN t.kind = 'coordinateur' THEN 'Pilotes' WHEN r.task_id IS NOT NULL OR t.kind = 'tache' THEN 'Tâches'
        WHEN t.parent_thread_id IS NOT NULL THEN 'Fils lancés par un agent' ELSE 'Fils de l’utilisateur' END`;
      const par_type_agent = A(`SELECT ${typeAgent} agent, COUNT(*) tours, COALESCE(SUM(${NEUFS}),0) neufs, COALESCE(SUM(r.cache_tokens),0) cache_lu, COALESCE(SUM(r.cache_ecrit),0) cache_ecrit, COALESCE(SUM(r.output_tokens),0) sortie, COALESCE(SUM(CASE WHEN r.neufs IS NOT NULL THEN r.cost_equiv_usd END),0) cout_usd
        FROM runs r LEFT JOIN threads t ON t.id = r.thread_id LEFT JOIN projects p ON p.id = r.project_id WHERE r.started_at >= ? GROUP BY agent ORDER BY cout_usd DESC, neufs DESC`, since);
      const sous = db.raw.prepare(`SELECT COUNT(*) appels, COALESCE(SUM(neufs),0) neufs, COALESCE(SUM(cache_lu),0) cache_lu, COALESCE(SUM(cache_ecrit),0) cache_ecrit, COALESCE(SUM(sortie),0) sortie, COALESCE(SUM(cout_usd),0) cout_usd FROM appels_api WHERE agent = 'sous-agent' AND at >= ?`).get(since);
      if (sous.appels) par_type_agent.push({ agent: 'dont sous-agents de Claude Code (outil Agent)', tours: sous.appels, ...sous, inclus: true });
      const par_agent = A(`SELECT r.thread_id, r.project_id, t.title, t.kind, ${typeAgent} type, COUNT(*) tours, COALESCE(SUM(${NEUFS}),0) neufs, COALESCE(SUM(r.cache_tokens),0) cache_lu, COALESCE(SUM(r.cache_ecrit),0) cache_ecrit, COALESCE(SUM(r.output_tokens),0) sortie, COALESCE(SUM(CASE WHEN r.neufs IS NOT NULL THEN r.cost_equiv_usd END),0) cout_usd, t.budget_usd, t.etat
        FROM runs r LEFT JOIN threads t ON t.id = r.thread_id LEFT JOIN projects p ON p.id = r.project_id WHERE r.started_at >= ? AND r.thread_id IS NOT NULL GROUP BY r.thread_id ORDER BY cout_usd DESC, neufs DESC LIMIT 30`, since);
      for (const a of par_agent) { const e = runner.budgets.etatFil(a.thread_id); if (e) a.budget = { limite: e.limite, depense: e.depense, ratio: e.ratio, epuise: e.epuise }; }
      return json(res, 200, { par_modele, par_fil, par_jour, par_projet, par_type, abonnements: abos, taux_usd_eur: conf.taux_usd_eur || 0.86, categories, par_type_agent, par_agent });
    }
    // ----- Base : explorateur en lecture des dossiers de Jacquard -----
    if ((p === '/api/base/tables' || p.startsWith('/api/base/tables/')) && await routesBaseTables(req, res, url, U)) return;
    if (p === '/api/base/racines') return json(res, 200, Object.entries(baseRoots()).map(([id, r]) => ({ id, nom: r.nom, chemin: r.dir, existe: existsSync(r.dir) })));
    if (p === '/api/base/liste' || p === '/api/base/fichier' || p === '/api/base/brut') {
      const r = baseRoots()[q('racine')];
      if (!r) return json(res, 404, { error: 'racine inconnue' });
      // Administratif : la liste des noms, jamais le contenu (le lire passe par l’utilisateur).
      if (r.nomsSeulement && p !== '/api/base/liste') return json(res, 403, { error: 'Administratif : noms seulement, le contenu ne s’ouvre pas ici' });
      const rel = String(q('chemin') || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const full = resolve(r.dir, rel);
      if (!existsSync(full)) return json(res, 404, { error: 'introuvable' });
      const rr = relative(realpathSync(r.dir), realpathSync(full));
      if (rr.startsWith('..') || isAbsolute(rr)) return json(res, 403, { error: 'chemin interdit' });
      if (/forgejo-token|\.env|credentials|auth\.json|oauth|\.ssh|\.git[\\/]|token|\.db$|phrase\.hash/i.test(full)) return json(res, 403, { error: 'fichier sensible' });
      if (p === '/api/base/liste') {
        const items = readdirSync(full, { withFileTypes: true }).filter(d => !d.name.startsWith('.'))
          .map(d => { let st = null; try { st = statSync(join(full, d.name)); } catch {} return { nom: d.name, dossier: d.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() }; })
          .sort((a, b) => (b.dossier - a.dossier) || a.nom.localeCompare(b.nom, 'fr'));
        return json(res, 200, { chemin: rel, items });
      }
      // Bureautique (server/bureautique.mjs) : classeur, document, présentation rendus côté serveur en données sûres.
      if (p === '/api/base/brut' && q('office') === '1') { try { return json(res, 200, await apercuBureautique(full, { racines: [r.dir] })); } catch (e) { return json(res, 422, { error: e.message }); } }
      if (p === '/api/base/brut' && q('pdfpage')) { try { const png = pagePdf(full, q('pdfpage')); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' }); return res.end(png); } catch (e) { return json(res, 422, { error: e.message }); } }
      // Fichier tel quel (images, PDF, HTML…) pour l'aperçu ; le HTML est isolé (aucun script, aucune requête).
      if (p === '/api/base/brut') {
        const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', pdf: 'application/pdf', html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', webm: 'video/webm', mp4: 'video/mp4' };
        const type = types[extname(full).slice(1).toLowerCase()] || 'application/octet-stream';
        res.writeHead(200, { 'content-type': type, 'content-length': statSync(full).size, 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff',
          'content-security-policy': (type.startsWith('text/html') ? "sandbox allow-scripts; script-src 'unsafe-inline';" : 'sandbox;') + " default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline' 'self'; font-src data:; media-src 'self'",
          ...(type === 'application/octet-stream' ? { 'content-disposition': `attachment; filename="${encodeURIComponent(basename(full))}"` } : {}) });
        return createReadStream(full).pipe(res);
      }
      const st = statSync(full);
      const texte = /\.(md|txt|json|jsonl|ya?ml|csv|log|mjs|js|py|html|css)$/i.test(full) && st.size < 800000;
      return json(res, 200, { chemin: rel, taille: st.size, modifie: st.mtime.toISOString(), texte: texte ? readFileSync(full, 'utf8') : null });
    }

    // ----- Envois proposés par les agents : l’utilisateur décide -----
    // Demandes d'autorisation de Jacquard patron : la liste, et la réponse de l’utilisateur.
    if ((p.startsWith('/api/push') || p.startsWith('/api/moi/') || p === '/api/absence') && await routesTelephone(req, res, { p, q, U })) return; // notifications, absence et préférences : server/routes-telephone.mjs
    // Déplacer un projet dans un autre (glisser-déposer ou clic droit > Déplacer dans…). Réversible : on le redéplace.
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/deplacer$/)) && req.method === 'POST') {
      try {
        const b = await readBody(req);
        const r = deplacerProjet(db, { id: m[1], parent_id: String(b.parent_id || ''), peut: pid => owns(U, pid) });
        if (!r.inchange) { securite.audit(req, { action: 'deplacer-projet', projet: m[1], de: r.avant, vers: r.projet.parent_id }); runner.emit({ type: 'project', project: r.projet }); }
        return json(res, 200, r);
      } catch (e) { return json(res, e.status || 400, { error: e.message }); }
    }
    if (p.startsWith('/api/recurrents')) { const r = routeRecurrentsUtilisateur({ db, p, method: req.method, b: ['PUT', 'POST'].includes(req.method) ? await readBody(req) : {}, owner: req.user.id }); if (r) { if (req.method !== 'GET') securite.audit(req, { action: 'recurrent', methode: req.method, chemin: p }); return json(res, r[0], r[1]); } }
    if (p === '/api/rappels' && req.method === 'GET') return json(res, 200, db.raw.prepare(`SELECT r.id, r.quand, r.texte, r.agir, t.title fil, t.project_id FROM rappels r LEFT JOIN threads t ON t.id = r.thread_id WHERE r.fait = 0 AND r.owner = ? ORDER BY r.quand`).all(req.user.id));
    if ((m = p.match(/^\/api\/rappels\/(\d+)$/)) && req.method === 'DELETE') { db.raw.prepare(`UPDATE rappels SET fait = 2 WHERE id = ? AND owner = ?`).run(Number(m[1]), req.user.id); return json(res, 200, { ok: true }); }
    if (p === '/api/permissions' && req.method === 'GET') {
      return json(res, 200, [...permissions.values()].filter(d => d.owner === req.user.id).map(({ resolve, ...d }) => ({ ...d, toujours: d.suppression ? null : regleDe(d) })));
    }
    // File « En attente de toi » : ouvertes d'abord (bloquantes en tête), puis l'historique récent.
    if (p === '/api/demandes' && req.method === 'GET') {
      const rang = `CASE priorite WHEN 'bloquante' THEN 0 WHEN 'haute' THEN 1 WHEN 'normale' THEN 2 ELSE 3 END`;
      // Ouvertes : la liste principale (100 au plus) et, lus à part et sans limite, les éléments remis à plus tard (un
      // report ne prend jamais la place d'un élément de la liste principale, et ne disparaît jamais de « À plus tard »).
      attente.reveillerPlusTard();
      const l = db.raw.prepare(`SELECT * FROM demandes WHERE statut = 'ouverte' AND id NOT IN (SELECT demande_id FROM attente_plus_tard) ORDER BY ${rang}, id DESC LIMIT 100`).all()
        .concat(db.raw.prepare(`SELECT d.* FROM demandes d JOIN attente_plus_tard p ON p.demande_id = d.id WHERE d.statut = 'ouverte' ORDER BY d.id DESC`).all())
        .concat(db.raw.prepare(`SELECT * FROM demandes WHERE statut != 'ouverte' ORDER BY id DESC LIMIT 30`).all())
        .filter(x => !x.project_id || owns(U, x.project_id)).map(x => ({ ...x, detail: x.detail ? JSON.parse(x.detail) : null, options: x.options ? JSON.parse(x.options) : null }));
      // Contenu complet pour la vue « En attente de toi » (téléphone) : l'accord tel qu'il est en mémoire, le message proposé entier.
      const plusTard = attente.plusTardOuverts();
      for (const x of l) {
        x.plus_tard = x.statut === 'ouverte' ? (plusTard.get(x.id) || null) : null;
        if (x.type === 'envoi' && x.detail?.envoi) x.envoi = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(Number(x.detail.envoi)) || null;
        // Accord différé : tout est dans la demande (action figée, portée) ; l'agent ne l'attend pas.
        // Résumé vérifiable (faits tirés de l'action réelle, intention de l'agent à part) : server/resume-accord.mjs.
        if (x.detail?.differee || x.type === 'permission' || x.type === 'suppression') {
          const vive = !x.detail?.differee && permissions.get(x.detail?.id);
          try { x.resume = resumerAccord({ outil: x.detail?.outil || vive?.outil, input: x.detail?.input || vive?.input || {}, cible: x.detail?.cible || vive?.cible, raisons: x.detail?.raisons || vive?.raisons, portee: x.detail?.portee || vive?.portee, suppression: x.type === 'suppression', phrase: x.titre }); } catch (e) { x.resume = null; }
          // Groupable avec d'autres demandes du même fil : jamais une suppression, une action à portée importante
          // (saisie du nombre) ou une action dont la description ne correspond pas à la commande.
          x.groupable = !!x.detail?.differee && x.type === 'permission' && !x.detail?.renforce && !estExterieur(x.detail?.raisons) && x.detail?.outil !== 'ouvrir_pr' && !!x.resume && !x.resume.categories.includes('suppression') && !x.resume.avertissements.length;
        }
        if (x.detail?.differee && x.detail.outil === 'ouvrir_pr') { const i = x.detail.input || {}; x.pr = { forge: i.forge, hote: i.hote, depot: i.depot, branche: i.branche, base: i.base, commit: i.commit, commits: i.commits, stat: i.stat, titre: i.titre, corps: i.corps }; }
        // Remontée (idée T3 Code) : la demande d'un sous-fil est aussi montrée dans ses fils parents, jusqu'au premier niveau.
        if (x.thread_id && x.statut === 'ouverte') { try { const r = remonteeDe(db, x.thread_id); if (r) Object.assign(x, r); } catch {} }
        if (x.detail?.differee) { Object.assign(x, { differee: 1, vivante: 0, portee: x.detail.portee || null, renforce: !!x.detail.renforce, attendu: x.detail.renforce ? x.detail.attendu : undefined, toujours: x.type === 'suppression' ? null : String(x.detail.outil || '').startsWith('natif:') ? regleDe({ outil: x.detail.outil.slice(6), input: x.detail.input, raisons: x.detail.raisons }) : x.detail.outil === 'executer_sur_pc' ? regleDe({ outil: 'executer_sur_pc', input: x.detail.input, raisons: x.detail.raisons, project_id: x.project_id }) : null }); x.detail.apercu = JSON.stringify(x.detail.input || {}, null, 1).slice(0, 1500); delete x.detail.input; }
        else if (x.type === 'permission' || x.type === 'suppression') { const d = permissions.get(x.detail?.id); x.vivante = d ? 1 : 0; if (d) Object.assign(x, { toujours: d.suppression ? null : regleDe(d), portee: d.portee || null, renforce: !!d.renforce, attendu: d.renforce ? d.attendu : undefined }); }
        // Élément « En attente de toi » déposé par un agent : commande, où, lien, condition de coche automatique.
        if (x.detail?.attente) Object.assign(x, { attente: 1, derniere_execution: x.detail.derniere_execution || null, phrase: x.detail.phrase || null, texte: x.detail.detail || null, commande: x.detail.commande || null, ou: x.detail.ou || null, lien: x.detail.lien || null, verification: decrireCondition(x.detail.verification), execution: attente.executionEnCours(x.id) ? 'en_cours' : null, ...(() => { const m = attente.modeExecution(x.detail); return { ou_prevu: x.detail.ou || null, ou: m.ou, executable: m.executable, indispo: m.indispo, installe: !!m.installe }; })() });
        if (x.thread_id) x.fil = titreFil(x.thread_id);
      }
      return json(res, 200, l);
    }
    // Tâches bloquées ou arrêtées à montrer dans « En attente de toi » : récentes (48 h) et pas effacées (server/attente.mjs).
    if (p === '/api/attente' && req.method === 'GET') return json(res, 200, { taches: attente.tachesEnAttente(pid => owns(U, pid)) });
    // « Effacer » : une carte (ids), des tâches (taches) ou tout (tout: true). Rien n'est exécuté ni accepté : un accord
    // effacé est refusé, un message proposé n'est pas envoyé, une tâche sort seulement de la liste (elle reste dans Tâches).
    if (p === '/api/attente/effacer' && req.method === 'POST') {
      const b = await readBody(req), ici = appareilDe(req);
      const visible = x => (!x.project_id || owns(U, x.project_id)) && (!x.owner || x.owner === U.id);
      const ids = b.tout ? db.raw.prepare(`SELECT id FROM demandes WHERE statut = 'ouverte'`).all().map(x => x.id)
        : (Array.isArray(b.ids) ? b.ids : []).map(x => Number(String(x).replace(/^Q/i, ''))).filter(Boolean).slice(0, 500);
      let n = 0, deja = 0;
      for (const id of ids) {
        const d = db.raw.prepare(`SELECT * FROM demandes WHERE id = ?`).get(id);
        if (!d || !visible(d)) continue;
        if (d.statut !== 'ouverte') { deja++; continue; }
        let detail = {}; try { detail = JSON.parse(d.detail || '{}'); } catch {}
        if (!attente.effacer(d.id, { appareil: ici }).ok) { deja++; continue; }
        n++;
        if (detail.differee || d.type === 'permission' || d.type === 'suppression') journalGarde.noter({ fil: d.thread_id, projet: d.project_id, outil: detail.outil, cible: detail.cible || d.titre, decision: 'refusé par l’utilisateur', regle: `Q${d.id} effacée` });
        // Ancienne carte encore attendue par l'agent : refus (jamais un accord).
        if (!detail.differee && (d.type === 'permission' || d.type === 'suppression')) { const v = permissions.get(detail.id); if (v) v.resolve({ behavior: 'deny', message: 'L’utilisateur a effacé cette demande : refusé. Ne réessaie pas autrement.' }); }
        if (d.type === 'envoi' && detail.envoi) {
          const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(Number(detail.envoi));
          if (e && e.statut === 'en_attente') { db.raw.prepare(`UPDATE envois SET statut = 'refuse', resultat = ?, decided_at = ? WHERE id = ?`).run(`effacé par l’utilisateur (${ici})`, new Date().toISOString(), e.id); runner.emit({ type: 'envoi', project_id: e.project_id, envoi: { ...e, statut: 'refuse' } }); }
        }
      }
      const tids = b.tout ? attente.tachesEnAttente(pid => owns(U, pid)).map(t => t.id) : (Array.isArray(b.taches) ? b.taches : []).map(Number).filter(Boolean).slice(0, 200);
      let nt = 0;
      for (const id of tids) { const t = db.raw.prepare(`SELECT project_id FROM tasks WHERE id = ?`).get(id); if (t && owns(U, t.project_id) && attente.effacerTache(id)) nt++; }
      if (n || nt) { securite.audit(req, { action: 'attente-effacer', demandes: n, taches: nt, tout: !!b.tout, appareil: ici }); runner.emit({ type: 'demande', statut: 'ecartee', effacement: true }); }
      return json(res, 200, { ok: true, effacees: n, taches: nt, deja });
    }
    // Jacquard traite maintenant ce qu'il peut faire lui-même dans « En attente de toi » (sinon : toutes les 10 min).
    if (p === '/api/attente/traiter' && req.method === 'POST') { const r = await attente.traiterAuto({ force: true }); securite.audit(req, { action: 'attente-traiter', faits: r.faits.length }); return json(res, 200, r); }
    // Élément « En attente de toi » (geste, question, relecture) : Fait, Plus besoin, Exécuter, Répondre.
    if ((m = p.match(/^\/api\/attente\/(\d+)$/)) && req.method === 'POST') {
      const d = attente.lire(Number(m[1]));
      if (!d || !attente.estAttente(d) || (d.project_id && !owns(U, d.project_id)) || (d.owner && d.owner !== U.id)) return json(res, 404, { error: 'élément introuvable' });
      const b = await readBody(req), ici = appareilDe(req);
      const r = b.action === 'fait' ? attente.cocher(d.id, { par: 'main', appareil: ici }) : b.action === 'plus_besoin' ? attente.ecarter(d.id, { appareil: ici })
        : b.action === 'repondre' ? attente.repondreTexte(d.id, b.texte, { appareil: ici }) : b.action === 'executer' ? await attente.executer(d.id, { appareil: ici })
        : b.action === 'valider' || b.action === 'refuser' ? attente.trancher(d.id, b.action === 'valider', { appareil: ici }) : { code: 400, error: 'action : fait, plus_besoin, executer, repondre, valider, refuser ou phrase' };
      if (r.code === 200) securite.audit(req, { action: `attente-${b.action}`, demande: d.id, commande: b.action === 'executer' ? d.detailJ.commande : undefined, ou: d.detailJ.ou, appareil: ici });
      const { code, ...corps } = r; return json(res, code, corps);
    }
    // Mêmes gestes sur une tâche bloquée de « En attente de toi » : Plus tard, Reprendre, Répondre en texte (dans son fil).
    if ((m = p.match(/^\/api\/attente\/taches\/(\d+)\/(plus-tard|reprendre|texte)$/)) && req.method === 'POST') {
      const t = db.raw.prepare(`SELECT id, project_id FROM tasks WHERE id = ?`).get(Number(m[1]));
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'tâche introuvable' });
      const b = await readBody(req), ici = appareilDe(req);
      const r = m[2] === 'plus-tard' ? attente.plusTardTache(t.id, { choix: b.choix, date: b.date })
        : m[2] === 'reprendre' ? attente.reprendreTache(t.id) : attente.repondreTache(t.id, b.texte);
      if (r.code === 200) securite.audit(req, { action: `attente-tache-${m[2]}`, tache: t.id, appareil: ici });
      const { code, ...corps } = r; return json(res, code, corps);
    }
    // Gestes communs à TOUT élément de « En attente de toi » (fiche 9db84380d7ad) : Plus tard (liste « À plus tard »), Reprendre,
    // Répondre en texte (ferme un geste, une question ou une relecture ; seulement transmis pour un accord ou une phrase exigée).
    if ((m = p.match(/^\/api\/demandes\/(\d+)\/(plus-tard|reprendre|texte)$/)) && req.method === 'POST') {
      const d = db.raw.prepare(`SELECT * FROM demandes WHERE id = ?`).get(Number(m[1]));
      if (!d || (d.project_id && !owns(U, d.project_id)) || (d.owner && d.owner !== U.id)) return json(res, 404, { error: 'demande introuvable' });
      const b = await readBody(req), ici = appareilDe(req);
      const r = m[2] === 'plus-tard' ? attente.plusTard(d.id, { choix: b.choix, date: b.date, appareil: ici })
        : m[2] === 'reprendre' ? attente.reprendre(d.id) : attente.repondreTexte(d.id, b.texte, { appareil: ici });
      if (r.code === 200) securite.audit(req, { action: `attente-${m[2]}`, demande: d.id, appareil: ici });
      const { code, ...corps } = r; return json(res, code, corps);
    }
    // Réponse à une demande par son numéro (vue « En attente », bouton « Refuser » d'une notification).
    // Accord encore attendu par l'agent → même chemin que la carte ; orphelin (redémarrage, 30 min) → « oui » relance le fil.
    if ((m = p.match(/^\/api\/demandes\/(\d+)$/)) && req.method === 'POST') {
      const d = db.raw.prepare(`SELECT * FROM demandes WHERE id = ?`).get(Number(m[1]));
      if (!d || (d.project_id && !owns(U, d.project_id)) || (d.owner && d.owner !== U.id)) return json(res, 404, { error: 'demande introuvable' });
      if (d.statut !== 'ouverte') return json(res, 409, { error: messageDejaRepondu({ option_choisie: d.reponse, repondu_le: d.repondu_le }), deja_repondu: true, statut: d.statut, reponse: d.reponse, option_choisie: libelleOptionChoisie({ reponse: d.reponse }), repondu_le: d.repondu_le || null, par_appareil: d.par_appareil });
      const b = await readBody(req); const oui = b.decision === 'oui' || b.decision === 'toujours', ici = appareilDe(req);
      if (!['oui', 'non', 'toujours'].includes(b.decision)) return json(res, 400, { error: 'décision : oui ou non' });
      const detail = d.detail ? JSON.parse(d.detail) : {};
      // Accord différé : le serveur exécute l'action figée (pas de double exécution : un seul « oui » gagne).
      if (detail.differee) {
        const natif = String(detail.outil || '').startsWith('natif:');
        const toujours = b.decision === 'toujours' && (natif || detail.outil === 'executer_sur_pc') && d.type !== 'suppression' ? () => {
          const regle = regleDe({ outil: natif ? detail.outil.slice(6) : detail.outil, input: detail.input, raisons: detail.raisons, project_id: d.project_id }); if (!regle) return;
          const f = join(ROOT, 'data', 'regles-autorisees.json'); let l = []; try { l = JSON.parse(readFileSync(f, 'utf8')); } catch {}
          if (!l.some(r => JSON.stringify(r) === JSON.stringify(regle))) { l.push(regle); writeFileSync(f, JSON.stringify(l, null, 1)); }
          securite.audit(req, { action: 'permission-toujours', regle, demande: d.id });
        } : null;
        const r = accords.repondre(d.id, { oui, appareil: ici, confirmation: b.confirmation, toujours });
        if (r.code === 200) securite.audit(req, { action: oui ? 'accord-differe-valide' : 'accord-differe-refuse', demande: d.id, outil: detail.outil, cible: detail.cible, suppression: d.type === 'suppression', appareil: ici });
        const { code, ...corps } = r; return json(res, code, corps);
      }
      if (b.decision === 'toujours') return json(res, 400, { error: 'décision : oui ou non' });
      if (d.type === 'permission' || d.type === 'suppression') {
        const vivant = permissions.get(detail.id);
        if (vivant && vivant.owner === U.id) {
          // Même règle que la carte : une grosse action se confirme en tapant le nombre de fichiers.
          if (oui && vivant.renforce && String(b.confirmation || '').replace(/\s/g, '') !== vivant.attendu) return json(res, 400, { error: `action importante : tape ${vivant.attendu} (le nombre de fichiers concernés) pour confirmer`, renforce: true });
          demande.fermer(d.cle, 'repondue', oui ? 'autorisé' : 'refusé', ici);
          securite.audit(req, { action: oui ? 'permission-accordee' : 'permission-refusee', outil: vivant.outil, cible: vivant.cible, suppression: vivant.suppression, appareil: ici });
          vivant.resolve(oui ? { behavior: 'allow' } : { behavior: 'deny', message: 'L’utilisateur a refusé. Ne réessaie pas autrement : demande-lui ce qu\'il préfère.' });
          return json(res, 200, { ok: true, statut: 'repondue' });
        }
        demande.fermer(d.cle, 'repondue', oui ? 'autorisé (fil relancé)' : 'refusé', ici);
        securite.audit(req, { action: oui ? 'permission-accordee-apres' : 'permission-refusee', demande: d.id, appareil: ici });
        const t = d.thread_id && db.getThread(d.thread_id);
        if (t) {
          const txt = `[Réponse de l’utilisateur à la demande Q${d.id}, depuis ${ici}] ${oui ? 'OUI' : 'NON'} pour : « ${d.titre} »${detail.cible && detail.cible !== d.titre ? ` (${String(detail.cible).slice(0, 400)})` : ''}.`;
          if (oui) { if (runner.running.has(t.id)) runner.enqueue(t, txt + ' Refais cette action maintenant ; le garde te la redemandera, l’utilisateur confirmera.', 'auto', 'jacquard'); else runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: txt + ' Tu ne l\'attendais plus (délai ou redémarrage) : refais cette action maintenant ; le garde te la redemandera et l’utilisateur confirmera.' }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message })); }
          else { const msg = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: txt }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: msg }); }
        }
        return json(res, 200, { ok: true, statut: 'repondue', relance: !!(oui && t) });
      }
      if (d.type === 'envoi') {
        // Seul « Refuser » passe par ici : envoyer se fait sur la carte qui montre tout le message (et redemande la phrase).
        if (oui) return json(res, 400, { error: 'ouvre la carte du message pour l’envoyer' });
        const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(Number(detail.envoi));
        if (e && e.statut === 'en_attente') {
          db.raw.prepare(`UPDATE envois SET statut = 'refuse', resultat = ?, decided_at = ? WHERE id = ?`).run(`décliné par l’utilisateur (${ici})`, new Date().toISOString(), e.id);
          securite.audit(req, { action: 'decision-envoi', envoi: e.id, decision: 'refuse', a: e.destinataires, appareil: ici });
          contexte.journal(e.project_id, `Envoi #${e.id} à ${e.destinataires} : décliné par l’utilisateur`);
        }
        demande.fermer(d.cle, 'repondue', 'refuse', ici);
        if (e) runner.emit({ type: 'envoi', project_id: e.project_id, envoi: { ...e, statut: 'refuse' } });
        return json(res, 200, { ok: true, statut: 'repondue' });
      }
      return json(res, 400, { error: 'réponds à cette demande depuis sa carte' });
    }
    // Harnais du projet : le fichier, le harnais effectif (avec héritage), et les gabarits.
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/harnais$/)) && owns(U, m[1])) {
      const f = join(contexte.projectDir(m[1]), 'harnais.yaml');
      if (req.method === 'GET') {
        const gab = Object.fromEntries(readdirSync(join(ROOT, 'config', 'gabarits')).filter(x => x.endsWith('.yaml')).map(x => [x.replace(/\.yaml$/, ''), readFileSync(join(ROOT, 'config', 'gabarits', x), 'utf8')]));
        return json(res, 200, { texte: existsSync(f) ? readFileSync(f, 'utf8') : '', effectif: createHarnais({ db, contexte }).effectif(m[1]), gabarits: gab });
      }
      if (req.method === 'PUT') {
        if (!securite.confiance(req)) return json(res, 403, { error: 'changer les droits d\'un projet demande de retaper ta phrase', confiance: true });
        const b = await readBody(req); const texte = String(b.texte || '');
        if (!texte.trim()) { if (existsSync(f)) renameSync(f, f + '.ancien'); return json(res, 200, { ok: true, effectif: createHarnais({ db, contexte }).effectif(m[1]) }); }
        const tmp = f + '.verif'; writeFileSync(tmp, texte);
        try { const dir = contexte.projectDir(m[1]); renameSync(tmp, f); lireHarnais(dir); } catch (e) { return json(res, 400, { error: e.message }); }
        securite.audit(req, { action: 'harnais', projet: m[1] });
        return json(res, 200, { ok: true, effectif: createHarnais({ db, contexte }).effectif(m[1]) });
      }
    }
    if ((p === '/api/acces' || p.startsWith('/api/acces/')) && await acces.routes(req, res, { p, U })) return; // menu Mode › Accès : server/acces.mjs
    if (p.startsWith('/api/controle') && await controle.routes(req, res, { p, U, getThread: id => { const t = db.getThread(id); return t && owns(U, t.project_id) ? t : null; } })) return; // navigateur partagé : server/sessions-controle.mjs
    if (p === '/api/fils-simultanes' && await filsReglables.routes(req, res, { p, U })) return; // Réglages › Fils en même temps : server/fils-reglables.mjs
    if ((p === '/api/environnements' || p.startsWith('/api/environnements/')) && await environnements.routes(req, res, { p, U, url })) return; // Réglages › Environnements
    if (p.startsWith('/api/fichiers/') && await routesExplorateur(req, res, { p, q, U })) return; // explorateur de fichiers : server/explorateur.mjs
    if ((p === '/api/chrome' || p.startsWith('/api/chrome/')) && await navigateurPC.routes(req, res, { p, U, url, json, readBody })) return; // extension Chrome : server/navigateur-pc.mjs
    if ((p === '/api/pc' || p.startsWith('/api/pc/')) && await routesPC(req, res, { p, U, url })) return; // exécuteur PC : server/routes-pc.mjs
    if (p.startsWith('/api/appli/maj') && await appliMaj.routes(req, res, { p, U, json })) return; // mise à jour de l'appli PC : server/appli-maj.mjs
    // ----- Skills : liste (pour un projet), lecture, écriture, retrait ; propositions des agents -----
    // Bibliothèque (lot 7) : rôles préconçus et skills, recherche par mot-clé (q) et par rôle (role).
    // Classement vivant (30/11, server/classement.mjs, server/skills-vivants.mjs) : notes, rangs, votes, forçages, veille.
    if (p === '/api/classement' && req.method === 'GET') {
      const cats = ['modele', 'role', 'mcp', 'outil'];
      return json(res, 200, { categories: Object.fromEntries(cats.map(c => [c, classement.tableau(c).slice(0, 60)])), veille: vivants.etatVeille() });
    }
    if (p === '/api/classement/vote' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        if (b.message_id) { const v = vivants.voterLigne(b.message_id, String(b.nom || ''), b.vote); try { retours.depuisVote({ message_id: b.message_id, nom: String(b.nom || ''), vote: b.vote }); } catch {} return json(res, 200, v); }
        if (!b.categorie || !b.candidat) return json(res, 400, { error: 'categorie et candidat (ou message_id et nom)' });
        const r = classement.voterCandidat(String(b.categorie), String(b.candidat), b.vote);
        if (String(b.categorie) === 'skill') { try { retours.depuisVote({ nom: String(b.candidat), vote: b.vote }); } catch {} }
        return json(res, 200, { ok: true, stats: r.stats });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/classement/force' && req.method === 'PUT') {
      const b = await readBody(req);
      try { const r = classement.forcer(String(b.categorie || ''), String(b.candidat || ''), b.force || null); securite.audit(req, { action: 'classement-force', categorie: b.categorie, candidat: b.candidat, force: b.force || null }); return json(res, 200, { ok: true, ...r, stats: classement.stats(r.categorie, r.candidat) }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/classement/veille' && req.method === 'POST') { const b = await readBody(req); if (b.besoin) vivants.besoin({ texte: String(b.besoin), source: 'proprio' }); return json(res, 200, await vivants.veille({ forcer: true })); }
    if ((m = p.match(/^\/api\/classement\/suggestions\/(\d+)$/)) && req.method === 'DELETE') return json(res, 200, { ok: !!vivants.ecarterSuggestion(m[1]) });
    if (p === '/api/bibliotheque' && req.method === 'GET') { const pid = q('projet'); if (pid && !owns(U, pid)) return json(res, 404, { error: 'projet introuvable' }); return json(res, 200, catalogue.chercher({ q: q('q') || '', role: q('role') || null, project_id: pid || null })); }
    // Affectations des rôles (lot 7) : quel rôle joue « principal » et « pilote » de ce projet. PUT { creneau, projet, role|null }.
    if (p === '/api/roles/affectations' && req.method === 'GET') { const pid = q('projet'); if (pid && !owns(U, pid)) return json(res, 404, { error: 'projet introuvable' }); return json(res, 200, rolesBib.affectations(pid || null)); }
    if (p === '/api/roles/affectations' && req.method === 'PUT') {
      const b = await readBody(req);
      if (b.projet && !owns(U, b.projet)) return json(res, 404, { error: 'projet introuvable' });
      try { const r = rolesBib.affecter({ creneau: b.creneau, project_id: b.projet || null, role: b.role || null, par: 'proprio' }); securite.audit(req, { action: 'role-affecte', ...r }); return json(res, 200, { ok: true, ...r, ...rolesBib.affectations(b.projet || null) }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Module « Skills et rôles » (07/12, server/skills-module.mjs). Lecture pour tous ; gestes réservés à l'admin ;
    // VALIDER une méthode importée (l'activer) ou appliquer une proposition demande de retaper la phrase.
    if (p.startsWith('/api/skills-roles')) {
      const pid = q('projet'); if (pid && !owns(U, pid)) return json(res, 404, { error: 'projet introuvable' });
      if (p === '/api/skills-roles' && req.method === 'GET') return json(res, 200, skillsModule.page({ type: q('type') || 'skill', q: q('q') || '', competence: q('competence') || '', project_id: pid || null }));
      if (!isAdmin(U)) return json(res, 403, { error: 'réservé à l’administrateur' });
      try {
        const b = req.method === 'GET' ? {} : await readBody(req);
        if (p === '/api/skills-roles/etat' && req.method === 'PUT') {
          const type = b.type === 'role' ? 'role' : 'skill';
          const enAttente = type === 'skill' && b.actif && competences.etats.lire('skill', String(b.nom || '')).statut;
          if (enAttente && !securite.confiance(req)) return json(res, 403, { error: 'valider une méthode importée demande de retaper ta phrase', confiance: true });
          const r = skillsModule.regler({ type, nom: String(b.nom || ''), actif: !!b.actif });
          securite.audit(req, { action: b.actif ? 'skill-activee' : 'skill-desactivee', type, nom: b.nom }); return json(res, 200, { ok: true, ...r });
        }
        if (p === '/api/skills-roles/noter' && req.method === 'POST') return json(res, 200, skillsModule.noter({ type: b.type, nom: String(b.nom || ''), etoiles: b.etoiles, competence: b.competence || null }));
        if (p === '/api/skills-roles/importer' && req.method === 'POST') {
          const r = await skillsModule.importerMethode({ texte: b.texte, url: b.url, nom: b.nom, competences: b.competences });
          securite.audit(req, { action: 'methode-importee', nom: r.nom || null, ok: r.ok }); return json(res, r.ok ? 200 : 400, r.ok ? r : { error: `refusée : ${r.raisons.join(' ; ')}`, ...r });
        }
        if ((m = p.match(/^\/api\/skills-roles\/relire\/([\w:-]+)$/)) && req.method === 'POST') {
          if (b.decision === 'accepter' && !securite.confiance(req)) return json(res, 403, { error: 'valider demande de retaper ta phrase', confiance: true });
          const r = skillsModule.decider(m[1], b.decision); securite.audit(req, { action: 'skill-relue', id: m[1], decision: b.decision }); return json(res, 200, r);
        }
        if (p === '/api/skills-roles/semaine' && req.method === 'POST') { skillsModule.hebdo({ forcer: true }).catch(() => {}); return json(res, 202, { ok: true, lance: true }); }
        if ((m = p.match(/^\/api\/skills-roles\/role\/([a-z][a-z0-9-]{1,39})$/))) {
          if (req.method === 'GET') { const r = rolesBib.get(m[1], pid || null, { toutes: true }); return r ? json(res, 200, r) : json(res, 404, { error: 'rôle introuvable' }); }
          if (req.method === 'PUT') {
            if (!securite.confiance(req)) return json(res, 403, { error: 'modifier un rôle demande de retaper ta phrase', confiance: true });
            if (!b.projet || !owns(U, b.projet)) return json(res, 400, { error: 'choisis le projet où retoucher ce rôle' });
            const r = rolesBib.retoucher(m[1], b.projet, b); securite.audit(req, { action: 'role-retouche', role: m[1], projet: b.projet }); runner.emit({ type: 'competence' }); return json(res, 200, r);
          }
        }
      } catch (e) { return json(res, 400, { error: e.message }); }
      return json(res, 404, { error: 'inconnu' });
    }
    if (p === '/api/competences' && req.method === 'GET') { const pid = q('projet'); if (pid && !owns(U, pid)) return json(res, 404, { error: 'projet introuvable' }); return json(res, 200, competences.lister(pid || null, { toutes: q('toutes') === '1' })); }
    if ((m = p.match(/^\/api\/competences\/([\w:%-]+)\/([a-z0-9-]+)$/)) && m[1] !== 'propositions') {
      const portee = decodeURIComponent(m[1]), nom = m[2];
      if (portee.startsWith('projet:') && !owns(U, portee.slice(7))) return json(res, 404, { error: 'projet introuvable' });
      try {
        if (req.method === 'GET') return json(res, 200, competences.lire(portee, nom));
        if (!securite.confiance(req)) return json(res, 403, { error: 'modifier une skill demande de retaper ta phrase', confiance: true });
        if (req.method === 'PUT') { const b = await readBody(req); const r = competences.ecrire(portee, nom, b); securite.audit(req, { action: 'skill', portee, nom }); return json(res, 200, r); }
        if (req.method === 'DELETE') { competences.retirer(portee, nom); securite.audit(req, { action: 'skill-retiree', portee, nom }); return json(res, 200, { ok: true }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((m = p.match(/^\/api\/competences\/propositions\/([\w-]+)$/))) {
      const pr = competences.proposition(m[1]);
      if (!pr || (pr.project_id && !owns(U, pr.project_id))) return json(res, 404, { error: 'proposition introuvable' });
      if (req.method === 'GET') return json(res, 200, pr);
      if (req.method === 'POST') {
        const b = await readBody(req);
        if (b.decision === 'accepter') {
          if (!securite.confiance(req)) return json(res, 403, { error: 'ajouter une skill demande de retaper ta phrase', confiance: true });
          try { competences.ecrire(b.portee || pr.portee, pr.nom, { description: b.description ?? pr.description, corps: b.corps ?? pr.corps }); } catch (e) { return json(res, 400, { error: e.message }); }
        }
        competences.clore(pr.id, b.decision === 'accepter' ? 'acceptee' : 'refusee');
        demande.fermer(`competence:${pr.id}`, 'repondue', b.decision === 'accepter' ? 'acceptée' : 'refusée');
        runner.emit({ type: 'competence', proposition: pr.id });
        return json(res, 200, { ok: true });
      }
    }
    if (p === '/api/garde/journal' && req.method === 'GET') {
      // Chacun ne voit que ce qui concerne ses projets ; les lignes sans projet (garde sans contexte) : l’utilisateur seulement.
      const entrees = journalGarde.lire({ limit: q('limit') || 200, visible: e => e.projet ? owns(U, e.projet) : U.id === 'proprio' })
        .map(e => ({ ...e, projet_nom: e.projet ? db.getProject(e.projet)?.name || e.projet : null, fil_titre: e.fil ? db.getThread(e.fil)?.title || null : null }));
      return json(res, 200, { entrees });
    }
    if (p === '/api/regles-autorisees' && req.method === 'GET') { let l = []; try { l = JSON.parse(readFileSync(REGLES_AUTO, 'utf8')); } catch {} return json(res, 200, l); }
    if ((m = p.match(/^\/api\/regles-autorisees\/(\d+)$/)) && req.method === 'DELETE') { let l = []; try { l = JSON.parse(readFileSync(REGLES_AUTO, 'utf8')); } catch {} const r = l.splice(Number(m[1]), 1); writeFileSync(REGLES_AUTO, JSON.stringify(l, null, 1)); securite.audit(req, { action: 'regle-retiree', regle: r[0] }); return json(res, 200, l); }
    if ((m = p.match(/^\/api\/permissions\/(\w+)$/)) && req.method === 'POST') {
      const d = permissions.get(m[1]);
      if (!d || d.owner !== req.user.id) return json(res, 404, { error: 'demande introuvable ou déjà traitée' });
      const b = await readBody(req);
      // Grosse action : la confirmation (nombre de fichiers) vaut aussi pour « toujours » (elle passait avant, 29/11).
      if (b.decision === 'toujours' && d.renforce && String(b.confirmation || '').replace(/\s/g, '') !== d.attendu) return json(res, 400, { error: `action importante : tape ${d.attendu} (le nombre de fichiers concernés) pour confirmer` });
      demande.fermer(`perm:${d.id}`, 'repondue', b.decision === 'non' ? 'refusé' : b.decision === 'toujours' ? 'toujours autorisé' : 'autorisé', appareilDe(req));
      if (b.decision === 'toujours' && !d.suppression) {
        // « Toujours autoriser » (comme Claude Code) : règle mémorisée, plus de demande pour ce genre d'action.
        const f = join(ROOT, 'data', 'regles-autorisees.json');
        let regles = []; try { regles = JSON.parse(readFileSync(f, 'utf8')); } catch {}
        const regle = regleDe(d);
        if (regle && !regles.some(r => JSON.stringify(r) === JSON.stringify(regle))) { regles.push(regle); writeFileSync(f, JSON.stringify(regles, null, 1)); }
        securite.audit(req, { action: 'permission-toujours', regle });
        d.resolve({ behavior: 'allow' });
        return json(res, 200, { ok: true, regle });
      }
      // Grosse action (beaucoup de fichiers ou de données) : l’utilisateur confirme en tapant le nombre de fichiers concernés.
      if ((b.decision === 'oui' || b.decision === 'toujours') && d.renforce && String(b.confirmation || '').replace(/\s/g, '') !== d.attendu) return json(res, 400, { error: `action importante : tape ${d.attendu} (le nombre de fichiers concernés) pour confirmer` });
      if (b.decision === 'oui') {
        securite.audit(req, { action: 'permission-accordee', outil: d.outil, cible: d.cible, suppression: d.suppression });
        d.resolve({ behavior: 'allow' });
      } else {
        securite.audit(req, { action: 'permission-refusee', outil: d.outil, cible: d.cible });
        d.resolve({ behavior: 'deny', message: `L’utilisateur a refusé${b.raison ? ' : ' + String(b.raison).slice(0, 300) : ''}. Ne réessaie pas autrement : demande-lui ce qu'il préfère.` });
      }
      return json(res, 200, { ok: true });
    }
    // Vue Architecture : toute la hiérarchie avec le stade de chaque fil et tâche (server/carte.mjs).
    if (p === '/api/carte' && req.method === 'GET') return json(res, 200, carte.etat(U.id));
    // Carte en direct : qui a lancé quoi, et les messages échangés entre projets (les 40 derniers).
    if (p === '/api/carte/echanges' && req.method === 'GET') {
      const mes = new Set(db.listProjects(U.id).map(x => x.id));
      const mails = db.raw.prepare(`SELECT from_project, from_thread, to_project, substr(texte, 1, 140) texte, created_at FROM mailbox ORDER BY id DESC LIMIT 80`).all().filter(m => mes.has(m.from_project) && mes.has(m.to_project)).slice(0, 40);
      const lances = db.raw.prepare(`SELECT t.id, t.project_id, t.title, m.author, m.created_at FROM threads t JOIN messages m ON m.id = (SELECT MIN(id) FROM messages WHERE thread_id = t.id) WHERE m.author LIKE 'projet:%' AND t.archive = 0 ORDER BY m.id DESC LIMIT 60`).all().filter(x => mes.has(x.project_id)).map(x => ({ ...x, par: x.author.slice(7) }));
      return json(res, 200, { mails, lances });
    }
    // Pièces jointes (bouton +, glisser-déposer, Ctrl+V, partage Android) : rangées dans le projet, l'agent les lit (images comprises).
// Type réel d'après les premiers octets (signature), indépendamment du nom.
function typeReel(b) {
  const h = b.subarray(0, 16), hex = h.toString('hex'), debut = b.subarray(0, 256).toString('latin1');
  if (hex.startsWith('4d5a') || hex.startsWith('7f454c46') || /^(feedfac[ef]|cefaedfe|cffaedfe|cafebabe)/.test(hex) || debut.startsWith('#!')) return 'executable';
  if (/^(ffd8ff|89504e47|47494638|52494646.{8}57454250)/.test(hex)) return 'image';
  if (hex.startsWith('25504446')) return 'pdf';
  if (hex.startsWith('504b0304')) return 'zip';
  return 'autre';
}
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/pieces-jointes$/)) && req.method === 'POST') {
      if (!owns(U, m[1])) return json(res, 404, { error: 'projet introuvable' });
      const nom = String(url.searchParams.get('nom') || 'fichier').normalize('NFC').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '').slice(0, 120) || 'fichier';
      if (/\.(exe|bat|cmd|ps1|msi|scr|com|vbs|js|mjs|sh)$/i.test(nom)) return json(res, 400, { error: 'type de fichier refusé (exécutable)' });
      const buf = await readRaw(req, 30 * 1024 * 1024);
      // Le contenu compte, pas le nom : un exécutable ou un script renommé en .jpg est refusé, comme une image qui n'en est pas une.
      const type = typeReel(buf);
      if (type === 'executable') return json(res, 400, { error: 'type de fichier refusé (exécutable ou script)' });
      if (/\.(jpe?g|png|gif|webp)$/i.test(nom) && type !== 'image') return json(res, 400, { error: 'ce fichier n’est pas une image valide' });
      const fil = String(url.searchParams.get('fil') || '').replace(/[^\w-]/g, '').slice(0, 8);
      const dossier = join(contexte.projectDir(m[1]), 'donnees', 'pieces-jointes', ...(fil ? [fil] : []));
      mkdirSync(dossier, { recursive: true });
      const fin = `${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${nom}`;
      writeFileSync(join(dossier, fin), buf);
      // N3 (07/12) : empreinte de la pièce envoyée par l’utilisateur, lue par le garde (pieceDeUtilisateur) ; dossier intouchable par les agents.
      try { const reg = join(ROOT, 'data', 'instantanes', 'pieces-proprio.json'); mkdirSync(join(ROOT, 'data', 'instantanes'), { recursive: true }); let r = {}; try { r = JSON.parse(readFileSync(reg, 'utf8')); } catch {} r[createHash('sha256').update(buf).digest('hex')] = { chemin: join(dossier, fin), at: new Date().toISOString() }; writeFileSync(reg, JSON.stringify(r)); } catch {}
      return json(res, 201, { chemin: `donnees/pieces-jointes/${fil ? fil + '/' : ''}${fin}`, taille: buf.length, type });
    }
    // ----- Contexte et coût d'un fil (A7 / A11) -----
    // Jauge du contexte, résumés, passations, retours arrière, budget.
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/suggestion$/)) && req.method === 'GET') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      const x = await suggestion.pour(t.id);
      return json(res, 200, { suggestion: x.texte || null, raison: x.raison || null, cache: !!x.cache });
    }
    // Modifs du fil (idée T3 Code) : diff lisible, « Valider » (commit local), « Ouvrir la PR » (dépose une carte d'accord ;
    // rien ne part avant le clic de l’utilisateur sur cette carte).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/modifs$/)) && req.method === 'GET') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      const { code, ...r } = modifsFil.modifs(t.id, { resume: url.searchParams.get('resume') === '1' }); return json(res, code, r);
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/modifs\/(valider|pr)$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'l’agent travaille encore dans ce fil : attends la fin de sa réponse' });
      const b = await readBody(req), ici = appareilDe(req);
      if (m[2] === 'valider') {
        const { code, ...r } = modifsFil.valider(t.id, { message: b.message, appareil: ici });
        if (r.ok && !r.rien) { securite.audit(req, { action: 'modifs-valider', fil: t.id, commit: r.commit, branche: r.branche, appareil: ici }); try { const ev = runner.filCtx.evenement(t, `Validé : commit ${r.commit} sur ${r.branche} (${r.fichiers} fichier${r.fichiers > 1 ? 's' : ''})`, { modifs: { commit: r.commit, branche: r.branche } }); } catch {} }
        return json(res, code, r);
      }
      const pr = modifsFil.preparerPR(t.id, { titre: b.titre, corps: b.corps, distant: b.distant || null });
      if (pr.code !== 200) return json(res, pr.code, { error: pr.error });
      const r = accords.deposer({ proprio: ownerOf(t.project_id) || U.id, from: t.project_id, th: t.id, outil: 'ouvrir_pr', input: pr.input, phrase: pr.phrase, raison: pr.raison, cible: `${pr.input.url} : ${pr.input.branche} → ${pr.input.base} (${pr.input.commit.slice(0, 12)})` });
      securite.audit(req, { action: 'modifs-pr-carte', fil: t.id, demande: r.id, commit: pr.input.commit, appareil: ici });
      return json(res, 200, { ok: true, demande: r.id, deja: !!r.deja, carte: `Q${r.id}` });
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/contexte$/)) && req.method === 'GET') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      return json(res, 200, { ...runner.filCtx.etat(t.id), budget: runner.budgets.etatFil(t.id) });
    }
    // /compact [consigne] : résumer tout le fil maintenant (la prochaine session repart du résumé).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/compacter$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : attends sa fin' });
      const b = await readBody(req);
      try { const c = await runner.filCtx.compacter(t.id, { declencheur: 'manuel', consigne: String(b.consigne || '').slice(0, 500) || null, tokens_avant: t.contexte_tokens || null }); return json(res, 200, { ok: true, compaction: c }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Contexte projet vivant : état, mise à jour immédiate, acceptation d'une proposition.
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/contexte-auto(\/maj|\/accepter)?$/))) {
      if (!owns(U, m[1])) return json(res, 404, { error: 'projet introuvable' });
      if (!m[2]) return json(res, 200, runner.ctxProjet.info(m[1]));
      if (req.method !== 'POST') return json(res, 405, { error: 'POST attendu' });
      try {
        if (m[2] === '/maj') return json(res, 200, { ...(await runner.ctxProjet.mettreAJour(m[1], { force: true, raison: 'demandée par l’utilisateur' })), info: runner.ctxProjet.info(m[1]) });
        runner.ctxProjet.accepter(m[1]); return json(res, 200, { ok: true, info: runner.ctxProjet.info(m[1]) });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Résumer tout ce qui précède (sens = avant) ou tout ce qui suit (sens = apres) un message.
    if ((m = p.match(/^\/api\/messages\/(\d+)\/resumer$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : attends sa fin' });
      const b = await readBody(req);
      const sens = b.sens === 'apres' ? 'apres' : 'avant';
      try {
        const c = await runner.filCtx.compacter(t.id, { declencheur: sens, consigne: String(b.consigne || '').slice(0, 500) || null, ...(sens === 'avant' ? { a: msg.id } : { de: msg.id }) });
        return json(res, 200, { ok: true, compaction: c });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Passation de relais à la main : fiche rédigée à partir du fil, nouvelle session au prochain message.
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/passation$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : attends sa fin' });
      try { return json(res, 200, { ok: true, ...(await runner.filCtx.passation(t.id, { raison: 'manuelle', tokens: t.contexte_tokens || null })) }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Avis de l’utilisateur sur une réponse (02/12) : etoiles 1 à 5 (commentaire facultatif), 0 pour retirer.
    if ((m = p.match(/^\/api\/messages\/(\d+)\/avis$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT id, thread_id FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message introuvable' });
      const b = await readBody(req);
      const r = avis.poser(msg.id, { etoiles: b.etoiles ?? null, note: b.note ?? null, commentaire: String(b.commentaire || ''), source: 'bouton', envoyer: !!b.envoyer });
      return json(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/avis/bilan' && req.method === 'GET') return json(res, 200, avis.bilan({ depuis_h: Math.min(24 * 90, Math.max(1, Number(q('heures')) || 24)) }));
    // Réaction de l’utilisateur sur un message (01/12) : bascule (posée ou retirée), comme une pastille Claude.
    if ((m = p.match(/^\/api\/messages\/(\d+)\/reaction$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT id, thread_id, meta FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message introuvable' });
      const b = await readBody(req);
      let meta = {}; try { meta = JSON.parse(msg.meta || '{}') || {}; } catch {}
      const r = basculerReaction(meta, b.emoji, 'proprio');
      if (r.error) return json(res, 400, { error: r.error });
      db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(r.meta), msg.id);
      // Réponse routée par spécialité (02/12) : 👍 / 👎 votent pour le couple (skill, moteur) du classement.
      try { routageSkills.reaction(meta, String(b.emoji || '').trim(), r.pose); } catch {}
      runner.emit({ type: 'message_maj', thread_id: t.id, project_id: t.project_id, id: msg.id });
      return json(res, 200, { ok: true, pose: r.pose, reactions: r.meta.reactions || [] });
    }
    // /rewind : revenir juste après ce message. La suite est archivée (masquée), pas supprimée ; fichiers remis comme avant
    // si demandé (copies prises par le garde avant chaque écriture).
    if ((m = p.match(/^\/api\/messages\/(\d+)\/rewind$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : arrête-la d\'abord' });
      const b = await readBody(req);
      const faits = [];
      if (b.fichiers) {
        // Réponses masquées, de la plus récente à la plus ancienne : chaque fichier revient à son état d'avant.
        const apres = db.raw.prepare(`SELECT meta FROM messages WHERE thread_id = ? AND id > ? AND masque IS NULL AND role = 'assistant' ORDER BY id DESC`).all(t.id, msg.id);
        const ids = new Set(apres.flatMap(x => { try { return (JSON.parse(x.meta || '{}').tools || []).map(o => o.id); } catch { return []; } }));
        let lignes = []; try { lignes = readFileSync(join(ROOT, 'data', 'instantanes', 'index.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => ids.has(x.id)); } catch {}
        for (const x of lignes.reverse()) {
          try {
            if (x.existait && x.copie && existsSync(x.copie)) { writeFileSync(x.chemin, readFileSync(x.copie)); faits.push({ chemin: x.chemin, action: 'restauré' }); }
            else if (!x.existait && existsSync(x.chemin)) { renameSync(x.chemin, `${x.chemin}.annule-${Date.now()}`); faits.push({ chemin: x.chemin, action: 'mis de côté (créé après ce point)' }); }
          } catch (e) { faits.push({ chemin: x.chemin, action: `échec : ${e.message}` }); }
        }
      }
      try {
        const r = runner.filCtx.rewind(t.id, msg.id, { fichiers: faits });
        securite.audit(req, { action: 'rewind', fil: t.id, apres: msg.id, masques: r.masques, fichiers: faits.length });
        runner.emit({ type: 'thread', thread: db.getThread(t.id) });
        return json(res, 200, { ok: true, retour: r.id, masques: r.masques, fichiers: faits });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/rewind\/(\d+)\/annuler$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : attends sa fin' });
      try { const r = runner.filCtx.annulerRewind(t.id, Number(m[2])); runner.emit({ type: 'thread', thread: db.getThread(t.id) }); return json(res, 200, { ok: true, ...r }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Relancer un fil en échec (audit du 30/11, bouton « Relancer » de la vue Agents en cours) : refait la dernière demande
    // du fil (message juste au-dessus), sans la recopier. Session de l’utilisateur seulement (route de l'interface).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/relancer$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (runner.running.has(t.id)) return json(res, 409, { error: 'ce fil travaille déjà' });
      const dernier = db.raw.prepare(`SELECT id, author FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(t.id);
      if (!dernier) return json(res, 400, { error: 'aucune demande à relancer dans ce fil' });
      if (t.etat === 'pause') db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ?`).run(t.id);
      securite.audit(req, { action: 'relancer-fil', fil: t.id });
      try { runner.sante.leverEcarts(); } catch {} // le réseau est peut-être revenu : on réessaie vraiment (banc réel, 30/11)
      runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: 'L’utilisateur relance ce fil après un échec' });
      runner.runTurn({ thread: db.getThread(t.id), sel: 'auto', author: 'jacquard', text: '(L’utilisateur relance ce fil après un échec : refais la dernière demande, juste au-dessus. Ne refais pas ce qui est déjà fait ; si la même erreur revient, dis-le en une ligne au lieu de réessayer en boucle.)' })
        .catch(err => runner.emit({ type: 'error', thread_id: t.id, error: err.message }));
      runner.emit({ type: 'thread', thread: db.getThread(t.id) });
      return json(res, 202, { ok: true });
    }
    // Reprendre un fil mis en pause par le filet de sécurité (bouton de la carte, ou file « En attente de toi »).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/reprendre$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ?`).run(t.id);
      try { runner.relancesAuto?.remettre(t.id); } catch {} // « Reprendre » vaut un message de l’utilisateur pour le filet anti-boucle
      demande.fermerType(`pause:${t.id}`, 'repondue', 'reprendre');
      securite.audit(req, { action: 'reprendre-fil', fil: t.id });
      runner.filCtx.evenement(db.getThread(t.id), '▶ l’utilisateur a repris ce fil.', { reprise: true });
      if (!runner.running.has(t.id)) {
        const tache = db.raw.prepare(`SELECT * FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
        if (tache && tache.etat === 'bloque') runner.runTask(tache.id);
        else runner.runTurn({ thread: db.getThread(t.id), sel: 'auto', author: 'jacquard', text: '(L’utilisateur a repris ce fil après la pause du filet de sécurité : reprends le travail à partir de la fiche de passation, en évitant ce qui a déclenché la pause.)' }).catch(err => runner.emit({ type: 'error', thread_id: t.id, error: err.message }));
      }
      runner.emit({ type: 'thread', thread: db.getThread(t.id) });
      return json(res, 200, { ok: true });
    }
    // Budget d'un fil : état, réglage, « continuer avec +X » ou « arrêter » (depuis la carte ou la file d'attente).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/budget$/))) {
      const t = db.getThread(m[1]);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      if (req.method === 'GET') return json(res, 200, runner.budgets.etatFil(t.id));
      const b = await readBody(req);
      const num = v => (v === '' || v == null ? null : Number(v));
      if (b.action === 'regler') {
        const usd = num(b.usd), tokens = num(b.tokens);
        if ((usd != null && !(usd >= 0 && usd < 10000)) || (tokens != null && !(tokens >= 0 && tokens < 1e10))) return json(res, 400, { error: 'budget invalide' });
        db.raw.prepare(`UPDATE threads SET budget_usd = ?, budget_tokens = ? WHERE id = ?`).run(usd, tokens == null ? null : Math.round(tokens), t.id);
        securite.audit(req, { action: 'budget-fil', fil: t.id, usd, tokens });
      } else if (b.action === 'continuer' || b.action === 'sans_limite') {
        // L'interface envoie des euros (« Continuer +1 € ») ; « usd » reste accepté (anciens clients, agents).
        const usd = Math.max(0, (num(b.eur) != null ? eurVersUsd(num(b.eur)) : num(b.usd)) || 0), tokens = Math.max(0, Math.round(num(b.tokens) || 0));
        let e;
        if (b.action === 'sans_limite') {
          // « Continuer sans limite pour ce fil » : plus aucun plafond sur ce fil (les quotas d'abonnement restent surveillés par le routeur).
          db.raw.prepare(`UPDATE threads SET budget_usd = -1, budget_tokens = NULL, budget_bonus = NULL, etat = NULL WHERE id = ?`).run(t.id);
          e = runner.budgets.etatFil(t.id);
          demande.fermerType(`budget:${t.id}`, 'repondue', 'continuer sans limite');
          securite.audit(req, { action: 'budget-sans-limite', fil: t.id });
          runner.filCtx.evenement(db.getThread(t.id), '▶ Plus de limite pour ce fil (choix de l’utilisateur) : le travail reprend.', { budget_releve: { sans_limite: true } });
        } else {
          if (!usd && !tokens) return json(res, 400, { error: 'indique de combien augmenter le budget' });
          e = runner.budgets.relever(t.id, { usd, tokens });
          const lib = b.libelle ? String(b.libelle).slice(0, 40) : `${usd ? eurTexte(usd) : ''}${usd && tokens ? ' et ' : ''}${tokens ? Math.round(tokens / 1000) + ' k tokens' : ''}`;
          demande.fermerType(`budget:${t.id}`, 'repondue', `continuer (+${lib})`);
          securite.audit(req, { action: 'budget-continuer', fil: t.id, usd, tokens });
          runner.filCtx.evenement(db.getThread(t.id), `▶ Limite relevée de ${lib} par l’utilisateur : le travail reprend.`, { budget_releve: { usd, tokens } });
        }
        // Le travail reprend à partir de la fiche de passation (et des messages restés en attente).
        if (!e.epuise && !runner.running.has(t.id) && b.reprendre !== false) {
          const tache = db.raw.prepare(`SELECT * FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
          if (tache && tache.etat === 'bloque') { if (b.action === 'sans_limite') db.raw.prepare(`UPDATE tasks SET budget_usd = -1, budget_tokens = NULL WHERE id = ?`).run(tache.id); else runner.budgets.releverTache(tache.id, { usd, tokens }); runner.runTask(tache.id); }
          else runner.runTurn({ thread: db.getThread(t.id), sel: 'auto', author: 'jacquard', text: '(Budget relevé par l’utilisateur : reprends le travail là où il s\'est arrêté, à partir de la fiche de passation et des messages ci-dessus.)' }).catch(err => runner.emit({ type: 'error', thread_id: t.id, error: err.message }));
        }
      } else if (b.action === 'arreter') {
        db.raw.prepare(`UPDATE threads SET etat = 'arrete' WHERE id = ?`).run(t.id);
        demande.fermerType(`budget:${t.id}`, 'repondue', 'arrêter');
        runner.clearQueue(t.id);
        runner.filCtx.evenement(db.getThread(t.id), '⏹ l’utilisateur a arrêté ce travail (budget atteint).', { budget_arrete: true });
      } else return json(res, 400, { error: 'action : regler, continuer, sans_limite ou arreter' });
      runner.emit({ type: 'thread', thread: db.getThread(t.id) });
      return json(res, 200, runner.budgets.etatFil(t.id));
    }
    if ((m = p.match(/^\/api\/tasks\/(\d+)\/budget$/))) {
      const task = db.getTask(Number(m[1]));
      if (!task || !owns(U, task.project_id)) return json(res, 404, { error: 'tâche introuvable' });
      if (req.method === 'GET') return json(res, 200, runner.budgets.etatTache(task.id));
      const b = await readBody(req);
      const num = v => (v === '' || v == null ? null : Number(v));
      if (b.action === 'regler') db.raw.prepare(`UPDATE tasks SET budget_usd = ?, budget_tokens = ? WHERE id = ?`).run(num(b.usd), num(b.tokens), task.id);
      else if (b.action === 'continuer') { runner.budgets.releverTache(task.id, { usd: Math.max(0, num(b.usd) || 0), tokens: Math.max(0, num(b.tokens) || 0) }); if (task.thread_id) { db.raw.prepare(`UPDATE threads SET etat = NULL WHERE id = ?`).run(task.thread_id); demande.fermerType(`budget:${task.thread_id}`, 'repondue', 'continuer'); } if (task.etat === 'bloque') runner.runTask(task.id); }
      else return json(res, 400, { error: 'action : regler ou continuer' });
      return json(res, 200, runner.budgets.etatTache(task.id));
    }
    // Retour arrière : annuler les modifications de fichiers faites par une réponse (copies prises par le garde avant écriture).
    if ((m = p.match(/^\/api\/messages\/(\d+)\/annuler$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(m[1]));
      if (!msg || !owns(U, db.getThread(msg.thread_id)?.project_id)) return json(res, 404, { error: 'message introuvable' });
      const b = await readBody(req);
      const outils = JSON.parse(msg.meta || '{}').tools || [];
      // « depuis » : revenir avant cette étape (elle et les suivantes sont défaites), pas toute la réponse.
      const debut = b.depuis ? Math.max(0, outils.findIndex(t => t.id === b.depuis)) : 0;
      const ids = new Set(outils.slice(debut).map(t => t.id));
      const dossier = join(ROOT, 'data', 'instantanes');
      let lignes = []; try { lignes = readFileSync(join(dossier, 'index.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => ids.has(x.id)); } catch {}
      if (!lignes.length) return json(res, 400, { error: 'aucune modification de fichier enregistrée pour cette réponse' });
      // Du plus récent au plus ancien : chaque fichier revient à son état d'avant la réponse.
      const faits = [];
      for (const x of lignes.reverse()) {
        try {
          if (x.existait && x.copie && existsSync(x.copie)) { writeFileSync(x.chemin, readFileSync(x.copie)); faits.push({ chemin: x.chemin, action: 'restauré' }); }
          else if (!x.existait && existsSync(x.chemin)) { renameSync(x.chemin, `${x.chemin}.annule-${Date.now()}`); faits.push({ chemin: x.chemin, action: 'mis de côté (fichier créé par la réponse)' }); }
        } catch (e) { faits.push({ chemin: x.chemin, action: `échec : ${e.message}` }); }
      }
      securite.audit(req, { action: 'retour-arriere', message: msg.id, fichiers: faits.length });
      const note = db.addMessage({ thread_id: msg.thread_id, role: 'user', author: 'jacquard', content: `↶ l’utilisateur a annulé les modifications de fichiers d'une réponse :\n${faits.map(f => `- ${f.chemin} : ${f.action}`).join('\n')}\n\nTiens-en compte pour la suite.` });
      runner.emit({ type: 'message', thread_id: msg.thread_id, project_id: db.getThread(msg.thread_id)?.project_id, message: note });
      return json(res, 200, { ok: true, faits });
    }
    // « En faire une skill » : la méthode d'une réponse (et la demande qui l'a provoquée) devient une skill proposée.
    if ((m = p.match(/^\/api\/messages\/(\d+)\/apprendre$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message introuvable' });
      const avant = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND id < ? AND author = 'proprio' ORDER BY id DESC LIMIT 1`).get(t.id, msg.id)?.content || '';
      const { byId } = getProviders(); const cl = byId?.claude;
      if (!cl) return json(res, 503, { error: 'Claude indisponible' });
      const prompt = `Demande de l’utilisateur :\n<<<\n${avant.slice(0, 3000)}\n>>>\n\nRéponse de l'agent (ce qui a marché) :\n<<<\n${msg.content.slice(0, 8000)}\n>>>\n\nTransforme la MÉTHODE en skill réutilisable (pas le cas particulier). Réponds uniquement en JSON : {"nom":"minuscules-et-tirets","description":"quand l'utiliser, en une phrase concrète","corps":"la méthode en étapes numérotées, en Markdown, 15 lignes au plus"}`;
      let txt = '';
      try { for await (const ev of cl.chat({ prompt, systemPrompt: 'Tu écris des skills courtes et utiles. JSON seulement.', model: 'haiku', cwd: contexte.projectDir(t.project_id), agent: { tools: [], ephemeral: true, effort: 'low' } })) { if (ev.type === 'text') txt += ev.text; else if (ev.type === 'done' && !txt && ev.final) txt = ev.final; } }
      catch (e) { return json(res, 502, { error: e.message }); }
      let k; try { k = JSON.parse(txt.match(/\{[\s\S]*\}/)[0]); } catch { return json(res, 502, { error: 'brouillon de skill illisible, réessaie' }); }
      try {
        const nom = String(k.nom || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'methode';
        // l’utilisateur a cliqué lui-même « En faire une skill » : le serveur l'écrit tout de suite (mêmes contrôles que les
        // skills automatiques, annulable dans Réglages › Skills), sans nouvelle carte dans « En attente de toi » (29/11).
        if (req.user.id === 'proprio') {
          const r = autoAm.skill({ nom, description: String(k.description || ''), corps: String(k.corps || ''), project_id: t.project_id, thread_id: t.id, constat: 'skill demandé par l’utilisateur à partir d’une réponse', origine: 'proprio' });
          if (!r.ok) return json(res, 400, { error: r.error });
          return json(res, 200, { ok: true, cree: true, nom: r.nom, info: r.info });
        }
        const id = competences.proposer({ nom, description: String(k.description || ''), corps: String(k.corps || ''), project_id: t.project_id, thread_id: t.id });
        demande.ouvrir(`competence:${id}`, { type: 'competence', owner: req.user.id, project_id: t.project_id, thread_id: t.id, priorite: 'info', titre: `Skill à partir d'une réponse : ${k.nom} — ${String(k.description || '').slice(0, 140)}`, detail: { proposition: id } });
        return json(res, 200, { ok: true, proposition: id });
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Réponse de l’utilisateur à une décision à options : notée sur la carte, puis donnée à l'agent comme un message.
    if ((m = p.match(/^\/api\/messages\/(\d+)\/choix$/)) && req.method === 'POST') {
      const msg = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(m[1]));
      const t = msg && db.getThread(msg.thread_id);
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'question introuvable' });
      const meta = JSON.parse(msg.meta || '{}');
      if (!meta.choix) return json(res, 404, { error: 'question introuvable' });
      if (meta.choix.reponse) {
        return json(res, 409, {
          error: messageDejaRepondu(meta.choix),
          deja_repondu: true,
          reponse: meta.choix.reponse,
          option_choisie: libelleOptionChoisie(meta.choix),
          repondu_le: meta.choix.repondu_le || null,
        });
      }
      const b = await readBody(req);
      const suite = suiteReponseChoix(meta.choix, { option: b.option, precision: b.precision });
      if (suite.error) return json(res, 400, { error: suite.error });
      const nowIso = new Date().toISOString();
      meta.choix.reponse = suite.reponse;
      meta.choix.option_choisie = suite.option_titre || suite.reponse;
      if (Number(b.option)) meta.choix.option_index = Number(b.option);
      meta.choix.repondu_le = nowIso;
      demande.fermer(`choix:${m[1]}`, 'repondue', suite.option_titre || suite.reponse, appareilDe(req));
      db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), msg.id);
      runner.emit({ type: 'message_maj', thread_id: t.id, project_id: t.project_id, id: msg.id });
      // Lot E : il confirme l'option sur laquelle le fil a déjà continué → rien à refaire, le fil n'est pas réveillé.
      if (suite.action === 'rien' && !runner.running.has(t.id)) { const mm = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: `✓ ${suite.reponse} (l'option déjà suivie : rien à refaire)`, meta: { choix_confirme: msg.id } }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: mm }); try { cycleFil.planifier(t.id, { long: false }); } catch {} return json(res, 200, { ok: true, reveil: false }); }
      if (runner.running.has(t.id)) runner.enqueue(t, suite.texte, 'auto', U.id);
      else runner.runTurn({ thread: t, sel: 'auto', author: U.id, text: suite.texte }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
      return json(res, 200, { ok: true, reveil: true });
    }
    // ----- Messagerie (API Gmail) : état, client OAuth, connexion des comptes perso / pro -----
    if (p === '/api/mail' && req.method === 'GET') return json(res, 200, { ...gmail.etat(), adresse_retour: retourGoogle(req) });
    if (p.startsWith('/api/mail/') && req.method !== 'GET' && !securite.confiance(req)) return json(res, 403, { error: 'la messagerie se règle depuis le PC, ou en retapant ta phrase', confiance: true });
    if (p === '/api/mail/client' && req.method === 'POST') { const b = await readBody(req); try { gmail.enregistrerClient(String(b.json || '')); securite.audit(req, { action: 'mail-client' }); return json(res, 200, gmail.etat()); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/mail/comptes' && req.method === 'POST') { const b = await readBody(req); try { const c = gmail.ajouterCompte({ nom: b.nom, id: b.id || null, fournisseur: b.fournisseur || 'google' }); securite.audit(req, { action: 'mail-compte-ajoute', compte: c.id }); return json(res, 200, { compte: c, etat: gmail.etat() }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if ((m = p.match(/^\/api\/mail\/comptes\/([a-z0-9][a-z0-9_-]{0,31})$/)) && req.method === 'PATCH') { const b = await readBody(req); try { gmail.renommerCompte(m[1], b.nom); securite.audit(req, { action: 'mail-compte-renomme', compte: m[1] }); return json(res, 200, gmail.etat()); } catch (e) { return json(res, 400, { error: e.message }); } }
    if ((m = p.match(/^\/api\/mail\/comptes\/([a-z0-9][a-z0-9_-]{0,31})$/)) && req.method === 'DELETE') { try { gmail.retirerCompte(m[1]); securite.audit(req, { action: 'mail-compte-retire', compte: m[1] }); return json(res, 200, gmail.etat()); } catch (e) { return json(res, 400, { error: e.message }); } }
    // Connexion d'un compte ; { services: ['drive', 'tasks:ecriture'…] } ajoute des droits SANS défaire ceux déjà accordés (incrémental).
    if ((m = p.match(/^\/api\/mail\/([a-z0-9][a-z0-9_-]{0,31})\/connexion$/)) && req.method === 'POST') { const b = await readBody(req).catch(() => ({})); try { return json(res, 200, { url: gmail.urlConnexion(m[1], retourGoogle(req), { demandes: Array.isArray(b.services) ? b.services : [] }) }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/mail/code' && req.method === 'POST') { const b = await readBody(req); try { const r = await gmail.terminerConnexion(b.adresse); securite.audit(req, { action: 'mail-connecte', compte: r.compte }); fermerCartesGoogle(r.compte); return json(res, 200, { ...r, etat: gmail.etat() }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if ((m = p.match(/^\/api\/mail\/([a-z0-9][a-z0-9_-]{0,31})$/)) && req.method === 'DELETE' && !['client', 'code', 'comptes'].includes(m[1])) { gmail.deconnecter(m[1]); securite.audit(req, { action: 'mail-deconnecte', compte: m[1] }); return json(res, 200, gmail.etat()); }
    if ((p === '/api/boite' || p.startsWith('/api/boite/')) && await routesBoite(req, res, url, U)) return;
    if ((p === '/api/personnes' || p.startsWith('/api/personnes/')) && await routesPersonnes(req, res, url, U)) return;
    if ((p === '/api/objectifs' || p.startsWith('/api/objectifs/')) && await routesObjectifs(req, res, url, U)) return;
    if (p.startsWith('/api/comptes-externes') && await routesComptesExternes(req, res, url, U)) return;
    // Bot Jacquard (13/12) : GET → le fil du bot de la personne (créé au premier appel) et ses réglages ; PATCH → réglages.
    if (p === '/api/bot' && botJacquard) {
      if (!U?.id) return json(res, 401, { error: 'connexion requise' });
      try {
        if (req.method === 'GET') { const t = botJacquard.filDe(U.id, U.racine || 'jacquard'); return json(res, 200, { thread: t, project_id: t.project_id, reglages: botJacquard.reglagesDe(U.id) }); }
        if (req.method === 'PATCH') { const b = await readBody(req); botJacquard.filDe(U.id, U.racine || 'jacquard'); return json(res, 200, { reglages: botJacquard.regler(U.id, b?.reglages || b || {}) }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
      return json(res, 405, { error: 'méthode non permise' });
    }
    // Telegram (lot F) : réglages, réservés à l’utilisateur. Le jeton entre ici une fois et ne ressort jamais.
    if (p.startsWith('/api/telegram')) {
      if (U?.id !== 'proprio') return json(res, 403, { error: 'réservé à l’utilisateur' });
      const CE = comptesExternesPartages();
      try {
        if (p === '/api/telegram' && req.method === 'GET') { const c = CE.etat().find(x => x.id === 'telegram'); return json(res, 200, { configure: !!c?.secret_enregistre, autorise: c?.autorise || null, adresse: reglagesTelegram().adresse || null, inconnus: telegram.inconnus() }); }
        if (p === '/api/telegram' && req.method === 'POST') {
          const b = await readBody(req);
          const c = CE.lire('telegram') ? CE.modifier('telegram', { ...(b.autorise !== undefined ? { autorise: b.autorise } : {}), ...(b.jeton ? { secret: String(b.jeton).trim() } : {}) }) : CE.ajouter({ type: 'telegram', nom: 'Telegram', secret: String(b.jeton || '').trim(), autorise: b.autorise });
          securite.audit(req, { action: 'telegram-reglages', autorise: c.autorise || null, jeton_change: !!b.jeton });
          return json(res, 200, { ok: true, configure: c.secret_enregistre, autorise: c.autorise || null });
        }
        if (p === '/api/telegram/tester' && req.method === 'POST') { const A = adaptateurTg(); if (!A) return json(res, 200, { ok: false, info: 'aucun jeton saisi' }); try { const m = await A.moi(); return json(res, 200, { ok: true, bot: m.username ? '@' + m.username : m.first_name }); } catch (e) { return json(res, 200, { ok: false, info: e.message }); } }
        if (p === '/api/telegram' && req.method === 'DELETE') { CE.retirer('telegram'); securite.audit(req, { action: 'telegram-retire' }); return json(res, 200, { ok: true }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
      return json(res, 404, { error: 'route inconnue' });
    }
    // Oubli (lot E) : POST { texte } → aperçu ; POST { texte, confirmer: true, ids?, fil? } → retire. L’utilisateur seulement.
    if (p === '/api/memoire/oublier' && req.method === 'POST') {
      if (U?.id !== 'proprio') return json(res, 403, { error: 'réservé à l’utilisateur' });
      const b = await readBody(req).catch(() => ({}));
      try {
        if (!b.confirmer) return json(res, 200, { ok: true, ...oubli.apercu(b.texte) });
        const t = b.fil ? db.getThread(String(b.fil)) : null;
        const r = oubli.oublier(b.texte, { ids: Array.isArray(b.ids) ? b.ids.slice(0, 500) : null, fil: t?.id || null });
        securite.audit(req, { action: 'memoire-oubli', retirees: r.retirees, empreinte: r.empreinte });
        if (t) { const msg = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: `🧹 Oubli : ${r.retirees} ligne(s) retirée(s) de ${r.fichiers.length} fichier(s) de mémoire. Le contenu n’est recopié nulle part.`, meta: { oubli: r.empreinte } }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: msg }); }
        return json(res, 200, r);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((p === '/api/candidatures' || p.startsWith('/api/candidatures/')) && await routesCandidatures(req, res, url, U)) return;
    if (p.startsWith('/api/messagerie') && await routesMessagerie(req, res, url, U)) return;
    if (p === '/api/envois' && req.method === 'GET') {
      const rows = db.raw.prepare(`SELECT * FROM envois ORDER BY id DESC LIMIT 100`).all().filter(e => owns(U, e.project_id));
      // Cartes d'avant l'empreinte (29/11) : notée à la première lecture, c'est ce contenu que l’utilisateur voit.
      for (const e of rows) if (e.statut === 'en_attente' && !e.empreinte) { e.empreinte = noterEmpreinteEnvoi(e.id); }
      return json(res, 200, rows);
    }
    if ((m = p.match(/^\/api\/envois\/(\d+)$/)) && req.method === 'POST') {
      const b = await readBody(req);
      const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(Number(m[1]));
      if (!e || !owns(U, e.project_id)) return json(res, 404, { error: 'introuvable' });
      if (e.statut !== 'en_attente') return json(res, 409, { error: 'déjà décidé' });
      if (b.decision === 'modifier') {
        const champs = {}; for (const k of ['destinataires', 'cc', 'objet', 'texte', 'compte']) if (typeof b[k] === 'string') champs[k] = b[k].slice(0, 20000);
        if (champs.compte && !compteExiste(champs.compte)) return json(res, 400, { error: `compte inconnu : ${champs.compte} (comptes : ${listeComptes()})` });
        if (champs.destinataires === '' || champs.texte === '') return json(res, 400, { error: 'destinataire et texte obligatoires' });
        if (Array.isArray(b.pieces_jointes)) { try { piecesEnvoi({ project_id: e.project_id, pieces_jointes: JSON.stringify(b.pieces_jointes) }); } catch (err) { return json(res, 400, { error: err.message }); } champs.pieces_jointes = JSON.stringify(b.pieces_jointes.map(String)); }
        for (const [k, v] of Object.entries(champs)) db.raw.prepare(`UPDATE envois SET ${k} = ?, modifie = 1 WHERE id = ?`).run(v, e.id);
        noterEmpreinteEnvoi(e.id); // nouveau contenu (modifié par l’utilisateur lui-même) : nouvelle empreinte
        const e2 = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(e.id);
        runner.emit({ type: 'envoi', project_id: e.project_id, envoi: e2 });
        return json(res, 200, { ok: true, envoi: e2 });
      }
      let statut = 'refuse', resultat = 'décliné par l’utilisateur';
      if (b.decision === 'envoyer') {
        // Le seul chemin d'envoi réel : le clic de l’utilisateur sur la carte, qui montrait tout le message (empreinte vérifiée).
        const r = await envoyerEnvoi(e, req, b.empreinte, b.relu === true);
        if (!r.ok) { const { code, ok, ...corps } = r; return json(res, code, corps); }
        statut = 'envoye'; resultat = r.resultat;
      } else if (b.decision === 'brouillon') {
        if (e.canal !== 'gmail') return json(res, 400, { error: 'brouillon possible seulement pour Gmail' });
        try { resultat = await creerBrouillonGmail(e); statut = 'brouillon'; }
        catch (err) { return json(res, 500, { error: err.message }); }
      } else if (b.decision === 'copie') { statut = 'copie'; resultat = 'texte copié par l’utilisateur (envoi manuel)'; }
      else if (b.decision !== 'refuse') return json(res, 400, { error: 'décision inconnue' });
      finirEnvoi(e, statut, resultat, req);
      return json(res, 200, { ok: true, statut, resultat });
    }

    // ----- Prix des abonnements (pour les coûts en euros) -----
    if (p === '/api/classement' && req.method === 'POST') {
      if (!securite.confiance(req)) return json(res, 403, { error: 'action sensible : retape ta phrase', confiance: true });
      const b = await readBody(req);
      try { ecrireClassement(b.role, b.chaine); securite.audit(req, { action: 'classement', role: b.role, chaine: b.chaine }); return json(res, 200, { ok: true }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/abonnements' && req.method === 'POST') {
      if (!securite.confiance(req)) return json(res, 403, { error: 'action sensible : retape ta phrase', confiance: true });
      const b = await readBody(req);
      const file = join(ROOT, 'config', 'fournisseurs.yaml');
      const doc = YAML.parseDocument(readFileSync(file, 'utf8'));
      if (!doc.hasIn(['abonnements', b.provider])) return json(res, 404, { error: 'abonnement inconnu' });
      const v = b.prix_mensuel_eur === '' || b.prix_mensuel_eur == null ? null : Number(b.prix_mensuel_eur);
      if (v != null && !(v >= 0 && v < 10000)) return json(res, 400, { error: 'prix invalide' });
      doc.setIn(['abonnements', b.provider, 'prix_mensuel_eur'], v);
      writeFileSync(file, doc.toString(), 'utf8');
      securite.audit(req, { action: 'prix-abonnement', provider: b.provider, prix: v });
      return json(res, 200, { ok: true });
    }

    // ----- Instance et portabilité (A13) -----
    if (p === '/api/instance' && req.method === 'GET') return json(res, 200, instance.info);
    if (p === '/api/instance/fonctions' && req.method === 'POST') {
      if (!principal) return json(res, 403, { error: 'réservé au compte principal' });
      if (!securite.confiance(req)) return json(res, 403, { error: 'activer les routines ou la messagerie demande de retaper ta phrase', confiance: true });
      const b = await readBody(req);
      try { const f = instance.activer(String(b.fonction), !!b.actif); securite.audit(req, { alerte: `instance ${instance.id} : ${b.fonction} ${b.actif ? 'activée' : 'désactivée'}` }); return json(res, 200, { fonctions: f, redemarrage: 'les routines reprennent à la minute ; la reprise des tâches au prochain démarrage' }); }
      catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/portabilite/compteurs' && req.method === 'GET') return json(res, 200, compteursInstance());
    if (p === '/api/executeurs' && req.method === 'GET') return json(res, 200, executeurs.liste());
    // Sessions confiées au cloud Claude (traces sur le NAS, Brut/cloud) et règle de routage en vigueur.
    if (p === '/api/cloud' && req.method === 'GET') return json(res, 200, { regle: lireConfCloud(ROOT), en_cours: cloud.enCours(), sessions: cloud.lister().filter(x => owns(U, x.projet)).slice(0, 50) });
    if (p === '/api/portabilite/exporter' && req.method === 'POST') {
      // Export en un seul dossier, SANS secrets (le coffre chiffré ne se fait qu'en ligne de commande : phrase au terminal).
      if (!principal) return json(res, 403, { error: 'réservé au compte principal' });
      if (!securite.confiance(req)) return json(res, 403, { error: 'exporter Jacquard demande de retaper ta phrase', confiance: true });
      const sortie = conf.dossier_exports ? abs(conf.dossier_exports) : abs('data/exports');
      const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'exporter.mjs'), '--sortie', sortie, '--json', ...(LOCAL.machine ? ['--machine', LOCAL.machine] : [])], { cwd: ROOT, encoding: 'utf8', timeout: 15 * 60e3, maxBuffer: 1 << 24 });
      securite.audit(req, { action: 'export', code: r.status });
      if (r.status !== 0) return json(res, 500, { error: (r.stderr || "échec de l'export").trim().slice(0, 2000) });
      try { return json(res, 200, JSON.parse(r.stdout.trim().split('\n').pop())); } catch { return json(res, 200, { ok: true, sortie: r.stdout.slice(-2000) }); }
    }

    // ----- Routines -----
    if (p === '/api/routines' && req.method === 'GET') return json(res, 200, routines.list());
    if ((m = p.match(/^\/api\/routines\/([\w-]+)\/lancer$/)) && req.method === 'POST') return json(res, 200, await routines.lancer(m[1]));
    // ----- Rôles permanents (Auditeur) : état, et « Lancer un audit » (bouton du bloc dans la vue Architecture) -----
    // Améliorations automatiques (skills auto, Jacquard Évolution, refus) : liste, ajout par l’utilisateur, retour arrière.
    if (p === '/api/retrospectives' && req.method === 'GET') return json(res, 200, { bilan_24h: retro.bilan(), liste: retro.liste(50).filter(x => owns(U, x.project_id || 'jacquard')) });
    if (p === '/api/ameliorations' && req.method === 'GET') return json(res, 200, autoAm.liste({ limit: q('limit'), visible: pid => owns(U, pid || 'jacquard') }));
    // Erreurs et refus évitables de la semaine (server/feedback-erreurs.mjs) ; erreurs JS de l'interface (web/feedback-erreurs.js).
    // Boîte « Retours → Évolution » et Pilote Évolution (server/retours-evolution.mjs, server/pilote-evolution.mjs).
    if (p === '/api/evolution/retours' && req.method === 'GET') return json(res, 200, retours.liste({ statut: q('statut') || null, limite: q('limite'), visible: pid => owns(U, pid || 'jacquard') }));
    if (p === '/api/evolution/retours' && req.method === 'POST') {
      const b = await readBody(req);
      const t = b.message_id ? db.getThread(db.raw.prepare(`SELECT thread_id FROM messages WHERE id = ?`).get(Number(b.message_id))?.thread_id || '') : b.thread_id ? db.getThread(String(b.thread_id)) : null;
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'message ou fil introuvable' });
      const r = retours.depuisInterface({ message_id: b.message_id || null, thread_id: t.id, commentaire: String(b.commentaire || ''), gravite: b.gravite });
      securite.audit(req, { action: 'retour-evolution', fiche: r.fiche || null });
      return json(res, r.ok ? 200 : 400, r);
    }
    if ((m = p.match(/^\/api\/evolution\/retours\/([0-9a-f]{12})\/statut$/)) && req.method === 'POST') {
      const b = await readBody(req);
      const commitConnu = c => { try { execFileSync('git', ['rev-parse', '--verify', '--quiet', `${c}^{commit}`], { cwd: ROOT, stdio: 'ignore', timeout: 10000 }); return true; } catch { return false; } };
      const r = retours.changerStatut(m[1], { statut: b.statut, raison: b.raison, commit: b.commit, commitConnu });
      securite.audit(req, { action: 'retour-evolution-statut', fiche: m[1], statut: b.statut });
      return json(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/evolution/pilote' && req.method === 'GET') return json(res, 200, pilote.etat());
    if (p.startsWith('/api/file-next') && await routeFileNextUI(req, res, { p, U, json, db, runner, audit: x => securite.audit(req, x) })) return; // file de déploiement : server/routes-file-next.mjs
    if (p === '/api/evolution/pilote' && req.method === 'PUT') { const b = await readBody(req); try { const r = pilote.regler({ actif: b.actif }); securite.audit(req, { action: 'evolution-autonome', actif: b.actif }); return json(res, 200, r); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/evolution/pilote/passage' && req.method === 'POST') return json(res, 200, pilote.passage({ origine: 'proprio' }));
    if (p === '/api/feedback-erreurs' && req.method === 'GET') return json(res, 200, feedbackErreurs.vue({ jours: q('jours') || 7, visible: pid => owns(U, pid || 'jacquard') }));
    if (p === '/api/erreurs-ui' && req.method === 'POST') { const b = await readBody(req); return json(res, 200, feedbackErreurs.erreurUI(b && typeof b === 'object' ? b : {}, { appareil: /Android|iPhone|iPad/i.test(String(req.headers['user-agent'] || '')) ? 'téléphone' : 'ordinateur' })); }
    if (p === '/api/ameliorations' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.project_id && !owns(U, b.project_id)) return json(res, 404, { error: 'projet introuvable' });
      const r = autoAm.ajouterParUtilisateur(b); securite.audit(req, { action: 'amelioration', type: b.type || 'evolution' });
      return json(res, r.ok ? 200 : 400, r);
    }
    if ((m = p.match(/^\/api\/ameliorations\/(\d+)\/annuler$/)) && req.method === 'POST') {
      const x = autoAm.liste({ limit: 500 }).entrees.find(e => e.id === Number(m[1]));
      if (!x || !owns(U, x.project_id || 'jacquard')) return json(res, 404, { error: 'amélioration introuvable' });
      try { const r = autoAm.annuler(m[1]); securite.audit(req, { action: 'amelioration-annulee', id: Number(m[1]) }); return json(res, 200, r); } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/roles-permanents' && req.method === 'GET') { try { rolesPermanents.assurer(); } catch {} return json(res, 200, rolesPermanents.etat().filter(r => owns(U, r.project_id))); }
    if ((m = p.match(/^\/api\/roles-permanents\/([\w-]+)\/audit$/)) && req.method === 'POST') {
      const r = rolesPermanents.etat().find(x => x.id === m[1]);
      if (!r || !owns(U, r.project_id)) return json(res, 404, { error: 'rôle inconnu' });
      const b = await readBody(req);
      try { return json(res, 200, await rolesPermanents.lancer(m[1], { sujet: b.sujet || 'fonctionnement', consigne_en_plus: b.precision || '', origine: 'proprio' })); }
      catch (e) { return json(res, 409, { error: e.message }); }
    }

    // ----- Versions de Jacquard et leçons -----
    if ((p.startsWith('/api/versions') || p.startsWith('/api/mises-a-jour')) && await routesMisesAJour(req, res, { p, U })) return; // versions et mises à jour : server/routes-mises-a-jour.mjs
    if (p === '/api/lecons' && req.method === 'GET') return json(res, 200, runner.lecons.list());
    if ((m = p.match(/^\/api\/lecons\/(\d+)$/)) && req.method === 'PATCH') { const b = await readBody(req); runner.lecons.setStatut(Number(m[1]), b.statut); return json(res, 200, { ok: true }); }
    if (p === '/api/runs') return json(res, 200, db.listRuns({ project_id: q('project'), limit: Number(q('limit') || 100) }));
    if (p === '/api/activity') { if (!owns(U, q('project'))) return json(res, 200, []); return json(res, 200, runner.listActivity({ project_id: q('project'), thread_id: q('thread'), limit: Number(q('limit') || 200) })); }

    // ----- Projets -----
    if (p === '/api/projects' && req.method === 'GET') {
      majEpingles();
      const unread = db.unreadCounts(), busy = busyProjects();
      return json(res, 200, db.listProjects(U.id).map(x => projectSummary(x, unread, busy)));
    }
    if (p === '/api/projects' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.name?.trim()) return json(res, 400, { error: 'nom manquant' });
      b.parent_id = b.parent_id || U.racine;
      if (!owns(U, b.parent_id)) return json(res, 403, { error: 'projet parent inaccessible' });
      return json(res, 201, await createProjectFlow(b));
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)(\/|$)/)) && !owns(U, m[1])) return json(res, 404, { error: 'projet introuvable' });
    // ----- Onglet Contexte façon Claude (01/12 soir, l’utilisateur : « la partie contexte a l'air d'être bien ») : ce que lit
    // chaque agent du projet, en trois groupes (Instructions, Mémoire, Fichiers) + l'espace utilisé. Lecture seule.
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/contexte-vue$/)) && req.method === 'GET') {
      const pr = db.getProject(m[1]); if (!pr) return json(res, 404, { error: 'projet introuvable' });
      const { contexteVue } = await import('./contexte-vue.mjs');
      return json(res, 200, contexteVue({ db, contexte, projet: pr, fil: q('fil') || null }));
    }
    // ----- Archives d'un projet (config/projets-epingles.yaml) : conversations rattachées, mémoire et fichiers, lecture seule.
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/archives(\/liste|\/lire)?$/))) {
      if (req.method !== 'GET') return json(res, 405, { error: 'lecture seule' });
      if (!principal) return json(res, 403, { error: 'réservé au compte principal' });
      const e = entreeProjet(lireConfEpingles(ROOT), m[1]);
      if (!e) return json(res, 404, { error: 'aucune archive rattachée à ce projet (config/projets-epingles.yaml)' });
      const brut = conf.brut ? abs(conf.brut) : null;
      const racines = racinesProjet(brut, e);
      const toutVoir = q('prive') === '1';
      try {
        if (!m[2]) {
          let conversations = null, erreur = null;
          if (brut && e.archives.length) {
            try { const { listerConversations } = await import('./conversations-vue.mjs'); conversations = listerConversations(join(ROOT, 'data', 'conversations-recherche.db'), { rattachements: e.archives, limite: Number(q('limite')) || 40, decalage: q('decalage'), prive: confPrive(ROOT), tout_voir: toutVoir }); }
            catch (er) { erreur = er.message; }
          }
          const mem = racines.find(r => r.id === 'memoire');
          return json(res, 200, { projet: e, racines: racines.map(({ dir, ...r }) => ({ ...r, chemin: dir })), conversations, erreur_conversations: erreur, memoire: mem?.existe ? listerMd(mem.dir) : [] });
        }
        const r = racines.find(x => x.id === q('racine'));
        if (!r) return json(res, 400, { error: 'racine inconnue' });
        // Les dossiers montrés doivent rester sous Brut ou une racine lisible de Jacquard.
        const { racinesPermises } = await import('./archives-conversations.mjs');
        const { realpathSync: rp } = await import('node:fs');
        let reelDir; try { reelDir = rp(r.dir); } catch { return json(res, 404, { error: 'dossier absent' }); }
        const permises = [...racinesPermises(ROOT), ...(brut ? [(() => { try { return rp(brut); } catch { return brut; } })()] : [])];
        if (!permises.some(x => reelDir === x || reelDir.startsWith(x.endsWith(sep) ? x : x + sep))) return json(res, 403, { error: 'dossier hors des racines lisibles de Jacquard' });
        if (m[2] === '/liste') return json(res, 200, { racine: r.id, chemin: q('chemin') || '', entrees: listerDossier(r.dir, q('chemin') || '') });
        const f = lireFichier(r.dir, q('chemin') || '');
        if (f.texte != null && !toutVoir) {
          const det = detecteurN3(confPrive(ROOT));
          // Mémoire et fichiers : un paragraphe qui touche un sujet privé (N3) est masqué, le reste reste lisible.
          let masques = 0;
          f.texte = f.texte.split(/\n{2,}/).map(b => det.test(b) ? (masques++, det.masque) : b).join('\n\n');
          if (masques) f.prives_masques = masques;
        }
        if (toutVoir) journalGarde.noter({ projet: m[1], outil: 'conversations_privees', cible: `archives du projet, ${r.id}/${String(q('chemin') || '').slice(0, 200)}`, decision: 'masque N3 levé', regle: 'geste de l’utilisateur dans l’interface (compte principal)' });
        return json(res, 200, f);
      } catch (er) { return json(res, 400, { error: er.message }); }
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)$/))) {
      const pr = db.getProject(m[1]);
      if (!pr) return json(res, 404, { error: 'projet introuvable' });
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        delete b.dossier; delete b.parent_id;
        // Dossiers donnés au projet : vérifiés et journalisés. Connecté = pas de phrase (règle de l’utilisateur du 07/12 :
        // « si je suis connecté, je peux faire ce que je veux »). Le garde et l'isolement du bac restent les vraies barrières.
        if ('dossiers' in b) {
          try { b.dossiers = normaliserDossiers(b.dossiers); } catch (e) { return json(res, 400, { error: e.message }); }
          securite.audit(req, { action: 'dossiers-projet', projet: pr.id, dossiers: b.dossiers });
        }
        // Niveau Exécution : plus de phrase quand l’utilisateur est connecté (07/12), seulement journalisé. Les connecteurs gardent leur phrase.
        if (b.niveau === 'execution') securite.audit(req, { action: 'niveau-execution', projet: pr.id });
        // Connecteurs (07/12) : avant, un changement sans confiance était RETIRÉ en silence (réponse 200, l'écran affichait
        // « Drive activé » sans rien enregistrer). Désormais : 403 + confiance, l'écran demande la phrase puis réessaie.
        // Liste inchangée (formulaire qui renvoie tout) : retirée sans bloquer le reste.
        if (!securite.confiance(req)) {
          if ('connecteurs' in b) {
            let av = []; try { av = JSON.parse(pr.connecteurs || '[]'); } catch {}
            const nv = Array.isArray(b.connecteurs) ? [...new Set(b.connecteurs.map(String))] : [];
            const pareil = nv.length === new Set(av).size && nv.every(c => av.includes(c));
            if (!pareil) return json(res, 403, { error: 'changer les connecteurs demande de retaper ta phrase', confiance: true });
            delete b.connecteurs;
          }
          // Google désactivé sur ce projet (08/12) : désactiver se fait toujours ; RÉACTIVER (retirer de la liste) = un accès
          // rendu, même phrase que les connecteurs.
          if ('connecteurs_off' in b) {
            const av = listeJson(pr.connecteurs_off), nv = listeJson(b.connecteurs_off);
            if (av.some(c => !nv.includes(c))) return json(res, 403, { error: 'réactiver un connecteur demande de retaper ta phrase', confiance: true });
          }
        }
        if ('connecteurs_off' in b) {
          if (!Array.isArray(b.connecteurs_off)) return json(res, 400, { error: 'connecteurs_off : liste attendue' });
          b.connecteurs_off = [...new Set(b.connecteurs_off.map(String).filter(estCleGoogle))];
          securite.audit(req, { action: 'connecteurs-google-off', projet: pr.id, off: b.connecteurs_off });
        }
        if (pr.sensible && b.sensible === false && b.confirmer_non_sensible !== 'oui') return json(res, 400, { error: 'retirer « sensible » demande une confirmation' });
        delete b.confirmer_non_sensible;
        // Couleur du projet (30/11) : une des 12 teintes de web/teintes.js, ou vide (= automatique).
        if ('couleur' in b) { if (b.couleur === '' || b.couleur == null) b.couleur = null; else if (!['rouge', 'orange', 'ambre', 'olive', 'vert', 'sarcelle', 'cyan', 'bleu', 'indigo', 'violet', 'rose', 'brun'].includes(b.couleur)) return json(res, 400, { error: 'couleur inconnue' }); }
        if (b.niveau === 'execution' || (pr.sensible && b.sensible === false)) securite.audit(req, { alerte: `projet ${pr.id} : ${JSON.stringify(b)}` });
        const up = db.updateProject(pr.id, b);
        runner.emit({ type: 'project', project: up });
        return json(res, 200, up);
      }
      const unread = db.unreadCounts(), busy = busyProjects();
      const dir = contexte.projectDir(pr.id);
      return json(res, 200, {
        project: projectSummary(pr, unread, busy),
        chemin: db.ancestors(pr.id),
        enfants: db.children(pr.id).map(x => projectSummary(x, unread, busy)),
        freres: pr.parent_id ? db.children(pr.parent_id).filter(x => x.id !== pr.id).map(x => projectSummary(x, unread, busy)) : [],
        coordinateur: db.coordinatorThread(pr.id),
        fils: avecRoles(db.listThreads(pr.id), pr.id).map(t => db.filDeLigneePrivee(t) ? { ...t, prive: true } : t),
        taches: db.listTasks(pr.id),
        boite: db.inbox(pr.id),
        donnees: contexte.listDonnees(pr.id),
        contexte: existsSync(join(dir, 'CONTEXTE.md')) ? readFileSync(join(dir, 'CONTEXTE.md'), 'utf8') : '',
        journal: existsSync(join(dir, 'journal.md')) ? readFileSync(join(dir, 'journal.md'), 'utf8').split('\n').slice(-80).join('\n') : '',
        dossier: dir,
        archives: principal && !!entreeProjet(lireConfEpingles(ROOT), pr.id),
      });
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/usage$/))) {
      const ids = descendants(m[1]);
      const ph = ids.map(() => '?').join(',');
      const jours = Number(q('jours') || 30);
      const since = new Date(Date.now() - jours * 86400e3).toISOString();
      const A = (sql, ...a) => db.raw.prepare(sql).all(...a);
      const rows = A(`SELECT r.*, t.title FROM runs r LEFT JOIN threads t ON t.id = r.thread_id WHERE r.project_id IN (${ph}) AND r.started_at >= ?`, ...ids, since);
      const f = await couts.facteurs();
      const grp = key => { const g = new Map(); for (const r of rows) { const k = key(r); if (!g.has(k)) g.set(k, []); g.get(k).push(r); } return [...g.entries()].map(([k, rs]) => ({ cle: k, appels: rs.length, entree: rs.reduce((s, r) => s + (r.input_tokens || 0), 0), sortie: rs.reduce((s, r) => s + (r.output_tokens || 0), 0), duree: rs.reduce((s, r) => s + (r.duree_ms || 0), 0), ...couts.chiffrer(rs, f), exemple: rs[0] })).sort((a, b) => (b.entree + b.sortie) - (a.entree + a.sortie)); };
      const total = grp(() => 'total')[0] || { appels: 0, entree: 0, sortie: 0, duree: 0, abonnement_eur: 0, api_eur: 0, manque_prix: [] };
      return json(res, 200, {
        jours, total,
        par_fil: grp(r => r.thread_id || '—').map(g => ({ ...g, titre: g.exemple.title || (g.exemple.kind === 'verification' ? 'Vérifications' : '—'), projet: g.exemple.project_id, exemple: undefined })),
        par_modele: grp(r => `${r.provider}|${r.model || ''}`).map(g => ({ ...g, provider: g.exemple.provider, model: g.exemple.model, exemple: undefined })),
        par_type: grp(r => r.kind).map(g => ({ ...g, exemple: undefined })),
        abonnements: f,
      });
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/contexte$/)) && req.method === 'PUT') {
      const b = await readBody(req);
      // Bloc automatique modifié à la main : prioritaire, la mise à jour automatique ne l'écrasera pas (proposition seulement).
      runner.ctxProjet.noterEcritureManuelle(m[1], String(b.texte ?? ''));
      writeFileSync(join(contexte.projectDir(m[1]), 'CONTEXTE.md'), String(b.texte ?? ''), 'utf8');
      contexte.journal(m[1], 'Contexte modifié par l’utilisateur');
      return json(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/donnees$/)) && req.method === 'POST') {
      const nom = basename(q('nom') || 'fichier').replace(/[<>:"/\\|?*]/g, '_');
      const buf = await readRaw(req);
      writeFileSync(join(contexte.projectDir(m[1]), 'donnees', nom), buf);
      contexte.journal(m[1], `Fichier déposé : ${nom}`);
      runner.emit({ type: 'donnees', project_id: m[1] });
      return json(res, 201, { ok: true, nom });
    }
    // ----- Fichier de projet « comme un vrai fichier » (glisser vers le bureau / WhatsApp, Copier le fichier) : lecture seule,
    // projet de la session seulement, jamais Brut / _prive / secrets (server/fichier-telechargeable.mjs) -----
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/telecharger$/))) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'lecture seule' });
      if (!owns(U, m[1])) return json(res, 404, { error: 'projet introuvable' });
      const r = resoudreFichier(contexte.projectDir(m[1]), q('chemin'));
      if (!r.ok) return json(res, r.code, { error: r.error });
      return servirFichier(req, res, r);
    }
    // ----- Fichiers du projet : liste, aperçu, téléchargement, ouverture dans l'appli (PC seulement) -----
    // « Exporter en … » depuis l'aperçu (L’utilisateur) : le fichier converti est écrit À CÔTÉ de l'original, sous un nom libre
    // (jamais d'écrasement), dans le dossier du projet. Convertisseur unique : server/bureautique.mjs (atelier ou Jacquard).
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/convertir$/)) && req.method === 'POST') {
      const base = contexte.projectDir(m[1]);
      const rel = String(q('chemin') || '').replace(/\\/g, '/').replace(/^\/+/, ''), full = resolve(base, rel);
      if (!existsSync(full) || !statSync(full).isFile()) return json(res, 404, { error: 'introuvable' });
      const rr = relative(realpathSync(base), realpathSync(full));
      if (rr.startsWith('..') || isAbsolute(rr) || /(^|[\\/])\.(claude|git)([\\/]|$)|\.env|token|credentials/i.test(rr)) return json(res, 403, { error: 'chemin interdit' });
      const format = String(q('format') || '').toLowerCase();
      if (![...new Set(Object.values(FORMATS_BUREAUTIQUE).flat()), 'odp'].includes(format)) return json(res, 400, { error: 'format inconnu' });
      try {
        const r = await convertirFichier(full, format, { racines: [base], titre: basename(full) });
        const cible = cheminLibre(join(dirname(full), nomSortie(full, format)));
        writeFileSync(cible, r.donnees);
        const relCible = relative(base, cible).split(/[\\/]/).join('/');
        contexte.journal(m[1], `Converti par l’utilisateur : ${rr} → ${relCible} (${r.outil})`);
        securite.audit(req, { action: 'convertir-fichier', fichier: rr, vers: relCible });
        return json(res, 200, { ok: true, chemin: relCible, outil: r.outil });
      } catch (e) { return json(res, 422, { error: e.message }); }
    }
    // Fichier cité par son seul nom (04/12) : retrouvé dans un dossier cité par le fil, sinon par son nom (server/trouver-fichier.mjs).
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/trouver$/))) {
      const fil = String(q('fil') || ''), t = fil ? db.getThread(fil) : null;
      const textes = t && t.project_id === m[1] ? db.listMessages(fil, 0).slice(-30).reverse().map(x => `${x.content || ''}\n${x.meta || ''}`) : [];
      const r = trouverFichier(contexte.projectDir(m[1]), q('chemin'), textes);
      if (!r) return json(res, 404, { error: 'introuvable' });
      if (/(^|[\\/])\.(claude|git)([\\/]|$)|\.env|token|credentials/i.test(r.chemin)) return json(res, 403, { error: 'fichier protégé' });
      return json(res, 200, r);
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/(fichiers|brut|ouvrir|page-etat|page-versions|page-version)$/))) {
      const base = contexte.projectDir(m[1]);
      const rel = String(q('chemin') || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const full = resolve(base, rel);
      if (!existsSync(full)) return json(res, 404, { error: 'introuvable' });
      const rr = relative(realpathSync(base), realpathSync(full));
      if (rr.startsWith('..') || isAbsolute(rr)) return json(res, 403, { error: 'chemin interdit' });
      if (/(^|[\\/])\.(claude|git)([\\/]|$)|\.env|token|credentials/i.test(rr)) return json(res, 403, { error: 'fichier protégé' });
      // Pages interactives (server/pages-pont.mjs) : état gardé à côté de la page, versions affichées par l'agent.
      if (m[2] === 'page-etat') {
        if (!estPage(rr)) return json(res, 400, { error: 'état : seulement pour une page .html' });
        if (req.method === 'POST') { const b = await readBody(req); try { return json(res, 200, ecrireEtat(realpathSync(base), rr.split(sep).join('/'), b?.etat)); } catch (e) { return json(res, 413, { error: e.message }); } }
        return json(res, 200, { etat: lireEtat(realpathSync(base), rr.split(sep).join('/')) });
      }
      if (m[2] === 'page-versions') return json(res, 200, { versions: estPage(rr) ? versionsPage(realpathSync(base), rr.split(sep).join('/')) : [] });
      if (m[2] === 'page-version') {
        const h = estPage(rr) ? lireVersion(realpathSync(base), rr.split(sep).join('/'), q('v')) : null;
        if (h == null) return json(res, 404, { error: 'version introuvable' });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; img-src data: 'self'; style-src 'unsafe-inline'; font-src data:" }); return res.end(injecterPont(h));
      }
      if (m[2] === 'fichiers') {
        const items = readdirSync(full, { withFileTypes: true }).filter(d => !d.name.startsWith('.'))
          .map(d => { let st = null; try { st = statSync(join(full, d.name)); } catch {} return { nom: d.name, dossier: d.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() }; })
          .sort((a, b) => (b.dossier - a.dossier) || a.nom.localeCompare(b.nom, 'fr'));
        return json(res, 200, { chemin: rel, items });
      }
      if (m[2] === 'brut') {
        const st = statSync(full);
        if (st.isDirectory()) return json(res, 400, { error: 'dossier' });
        // Intérieur d'une archive .zip, comme un dossier (server/archive-zip.mjs) : ?zip=liste, ?entree=<chemin>.
        if (await servirZip(req, res, full, q, { json, apercuBureautique, pagePdf, cacheDir: join(RECEPTION_PC, '..', 'zip-cache') })) return;
        const ext = extname(full).toLowerCase();
        const types = { '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8', '.yaml': 'text/plain; charset=utf-8', '.yml': 'text/plain; charset=utf-8', '.log': 'text/plain; charset=utf-8',
          '.py': 'text/plain; charset=utf-8', '.js': 'text/plain; charset=utf-8', '.mjs': 'text/plain; charset=utf-8', '.ts': 'text/plain; charset=utf-8', '.html': 'text/plain; charset=utf-8', '.css': 'text/plain; charset=utf-8', '.c': 'text/plain; charset=utf-8', '.cpp': 'text/plain; charset=utf-8', '.h': 'text/plain; charset=utf-8', '.sh': 'text/plain; charset=utf-8',
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf',
          '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm' };
        if (q('office') === '1') { try { return json(res, 200, await apercuBureautique(full, { racines: [base] })); } catch (e) { return json(res, 422, { error: e.message }); } }
        if (q('pdfpage')) { try { const png = pagePdf(full, q('pdfpage')); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' }); return res.end(png); } catch (e) { return json(res, 422, { error: e.message }); } }
        if (q('rendu') === '1' && /^\.html?$/.test(ext)) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-security-policy': "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; img-src data: 'self'; style-src 'unsafe-inline'; font-src data:" }); return res.end(injecterPont(readFileSync(full, 'utf8'))); } // pont des pages (server/pages-pont.mjs)
        const dl = q('telecharger') === '1';
        res.writeHead(200, {
          'content-type': dl ? 'application/octet-stream' : (types[ext] || 'application/octet-stream'),
          'content-disposition': `${dl ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(basename(full))}`,
          'last-modified': st.mtime.toUTCString(), 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox", 'cache-control': 'no-store',
        });
        return res.end(readFileSync(full));
      }
      // Ouvrir dans l'application Windows par défaut (Word, PowerPoint…) : seulement depuis le PC, jamais un exécutable.
      if (req.method !== 'POST') return json(res, 405, { error: 'POST attendu' });
      if (process.platform !== 'win32') return json(res, 501, { error: 'Jacquard tourne sur le NAS : télécharge le fichier pour l\'ouvrir' });
      if (!securite.isLocal(req)) return json(res, 403, { error: 'ouverture dans une appli : seulement depuis le PC (télécharge le fichier sur le téléphone)' });
      if (/\.(exe|bat|cmd|ps1|vbs|js|mjs|msi|lnk|scr|com|reg|hta|jar|py)$/i.test(full)) return json(res, 403, { error: 'type de fichier qui pourrait s\'exécuter : ouverture refusée' });
      spawn('explorer.exe', [full], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      securite.audit(req, { action: 'ouvrir-fichier', fichier: rr });
      return json(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/projects\/([\w-]+)\/lu$/)) && req.method === 'POST') { db.markRead(m[1]); return json(res, 200, { ok: true }); }

    // ----- Orchestration (lignes de fils, vue Manager) et workflows -----
    // ----- Panneau « En cours » : tout ce qui tourne, avec un arrêt par ligne (server/en-cours.mjs) -----
    // ----- « Récents » : dernières conversations de tous les projets, groupées par état (server/recents.mjs) -----
    // Modules externes (config/modules-externes.yaml, relu à chaque appel) : menu « Plus », ouverts en plein cadre.
    if (p === '/api/modules-externes' && req.method === 'GET') return json(res, 200, lireModulesExternes(ROOT));
    if (p === '/api/livrables' && req.method === 'GET') return json(res, 200, livrables.lister(pid => owns(U, pid), { type: q('type') || null, q: q('q') || '', limite: Number(q('limite')) || 200 }));
    if (p === '/api/recents' && req.method === 'GET') return json(res, 200, recents.lister(pid => owns(U, pid), { auteur: U.id, limite: Number(q('limite')) || 15, q: q('q') || '', etat: q('etat') || null, decalage: Number(q('decalage')) || 0, tout: q('tout') === '1', agents: q('agents') === '1', masques: q('masques') === '1' }));
    // Masquer des Récents (ou remettre) : rien n'est supprimé ; le fil revient de lui-même s'il s'y passe du nouveau.
    if (p === '/api/recents/masquer' && req.method === 'POST') {
      const b = await readBody(req);
      const n = recents.masquer(b.ids, pid => owns(U, pid), { afficher: !!b.afficher });
      runner.emit({ type: 'recents' });
      return json(res, 200, { ok: true, n });
    }
    if (p === '/api/en-cours' && req.method === 'GET') return json(res, 200, enCoursPanneau.instantane(pid => owns(U, pid), { projet: q('projet') || null, fil: q('fil') || null }));
    if ((m = p.match(/^\/api\/en-cours\/(processus|pc|travail)\/([\w-]+)\/arreter$/)) && req.method === 'POST') {
      const vis = { visible: pid => owns(U, pid) };
      try {
        const r = m[1] === 'processus' ? await enCoursPanneau.arreterProcessus(m[2], vis) : m[1] === 'pc' ? enCoursPanneau.arreterPC(m[2], vis) : enCoursPanneau.arreterTravail(m[2], vis);
        securite.audit(req, { action: `arret-${m[1]}`, id: m[2], commande: r.commande, ports: r.ports, fil: r.fil });
        return json(res, 200, r);
      } catch (e) { return json(res, 409, { error: e.message }); }
    }
    // Arrêter un fil et TOUT son arbre (#70) ; « Tout arrêter » : chaque arbre actif du compte, et la file des tâches.
    if ((m = p.match(/^\/api\/fils\/([\w-]+)\/arreter-arbre$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      const r = arretArbre.arreterArbre(t.id, { par: 'L’utilisateur' });
      securite.audit(req, { action: 'arret-arbre', fil: t.id, fils: r.ids?.length, en_cours: r.en_cours, taches: r.taches?.length });
      return json(res, 200, r);
    }
    // Chien de garde (01/12) : état (dernier passage, relances, bloqués), interrupteur, passage tout de suite.
    if (p === '/api/chien-de-garde' && req.method === 'GET') return json(res, 200, chien.etat());
    if (p === '/api/chien-de-garde' && req.method === 'PUT') { const b = await readBody(req); try { const r = chien.regler({ actif: b.actif }); securite.audit(req, { action: 'chien-de-garde', actif: b.actif }); return json(res, 200, r); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/chien-de-garde/passage' && req.method === 'POST') { securite.audit(req, { action: 'chien-de-garde-passage' }); return json(res, 200, chien.passage({ forcer: true })); }
    if (p === '/api/tout-arreter' && req.method === 'POST') {
      const r = arretArbre.toutArreter({ par: 'L’utilisateur', raison: 'Tout arrêter', visible: pid => owns(U, pid) });
      securite.audit(req, { action: 'tout-arreter', arbres: r.arbres, fils: r.fils?.length, arretes: r.arretes?.length, taches: r.taches?.length });
      return json(res, 200, r);
    }
    // Fils archivés automatiquement (#92) : liste et retour.
    if (p === '/api/fils-archives' && req.method === 'GET') return json(res, 200, archivageAuto.lister(pid => owns(U, pid), { projet: q('projet') || null }));
    if ((m = p.match(/^\/api\/fils\/([\w-]+)\/desarchiver$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      return json(res, 200, archivageAuto.desarchiver(t.id));
    }
    if (p === '/api/orchestration' && req.method === 'GET') {
      const parent = q('parent') || null;
      const o = orchestration.instantane(pid => owns(U, pid), { heures: Math.min(Number(q('heures')) || 24, 24 * 14), parent, arbreDelegation: !parent });
      // #96 : coût en euros (équivalent API) par agent : sa session en cours et tout son fil ; total des sessions actives.
      try {
        const cs = coutsAgents(db.raw, (o.noeuds || []).filter(n => n.kind !== 'sous-agent').map(n => n.id));
        let tot = 0, n0 = 0;
        for (const n of o.noeuds || []) { const c = cs.get(n.id); if (!c) continue; n.cout_session_eur = c.session_eur; n.cout_fil_eur = c.fil_eur; if (['en_cours', 'file', 'attend'].includes(n.etat) && c.session_eur != null) { tot += c.session_eur; n0++; } }
        o.cout_sessions_eur = n0 ? Math.round(tot * 1000) / 1000 : null;
      } catch {}
      return json(res, 200, o);
    }
    if (p === '/api/workflows' && req.method === 'GET') {
      const pid = q('project') || U.racine;
      if (!owns(U, pid)) return json(res, 404, { error: 'projet introuvable' });
      return json(res, 200, { project_id: pid, workflows: workflows.lister(pid), historique: workflows.historique(pid) });
    }
    if (p === '/api/workflows/valider' && req.method === 'POST') {
      const b = await readBody(req);
      if (!owns(U, b.project)) return json(res, 404, { error: 'projet introuvable' });
      if (!securite.confiance(req)) return json(res, 403, { error: 'valider un workflow demande de retaper ta phrase', confiance: true });
      try {
        const w = workflows.valider(b.project, String(b.nom || ''), String(b.empreinte || ''), U.id);
        db.raw.prepare(`UPDATE demandes SET statut = 'repondue', reponse = 'validé', repondu_le = ? WHERE statut = 'ouverte' AND type = 'workflow' AND cle LIKE ?`).run(new Date().toISOString(), `workflow:${b.project}:${b.nom}:%`);
        securite.audit(req, { action: 'workflow-valide', projet: b.project, nom: b.nom, empreinte: w.empreinte });
        runner.emit({ type: 'workflow', project_id: b.project }); runner.emit({ type: 'competence', project_id: b.project });
        return json(res, 200, w);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/workflows/lancer' && req.method === 'POST') {
      const b = await readBody(req);
      if (!owns(U, b.project)) return json(res, 404, { error: 'projet introuvable' });
      try { return json(res, 200, workflows.lancer(b.project, String(b.nom || ''), { par: U.nom || U.id })); }
      catch (e) { return json(res, e.status || 500, { error: e.message }); }
    }

    // ----- Fils -----
    if (p === '/api/threads' && req.method === 'POST') {
      const b = await readBody(req);
      const pid = b.project_id || U.racine;
      if (!owns(U, pid)) return json(res, 404, { error: 'projet introuvable' });
      const t = db.createThread({ project_id: pid, niveau: b.niveau || null, incognito: !!b.incognito, hors_pilote: b.hors_pilote === true });
      runner.emit({ type: 'thread', thread: t });
      return json(res, 201, t);
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)(\/|$)/)) && !owns(U, db.getThread(m[1])?.project_id)) return json(res, 404, { error: 'fil introuvable' });
    // Plan d'un fil seul, pour l'aperçu au survol (web/plan-survol.js, 01/12) : léger, ne marque pas le fil « vu ».
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/plan$/)) && req.method === 'GET') {
      const t = db.getThread(m[1]);
      if (!t) return json(res, 404, { error: 'fil introuvable' });
      return json(res, 200, { id: t.id, titre: t.title || '', occupe: runner.running.has(t.id), plan: runner.planFil.lire(t.id) });
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)$/))) {
      const t = db.getThread(m[1]);
      if (!t) return json(res, 404, { error: 'fil introuvable' });
      if (req.method === 'PATCH') {
        const b = await readBody(req);
        if (b.niveau === 'execution') securite.audit(req, { action: 'niveau-execution', fil: t.id }); // plus de phrase (07/12), journalisé
        // Modes (07/12, retour de l’utilisateur « en bas, on doit pouvoir choisir ») : Demander, Classique (= « auto », par
        // défaut), Turbo, et Lecture seule (« plan »). Ils décident des cartes pour les commandes PC (server/pc-sans-carte.mjs).
        if (b.permissions === 'classique') b.permissions = 'auto';
        if ('permissions' in b && !['plan', 'auto', 'demander', 'turbo'].includes(b.permissions)) return json(res, 400, { error: 'mode inconnu' });
        if ('project_id' in b && !owns(U, b.project_id)) return json(res, 403, { error: 'projet inaccessible' });
        if ('hors_pilote' in b && typeof b.hors_pilote !== 'boolean') return json(res, 400, { error: 'hors_pilote doit être vrai ou faux' });
        if ('choix_modele' in b && b.choix_modele != null) {
          if (typeof b.choix_modele !== 'string' || !/^(auto|[\w-]+:[\w.:/-]*)$/.test(b.choix_modele)) return json(res, 400, { error: 'modèle invalide (auto ou fournisseur:modèle)' });
          try { verifierChoixModele(b.choix_modele, db.getProject(t.project_id)); } catch (e) { return json(res, 400, { error: e.message || 'modèle refusé (raison inconnue)' }); }
          // #81 : modèle local réservé aux fils (jamais la conversation principale ni un Pilote).
          { const rf = refusChoixLocal({ thread: t, project: db.getProject(t.project_id), sel: b.choix_modele, byId: getProviders().byId }); if (rf) return json(res, 400, { error: rf }); }
        }
        if ('choix_effort' in b && b.choix_effort != null && !['low', 'medium', 'high', 'xhigh', 'max'].includes(b.choix_effort)) return json(res, 400, { error: 'effort inconnu' });
        if ('project_id' in b && db.getProject(t.project_id)?.sensible && !db.getProject(b.project_id)?.sensible) return json(res, 403, { error: 'un fil sensible ne sort pas de son projet' });
        // Changement de projet : les sous-fils suivent (même sous-arbre, mêmes liens parent-enfant), sauf ceux qui travaillent.
        if ('project_id' in b && b.project_id !== t.project_id) {
          const occupes = sousArbreFil(db, t.id).filter(id => runner.running.has(id));
          if (occupes.length) return json(res, 409, { error: `${occupes.length} fil(s) de ce sous-arbre travaille(nt) en ce moment : réessaie quand ils ont fini` });
        }
        // Constance du moteur (08/12) : le moteur retenu en Auto n'est réglé que par le serveur ; un nouveau choix le remet à zéro.
        delete b.moteur_retenu; if ('choix_modele' in b && (b.choix_modele || 'auto') !== (t.choix_modele || 'auto')) b.moteur_retenu = null;
        delete b.titre_manuel;
        if (typeof b.title === 'string' && b.title.trim()) b.titre_manuel = true;
        const modifie = db.updateThread(t.id, b);
        const up = { ...modifie, pilote_id: db.piloteDuFil(modifie), prive: db.filDeLigneePrivee(modifie) || db.ancestors(modifie.project_id).some(p => p.sensible || p.archive) };
        runner.emit({ type: 'thread', thread: up });
        if ('project_id' in b) for (const k of deplacerSousArbre(db, t.id, b.project_id).slice(1)) runner.emit({ type: 'thread', thread: db.getThread(k) });
        return json(res, 200, up);
      }
      if (q('vu') !== '0') orchestration.marquerVu(t.id); // « à relire » → « fini » une fois ouvert par l’utilisateur
      const R = getRegles().moteur || {};
      // Messages archivés par un retour arrière : renvoyés aussi (masque = id du retour) ; l'interface les replie.
      return json(res, 200, { thread: t, copie_locale: !t.archive && !db.filDeLigneePrivee(t) && !db.ancestors(t.project_id).some(p => p.sensible || p.archive), role: (() => { try { return rolesBib.roleDe(t.id); } catch { return null; } })(), messages: db.listMessages(t.id, 0, { masques: true }), occupe: runner.running.has(t.id), attente: runner.attenteDe(t.id), rendus: runner.rendusDe(t.id), live: runner.running.has(t.id) ? enCours.get(t.id) || null : null, chemin: db.ancestors(t.project_id),
        contexte: (({ seuil, passation, fenetre }) => ({ tokens: t.contexte_tokens ?? null, seuil, passation, fenetre, en_cours: runner.filCtx.enCours.has(t.id) }))(runner.filCtx.ciblesFil(t)), budget: runner.budgets.etatFil(t.id), plan: runner.planFil.lire(t.id) });
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/usage$/))) {
      const A = (sql, ...a) => db.raw.prepare(sql).all(...a);
      const total = db.raw.prepare(`SELECT COUNT(*) appels, COALESCE(SUM(input_tokens),0) entree, COALESCE(SUM(output_tokens),0) sortie, SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END) cout, COALESCE(SUM(duree_ms),0) duree,
        COALESCE(SUM(COALESCE(neufs, MAX(0, COALESCE(input_tokens,0) - COALESCE(cache_tokens,0) - COALESCE(cache_ecrit,0)))),0) neufs, COALESCE(SUM(cache_tokens),0) cache_lu, COALESCE(SUM(cache_ecrit),0) cache_ecrit FROM runs WHERE thread_id = ?`).get(m[1]);
      const par_modele = A(`SELECT provider, model, kind, COUNT(*) appels, COALESCE(SUM(input_tokens),0) entree, COALESCE(SUM(output_tokens),0) sortie, SUM(CASE WHEN neufs IS NOT NULL THEN cost_equiv_usd END) cout FROM runs WHERE thread_id = ? GROUP BY provider, model, kind`, m[1]);
      const f = await couts.facteurs();
      const euros = couts.chiffrer(A(`SELECT provider, cost_equiv_usd, input_tokens, output_tokens FROM runs WHERE thread_id = ?`, m[1]), f);
      for (const r of par_modele) Object.assign(r, couts.chiffrer(A(`SELECT provider, cost_equiv_usd, input_tokens, output_tokens FROM runs WHERE thread_id = ? AND provider = ? AND COALESCE(model,'') = ? AND kind = ?`, m[1], r.provider, r.model || '', r.kind), f));
      const arbre = runner.budgets.depenseFil(m[1]);
      return json(res, 200, { total: { ...total, ...euros }, par_modele, avec_enfants: arbre, budget: runner.budgets.etatFil(m[1]), contexte: { tokens: db.getThread(m[1])?.contexte_tokens ?? null, seuil: runner.filCtx.ciblesFil(db.getThread(m[1])).seuil } });
    }
    // Fil quitté sans rien écrire (07/12) : effacé s'il est encore vide (rien d'autre n'est jamais effacé ici).
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/abandonner$/)) && req.method === 'POST') {
      if (runner.running.has(m[1])) return json(res, 200, { efface: false });
      const t = db.filVide(m[1]); const efface = !!t && db.effacerFilVide(m[1]);
      if (efface) runner.emit({ type: 'thread-efface', id: m[1], project_id: t.project_id });
      return json(res, 200, { efface });
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/stop$/)) && req.method === 'POST') {
      if (!db.getThread(m[1])) return json(res, 404, { error: 'fil introuvable' });
      chien.noterArret([m[1]]);
      const resultat = await runner.arreterEtVerifier(m[1]);
      return json(res, resultat.ok ? 200 : 409, resultat);

    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/vider-attente$/)) && req.method === 'POST') {
      const b = await readBody(req).catch(() => ({}));
      const r = runner.clearQueue(m[1], b || {}); // 409 { livre: true } : déjà lu par l'agent, trop tard pour le retirer
      return json(res, r.code || 200, r);
    }
    if ((m = p.match(/^\/api\/threads\/([\w-]+)\/messages$/)) && req.method === 'POST') {
      const t = db.getThread(m[1]);
      if (!t) return json(res, 404, { error: 'fil introuvable' });
      const b = await readBody(req);
      if (b?.attente_id != null) {
        if (!Number.isSafeInteger(b.attente_id) || b.attente_id < 1) return json(res, 400, { error: 'Identifiant de message invalide' });
        const r = runner.envoyerAttenteMaintenant(t.id, b.attente_id);
        return json(res, r.code, r);
      }
      if (!b.text?.trim()) return json(res, 400, { error: 'message vide' });
      // Fiche 15 : un relais, un test ou un agent déclare son origine (champ `origine`) et garde son vrai auteur ; sans origine, l'auteur est le compte de la session.
      const auteurMsg = auteurDuMessage({ user: U, corps: b, entetes: req.headers });
      // Phrase exigée par une carte « T'attend » (07/12) : écrite par l’utilisateur lui-même dans ce fil → la carte se ferme.
      // Un relais, un test ou un agent (origine déclarée, fiche 15) ne ferme jamais une carte à phrase.
      if (auteurMsg.parUtilisateur) { try { attente.phraseRecue(t.id, b.text, { appareil: appareilDe(req) }); } catch {} }
      // /oublie X (lot E) : aperçu seulement, rien n'entre dans le fil (le souvenir n'y est pas recopié) ; la page web
      // affiche les lignes trouvées, l’utilisateur coche puis confirme (POST /api/memoire/oublier).
      { const x = lireCommandeOubli(b.text);
        if (x != null) {
          if (!auteurMsg.parUtilisateur) return json(res, 403, { error: '/oublie : réservé à l’utilisateur' });
          try { return json(res, 200, { ok: true, commande: 'oublie', fil: t.id, ...oubli.apercu(x) }); } catch (e) { return json(res, 400, { error: `/oublie : ${e.message}` }); }
        } }
      // Commandes comme dans Claude Code : /compact [consigne], /rewind [n° de message], /passation, /budget [+X | X].
      // /objectif <titre> [— pourquoi] [d'ici AAAA-MM-JJ] (lot B) : objectif long suivi (server/objectifs.mjs), lié au projet et au fil.
      if (/^\/objectif(\s|$)/i.test(b.text.trim())) {
        try {
          const c = lireCommandeObjectif(b.text);
          const o = objectifs.creer({ ...c, project_id: t.project_id, thread_id: t.id });
          const plan = o.niveau === 'N3' ? 'objectif privé (N3) : pas de plan par un modèle, ajoute les jalons toi-même' : 'un plan de jalons est en préparation, relu par un autre moteur ; il t’attendra dans « En attente de toi »';
          const msg = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: `🎯 Objectif suivi : « ${o.niveau === 'N3' ? 'objectif privé' : o.titre} »${o.echeance ? ` (échéance ${o.echeance})` : ''} — ${plan}. [Ouvrir](#/objectifs/${o.id})`, meta: { objectif: o.id } });
          runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: msg });
          return json(res, 200, { ok: true, commande: 'objectif', objectif: o.id });
        } catch (e) { return json(res, 400, { error: `/objectif : ${e.message}` }); }
      }
      const cmd = /^\/(compact|rewind|passation|budget)\b\s*([\s\S]*)$/i.exec(b.text.trim());
      if (cmd) {
        const [, nom, arg] = cmd; const a = arg.trim();
        if (runner.running.has(t.id) && nom.toLowerCase() !== 'budget') return json(res, 409, { error: 'une réponse est en cours : attends sa fin' });
        try {
          switch (nom.toLowerCase()) {
            case 'compact': { const c = await runner.filCtx.compacter(t.id, { declencheur: 'manuel', consigne: a || null, tokens_avant: t.contexte_tokens || null }); return json(res, 200, { ok: true, commande: 'compact', compaction: c.id }); }
            case 'passation': { const r = await runner.filCtx.passation(t.id, { raison: 'manuelle', tokens: t.contexte_tokens || null }); return json(res, 200, { ok: true, commande: 'passation', passation: r.id }); }
            case 'rewind': {
              // Sans numéro : revenir juste avant le dernier message de l’utilisateur (on défait le dernier échange).
              const dernier = db.raw.prepare(`SELECT id FROM messages WHERE thread_id = ? AND author = 'proprio' AND masque IS NULL ORDER BY id DESC LIMIT 1`).get(t.id);
              const apres = a ? Number(a.replace(/^#/, '')) : dernier ? (db.raw.prepare(`SELECT MAX(id) id FROM messages WHERE thread_id = ? AND id < ? AND masque IS NULL`).get(t.id, dernier.id)?.id ?? 0) : null;
              if (apres == null || !Number.isFinite(apres)) return json(res, 400, { error: '/rewind [numéro du message après lequel revenir]' });
              const r = runner.filCtx.rewind(t.id, apres, {}); runner.emit({ type: 'thread', thread: db.getThread(t.id) });
              return json(res, 200, { ok: true, commande: 'rewind', retour: r.id, masques: r.masques });
            }
            case 'budget': {
              // Montant en euros (« /budget +2 » ou « /budget +2 € ») ; « $ » explicite reste compris comme des dollars.
              const mm = /^\+?\s*(\d+(?:[.,]\d+)?)\s*(€|eur|euros?|\$)?$/i.exec(a);
              if (!a) return json(res, 200, { ok: true, commande: 'budget', budget: runner.budgets.etatFil(t.id) });
              if (!mm) return json(res, 400, { error: '/budget +X (euros en plus) ou /budget X (nouvelle limite en euros)' });
              const saisi = Number(mm[1].replace(',', '.'));
              const x = mm[2] === '$' ? saisi : eurVersUsd(saisi);
              if (a.startsWith('+')) { runner.budgets.relever(t.id, { usd: x }); demande.fermerType(`budget:${t.id}`, 'repondue', `continuer (+${eurTexte(x)})`); }
              else db.raw.prepare(`UPDATE threads SET budget_usd = ?, etat = NULL WHERE id = ?`).run(x, t.id);
              runner.emit({ type: 'thread', thread: db.getThread(t.id) });
              return json(res, 200, { ok: true, commande: 'budget', budget: runner.budgets.etatFil(t.id) });
            }
          }
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      // Bot Jacquard : « fais-moi le point » → passage du veilleur à la demande, posté ici (aucun tour de modèle pour ça).
      if (botJacquard?.estBot(t.id) && auteurMsg.parUtilisateur && botJacquard.demandeDePoint(b.text) && !runner.running.has(t.id)) {
        const mu = db.addMessage({ thread_id: t.id, role: 'user', author: auteurMsg.author, content: b.text.trim(), meta: { point_demande: true } });
        runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: mu });
        if (U.id !== 'proprio') { botJacquard.poster(U.id, 'Le point automatique ne couvre pour l’instant que les mails, l’agenda et les fils de l’utilisateur.'); return json(res, 200, { ok: true, commande: 'point' }); }
        veilleur.point().then(r => { if (r?.occupe) botJacquard.poster(U.id, 'Un point est déjà en cours : il arrive dans un instant.'); else if (r?.erreur && !r.point) botJacquard.poster(U.id, `Je n'ai pas pu faire le point (${String(r.erreur).slice(0, 160)}).`); })
          .catch(e => botJacquard.poster(U.id, `Je n'ai pas pu faire le point (${String(e.message).slice(0, 160)}).`));
        return json(res, 200, { ok: true, commande: 'point' });
      }
      // Le choix du sélecteur est mémorisé pour le fil (tous appareils) : il sert aussi aux tours lancés par Jacquard.
      if (typeof b.sel === 'string' && (b.sel !== (t.choix_modele || 'auto') || (b.effort || null) !== (t.choix_effort || null))) {
        try { verifierChoixModele(b.sel, db.getProject(t.project_id)); if (refusChoixLocal({ thread: t, project: db.getProject(t.project_id), sel: b.sel, byId: getProviders().byId })) throw new Error('local réservé aux fils'); runner.emit({ type: 'thread', thread: db.updateThread(t.id, { choix_modele: b.sel, choix_effort: b.effort || null }) }); } catch {}
      }
      // Preuve de saisie (point D) : ce texte a été tapé par l’utilisateur dans l'interface. Notée ICI seulement (empreinte, pas le texte).
      if (auteurMsg.parUtilisateur) { try { accordsTransmis?.noterSaisie({ thread_id: t.id, user: U.id, texte: b.text }); } catch (e) { console.error('saisie de l’utilisateur :', e.message); } }
      // Accord écrit de déploiement (« ok next ») : noté ici seulement, sur la route de l'interface (session de l’utilisateur) ;
      // un message d'agent, un relais ou un réveil n'en crée jamais (server/accord-deploiement.mjs).
      if (auteurMsg.parUtilisateur) {
        try {
          const a = accordsDeploiement.noter({ thread_id: t.id, project_id: t.project_id, user: U.id, texte: b.text });
          if (a) { runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: `Accord de déploiement noté (${a.id}) pour next ${a.commit.slice(0, 8)} : l'agent de ce fil peut le mettre en service (deployer_next)` }); securite.audit(req, { action: 'accord-deploiement', accord: a.id, commit: a.commit }); }
        } catch (e) { console.error('accord de déploiement :', e.message); }
      }
      // Accord pour une action vers l'extérieur (« ok Q12 », « envoie E7 ») : noté ICI seulement, route de l'interface et
      // session de l’utilisateur ; jamais d'après un message d'agent, un relais ou l'auteur d'un message en base (29/11).
      if (auteurMsg.parUtilisateur) {
        const ph = reconnaitrePhrase(b.text);
        if (ph) {
          try {
            const ligneP = await accordParPhrase(ph, U, req);
            const mp = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: ligneP, meta: { accord_phrase: ph } });
            runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: mp });
          } catch (e) { console.error('accord par phrase :', e.message); }
        }
        // Mode absent par phrase dans la conversation (fiche 11) : « je suis absent », « je dors », « je ne suis pas dispo jusqu'à… », ou retour.
        try {
          const detAbs = detecterAbsencePhrase(b.text);
          if (detAbs) {
            const st = absence.activer(U.id, { jusqu: detAbs.jusqu, raison: detAbs.raison, source: 'phrase' });
            runner.emit({ type: 'absence', user_id: U.id, ...st });
            const ma = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: `Mode absent activé jusqu'à ${formaterJusqu(st.jusqu)} : aucune question envoyée, seuls les accords écrits seront mis de côté pour ton retour.`, meta: { absence: st } });
            runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: ma });
          } else if (absence.estAbsent(U.id) && detecterRetourPhrase(b.text)) {
            const ret = absence.terminer(U.id, { auto: false });
            runner.emit({ type: 'absence', user_id: U.id, ...ret });
            const txt = ret.mises_de_cote.length
              ? `Bon retour · ${ret.mises_de_cote.length} accord${ret.mises_de_cote.length > 1 ? 's' : ''} mis de côté pendant ton absence : ${ret.mises_de_cote.map(x => `${x.demande_id ? `Q${x.demande_id} ` : ''}${x.titre}`).join(' ; ')}`
              : 'Mode absent désactivé (bon retour).';
            const ma = db.addMessage({ thread_id: t.id, role: 'evenement', author: 'jacquard', content: txt, meta: { absence_retour: ret.mises_de_cote.map(x => x.demande_id || x.id) } });
            runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: ma });
          }
        } catch (e) { console.error('mode absent :', e.message); }
      }
      // Une réponse est en cours : le message attend son tour et part juste après.
      // (R15) Gardé « en attente » sous la conversation, modifiable ou annulable par son id, lu au prochain point d'arrêt.
      // Lot 4 : Question ou Plan (lecture seule) pour ce message seulement ; pas pendant une réponse (le message irait en file).
      const modeTour = CONSIGNES_TOUR[b.mode_tour] ? b.mode_tour : null;
      if (modeTour && runner.running.has(t.id)) return json(res, 409, { error: 'une réponse est en cours : attends sa fin pour poser une question ou demander un plan' });
      if (runner.running.has(t.id)) { const a = runner.mettreEnAttente(t, b.text.trim(), b.sel || 'auto', auteurMsg.author, b.envoi === 'apres' ? 'apres' : 'orienter'); return json(res, 202, { ok: true, en_attente: a.mode === 'file' ? a.position : 0, attente_id: a.id, mode: a.mode, envoi: b.envoi === 'apres' ? 'apres' : 'orienter' }); }
      // Vérifie tout de suite le choix (projet sensible, fournisseur inconnu) pour répondre une erreur claire.
      verifierChoixModele(b.sel || 'auto', db.getProject(t.project_id));
      // Fil relu : le choix du sélecteur vient peut-être d'être mémorisé juste au-dessus (sinon le tour partait avec l'ancien).
      runner.runTurn({ thread: db.getThread(t.id), sel: b.sel || 'auto', author: auteurMsg.author, text: b.text.trim(), effort: b.effort || null, modeTour, repriseManuelle: auteurMsg.parUtilisateur }).catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
      return json(res, 202, { ok: true });
    }

    // ----- Tâches -----
    if (p === '/api/tasks' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.titre?.trim()) return json(res, 400, { error: 'titre manquant' });
      b.project_id = b.project_id || U.racine;
      if (!owns(U, b.project_id)) return json(res, 404, { error: 'projet introuvable' });
      const t = db.createTask({ project_id: b.project_id, titre: b.titre.trim(), consigne: (b.consigne || b.titre).trim(), max_essais: b.max_essais || getRegles().taches?.max_essais || 3, role: b.role || null, depend_de: b.depend_de || null });
      runner.emit({ type: 'task', task: t });
      contexte.journal(t.project_id, `Tâche #${t.id} créée : ${t.titre}`);
      if (b.lancer) runner.runTask(t.id, { sel: b.sel || 'auto' });
      return json(res, 201, t);
    }
    if ((m = p.match(/^\/api\/tasks\/(\d+)(\/|$)/)) && !owns(U, db.getTask(Number(m[1]))?.project_id)) return json(res, 404, { error: 'tâche introuvable' });
    if ((m = p.match(/^\/api\/tasks\/(\d+)\/lancer$/)) && req.method === 'POST') {
      const t = db.getTask(Number(m[1]));
      if (!t) return json(res, 404, { error: 'tâche introuvable' });
      const b = await readBody(req);
      if (['bloque', 'alerte', 'verifie'].includes(t.etat)) db.updateTask(t.id, { essais: 0 });
      if (['bloque', 'alerte'].includes(t.etat)) { try { runner.sante.leverEcarts(); } catch {} } // Relancer après une panne : on réessaie vraiment
      if (t.thread_id) { try { orchestration.lever(t.thread_id); } catch {} } // geste de l’utilisateur : lève l'arrêt de son arbre (#70)
      runner.runTask(t.id, { sel: b.sel || 'auto' });
      return json(res, 202, { ok: true });
    }
    if ((m = p.match(/^\/api\/tasks\/(\d+)$/)) && req.method === 'PATCH') {
      const b = await readBody(req);
      if (b.etat && !['a_faire', 'fait', 'annule'].includes(b.etat)) return json(res, 400, { error: 'état non autorisé' });
      const t = db.updateTask(Number(m[1]), b);
      if (b.etat) contexte.journal(t.project_id, `Tâche #${t.id} → ${b.etat} (L’utilisateur)`);
      runner.emit({ type: 'task', task: t });
      return json(res, 200, t);
    }
    if (p === '/api/tasks') { if (q('project') && !owns(U, q('project'))) return json(res, 200, []); return json(res, 200, db.listTasks(q('project')).filter(t => owns(U, t.project_id))); }

    // ----- Recherche, dictée -----
    if (p === '/api/search') {
      const s = q('q')?.trim();
      if (!s) return json(res, 200, []);
      return json(res, 200, db.searchArchive(s, { project_id: q('project'), owner: U.id }));
    }
    if (p === '/api/transcribe' && req.method === 'POST') {
      if (!transcribeMod) return json(res, 503, { error: 'transcription non installée' });
      const buf = await readRaw(req, 30 * 1024 * 1024);
      return json(res, 200, await transcribeMod.transcribe(buf, { mime: req.headers['content-type'], lang: q('lang') || 'fr', contexte: (q('contexte') || '').slice(0, 300), partiel: q('partiel') === '1' }));
    }
    if (p === '/api/transcribe/status') return json(res, 200, transcribeMod?.transcribeStatus?.() || { ok: false, detail: 'module absent' });
    // Lexique personnel de la dictée (Suivi/lexique-dictee.yaml), modifiable depuis Réglages › Dictée : l’utilisateur seulement.
    if (p === '/api/dictee/lexique') {
      if (U.id !== 'proprio') return json(res, 403, { error: 'réservé à l’utilisateur' });
      if (!transcribeMod?.lexiqueEdition) return json(res, 503, { error: 'dictée non installée' });
      if (req.method === 'GET') return json(res, 200, transcribeMod.lexiqueEdition());
      if (req.method === 'POST') { try { return json(res, 200, transcribeMod.modifierLexique(await readBody(req))); } catch (e) { return json(res, 400, { error: e.message }); } }
    }
    if (p === '/api/dictee/essai' && req.method === 'POST') {
      if (U.id !== 'proprio') return json(res, 403, { error: 'réservé à l’utilisateur' });
      const b = await readBody(req);
      return json(res, 200, { texte: transcribeMod?.corrigerDictee?.(String(b?.texte || '').slice(0, 2000)) ?? '' });
    }

    // ----- API des agents (serveur MCP), protégée par jeton -----
    if (p.startsWith('/api/agent/')) return await routesAgents({ DIFFERE, EXECUTEURS, ErreurGoogle, LECTURES_TOUR, LOCAL, PC, RETOUR_MAX_TOKENS, ROOT, ROUTINES_SUIVI, RefusHarnais, TOKEN, abs, absence, accords, accordsDeploiement, adressesProches, agentQuota, allocationDemandee, allocationEffort, appendFileSync, archive, arrondiPct, attente, autoAm, briefManquant, carte, catalogue, choisirModele, choixModeles, classerDifficulte, cloud, cloudPret, cmdPC, competences, vivants, composerConsigne, compteExiste, compteParDefaut, conf, confPrive, consigneAvecRole, contexte, corbeille, createHarnais, createProjectFlow, creerSousHarnais, db, deciderLieu, decisionDe, decrire, decrireAllocation, deliverMail, demande, demanderAccord, droitsParent, ecrireClassement, enrichirChantiers, erreurBrief, estExterieur, estimerPortee, environnements, controle, etatAcces, eurTexte, executerBac, executeurs, existsSync, gardeBac, getProviders, getRegles, gmail: gmailAgent, pourAgent: routesBoite.pourAgent, images, importerConversations, isAbsolute, join, journalGarde, json, lireConfCloud, lireDemandeGarde, lireEnvironnement, lireInstructions, lirePlafond, listeComptes, maj, mkdirSync, modeleParType, normaliserDossiers, noterEmpreinteEnvoi, notifierDemande, orchestration, ownerOf, permissions, piecesEnvoi, prefixeExterieur, promo, quotaSemaineClaude, randomBytes, readBody, readFileSync, readdirSync, realpathSync, referencesImages, refusOccupee, regleDe, relative, remontees, renameSync, renforcer, reponseGoogle, reponsePourAgent, resolve, resoudreFil, reveiller, rmSync, rolesBib, rolesPermanents, routeGoogleApis, routines, runner, selDe, server, spawn, statSync, suiteParDefaut, titresProches, tours, trouverInstructions, verifierDestinataires, verifierDossier, versions, workflows, writeFileSync, yaml, retours, pilote, brouillon, deuxiemeAvis, objectifs, skillsModule }, req, res, { m, p, principal, q, controle , navigateurPC}); // outils des agents (jeton) : server/routes-agents.mjs

    // Excalidraw, React, React DOM (panneau Brouillon › Dessin) servis depuis node_modules : aucun CDN (server/brouillon.mjs).
    if (req.method === 'GET' && /^\/vendor\/(excalidraw|react|react-dom)\//.test(p) && await brouillon.routes(req, res, { p, U, owns, json, readBody })) return;
    // pdf.js (Mozilla, Apache-2.0) servi par Jacquard pour l'aperçu des PDF (web/bureautique.js) : aucun CDN.
    if (req.method === 'GET' && (m = p.match(/^\/vendor\/pdfjs\/(pdf\.min\.mjs|pdf\.worker\.min\.mjs)$/))) {
      const f = join(ROOT, 'node_modules', 'pdfjs-dist', 'build', m[1]);
      if (!existsSync(f)) return json(res, 404, { error: 'pdf.js absent (npm ci)' });
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' });
      return res.end(readFileSync(f));
    }
    // Langue de l'interface (jacquard.langue : en | fr), lue par web/i18n.js avant le premier affichage. Tests (JACQUARD_TEST_DIR) : français par défaut, leurs attentes sont écrites en français.
    if (req.method === 'GET' && p === '/langue.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(`window.JACQUARD_LANGUE = ${JSON.stringify((conf.langue || (process.env.JACQUARD_TEST_DIR ? 'fr' : 'en')) === 'fr' ? 'fr' : 'en')};`); }
    // ----- Interface -----
    if (req.method === 'GET') {
      const file = join(ROOT, 'web', p === '/' ? 'index.html' : p.replace(/^\/+/, ''));
      if (file.startsWith(join(ROOT, 'web')) && existsSync(file) && statSync(file).isFile()) {
        // Interface : compressée (brotli ou gzip) et validée par ETag (304 si rien n'a changé) : 3 à 4 fois moins
        // d'octets sur le réseau du téléphone, et presque rien quand le fichier est déjà là.
        const st = statSync(file), etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
        const type = MIME[extname(file)] || 'application/octet-stream';
        if (req.headers['if-none-match'] === etag) { res.writeHead(304, { etag, 'cache-control': 'no-cache' }); return res.end(); }
        const ae = String(req.headers['accept-encoding'] || ''), texte = /^(text\/|application\/(json|manifest|javascript))|svg/.test(type);
        const enc = texte && st.size > 1024 ? (/\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null) : null;
        let corps = STATIQUE.get(file + enc + etag);
        if (!corps) { const brut = readFileSync(file); corps = enc === 'br' ? brotliCompressSync(brut, BR_RAPIDE) : enc === 'gzip' ? gzipSync(brut) : brut; if (enc) { STATIQUE.set(file + enc + etag, corps); if (STATIQUE.size > 200) STATIQUE.clear(); } }
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', etag, vary: 'accept-encoding', ...(enc ? { 'content-encoding': enc } : {}) });
        return res.end(corps);
      }
    }
    json(res, 404, { error: 'introuvable' });
  } catch (e) {
    if (e.code !== 415) console.error(e);
    if (!res.headersSent) json(res, e.code === 415 ? 415 : 500, { error: e.message });
    else res.end();
  }
});

// Filet du processus (revue d'architecture du 30/11) : une promesse rejetée sans gestionnaire faisait tomber TOUT Jacquard
// (Node ≥ 15 : arrêt du processus), donc tous les fils en cours, pour une erreur isolée (minuteur, relais, notification).
// Comme la plupart des serveurs (et OpenClaw, Hermes), on la journalise avec sa pile et Jacquard continue. Une exception
// synchrone non gérée garde le comportement de Node (arrêt, Docker relance), plus sûr pour un état incohérent.
let rejetsNonGeres = 0;
process.on('unhandledRejection', e => {
  rejetsNonGeres++;
  console.error(`Promesse rejetée non gérée n°${rejetsNonGeres} (Jacquard continue) :`, e?.stack || e);
  if (rejetsNonGeres <= 20) try { runner.logActivity({ agent: 'jacquard', niveau: 'alerte', texte: 'Erreur interne non gérée (Jacquard continue)', detail: { erreur: String(e?.message || e).slice(0, 300), n: rejetsNonGeres } }); } catch {}
});
const reprisesRedemarrage = createReprisesRedemarrage({ dir: process.env.JACQUARD_TEST_DIR || abs('data') });

// Arrêt propre (SIGTERM de Docker à chaque déploiement, Ctrl+C sur le PC ; revue d'architecture du 30/11, recommandation 3).
// 1) plus aucun fil de la file d'orchestration ne démarre ; 2) les tours en cours ont quelques secondes pour finir d'eux-mêmes
//    (le serveur continue de répondre à leurs outils : le couper ferait échouer le tour, qui ne serait plus repris) ;
// 3) ceux qui tournent encore restent « en cours » dans le journal des tours : recupererTours les reprend au démarrage
//    (même session Claude) ; 4) relais en attente et santé sont déjà sur disque ; archive vidée, base fermée proprement.
instance.surArret(async ({ signal, delaiMs }) => {
  ordonnanceur.arreter();
  const t0 = Date.now();
  runner.arretEnCours = true;
  const avant = [...runner.running.keys()];
  // Marge pour l'archive et la base ; en test, attente courte (les tests tuent et relancent le serveur sur le même dossier).
  const attente = Math.max(0, Math.min(delaiMs - 1500, process.env.JACQUARD_TEST_DIR && !process.env.JACQUARD_ARRET_MS ? 200 : Infinity));
  console.log(`${signal} : arrêt propre, ${avant.length} tour(s) en cours, attente au plus ${(attente / 1000).toFixed(1)} s`);
  while (runner.running.size && Date.now() - t0 < attente) await new Promise(r => setTimeout(r, 100));
  const restants = [...runner.running.keys()];
  // Arrêt contrôlé (07/12) : ces tours seront repris au démarrage SANS consommer une des reprises automatiques du fil.
  try { const ids = restants.map(id => runner.fia.tours.enCoursDe(id)).filter(Boolean); if (ids.length) runner.fia.tours.arretControle(ids); } catch (e) { console.error('arrêt contrôlé', e.message); }
  for (const id of restants) {
    try { const t = db.getThread(id); runner.logActivity({ project_id: t?.project_id, thread_id: id, agent: 'jacquard', niveau: 'alerte', texte: `Arrêt de Jacquard (${signal}) pendant ce tour : il sera repris au redémarrage` }); } catch {}
  }
  // Le journal conserve la cause contrôlée ; notifier aussi les CLI détachées avant la sortie du serveur.
  for (const id of restants) runner.running.get(id)?.abort('redemarrage');
  try { archive.flushPending(); } catch (e) { console.error("archive à l'arrêt", e.message); }
  try { db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.raw.close(); } catch (e) { console.error('fermeture de la base', e.message); }
  console.log(`Arrêt propre en ${Date.now() - t0} ms : ${avant.length - restants.length} tour(s) terminé(s), ${restants.length} à reprendre au démarrage`);
});

server.listen(PORT, conf.hote || '127.0.0.1', () => {
  console.log(`Jacquard prêt : http://localhost:${PORT}`);
  // Sondes des fournisseurs lancées dès le démarrage : le premier écran a déjà leur état (sinon « vérification en cours »).
  setTimeout(() => { try { for (const f of getProviders().list) etatFournisseur(f).catch(() => {}); } catch {} }, 300).unref?.();
  if (!process.env.JACQUARD_TEST_DIR || process.env.JACQUARD_TEST_AUTO) try { redemAuto.demarrer(); } catch (e) { console.error('redémarrages automatiques', e.message); }
  prechaufferInterface();
  try { const d = maj.auDemarrage(); if (d) console.log(`Déploiement ${d.id} : ${d.statut}${d.schema_change ? ' (schéma de la base modifié)' : ''}`); } catch (e) { console.error('mises à jour au démarrage', e.message); }
  if (!process.env.JACQUARD_TEST_DIR) promo.controleSante().then(e => { if (e) console.log(`Contrôle de santé du déploiement ${e.id} : ${e.statut}${e.retour ? ' → retour arrière ' + e.retour : ''}`); }).catch(e => console.error('contrôle de santé', e.message));
  // Instance importée (routines désactivées) : on ne relance rien de ce qui tournait sur l'autre machine.
  const n = instance.actif('routines') ? runner.reprendre() : 0;
  console.log(`Reprise après redémarrage : ${n} tâche(s)`);
  // Tours interrompus (journal des tours) : au démarrage, puis chaque minute (processus perdu sans redémarrage).
  const recup = () => { if (runner.arretEnCours || !instance.actif('routines')) return; try { const b = runner.recupererTours(); if (b.orphelins) console.log(`Tours interrompus : ${b.orphelins} (repris ${b.repris}, signalés ${b.signales})`); } catch (e) { console.error('reprise des tours', e.message); } try { surveillanceMuet.verifier(); } catch (e) { console.error('fil muet', e.message); } };
  setTimeout(recup, 2500);
  // Comptes rendus de fils restés en attente de regroupement au moment du redémarrage (data/relais-en-attente.json).
  if (instance.actif('routines')) setTimeout(() => { try { const r = orchestration.reprendreRelais(); if (r) console.log(`Relais repris après redémarrage : ${r} compte(s) rendu(s)`); } catch (e) { console.error('relais repris', e.message); } }, 3000).unref?.();
  setInterval(recup, 60e3).unref();
  archive.flushPending();
  if (instance.actif('routines')) ordonnanceur.demarrer();
  // Conversations coupées par un redémarrage (dernier message = une demande, sans réponse, depuis moins de 2 h) : on reprend.
  if (!process.env.JACQUARD_TEST_DIR && instance.actif('routines')) setTimeout(() => {
    try {
      const depuis = new Date(Date.now() - 2 * 3600e3).toISOString();
      const coupes = demandesSansTour(db.raw, depuis);
      for (const { id, meta } of coupes) {
        const t = db.getThread(id);
        if (!t || runner.running.has(t.id) || evolutionEnPause({ thread: t })) continue;
        const dernier = db.raw.prepare(`SELECT author FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
        if (t.kind === 'coordinateur' && dernier?.author !== 'proprio') continue;
        // Compteur durable (server/reprise-redemarrage.mjs) : 2 reprises au plus pour une même demande, puis on le dit.
        const ancre = db.raw.prepare(`SELECT id, content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 20`).all(t.id).find(m => !RE_REPRISE.test(String(m.content || '')))?.id || 0;
        // Fil coupé par un arrêt contrôlé (mise en service, redémarrage voulu) : la reprise ne consomme pas le compteur.
        const dernierTour = db.raw.prepare(`SELECT id, cause FROM tours WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
        const controle = dernierTour?.cause === 'arret_controle' && runner.fia.tours.gratuitesChaine(dernierTour.id) <= MAX_REPRISES_GRATUITES;
        const ok = controle ? { ok: true, n: 0 } : reprisesRedemarrage.autoriser(t.id, ancre);
        if (!ok.ok) {
          if (ok.premierRefus) { runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', niveau: 'alerte', texte: ok.erreur || `Pas de nouvelle reprise après redémarrage : déjà ${ok.n} tentatives pour cette demande (relance-la toi-même si besoin)` }); }
          continue;
        }
        runner.logActivity({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: 'Reprise après un redémarrage de Jacquard' });
        // Une demande sans journal conserve le mode de lecture et le canal où elle est née.
        let options = {};
        try { options = JSON.parse(meta || '{}') || {}; }
        catch (e) { console.error('Métadonnées de reprise illisibles', id, e.message); continue; }
        runner.runTurn({ thread: t, sel: options.tour_sel, author: 'jacquard', text: TEXTE_REPRISE,
          modeTour: options.mode_tour, canal: options.canal, sansOutils: options.sans_outils,
          bilan: options.tour_bilan, effort: options.tour_effort, role: options.tour_role })
          .catch(e => runner.emit({ type: 'error', thread_id: t.id, error: e.message }));
      }
      if (coupes.length) console.log(`${coupes.length} conversation(s) reprise(s) après redémarrage`);
    } catch (e) { console.error('reprise des conversations', e.message); }
  }, 4000);
});
