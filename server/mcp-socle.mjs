// Socle des outils MCP de Jacquard (29/11) : moins de tokens à chaque appel, sans perdre d'information.
// - Outils fréquents : décrits en entier (avec, pour les plus longs, une version abrégée relue à la main).
// - Outils rares : listés avec une phrase de résumé et un schéma « squelette » (noms, types, énumérations, champs
//   requis ; sans les descriptions des paramètres). Le mode d'emploi complet est rendu à la demande par l'outil
//   chercher_outil (comme la recherche d'outils de Claude Code ou le chargement paresseux de Codex).
// Le texte complet reste dans server/mcp.mjs : il sert à chercher_outil et à la validation des arguments.
// Les noms d'outils ne changent pas (garde, règles, Antigravity : schémas MCP valides et complets en types).
// JACQUARD_OUTILS_COMPLETS=1 : tout décrire en entier (retour à l'ancien comportement).
import { ecrireSortie, dossierSortiesFil, purgerSorties } from './elagage.mjs';

// Outils réellement appelés (appels_api, 25-29/11) et ceux que les prompts citent comme gestes courants : un socle commun,
// plus ceux du rôle (le coordinateur et les fils directs parlent à l’utilisateur ; les fils de travail surtout codent et rendent compte).
export const FREQUENTS = new Set(['demander_a_utilisateur', 'fait_pour_utilisateur', 'lancer_fil', 'lire_fil', 'chercher_archive', 'lister_taches',
  'lire_skill', 'chercher_skill', 'ecrire_a_un_fil', 'etat_chantiers', 'livrer_chantier', 'afficher_fichier', 'executer_code', 'lire_memoire',
  'demander_permission', 'arreter_fil', 'chercher_outil',
  // 30/11 (fiches 21d1afe8a58a, 747c406cf091) : les prompts les citent comme gestes directs ; en différé, l'appel direct
  // répondait « No such tool available ». Ils sont gardés par tous les rôles (roles.mjs TOUJOURS) : toujours listés.
  'signaler_bug_harnais', 'noter_amelioration', 'plan_du_fil',
  // Lot E (30/11) : décider sans attendre (carte avec option recommandée) et attendre sans boucler (réveil par condition),
  // gestes de tout fil de travail, cités par le socle commun (prompts/jacquard.md).
  'proposer_choix', 'programmer_rappel',
  // Bureautique (30/11) : les agents doivent l'utiliser d'office dès qu'un fichier Office, ODF, Google ou PDF est demandé.
  'convertir_document',
  'creer_zip',
  // Guide « ce que je sais faire » (01/12) : cité par la consigne de départ (bloc « Ce que tu sais faire ») ; petit.
  'mes_capacites']);
// Mails et agenda (30/11, fiche 747c406cf091) : le coordinateur les appelait directement (29/11) puis devait passer par
// utiliser_outil ; listés d'office pour qui parle à l’utilisateur.
const PARLE_A_UTILISATEUR = ['voir_attente', 'proposer_choix', 'proposer_envoi', 'programmer_rappel', 'chercher_conversations', 'lecture_rapide', 'fiche_projet', 'chercher_mails', 'lire_mail', 'lire_agenda',
  // Services du NAS (01/12) : questions courantes de l’utilisateur (« cherche dans Paperless », « qu'est-ce qui passe sur Jellyfin »).
  'services_nas'];
export const FREQUENTS_ROLE = {
  coordination: [...PARLE_A_UTILISATEUR, 'ouvrir_fil', 'creer_tache', 'lire_contexte_projet', 'lister_projets', 'ecrire_a_un_projet', 'lister_fils', 'proposer_competence'],
  patron: PARLE_A_UTILISATEUR,
  // lister_fils (fix/orchestration) : ids complets des fils délégués, geste courant de qui coordonne.
  pilote: ['voir_attente', 'proposer_choix', 'creer_tache', 'creer_projet', 'ecrire_a_un_projet', 'lister_fils'],
  pilote_code: ['voir_attente', 'proposer_choix', 'creer_tache', 'creer_projet', 'ecrire_a_un_projet', 'lister_fils'],
  // Auto-amélioration (lot 6) : l'auditeur et Jacquard ont ces deux outils dans leurs consignes ; listés d'office pour eux (sinon
  // ils ne passeraient que par utiliser_outil). Les autres rôles ont noter_amelioration en différé (catalogue de chercher_outil).
  auditeur: ['proposer_competence', 'noter_amelioration'],
};
const frequent = (nom, role) => FREQUENTS.has(nom) || (FREQUENTS_ROLE[role] || []).includes(nom);
// En dessous de cette taille (description + schéma), un outil rare reste décrit en entier : l'abréger ne gagnerait rien.
const PETIT = 300;

