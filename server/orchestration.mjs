// Orchestration visible et bornée (banc A1 orchestration / A2 visibilité, 25/11).
// Tous les fils lancés par des agents (lancer_fil, workflows) passent par ici :
//   - profondeur bornée (un fil lancé par un fil lancé par… : au plus `profondeur_max`) ;
//   - au plus `fils_simultanes` fils au travail en même temps, les suivants attendent dans une FILE (persistée en base) ;
//   - budget par fil (plafond du tour) et budget par demande (tout ce qui a été lancé depuis le dernier message de
//     l’utilisateur dans le fil racine) : au-delà, arrêt propre de toute la délégation et message clair dans le fil racine ;
//   - un instantané de tout l'arbre (états, moteur, machine, durée, jetons, coût, dernière action) pour l'interface :
//     lignes sous le message qui a lancé les fils, et vue Manager.
import { plafonnerRetour, RETOUR_MAX_TOKENS } from './delegation.mjs';
import { eurTexte } from './euros.mjs';
import { nomModeleExact } from './modele-trace.mjs';
import { memeBlocage } from './meme-blocage.mjs';
import { hostname } from 'node:os';
import { niveauHerite, NIVEAUX } from './heritage.mjs';
import { verifierDroits, niveauEnfant, outilsEnfant } from './droits.mjs';
import { createEtatDisque, fichierEtat } from './etat-disque.mjs';
import { statutFinTour, resteAFaire } from './statut-tour.mjs';
import { createRegistrePilotes } from './pilotes-registre.mjs';

export const ETATS_FIL = { file: 'en file', en_cours: 'travaille', attend: 'attend ton accord', a_relire: 'à relire', fini: 'fini', echec: 'échec', arrete: 'arrêté' };

// Titres de fils « très proches » (audit des conversations, 27/11 : 3 fils « rapport PDF TP4 » en parallèle) : mêmes mots
// significatifs à l'ordre, aux accents et aux petits mots près (Jaccard ≥ 0,6, ou l'un contient presque tout l'autre).
const PETITS_MOTS = new Set(['le', 'la', 'les', 'de', 'des', 'du', 'un', 'une', 'et', 'ou', 'pour', 'avec', 'en', 'sur', 'au', 'aux', 'dans', 'par', 'the', 'of', 'and', 'to', 'a', 'd', 'l']);
export const normTitre = x => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const motsTitre = x => new Set(normTitre(x).split(' ').filter(m => m && !PETITS_MOTS.has(m)));
export function titresProches(a, b) {
  if (!normTitre(a) || !normTitre(b)) return false;
  if (normTitre(a) === normTitre(b)) return true;
  // Variantes : « TP-A » / « TP-B », « TP3 » / « TP4 », « partie 1 » / « partie 2 » sont des fils DIFFÉRENTS (banc réel, 30/11 :
  // le 2e TP lancé en parallèle était pris pour un doublon du 1er). Repères = lettres seules et mots avec chiffres.
  const reperes = x => new Set(normTitre(x).split(' ').filter(m => /^[a-z]$/.test(m) ? !['d', 'l'].includes(m) : /\d/.test(m)));
  const ra = reperes(a), rb = reperes(b);
  if (ra.size && rb.size && ([...ra].some(m => !rb.has(m)) || [...rb].some(m => !ra.has(m)))) return false;
  const A = motsTitre(a), B = motsTitre(b);
  if (!A.size || !B.size) return false;
  const inter = [...A].filter(m => B.has(m)).length;
  const min = Math.min(A.size, B.size);
  return inter / new Set([...A, ...B]).size >= 0.6 || (min >= 2 && inter / min >= 0.8);
}

// Passage de main entre pilotes (fiche 9, 07/12) : détecte quand un fil passe le relais à un nouveau pilote
// afin de lui rattacher directement les sous-fils en cours (leur retour réveille alors le nouveau pilote).
const RE_PASSAGE_MAIN = /\b(pass[eé]r?\s+la\s+main|passage\s+de\s+main|prends?\s+la\s+main|reprends?\s+(?:la\s+main|le\s+pilotage|le\s+suivi|le\s+relais)|nouveau\s+pilote|pass[eé]r?\s+le\s+relais|prends?\s+le\s+relais|te\s+confie\s+le\s+pilotage|tu\s+pilotes|tu\s+reprends\s+le\s+pilotage)\b/i;
export const estPassageDeMain = texte => RE_PASSAGE_MAIN.test(String(texte || ''));
export function idsFilsCites(texte, candidats = []) {
  const s = String(texte || '').toLowerCase();
  if (!s || !candidats.length) return [];
  return candidats.filter(t => {
    const id = String(t?.id || '').toLowerCase();
    return id.length >= 8 && (s.includes(id) || s.includes(id.slice(0, 8)));
  });
}

