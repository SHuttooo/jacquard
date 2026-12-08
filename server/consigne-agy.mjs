// Consigne propre à Gemini / Antigravity quand il travaille avec les outils de Jacquard (02/12/2026, audit du fil
// « imprimante »). Ajoutée aux <instructions> du premier message d'une session agy (stable : rien par tour).
//  - Il cherchait les schémas des outils dans ~/.gemini/antigravity-cli/mcp/*.json (lecture refusée, réessayée) :
//    → ne pas lire ces fichiers, catalogue court des outils courants avec leurs paramètres EXACTS.
//  - Deux plans en parallèle (update_steps natif d'agy + plan_du_fil) : → plan_du_fil seulement (c'est lui que l’utilisateur voit).
//  - Paramètres devinés (ecrire_fichier « ecraser », signaler_bug_harnais « description », chercher_outil « requete ») :
//    les noms exacts sont dans le catalogue (et les alias courants sont tolérés : server/valider-args.mjs).
// Paramètres relevés dans server/mcp.mjs et server/mcp-fichiers.mjs ; * = obligatoire. scripts/test-lenteurs-agent.mjs
// vérifie que chaque paramètre cité existe vraiment dans le schéma de l'outil.

export const CATALOGUE_AGY = [
  ['lire_fichier', 'chemin*, debut, lignes'],
  ['ecrire_fichier', 'chemin*, contenu* (remplace toujours le fichier entier : pas de paramètre « ecraser »)'],
  ['modifier_fichier', 'chemin*, ancien, nouveau, tout — ou chemin* + modifications [{ancien, nouveau}] ; lis le fichier avant'],
  ['lister_fichiers', 'motif*, dossier'],
  ['chercher', 'motif*, dossier, glob'],
  ['commande', 'commande*, dossier, delai_s'],
  ['plan_du_fil', "action (definir | etape | voir | titre), etapes [{texte, etat}], numero, etat (a_faire | en_cours | fait), titre"],
  ['chercher_outil', 'noms [liste de noms exacts] ou recherche (mots-clés)'],
  ['utiliser_outil', 'nom*, arguments {…} — pour un outil qui n’est pas dans ta liste directe'],
  ['lire_page', 'url*, debut, max — texte propre d’une page précise, dans la réponse (sinon telecharger avec lire: true)'],
  ['telecharger', 'url*, nom, lire, debut, max — range un fichier ou une page ; lire: true rend aussi le texte'],
  ['navigateur_aller', 'url*, ou (pc = Chrome de l’utilisateur | nas = navigateur partagé), nouvel_onglet, onglet'],
  ['navigateur_voir', 'ou, onglet'],
  ['navigateur_agir', 'action* (cliquer | taper | touche | defiler | onglet | fermer_onglet | retour), n, element, texte, touche, dy, ou, onglet'],
  ['afficher_fichier', 'chemin*'],
  ['convertir_document', 'source*, vers*'],
  ['creer_zip', 'sources*, destination*, exclure'],
  ['forge', 'action* (depots | cloner | recuperer | pousser), depot, dossier, branche — Forgejo de l’utilisateur ; jamais main ni master'],
  ['executer_code', 'commande*, dossier, delai_s'],
  ['lire_skill', 'nom'],
  ['noter_skill', 'avis* [{nom, type (skill | role), note 1-5, retour}] — seulement quand on te le demande'],
  ['chercher_skill', 'q, competence, type (skill | role) — avant une tâche non triviale : meilleure skill (ou meilleur rôle) ACTIVE, puis lire_skill'],
  ['lecture_rapide', 'projet, chemin, fin, motif — un fichier d’un projet (chemin relatif au dossier du projet)'],
  ['lire_fil', 'fil*, page, par_page, message, depuis — messages d’un fil (page 1 = plus récents ; par_page : 5 à 40)'],
  ['signaler_bug_harnais', 'outil*, erreur*, contexte'],
];

// Outils de jacquard-fichiers et outil natif (de Claude) qui les ouvre : server/mcp-fichiers.mjs n'expose que ceux du rôle.
export const NATIF_AGY = { lire_fichier: 'Read', lister_fichiers: 'Glob', chercher: 'Grep', ecrire_fichier: 'Write', modifier_fichier: 'Edit', commande: 'Bash' };

// Bug du 03/12 (empreinte 4037d64e2ef0, suite) : le catalogue citait lire_fichier et lister_fichiers à TOUS les rôles ;
// la conversation principale (coordinateur : WebSearch, WebFetch, comme Claude) ne les a pas → « outil inconnu ».
// outils = outils natifs permis au fil (agent.tools) ; sans liste : catalogue entier (ancien comportement).
export function cataloguePour(outils) {
  if (!Array.isArray(outils)) return CATALOGUE_AGY;
  const p = new Set(outils);
  return CATALOGUE_AGY.filter(([n]) => !NATIF_AGY[n] || p.has(NATIF_AGY[n]));
}
export const NOTE_SANS_FICHIERS = '- Dans ce fil, pas d’outils fichiers (lire_fichier, lister_fichiers, chercher, ecrire_fichier…) : ne les appelle pas. Pour lire un fichier d’un projet : lecture_rapide {projet, chemin} ; pour un travail sur des fichiers : délègue (lancer_fil).';
export const sansFichiersAgy = outils => Array.isArray(outils) && !outils.includes('Read');

export function consigneOutilsAgy(outils) {
  return [
    'Outils de Jacquard (règles propres à cette session Gemini / Antigravity) :',
    '- Ne lis jamais les fichiers de ~/.gemini/antigravity-cli/mcp/ (schémas des outils) : ils te sont refusés. Les paramètres sont dans la liste ci-dessous, à la fin de la description de chaque outil, ou via chercher_outil {noms:[…]} / {recherche:"…"}.',
    '- Plan : utilise seulement plan_du_fil (c’est le plan que l’utilisateur voit), jamais update_steps ni ton plan interne. Pas de plan pour une réponse courte.',
    '- Un outil absent de ta liste directe s’appelle par utiliser_outil {nom, arguments}.',
    'Paramètres exacts des outils courants (* = obligatoire) :',
    ...(sansFichiersAgy(outils) ? [NOTE_SANS_FICHIERS] : []),
    ...cataloguePour(outils).map(([n, p]) => `- ${n} : ${p}`),
  ].join('\n');
}