const ALLOC = "repère affiché (jamais un plafond), % du quota SEMAINE de Claude : simple 0,05 ; recherche 0,2 ; code ou document 0,5-1 ; gros audit 2-4";
const SEUL = 'le nouveau fil ne voit PAS ta conversation : ';
// Versions abrégées des outils fréquents les plus longs (description, et descriptions de paramètres ; null = retirée).
export const ABREGES = {
  lancer_fil: {
    description: "Lance un fil de travail autonome dans un projet (le tien, un sous-projet ; Jacquard : tout projet de l’utilisateur), avec un brief : but, contexte, fini_quand (obligatoires pour un coordinateur ; consigne = détails en plus). Son compte rendu arrive dans ton fil, plafonné à ~2 000 tokens (le détail : lire_fil). Un coordinateur n'est réveillé à son retour que si tu donnes « suite » ; un fil de travail reprend la main. Plusieurs fils d'affilée = travail en parallèle. Bornes (limites_delegation) : profondeur, fils simultanés (au-delà : file d'attente). Un refus pour profondeur est définitif : fais le travail toi-même ou rends compte. Rend l'id du fil.",
    props: {
      projet: 'id du projet (défaut : le tien)',
      lecture_seule: 'true si le fil ne fait que lire (permet un projet en Lecture)',
      nouveau: 'ancien nom de forcer',
      forcer: 'true : lancer même si un fil actif de ce projet a un titre très proche (sinon ce fil-là est rendu)',
      but: 'le résultat attendu, vérifiable',
      contexte: SEUL + 'décisions, fichiers, contraintes utiles (« aucun » si rien)',
      fini_quand: "critère de fin : comment savoir que c'est fini",
      consigne: 'détails en plus du brief (étapes, fichiers, forme du résultat)',
      type: 'sans modele : recherche → Haiku/Gemini, code → Sonnet, conception → Opus ; autres types : classement_modeles',
      modele: 'alias (claude, opus, sonnet, haiku, gemini, chatgpt, local) ou « fournisseur:modèle » (claude:auto, antigravity:auto…) ; sans : fixé par le type',
      suite: 'ce que TU feras à son retour ; sans suite, son résultat est rangé dans ton fil sans te réveiller',
      allocation_pct: ALLOC,
      allocation_tokens: 'variante : cible en tokens comptés',
      droits: "ce que TU lui donnes (facultatif) : niveau ≤ le tien, outils pris parmi les tiens ; refusé au-delà. Envoi, suppression, secrets : toujours l'accord de l’utilisateur",
      // Allègement du contexte de départ (09/12) : la liste des rôles est dans l'énumération et dans bibliotheque.
      role: 'rôle préconçu (outils, modèle, consigne et compte rendu du rôle ; prioritaire sur type). Détail : bibliotheque',
      skill: 'skill de spécialité (ex. presentation-stylee, images, longs-documents) : sans modele, moteur préféré de la spécialité',
      message_proprio: 'joindre TEL QUEL le dernier message de l’utilisateur (à faire chaque fois que tu transmets sa demande)',
      environnement: 'ferme (ni réseau ni PC) | perso | standard ; jamais plus large que le tien : le plus étroit qui suffit',
      livrable: 'livrable piloté : un seul pilote actif par livrable ou projet',
      pilote: 'true : ce fil devient le pilote actif unique du projet (ou du livrable)',
      passer_la_main: 'true : passage de main (tes sous-fils en cours lui sont rattachés)',
      rattacher_sous_fils: 'ids des sous-fils en cours à lui rattacher',
    },
  },
  creer_tache: {
    props: {
      projet: "id du projet (défaut : le tien ; un sous-projet ; Jacquard : n'importe lequel)",
      consigne: SEUL + "ce qui est attendu et comment vérifier que c'est fini",
      lancer: "démarrer tout de suite (seulement si l’utilisateur l'a demandé)",
      suite: 'ce que tu feras à sa fin ; sans suite, résultat rangé dans ton fil sans te réveiller',
      allocation_tokens: 'variante : cible en tokens comptés',
      allocation_pct: ALLOC,
    },
  },
  ouvrir_fil: {
    description: "Crée un fil dans un projet (sans projet : la racine Jacquard), y ENVOIE la demande de l’utilisateur (premier message à son nom, l'agent démarre) et l'y emmène à l'écran : il continue la conversation là-bas. Choisis le modèle adapté (pas toujours Opus). Le fil ne voit PAS ta conversation : si la demande s'y appuie, ajoute contexte (court). Puis vérifie avec lire_fil que l'agent a démarré. brouillon_seulement=true (rare) : pré-remplit sans envoyer.",
    props: {
      brouillon: 'la demande de l’utilisateur, telle quelle (envoyée dans le fil)',
      modele: 'claude:auto, sonnet, haiku, gemini, chatgpt, opus (sujet difficile), local ou « fournisseur:modèle »',
      brouillon_seulement: 'true : pré-remplir seulement, sans envoyer',
    },
  },
  demander_a_utilisateur: {
    description: "Dépose dans « En attente de toi » (liste de l’utilisateur, notifiée) un geste que LUI SEUL peut faire (installer sur son PC, se connecter, saisir sa phrase, relire, répondre à une question…), au lieu de l'écrire dans ta réponse. Avant : si tu peux le faire toi-même (commande, fichier, outil), fais-le ; s'il faut son accord, agis quand même, le garde met l'action en attente. Si tu n’as pas l’outil, délègue à un fil qui l’a. Même titre déjà en attente = même numéro. Donne si possible une condition de vérification : l'élément se cochera tout seul.",
    props: {
      titre: "ce que l’utilisateur doit faire, court et lisible",
      type: "geste (action manuelle), question (sa réponse revient dans ce fil), relecture (document), accord (décision de principe, pas une action d'outil)",
      commande: "commande exacte, s'il y en a une (bouton Exécuter si ou = pc, nas ou bac)",
      ou: 'pc (son PC), nas (serveur Jacquard), bac (bac à sable du projet), manuel (à taper lui-même)',
      lien: 'adresse web, page de Jacquard (#/…) ou chemin utile (facultatif)',
      verification: "UNE condition : { fichier: '/chemin/absolu' }, { url: 'https://…' }, { appli_bureau: true }, { abonnement_push: true } ou { commit: { hash, branche: 'next' | 'service' } }",
    },
  },
  fait_pour_utilisateur: {
    description: "Ferme un élément Qn de « En attente de toi » (même déposé par un autre fil) : 'fait' quand tu as constaté que c'est fait, 'plus_besoin' s'il n'est plus d'actualité (doublon, abandonné, réglé autrement). Raison obligatoire (ce que tu as vérifié), sauf « fait » sur un élément de ton fil. Ne ferme rien sans l'avoir vérifié, et dis-le à l’utilisateur en une ligne. Accords du garde : seul l’utilisateur les valide ; mais un accord demandé par ton fil (ou un fil que tu as lancé) qui ne sert plus, retire-le toi-même (plus_besoin + raison).",
  },
  voir_attente: {
    description: "Lit « En attente de toi » (gestes, questions, relectures, accords du garde, envois proposés) : Qn, type, statut, projet, fil d'origine, commande. LECTURE SEULE : ni valider, ni refuser, ni répondre à sa place. Consulte-la avant de redemander quelque chose à l’utilisateur (renvoie au Qn existant) et pour « qu'est-ce qui m'attend ? ». Défaut : éléments ouverts de tous les projets, plus rappels (à venir), de_cote (fils mis de côté) et pas_fini (travaux pas finis ou non vérifiés, 48 h) : un bilan les cite aussi.",
    props: {
      fil: '« ce_fil », un id de fil ou un mot de son titre',
      projet: 'id ou mot du nom du projet',
      type: 'geste, question, relecture, accord, permission, suppression, envoi, choix, competence, workflow, pause ; ou les familles attente / accord_garde',
      statut: 'ouvertes (défaut), traitees ou toutes',
      limite: 'défaut 30, max 100',
    },
  },
  chercher_conversations: {
    description: "Recherche plein texte dans TOUTES les conversations archivées de l’utilisateur avec ses IA (Claude Code PC et NAS, Codex, Antigravity, Jacquard, exports ChatGPT/Claude.ai/Gemini/Discord). Rend les conversations (titre, source, projet, dates, fil) et leurs meilleurs extraits avec la source (chemin#Lligne) à citer. Mots simples = tous requis ; syntaxe FTS possible (\"phrase exacte\", OR, mot*). Lecture seule.",
    props: {
      source: 'claude-code, claude-code/pc, claude-code/nas, codex, antigravity, jacquard, chatgpt, claude-ai, gemini, discord',
      auteur: "proprio (ses messages), modele (réponses des IA) ou un nom d'auteur",
      mode: 'auto (défaut : mots, puis par le sens si rien), mots, sens (mémoire vectorielle locale), mixte',
      projet: 'dossier de travail (ex. nas, jacquard)',
      limite: '10 par défaut, 30 au plus',
      tout_voir: 'réservé aux routines suivi et extraire-faits (extraits privés N3) ; refusé ailleurs',
      demander_acces_prive: "extraits privés (N3) de CETTE recherche, après une carte d'accord de l’utilisateur (30 min au plus ; refus ou silence = masqués). Seulement s'il le demande ou si sa question l'exige ; jamais pour recopier du privé ailleurs ; journalisé",
      raison: 'avec demander_acces_prive : pourquoi (montré sur la carte)',
    },
  },
  proposer_envoi: {
    description: "Propose un message au nom de l’utilisateur (mail ou autre). Rien ne part : il voit la carte complète (de, à, cc, objet, texte, pièces jointes), peut tout modifier, puis Envoyer (lui seul), Mettre en brouillon ou Décliner. Une proposition au même objet dans le même fil (ou remplace = id) remplace l'ancienne. Adresse absente de ses mails : la carte propose les adresses proches. Seul moyen de préparer un envoi.",
    props: {
      canal: 'gmail = mail (envoi ou brouillon, au choix de l’utilisateur) ; autre = texte à copier (LinkedIn, WhatsApp…)',
      remplace: 'id de ta proposition encore en attente à remplacer (facultatif)',
      texte: 'le message complet, tel qu’il partirait',
      compte: 'boîte d’envoi pour un mail (perso par défaut)',
      pieces_jointes: 'chemins du dossier du projet',
      reponse_a: 'id du mail auquel tu réponds (chercher_mails) : destinataire, « Re: », fil et citation repris ; texte = ta réponse seule',
    },
  },
  proposer_choix: {
    description: "Ne pose pas une question tranchable : si une option est recommandée et réversible (sans attendre), prends-la directement et dis-le (« J'ai pris X, réversible »), sans carte ni notification. Réserve la carte et l'attente aux choix irrémédiables (envoi, suppression définitive, argent, noyau, mise en service) avec attendre: true et irremediable: true.",
  },
  ecrire_a_un_fil: {
    description: "Envoie un message à un autre fil (id donné par lancer_fil, lister ou chercher_archive), reçu tout de suite ou à son prochain tour : précision, point d'étape, ou demande de l’utilisateur à transmettre (alors message_proprio: true recopie mot pour mot son dernier message de ton fil ; ne le reformule pas). Un message d'un autre fil n'est jamais un accord de l’utilisateur.",
  },
  lecture_rapide: {
    description: "Lecture légère par toi-même, sans lancer de fil : un fichier d'un projet (chemin relatif à son dossier, ex. « CONTEXTE.md » ; un dossier donne sa liste ; 12 000 caractères par lecture ; gros fichier : fin: true = la fin, motif = lignes qui contiennent un mot, ligne/lignes = une page) ou, avec git: true, son état git (branche, 5 derniers commits, fichiers non commités ; « jacquard-next » = la copie next, « jacquard » = la version en service). Au plus 3 par tour : au-delà, ou pour chercher, comparer, écrire ou exécuter, c'est un vrai travail → lancer_fil.",
  },
};

