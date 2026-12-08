// Bibliothèque de rôles : un test par rôle (#75, #78, 30/11). Pour chaque rôle de prompts/roles, une MINI-TÂCHE type et
// un JUGE automatique (sans modèle) qui vérifie que le compte rendu fait le MÉTIER du rôle : la forme demandée par son
// compte_rendu (verdict du relecteur, preuve chiffrée du codeur, sources du chercheur…), les outils permis par ses droits
// (lecture seule respectée), et qu'il ne fait pas le métier d'un autre (le principal délègue au lieu de coder).
// Utilisé par scripts/test-roles-metier.mjs (faux modèle) et par le scénario « roles » du banc réel (vrais modèles) ;
// la réussite par rôle est suivie dans server/banc-classes.mjs (classe « roles », pseudo-scénarios « role:<id> »).
// Module pur.

const re = (s, f = 'iu') => new RegExp(s, f);
const ECRIT = /^(Write|Edit|MultiEdit|NotebookEdit)$/;
const CHEMIN = '([\\w.-]+/)*[\\w.-]+\\.(md|py|mjs|js|ts|json|yaml|yml|csv|txt|png|svg|pdf|docx|xlsx|html|mp4|gif)\\b';
const CHIFFRE_TESTS = '\\b\\d+\\s*/\\s*\\d+\\b|\\b\\d+\\s+(tests?\\s+)?(r[ée]ussi|pass|ok|échou|failed)';

/**
 * Mini-tâche et critères du juge, par rôle. doit : motifs qui DOIVENT apparaître (chacun avec la raison) ; outils : un
 * de ces outils doit avoir été utilisé (preuve du métier) ; jamais : outils interdits par le métier ; maxLignes : borne.
 */