export function createOrchestration({ db, runner, getRegles, notifier = () => {}, getLive = () => null, ouvrirDemande = () => {}, machine = null, fournisseurs = () => [], dossierEtat = null, simultanes = null, charge = null, remontee = null, maintenant = () => Date.now(), periodique = (f, ms) => { const m = setInterval(f, ms); m.unref?.(); return m; }, ttlPiloteMs = undefined }) {
  const R = db.raw;
  // Niveau effectif d'un fil (celui du moteur quand il est là : le fil principal de Jacquard est en Exécution).
  const niveauDe = t => (runner.niveauDe ? runner.niveauDe(t) : t?.niveau || db.getProject(t?.project_id)?.niveau || 'lecture');
  const cols = R.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
  const addCol = (c, def) => { if (!cols.includes(c)) R.exec(`ALTER TABLE threads ADD COLUMN ${c} ${def}`); };
  addCol('parent_message_id', 'INTEGER');   // message du parent sous lequel le fil s'affiche (« ╰ » dans l'interface)
  addCol('livrable_lecture', 'TEXT');       // point 8 (07/12) : seul fichier qu'un fil en Lecture peut écrire (posé par le serveur)
  addCol('outils_delegues', 'TEXT');        // outils de Jacquard donnés par le parent (JSON, server/droits.mjs) ; NULL = ceux du rôle
  addCol('profondeur', 'INTEGER');          // 0 = fil de l’utilisateur ; 1 = lancé par lui ; 2 = lancé par un fil lancé…
  addCol('vu_at', 'TEXT');                  // dernière ouverture par l’utilisateur (« à relire » tant qu'il n'a pas vu la réponse)
  addCol('etat_orch', 'TEXT');              // 'arrete' quand l'orchestration l'a arrêté (budget, dépassement)
  R.exec(`CREATE TABLE IF NOT EXISTS orch_file (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL UNIQUE, parent_thread_id TEXT,
    projet_nom TEXT, sel TEXT, role TEXT, consigne TEXT NOT NULL, author TEXT, workflow_run INTEGER, etape TEXT, cree_le TEXT NOT NULL)`);

  const iso = () => new Date().toISOString();
  const limites = () => {
    const r = getRegles() || {}, o = r.orchestration || {};
    const L = {
      profondeur_max: Number(o.profondeur_max ?? 3),
      // Réglage de l’utilisateur adapté à la mémoire et au quota (server/fils-reglables.mjs), sinon la valeur des règles.
      simultanes_max: (() => { try { const n = simultanes?.(); if (Number.isFinite(n) && n >= 1) return n; } catch {} return Math.min(Number(o.fils_simultanes ?? r.moteur?.fils_paralleles ?? 8), Number(o.fils_plafond ?? 12)); })(),
      budget_fil_usd: Number(o.budget_fil_usd ?? 3),
      budget_demande_usd: Number(o.budget_demande_usd ?? 12),
      budget_demande_bloque: o.budget_demande_bloque === true,
      fenetre_relais_s: Number(o.fenetre_relais_s ?? 25),
      // Lot 3 de l'audit tokens (07/12) : compte rendu sans urgence pendant que des fils de l'arbre du parent travaillent
      // encore → un seul réveil à la fin de l'arbre, au plus ce délai après le premier compte rendu (0 = ancien comportement).
      fenetre_relais_long_s: Number(o.fenetre_relais_long_s ?? 600),
      // Plafond par projet (29/11) : fils délégués au travail + sous-agents internes (Agent/Task) en cours dans ce projet.
      par_projet_max: Number(o.fils_par_projet ?? 8),
      // Chantiers (07/12, NAS à 12-15 de charge avec 5 chantiers ensemble) : fils lancés dans un projet à chantiers (git +
      // serveur + tests à eux) au travail en même temps ; au-delà, ou NAS chargé / charge lourde en cours, ils attendent en file.
      // 09/12 : sans réglage explicite, le nombre de chantiers suit le réglage « Fils en même temps » de l’utilisateur (plus de
      // 2 fixes, qui coupaient en deux ce qu'il avait choisi) ; la charge du NAS retient toujours un démarrage (plus bas).
      chantiers_max: o.chantiers_simultanes == null ? null : Number(o.chantiers_simultanes),
      projets_chantier: Array.isArray(o.projets_chantier) ? o.projets_chantier.map(String) : ['jacquard-next'],
    };
    L.par_projet_max = L.par_projet_max > 0 ? Math.min(L.par_projet_max, L.simultanes_max) : L.par_projet_max;
    if (L.chantiers_max == null || !Number.isFinite(L.chantiers_max)) L.chantiers_max = L.simultanes_max;
    return L;
  };
  // Agents au travail dans un projet : fils délégués en cours (ou en démarrage) et sous-agents internes en cours.
  function actifsProjet(pid) {
    let n = 0;
    for (const id of new Set([...runner.running.keys(), ...reserves])) {
      const t = thread(id); if (!t || t.project_id !== pid) continue;
      if (t.parent_thread_id) n++;
      n += (getLive(id)?.tools || []).filter(o => /^(Agent|Task)$/.test(o.name) && o.result === undefined && !o.error).length;
    }
    return n;
  }
  const thread = id => id ? db.getThread(id) : null;

  // ---------- Arbre ----------
  function profondeur(id) {
    let t = thread(id), n = 0;
    if (!t) return 0;
    if (t.profondeur != null) return t.profondeur;
    while (t?.parent_thread_id && n < 50) { t = thread(t.parent_thread_id); n++; }
    return n;
  }
  function racine(id) {
    let t = thread(id), n = 0;
    while (t?.parent_thread_id && n < 50) { const p = thread(t.parent_thread_id); if (!p) break; t = p; n++; }
    return t;
  }
  function descendants(id) {
    return R.prepare(`WITH RECURSIVE d(id) AS (SELECT id FROM threads WHERE parent_thread_id = ? UNION SELECT t.id FROM threads t JOIN d ON t.parent_thread_id = d.id)
      SELECT t.* FROM threads t JOIN d ON t.id = d.id`).all(id);
  }
  // Une « demande » = tout ce qui a été lancé depuis le dernier message de l’utilisateur dans le fil racine.
  function debutDemande(rootId) {
    const m = R.prepare(`SELECT created_at FROM messages WHERE thread_id = ? AND role = 'user' AND author NOT LIKE 'projet:%' AND author NOT IN ('jacquard', 'verificateur') ORDER BY id DESC LIMIT 1`).get(rootId);
    return m?.created_at || thread(rootId)?.created_at || '1970';
  }
  function demande(rootId) {
    const debut = debutDemande(rootId);
    const fils = descendants(rootId).filter(t => t.created_at >= debut);
    const ids = fils.map(t => t.id);
    const cout = ids.length ? R.prepare(`SELECT COALESCE(SUM(cost_equiv_usd), 0) c FROM runs WHERE started_at >= ? AND thread_id IN (${ids.map(() => '?').join(',')})`).get(debut, ...ids).c : 0;
    const p0 = profondeur(rootId);
    return { racine: rootId, debut, fils, cout, profondeur: fils.reduce((m, t) => Math.max(m, profondeur(t.id) - p0), 0) };
  }

  // ---------- File d'attente et lancement ----------
  const reserves = new Set();         // fils en train de démarrer (avant que runner.running ne les compte)
  const debuts = new Map();           // fil -> début du tour en cours (durée en direct)
  const actifs = () => new Set([...runner.running.keys()].filter(id => thread(id)?.parent_thread_id).concat([...reserves])).size;
  const enFile = () => R.prepare(`SELECT * FROM orch_file ORDER BY id`).all();
  try { R.exec(`ALTER TABLE orch_file ADD COLUMN attente TEXT`); } catch {} // raison de l'attente (chantiers, charge), visible
  /** Fils lancés au travail dans un projet à chantiers (07/12). */
  const chantiersActifs = projets => new Set([...runner.running.keys(), ...reserves].filter(id => { const t = thread(id); return t?.parent_thread_id && projets.includes(t.project_id); })).size;
  let repompe = null;
  const armerRepompe = () => { if (repompe) return; repompe = setTimeout(() => { repompe = null; try { pomper(); } catch (e) { console.error('orchestration (file, charge)', e.message); } }, 60000); repompe.unref?.(); };
  /** Fil retenu en file (chantiers ou charge) : raison notée une fois, visible dans l'activité et dans la file. */
  function retenir(row, raison) {
    if (row.attente === raison) return;
    R.prepare(`UPDATE orch_file SET attente = ? WHERE id = ?`).run(raison, row.id);
    const t = thread(row.thread_id);
    runner.logActivity({ project_id: t?.project_id, thread_id: row.thread_id, agent: 'jacquard', texte: `Fil « ${t?.title || row.thread_id} » en attente : ${raison} ; il repart seul dès que la place se libère` });
    change(t?.project_id);
  }
  let surFin = () => {};              // workflows : prévenus quand un fil se termine
  const onFin = fn => { surFin = fn; };

  // Retours au parent regroupés : tant que d'autres fils du même parent travaillent ou attendent dans la file, les
  // comptes rendus s'accumulent ; le parent est réveillé UNE fois, quand le dernier a répondu (une seule synthèse,
  // un seul tour du parent au lieu d'un par fil).
  const retours = new Map();          // parent -> [comptes rendus]
  // Fils arrêtés avec leur arbre (#70) : aucun tour automatique (relais, suite, réveil, relance) tant que l’utilisateur n'y a
  // pas écrit lui-même. En mémoire : après un redémarrage, les fils délégués gardent etat_orch = 'arrete' et les tâches
  // arrêtées sont annulées en base ; rien ne repart.
  const bloques = new Map();          // fil -> date de l'arrêt
  // Gardés sur disque (revue d'architecture du 30/11, P8) : un redémarrage pendant la fenêtre de regroupement ne perd plus
  // le compte rendu (le parent n'était jamais réveillé) ; relus par reprendreRelais() au démarrage.
  const disqueRelais = createEtatDisque(fichierEtat(dossierEtat, 'relais-en-attente.json'));
  const sauverRelais = () => disqueRelais.ecrire(Object.fromEntries([...retours].filter(([, l]) => l?.length)));
  const toursOrch = new Set();        // fils dont le tour en cours a été lancé par l'orchestration (compte rendu dans demarrer)
  const filsWorkflow = new Set();
  const filsRattaches = new Set();    // sous-fils rattachés à un nouveau pilote (passage de main, fiche 9) : réveil direct au retour
  // source = le fil qui rend compte (il peut être encore marqué « en cours » au moment de son message : on l'exclut).
  function freresActifs(parent, source = null) {
    const file = new Set(enFile().filter(r => !r.workflow_run).map(r => r.thread_id));
    const freres = R.prepare(`SELECT id FROM threads WHERE parent_thread_id = ?`).all(parent).map(x => x.id).filter(id => id !== source && !filsWorkflow.has(id));
    return freres.some(id => runner.running.has(id) || reserves.has(id) || file.has(id));
  }
  // Relais au parent (comme les projets Claude) : le parent reçoit les résultats (message interne, replié dans
  // l'interface) avec la consigne d'écrire UN court relais pour l’utilisateur (1 à 3 phrases par fil + lien), jamais de copie
  // brute. Regroupement : tant que des frères travaillent, on attend — au plus `fenetre_relais_s` secondes après le
  // premier retour (défaut 25 s), puis on envoie ce qui est arrivé ; si plus aucun frère ne travaille, envoi immédiat.
  const fenetres = new Map();         // parent -> minuteur de la fenêtre de regroupement
  const besoins = new Set();          // demandes déjà relayées (« a besoin de toi »)
  const lienFil = (pid, tid) => `#/p/${encodeURIComponent(pid)}/t/${tid}`;
  // Contrôle de preuve (server/preuve.mjs, 29/11) : le verdict est dans l'en-tête du compte rendu (le texte, lui, est coupé).
  const etiquettePreuve = p => !p || p.impossible || p.en_cours ? ''
    : p.verifie ? ' — vérifié ✓ (preuves lues par Jacquard)'
      : ` — NON VÉRIFIÉ : ${String(p.manque || 'preuve manquante').slice(0, 200)}${p.relance ? (p.tests ? ` (tests rouges : Jacquard relance ce fil avec la sortie des tests, ${p.tests.relance}/${p.tests.max} ; son retour suivra : ne le relance pas toi-même)` : ' (Jacquard relance ce fil une fois pour la preuve ; son retour suivra : ne le relance pas toi-même)') : ''}`;
  const etiquetteModele = m => !m?.exact ? '' : m.ecart ? ` — modèle : ${nomModeleExact(m.exact)} (⚠ demandé ${m.demande}, lu dans ${m.source})`
    : ` — modèle : ${nomModeleExact(m.exact)}${m.verifie ? ` (vérifié, lu dans ${m.source})` : ' (non vérifié)'}`;
  function bloc(x) {
    const lien = `[ouvrir le fil](${lienFil(x.pid, x.tid)})`;
    const pv = etiquettePreuve(x.preuve) + etiquetteModele(x.modele);
    if (x.statut === 'echec') return `⚠️ Le fil « ${x.titre} » (projet ${x.projet}) a échoué — ${lien} : ${x.texte}`;
    // Fil bloqué (02/12) : une seule fois, avec la cause et le geste attendu ; Jacquard ne le relance plus.
    if (x.statut === 'bloque') return `⏸ Le fil « ${x.titre} » (projet ${x.projet}) est BLOQUÉ — ${lien} : ${x.texte}${x.geste ? `
Geste attendu : ${x.geste}` : ''}
(Jacquard ne le relance plus tout seul ; ne le relance pas toi-même sans lever la cause.)`;
    if (x.statut === 'suite') return `↻ Suite du fil « ${x.titre} »${x.preuve?.apres_relance ? (x.preuve?.apres_tests ? ' (après la relance pour tests rouges)' : ' (après la relance pour la preuve)') : ' (après le retour de ses propres fils)'}${pv} — ${lien} :\n\n${plafonnerRetour(x.texte, (getRegles() || {}).delegation?.retour_max_tokens || RETOUR_MAX_TOKENS)}`;
    return `✓ Le fil « ${x.titre} » (projet ${x.projet}) a répondu${pv} — ${lien} :\n\n${plafonnerRetour(x.texte, (getRegles() || {}).delegation?.retour_max_tokens || RETOUR_MAX_TOKENS)}\n\n(fil ${x.tid} : relis-le avec lire_fil si besoin)`;
  }
  // Tri des réveils SANS modèle (lot 3 de l'audit tokens, 07/12 ; fil 73e39b31 : 19 réveils Opus à ~230 k en une matinée,
  // dont 3 pour un compte rendu vide, 4 en rafale en 2 min et 4 suivis de « Rien de nouveau »). Un compte rendu réveille son
  // parent tout de suite s'il est urgent (échec, blocage, question qui attend une réponse, besoin de l’utilisateur) ; sinon il
  // attend la fin des fils encore au travail dans l'arbre du parent (au plus fenetre_relais_long_s) pour UN seul réveil. Un
  // lot qui n'apporte rien (« rien de nouveau ») est rangé dans le fil sans tour de modèle : lisible au réveil suivant.
  const RE_URGENT = /(besoin de (toi|ton accord|proprio)|attend (ta|une) r[ée]ponse|bloqu[ée]|[ée]chou|impossible|refus[ée]|question pour|en attente de toi)/i;
  const RE_RIEN = /^\s*(rien de nouveau|toujours rien|pas de nouveau|aucune nouveaut[ée]|toujours en cours|rien [àa] signaler|j'attends (encore|toujours|le retour)|le pilote (attend|travaille) (encore|toujours))/i;
  const urgent = x => !!x?.attendu || x?.statut === 'echec' || x?.statut === 'bloque' || RE_URGENT.test(String(x?.texte || '').slice(0, 2000));
  const sansNouveau = x => (x?.statut === 'ok' || x?.statut === 'suite') && !urgent(x) && String(x.texte || '').length < 600 && RE_RIEN.test(String(x.texte || ''));
  const longues = new Set();          // parents dont la fenêtre en cours est la longue (fin de l'arbre)
  // Un fil de l'arbre du parent (fils, petits-fils…) travaille, démarre ou attend dans la file. La source est exclue (encore
  // marquée « en cours » au moment de son compte rendu), pas ses propres sous-fils.
  function arbreActif(parent, source = null) {
    const file = new Set(enFile().filter(r => !r.workflow_run).map(r => r.thread_id));
    return descendants(parent).some(d => d.id !== source && !filsWorkflow.has(d.id) && (runner.running.has(d.id) || reserves.has(d.id) || file.has(d.id)));
  }
  const CONSIGNE_RELAIS = `Fais d'abord la suite qui t'incombe (synthèse, relance, délégation). Puis, pour l’utilisateur, UN seul message court : pour chaque fil, le résultat en 1 à 3 phrases avec son lien (ex. [titre](${'#/p/…/t/…'})), et ce qui reste ou a échoué. Jamais de copie brute des sorties ni de progression.`;
  function envoyer(parent) {
    clearTimeout(fenetres.get(parent)); fenetres.delete(parent); longues.delete(parent);
    const l = retours.get(parent);
    if (!l?.length) return;
    retours.delete(parent);
    sauverRelais();
    if (bloques.has(parent)) return; // parent arrêté (#70) : pas de réveil
    // La consigne de relais va à l'agent (consigne système du tour), pas dans le texte affiché à l’utilisateur (essai TP4).
    // ranger (lot 3) : rien de nouveau dans tout le lot → message rangé dans le fil, aucun tour de modèle.
    notifier(parent, l.length === 1 ? bloc(l[0]) : `${l.length} fils ont répondu :\n\n${l.map(bloc).join('\n\n---\n\n')}`, CONSIGNE_RELAIS, { reveil: l.some(x => x.attendu || x.repris), ...(l.every(sansNouveau) && !l.some(x => x.repris) ? { ranger: true } : {}) }); // repris (point 23) : toujours un réveil
  }
  // Dernier compte rendu relayé par fil : le même blocage redit (relances sans progrès) n'est plus relayé (02/12, fil DCA).
  const derniersRelais = new Map(); // tid → { texte, at }
  function rendre(parent, item, source = null) {
    // Arbre arrêté (#70) : un fil arrêté ne réveille pas son parent, et un parent arrêté n'est pas réveillé.
    if (item != null && (bloques.has(item.tid) || bloques.has(parent) || excluDuRelaisPilote(thread(item.tid), parent))) return;
    if (item != null && (item.statut === 'ok' || item.statut === 'suite')) {
      // Compte rendu vide (lot 3) : rien à relayer, aucun réveil (3 tours Opus à ~210 k pour un « ↻ Suite … : » vide le 07/12).
      if (!String(item.texte || '').trim()) {
        runner.logActivity({ project_id: thread(parent)?.project_id, thread_id: parent, agent: 'jacquard', texte: `Compte rendu vide du fil « ${item.titre} » : rien à relayer, pas de réveil` });
        if (retours.get(parent)?.length && !fenetres.has(parent) && !arbreActif(parent, source)) envoyer(parent);
        return;
      }
      const cle = `${parent}:${item.tid}`;
      const d = derniersRelais.get(cle);
      // Même blocage = même texte ET même verdict de preuve : « non vérifié » puis « vérifié ✓ » après la relance est une
      // nouvelle, elle remonte toujours (test-preuve).
      const verdict = item.preuve ? !!item.preuve.verifie : null;
      if (d && Date.now() - d.at < 6 * 3600e3 && d.verdict === verdict && memeBlocage(d.texte, item.texte)) {
        runner.logActivity({ project_id: thread(parent)?.project_id, thread_id: parent, agent: 'jacquard', texte: `Compte rendu du fil « ${item.titre} » identique au précédent (même blocage) : pas relayé une deuxième fois` });
        return;
      }
      derniersRelais.set(cle, { texte: item.texte, at: Date.now(), verdict }); if (derniersRelais.size > 500) derniersRelais.delete(derniersRelais.keys().next().value);
    }
    if (item != null) { const l = retours.get(parent) || []; l.push({ ...item, recu_le: item.recu_le || iso() }); retours.set(parent, l); sauverRelais(); }
    const l = retours.get(parent);
    if (!l?.length) return;
    const L = limites();
    const presse = l.some(urgent);
    // Compte rendu urgent pendant la longue attente : retour à la fenêtre courte (ou à l'envoi direct).
    if (presse && longues.has(parent)) { clearTimeout(fenetres.get(parent)); fenetres.delete(parent); longues.delete(parent); }
    // Coordinateur (conversation principale, Pilote) : un compte rendu sans action attendue y est seulement rangé, sans tour
    // (index.mjs › reveiller) ; le retenir ne gagnerait rien et cacherait le résultat partiel à l’utilisateur.
    const long = !presse && L.fenetre_relais_long_s > 0 && thread(parent)?.kind !== 'coordinateur' && arbreActif(parent, source);
    if (long || freresActifs(parent, source)) {
      const s = long ? L.fenetre_relais_long_s : Number(L.fenetre_relais_s);
      if (!fenetres.has(parent)) { const m = setTimeout(() => { try { envoyer(parent); } catch (e) { console.error('orchestration (relais)', e.message); } }, s * 1000); m.unref?.(); fenetres.set(parent, m); if (long) longues.add(parent); }
      if (item != null) runner.logActivity({ project_id: thread(parent)?.project_id, thread_id: parent, agent: 'jacquard', texte: long ? `Compte rendu reçu (${l.length}), sans urgence : un seul réveil quand les fils encore au travail auront fini (au plus ${Math.round(s / 60)} min)` : `Compte rendu reçu (${l.length}) : relais regroupé avec les autres fils (au plus ${s} s)` });
      return;
    }
    envoyer(parent);
  }
  /** Au démarrage : comptes rendus restés en attente (redémarrage pendant le regroupement), plus vieux que 24 h écartés.
   *  Rend le nombre de comptes rendus repris ; chaque parent est réveillé comme avant (tout de suite si aucun frère ne travaille). */
  function reprendreRelais({ maxAgeMs = 24 * 3600e3 } = {}) {
    const lus = disqueRelais.lire();
    let n = 0;
    for (const [parent, l] of Object.entries(lus)) {
      const frais = (Array.isArray(l) ? l : []).filter(x => x && Date.now() - Date.parse(x.recu_le || 0) < maxAgeMs);
      if (!frais.length || !thread(parent)) continue;
      const deja = retours.get(parent) || [];
      // Point 23 (07/12) : un compte rendu repris après un redémarrage réveille le parent, comme un compte rendu attendu.
      retours.set(parent, [...frais.filter(x => !deja.some(d => d.tid === x.tid && d.recu_le === x.recu_le)).map(x => ({ ...x, repris: true })), ...deja]);
      n += frais.length;
    }
    sauverRelais();
    for (const parent of [...retours.keys()]) {
      try { runner.logActivity({ project_id: thread(parent)?.project_id, thread_id: parent, agent: 'jacquard', texte: `Comptes rendus repris après un redémarrage (${retours.get(parent).length}) : relais au fil parent` }); rendre(parent, null); }
      catch (e) { console.error('orchestration (relais repris)', e.message); }
    }
    return n;
  }
  const metaDe = m => { let x = m?.meta; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { x = {}; } } return x || {}; };
  // Modèle exact du dernier tour du fil (02/12, server/modele-trace.mjs) : le coordinateur peut dire « fait avec Gemini 4 Neon ».
  const modeleDe = u => u?.modele ? { exact: u.modele, verifie: !!u.modele_verifie, source: u.modele_source || null, ...(u.modele_ecart ? { ecart: u.modele_ecart, demande: u.modele_demande } : {}) } : null;
  const item = (t, statut, texte, projet, preuve = null, usage = null) => ({ titre: t.title, projet: projet || db.getProject(t.project_id)?.name || t.project_id, pid: t.project_id, tid: t.id, statut, texte: String(texte || ''), preuve, modele: modeleDe(usage) });

  function excluDuRelaisPilote(t, parent) {
    if (!parent || !t || (!t.hors_pilote && !t.incognito && !db.filDeLigneePrivee?.(t))) return false;
    const dest = thread(parent);
    return dest?.kind === 'coordinateur' && dest.project_id === t.project_id && !!db.getProject(t.project_id)?.parent_id;
  }

  function compteRenduPilote(t, { texte, message, erreur, destinataire = null } = {}) {
    const courant = thread(t.id);
    // Un tour privé au départ ou depuis son lancement ne remonte jamais.
    if (t.incognito || t.hors_pilote || courant?.project_id !== t.project_id) return;
    const pilote = db.piloteDuFil?.(courant);
    if (!pilote || pilote === destinataire || (!erreur && !String(texte || message?.content || '').trim())) return;
    const meta = metaDe(message);
    const bilan = item(courant, erreur ? 'echec' : 'ok', erreur || texte || message.content, null, meta.preuve, meta.usage);
    rendre(pilote, { ...bilan, attendu: !sansNouveau(bilan) }, courant.id);
    return true;
  }

  function demarrer(row) {
    const t = thread(row.thread_id);
    R.prepare(`DELETE FROM orch_file WHERE id = ?`).run(row.id);
    if (!t || t.etat_orch === 'arrete') return;
    reserves.add(t.id);
    if (row.workflow_run) filsWorkflow.add(t.id);
    toursOrch.add(t.id);
    // Passage de main (fiche 9, 07/12) : mémorise si le retour vise le parent du fil (pas un tiers via ecrire_a_un_fil).
    // Si le fil est rattaché à un nouveau pilote pendant son tour, on relit parent_thread_id à la fin pour le réveiller lui.
    const parentInitial = t.parent_thread_id || null;
    const retourAuParent = !row.parent_thread_id || row.parent_thread_id === parentInitial;
    const promesse = runner.runTurn({ thread: t, sel: row.sel || 'auto', role: row.role || 'chat', text: row.consigne, author: row.author || 'jacquard', relaisOrchestration: true });
    reserves.delete(t.id);
    promesse.finally(() => toursOrch.delete(t.id)).catch(() => {});
    const cloreRappelSecours = (parentId, filId) => {
      try { R.prepare(`UPDATE rappels SET fait = 1 WHERE fait = 0 AND thread_id = ? AND condition LIKE ?`).run(parentId, `%"fil":"${filId}"%`); } catch {}
    };
    promesse
      .then(r => {
        const texte = String(r?.message?.content || '');
        const courant = thread(t.id) || t;
        const destParent = retourAuParent ? (courant.parent_thread_id || row.parent_thread_id) : row.parent_thread_id;
        const rattache = (retourAuParent && !!destParent && destParent !== parentInitial) || filsRattaches.delete(t.id);
        surFin({ thread: courant, ok: true, texte, row });
        compteRenduPilote(t, { texte, message: r?.message, destinataire: row.workflow_run ? null : destParent });
        // Réponse à un message d'un autre fil (ecrire_a_un_fil, auteur « fil:<id> ») ou sous-fil rattaché : RÉVEILLE le destinataire.
        const attendu = String(row.author || '') === `fil:${destParent}` || rattache || (!!destParent && db.piloteDuFil?.(courant) === destParent);
        // Mémoire en arbre (M1, 01/12) : ce que le sous-fil a établi va dans le carnet de son VRAI parent (pas d'un fil
        // qui lui a seulement écrit), sans modèle ; jamais incognito, sensible ni N3 (server/carnet.mjs remonterAuParent).
        if (remontee && texte && destParent && !row.workflow_run && destParent === courant.parent_thread_id && !excluDuRelaisPilote(courant, destParent)) { try { remontee(courant, texte); } catch (e) { console.error('orchestration (remontée au carnet)', e.message); } }
        if (destParent && !row.workflow_run) {
          cloreRappelSecours(destParent, t.id);
          rendre(destParent, { ...item(courant, 'ok', texte, row.projet_nom, metaDe(r?.message).preuve || null, metaDe(r?.message).usage), ...(attendu ? { attendu: true } : {}) }, t.id);
        }
        try { pilotes.nettoyerFil(t.id); } catch {}
      })
      .catch(e => {
        runner.emit({ type: 'error', thread_id: t.id, project_id: t.project_id, error: e.message });
        const courant = thread(t.id) || t;
        const destParent = retourAuParent ? (courant.parent_thread_id || row.parent_thread_id) : row.parent_thread_id;
        const rattache = (retourAuParent && !!destParent && destParent !== parentInitial) || filsRattaches.delete(t.id);
        surFin({ thread: courant, ok: false, texte: e.message, row });
        if (!e.arrete) compteRenduPilote(t, { erreur: e.message, destinataire: row.workflow_run ? null : destParent });
        if (destParent && !row.workflow_run) {
          cloreRappelSecours(destParent, t.id);
          rendre(destParent, { ...item(courant, 'echec', e.message, row.projet_nom), ...(String(row.author || '') === `fil:${destParent}` || rattache ? { attendu: true } : {}) }, t.id);
        }
        try { pilotes.nettoyerFil(t.id); } catch {}
      })
      .finally(() => { setTimeout(() => { try { pomper(); } catch (e) { console.error('orchestration (file)', e.message); } }, 20); change(t.project_id); });
  }
  // Priorité aux demandes directes de l’utilisateur (#69, 30/11) : un fil dont la racine est une conversation de l’utilisateur passe
  // devant les fils de fond (routines, Évolution, audits, conseils bourse : racine sans message de l’utilisateur, ou tâche de
  // fond). Et quand le fond occupe déjà toutes les places, une demande directe en prend une de plus (jamais l'inverse).
  const ORIGINE_FOND = /^(routine|pilote-evolution|role|bourse)[:-]/;
  function estFondFil(id) {
    const r = racine(id); if (!r) return true;
    try { const tk = R.prepare(`SELECT origine FROM tasks WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(r.id); if (tk && ORIGINE_FOND.test(String(tk.origine || ''))) return true; } catch {}
    return !R.prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND author = 'proprio' LIMIT 1`).get(r.id);
  }
  const fondActif = () => [...runner.running.keys()].some(id => thread(id)?.parent_thread_id && estFondFil(id));
  function fileOrdonnee() {
    const l = enFile().map(row => ({ row, fond: estFondFil(row.thread_id) }));
    return l.sort((a, b) => (a.fond - b.fond) || (a.row.id - b.row.id));
  }
  function pomper() {
    if (runner.arretEnCours) return; // arrêt propre de Jacquard en cours : la file attend le redémarrage (elle est en base)
    const { simultanes_max, par_projet_max, chantiers_max, projets_chantier } = limites();
    let retenu = false;
    for (const { row, fond } of fileOrdonnee()) {
      if (actifs() >= simultanes_max && (fond || actifs() >= simultanes_max + 1 || !fondActif())) { if (fond) break; continue; }
      // Projet déjà à son plafond : ce fil attend, un fil d'un autre projet peut passer devant.
      const pid = thread(row.thread_id)?.project_id;
      if (pid && par_projet_max > 0 && actifsProjet(pid) >= par_projet_max) continue;
      // Chantier (07/12) : au plus chantiers_max à la fois, et aucun démarrage sur un NAS chargé. Une charge lourde (verrou de
      // lourd.sh) ne retient plus le démarrage (09/12, fiche 006b7053202e) : le codage n'en est pas une, ses tests y passent.
      if (pid && projets_chantier.includes(pid)) {
        let raison = null; const n = chantiersActifs(projets_chantier);
        if (chantiers_max > 0 && n >= chantiers_max) raison = `${n} chantier(s) déjà au travail (au plus ${chantiers_max} à la fois)`;
        else if (charge) { let e = null; try { e = charge.etat({ codage: true }); } catch {} if (e && !e.libre) raison = e.raison; } // codage : seuls ses tests prennent le verrou lourd (09/12)
        if (raison) { retenir(row, raison); retenu = true; continue; }
      }
      demarrer(row);
    }
    if (retenu) armerRepompe(); // la charge ne prévient pas quand elle redescend : nouvel essai dans une minute
  }

  const pilotes = createRegistrePilotes({ db, runner, enFile, reserves, descendants, maintenant, ...(ttlPiloteMs != null ? { ttlInactifMs: ttlPiloteMs } : {}) });

  class Refus extends Error { constructor(status, message, extra = null) { super(message); this.status = status; if (extra && typeof extra === 'object') Object.assign(this, extra); } }
  /**
   * Lance un fil (ou le met en file). from = projet de l'appelant, th = fil appelant (parent), cible = projet du fil.
   * Renvoie { fil, projet, titre, profondeur, en_file, position, compteur } ; lève Refus (status, message clair) sinon.
   */
  function lancer({ from, th = null, cible, titre, but = '', consigne, sel = 'auto', role = 'chat', author = null, workflow_run = null, etape = null, parent_message_id = null, surFil = null, droits = null, livrable = null, livrableLecture = null, pilote = false, passer_la_main = false, lecture_seule = false, roleDef = null }) {
    const L = limites();
    if (!String(consigne || '').trim()) throw new Refus(400, 'consigne vide');
    // Registre « qui pilote quoi » (fiche 10, 07/12) : un seul pilote actif par projet ou livrable.
    const estPassage = passer_la_main === true || estPassageDeMain(`${titre || ''} ${but || ''} ${consigne || ''}`);
    const vPilote = pilotes.verifierLancement({
      appelantId: th, projectId: cible?.id, livrable, titre: titre || but || '', but, consigne,
      roleDef, passerLaMain: estPassage, pilote: pilote === true, lectureSeule: lecture_seule === true,
    });
    if (!vPilote.ok) {
      runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Lancement refusé (pilote unique) : ${vPilote.message}`, niveau: 'alerte' });
      throw new Refus(409, vPilote.message, { pilote_actif: vPilote.pilote, raison: vPilote.raison });
    }
    const p = th ? profondeur(th) + 1 : 1;
    if (p > L.profondeur_max) {
      const msg = `profondeur maximale atteinte (${L.profondeur_max}) : ce fil est déjà à la profondeur ${p - 1}, il ne peut plus déléguer. Fais ce travail toi-même, ou rends compte à ton parent de ce qui reste à faire.`;
      runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Délégation refusée : ${msg}`, niveau: 'alerte' });
      change(from, { alerte: `Profondeur ${L.profondeur_max} atteinte : délégation refusée` });
      throw new Refus(409, msg);
    }
    // Plus de plafond de budget par demande (26/11, décision de l’utilisateur) : le coût reste compté et affiché, l'agent le voit
    // (bloc <consommation>) et décide ; seul le filet (filet.mjs) arrête un vrai emballement. Réactivable : budget_demande_bloque: true.
    if (th && L.budget_demande_bloque) {
      const r = racine(th), d = demande(r.id);
      if (d.cout >= L.budget_demande_usd) {
        const msg = `budget de la demande épuisé (${eurTexte(d.cout)} sur ${eurTexte(L.budget_demande_usd)}) : aucun nouveau fil. Rends compte de ce qui est fait et de ce qui reste.`;
        runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Délégation refusée : ${msg}`, niveau: 'alerte' });
        throw new Refus(402, msg);
      }
    }
    // Héritage (B3) : jamais plus de droits que le fil qui délègue (min de son niveau et du plafond du projet cible).
    const parentT = th ? thread(th) : null;
    // Droits délégués (30/11) : ce que le parent donne, jamais plus que ce qu'il a (niveau effectif, outils délégués à lui).
    let outilsParent = null; try { outilsParent = parentT?.outils_delegues ? JSON.parse(parentT.outils_delegues) : null; } catch {}
    const d = verifierDroits(droits, { niveau: parentT ? niveauDe(parentT) : 'execution', outils: outilsParent });
    if (!d.ok) throw new Refus(403, d.erreur);
    // Audit du 30/11 (Études M2 en Lecture : le coordinateur ne pouvait pas y lancer les TP) : un niveau DONNÉ par le parent
    // (déjà vérifié ≤ le sien) vaut pour ce fil même au-dessus du niveau du projet cible ; c'est le parent qui en répond.
    // Le harnais du projet (niveau_max) et le garde (envois, suppressions, secrets) restent au-dessus de tout.
    let niveau = d.niveau ? (d.niveau === (cible.niveau || 'lecture') ? null : d.niveau)
      : niveauEnfant(parentT ? niveauHerite(niveauDe(parentT), cible.niveau) : null, null, cible.niveau);
    // 08/12 (Astrolab, cartes Q263-Q270 ; fiche c5353d667b49) : sans niveau donné, l'enfant d'un fil en Édition ou plus
    // tombait au niveau du projet (souvent Lecture) : chaque commande PC réversible devenait une carte. Il travaille
    // désormais en Édition (jamais plus que son parent ; l'Exécution reste à donner explicitement).
    if (!d.niveau && !niveau && parentT && NIVEAUX.indexOf(niveauDe(parentT)) >= 1 && NIVEAUX.indexOf(cible.niveau || 'lecture') < 1) niveau = 'edition';
    const outils = parentT ? outilsEnfant(outilsParent, d.outils) : d.outils;
    const t = db.createThread({ project_id: cible.id, title: String(titre || consigne).replace(/\s+/g, ' ').slice(0, 60), niveau });
    if (niveau) runner.logActivity({ project_id: cible.id, thread_id: t.id, agent: 'jacquard', texte: `Niveau ${d.niveau ? 'donné' : 'hérité'} par le fil parent : ${niveau} (projet en ${cible.niveau || 'lecture'})` });
    if (outils) {
      R.prepare('UPDATE threads SET outils_delegues = ? WHERE id = ?').run(JSON.stringify(outils), t.id);
      t.outils_delegues = JSON.stringify(outils);
      runner.logActivity({ project_id: cible.id, thread_id: t.id, agent: 'jacquard', texte: `Outils donnés par le fil parent : ${outils.join(', ') || 'aucun en plus du socle'}` });
    }
    R.prepare('UPDATE threads SET parent_thread_id = ?, profondeur = ?, parent_message_id = ? WHERE id = ?').run(th, p, parent_message_id, t.id);
    if (livrableLecture && (niveau || cible.niveau || 'lecture') === 'lecture') { R.prepare('UPDATE threads SET livrable_lecture = ? WHERE id = ?').run(String(livrableLecture).slice(0, 300), t.id); t.livrable_lecture = String(livrableLecture).slice(0, 300); runner.logActivity({ project_id: cible.id, thread_id: t.id, agent: 'jacquard', texte: `Fil en Lecture : il n'écrit que son livrable ${t.livrable_lecture}` }); }
    Object.assign(t, { parent_thread_id: th, profondeur: p, parent_message_id });
    // Lot 7 (rôles) : réglages du fil posés AVANT son premier tour (ex. rôle de la bibliothèque, qui restreint ses outils).
    if (surFil) surFil(t);
    runner.emit({ type: 'thread', thread: t });
    R.prepare(`INSERT INTO orch_file(thread_id, parent_thread_id, projet_nom, sel, role, consigne, author, workflow_run, etape, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(t.id, th, cible.name, sel || 'auto', role || 'chat', String(consigne), author || `projet:${from}`, workflow_run, etape, iso());
    const avant = actifs();
    pomper();
    pilotes.enregistrerApresLancement({
      threadId: t.id, appelantId: th, projectId: cible.id, livrable,
      titre: t.title, but, consigne, roleDef, passerLaMain: estPassage, pilote: pilote === true, lectureSeule: lecture_seule === true,
    });
    const fileApres = enFile(), reste = fileApres.findIndex(x => x.thread_id === t.id), attenteRaison = reste >= 0 ? fileApres[reste].attente || null : null;
    if (reste >= 0 && !attenteRaison) runner.logActivity({ project_id: from, thread_id: th, agent: 'jacquard', texte: `Fil en file d'attente (${avant}/${L.simultanes_max} déjà au travail) : ${t.title}` });
    change(cible.id);
    return { fil: t.id, projet: cible.id, titre: t.title, profondeur: p, en_file: reste >= 0, position: reste >= 0 ? reste + 1 : 0, ...(attenteRaison ? { attente: attenteRaison } : {}), compteur: compteur(th ? racine(th).id : t.id) };
  }

  /**
   * Relance d'un fil délégué déjà existant (chien de garde, server/chien-de-garde.mjs) : il repasse par la file (plafond de
   * fils simultanés, priorité aux demandes de l’utilisateur) et son compte rendu revient à son parent à la fin, comme au lancement.
   * Refusé pour un fil arrêté (bloques, etat_orch) ou déjà au travail / en file. Rend true si le fil est en file ou parti.
   */
  // retourA (01/12) : fil qui reçoit le compte rendu à la fin du tour (défaut : le parent). Utilisé par ecrire_a_un_fil : le
  // fil qui a écrit est réveillé par la réponse, sans avoir à dire qu'il l'attend ni à programmer de rappel.
  function relancer(t, consigne, { sel = 'auto', author = 'jacquard', retourA = null } = {}) {
    t = t?.id ? thread(t.id) : null;
    if (!t || !String(consigne || '').trim() || bloques.has(t.id) || t.etat_orch === 'arrete' || runner.running.has(t.id) || reserves.has(t.id)) return false;
    if (R.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ?`).get(t.id)) return false;
    const projet = db.getProject(t.project_id);
    R.prepare(`INSERT INTO orch_file(thread_id, parent_thread_id, projet_nom, sel, role, consigne, author, workflow_run, etape, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`)
      .run(t.id, retourA || t.parent_thread_id || null, projet?.name || t.project_id, sel || 'auto', 'chat', String(consigne), author, iso());
    pomper();
    change(t.project_id);
    return true;
  }

  // ---------- Arrêt propre ----------
  const arretes = new Set();
  function arreterDemande(rootId, raison) {
    const d = demande(rootId);
    const cle = `${rootId}:${d.debut}`;
    if (arretes.has(cle)) return false;
    arretes.add(cle);
    let n = 0;
    for (const t of d.fils) {
      const enAttente = R.prepare(`DELETE FROM orch_file WHERE thread_id = ?`).run(t.id).changes;
      if (runner.running.has(t.id) || enAttente) { R.prepare(`UPDATE threads SET etat_orch = 'arrete' WHERE id = ?`).run(t.id); runner.stop(t.id); n++; }
      try { pilotes.liberer(t.id, 'arrete'); } catch {}
    }
    const root = thread(rootId);
    const m = db.addMessage({ thread_id: rootId, role: 'user', author: 'jacquard', content: `⏹ Arrêt propre de la délégation : ${raison}. ${n} fil(s) arrêté(s) ; ce qui était fait reste dans leurs fils (vue Manager).`, meta: { orchestration: { arret: raison } } });
    runner.emit({ type: 'message', thread_id: rootId, project_id: root?.project_id, message: m });
    runner.logActivity({ project_id: root?.project_id, thread_id: rootId, agent: 'jacquard', texte: `Arrêt propre : ${raison}`, niveau: 'alerte' });
    change(root?.project_id);
    return true;
  }

  /** Arrête un fil (en cours ou en file) à la demande d'un agent ou de l’utilisateur ; rien n'est supprimé, ce qui est fait reste. */
  function arreterFil(id, { par = 'Jacquard', raison = '' } = {}) {
    const t = thread(id); if (!t) return { ok: false, error: 'fil introuvable' };
    const enAttente = R.prepare(`DELETE FROM orch_file WHERE thread_id = ?`).run(id).changes;
    const enCours = runner.running.has(id);
    R.prepare(`UPDATE threads SET etat_orch = 'arrete' WHERE id = ?`).run(id);
    if (enCours) runner.stop(id);
    try { runner.clearQueue?.(id); } catch {}
    try { pilotes.liberer(id, 'arrete'); } catch {}
    const m = db.addMessage({ thread_id: id, role: 'user', author: 'jacquard', content: `⏹ Fil arrêté par ${par}${raison ? ` : ${String(raison).slice(0, 300)}` : ''}. Ce qui était fait reste dans ce fil.`, meta: { orchestration: { arret: raison || 'demande' } } });
    runner.emit({ type: 'message', thread_id: id, project_id: t.project_id, message: m });
    runner.logActivity({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: `Fil arrêté par ${par}${raison ? ` : ${raison}` : ''}`, niveau: 'info' });
    change(t.project_id);
    return { ok: true, fil: id, titre: t.title, etait: enCours ? 'en cours' : enAttente ? 'en file' : 'déjà à l’arrêt' };
  }

  // ---------- Arrêt d'un arbre entier et « tout arrêter » (#70, 30/11) ----------
  // Avant : arreter_fil n'arrêtait qu'UN fil ; ses sous-fils continuaient, et le compte rendu du fil arrêté réveillait son
  // parent (qui relançait). Désormais : le fil et tous ses descendants (tours en cours, file d'attente, messages en file,
  // relais retenus) s'arrêtent ensemble, et aucun ne repart seul (bloques, vérifié par runner avant tout tour automatique).
  /** Fil + descendants. sauf = un fil à ne pas interrompre (l'appelant : il finit son tour). Rend { ids, arretes, ... }. */
  function arreterArbre(id, { par = 'L’utilisateur', raison = '', sauf = null, message = true } = {}) {
    const t = thread(id); if (!t) return { ok: false, error: 'fil introuvable' };
    const ids = [id, ...descendants(id).map(x => x.id)];
    const out = { ok: true, fil: id, titre: t.title, ids, arretes: [], en_cours: 0, en_file: 0 };
    for (const x of ids) {
      if (x === sauf) continue;
      bloques.set(x, iso());
      const tx = thread(x);
      const enAttente = R.prepare(`DELETE FROM orch_file WHERE thread_id = ?`).run(x).changes;
      const enCours = runner.running.has(x) || reserves.has(x);
      if (tx?.parent_thread_id) R.prepare(`UPDATE threads SET etat_orch = 'arrete' WHERE id = ?`).run(x);
      if (runner.running.has(x)) runner.stop(x);
      try { runner.clearQueue?.(x); } catch {}
      try { pilotes.liberer(x, 'arrete'); } catch {}
      if (retours.has(x)) { retours.delete(x); clearTimeout(fenetres.get(x)); fenetres.delete(x); }
      if (enCours) out.en_cours++; if (enAttente) out.en_file++;
      if (enCours || enAttente) out.arretes.push({ id: x, titre: tx?.title || '', etait: enCours ? 'en cours' : 'en file' });
    }
    sauverRelais();
    if (message) {
      const n = out.arretes.length;
      const m = db.addMessage({ thread_id: id, role: 'user', author: 'jacquard', content: `⏹ Arrêté par ${par}${raison ? ` : ${String(raison).slice(0, 300)}` : ''} — ce fil et ses ${ids.length - 1} sous-fil(s) ; ${n} travail(s) interrompu(s). Rien ne repart tout seul ; ce qui était fait reste dans les fils.`, meta: { orchestration: { arret: raison || 'arbre', arbre: ids.length } } });
      runner.emit({ type: 'message', thread_id: id, project_id: t.project_id, message: m });
    }
    runner.logActivity({ project_id: t.project_id, thread_id: id, agent: 'jacquard', texte: `Arbre arrêté par ${par} : ${ids.length} fil(s), ${out.en_cours} en cours, ${out.en_file} en file${raison ? ` (${raison})` : ''}`, niveau: 'info' });
    change(t.project_id);
    return out;
  }
  /** Tout arrêter : chaque arbre qui a quelque chose en cours ou en file (fils visibles seulement), depuis sa racine. */
  function toutArreter({ par = 'L’utilisateur', raison = 'tout arrêter', visible = () => true, sauf = null } = {}) {
    const racines = new Set();
    for (const id of [...runner.running.keys(), ...enFile().map(r => r.thread_id), ...reserves]) {
      const tt = thread(id); if (!tt || !visible(tt.project_id)) continue;
      racines.add(racine(id)?.id || id);
    }
    const arbres = [...racines].map(r => arreterArbre(r, { par, raison, sauf, message: r !== sauf }));
    return { ok: true, arbres: arbres.length, fils: arbres.flatMap(a => a.ids || []), arretes: arbres.flatMap(a => a.arretes || []) };
  }
  const estBloque = id => bloques.has(id);
  /** l’utilisateur écrit dans un fil : lui et ses descendants peuvent de nouveau travailler seuls. */
  function lever(id) {
    if (!bloques.size) return;
    bloques.delete(id);
    for (const d of descendants(id)) bloques.delete(d.id);
  }
  // Vérifié par le moteur avant chaque tour : un tour automatique (auteur autre que l’utilisateur) d'un fil arrêté est refusé.
  const gardeArret = (id, author) => { if (author === 'proprio') { lever(id); return false; } return bloques.has(id); };
  try { runner.ajouterGardeArret?.(gardeArret); } catch {}

  // ---------- Événements : rattacher les fils au message qui les a lancés, budget, mises à jour en direct ----------
  const minuteurs = new Map();
  function change(project_id, extra = {}) {
    const k = project_id || '_';
    clearTimeout(minuteurs.get(k));
    minuteurs.set(k, setTimeout(() => { minuteurs.delete(k); runner.emit({ type: 'orchestration', project_id, ...extra }); }, extra.alerte ? 0 : 250));
  }
  function suiteAuParent(t, message) {
    const dernierUser = R.prepare(`SELECT author FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1`).get(t.id);
    if (dernierUser && dernierUser.author !== 'proprio' && !String(dernierUser.author).startsWith('projet:'))
      rendre(t.parent_thread_id, item(t, 'suite', message.content, null, metaDe(message).preuve || null, metaDe(message).usage), t.id);
  }
  // « A besoin de toi » sans doublon (audit du 30/11 : TP3 et TP4 empilaient une ligne par carte dans la conversation
  // principale) : UNE ligne par fil, mise à jour en place (nombre de demandes en attente, la dernière), puis « plus rien en
  // attente » quand tout est traité. Une nouvelle ligne n'apparaît que si la précédente du fil date de plus de 2 h ou
  // n'est plus parmi les 30 derniers messages de la conversation (sinon personne ne la verrait).
  const lignesBesoin = new Map();   // fil -> { racine, msgId, titre, pid, ouvertes: Map(cle -> quoi), faites, quand }
  const ecrireBesoin = L => {
    const n = L.ouvertes.size, dernier = [...L.ouvertes.values()].pop();
    const lien = `[ouvrir le fil](${lienFil(L.pid, L.fil)})`;
    const texte = n ? `⏸ Le fil « ${L.titre} » a besoin de toi : ${n > 1 ? `${n} demandes en attente (dernière : ${String(dernier || '').slice(0, 220)})` : String(dernier || '').slice(0, 300)}${L.faites ? ` · ${L.faites} déjà traitée${L.faites > 1 ? 's' : ''}` : ''} — ${lien} (ou Alt+J).`
      : `✓ Le fil « ${L.titre} » n'attend plus rien de toi (${L.faites} demande${L.faites > 1 ? 's' : ''} traitée${L.faites > 1 ? 's' : ''}) — ${lien}.`;
    return texte;
  };
  function relaisBesoin(r, t, cle, quoi) {
    let L = lignesBesoin.get(t.id);
    const visible = L && L.racine === r.id && Date.now() - L.quand < 2 * 3600e3
      && R.prepare(`SELECT COUNT(*) n FROM messages WHERE thread_id = ? AND id > ?`).get(r.id, L.msgId).n < 30
      && R.prepare(`SELECT 1 FROM messages WHERE id = ?`).get(L.msgId);
    if (!visible) L = { racine: r.id, fil: t.id, titre: t.title, pid: t.project_id, msgId: null, ouvertes: new Map(), faites: 0, quand: Date.now() };
    L.ouvertes.set(cle, quoi); L.quand = Date.now();
    const contenu = ecrireBesoin(L);
    if (L.msgId) {
      R.prepare(`UPDATE messages SET content = ?, meta = ? WHERE id = ?`).run(contenu, JSON.stringify({ relais: { besoin: cle, fil: t.id, besoins: [...L.ouvertes.keys()] } }), L.msgId);
      runner.emit({ type: 'message_maj', thread_id: r.id, project_id: r.project_id, id: L.msgId });
    } else {
      const m = db.addMessage({ thread_id: r.id, role: 'user', author: 'jacquard', content: contenu, meta: { relais: { besoin: cle, fil: t.id, besoins: [cle] } } });
      L.msgId = m.id;
      runner.emit({ type: 'message', thread_id: r.id, project_id: r.project_id, message: m });
    }
    lignesBesoin.set(t.id, L);
  }
  function besoinFini(cle) {
    for (const L of lignesBesoin.values()) {
      if (!L.ouvertes.has(cle)) continue;
      L.ouvertes.delete(cle); L.faites++;
      try {
        R.prepare(`UPDATE messages SET content = ? WHERE id = ?`).run(ecrireBesoin(L), L.msgId);
        runner.emit({ type: 'message_maj', thread_id: L.racine, project_id: thread(L.racine)?.project_id, id: L.msgId });
      } catch {}
    }
  }
  runner.bus.on('ev', ev => {
    try {
      if (ev.type === 'orchestration') return;
      // Un sous-agent interne ou un tour qui se termine libère peut-être la place d'un fil retenu par le plafond du projet.
      if ((ev.type === 'tool_result' || (ev.type === 'busy' && !ev.busy)) && limites().par_projet_max > 0 && R.prepare(`SELECT 1 FROM orch_file LIMIT 1`).get()) setTimeout(() => { try { pomper(); } catch (e) { console.error('orchestration (file)', e.message); } }, 30);
      // « A besoin de toi » : un fil délégué attend l’utilisateur (accord, question, message à envoyer) → une ligne de relais
      // dans le fil de l’utilisateur (racine), sans appeler de modèle ; une seule fois par demande.
      {
        let fil = null, quoi = null, cle = null;
        if (ev.type === 'permission' && ev.permission?.thread_id) { fil = ev.permission.thread_id; quoi = ev.permission.phrase; cle = `perm:${ev.permission.id}`; }
        else if (ev.type === 'message' && ev.thread_id && ev.message?.meta) { let m = ev.message.meta; if (typeof m === 'string') { try { m = JSON.parse(m); } catch { m = {}; } } if (m?.choix && !m.choix.reponse) { fil = ev.thread_id; quoi = `question : ${m.choix.question}`; cle = `choix:${ev.message.id}`; } }
        else if (ev.type === 'demande' && ev.nouvelle && ev.thread_id) { fil = ev.thread_id; quoi = `accord : ${ev.titre || ''}`; cle = ev.cle; }
        else if (ev.type === 'envoi' && ev.envoi?.statut === 'en_attente' && ev.envoi.thread_id) { fil = ev.envoi.thread_id; quoi = `message à envoyer à ${ev.envoi.destinataires || '?'}${ev.envoi.objet ? ` (« ${ev.envoi.objet} »)` : ''}`; cle = `envoi:${ev.envoi.id}`; }
        const t = fil ? thread(fil) : null;
        if (t?.parent_thread_id && !besoins.has(cle)) {
          besoins.add(cle);
          const r = racine(t.id);
          if (r && r.id !== t.id) relaisBesoin(r, t, cle, quoi);
        }
        // Demande traitée (validée, refusée, retirée, expirée) : la ligne du fil se met à jour.
        if (ev.type === 'demande' && !ev.nouvelle && ev.cle && ev.statut && ev.statut !== 'ouverte') besoinFini(ev.cle);
        if (ev.type === 'permission_fin' && ev.id) besoinFini(`perm:${ev.id}`);
      }
      if (ev.type === 'busy') {
        if (ev.busy) debuts.set(ev.thread_id, Date.now());
        else {
          debuts.delete(ev.thread_id);
          try { pilotes.nettoyerFil(ev.thread_id); } catch {}
          // Un fil vient de finir : les comptes rendus retenus pour son parent partent si plus aucun frère ne travaille.
          const p = thread(ev.thread_id)?.parent_thread_id;
          if (p && retours.has(p)) setTimeout(() => { try { rendre(p, null); } catch (e) { console.error('orchestration (retours)', e.message); } }, 50);
        }
      }
      if (ev.type === 'message' && ev.message?.role === 'assistant' && ev.thread_id) {
        // Fils lancés pendant ce tour : ils s'affichent sous ce message.
        R.prepare(`UPDATE threads SET parent_message_id = ? WHERE parent_thread_id = ? AND parent_message_id IS NULL`).run(ev.message.id, ev.thread_id);
        const t = thread(ev.thread_id);
        // Récursion : un fil réveillé par le retour de SES fils (tour automatique, pas un message de l’utilisateur) fait
        // remonter sa nouvelle réponse à son propre parent — le résultat d'un sous-sous-fil arrive jusqu'en haut.
        // Réponse en cours de contrôle de preuve : le compte rendu part à la fin du contrôle (événement preuve_fin).
        if (t?.parent_thread_id && !toursOrch.has(t.id) && !filsWorkflow.has(t.id) &&
            db.piloteDuFil?.(t) !== t.parent_thread_id && !metaDe(ev.message).preuve?.en_cours) suiteAuParent(t, ev.message);
        if (t?.parent_thread_id) {
          const r = racine(t.id), d = demande(r.id), L = limites();
          if (L.budget_demande_bloque && d.cout > L.budget_demande_usd) arreterDemande(r.id, `budget de la demande dépassé (${eurTexte(d.cout)} sur ${eurTexte(L.budget_demande_usd)})`);
        }
      }
      if (ev.type === 'preuve_fin' && ev.thread_id && ev.message) {
        const t = thread(ev.thread_id);
        if (t?.parent_thread_id && !toursOrch.has(t.id) && !filsWorkflow.has(t.id) && db.piloteDuFil?.(t) !== t.parent_thread_id) suiteAuParent(t, ev.message);
      }
      if (['busy', 'message', 'thread', 'permission', 'permission_fin', 'demande'].includes(ev.type)) {
        const pid = ev.project_id || ev.thread?.project_id || (ev.thread_id && thread(ev.thread_id)?.project_id);
        const t = ev.thread_id ? thread(ev.thread_id) : ev.thread;
        if (t?.parent_thread_id || db.piloteDuFil?.(t) || ev.type === 'permission' || ev.type === 'permission_fin' || (ev.type === 'busy' && descendants(t?.id || '').length)) change(pid);
      }
    } catch (e) { console.error('orchestration', e.message); }
  });
  runner.bus.on('tour_fin_pilote', ({ thread: t, message, erreur }) => {
    try { compteRenduPilote(t, { message, erreur }); }
    catch (e) { console.error('orchestration (compte rendu au Pilote)', e.message); }
  });
  // Au démarrage : les fils restés en file repartent (ceux qui travaillaient sont repris par le moteur ou marqués).
  setTimeout(() => { try { pomper(); } catch (e) { console.error('orchestration (reprise)', e.message); } }, 3000).unref?.();
  // Filet (10/12) : la file n'était pompée qu'à un événement (fin de tour, outil) ou au démarrage. Une file remplie sans
  // aucun fil au travail (reprise après une pause, entrée remise en base) restait donc figée, et son Pilote attendait
  // « ses sous-fils » sans fin. Chaque minute, si la file n'est pas vide, elle est pompée (les plafonds restent appliqués).
  periodique(() => { try { if (R.prepare(`SELECT 1 FROM orch_file LIMIT 1`).get()) pomper(); } catch (e) { console.error('orchestration (file, filet)', e.message); } }, 60e3);

  // ---------- État d'un fil, instantané pour l'interface ----------
  function etat(t, { file, attente }) {
    if (file.has(t.id)) return 'file';
    // Un fil qui travaille encore pendant qu'un accord attend (accords différés) est « au travail », pas « attend ».
    if (runner.running.has(t.id) || reserves.has(t.id)) return 'en_cours';
    if (attente.has(t.id)) return 'attend';
    if (t.etat_orch === 'arrete') return 'arrete';
    const last = R.prepare(`SELECT id, content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id);
    if (!last) return t.parent_thread_id ? 'echec' : 'fini';
    let meta = {}; try { meta = JSON.parse(last.meta || '{}') || {}; } catch {}
    if (meta.echec || /^⚠️ (Erreur|Aucun modèle)/.test(last.content) || /⚠️ Erreur \(/.test(last.content)) return 'echec';
    if (/⏹ (Interrompu|Arrêté)/.test(last.content)) return 'arrete';
    return !t.vu_at || t.vu_at < last.created_at ? 'a_relire' : 'fini';
  }
  function machineDe(provider) {
    const f = fournisseurs().find(x => x.id === provider);
    const ici = machine || (process.platform === 'linux' ? 'NAS' : 'PC');
    if (!f) return ici;
    if (f.local) { try { const h = new URL(f.url || 'http://localhost').hostname; return /^(localhost|127\.|::1)/.test(h) ? ici : 'PC'; } catch { return 'PC'; } }
    return ici;
  }
  function compteur(rootId) {
    const L = limites(), d = demande(rootId);
    return { agents: actifs(), agents_max: L.simultanes_max, file: enFile().length, profondeur: d.profondeur, profondeur_max: L.profondeur_max,
      cout: +d.cout.toFixed(4), budget: L.budget_demande_usd, budget_pct: Math.min(999, Math.round(100 * d.cout / (L.budget_demande_usd || 1))), fils: d.fils.length };
  }
  /** Tous les fils de délégation récents ou actifs du compte (filtre visible(project_id)), en arbre plat (parent_thread_id). */
  function instantane(visible = () => true, { heures = 24, parent = null, arbreDelegation = false } = {}) {
    const depuis = new Date(Date.now() - heures * 3600e3).toISOString();
    const fileRows = enFile(), file = new Set(fileRows.map(r => r.thread_id));
    const raisonFile = new Map(fileRows.filter(r => r.attente).map(r => [r.thread_id, r.attente]));
    // Une demande remise à plus tard (attente_plus_tard) ne fait pas attendre son fil avant son retour (13/12).
    let ouvertes; try { ouvertes = R.prepare(`SELECT d.thread_id, d.type, d.titre FROM demandes d WHERE d.statut = 'ouverte' AND d.thread_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM attente_plus_tard p WHERE p.demande_id = d.id AND (p.jusqua IS NULL OR p.jusqua > ?)) ORDER BY d.id`).all(new Date().toISOString()); }
    catch { ouvertes = R.prepare(`SELECT thread_id, type, titre FROM demandes WHERE statut = 'ouverte' AND thread_id IS NOT NULL ORDER BY id`).all(); }
    const attente = new Set(ouvertes.map(r => r.thread_id));
    // Pourquoi un fil attend l’utilisateur, en une phrase (01/12) : la première demande ouverte, et combien d'autres.
    const TYPE = { accord: 'Accord à donner', permission: 'Accord à donner', suppression: 'Suppression à autoriser', envoi: 'Message à valider', choix: 'Choix à faire', question: 'Question', geste: 'Geste à faire', relecture: 'À relire' };
    const pourquoi = new Map();
    for (const d of ouvertes) { const p = pourquoi.get(d.thread_id); if (p) p.n++; else pourquoi.set(d.thread_id, { texte: `${TYPE[d.type] || 'Demande'} : ${String(d.titre || '').replace(/\s+/g, ' ').slice(0, 140)}`, n: 1 }); }
    // Livrables d'un fil (01/12) : les documents qu'il cite dans ses dernières réponses (donnees/…), 4 au plus.
    const EXT = /\.(pdf|pptx?|docx?|xlsx?|odt|ods|odp|csv|md|txt|html?|png|jpe?g|gif|webp|svg|mp4|webm|mov|mp3|wav|epub)$/i;
    const livrablesDe = id => { const vus = []; try { for (const m of R.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 12`).all(id)) for (const x of String(m.content || '').matchAll(/donnees\/[^\s)\]`'"<>|]+/g)) { const c = x[0].replace(/[.,;:]+$/, ''); if (EXT.test(c) && !/(^|\/)(tmp|temp)[_.-]|memoire-fil|journal/i.test(c) && !vus.includes(c)) vus.push(c); if (vus.length >= 4) return vus; } } catch {} return vus; };
    const vivants = new Set([...runner.running.keys(), ...file, ...reserves]);
    const choisis = new Map();
    for (const t of R.prepare(`SELECT * FROM threads WHERE archive = 0 AND updated_at >= ?`).all(depuis)) {
      if (t.parent_thread_id || db.piloteDuFil?.(t)) choisis.set(t.id, t);
    }
    // « Fils » à droite (01/12, l’utilisateur : tous les fils N-1 et leurs statuts) : tous les enfants directs du fil ouvert, quel que soit leur âge.
    if (parent) for (const t of R.prepare(`SELECT * FROM threads WHERE archive = 0 AND parent_thread_id = ? ORDER BY updated_at DESC LIMIT 300`).all(String(parent))) choisis.set(t.id, t);
    // Pilote / Conversation principale (01/12 soir, l’utilisateur : « au niveau Jacquard il y a censé avoir plein de fils en N-1 ») : ses
    // N-1 sont aussi les fils du projet lancés sans parent (« Fils directs » de la barre de gauche), même anciens et inactifs.
    const P = parent ? thread(String(parent)) : null;
    if (P?.kind === 'coordinateur') for (const t of R.prepare(`SELECT * FROM threads WHERE archive = 0 AND project_id = ? AND id != ? AND kind != 'coordinateur' ORDER BY updated_at DESC LIMIT 300`).all(P.project_id, P.id)) choisis.set(t.id, t);
    for (const id of vivants) { const t = thread(id); if (t) choisis.set(id, t); }
    // Les ancêtres, pour que l'arbre remonte jusqu'au fil de l’utilisateur.
    for (const t of [...choisis.values()]) { let p = t, n = 0; while (p?.parent_thread_id && n++ < 50) { p = thread(p.parent_thread_id); if (p && !choisis.has(p.id)) choisis.set(p.id, p); } }
    for (const t of [...choisis.values()]) {
      const pilote = db.piloteDuFil?.(t);
      if (pilote && !choisis.has(pilote)) choisis.set(pilote, thread(pilote));
    }
    const liste = [...choisis.values()].filter(t => visible(t.project_id));
    const ids = liste.map(t => t.id);
    const stats = new Map(ids.length ? R.prepare(`SELECT thread_id, COUNT(*) n, COALESCE(SUM(input_tokens),0) + COALESCE(SUM(output_tokens),0) jetons, COALESCE(SUM(cost_equiv_usd),0) cout, COALESCE(SUM(duree_ms),0) duree FROM runs WHERE thread_id IN (${ids.map(() => '?').join(',')}) GROUP BY thread_id`).all(...ids).map(r => [r.thread_id, r]) : []);
    // Texte lisible (06/12) : « Modèle réel : Claude Sonnet 5.5 (claude-sonnet-5-5), lu dans flux claude… » → « Claude Sonnet 5.5 ».
    const lisible = r => { if (!r) return r; const m = String(r.texte || '').match(/^(?:[^—]+ — )?Modèle réel : (.+?) \([^()]*\)(?:, lu dans .*)?$/); return m ? { ...r, texte: m[1] } : r; };
    const derniere = id => lisible(R.prepare(`SELECT texte, at FROM activity WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(id) || null);
    const projets = new Map();
    const nomProjet = pid => { if (!projets.has(pid)) projets.set(pid, db.getProject(pid)?.name || pid); return projets.get(pid); };
    const L = limites();
    const noeuds = liste.map(t => {
      const pilote = db.piloteDuFil?.(t);
      // Dans le Manager, une délégation interne reste imbriquée sous le même Pilote.
      const delegation = excluDuRelaisPilote(t, t.parent_thread_id) ? null : t.parent_thread_id;
      const garderDelegation = arbreDelegation && delegation &&
        (!pilote || delegation === pilote || db.piloteDuFil?.(choisis.get(delegation)) === pilote);
      const parentAffiche = garderDelegation ? delegation : pilote || delegation;
      const s = stats.get(t.id) || { n: 0, jetons: 0, cout: 0, duree: 0 };
      const live = getLive(t.id);
      const provider = live?.provider || t.provider || null;
      const e = etat(t, { file, attente });
      const deb = debuts.get(t.id);
      // Fin honnête du dernier tour (panneau de droite, 01/12) : « pas fini » ou « interrompu » l'emporte sur un badge de preuve.
      let fin = null, reste = null;
      if (['a_relire', 'fini'].includes(e)) { try { const d = R.prepare(`SELECT content, meta FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id); const st = d ? statutFinTour(d).statut : null; if (st && st !== 'termine') { fin = st; if (st === 'pas_fini') { const r = resteAFaire(d.content); if (r.rien || r.reste) reste = r; } } } catch {} }
      // Statut fiable (chien de garde, 01/12) : un fil au repos dont le plan a encore des étapes n'est pas « fini ».
      if (['a_relire', 'fini'].includes(e) && !fin) { try { const pl = runner.planFil?.lire?.(t.id); if (pl && pl.faits < pl.total) { fin = 'pas_fini'; const p = pl.items?.find(i => i.etat !== 'fait'); reste = pl.faits ? (p ? { reste: p.texte } : null) : { rien: true }; } } catch {} }
      return {
        id: t.id, titre: t.title, project_id: t.project_id, projet: nomProjet(t.project_id), kind: t.kind,
        parent_thread_id: parentAffiche || null,
        delegation_parent_id: t.parent_thread_id || null,
        hors_pilote: !!t.hors_pilote || !!db.filDeLigneePrivee?.(t),
        parent_message_id: t.parent_message_id || null,
        profondeur: pilote && !garderDelegation ? 1 : profondeur(t.id),
        etat: e, etat_lib: ETATS_FIL[e] || e, provider, model: live?.model || t.model || null, machine: provider ? machineDe(provider) : null,
        etat_fil: t.etat || null,
        cree_le: t.created_at, maj_le: t.updated_at, resolu_le: t.resolu_le || null, fin, ...(reste ? { reste } : {}), duree_ms: s.duree + (deb ? Date.now() - deb : 0), en_cours_depuis: deb ? new Date(deb).toISOString() : null,
        jetons: s.jetons, cout: +s.cout.toFixed(4), budget_fil: L.budget_fil_usd, appels: s.n, derniere: derniere(t.id),
        position: e === 'file' ? [...file].indexOf(t.id) + 1 : 0,
        ...(e === 'file' && raisonFile.has(t.id) ? { attente_raison: raisonFile.get(t.id) } : {}),
        ...(pourquoi.has(t.id) ? { attente_pourquoi: pourquoi.get(t.id).texte + (pourquoi.get(t.id).n > 1 ? ` (+${pourquoi.get(t.id).n - 1})` : '') } : {}),
        ...((l => l.length ? { livrables: l } : {})(livrablesDe(t.id))),
      };
    });
    // Sous-agents internes (outil Agent / Task de Claude Code) en cours : feuilles sous leur fil.
    for (const n of [...noeuds]) {
      const live = getLive(n.id);
      for (const o of live?.tools || []) {
        if (!/^(Agent|Task)$/.test(o.name)) continue;
        noeuds.push({ id: `sa:${o.id}`, titre: String(o.input?.description || o.phrase || 'Sous-agent').slice(0, 80), project_id: n.project_id, projet: n.projet, kind: 'sous-agent',
          parent_thread_id: n.id, parent_message_id: null, profondeur: n.profondeur + 1, etat: o.result === undefined && n.etat === 'en_cours' ? 'en_cours' : o.error ? 'echec' : 'fini',
          etat_lib: o.result === undefined && n.etat === 'en_cours' ? 'travaille' : o.error ? 'échec' : 'fini', provider: n.provider, model: o.input?.model || n.model, machine: n.machine,
          sous_agent: o.input?.subagent_type || 'general-purpose', derniere: null, jetons: null, cout: null, duree_ms: null });
      }
    }
    // Sous-agents internes de Jacquard (tests après le tour, relecteur croisé, vérificateur) : feuilles sous leur fil (06/12).
    for (const n of liste.length ? [...noeuds] : []) {
      if (n.kind === 'sous-agent') continue;
      for (const i of runner.internesDe?.(n.id) || []) {
        const vivant = !i.fin;
        noeuds.push({ id: `sa:int:${n.id}:${i.cle}`, titre: i.titre, project_id: n.project_id, projet: n.projet, kind: 'sous-agent', parent_thread_id: n.id, parent_message_id: null,
          profondeur: n.profondeur + 1, etat: vivant ? 'en_cours' : i.echec ? 'echec' : 'fini', etat_lib: vivant ? 'travaille' : i.echec ? 'échec' : 'fini', provider: n.provider, model: n.model, machine: n.machine,
          sous_agent: i.sous_agent, derniere: null, jetons: null, cout: null, duree_ms: (i.fin || Date.now()) - i.debut, en_cours_depuis: vivant ? new Date(i.debut).toISOString() : null, maj_le: new Date(i.fin || i.debut).toISOString() });
      }
    }
    const racines = [...new Set(noeuds.filter(n => !n.parent_thread_id && !n.id.startsWith('sa:')).map(n => n.id))];
    return { at: iso(), limites: L, global: { agents: actifs(), agents_max: L.simultanes_max, file: file.size }, compteurs: Object.fromEntries(racines.map(id => [id, compteur(id)])), noeuds };
  }
  /**
   * Outil lister_fils (audit du 29/11 ; modèle : list-agents de qwen-code) : les fils de délégation d'après l'instantané,
   * en lignes courtes que l'agent peut réutiliser telles quelles (id COMPLET pour lire_fil / ecrire_a_un_fil / arreter_fil).
   * etat : une clé (en_cours, file, attend, a_relire, fini, echec, arrete), son libellé (« travaille »…), ou « actifs »
   * (file + en cours + attend). projet : id exact. heures : fenêtre de l'instantané (24 par défaut, 14 jours au plus).
   */
  function listerFils(visible = () => true, { projet = null, etat: filtre = null, heures = 24, limite = 50 } = {}) {
    const h = Math.min(Math.max(Number(heures) || 24, 1), 24 * 14);
    const inst = instantane(visible, { heures: h });
    const f = filtre ? String(filtre).toLowerCase().trim() : null;
    const cles = !f ? null : f === 'actifs' ? ['file', 'en_cours', 'attend'] : [Object.keys(ETATS_FIL).find(k => k === f || ETATS_FIL[k].toLowerCase() === f) || f];
    const fils = inst.noeuds.filter(n => !String(n.id).startsWith('sa:'))
      .filter(n => !projet || n.project_id === projet)
      .filter(n => !cles || cles.includes(n.etat))
      // Les actifs d'abord, puis le plus récent.
      .sort((a, b) => (['en_cours', 'file', 'attend'].includes(b.etat) - ['en_cours', 'file', 'attend'].includes(a.etat)) || String(b.derniere?.at || b.maj_le || '').localeCompare(String(a.derniere?.at || a.maj_le || '')));
    const lim = Math.min(Math.max(Number(limite) || 50, 1), 200);
    return {
      verifie_a: inst.at, fenetre_heures: h, total: fils.length, ...(fils.length > lim ? { note: `${fils.length - lim} fil(s) de plus non montrés : filtre par projet ou état` } : {}),
      global: inst.global,
      pilotes_actifs: pilotes.lister(visible, { projet }),
      fils: fils.slice(0, lim).map(n => ({
        id: n.id, titre: n.titre, projet: n.project_id, etat: n.etat, etat_lib: n.etat_lib,
        derniere_activite: n.derniere?.at || n.maj_le || null, ...(n.derniere?.texte ? { derniere_action: String(n.derniere.texte).slice(0, 160) } : {}),
        en_cours_depuis: n.en_cours_depuis || null, parent: n.parent_thread_id || null, profondeur: n.profondeur,
        ...(n.provider ? { moteur: `${n.provider}${n.model ? ':' + n.model : ''}` } : {}), ...(n.position ? { position_file: n.position } : {}),
      })),
    };
  }
  function marquerVu(id) { R.prepare(`UPDATE threads SET vu_at = ? WHERE id = ?`).run(iso(), id); const t = thread(id); if (t?.parent_thread_id) change(t.project_id); }

  /**
   * Passage de main complet (fiches 9 et 10, 07/12) : rattache les sous-fils en cours de `ancienId` à `nouveauId`
   * ET transfère la titularité dans le registre « qui pilote quoi » (retire `ancienId`, enregistre `nouveauId`).
   */
  function passerLaMain(ancienId, nouveauId, opts = {}) {
    if (!ancienId || !nouveauId || ancienId === nouveauId) return { rattaches: [], transferes: [] };
    const r = rattacherSousFils(ancienId, nouveauId, { ...opts, _depuisPasserLaMain: true });
    const nouveau = thread(nouveauId);
    const t = pilotes.passerLaMain(ancienId, nouveauId, {
      projectId: opts.cibleProjet || opts.projectId || nouveau?.project_id || null,
      livrable: opts.livrable || null,
      titre: opts.titre || nouveau?.title || null,
      texte: opts.texte || '',
      tous: opts.tous === true,
    });
    return { rattaches: r.rattaches || [], transferes: t.transferes || [] };
  }

  /**
   * Passage de main (fiche 9, 07/12) : rattache les sous-fils en cours (ou en file / en cours de relais) de `ancienId`
   * à `nouveauId` afin que leur retour réveille directement le nouveau pilote au lieu de repartir vers l'ancien fil.
   */
  function rattacherSousFils(ancienId, nouveauId, { fils = null, texte = '', cibleProjet = null, tous = false, suite = null, livrable = null, _depuisPasserLaMain = false } = {}) {
    if (!ancienId || !nouveauId || ancienId === nouveauId) return { rattaches: [] };
    const ancien = thread(ancienId), nouveau = thread(nouveauId);
    if (!ancien || !nouveau) return { rattaches: [] };
    if (!_depuisPasserLaMain) {
      pilotes.passerLaMain(ancienId, nouveauId, { projectId: cibleProjet || nouveau.project_id, livrable, titre: nouveau.title, texte, tous });
    }
    const enfants = R.prepare(`SELECT * FROM threads WHERE parent_thread_id = ? AND archive = 0 AND COALESCE(etat_orch, '') != 'arrete' AND id != ?`).all(ancienId, nouveauId);
    if (!enfants.length) return { rattaches: [] };
    const enFileIds = new Set(enFile().map(r => r.thread_id));
    const retAncien = retours.get(ancienId) || [];
    const retIds = new Set(retAncien.map(x => x.tid));
    const estActif = sf => runner.running.has(sf.id) || reserves.has(sf.id) || enFileIds.has(sf.id) || retIds.has(sf.id);
    const actifsList = enfants.filter(estActif);

    let choisis = [];
    if (Array.isArray(fils) && fils.length) {
      const want = fils.map(x => String(x || '').trim().toLowerCase()).filter(Boolean);
      choisis = enfants.filter(sf => {
        const id = sf.id.toLowerCase();
        return want.some(w => id === w || (w.length >= 8 && id.startsWith(w)));
      });
    } else if (tous) {
      choisis = actifsList;
    } else {
      const cites = idsFilsCites(texte, actifsList);
      if (cites.length) choisis = cites;
      else if (estPassageDeMain(texte)) choisis = actifsList;
      else if (cibleProjet) choisis = actifsList.filter(sf => sf.project_id === cibleProjet || db.ancestors?.(sf.project_id)?.some(a => a.id === cibleProjet));
    }
    if (!choisis.length) return { rattaches: [] };

    const profNouv = profondeur(nouveauId);
    const suiteDefaut = String(suite || 'intégrer le retour du sous-fil rattaché lors du passage de main et poursuivre').slice(0, 1000);
    const rattaches = [];
    let relaisTransferes = 0;

    for (const sf of choisis) {
      // Anti-cycle : nouveauId ne doit jamais être sf ni un descendant de sf.
      if (sf.id === nouveauId || descendants(sf.id).some(d => d.id === nouveauId)) continue;
      const ancProf = profondeur(sf.id);
      const nouvProf = profNouv + 1;
      R.prepare(`UPDATE threads SET parent_thread_id = ?, profondeur = ?, parent_message_id = NULL, suite = COALESCE(NULLIF(TRIM(suite), ''), ?), suite_faite = NULL WHERE id = ?`)
        .run(nouveauId, nouvProf, suiteDefaut, sf.id);
      if (nouvProf !== ancProf) {
        const delta = nouvProf - ancProf;
        for (const d of descendants(sf.id)) R.prepare(`UPDATE threads SET profondeur = MAX(1, COALESCE(profondeur, 1) + ?) WHERE id = ?`).run(delta, d.id);
      }
      R.prepare(`UPDATE orch_file SET parent_thread_id = ? WHERE thread_id = ? AND parent_thread_id = ?`).run(nouveauId, sf.id, ancienId);
      filsRattaches.add(sf.id);
      // Si un compte rendu était déjà retenu dans la fenêtre de regroupement de l'ancien fil, le transférer au nouveau pilote.
      const lAnc = retours.get(ancienId);
      if (lAnc?.length) {
        const aTransf = lAnc.filter(x => x.tid === sf.id);
        if (aTransf.length) {
          const reste = lAnc.filter(x => x.tid !== sf.id);
          if (reste.length) retours.set(ancienId, reste);
          else { retours.delete(ancienId); clearTimeout(fenetres.get(ancienId)); fenetres.delete(ancienId); }
          const lNouv = retours.get(nouveauId) || [];
          for (const x of aTransf) lNouv.push({ ...x, attendu: true });
          retours.set(nouveauId, lNouv);
          relaisTransferes += aTransf.length;
        }
      }
      runner.emit({ type: 'thread', thread: thread(sf.id) });
      rattaches.push({ id: sf.id, titre: sf.title, projet: sf.project_id, en_cours: runner.running.has(sf.id), en_file: enFileIds.has(sf.id) });
    }

    if (rattaches.length) {
      const noms = rattaches.map(x => `« ${x.titre} »`).join(', ');
      runner.logActivity({ project_id: ancien.project_id, thread_id: ancienId, agent: 'jacquard', texte: `Passage de main : ${rattaches.length} sous-fil(s) rattaché(s) à « ${nouveau.title} » (${noms})` });
      runner.logActivity({ project_id: nouveau.project_id, thread_id: nouveauId, agent: 'jacquard', texte: `Passage de main : ${rattaches.length} sous-fil(s) en cours rattaché(s) ici (${noms}) — leur retour réveillera ce fil` });
      if (relaisTransferes) { sauverRelais(); rendre(nouveauId, null); }
      change(ancien.project_id);
      if (nouveau.project_id !== ancien.project_id) change(nouveau.project_id);
    }
    return { rattaches };
  }

  /** Fil bloqué (chien de garde, même blocage redit) : remonte UNE fois au parent, en « Bloqué », avec la cause et le geste. */
  function signalerBloque(t, { cause, geste = null } = {}) {
    if (!t?.parent_thread_id) return false;
    rendre(t.parent_thread_id, { ...item(t, 'bloque', cause || 'bloqué'), geste, attendu: true }, t.id);
    return true;
  }
  return { lancer, relancer, compteRenduPilote, rattacherSousFils, passerLaMain, pilotes, signalerBloque, Refus, limites, reprendreRelais, _retours: retours, profondeur, racine, descendants, demande, compteur, instantane, listerFils, marquerVu, arreterDemande, arreterFil, arreterArbre, toutArreter, estBloque, lever, gardeArret, estFondFil, pomper, enFile, actifs, onFin, etat: id => { const t = thread(id); return t ? etat(t, { file: new Set(enFile().map(r => r.thread_id)), attente: new Set() }) : null; } };
}
