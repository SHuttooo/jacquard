// Niveau d'accès et outils du modèle, visibles dans l'interface (défaut #3, 30/11, demande de l’utilisateur).
// - Niveau : Lecture / Édition / Exécution, d'où il vient (fil, fil parent, projet) ; affiché sur le bouton du niveau et
//   à côté du nom du projet dans le fil d'Ariane du haut (essai TP du 29/11 : « Études M2 » était en Lecture, personne
//   ne le voyait, et le fil des TP n'a pas pu y écrire).
// - Outils : quand le modèle choisi ne reçoit pas les outils de Jacquard (fournisseur marqué « sans_outils: true » ou
//   « outils_jacquard: false » dans config/fournisseurs.yaml, Mistral Vibe), une pastille « sans outils » s'affiche à côté du
//   sélecteur. ChatGPT / Codex reçoit les outils de Jacquard depuis le 02/12 (MCP jacquard + jacquard-fichiers), approuvés d'office
//   depuis le 04/12 : plus de pastille (elle était restée et affichait « ⚠ sans outils » à tort).
// Module PUR (aucun accès au DOM) : testé par scripts/test-niveau-modele.mjs.

export const NOMS_NIVEAU = { lecture: 'Lecture', edition: 'Édition', execution: 'Exécution' };
const RANG = ['lecture', 'edition', 'execution'];
const DESCR = {
  lecture: 'l’agent lit et cherche ; il n’écrit rien',
  edition: 'l’agent peut créer et modifier des fichiers dans le dossier du projet',
  execution: 'l’agent peut aussi lancer des commandes de la liste blanche, dans le dossier du projet',
};

/**
 * Niveau effectif d'un fil : { niveau, nom, source, plafonne }.
 * source : 'fil' (choisi pour ce fil), 'parent' (hérité du fil qui l'a lancé), 'projet', 'harnais' (plafonné).
 */
export function niveauEffectif({ thread = null, project = null, niveauMax = null } = {}) {
  let niveau = thread?.niveau || project?.niveau || 'lecture';
  let source = thread?.niveau ? (thread.parent_thread_id && RANG.indexOf(thread.niveau) < RANG.indexOf(project?.niveau || 'lecture') ? 'parent' : 'fil') : project?.niveau ? 'projet' : 'defaut';
  let plafonne = false;
  if (niveauMax && RANG.indexOf(niveau) > RANG.indexOf(niveauMax)) { niveau = niveauMax; source = 'harnais'; plafonne = true; }
  return { niveau, nom: NOMS_NIVEAU[niveau] || niveau, source, plafonne };
}

/** Étiquette du bouton de niveau et de la pastille du projet : { texte, court, titre, classe }. */
export function libelleNiveau({ thread = null, project = null, niveauMax = null, nomNiveau = null } = {}) {
  const e = niveauEffectif({ thread, project, niveauMax });
  const nom = nomNiveau || e.nom;
  const ou = project?.name ? ` « ${project.name} »` : '';
  const origine = {
    fil: `choisi pour ce fil (le projet${ou} est en ${NOMS_NIVEAU[project?.niveau] || project?.niveau || 'Lecture'})`,
    parent: `hérité du fil qui a lancé celui-ci (jamais plus que lui ; le projet${ou} est en ${NOMS_NIVEAU[project?.niveau] || project?.niveau})`,
    projet: `niveau du projet${ou}`,
    harnais: `plafonné par le harnais du projet${ou}`,
    defaut: 'niveau par défaut',
  }[e.source];
  return {
    texte: `Niveau : ${nom}`,
    court: nom,
    titre: `Niveau d’accès : ${nom} — ${DESCR[e.niveau] || ''}.\n${origine[0].toUpperCase()}${origine.slice(1)}.\nCliquer pour changer le niveau de ce fil.`,
    classe: `niv-${e.niveau}`,
    niveau: e.niveau,
    source: e.source,
  };
}

/** Fournisseur et modèle visés par le sélecteur (« auto » = premier maillon de la chaîne du rôle). */
export function cibleDuChoix(sel, { chaineAuto = [] } = {}) {
  let s = sel;
  if (!s || s === 'auto') { const f = chaineAuto[0]; s = !f ? '' : typeof f === 'string' ? f : `${Object.keys(f)[0]}:${Object.values(f)[0] ?? ''}`; }
  const [id, ...m] = String(s || '').split(':');
  return { id, modele: m.join(':') };
}

/**
 * Pastille « outils » du sélecteur de modèle : null quand le modèle a les outils de Jacquard (Claude, Gemini par
 * Antigravity, modèle local avec outils), sinon { court, titre }.
 */
export function outilsDuModele(sel, { providers = [], chaineAuto = [], niveau = 'lecture' } = {}) {
  const { id } = cibleDuChoix(sel, { chaineAuto });
  if (!id || id === 'local') return null;
  const p = providers.find(x => x.id === id);
  const nom = String(p?.nom || id).replace(/ \(.*\)$/, '');
  if (p?.sans_outils) return { court: 'sans outils', titre: `${nom} est réglé sans outils (config/fournisseurs.yaml, sans_outils) : il répond par du texte seulement, sans lire ni modifier de fichier, ni lancer de commande, ni utiliser les outils de Jacquard.` };
  if (p?.type === 'mistral-vibe') return { court: 'sans outils', titre: `${nom} ne reçoit pas les outils de Jacquard. Il lit le dossier du projet ; tout ce qui demande un accord (écriture, commande) est refusé par Vibe lui-même (politique « ask », jamais --yolo).` };
  if (p?.type === 'codex-cli' && p?.outils_jacquard === false) return { court: 'sans outils', titre: `${nom} ne reçoit pas les outils de Jacquard (fils, archive, accords, fichiers sous le garde). Il lit le dossier du projet dans son propre bac à sable${niveau === 'execution' ? ', où il peut écrire (niveau Exécution)' : ', en lecture seule (il n’écrit qu’au niveau Exécution)'}, sans réseau.` };
  return null;
}

/**
 * Un événement « fil » du serveur peut arriver APRÈS le clic de l’utilisateur avec l'ancien choix de modèle (événements dans le
 * désordre) et remettre l'étiquette sur l'ancien moteur (test réel du 06/12 : après un choix Google, l'étiquette restait
 * « ChatGPT, Codex »). Pendant `delai` ms après un choix local, ce rattrapage est ignoré. Pur.
 */
export function choixLocalRecent(choixLe, maintenant, delai = 6000) {
  return !!choixLe && maintenant - choixLe >= 0 && maintenant - choixLe < delai;
}