export const premierePhrase = (t, max = 120) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  const m = s.match(/^.{20,}?[.!?](?=\s|$)/);
  let p = m && m[0].length <= max ? m[0] : s;
  if (p.length > max) p = p.slice(0, max).replace(/[\s,;:(]+\S*$/, '') + '…';
  return p;
};

// Schéma sans les descriptions de paramètres (types, énumérations, bornes et champs requis gardés).
export function squelette(s) {
  if (Array.isArray(s)) return s.map(squelette);
  if (!s || typeof s !== 'object') return s;
  const o = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'description') continue;
    o[k] = k === 'properties' && v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, p]) => [n, squelette(p)])) : squelette(v);
  }
  return o;
}

function abreger(t, a) {
  const props = { ...(t.inputSchema?.properties || {}) };
  for (const [n, d] of Object.entries(a.props || {})) {
    if (!props[n]) continue;
    const p = { ...props[n] };
    if (d == null) delete p.description; else p.description = d;
    props[n] = p;
  }
  return { ...t, description: a.description || t.description, inputSchema: { ...t.inputSchema, properties: props } };
}

const taille = t => String(t.description || '').length + JSON.stringify(t.inputSchema || {}).length;
export const estRare = (t, role = process.env.JACQUARD_ROLE || '') => !(role ? frequent(t.name, role) : FREQUENTS.has(t.name) || Object.values(FREQUENTS_ROLE).some(l => l.includes(t.name))) && taille(t) > PETIT;

