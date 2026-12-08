// Fermeture automatique des fiches de Jacquard Évolution déjà corrigées, AVEC PREUVE (03/12, rapport de l'essai réel,
// soucis 2, 10 et 14 : la boîte gardait ouvertes des fiches corrigées en service, et Évolution refaisait le travail).
//
// Règle (fonction pure evaluerFiche, mêmes décisions pour le passage régulier et pour le tri ponctuel scripts/trier-fiches.mjs) :
//  (a) un commit EN SERVICE (atteignable depuis master), POSTÉRIEUR à la création de la fiche et NON ANNULÉ (aucun
//      « git revert » ne le vise, ni la fusion qui l'a apporté), cite l'identifiant de la fiche dans son message → « fait » ;
//  (b) TOUS les tests liés à la fiche (champ test / tests) ont un résultat VERT DÉJÀ ENREGISTRÉ (lots du Pilote, lots de la
//      file next : jamais lancés ici) postérieur à un commit en service qui touche l'outil de la fiche → « fait » ;
//  (c) sinon, un commit en service touche l'outil (ou le signal d'erreur) de la fiche, postérieur à la fiche, et aucune
//      occurrence n'a été vue depuis → « a_verifier » (pas fait : un humain ou un chantier confirme) ;
//  sinon la fiche est gardée. Une fiche « a_verifier » qui reçoit une nouvelle occurrence après la preuve est rouverte.
// La preuve (règle, commit, date, message, test) est écrite dans la fiche, champ preuve_fermeture (visible dans la boîte).
// « Touche l'outil » = le commit ajoute ou retire une occurrence du nom de l'outil (git log -S : un alias, un cas, un
// message d'erreur ; une liste réécrite qui le contient déjà ne compte pas), ou son message le nomme. Seuls les noms d'outils Jacquard précis
// comptent (au moins un « _ », ex. plan_du_fil, read_file) : Bash, Read, Glob… sont partout, ils ne prouvent rien.
// Audit croisé du 03/12 : AUCUN test n'est lancé (ni ici ni ailleurs) ; git est appelé en asynchrone, borné en temps, avec
// un budget par passage ; le passage régulier attend quelques minutes après le démarrage et n'a jamais lieu pendant un tour actif.
// Hors noyau. Aucun modèle, aucun réseau.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export const STATUTS_OUVERTS = ['nouveau', 'en_cours', 'a_verifier'];
const ID = /^[0-9a-f]{12}$/;
const date = s => { const t = Date.parse(s || ''); return Number.isFinite(t) ? t : null; };
const ligne = (t, n = 160) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Outil précis d'une fiche (champ outil, sinon « L'outil X échoue » du titre), ou null s'il est trop générique. Pur. */
export function outilDeFiche(f) {
  const brut = String(f?.outil || '').trim() || (String(f?.titre || '').match(/L'outil\s+([a-z][a-z0-9_]+)/i)?.[1] || '');
  return /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/i.test(brut) && brut.length >= 5 ? brut : null;
}
const norme = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[«»"'’`]/g, ' ').replace(/\s+/g, ' ').trim();
/**
 * Ce qui nomme la cause d'une fiche (07/12, fix/fermeture-cause) : le message d'erreur du titre (« L'outil X échoue :
 * <message> », coupé au premier « : », « « », « . » ou « ( ») s'il fait au moins 12 caractères, et l'empreinte du signal
 * (12 caractères hexadécimaux en fin de « feedback:…:5d51367e04ce »). Pur.
 */
export function causesDeFiche(f) {
  const out = [];
  const m = String(f?.titre || '').match(/(?:^|\s)[ée]choue\s*:\s*(.+)$/i);
  const msg = m ? norme(m[1].split(/\s*[:«.(]\s*/)[0]) : '';
  if (msg.length >= 12) out.push(msg);
  const h = String(f?.signal || '').match(/([0-9a-f]{12})$/);
  if (h) out.push(h[1]);
  return out;
}
/** Le message du commit cite-t-il la cause de la fiche ? Pur. */
export const citeLaCause = (f, c) => { const t = norme(c?.message); return causesDeFiche(f).some(x => t.includes(x)); };
/** Nom canonique d'un test (« node scripts/test-x.mjs », « test-x.mjs » → « scripts/test-x.mjs »), ou le texte tel quel. Pur. */
export function nomTest(t) {
  const m = String(t || '').match(/(?:^|[\s/])(test-[\w.-]+\.mjs)\b/);
  return m ? `scripts/${m[1]}` : String(t || '').trim();
}
/** Tests liés à la fiche (champ test ou tests : texte ou liste). Pur. */
export function testsDeFiche(f) {
  const l = [f?.test, ...(Array.isArray(f?.tests) ? f.tests : [f?.tests])].filter(x => typeof x === 'string' && x.trim());
  return [...new Set(l.map(x => x.trim()))];
}

/**
 * Décision pour une fiche. Pur.
 * citants : commits en service dont le message cite l'id ; touchants : commits en service qui touchent l'outil
 * ({ sha, le, message, annule? }) ; tests : { [test]: { ok, le } } (résultats DÉJÀ enregistrés des tests liés).
 * → { decision: 'fait' | 'a_verifier' | 'rouvrir' | 'garder', preuve?, raison }
 */
export function evaluerFiche(f, { citants = [], touchants = [], tests = {} } = {}) {
  const statut = f?.statut || 'nouveau';
  if (!STATUTS_OUVERTS.includes(statut)) return { decision: 'garder', raison: `déjà ${statut}` };
  const premiere = date(f.premiere), derniere = date(f.derniere);
  // (a) citation : seulement un commit postérieur à la fiche et non annulé (audit croisé du 03/12).
  const cite = premiere == null ? null : [...citants].filter(c => !c.annule && (date(c.le) || 0) > premiere).sort((a, b) => (date(a.le) || 0) - (date(b.le) || 0))[0];
  if (cite) return { decision: 'fait', preuve: { regle: 'commit_cite_la_fiche', commit: cite.sha, le: cite.le, message: ligne(cite.message) }, raison: `le commit ${String(cite.sha).slice(0, 10)} en service cite la fiche` };
  // Commits postérieurs à la fiche (une fiche sans date de création ne peut rien prouver par l'outil).
  const apres = premiere == null ? [] : touchants.filter(c => !c.annule && (date(c.le) || 0) > premiere).sort((a, b) => (date(b.le) || 0) - (date(a.le) || 0));
  if (apres.length) {
    const c = apres[0];
    const lies = testsDeFiche(f);
    const vert = t => { const r = tests[t] || tests[nomTest(t)]; return r?.ok && (date(r.le) || 0) >= (date(c.le) || 0) ? r : null; };
    if (lies.length && lies.every(vert)) {
      const t = lies[0], r = vert(t);
      return { decision: 'fait', preuve: { regle: 'test_vert_apres_commit_outil', commit: c.sha, le: c.le, message: ligne(c.message), test: lies.join(', '), test_le: r.le }, raison: `${lies.length > 1 ? `${lies.length} tests liés verts` : `test ${t} vert`} après ${String(c.sha).slice(0, 10)} qui touche ${outilDeFiche(f)}` };
    }
    // Toucher l'outil ne suffit plus (07/12, fix/fermeture-cause) : 86fbcf40 « Recherche d'achat v2 » touchait lire_page et
    // avait mis f075e1861b35 (« outil inconnu pour ton rôle ») « à vérifier » sans la corriger. Il faut un commit qui cite
    // la cause de la fiche (son message d'erreur ou l'empreinte du signal) ; sinon, seul un test lié vert prouve (ci-dessus).
    const cc = apres.find(x => citeLaCause(f, x));
    if (cc && derniere != null && derniere < (date(cc.le) || 0)) {
      const c = cc;
      const preuve = { regle: 'commit_outil_sans_nouvelle_occurrence', commit: c.sha, le: c.le, message: ligne(c.message), outil: outilDeFiche(f), derniere_occurrence: f.derniere };
      return statut === 'a_verifier' && f.preuve_fermeture?.commit === c.sha ? { decision: 'garder', raison: 'déjà à vérifier (même preuve)' } : { decision: 'a_verifier', preuve, raison: `${String(c.sha).slice(0, 10)} touche ${outilDeFiche(f)}, aucune occurrence depuis` };
    }
    // Rouverte seulement sur une occurrence vue après le commit (une fiche mise « à vérifier » par l'ancienne règle reste où elle est).
    if (statut === 'a_verifier' && derniere != null && derniere >= (date((cc || c).le) || 0)) return { decision: 'rouvrir', raison: `nouvelle occurrence (${String(f.derniere).slice(0, 16)}) après le commit ${String((cc || c).sha).slice(0, 10)}` };
    if (!cc) return { decision: 'garder', raison: `${String(c.sha).slice(0, 10)} touche ${outilDeFiche(f)} sans citer la fiche ni sa cause, et aucun test lié vert`, candidat: c.sha };
    return { decision: 'garder', raison: derniere == null ? `commit candidat ${String(cc.sha).slice(0, 10)}, mais dernière occurrence non datée` : `occurrence encore vue après ${String(cc.sha).slice(0, 10)}`, candidat: cc.sha };
  }
  if (statut === 'a_verifier' && f.preuve_fermeture?.le && derniere != null && derniere > (date(f.preuve_fermeture.le) || 0)) return { decision: 'rouvrir', raison: 'nouvelle occurrence après la preuve' };
  return { decision: 'garder', raison: citants.length ? 'citée seulement par un commit antérieur à la fiche ou annulé' : 'aucun commit en service ne cite la fiche ni ne touche son outil' };
}

// ------------------------------------------------------------------ Lecture de git (seulement des lectures, asynchrones)
const SEP = '\x1f', FIN = '\x1e';
function lireLog(texte) {
  return String(texte || '').split(FIN).map(x => x.trim()).filter(Boolean).map(x => { const [sha, le, ...m] = x.split(SEP); return { sha, le, message: m.join(' ').trim() }; }).filter(c => /^[0-9a-f]{7,40}$/.test(c.sha));
}
/** Référence « en service » : master si elle existe, sinon HEAD. */
export async function refEnService(git) { try { await git(['rev-parse', '--verify', '--quiet', 'master']); return 'master'; } catch { return 'HEAD'; } }
/** git(args) → Promise<sortie> (rejet si erreur) dans root ; asynchrone, borné à delaiMs (le serveur n'est jamais gelé). */
export function gitDe(root, { delaiMs = 30000 } = {}) {
  return args => new Promise((res, rej) => execFile('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: delaiMs, maxBuffer: 64 * 1024 * 1024 }, (e, out) => e ? rej(e) : res(out)));
}
/** SHA complets annulés par un « git revert » (message « This reverts commit X ») ; une fusion annulée annule toute sa branche. */
async function commitsAnnules(tous, git, hors) {
  const vises = new Set();
  for (const c of tous) for (const m of c.message.matchAll(/reverts? commit ([0-9a-f]{7,40})/gi)) vises.add(m[1]);
  const out = new Set();
  for (const x of vises) {
    if (hors()) break;
    out.add(x);
    try { for (const s of String(await git(['rev-list', `${x}^1..${x}`])).split(/\s+/).filter(Boolean)) out.add(s); } catch {}
  }
  return out;
}

/**
 * Preuves pour un lot de fiches, en peu d'appels à git (asynchrones) : un log des messages (citations, annulations), un
 * log -S par outil distinct, dans la limite de budgetMs. → Map id → { citants, touchants } (+ .incomplet si budget épuisé)
 */
export async function collecterPreuves(fiches, { git, ref = null, depuis = null, budgetMs = 60000, maintenant = () => Date.now() } = {}) {
  const debut = maintenant(), hors = () => maintenant() - debut > budgetMs;
  ref = ref || await refEnService(git);
  const out = new Map(fiches.map(f => [f.id, { citants: [], touchants: [] }]));
  const dates = fiches.map(f => date(f.premiere)).filter(x => x != null);
  const borne = depuis || (dates.length ? new Date(Math.min(...dates) - 86400e3).toISOString() : null);
  let tous = [];
  try { tous = lireLog(await git(['log', ref, `--format=%H${SEP}%cI${SEP}%s${SEP}%b${FIN}`, ...(borne ? [`--since=${borne}`] : [])])); } catch {}
  const annules = await commitsAnnules(tous, git, hors);
  const marquer = c => ({ ...c, ...([...annules].some(a => c.sha.startsWith(a) || a.startsWith(c.sha)) ? { annule: true } : {}) });
  tous = tous.map(marquer);
  for (const f of fiches) {
    if (!ID.test(String(f.id))) continue;
    // Le commit de revert lui-même cite la fiche (« Revert "… fiche X" ») : il ne prouve rien.
    out.get(f.id).citants = tous.filter(c => c.message.toLowerCase().includes(f.id) && !/^revert\b|reverts? commit/i.test(c.message));
  }
  const parOutil = new Map();
  for (const f of fiches) { const o = outilDeFiche(f); if (o) parOutil.set(o, [...(parOutil.get(o) || []), f.id]); }
  let incomplet = false;
  for (const [o, ids] of parOutil) {
    if (hors()) { incomplet = true; break; }
    let l = [];
    try { l = lireLog(await git(['log', ref, `--format=%H${SEP}%cI${SEP}%s${SEP}%b${FIN}`, `-S${o}`, ...(borne ? [`--since=${borne}`] : [])])).map(marquer); } catch {}
    const nomme = new RegExp(`(^|[^a-z0-9_])${o}([^a-z0-9_]|$)`, 'i');
    const vus = new Set(l.map(c => c.sha));
    l = [...l, ...tous.filter(c => !vus.has(c.sha) && nomme.test(c.message)).map(c => ({ ...c, message: c.message.slice(0, 2000) }))];
    for (const id of ids) out.get(id).touchants = l;
  }
  if (incomplet) out.incomplet = true;
  return out;
}

/**
 * Résultats de tests DÉJÀ enregistrés en base (rien n'est lancé) : lots du Pilote (evolution_lots.tests.resultats) et lots
 * verts de la file next (file_next.tests). → { [scripts/test-x.mjs]: { ok, le, source } } (le plus récent par test).
 */
export function resultatsEnregistres(db) {
  const out = {};
  const noter = (t, ok, le, source) => { const k = nomTest(t); if (!/^scripts\/test-/.test(k) || !le) return; if (!out[k] || String(le) > String(out[k].le)) out[k] = { ok: !!ok, le, source }; };
  const R = db?.raw;
  try { for (const l of R.prepare(`SELECT id, tests, maj_le, cree_le FROM evolution_lots WHERE tests IS NOT NULL`).all()) { let t = null; try { t = JSON.parse(l.tests); } catch {} for (const x of t?.resultats || []) noter(x.test, x.ok, l.maj_le || l.cree_le, `lot Pilote ${l.id}`); } } catch {}
  try { for (const l of R.prepare(`SELECT id, tests, maj_le FROM file_next WHERE tests IS NOT NULL AND etat IN ('en_attente', 'en_cours', 'en_service')`).all()) { let t = null; try { t = JSON.parse(l.tests); } catch {} for (const x of Array.isArray(t) ? t : []) noter(x, true, l.maj_le, `lot file next ${l.id}`); } } catch {}
  return out;
}

/** Tri pour l'affichage : par fréquence décroissante. Pur. */
export const parFrequence = l => [...l].sort((a, b) => (b.fiche.occurrences || 0) - (a.fiche.occurrences || 0) || String(a.fiche.id).localeCompare(String(b.fiche.id)));

/**
 * Évalue toutes les fiches ouvertes. tests : résultats DÉJÀ enregistrés ({ [test]: { ok, le } }) ; aucun test n'est lancé.
 * → Promise<[{ fiche, decision, preuve, raison, tests_sans_resultat }]>
 */
export async function proposer(fiches, { git, ref = null, depuis = null, tests = {}, budgetMs = 60000, maintenant = () => Date.now() } = {}) {
  const ouvertes = fiches.filter(f => STATUTS_OUVERTS.includes(f.statut || 'nouveau'));
  const preuves = await collecterPreuves(ouvertes, { git, ref, depuis, budgetMs, maintenant });
  const decisions = ouvertes.map(f0 => {
    // Fiche sans date de création (extrait incomplet) : la borne « depuis » donnée par l'appelant en tient lieu.
    const f = f0.premiere || !depuis ? f0 : { ...f0, premiere: depuis };
    const p = preuves.get(f.id) || {};
    const sans = testsDeFiche(f).filter(t => !tests[t] && !tests[nomTest(t)]);
    return { fiche: f, ...evaluerFiche(f, { ...p, tests }), tests_sans_resultat: sans };
  });
  if (preuves.incomplet) decisions.incomplet = true;
  return decisions;
}

/**
 * Passage régulier (appelé par la boîte Retours → Évolution, au plus une fois par intervalle) : applique les décisions par
 * autoAm.suivreFiche (preuve écrite dans la fiche, historique « suivi », INDEX.md à jour). → Promise<{ fait, a_verifier, rouvert }>
 * resultatsTests() : résultats déjà enregistrés (resultatsEnregistres(db)) ; tourActif() : vrai si un agent travaille
 * (le passage est alors remis) ; pret() : faux pendant delaiDemarrageMs après la création ou pendant un tour actif.
 */
export function createFermetureFiches({ autoAm, root, resultatsTests = () => ({}), journal = () => {}, git = gitDe(root), tourActif = () => false,
  delaiDemarrageMs = 10 * 60e3, budgetMs = 60000, maintenant = () => Date.now() }) {
  const ne = maintenant();
  let enCours = null;
  function pret() {
    if (enCours) return false;
    if (maintenant() - ne < delaiDemarrageMs) return false;
    try { if (tourActif()) return false; } catch {}
    return true;
  }
  async function executer() {
    if (!existsSync(join(root, '.git'))) return { ok: false, rien: true, info: 'pas de dépôt git' };
    const res = { ok: true, fait: [], a_verifier: [], rouvert: [] };
    let tests = {}; try { tests = resultatsTests() || {}; } catch {}
    const decisions = await proposer(autoAm.fiches?.() || [], { git, tests, budgetMs, maintenant });
    if (decisions.incomplet) res.incomplet = true;
    for (const d of decisions) {
      const id = d.fiche.id;
      if (d.decision === 'fait') {
        const r = autoAm.suivreFiche(id, { statut: 'fait', commit: d.preuve.commit, raison: `fermée automatiquement : ${d.raison}`, par: 'fermeture-auto', preuve: d.preuve });
        if (r?.ok) res.fait.push(id);
      } else if (d.decision === 'a_verifier') {
        const r = autoAm.suivreFiche(id, { statut: 'a_verifier', raison: d.raison, par: 'fermeture-auto', preuve: d.preuve });
        if (r?.ok) res.a_verifier.push(id);
      } else if (d.decision === 'rouvrir') {
        const r = autoAm.suivreFiche(id, { statut: 'nouveau', raison: d.raison, par: 'fermeture-auto' });
        if (r?.ok) res.rouvert.push(id);
      }
    }
    if (res.fait.length || res.a_verifier.length || res.rouvert.length) journal(`Fiches Évolution : ${res.fait.length} fermée(s) avec preuve, ${res.a_verifier.length} à vérifier, ${res.rouvert.length} rouverte(s)`);
    return res;
  }
  /** Un passage à la fois (un appel pendant un passage le renvoie). */
  function passage() { if (!enCours) enCours = executer().finally(() => { enCours = null; }); return enCours; }
  return { passage, pret };
}
