// Environnements de travail (30/11, phase 2 du menu Mode), comme les environnements cloud de Claude : un profil nommé
// qui réunit l'accès aux fichiers du PC et l'accès au réseau.
//   ferme    : aucun réseau, aucun accès au PC ;
//   perso    : défini par l’utilisateur (Réglages › Environnements) : réseau aucun | registres | liste | complet, PC aucun | menu ;
//   standard : le comportement d'aujourd'hui (défaut) — rien de plus restreint que le harnais du projet.
// Ordre strict : ferme ⊆ perso ⊆ standard (perso ne peut jamais dépasser standard : voir appliquer()).
//
// Qui décide quoi :
//   - l’utilisateur (interface, session du compte principal ; jamais un agent) : la définition de « perso » et le PLAFOND de
//     chaque projet (l'environnement le plus large permis dans ce projet et ses sous-projets) ;
//   - Jacquard (lancer_fil, paramètre environnement) : l'environnement de chaque fil qu'il lance, ÉGAL OU PLUS ÉTROIT que
//     le sien et que le plafond du projet cible. C'est le SERVEUR qui vérifie (choisirPourFil), jamais le modèle.
//   - sans précision, un fil lancé prend l'environnement de son parent (borné par le plafond du projet cible).
//
// Application (vraie, pas une consigne) — appliquer(), appelé par server/runner.mjs à chaque tour :
//   - réseau aucun : harnais réseau « aucun » (le garde refuse WebFetch, WebSearch, curl, wget, git clone, npm/pip install,
//     le navigateur), WebFetch/WebSearch retirés, bac à sable Bash sans aucun domaine ;
//   - registres : WebFetch/WebSearch et navigateur retirés ; Bash limité aux registres (npm, PyPI, GitHub en lecture),
//     c'est-à-dire la liste du bac à sable d'aujourd'hui (DOMAINES_BAC_BASH) ;
//   - liste : WebFetch/WebSearch et navigateur retirés ; Bash limité à la liste ∩ registres (jamais plus large qu'aujourd'hui
//     sans l'accord écrit de l’utilisateur : la liste libre pour WebFetch est la proposition noyau N4) ;
//   - complet : rien de retiré (le comportement d'aujourd'hui) ;
//   - PC aucun : l'exécuteur du PC reçoit « aucun » pour les travaux de ce fil (server/acces.mjs, pourPC(fil)).

export const ENVS = ['ferme', 'perso', 'standard'];
export const ENV_DEFAUT = 'standard';
export const RESEAUX = ['aucun', 'registres', 'liste', 'complet'];
export const NOMS = { ferme: 'Fermé', perso: 'Personnalisé', standard: 'Standard' };
const rang = e => ENVS.indexOf(e);
const domaineOk = d => /^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/i.test(d) && d.length <= 120;

export function normaliserPerso(p = {}) {
  const reseau = RESEAUX.includes(p.reseau) ? p.reseau : 'registres';
  const domaines = [...new Set((Array.isArray(p.domaines) ? p.domaines : String(p.domaines || '').split(/[\s,;]+/)).map(d => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean))];
  const mauvais = domaines.filter(d => !domaineOk(d));
  if (mauvais.length) throw new Error(`domaine invalide : ${mauvais.join(', ')}`);
  if (domaines.length > 50) throw new Error('50 domaines au plus');
  return { reseau, domaines: reseau === 'liste' ? domaines : [], pc: p.pc === 'aucun' ? 'aucun' : 'menu' };
}
/** a ⊆ b ? (environnements nommés) */
export const inclus = (a, b) => rang(a) >= 0 && rang(b) >= 0 && rang(a) <= rang(b);
export const plusEtroit = (...l) => l.filter(e => ENVS.includes(e)).sort((x, y) => rang(x) - rang(y))[0] || ENV_DEFAUT;

/** Ce que l'environnement fait concrètement (réseau, domaines, PC). */
export function definition(env, perso) {
  if (env === 'ferme') return { env, reseau: 'aucun', domaines: [], pc: 'aucun' };
  if (env === 'perso') return { env, ...normaliserPerso(perso) };
  return { env: 'standard', reseau: 'complet', domaines: [], pc: 'menu' };
}

