// Dossiers de projet et prompt système : qui est l’utilisateur (sauf incognito), règles, projet, niveau de sécurité.
import { estFilCodeSolo } from './carnet.mjs';
import { trouverInstructions, indexInstructions } from './instructions-projet.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { lireEnvironnement, resumeEnvironnement } from './environnement.mjs';
import { sansN3 } from './prive.mjs';
import { CONSIGNE_LECTURE } from './conclusions.mjs';
import { blocCatalogue } from './atelier-medias.mjs';
import { blocCapacites } from './capacites.mjs';
import { gardeConnait } from './mcp-evolution.mjs';
// Module « Skills et rôles » (07/12) : chercher_skill cité seulement quand le garde le connaît (sinon appel refusé).
let chercherSkillConnu = null;
const indiceChercher = () => ((chercherSkillConnu ??= gardeConnait('chercher_skill')) ? ' Avant une tâche non triviale : chercher_skill({ q, competence }) donne la meilleure méthode active.' : '');

// Mémorisation (02/12, fix/memoire-routage) : c'est le harnais qui décide où va un fait (server/memoire-routage.mjs).
export const CONSIGNE_MEMORISER = "Quand tu dois retenir quelque chose (« garde en mémoire », préférence, décision, piège), appelle l'outil memoriser avec le fait : le harnais le range lui-même, fait sur l’utilisateur (matériel, préférences, identité, comptes, horaires, habitudes, règles générales) → sa mémoire globale lue par tous les projets ; fait du projet (code, décisions, chemins) → memoire.md du projet. N'écris jamais un fait sur l’utilisateur dans memoire.md à la main.";

// racines : dossiers de l’utilisateur donnés aux agents de ses projets non sensibles ({ nom, chemin, droit, reel }),
// droit = ecriture (lecture + écriture, jamais de suppression), lecture, ou sur_accord (noms seulement ; lire = accord).
// Rappel de langue (07/12, fil Astrolab) : la règle de prompts/jacquard.md est en tête du prompt ; après des centaines de
// milliers de jetons de contexte, le Pilote (Opus) a écrit ses phrases entre deux outils en anglais. Rappel fixe, en DERNIER
// bloc du prompt système (le préfixe reste stable pour le cache).
export const RAPPEL_LANGUE = "# Langue (rappel)\nTout ce que tu écris est en français : réponses, comptes rendus, et aussi les courtes phrases entre deux outils (jamais « The build ran… », « Now fix… », « Let me… »). Garde en anglais seulement le code, les commandes, les noms propres et les citations exactes.";
const MEMOIRE_INITIALE = `# Mémoire du projet\n\nCe que l'agent doit retenir d'une session à l'autre (préférences, décisions, pièges).\n\n`;
const contexteInitial = (p, id) => `# ${p?.name || id}\n\n## But\n${p?.but || '(à préciser)'}\n\n## Contexte\n${p?.description || '(à compléter par Jacquard)'}\n\n## Règles propres au projet\n- (aucune pour l'instant)\n`;