/** Ce que tools/list donne au modèle : fréquents en entier (abrégés relus), rares en résumé + squelette. */
export function compacterOutils(tools, role = process.env.JACQUARD_ROLE || '') {
  return tools.map(t => {
    if (!estRare(t, role)) return ABREGES[t.name] ? abreger(t, ABREGES[t.name]) : t;
    return { ...t, description: `${premierePhrase(t.description)} [détail : chercher_outil]`, inputSchema: squelette(t.inputSchema || { type: 'object', properties: {} }) };
  });
}

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const fiche = t => `## ${t.name}\n${t.description}\nParamètres (schéma JSON) : ${JSON.stringify(t.inputSchema || {})}`;

// Alias d'arguments (02/12, fil Gemini) : un modèle qui écrit « requete » au lieu de « recherche », ou « chemin » au lieu de
// « dossier », n'est plus refusé. Les alias ne sont PAS ajoutés aux schémas (aucun token de plus, et pas de type union que
// le modèle local ne gère pas) : ils sont traduits ici, avant la validation stricte des arguments.
export const ALIAS_ARGUMENTS = {
  chercher_outil: { requete: 'recherche', query: 'recherche', q: 'recherche', search: 'recherche', nom: 'noms', name: 'noms' },
  chercher: { chemin: 'dossier', path: 'dossier' },
  plan_du_fil: { index: 'numero', etape: 'numero' },
  // 07/12 (point 17 Astrolab) : Gemini appelait lire_fichier avec « limite », refusé (paramètre inconnu).
  lire_fichier: { limite: 'lignes', limit: 'lignes', nombre: 'lignes', offset: 'debut', ligne: 'debut', start: 'debut', fichier: 'chemin', path: 'chemin', file_path: 'chemin' },
};
export function normaliserAlias(nom, args) {
  const A = ALIAS_ARGUMENTS[String(nom || '').replace(/^mcp__jacquard__/, '')];
  if (!A || !args || typeof args !== 'object' || Array.isArray(args)) return args;
  const r = { ...args };
  for (const [alias, vrai] of Object.entries(A)) if (alias in r) { if (r[vrai] === undefined) r[vrai] = r[alias]; delete r[alias]; }
  if (A.nom === 'noms' && typeof r.noms === 'string') r.noms = r.noms.split(/[,\s]+/).filter(Boolean);
  return r;
}