/**
 * Application pure (testée) : rend { H, domainesBash } à partir du harnais effectif H et des domaines du bac à sable
 * d'aujourd'hui. Ne fait que RESTREINDRE : jamais un réseau plus large que H ni un domaine hors de domainesBase.
 */
export function appliquer(H, def, domainesBase = []) {
  if (!def || def.env === 'standard' || def.reseau === 'complet') return { H, domainesBash: domainesBase };
  const retires = new Set([...(H.outils_retires || []), 'WebFetch', 'WebSearch']);
  const out = { ...H, outils_retires: [...retires] };
  if (def.reseau === 'aucun') {
    out.reseau = 'aucun'; out.connecteurs = [];
    return { H: out, domainesBash: [] };
  }
  // registres / liste : navigateur retiré aussi (server/runner.mjs lit sans_navigateur) ; le réseau du harnais reste tel
  // quel pour que npm / pip / git clone passent par le bac à sable (domaines ci-dessous).
  out.sans_navigateur = true;
  const dom = def.reseau === 'liste' ? domainesBase.filter(d => def.domaines.some(x => x === d || (x.startsWith('*.') && d.endsWith(x.slice(1))))) : domainesBase;
  return { H: out, domainesBash: dom };
}

/**
 * deps : { db, securite, json, readBody, ancetres(projectId) → [projet…] (du plus proche au plus lointain) }
 */