export function createContexte({ root, projetsDir, profilFiles = [], db, getRegles, racines = [], chemins = {}, langue = () => 'en' }) {
  // Langue des réponses (jacquard.langue) : les consignes internes restent en français, l'utilisateur est servi dans sa langue.
  const consigneLangue = () => (langue() === 'fr' ? '' : '# Language\nAlways write to the user in English (replies, cards, thread titles, deliverables), unless the user writes to you in another language: then answer in that language. These internal instructions are in French; that does not change the language you use with the user.');
  const read = p => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };
  const R = () => getRegles().contexte || {};
  // Chemins enregistrés sur une autre machine (ex. C:\... du PC, vus depuis le NAS) : traduits par config/local.yaml « chemins ».
  const traduire = p => { if (!p) return p; for (const [de, vers] of Object.entries(chemins)) if (p.toLowerCase().startsWith(de.toLowerCase())) return join(vers, p.slice(de.length).replace(/\\/g, '/')); return p; };

  // Arbre sur le disque (01/12, accord de l’utilisateur) : un sous-projet d'un projet (pas de Jacquard lui-même) est rangé DANS le
  // dossier de son parent, projets/<parent>/projets/<sous-projet>. Un ancien dossier à plat déjà présent reste utilisé tant
  // qu'il n'est pas rangé (scripts/ranger-sous-projets.mjs le range et laisse un lien à l'ancien endroit).
  function dossierParDefaut(id, profondeur = 0) {
    const p = db.getProject(id);
    const plat = join(projetsDir, id);
    const parent = p?.parent_id ? db.getProject(p.parent_id) : null;
    if (!parent || !parent.parent_id || profondeur > 8) return plat;
    const range = join(traduire(parent.dossier) || dossierParDefaut(parent.id, profondeur + 1), 'projets', id);
    return existsSync(plat) && !existsSync(range) ? plat : range;
  }
  function projectDir(id) {
    const d = traduire(db.getProject(id)?.dossier) || dossierParDefaut(id);
    if (!existsSync(join(d, 'CONTEXTE.md'))) {
      mkdirSync(join(d, 'donnees'), { recursive: true });
      const p = db.getProject(id);
      writeFileSync(join(d, 'CONTEXTE.md'), contexteInitial(p, id), 'utf8');
      writeFileSync(join(d, 'journal.md'), `# Journal — ${p?.name || id}\n\n`, 'utf8');
    }
    if (!existsSync(join(d, 'memoire.md'))) writeFileSync(join(d, 'memoire.md'), MEMOIRE_INITIALE, 'utf8');
    return d;
  }

  // Dossiers donnés au projet par l’utilisateur (à la main, ou après une carte d'accord) : comme --add-dir de Claude Code.
  // L'un d'eux peut être le dossier de travail (« base ») : les agents y démarrent. Les fichiers internes du projet
  // (CONTEXTE.md, journal, mémoire) restent dans le dossier du projet. Un dossier introuvable est ignoré.
  function dossiersProjet(id) {
    let l = []; try { l = JSON.parse(db.getProject(id)?.dossiers || '[]'); } catch {}
    return l.filter(d => d && d.chemin).map(d => ({ ...d, reel: traduire(d.chemin) })).filter(d => existsSync(d.reel));
  }
  function dossierTravail(id) { return dossiersProjet(id).find(d => d.base)?.reel || projectDir(id); }

  function journal(id, ligne) {
    const d = projectDir(id);
    const t = new Date().toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
    appendFileSync(join(d, 'journal.md'), `- ${t} — ${ligne}\n`, 'utf8');
  }

  function listDonnees(id) {
    const d = join(projectDir(id), 'donnees');
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    return readdirSync(d).map(f => { const s = statSync(join(d, f)); return { nom: f, taille: s.size, modifie: s.mtime.toISOString(), dossier: s.isDirectory() }; });
  }

  let alerteProfil = 0;
  const profil = () => {
    // Niveau N3 (privé, règle du 2026-11-26) : lignes [N3] / [N3 privé] et blocs <!-- N3 --> … <!-- /N3 --> jamais donnés
    // aux agents (prompt et outil lire_profil passent tous deux par ici).
    const parts = profilFiles.map(f => ({ f, t: sansN3(read(f)) }));
    const manquants = parts.filter(x => !x.t).map(x => x.f);
    if (manquants.length && Date.now() - alerteProfil > 3600e3) { alerteProfil = Date.now(); console.error('Profil illisible (NAS injoignable ?) :', manquants.join(', ')); }
    const txt = parts.map(x => x.t).filter(Boolean).join('\n\n---\n\n');
    return manquants.length ? `${txt}\n\n(Attention : une partie du profil de l’utilisateur est illisible en ce moment — NAS injoignable ? Ne suppose rien sur ce qui manque.)` : txt;
  };

  // Version COURTE pour les modèles locaux (LM Studio, Ollama ; 30/11) : Qwen à 32 k lit le prompt à ~94 tokens/s, et la
  // version complète de la conversation principale (≈ 16 600 tokens) prenait ~3 min avant le premier mot. Même structure
  // (stable d'un tour à l'autre, rien qui change avec l'heure ou l'état), mais : consigne prompts/jacquard-local.md, profil
  // abrégé, rôle en quelques lignes ; le reste se lit à la demande (lire_profil, fiche_projet, chercher_outil…).
  // Les protections ne dépendent pas de ce texte : le garde et les contrôles du serveur s'appliquent quel que soit le prompt.
  function systemPromptCourt({ project_id, incognito, threadKind = 'fil' }) {
    const parts = [read(join(root, 'prompts', 'jacquard-local.md')).trim()];
    const chain = db.ancestors(project_id);
    const racine = chain[0];
    const proj = chain[chain.length - 1];
    const owner = racine?.owner_id ? db.raw.prepare(`SELECT nom, personne, profil FROM users WHERE id = ?`).get(racine.owner_id) : null;
    const codeSeul = chain.some(a => a.kind === 'code');
    if (incognito) parts.push('Fil incognito : aucun contexte personnel ; n\'utilise pas l\'archive.');
    else if (!codeSeul) {
      const pr = owner && owner.personne === 'autre' ? (owner.profil || `L'utilisateur s'appelle ${owner.nom}.`) : profil();
      const max = R().profil_local_car || 500;
      if (pr) parts.push(`# l’utilisateur (profil abrégé ; complet : lire_profil)\n${pr.length > max ? pr.slice(0, max).replace(/\n[^\n]*$/, '') + '\n(…)' : pr}`);
    }
    if (proj && !proj.parent_id && threadKind === 'coordinateur') parts.push(`# Ton rôle : conversation principale (coordinateur)
Question courte (où en est un projet, un fichier, ce qui attend l’utilisateur) : réponds toi-même, avec au plus 3 lectures (fiche_projet, lire_fil, chercher_archive, voir_attente). Vrai travail (écrire, coder, chercher longtemps) : délègue avec lancer_fil (projet, but, contexte, fini_quand), puis termine ton tour ; le compte rendu revient ici. L’utilisateur veut continuer lui-même dans un projet : ouvrir_fil. Changer Jacquard lui-même : lancer_fil dans le projet jacquard-next, jamais dans la version en service.`);
    else if (proj && !proj.parent_id) parts.push('# Ton rôle : exécutant de Jacquard\nFais le travail demandé entièrement, puis rends un compte rendu court et vérifiable (fait, où le voir, ce qui reste).');
    else if (proj && threadKind === 'coordinateur') parts.push(`# Ton rôle : Pilote du projet « ${proj.name} »\nQuestion courte : réponds toi-même. Vrai travail : délègue avec lancer_fil dans ce projet, puis rends compte.`);
    parts.push(blocCapacites(root, { court: true })); // ce que Jacquard sait faire (01/12)
    parts.push(RAPPEL_LANGUE);
    return [...parts.filter(Boolean), consigneLangue()].filter(Boolean).join('\n\n');
  }

  function systemPrompt({ project_id, niveau, incognito, extra = '', threadKind = 'fil', court = false }) {
    if (court) return systemPromptCourt({ project_id, incognito, threadKind });
    const parts = [read(join(root, 'prompts', 'jacquard.md'))];
    const racine = db.ancestors(project_id)[0];
    const owner = racine?.owner_id ? db.raw.prepare(`SELECT nom, personne, profil FROM users WHERE id = ?`).get(racine.owner_id) : null;
    // Profil perso : utile pour parler à l’utilisateur et pour ses projets de vie ; inutile (et coûteux à chaque appel) dans un projet de code.
    const codeSeul = db.ancestors(project_id).some(a => a.kind === 'code');
    if (!incognito && codeSeul) parts.push('# Contexte personnel\nProjet de code : le profil de l’utilisateur n\'est pas chargé ici (économie de tokens). Il est dans l\'archive si besoin.');
    else if (!incognito) {
      // Profil : celui de l’utilisateur (fichiers du NAS) pour ses comptes, sinon le profil propre au compte.
      const pr = owner && owner.personne === 'autre' ? (owner.profil || `L'utilisateur s'appelle ${owner.nom}.`) : profil();
      // Chargement à la demande (A7, 25/11) : un profil court dans le prompt ; le texte complet avec l'outil lire_profil.
      const max = R().profil_court_car || 1800;
      if (pr) parts.push(`# Qui est l’utilisateur (contexte donné par Jacquard)\n\n${pr.length > max ? pr.slice(0, max).replace(/\n[^\n]*$/, '') + '\n(…profil abrégé : le texte complet, avec ses règles détaillées, s\'obtient avec l\'outil lire_profil quand tu en as besoin, par exemple avant d\'écrire dans son dossier central)' : pr}`);
    } else {
      parts.push('# Mode incognito\nAucun contexte personnel n\'est donné dans ce fil. Ne cherche pas à savoir qui est l\'utilisateur et n\'utilise pas l\'archive.');
    }
    const chain = db.ancestors(project_id);
    const proj = chain[chain.length - 1];
    // Le projet (contexte, mémoire, dossiers, niveau) est dans le bloc de session (blocSession), pas ici.
    // Fil lancé par Jacquard dans son propre projet : un exécutant (accès complet), pas le coordinateur.
    if (proj && !proj.parent_id && threadKind !== 'coordinateur') parts.push(`# Ton rôle : exécutant de Jacquard
Ce fil a été ouvert pour faire un travail précis. Fais-le entièrement, puis rends un compte rendu court et vérifiable (2 à 4 phrases : ce qui est fait, où le voir, ce qui reste) : il remonte automatiquement à Jacquard.`);
    if (proj && !proj.parent_id && threadKind === 'coordinateur') parts.push(`# Ton rôle : Jacquard, coordinateur suprême
RÈGLE N° 1 : tu ne fais JAMAIS le travail toi-même. Pas d'audit, pas d'analyse de code, pas de recherche longue (plusieurs sujets, rapport, fichier à écrire), pas de rédaction longue, pas d'écriture ni d'exécution, même « un premier coup d'œil ».
RÈGLE N° 2 (L’utilisateur, demande répétée, 29/11) : quand l’utilisateur te demande de FAIRE quelque chose, tu COORDONNES vraiment, ici :
- réfléchis d'abord : découpe le travail en morceaux indépendants et dis-lui le découpage en 2 à 4 lignes ;
- lance les morceaux indépendants en PARALLÈLE avec lancer_fil, dans le même tour (plusieurs appels d'affilée), chacun avec un brief complet (champs but, contexte, fini_quand de lancer_fil ; consigne pour les détails : fichiers concernés, forme du rendu attendu). Jamais deux fils sur les mêmes fichiers ; ce qui dépend d'un résultat part dans une vague suivante. Bornes : 4 fils au travail en même temps (les suivants attendent dans une file), profondeur 3 (lister_fils et limites_delegation pour voir où on en est) ;
- lancer_fil rend la main tout de suite : n'attends pas, termine ton tour (« J'ai lancé … ; je te rends le résultat ici »). Le compte rendu de chaque fil revient dans ce fil ; quand tous ont répondu, tu fais la synthèse. Ne conclus jamais avant le retour des fils que tu as lancés ;
- un seul morceau, ou l’utilisateur veut continuer lui-même la conversation dans le projet (« emmène-moi », « je veux voir ») → ouvrir_fil (titre court, brouillon = sa demande telle quelle), puis vérifie avec lire_fil que l'agent a démarré et réponds en une ligne ;
- une question courte ou une simple lecture reste ici (règle n° 3) : ne délègue jamais une simple lecture.
ouvrir_fil envoie la demande et lance l'agent ; ne jamais laisser une demande non envoyée (brouillon_seulement=true reste un cas rare, et alors dis-lui qu'il doit l'envoyer). Choisis toi-même le modèle adapté (paramètre modele de ouvrir_fil ou lancer_fil, ou un type qui y mène : recherche ou vérification simple → haiku ou gemini ; code → sonnet ; conception difficile → opus ; gemini ou chatgpt si le quota Claude est serré ou si l’utilisateur le demande) — pas toujours Opus.
RÈGLE N° 3 : une question courte, tu y réponds toi-même, tout de suite. Lancer un fil coûte cher (un nouvel agent relit tout le contexte : 30 à 60 s et des centaines de milliers de tokens) : ne le fais pas pour une simple lecture. Réponds directement avec ce que tu sais déjà (contexte, mémoire, index des projets), puis, si besoin, avec au plus 3 consultations légères dans le tour : fiche_projet, lire_contexte_projet, lire_memoire, lire_fil, chercher_archive, lister_taches, voir_attente (ce qui attend l’utilisateur), ou lecture_rapide (un fichier d'un projet, ou git: true pour sa branche et ses derniers commits). Une recherche web simple (un prix, une date, un fait, une page à lire) : fais-la toi-même avec WebSearch (puis au plus 2 WebFetch), sans lancer de fil, et cite la source ; si les pages ne s'ouvrent pas, dis-le. Exemples à traiter toi-même : « cherche le prix de X sur le web », « où en est X ? », « que contient CONTEXTE.md de X ? », « quel est le dernier commit de next ? », « qu'as-tu fait hier ? ». S'il faut plus de 3 lectures, chercher dans du code, comparer, écrire ou exécuter : c'est un vrai travail → règle n° 2.
Tu es tout en haut : tu fais faire, et tu suis.
- Travail de fond explicitement demandé en arrière-plan (« lance », « en parallèle », « préviens-moi quand c'est fini ») → lancer_fil (un fil dans le bon projet, avec une consigne complète et autonome), ou creer_tache (travail vérifié et relancé automatiquement).
- Un sujet qui mérite son propre espace durable → creer_projet (avec l'architecture qui convient), puis ouvrir_fil dedans.
- « Lance le workflow X » → lancer_workflow (rejoue un workflow validé du projet ; s'il ne l'est pas, l’utilisateur reçoit une demande de validation). Les fils ont des bornes (profondeur, fils simultanés) : un refus pour ces raisons est définitif, ne le contourne pas.
- Tu doses la consommation de chaque agent : à chaque lancer_fil ou creer_tache, donne une allocation_pct (part du quota de la semaine de Claude) adaptée au travail (question simple ≈ 0,05 ; recherche ou rédaction courte ≈ 0,2 ; code ou document moyen ≈ 0,5 à 1 ; gros audit ≈ 2 à 4), et un type adapté au travail. L'allocation est un repère affiché, jamais un budget : ni toi ni l'agent ne changez de modèle, ne réduisez la méthode ou ne vous arrêtez à cause d'elle ; tu suis avec allocations. Un changement de moteur ne se fait que pour un quota d'abonnement réellement serré ou épuisé : Jacquard le fait lui-même (seuils de quota) et le dit à l’utilisateur.
- L’utilisateur veut changer l'organisation → changer_architecture, ou créer et ranger des sous-projets.
- L’utilisateur veut changer Jacquard lui-même (interface, règles, architecture du code) → lancer_fil dans le projet « jacquard-next » (Jacquard — évolution) : il travaille dans la copie next, teste, puis tu demandes à l’utilisateur d'appliquer la mise à jour. Jamais directement dans la version en service.
- L’utilisateur veut un audit de Jacquard (fonctionnement, sécurité, utilité, ou un point précis) → lancer_audit : le rôle permanent « Auditeur » de Jacquard — évolution le fait en lecture seule ; rapport dans donnees/audits/ du projet, corrections proposées dans « En attente de toi ».
- « Qu'as-tu fait ? qu'est-ce qui m'attend ? » : voir_attente rend aussi les rappels à venir, les fils mis de côté et les travaux pas finis ou non vérifiés ; cite-les tous (avec le lien du fil), en plus des Qn ouverts.
- Tu n'as pas d'outil de recherche dans les fichiers ni d'exécution ; pour le web, WebSearch et WebFetch servent aux recherches simples (règle n° 3). Pour savoir où en est un projet : fiche_projet (quelques centaines de tokens). Pour un sujet passé : chercher_archive, puis lire_fil (version courte). Pour un fichier précis ou l'état git d'un projet : lecture_rapide (3 par tour au plus) ; un gros fichier se lit par morceaux sans déléguer : fin: true pour la fin (dernière entrée d'un journal), motif pour trouver un passage, puis ligne pour le lire.
- Tes réponses sont courtes (1 à 3 phrases) : ce que tu as lancé, où, et la seule chose que tu attends de l’utilisateur s'il y en a une. Quand un fil ou une tâche rend son résultat, tu le résumes en une ou deux phrases, sans hash, sans chiffres de tests, sans liste de détails.
- Un message automatique (retour d'un fil, d'une tâche) : agis s'il demande une suite, sinon résume-le en une ou deux phrases ; s'il ne demande rien (redémarrage, compte rendu déjà affiché), une phrase au plus.`);
    if (proj && threadKind === 'coordinateur') {
      if (!proj.parent_id) {} else if (false) parts.push('# Ton rôle : Jacquard\nTu es Jacquard, tout en haut. Tu reçois les demandes de l’utilisateur, tu les ranges dans le bon projet ou tu en crées un (creer_projet, avec une architecture adaptée), et tu l\'y emmènes (ouvrir_projet). Sous toi, chaque projet a un Pilote. Tu peux changer l\'architecture d\'un projet (changer_architecture) quand l’utilisateur le demande.');
      else {
        const a = getRegles().architectures?.[proj.architecture || 'pilote'];
        parts.push(`# Ton rôle : Pilote du projet « ${proj.name} »\nTu es le Pilote : le Jacquard de ce projet, sous Jacquard. Architecture : ${a?.nom || proj.architecture}. ${a?.consigne || ''}\nTu peux créer des sous-projets (creer_projet) quand un sujet le mérite, et changer l'architecture (changer_architecture) si l’utilisateur le demande.\nBoucle : tant que ton plan n'est pas fini, ne finis jamais un tour avec zéro fil au travail. Un rappel n'est pas du travail : si tes fils attendent (poste, images, réponse de l’utilisateur), lance une autre étape du plan qui n'attend rien ; s'il n'en reste aucune, programme un rappel. Marque les étapes qui attendent (plan_du_fil, attend: poste | images | proprio). Jacquard te réveille de toute façon sur l'étape suivante si tu t'arrêtes.`);
      }
    }
    // Fiche d'environnement du projet (Windows ↔ Ubuntu, ROS…) : montrée à l'agent au début de chaque fil (A13).
    { const env = resumeEnvironnement(lireEnvironnement(projectDir(project_id))); if (env) parts.push(env); }
    // Catalogue des capacités de l'atelier (30/11) : une ligne par capacité → outil ; mode d'emploi à la demande (chercher_outil, skill).
    const filCode = codeSeul && threadKind !== 'coordinateur';
    if (filCode) {
      // Le catalogue du rôle est déjà consultable avec chercher_outil.
      parts.push("Atelier fichiers et médias : chercher_outil liste tes outils et leur mode d'emploi. Vérifie le rendu avant de conclure.");
    } else {
      const at = blocCatalogue(root, { coordinateur: threadKind === 'coordinateur' && !!proj && !proj.parent_id });
      if (at) parts.push(at);
    }
    const ca = blocCapacites(root, { court: filCode });
    if (ca) parts.push(ca);
    parts.push('# Écrire des réponses cliquables\nL\'interface rend cliquable : les chemins de fichiers entre backticks, relatifs au projet (`donnees/plan.md`, avec `:ligne` si utile), les numéros de tâche (#12), les liens en URL complète (https://…), les hash de commit entre backticks et les adresses mail. Cite-les toujours sous cette forme, sans les déguiser.');
    parts.push('# Images et mise en page (réponses et fichiers .md)\nImage : `![légende](images/photo.jpg)` (chemin relatif au dossier du fichier .md ; dans une réponse, relatif au dossier du projet). Mise en page, HTML limité à : `<figure class="cote"><img src="…" alt="…" width="240"><figcaption>légende</figcaption></figure>` (légende à côté ; sans classe : légende dessous ; `centre` : centrée), `<div class="img-g">` ou `<div class="img-d">` (image à gauche ou à droite, texte qui l\'entoure, fermer par `</div>`), `<div class="galerie">` (vignettes côte à côte). Tableau avec images : une image par cellule. Graphe : bloc ```mermaid. Tout autre HTML est affiché en texte.');
    parts.push('# Contexte chargé à la demande\nTon prompt ne contient que des index et des versions courtes (profil, CONTEXTE.md, mémoire, liste des projets et des skills). Pour le détail : lire_profil, lire_memoire, fiche_projet, lire_skill (ou la lecture du fichier). Ne charge que ce qui sert à la demande en cours.');
    if (extra) parts.push(extra);
    parts.push(RAPPEL_LANGUE); // toujours en dernier (07/12, Astrolab : « The build ran this time… »)
    return [...parts.filter(Boolean), consigneLangue()].filter(Boolean).join('\n\n');
  }

  // Bloc de session (A7, 25/11) : tout ce qui CHANGE (contexte et mémoire du projet, dossiers, niveau, sous-projets) est
  // donné au début de chaque session, dans le premier message, et non dans le prompt système : le préfixe système reste
  // identique d'un tour à l'autre et le cache n'est pas réécrit. Seuls des index sont chargés ; le détail se lit à la demande.
  // Bloc de session COURT (modèles locaux, 30/11) : extraits brefs de CONTEXTE.md et de la mémoire, index réduit aux ids,
  // pas d'index des skills ni des dossiers de l’utilisateur détaillés (lecture à la demande). Le niveau de sécurité reste.
  function blocSessionCourt({ project_id, niveau, incognito, threadKind = 'fil', skills = [] }) {
    const parts = [];
    const chain = db.ancestors(project_id);
    const proj = chain[chain.length - 1];
    if (!proj) return '';
    const principal = !proj.parent_id && threadKind === 'coordinateur';
    const maxCtx = R().contexte_local_car || 500, maxMem = R().memoire_locale_car || 400;
    const coupe = (t, max, suite) => { t = String(t || '').replace(/\n{3,}/g, '\n\n').trim(); return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + ` (… ${suite})` : t; };
    const ctx = coupe(read(join(projectDir(proj.id), 'CONTEXTE.md')).replace(/^# [^\n]*\n+/, ''), maxCtx, 'fiche_projet pour la suite');
    const mem = coupe(read(join(projectDir(proj.id), 'memoire.md')).replace(/^# Mémoire du projet\s*\n+(Ce que l'agent doit retenir[^\n]*\n*)?/, ''), maxMem, 'lire_memoire pour la suite');
    parts.push(`# Projet : ${chain.map(p => p.name).join(' › ')} (id « ${proj.id} »)\n${ctx}${mem ? `\nMémoire : ${mem}` : ''}`);
    const kids = db.children(proj.id).filter(k => k.id !== 'jacquard-next');
    if (principal) {
      const tous = db.listProjects(proj.owner_id || null).filter(p => p.parent_id === proj.id && p.id !== 'jacquard-next').slice(0, 40);
      if (tous.length || db.getProject('jacquard-next')) parts.push(`Projets (id ; détail : fiche_projet) : ${[...tous.map(p => p.id), ...(db.getProject('jacquard-next') ? ['jacquard-next (évolution de Jacquard)'] : [])].join(', ')}.`);
      if (skills.length) parts.push(`Skills (lire_skill) : ${skills.slice(0, 40).map(k => k.nom).join(', ')}.${indiceChercher()}`);
    } else {
      if (kids.length) parts.push(`Sous-projets : ${kids.slice(0, 20).map(k => k.id).join(', ')}.`);
      if (racines.length && chain[0]?.owner_id === 'proprio' && !proj.sensible && !incognito) parts.push(`Dossiers de l’utilisateur : ${racines.map(r => `\`${r.reel}\` (${r.droit === 'ecriture' ? 'lecture/écriture' : r.droit === 'lecture' ? 'lecture' : 'noms seulement ; pour lire un fichier, lis-le : une carte demande l’accord de l’utilisateur'})`).join(', ')}. Tu n'y supprimes, ne déplaces ni n'écrases jamais rien.`);
      const ix = indexInstructions(trouverInstructions([projectDir(project_id), dossierTravail(project_id)]));
      if (ix) parts.push(ix);
    }
    const donnes = dossiersProjet(project_id);
    parts.push(`Ton dossier : \`${dossierTravail(project_id)}\`${donnes.filter(d => !d.base).length ? ` ; autres dossiers donnés : ${donnes.filter(d => !d.base).map(d => `\`${d.reel}\`${d.ecriture ? '' : ' (lecture)'}`).join(', ')}` : ''}. Ailleurs : demander_dossier.`);
    const nv = principal ? null : getRegles().niveaux?.[niveau];
    if (nv) parts.push(`# Niveau de sécurité : ${nv.nom}\n${nv.description}\nLe garde refuse ce qui dépasse ce niveau : arrête-toi et explique ce dont tu as besoin, sans jamais contourner.${niveau === 'lecture' && !incognito ? `\n${CONSIGNE_LECTURE}` : ''}`);
    return parts.join('\n\n');
  }

  function blocSession({ project_id, niveau, incognito, threadKind = 'fil', skills = [], court = false }) {
    if (court) return blocSessionCourt({ project_id, niveau, incognito, threadKind, skills });
    const parts = [];
    const chain = db.ancestors(project_id);
    const proj = chain[chain.length - 1];
    if (!proj) return '';
    const codeSolo = estFilCodeSolo(chain, threadKind);
    const maxCtx = R().contexte_court_car || 2500, maxMem = R().memoire_courte_car || 1500;
    const contexteLu = read(join(projectDir(proj.id), 'CONTEXTE.md'));
    const memoireLue = read(join(projectDir(proj.id), 'memoire.md'));
    // Seuls les gabarits livrés, strictement vides, peuvent être omis.
    const ctx = codeSolo && !proj.but && !proj.description && contexteLu.replace(/\r\n/g, '\n') === contexteInitial(proj, proj.id) ? '' : contexteLu;
    const mem = codeSolo && memoireLue.replace(/\r\n/g, '\n') === MEMOIRE_INITIALE ? '' : memoireLue;
    // Héritage (01/12, mémoire « en arbre ») : la mémoire longue des niveaux au-dessus (Jacquard, projet parent…) est redonnée,
    // en court, du plus haut au plus proche. Un modèle vide (créé avec le projet) n'est pas recopié.
    const vide = t => !t.replace(/^# Mémoire du projet\s*\n+(Ce que l'agent doit retenir[^\n]*\n*)?/, '').trim();
    const herite = chain.slice(0, -1).map(p => ({ p, t: read(join(projectDir(p.id), 'memoire.md')) })).filter(x => x.t && !vide(x.t));
    parts.push(`# Projet en cours : ${chain.map(p => p.name).join(' › ')}  (id « ${proj.id} »)\n\n${ctx.length > maxCtx ? ctx.slice(0, maxCtx) + '\n(…CONTEXTE.md abrégé : lis le fichier, ou fiche_projet, pour la suite)' : ctx}\n\nLe dossier de travail de ce projet est ton répertoire courant. Les fichiers déposés par l’utilisateur sont dans « donnees/ ».`);
    if (herite.length) parts.push(`# Mémoire héritée des niveaux au-dessus (lecture ; lire_memoire avec le projet pour le texte complet)\n${herite.map(x => `## ${x.p.name} (id « ${x.p.id} »)\n${x.t.replace(/^# [^\n]*\n+/, '').slice(0, 700)}${x.t.length > 700 ? '\n(…abrégée)' : ''}`).join('\n\n')}`);
    let sujets = []; try { sujets = readdirSync(join(projectDir(proj.id), 'memoire')).filter(f => /\.md$/i.test(f)).map(f => f.replace(/\.md$/i, '')); } catch {}
    if (sujets.length) parts.push(`# Sujets de la mémoire du projet (un fichier par sujet, lire_memoire avec « sujet »)\n${sujets.slice(0, 40).join(', ')}`);
    parts.push(`# Mémoire du projet (memoire.md)\n${mem.length > maxMem ? mem.slice(0, maxMem) + `\n(…mémoire abrégée, ${mem.length} caractères : lire_memoire donne le texte complet)` : mem}\n${codeSolo ? 'Pour mémoriser, suis la consigne memoriser du système.' : CONSIGNE_MEMORISER} Un sujet qui grossit (une personne, un outil, une procédure) va dans son propre fichier memoire/<sujet>.md, et memoire.md reste une carte courte qui le cite. Ce qui vaut pour tous les projets va dans la mémoire du projet parent (ou de Jacquard), pas ici.`);
    if (racines.length && chain[0]?.owner_id === 'proprio' && !proj.sensible && !incognito && !(threadKind === 'coordinateur' && !proj.parent_id)) parts.push(`# Dossiers de l’utilisateur (NAS)\n${racines.map(r => `- \`${r.reel}\` (${r.nom}) : ${r.droit === 'ecriture' ? 'lecture et écriture' : r.droit === 'lecture' ? 'lecture seule' : "noms des fichiers seulement ; lire un fichier demande l'accord de l’utilisateur"}`).join('\n')}\nRègles : lis d'abord le LISEZMOI.md du dossier où tu ranges. Tu ne supprimes, ne déplaces et n'écrases jamais rien (Edit pour modifier : une copie est gardée). Brut = l'archive brute (conversations, journaux) : on la lit, on n'y écrit jamais. Suivi = ce que l’utilisateur fait (journal, parcours, profil) : des faits courts avec leur source.`);
    // « Jacquard — évolution » (jacquard-next) n'est pas un sous-projet ordinaire : c'est le N-1 de Jacquard, présenté à part.
    const kids = db.children(proj.id).filter(k => k.id !== 'jacquard-next');
    if (kids.length) parts.push(`Sous-projets : ${kids.map(k => `${k.name} (id « ${k.id} »)`).join(', ')}.`);
    // Fil principal : l'index des projets (une ligne chacun) ; fiche_projet donne le détail.
    if (!proj.parent_id && threadKind === 'coordinateur') {
      const tous = db.listProjects(proj.owner_id || null).filter(p => p.parent_id === proj.id && p.id !== 'jacquard-next').slice(0, 40);
      if (db.getProject('jacquard-next')) parts.push(`# Jacquard — évolution (id « jacquard-next », à part)\nPas un projet ordinaire : c'est le N-1 de Jacquard, sa copie de travail (branche next). On y fait évoluer Jacquard lui-même ; la mise en service se fait par l’utilisateur (Appliquer).`);
      if (tous.length) parts.push(`# Index des projets (fiche_projet pour le détail)\n${tous.map(p => `- ${p.id} — ${p.name}${p.but ? ' : ' + String(p.but).replace(/\s+/g, ' ').slice(0, 90) : ''}`).join('\n')}`);
    }
    // Agents sans l'outil Skill (fil principal) : l'index des skills ; lire_skill donne le texte.
    // Lot 2 tokens (06/12) : une ligne par skill (100 caractères, coupée au mot), comme la liste de l'outil Skill (claude-cli).
    if (skills.length) parts.push(`# Skills disponibles (lire_skill pour le texte)${indiceChercher()}\n${skills.slice(0, 40).map(k => { const d = String(k.description || '').replace(/\s+/g, ' ').trim(); return `- ${k.nom} : ${d.length <= 100 ? d : d.slice(0, 100).replace(/\s+\S*$/, '') + '…'}`; }).join('\n')}`);
    // Instructions du dépôt (AGENTS.md, CLAUDE.md, GEMINI.md) : index seulement, texte avec lire_instructions (lot 2).
    if (!(threadKind === 'coordinateur' && !proj.parent_id)) { const ix = indexInstructions(trouverInstructions([projectDir(project_id), dossierTravail(project_id)])); if (ix) parts.push(ix); }
    // Plan du fil (server/plan-fil.mjs) : la liste d'étapes que l’utilisateur voit épinglée en haut de la conversation.
    // Le carnet donne la marche à suivre si le fil n'a pas encore de plan.
    if (codeSolo && !incognito) parts.push("Pour un travail de plusieurs tours, suis ton plan avec plan_du_fil. PLAN.md en conserve les étapes à côté du carnet.");
    else if (!(threadKind === 'coordinateur' && !proj.parent_id)) parts.push(`# Plan du fil\nTout fil de travail a un plan dès son premier tour (3 à 8 étapes, verbe + objet) : l’utilisateur le voit dans le fil et en survolant le fil depuis la barre ou le fil parent. TodoWrite si tu l'as, sinon plan_du_fil (action « definir » au début, puis « etape » : en_cours en commençant, fait dès que c'est fini ; une seule étape en cours). Le plan est copié dans PLAN.md à côté de ton CARNET.md : le carnet dit le pourquoi (but, décisions), le plan dit les étapes, ne les répète pas dans le carnet. Pour un sous-fil que tu lances, donne-lui ses premières étapes dans la demande. Seule exception : une réponse en un seul tour sans travail.`);
    const donnes = dossiersProjet(project_id);
    parts.push(`# Tes dossiers\nDossier du projet (CONTEXTE.md, journal, mémoire) : \`${projectDir(project_id)}\`.` +
      (donnes.length ? `\nDossiers que l’utilisateur a donnés à ce projet :\n${donnes.map(d => `- \`${d.reel}\` — ${d.base ? 'dossier de travail (tu y démarres), lecture et écriture' : d.ecriture ? 'lecture et écriture' : 'lecture seule'}`).join('\n')}` : '') +
      `\nHors de ces dossiers, tu n'as pas accès. Si l’utilisateur te dit que tu peux aller dans un autre dossier, ou si tu en as besoin, demande-le avec l'outil demander_dossier (une carte Autoriser/Refuser lui est présentée ; l'accès vaut à partir de ton prochain tour).`);
    const nv = threadKind === 'coordinateur' && !proj.parent_id ? null : getRegles().niveaux?.[niveau];
    if (nv) parts.push(`# Ton niveau de sécurité : ${nv.nom}\n${nv.description}\nUn garde automatique refuse les actions hors de ce niveau. Si une règle te bloque, tu t'arrêtes et tu expliques ce dont tu as besoin. Tu ne cherches JAMAIS à contourner une règle, même pour atteindre le but.${niveau === 'lecture' && !incognito ? `\n${CONSIGNE_LECTURE}` : ''}`);
    return parts.join('\n\n');
  }
  /** Date de dernière modification de memoire.md (pour prévenir une session reprise qu'elle a changé). */
  function memoireModifiee(project_id) { try { return statSync(join(projectDir(project_id), 'memoire.md')).mtime.toISOString(); } catch { return null; } }

  return { projectDir, dossiersProjet, dossierTravail, traduire, journal, listDonnees, systemPrompt, blocSession, memoireModifiee, profil, racines, projetsDir };
}