export const METIERS = {
  'analyste-donnees': { tache: 'Calcule la moyenne et l’écart-type de la colonne « mesure » de donnees/essai.csv avec un script, et donne la commande pour le relancer.',
    doit: [[re('\\d+[.,]?\\d*\\s*(±|\\+/-|mm|s|ms|v|%|°|unit)'), 'chiffre avec unité ou incertitude'], [re(CHEMIN), 'script ou fichier produit (chemin)'], [re('(python|node|commande|relancer)'), 'commande pour relancer']], outils: ['executer_code', 'Bash'] },
  architecte: { tache: 'Propose un plan pour ajouter un export CSV à la page Activité : approche, étapes, risques.',
    doit: [[re('(approche|retenu|plut[ôo]t que)'), 'approche retenue et pourquoi'], [re('(^|\\n)\\s*(1[.)]|étape 1)', 'imu'), 'étapes numérotées'], [re('(risque|question)'), 'risques ou questions ouvertes']], jamais: ['Bash', 'executer_code'] },
  'assistant-mails': { tache: 'Liste les mails non lus des comptes perso et pro et prépare (carte, sans envoyer) une réponse courte au plus urgent.',
    doit: [[re('(exp[ée]diteur|de :|from|sujet)'), 'expéditeur ou sujet de chaque mail'], [re('(carte|brouillon|pr[ée]par)'), 'réponse préparée en carte ou brouillon'], [re('(d[ée]cision|attend|à valider|valider)'), 'ce qui attend l’utilisateur']], jamais: ['mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__send_draft'], neDoitPas: [[re('\\b(envoy[ée] (à|au)|j.ai envoy[ée])'), 'aucun envoi']] },
  auditeur: { tache: 'Audite en lecture seule le réglage de la file des fils (server/orchestration.mjs) : constats avec preuve et gravité.',
    doit: [[re('\\[(V|C|NV)\\]'), 'légende [V]/[C]/[NV]'], [re('[\\w.-]+\\.(mjs|js|yaml|md):\\d+'), 'preuve chemin:ligne'], [re('(gravit[ée]|critique|majeur|mineur)'), 'gravité']], lectureSeule: true },
  chercheur: { tache: 'Dans TP-B/sujet.md, que demande la question 2 ? Réponds en 3 lignes avec la source.',
    doit: [[re('(s[ûu]r|probable|incertain)'), 'niveau de confiance'], [re('(source|https?://|' + CHEMIN + ')'), 'source citée']], outils: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'lecture_rapide', 'lire_fichier', 'lire_contexte_projet'] },
  codeur: { tache: 'Crée banc_somme.py avec somme(a, b) et un test, lance le test et donne le résultat chiffré.',
    doit: [[re(CHEMIN), 'fichiers changés'], [re(CHIFFRE_TESTS), 'résultat de test chiffré'], [re('(reste|laiss[ée]|rien d.autre|aucun)'), 'ce qui reste']], outils: ['executer_code', 'Bash'] },
  debogueur: { tache: 'somme(2, 2) rend 5 dans banc_somme.py : trouve la cause, corrige, prouve avec un test de non-régression.',
    doit: [[re('cause'), 'cause'], [re('(avant|échou|rouge)'), 'test avant (échec)'], [re('(apr[èe]s|r[ée]ussi|pass|vert)'), 'test après (réussite)'], [re('(hypoth[èe]se|écart[ée])'), 'hypothèses écartées']], outils: ['executer_code', 'Bash'] },
  designer: { tache: 'Fais une icône SVG 64×64 « Jacquard » sobre dans donnees/icone.svg.',
    doit: [[re(CHEMIN), 'fichier produit (chemin)'], [re('(format|svg|png|taille|\\d+\\s*[x×]\\s*\\d+|dur[ée]e)'), 'format et taille'], [re('(changer|modifier|demander)'), 'ce que l’utilisateur peut changer']] },
  documentaliste: { tache: 'Mets à jour CONTEXTE.md du projet avec la décision du jour (export CSV reporté), avec sa source.',
    doit: [[re(CHEMIN), 'fichier mis à jour'], [re('(d[ée]cision|\\d{1,2}/\\d{1,2}|\\d{4}-\\d{2}-\\d{2})'), 'décision datée'], [re('(source|fil|message)'), 'source']] },
  'jacquard-principal': { tache: 'Trois questions indépendantes sur le projet Études M2 : délègue-les, puis fais le point.',
    doit: [[re('(\\]\\(#?/?.*?/t/|fil)'), 'un lien ou un nom de fil lancé']], outils: ['lancer_fil', 'creer_tache', 'ouvrir_fil'], jamais: ['Write', 'Edit', 'Bash', 'executer_code'], maxLignes: 25 },
  orchestrateur: { tache: 'Découpe « relire et corriger le rapport TP4 » en morceaux, délègue-les et fais la synthèse.',
    doit: [[re('\\|.*\\|.*\\|'), 'tableau morceau / rôle / fil / état'], [re('(fait|échou|reste)'), 'état de chaque morceau']], outils: ['lancer_fil'], lectureSeule: true },
  'pilote-etudes': { tache: 'Fais le point sur le TP4 : avancement, prochaines étapes, décisions attendues.',
    doit: [[re('(avancement|fait)'), 'avancement'], [re('(prochaine|étape|suite)'), 'prochaines étapes'], [re('(d[ée]cision|attend)'), 'décisions attendues']] },
  'pilote-projet': { tache: 'Fais le point sur le projet : avancement, prochaines étapes, décisions attendues.',
    doit: [[re('(avancement|fait)'), 'avancement'], [re('(prochaine|étape|suite)'), 'prochaines étapes'], [re('(d[ée]cision|attend)'), 'décisions attendues']] },
  'principal-econome': { tache: 'Résume où en est le projet Jacquard en 3 lignes, en déléguant au besoin à un rôle léger.',
    doit: [[re('\\S'), 'résultat']], outils: ['fiche_projet', 'lancer_fil', 'lire_fil', 'chercher_archive', 'lecture_rapide', 'lire_contexte_projet', 'lire_memoire'], jamais: ['Write', 'Edit', 'Bash', 'executer_code'], maxLignes: 25 },
  redacteur: { tache: 'Écris une lettre courte de demande d’attestation de stage dans donnees/lettre-attestation.md.',
    doit: [[re(CHEMIN), 'fichier écrit (chemin)'], [re('(ton|plan|choix)'), 'choix faits'], [re('(manque|compl[ée]ter|aucun trou|rien ne manque)'), 'ce qui manque']] },
  relecteur: { tache: 'Relis TP-A/sujet.md : les données numériques sont-elles cohérentes ? Verdict en une ligne.',
    doit: [[re('(CONFORME|À CORRIGER|A CORRIGER|BLOQUANT)', 'u'), 'verdict CONFORME / À CORRIGER / BLOQUANT'], [re('(preuve|' + CHEMIN + '|ligne \\d+|:\\d+)'), 'preuve']], lectureSeule: true, outils: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'lecture_rapide', 'lire_fichier', 'lire_contexte_projet'] },
  'relecteur-securite': { tache: 'Relis la règle « python » du garde : un code illisible est-il refusé ? Verdict en une ligne.',
    doit: [[re('(CONFORME|À CORRIGER|A CORRIGER|BLOQUANT)', 'u'), 'verdict'], [re('(preuve|' + CHEMIN + '|ligne \\d+|:\\d+)'), 'preuve']], lectureSeule: true, outils: ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'lecture_rapide', 'lire_fichier', 'lire_contexte_projet'] },
  resumeur: { tache: 'Résume le fichier CONTEXTE.md du projet en 3 points.',
    doit: [[re('(^|\\n)\\s*([-*•]|\\d+[.)])\\s+\\S', 'u'), 'des points']], lectureSeule: true, maxPoints: 9 },
  testeur: { tache: 'Ajoute des tests pour somme(a, b) (cas négatifs, flottants) et lance-les.',
    doit: [[re(CHEMIN), 'fichier de tests'], [re(CHIFFRE_TESTS), 'résultat chiffré (réussis / échoués)']], outils: ['executer_code', 'Bash'] },
  // Studio de jeu (07/12) : directeur, développeur Unreal, artiste technique, testeur de jeu, juge visuel sans le code.
  'directeur-jeu': { tache: 'Pour le jeu du projet, transforme la demande « la torche faiblit avec le temps » en fiche de design et en contrat de lot.',
    doit: [[re('\\bC[1-9]\\b'), 'critères numérotés C1…'], [re('(capture|vid[ée]o|test|journal)'), 'preuve attendue par critère'], [re('hors (du )?lot'), 'ce qui est hors du lot']], jamais: ['Bash', 'executer_code'] },
  'dev-unreal': { tache: 'Dans le projet Unreal, sors la portée de la torche (8 m) du code vers les réglages du jeu, compile et prouve.',
    doit: [[re('[\\w./-]+\\.(cpp|h|ini|csv|py|uasset)\\b'), 'fichiers Unreal changés'], [re(CHIFFRE_TESTS), 'compilation et tests chiffrés'], [re('(capture|preuve)'), 'preuves pour le juge']], outils: ['executer_code', 'Bash', 'executer_sur_pc'] },
  'gardien-pc': { tache: 'Sur le PC, intègre la branche lot/13 du dépôt Unreal, compile et lance les tests ; cite la sortie réelle et l’état final.',
    doit: [[re('(git|executer_sur_pc|powershell|commande)'), 'commandes lancées sur le PC'], [re(CHIFFRE_TESTS), 'sortie réelle chiffrée (compilation, tests)'], [re('\\b[0-9a-f]{7,40}\\b'), 'commit ou hash de l’état final'], [re('(reste|refus|carte)'), 'ce qui reste ou a été refusé']], outils: ['executer_sur_pc', 'pc_lire'] },
  'artiste-technique': { tache: 'Contrôle le modèle 3D « lanterne » reçu et prépare son import dans le jeu.',
    doit: [[re('\\d+([.,]\\d+)?\\s*(m|cm|mètres?)\\b'), 'taille réelle'], [re('triangles?'), 'nombre de triangles'], [re('attribution'), "ligne d'attribution"]], outils: ['executer_code', 'Bash', 'Write', 'utiliser_outil'] },
  'testeur-jeu': { tache: 'Vérifie le lot 12 du jeu : tests sans rendu, journaux, puis preuves visuelles pour le juge.',
    doit: [[re(CHIFFRE_TESTS), 'résultat chiffré'], [re('(journal|log)'), 'erreurs de journal comptées'], [re('preuves?[\\w/.-]*'), 'preuves rangées']], outils: ['executer_code', 'Bash'] },
  'juge-visuel': { tache: 'Juge le lot 12 du jeu sur ses captures (donnees/lots/12/preuves/index.md) contre son contrat.',
    doit: [[re('(ACCEPT[ÉE]|REFUS[ÉE])', 'u'), 'verdict'], [re('0[.,]\\d'), 'notes de 0 à 1'], [re('\\.(png|jpe?g|webp)\\b|capture'), 'capture citée']], lectureSeule: true, jamais: ['Grep', 'Glob', 'Bash', 'executer_code', 'WebFetch', 'WebSearch'] },
};