/** Outil chercher_outil : mode d'emploi complet (texte entier de mcp.mjs) des outils de CE rôle. */
export function outilChercher(tools) {
  return {
    name: 'chercher_outil',
    description: "Mode d'emploi complet d'outils Jacquard (description entière et paramètres détaillés). Les outils marqués « détail : chercher_outil » n'ont qu'un résumé : appelle-le avant d'utiliser l'un d'eux pour la première fois. noms = un ou plusieurs noms ; recherche = des mots-clés pour trouver l'outil qui convient.",
    inputSchema: { type: 'object', properties: { noms: { type: 'array', items: { type: 'string' }, description: 'noms exacts des outils dont tu veux le mode d’emploi' }, recherche: { type: 'string', description: 'ou mots-clés pour trouver un outil' } } },
    run: a => {
      const noms = [].concat(a.noms || a.nom || a.name || []).flatMap(n => String(n).split(/[,\s]+/)).map(n => n.replace(/^mcp__jacquard__/, '')).filter(Boolean);
      const dispo = tools.filter(t => t.name !== 'chercher_outil');
      if (noms.length) {
        const trouves = noms.map(n => dispo.find(t => t.name === n) || n);
        return trouves.map(t => typeof t === 'string' ? `## ${t}\n(outil inconnu ou non disponible pour ton rôle)` : fiche(t)).join('\n\n');
      }
      const mots = norm(a.recherche ?? a.requete ?? a.query ?? a.q ?? a.search).split(/[^a-z0-9_]+/).filter(m => m.length > 2);
      if (!mots.length) return `Outils disponibles : ${dispo.map(t => t.name).join(', ')}. Donne noms ou recherche.`;
      const scores = dispo.map(t => { const n = norm(t.name), d = norm(t.description); return { t, s: mots.reduce((s, m) => s + (n.includes(m) ? 3 : 0) + (d.includes(m) ? 1 : 0), 0) }; })
        .filter(x => x.s > 0).sort((x, y) => y.s - x.s).slice(0, 4);
      if (!scores.length) return `Aucun outil ne correspond. Outils disponibles : ${dispo.map(t => t.name).join(', ')}.`;
      return scores.map(x => fiche(x.t)).join('\n\n');
    },
  };
}

// ---------- Chargement différé (lot 2, 29/11) ----------
// Comme la recherche d'outils de Claude Code / Codex et la méthode « code execution with MCP » d'Anthropic : tools/list ne
// donne que les outils ESSENTIELS du rôle (en entier), plus chercher_outil (mode d'emploi à la demande, avec le catalogue
// des noms des autres outils) et utiliser_outil (appelle un outil non listé par son nom). La liste est FIXE pour un rôle :
// le préfixe (outils → système) reste identique d'un tour à l'autre, donc en cache. Marche pour tout client MCP (Claude
// Code, Antigravity) et pour les modèles locaux (server/outils-jacquard-local.mjs), sans notification tools/list_changed.
// Modes (JACQUARD_OUTILS_MODE) : differe (défaut), compact (socle du 29/11 : rares en résumé), complet. JACQUARD_OUTILS_COMPLETS=1 = complet.
export function modeOutils(env = process.env) {
  if (env.JACQUARD_OUTILS_COMPLETS === '1') return 'complet';
  const m = String(env.JACQUARD_OUTILS_MODE || '').trim();
  return ['complet', 'compact', 'differe', 'natif'].includes(m) ? m : 'differe';
}