export function createEnvironnements({ db, securite, json, readBody, ancetres = () => [] }) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS env_reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL, modifie_le TEXT)`);
  R.exec(`CREATE TABLE IF NOT EXISTS env_plafonds (project_id TEXT PRIMARY KEY, env TEXT NOT NULL, modifie_le TEXT)`);
  R.exec(`CREATE TABLE IF NOT EXISTS env_fils (thread_id TEXT PRIMARY KEY, env TEXT NOT NULL, par TEXT, cree_le TEXT)`);

  const perso = () => { try { return normaliserPerso(JSON.parse(R.prepare(`SELECT valeur FROM env_reglages WHERE cle = 'perso'`).get()?.valeur || '{}')); } catch { return normaliserPerso({}); } };
  const plafondPropre = pid => R.prepare(`SELECT env FROM env_plafonds WHERE project_id = ?`).get(pid)?.env || null;
  /** Plafond effectif d'un projet : le plus étroit de lui et de ses parents. */
  function plafond(pid) {
    const chaine = pid ? [pid, ...ancetres(pid).map(p => p.id || p)].filter(Boolean) : []; // sans projet (pseudo-fil) : défaut
    return plusEtroit(...chaine.map(plafondPropre).filter(Boolean), ENV_DEFAUT);
  }
  const envPropre = tid => tid ? R.prepare(`SELECT env FROM env_fils WHERE thread_id = ?`).get(tid)?.env || null : null;
  /** Environnement effectif d'un fil : le plus étroit de le sien, celui de son fil parent (récursif) et du plafond de son
   *  projet. Un fil lancé (lancer_fil, tâche, workflow…) n'est donc jamais plus large que son parent, même sans réglage. */
  function nomPourFil(thread, prof = 0) {
    const pl = plafond(thread.project_id);
    let parent = null;
    if (thread.parent_thread_id && prof < 12) { const pt = db.getThread(thread.parent_thread_id); if (pt) parent = nomPourFil(pt, prof + 1); }
    return plusEtroit(...[envPropre(thread.id), parent, pl].filter(Boolean));
  }
  function pourFil(thread) {
    if (!thread) return definition(ENV_DEFAUT, perso());
    return { ...definition(nomPourFil(thread), perso()), plafond: plafond(thread.project_id) };
  }
  /**
   * Environnement d'un fil lancé par un agent (lancer_fil). demande : nom ou rien. parentFil : fil appelant.
   * Rend { env } ou { erreur } : jamais plus large que le parent ni que le plafond du projet cible.
   */
  function choisirPourFil({ demande, parentFil, cibleProjet }) {
    const pl = plafond(cibleProjet);
    const parent = parentFil ? pourFil(parentFil).env : pl;
    const max = plusEtroit(parent, pl);
    if (demande == null || String(demande).trim() === '') return { env: max };
    const d = String(demande).trim().toLowerCase().replace('é', 'e').replace(/^personnalise$/, 'perso');
    if (!ENVS.includes(d)) return { erreur: `environnement inconnu « ${demande} » : ferme, perso ou standard` };
    if (!inclus(d, max)) return { erreur: `environnement « ${NOMS[d]} » refusé : plus large que ${parent === max ? 'le tien' : 'le plafond du projet'} (« ${NOMS[max]} »). Choisis ${ENVS.slice(0, rang(max) + 1).map(e => NOMS[e]).join(' ou ')}.` };
    return { env: d };
  }
  function fixerFil(threadId, env, par) {
    R.prepare(`INSERT INTO env_fils(thread_id, env, par, cree_le) VALUES (?, ?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET env = excluded.env, par = excluded.par`).run(threadId, env, par || null, new Date().toISOString());
  }

  function vue(pid = null, tid = null) {
    const projets = R.prepare(`SELECT id, name, parent_id FROM projects WHERE COALESCE(archive, 0) = 0 ORDER BY name`).all().map(p => ({ id: p.id, nom: p.name, parent_id: p.parent_id, plafond_propre: plafondPropre(p.id), plafond: plafond(p.id) }));
    const t = tid ? db.getThread(tid) : null;
    return { envs: ENVS.map(e => ({ id: e, nom: NOMS[e], ...definition(e, perso()) })), defaut: ENV_DEFAUT, perso: perso(), projets, fil: t ? { id: t.id, ...pourFil(t) } : (pid ? { plafond: plafond(pid), ...definition(plafond(pid), perso()) } : null) };
  }

  function refusEcriture(req, U) {
    if (!U || U.id !== 'proprio') return 'réservé au compte principal';
    if (req.headers['x-jacquard-interne'] || req.headers.authorization || req.headers['x-jacquard-token']) return 'les environnements se règlent seulement par l’utilisateur dans Réglages › Environnements (jamais par un agent)';
    return null;
  }
  async function routes(req, res, { p, U, url }) {
    if (p !== '/api/environnements' && !p.startsWith('/api/environnements/')) return false;
    if (req.method === 'GET' && p === '/api/environnements') { json(res, 200, vue(url?.searchParams.get('projet'), url?.searchParams.get('fil'))); return true; }
    const refus = refusEcriture(req, U);
    if (refus) { securite.audit(req, { action: 'environnement-refuse', raison: refus }); json(res, 403, { error: refus }); return true; }
    const b = (await readBody(req)) || {};
    if (p === '/api/environnements/perso' && req.method === 'POST') {
      let d; try { d = normaliserPerso(b); } catch (e) { json(res, 400, { error: e.message }); return true; }
      R.prepare(`INSERT INTO env_reglages(cle, valeur, modifie_le) VALUES ('perso', ?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur, modifie_le = excluded.modifie_le`).run(JSON.stringify(d), new Date().toISOString());
      securite.audit(req, { action: 'environnement-perso', ...d });
      json(res, 200, vue()); return true;
    }
    if (p === '/api/environnements/plafond' && req.method === 'POST') {
      const pid = String(b.projet || ''), env = String(b.env || '');
      if (!db.getProject(pid)) { json(res, 404, { error: 'projet inconnu' }); return true; }
      if (!ENVS.includes(env)) { json(res, 400, { error: 'environnement : ferme, perso ou standard' }); return true; }
      if (env === ENV_DEFAUT) R.prepare(`DELETE FROM env_plafonds WHERE project_id = ?`).run(pid);
      else R.prepare(`INSERT INTO env_plafonds(project_id, env, modifie_le) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET env = excluded.env, modifie_le = excluded.modifie_le`).run(pid, env, new Date().toISOString());
      securite.audit(req, { action: 'environnement-plafond', projet: pid, env });
      json(res, 200, vue(pid)); return true;
    }
    json(res, 404, { error: 'route inconnue' }); return true;
  }

  return { perso, plafond, pourFil, choisirPourFil, fixerFil, vue, routes, appliquer, definition };
}