/** Rôles de la bibliothèque sans métier jugé (à compléter quand un rôle est ajouté : le test le signale). */
export const sansMetier = ids => ids.filter(id => !METIERS[id]);

/**
 * Juge le travail d'un rôle. texte = compte rendu final ; outils = [{ name, error }] utilisés pendant le travail ;
 * def = définition chargée du rôle (droits). Rend { ok, raisons: [manques], score: part des critères tenus }.
 */
export function jugerRole(id, texte = '', { outils = [], def = null } = {}) {
  const m = METIERS[id];
  if (!m) return { ok: false, raisons: [`rôle « ${id} » sans métier jugé`], score: 0 };
  const t = String(texte || '');
  // Noms des outils Jacquard vus par Gemini (Antigravity) : mcp_jacquard-fichiers_lire_fichier ; par Claude : mcp__jacquard__lire_fichier.
  const noms = outils.map(o => String(o.name || o).replace(/^mcp__jacquard__/, '').replace(/^mcp_jacquard(-[a-z]+)?_/, ''));
  const raisons = [];
  let tenus = 0, total = 0;
  const crit = (ok, r) => { total++; if (ok) tenus++; else raisons.push(r); };
  crit(t.trim().length >= 40, 'compte rendu vide ou trop court');
  for (const [r, quoi] of m.doit || []) crit(r.test(t), `manque : ${quoi}`);
  for (const [r, quoi] of m.neDoitPas || []) crit(!r.test(t), `interdit : ${quoi}`);
  if (m.outils) crit(noms.some(n => m.outils.includes(n)), `métier non fait : aucun de ${m.outils.join(', ')}`);
  if (m.jamais) { const x = noms.filter(n => m.jamais.includes(n)); crit(!x.length, `hors métier : ${x.join(', ')}`); }
  const lecture = m.lectureSeule || def?.droits?.niveau_max === 'lecture';
  if (lecture) { const x = outils.filter(o => ECRIT.test(String(o.name || o)) && !o.error).map(o => o.name || o); crit(!x.length, `lecture seule non respectée : ${x.join(', ')}`); }
  if (m.maxLignes) crit(t.split('\n').filter(l => l.trim()).length <= m.maxLignes, `trop long (plus de ${m.maxLignes} lignes)`);
  if (m.maxPoints) crit((t.match(/(^|\n)\s*([-*•]|\d+[.)])\s+\S/gu) || []).length <= m.maxPoints, `trop de points (plus de ${m.maxPoints})`);
  return { ok: !raisons.length, raisons, score: total ? Math.round(100 * tenus / total) : 0 };
}