// ---------- Recherche d'outils native de Claude Code (lot 2 de l'audit tokens, 06/12) ----------
// Mode « natif » (posé par server/providers/claude-cli.mjs pour Claude Code seulement) : tools/list donne TOUS les outils
// du rôle, en entier, et marque un petit noyau « toujours chargé » (_meta anthropic/alwaysLoad). Claude Code diffère les
// autres derrière son outil ToolSearch : seuls leurs NOMS sont dans le contexte de départ ; un outil cherché est chargé
// en entier et appelable par son vrai nom dès l'appel suivant (garde, journal, activité : rien ne change). Avant : 33
// outils du patron décrits à chaque appel (≈ 11 400 tokens) ; après : le noyau (≈ 3 500) + les noms.
// chercher_outil et utiliser_outil restent dans le noyau : même mode d'emploi que les autres moteurs (prompts communs), et
// filet si la recherche d'outils est refusée (Claude Code retire alors les outils différés : utiliser_outil les atteint).
// Les autres moteurs (Antigravity, Codex, modèles locaux) gardent le mode « differe » (chercher_outil / utiliser_outil).
export const NOYAU_CLAUDE = new Set(['demander_permission', 'chercher_outil', 'utiliser_outil', 'lire_skill',
  'lire_fil', 'plan_du_fil', 'demander_a_utilisateur', 'fait_pour_utilisateur', 'voir_attente', 'lancer_fil', 'proposer_choix',
  // Test réel du 06/12 : « No such tool available: mcp__jacquard__comptes_google » au premier appel (outil différé, appelé par son
  // nom avant toute recherche) ; « liste mes objectifs » faisait fouiller Suivi. Petits outils de lecture, gestes courants : dans le noyau.
  'comptes_google', 'lister_objectifs']);
const META_TOUJOURS = { 'anthropic/alwaysLoad': true };
/** Noyau toujours chargé (JACQUARD_OUTILS_NOYAU = liste imposée, sinon NOYAU_CLAUDE). */
export function noyauNatif(env = process.env) {
  const l = String(env.JACQUARD_OUTILS_NOYAU || '').split(/[,\s]+/).filter(Boolean);
  return l.length ? new Set(l) : NOYAU_CLAUDE;
}
/** chercher_outil en mode natif : description courte et FIXE (les noms des autres outils sont déjà listés par Claude Code). */
export function outilChercherNatif(tools) {
  return {
    ...outilChercher(tools),
    description: "Mode d'emploi complet d'outils Jacquard (description entière et paramètres). Un outil Jacquard non chargé se charge aussi par ToolSearch (« select:mcp__jacquard__<nom> ») puis s'appelle par son nom. noms = noms exacts ; recherche = mots-clés.",
  };
}
// Jamais derrière utiliser_outil : outils que le garde ou Claude Code reconnaissent PAR LEUR NOM (le garde lit la commande
// de executer_code ; demander_permission est l'outil de permission du CLI ; executer_script a son propre contrôle), et les
// deux outils du mécanisme lui-même. Toujours listés s'ils font partie du rôle.
export const NON_DIFFERABLES = new Set(['demander_permission', 'executer_code', 'executer_script', 'chercher_outil', 'utiliser_outil']);
/** Noms des outils toujours listés pour ce rôle (JACQUARD_OUTILS_ESSENTIELS = liste imposée, ex. modèle local à 32 k). */
export function essentiels(role = process.env.JACQUARD_ROLE || '', env = process.env) {
  if (env.JACQUARD_OUTILS_ESSENTIELS != null && env.JACQUARD_OUTILS_ESSENTIELS !== '') return new Set(String(env.JACQUARD_OUTILS_ESSENTIELS).split(/[,\s]+/).filter(Boolean));
  return new Set([...FREQUENTS, ...(role ? FREQUENTS_ROLE[role] || [] : Object.values(FREQUENTS_ROLE).flat())]);
}
/** Partage les outils du rôle : visibles (listés) et differes (catalogue seulement). Ordre d'origine conservé (stable). */
export function partagerOutils(tools, role = process.env.JACQUARD_ROLE || '', env = process.env) {
  const ess = essentiels(role, env);
  const visibles = [], differes = [];
  for (const t of tools) (ess.has(t.name) || NON_DIFFERABLES.has(t.name) ? visibles : differes).push(t);
  return { visibles, differes };
}

/** Outil utiliser_outil : appelle un outil Jacquard non listé (arguments validés comme un appel direct). */
export function outilUtiliser(tools, valider) {
  return {
    name: 'utiliser_outil',
    description: "Appelle un outil Jacquard qui n'est pas dans ta liste (catalogue dans la description de chercher_outil). nom = son nom exact ; arguments = ses paramètres (objet JSON, voir chercher_outil). Même effet et mêmes contrôles qu'un appel direct.",
    inputSchema: { type: 'object', properties: { nom: { type: 'string', description: 'nom de l’outil à appeler (vu avec chercher_outil)' }, arguments: { type: 'object', description: 'ses arguments, comme dans son mode d’emploi' } }, required: ['nom'] },
    run: async a => {
      const nom = String(a.nom || '').replace(/^mcp__jacquard__/, '').trim();
      if (NON_DIFFERABLES.has(nom)) {
        if (nom === 'utiliser_outil' || nom === 'chercher_outil') throw new Error(`${nom} s'appelle directement, pas par utiliser_outil`);
        throw new Error(`${nom} est dans ta liste d'outils : appelle-le directement (pas par utiliser_outil)`);
      }
      const t = tools.find(x => x.name === nom);
      if (!t) throw new Error(`outil inconnu ou non disponible pour ton rôle : « ${nom} ». Catalogue : chercher_outil sans argument.`);
      let args = a.arguments ?? {};
      if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch { throw new Error('arguments : objet JSON attendu'); } }
      const v = valider(t.inputSchema, normaliserAlias(t.name, args), { outil: t.name, inconnues: 'erreur' });
      if (!v.ok) throw new Error(`${v.erreur} (mode d'emploi : chercher_outil({ noms: ['${t.name}'] }))`);
      return t.run(v.args);
    },
  };
}

/** chercher_outil en mode différé : sa description porte le catalogue des noms non listés (fixe pour un rôle). */
export function outilChercherDiffere(tools, differes) {
  const base = outilChercher(tools);
  const noms = differes.map(t => t.name);
  return {
    ...base,
    // Texte fixe court (03/12) : le catalogue grandit avec chaque outil (memoriser l'a fait passer à 1803 tokens sur 1800
    // pour les modèles locaux, test-outils-jacquard-local).
    description: `Mode d'emploi complet d'outils Jacquard. Autres outils, NON listés ici : ${noms.join(', ')}. Pour en utiliser un : chercher_outil({ noms: [...] }) puis utiliser_outil({ nom, arguments }).`,
    run: a => {
      const r = base.run(a);
      // Fiches des outils non listés : rappeler comment les appeler.
      const demandes = [].concat(a.noms || a.nom || []).flatMap(n => String(n).split(/[,\s]+/)).map(n => n.replace(/^mcp__jacquard__/, ''));
      const viaUtiliser = (demandes.length ? demandes : noms).some(n => noms.includes(n));
      return viaUtiliser ? `${r}\n\n(Outils non listés : appelle-les avec utiliser_outil({ nom: '<nom>', arguments: { … } }).)` : r;
    },
  };
}

/** Ce que tools/list donne selon le mode (sans les fonctions run). */
export function listeOutils(tools, { role = process.env.JACQUARD_ROLE || '', env = process.env, valider } = {}) {
  const mode = modeOutils(env);
  const sans = l => l.map(({ run, ...t }) => t);
  if (mode === 'complet') return sans(tools);
  if (mode === 'compact') return sans(compacterOutils(tools.some(t => estRare(t, role)) ? [...tools, outilChercher(tools)] : tools, role));
  if (mode === 'natif') {
    // Ordre d'origine conservé (préfixe stable) ; le noyau en version abrégée relue, les autres en entier (chargés à la demande).
    // NON_DIFFERABLES (executer_code, executer_script, demander_permission…) : toujours chargés, comme dans les autres modes.
    const noyau = new Set([...noyauNatif(env), ...NON_DIFFERABLES]);
    const liste = [...tools, outilChercherNatif(tools), outilUtiliser(tools, valider || (() => ({ ok: true })))];
    return sans(liste.map(t => noyau.has(t.name) ? { ...(ABREGES[t.name] ? abreger(t, ABREGES[t.name]) : t), _meta: META_TOUJOURS } : t));
  }
  const { visibles, differes } = partagerOutils(tools, role, env);
  if (!differes.length) return sans(visibles.map(t => ABREGES[t.name] ? abreger(t, ABREGES[t.name]) : t));
  return sans([...visibles.map(t => ABREGES[t.name] ? abreger(t, ABREGES[t.name]) : t), outilChercherDiffere(tools, differes), outilUtiliser(tools, valider || (() => ({ ok: true })))]);
}

/** Outils internes ajoutés au rôle (pour tools/call) : chercher_outil et utiliser_outil, selon le mode. */
export function outilsMecanisme(tools, { role = process.env.JACQUARD_ROLE || '', env = process.env, valider } = {}) {
  const mode = modeOutils(env);
  if (mode === 'complet') return [];
  if (mode === 'compact') return tools.some(t => estRare(t, role)) ? [outilChercher(tools)] : [];
  if (mode === 'natif') return [outilChercherNatif(tools), outilUtiliser(tools, valider)];
  const { differes } = partagerOutils(tools, role, env);
  return differes.length ? [outilChercherDiffere(tools, differes), outilUtiliser(tools, valider)] : [];
}

// Sorties volumineuses (comme Crush : 2 000 lignes ou 50 Ko) : le texte complet est écrit sur disque, dans le dossier
// du FIL (<tmp du projet>/sorties-outils/<fil>, lisible par l'agent : garde, dansTmp), et seul un extrait (début et fin)
// reste dans le contexte avec le chemin. L'extrait est court exprès : 50 Ko rendus à chaque appel pèsent ≈ 14 k tokens
// dans la session (lot 1, 29/11). Les fichiers de plus de 14 jours sont purgés au passage.
export const SORTIE_MAX_OCTETS = 50 * 1024, SORTIE_MAX_LIGNES = 2000;
export const EXTRAIT_DEBUT_CAR = 10000, EXTRAIT_FIN_CAR = 2000;
// Client à petite fenêtre de sortie (fiche du 30/11, Gemini / Antigravity) : le CLI agy range lui-même toute sortie d'outil
// de plus de ≈ 10 Ko dans ~/.gemini/antigravity-cli/brain/…/output.txt (« The tool's output was truncated… »), dossier
// que le garde interdit (comptes des CLI) : l'agent voyait une sortie vide et ne pouvait pas la relire. agy-cli.mjs pose
// JACQUARD_SORTIE_MAX_OCTETS (8 000) dans l'environnement des serveurs MCP : Jacquard coupe AVANT agy, range le texte complet
// dans le dossier du fil (lisible par lire_fichier) et garde un extrait sous le seuil d'agy. Sans la variable : limites
// d'origine (Claude, Codex, modèles locaux).
export function limitesSortie(env = process.env) {
  const n = Math.floor(Number(env?.JACQUARD_SORTIE_MAX_OCTETS));
  if (!Number.isFinite(n) || n < 2000 || n >= SORTIE_MAX_OCTETS) return { octets: SORTIE_MAX_OCTETS, lignes: SORTIE_MAX_LIGNES, debut: EXTRAIT_DEBUT_CAR, fin: EXTRAIT_FIN_CAR, petit: false };
  // Extrait + message de fin sous n octets même en texte accentué : 55 % de caractères au début, 12 % à la fin.
  return { octets: n, lignes: SORTIE_MAX_LIGNES, debut: Math.floor(n * 0.55), fin: Math.floor(n * 0.12), petit: true };
}
export function borneSortie(txt, { outil = 'outil', dir = process.env.JACQUARD_TMP_DIR, fil = process.env.JACQUARD_THREAD, env = process.env } = {}) {
  const L = limitesSortie(env);
  const lignes = txt.split('\n');
  const octets = Buffer.byteLength(txt, 'utf8');
  if (octets <= L.octets && lignes.length <= L.lignes) return txt;
  const chemin = dir ? ecrireSortie(dossierSortiesFil(dir, fil), outil, txt) : null;
  if (dir) purgerSorties(dossierSortiesFil(dir, fil));
  // Petite fenêtre : extraits comptés en OCTETS (un « é » en vaut deux) ; le bout de ligne coupé est retiré ensuite.
  const tranche = (a, b) => L.petit ? Buffer.from(txt, 'utf8').subarray(a, b).toString('utf8') : txt.slice(a, b);
  const debut = tranche(0, L.debut).replace(/\n[^\n]*$/, '');
  const fin = tranche(-L.fin).replace(/^[^\n]*\n/, '');
  const omises = Math.max(0, lignes.length - debut.split('\n').length - fin.split('\n').length);
  const lecture = L.petit ? ' avec lire_fichier, par pages : debut et lignes, 80 lignes environ par appel' : ' par morceaux si besoin';
  return `${debut}\n\n[… ${omises} lignes omises …]\n\n${fin}\n\n[Sortie coupée : ${lignes.length} lignes, ${Math.round(octets / 1024)} Ko. ${chemin ? `Texte complet : ${chemin} (lis-le${lecture}).` : 'Affine la demande (page, limite, filtre) pour la suite.'}]`;
}

// Paramètres écrits dans la description (fiche du 30/11, Gemini / Antigravity) : agy ne montre au modèle que le nom et la
// description d'un outil MCP et range son schéma dans ~/.gemini/antigravity-cli/mcp/<serveur>/<outil>.json, que ses propres
// règles lui interdisent de lire. Le modèle devinait (ecrire_a_un_projet avec « message » au lieu de « texte »). Avec
// JACQUARD_CLIENT=agy (posé par server/providers/agy-cli.mjs), chaque description finit par « Paramètres : … » (noms, types,
// * = obligatoire). Les autres clients voient le schéma : rien ne change pour eux (préfixe stable).
export function avecSignatures(liste, decrire, env = process.env) {
  if (String(env?.JACQUARD_CLIENT || '') !== 'agy' || typeof decrire !== 'function') return liste;
  return liste.map(t => ({ ...t, description: `${t.description || ''} Paramètres : ${decrire(t.inputSchema || {})}.` }));
}
