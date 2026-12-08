// Bibliothèque de rôles préconçus (lot 7, 29/11 ; demande de l’utilisateur : « des rôles déjà préconçus, optimisés avec ce qui
// existe déjà, et une database de plein de rôles, de plein de skills », puis « une structure vraiment modulable »).
//
// FICHIERS
//   - Rôles intégrés : prompts/roles/<id>/role.yaml (déclaratif) + consigne.md. Le rôle permanent « auditeur »
//     (server/roles-permanents.mjs) garde son role.yaml ; sa fiche de bibliothèque est la clé « bibliotheque: ».
//   - Rôles et SURCHARGES d'un projet : <dossier du projet>/donnees/roles-bibliotheque/<id>.yaml (+ <id>.md facultatif,
//     consigne). Même id qu'un rôle intégré = surcharge locale (l'original n'est pas touché) ; nouvel id = rôle du projet.
//     Les sous-projets voient les rôles de leurs parents (le plus proche gagne).
//
// MODULARITÉ (toujours sans élargir les droits)
//   - Composer : « base: <id> » hérite d'un rôle ; « ajoute: { skills, consigne, mots } » complète ; « retire: { skills,
//     outils_jacquard, outils_natifs } » enlève ; tout autre champ remplace celui de la base (texte, modèle, effort…).
//     Les DROITS d'un rôle composé sont l'intersection de ceux de sa base et des siens : niveau et réseau au plus bas,
//     outils natifs retirés cumulés, outils de Jacquard = intersection des listes. Le profil ne change pas.
//   - Modifier : éditer le fichier (relu sans redémarrage) ou le surcharger dans un projet.
//   - Remplacer : une AFFECTATION choisit quel rôle joue « principal » (la conversation principale de Jacquard, tout en
//     haut) ou « pilote » d'un projet (table roles_affectations ; Réglages › Bibliothèque, outil affecter_role).
//     Champ « pour: [principal, pilote, fil] » : où un rôle peut servir. Sans affectation : rôle par défaut du créneau
//     (principal : jacquard-principal ; pilote : aucun, comportement habituel).
//
// CE QU'UN RÔLE RÈGLE
//   - OUTILS : seulement en restriction du profil d'outils du fil (server/mcp.mjs OUTILS_PAR_ROLE, choisi par le runner).
//   - MODÈLE (fils lancés) : conseillé, plancher Claude, « autre que le parent » ; sinon la chaîne du type de travail.
//   - CONSIGNE : dans la consigne du fil lancé (lancer_fil), ou ajoutée au prompt système du principal / pilote.
//   - EFFORT : allocation par défaut d'un fil lancé.
import { FORMAT_COMPTE_RENDU } from './delegation.mjs';
import { readFileSync, existsSync, readdirSync, statSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { controlerSkill } from './auto-amelioration.mjs';
import { lireCompetences } from './competences.mjs';

export const PROFILS = ['coordination', 'pilote', 'pilote_code', 'code', 'fil', 'plan', 'auditeur']; // jamais patron
export const POUR = ['principal', 'pilote', 'fil'];
export const NIVEAUX = ['lecture', 'edition', 'execution'];
export const RESEAUX = ['aucun', 'lecture', 'libre'];
// Écriture restreinte (30/11, chercheur) : « donnees » = le fil n'écrit QUE dans donnees/ de son projet (ses livrables),
// ni ailleurs dans le projet, ni dans les racines de l’utilisateur, ni de chantier git. null = ce que permet le niveau.
export const ECRITURES = ['donnees'];
export const NATIFS = ['Read', 'Glob', 'Grep', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'PowerShell', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill', 'TodoWrite'];
export const EFFORTS = { bas: 0.05, moyen: 0.3, haut: 1, tres_haut: 2 };
export const CLAUDE_RANG = ['haiku', 'sonnet', 'opus'];
export const DEFAUTS = { principal: 'jacquard-principal', pilote: null };
export const DOSSIER_PROJET = join('donnees', 'roles-bibliotheque');
// Outils de Jacquard toujours gardés (signaler un défaut de Jacquard n'est pas un droit d'agir).
// demander_permission : outil de permission du CLI Claude (--permission-prompt-tool) pour le patron ; sans lui, claude refuse de démarrer
// (30/11 : fil « assistant-mails » lancé depuis la conversation principale). Il ne donne aucun droit : il pose la question à l’utilisateur.
export const TOUJOURS = ['noter_amelioration', 'signaler_bug_harnais', 'plan_du_fil', 'demander_permission'];
const ID = /^[a-z][a-z0-9-]{1,39}$/;
const SKILL = /^[a-z0-9][a-z0-9-]{1,39}$/;
const MAX_CONSIGNE = 4000, MAX_HERITAGE = 5;
const CLES_DROITS = ['profil', 'niveau_max', 'reseau', 'ecriture', 'outils_natifs_retires', 'outils_jacquard'];
const CLES_AJOUTE = ['skills', 'consigne', 'mots'];
const CLES_RETIRE = ['skills', 'outils_jacquard', 'outils_natifs'];
// Rôle attribué à un fil lancé mais introuvable ou invalide : lecture seule, sans réseau, outils de lecture seulement.
const PRUDENCE = { niveau_max: 'lecture', reseau: 'aucun', outils_natifs_retires: ['WebFetch', 'WebSearch'], inconnu: true, outils_jacquard_retires: [],
  outils_jacquard: ['demander_a_utilisateur', 'fait_pour_utilisateur', 'voir_attente', 'lire_contexte_projet', 'lire_memoire', 'lire_profil', 'lire_skill', 'chercher_archive', 'lire_fil', 'chercher_lecons', 'afficher_fichier', 'lister_taches'] };

const sansAccents = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const liste = v => (v == null ? [] : Array.isArray(v) ? v : [v]).map(x => String(x).trim()).filter(Boolean);
const uniq = a => [...new Set(a)];
const plusBas = (ordre, a, b) => (!a ? b || null : !b ? a : ordre.indexOf(a) <= ordre.indexOf(b) ? a : b);

// ------------------------------------------------------------------------------------------------ lecture des fichiers
/** Fichier brut → objet « brut » (champs tels qu'écrits) avec sa consigne. Pur hors lecture. */
function brutDe(y, { id, consigneFichier = '', source }) {
  const b = y.bibliotheque ? { ...y.bibliotheque, id: y.id || id, nom: y.bibliotheque.nom || y.nom } : { ...y };
  if (!b.id) b.id = id;
  if (b.consigne == null && consigneFichier) b.consigne = consigneFichier;
  return { ...b, _source: source, _permanent: !!y.bibliotheque };
}
function lireDossierIntegre(base) {
  if (!existsSync(base)) return [];
  const out = [];
  for (const x of readdirSync(base, { withFileTypes: true })) {
    const f = join(base, x.name, 'role.yaml');
    if (!x.isDirectory() || !existsSync(f)) continue;
    try {
      const y = YAML.parse(readFileSync(f, 'utf8')) || {};
      if (!y.bibliotheque && !y.droits && !y.base) continue; // autre usage (rôle permanent sans fiche de bibliothèque)
      const fc = join(base, x.name, 'consigne.md');
      out.push(brutDe(y, { id: x.name, consigneFichier: !y.bibliotheque && existsSync(fc) ? readFileSync(fc, 'utf8') : '', source: 'integre' }));
    } catch (e) { out.push({ id: x.name, _source: 'integre', _erreur: `illisible : ${String(e.message).split('\n')[0]}` }); }
  }
  return out;
}
function lireDossierProjet(dir, source) {
  const d = join(dir, DOSSIER_PROJET);
  if (!existsSync(d)) return [];
  const out = [];
  for (const f of readdirSync(d)) {
    const m = /^([a-z][a-z0-9-]{1,39})\.ya?ml$/.exec(f); if (!m) continue;
    try {
      const y = YAML.parse(readFileSync(join(d, f), 'utf8')) || {};
      const fc = join(d, `${m[1]}.md`);
      out.push(brutDe(y, { id: m[1], consigneFichier: existsSync(fc) ? readFileSync(fc, 'utf8') : '', source }));
    } catch (e) { out.push({ id: m[1], _source: source, _erreur: `illisible : ${String(e.message).split('\n')[0]}` }); }
  }
  return out;
}
const empreinte = dirs => dirs.map(d => { try { return readdirSync(d).map(f => { try { return `${f}@${statSync(join(d, f)).mtimeMs}`; } catch { return f; } }).join(','); } catch { return '-'; } }).join('|');

// ------------------------------------------------------------------------------------------------ composition
/** Erreurs de forme d'un rôle brut (clés de composition comprises). */
function erreursBrut(b) {
  const e = [];
  if (!ID.test(String(b.id || ''))) e.push('id : minuscules, chiffres et tirets');
  for (const k of Object.keys(b.droits || {})) if (!CLES_DROITS.includes(k)) e.push(`droits.${k} : clé inconnue (un rôle ne peut que restreindre)`);
  for (const k of Object.keys(b.ajoute || {})) if (!CLES_AJOUTE.includes(k)) e.push(`ajoute.${k} : interdit (ajoute ne donne que des skills, de la consigne ou des mots-clés, jamais un outil)`);
  for (const k of Object.keys(b.retire || {})) if (!CLES_RETIRE.includes(k)) e.push(`retire.${k} : clé inconnue (${CLES_RETIRE.join(', ')})`);
  return e;
}
/** Normalise un rôle sans base. */
function normaliser(b) {
  return {
    id: String(b.id), nom: String(b.nom || b.id), court: String(b.court || '').trim(), description: String(b.description || '').trim(),
    quand: String(b.quand || '').trim(), pas_quand: String(b.pas_quand || '').trim(), pour: b.pour ? liste(b.pour) : ['fil'],
    droits: { profil: b.droits?.profil, niveau_max: b.droits?.niveau_max || null, reseau: b.droits?.reseau || null, ecriture: b.droits?.ecriture || null,
      outils_natifs_retires: uniq([...liste(b.droits?.outils_natifs_retires), ...liste(b.retire?.outils_natifs)]),
      outils_jacquard: b.droits?.outils_jacquard == null ? null : liste(b.droits.outils_jacquard), outils_jacquard_retires: liste(b.retire?.outils_jacquard) },
    modele: { type: b.modele?.type || 'chat', conseille: liste(b.modele?.conseille), plancher: b.modele?.plancher || null, autre_que_parent: !!b.modele?.autre_que_parent },
    effort: b.effort || 'moyen', skills: uniq([...liste(b.skills), ...liste(b.ajoute?.skills)]).filter(s => !liste(b.retire?.skills).includes(s)), mots: uniq([...liste(b.mots), ...liste(b.ajoute?.mots)]),
    // Module « Skills et rôles » (07/12) : « competences: dev-unreal, unreal-cpp:expert » (liste ouverte, niveau facultatif).
    competences: lireCompetences(b.competences),
    brief: { but: String(b.brief?.but || '').trim(), contexte: String(b.brief?.contexte || '').trim(), fini_quand: String(b.brief?.fini_quand || '').trim() },
    compte_rendu: String(b.compte_rendu || '').trim(), fin: String(b.fin || '').trim(),
    consigne: [String(b.consigne || '').trim(), String(b.ajoute?.consigne || '').trim()].filter(Boolean).join('\n\n'),
  };
}
/**
 * Rôle brut + base résolue → rôle composé. Les droits ne peuvent que se restreindre (intersection) ; le reste se
 * remplace (champ donné) ou se complète (ajoute) ou s'enlève (retire). Pur.
 */
export function composer(b, base) {
  if (!base) return normaliser(b);
  const e = [];
  if (b.droits?.profil && b.droits.profil !== base.droits.profil) e.push(`droits.profil : un rôle composé garde le profil de sa base (${base.droits.profil})`);
  const d = base.droits, x = b.droits || {};
  const retireJ = liste(b.retire?.outils_jacquard);
  let oj = d.outils_jacquard ? [...d.outils_jacquard] : null;
  if (x.outils_jacquard != null) oj = oj ? oj.filter(o => liste(x.outils_jacquard).includes(o)) : liste(x.outils_jacquard);
  if (oj) oj = oj.filter(o => !retireJ.includes(o));
  const r = {
    id: String(b.id), nom: String(b.nom || base.nom), court: String(b.court || base.court).trim(), description: String(b.description || base.description).trim(),
    quand: String(b.quand || base.quand).trim(), pas_quand: String(b.pas_quand ?? base.pas_quand).trim(), pour: b.pour ? liste(b.pour) : [...base.pour],
    droits: { profil: base.droits.profil, niveau_max: plusBas(NIVEAUX, d.niveau_max, x.niveau_max), reseau: plusBas(RESEAUX, d.reseau, x.reseau),
      ecriture: d.ecriture || x.ecriture || null, // restriction d'écriture : une base qui la pose la garde toujours
      outils_natifs_retires: uniq([...d.outils_natifs_retires, ...liste(x.outils_natifs_retires), ...liste(b.retire?.outils_natifs)]),
      outils_jacquard: oj, outils_jacquard_retires: oj ? [] : uniq([...(d.outils_jacquard_retires || []), ...retireJ]) },
    modele: { ...base.modele, ...(b.modele ? { ...b.modele, conseille: b.modele.conseille ? liste(b.modele.conseille) : base.modele.conseille, autre_que_parent: b.modele.autre_que_parent ?? base.modele.autre_que_parent } : {}) },
    effort: b.effort || base.effort,
    skills: uniq([...(b.skills ? liste(b.skills) : base.skills), ...liste(b.ajoute?.skills)]).filter(s => !liste(b.retire?.skills).includes(s)),
    mots: uniq([...base.mots, ...liste(b.mots), ...liste(b.ajoute?.mots)]),
    competences: b.competences != null ? lireCompetences(b.competences) : [...(base.competences || [])],
    brief: { ...base.brief, ...Object.fromEntries(Object.entries(b.brief || {}).map(([k, v]) => [k, String(v || '').trim()])) },
    compte_rendu: String(b.compte_rendu || base.compte_rendu).trim(), fin: String(b.fin || base.fin).trim(),
    consigne: [String(b.consigne != null ? b.consigne : base.consigne).trim(), String(b.ajoute?.consigne || '').trim()].filter(Boolean).join('\n\n'),
  };
  if (e.length) r._erreurs = e;
  return r;
}

/** Valide une définition résolue → liste d'erreurs (vide = valide). */
export function validerRole(d) {
  const e = [...(d._erreurs || [])];
  if (!ID.test(String(d.id || ''))) e.push('id : minuscules, chiffres et tirets');
  for (const k of ['nom', 'court', 'description', 'quand', 'consigne', 'compte_rendu', 'fin']) if (!String(d[k] || '').trim()) e.push(`${k} manquant`);
  if (String(d.court || '').length > 60) e.push('court : 60 caractères au plus (c\'est la ligne vue par le coordinateur)');
  if (String(d.consigne || '').length > MAX_CONSIGNE) e.push(`consigne trop longue (${MAX_CONSIGNE} caractères au plus)`);
  if (!d.pour?.length || d.pour.some(p => !POUR.includes(p))) e.push(`pour : liste parmi ${POUR.join(', ')}`);
  const r = d.droits || {};
  if (!PROFILS.includes(r.profil)) e.push(`droits.profil : ${PROFILS.join(' | ')}`);
  // Le profil « coordination » (conversation principale) ne sert qu'au créneau principal ; un fil lancé ne l'a jamais.
  if (r.profil === 'coordination' && d.pour.some(p => p !== 'principal')) e.push('profil coordination : seulement pour: [principal]');
  if (d.pour?.includes('principal') && r.profil !== 'coordination') e.push('pour principal : profil coordination attendu');
  if (r.niveau_max && !NIVEAUX.includes(r.niveau_max)) e.push(`droits.niveau_max : ${NIVEAUX.join(' | ')}`);
  if (r.reseau && !RESEAUX.includes(r.reseau)) e.push(`droits.reseau : ${RESEAUX.join(' | ')}`);
  if (r.ecriture && !ECRITURES.includes(r.ecriture)) e.push(`droits.ecriture : ${ECRITURES.join(' | ')} (ou rien)`);
  for (const o of r.outils_natifs_retires || []) if (!NATIFS.includes(o)) e.push(`outil natif inconnu : ${o}`);
  for (const o of [...(r.outils_jacquard || []), ...(r.outils_jacquard_retires || [])]) if (!/^[a-z][a-z0-9_]+$/.test(o)) e.push(`outil de Jacquard au nom invalide : ${o}`);
  if (r.outils_jacquard && !r.outils_jacquard.length) e.push('droits.outils_jacquard : liste vide (rien ne resterait)');
  const m = d.modele || {};
  if (!m.type) e.push('modele.type manquant');
  if (m.plancher && !CLAUDE_RANG.includes(m.plancher)) e.push(`modele.plancher : ${CLAUDE_RANG.join(' | ')}`);
  for (const s of m.conseille || []) if (!/^[\w.-]+:[\w./:-]*$/.test(s)) e.push(`modele.conseille : « ${s} » n'est pas « fournisseur:modèle »`);
  if (d.effort && !(d.effort in EFFORTS)) e.push(`effort : ${Object.keys(EFFORTS).join(' | ')}`);
  for (const s of d.skills || []) if (!SKILL.test(s)) e.push(`skill au nom invalide : ${s}`);
  if (d.pour?.includes('fil')) for (const k of ['but', 'contexte', 'fini_quand']) if (!String(d.brief?.[k] || '').trim()) e.push(`brief.${k} manquant (gabarit du brief, lot 2)`);
  // Mêmes contrôles que les skills automatiques : pas d'élargissement de droits, pas de noyau, pas de secret, pas de commande dangereuse.
  const c = controlerSkill({ nom: d.id, description: `${d.description} ${d.quand}`.slice(0, 590), corps: [d.consigne, d.compte_rendu, d.fin, d.brief?.but, d.brief?.contexte, d.brief?.fini_quand].join('\n') });
  for (const x of c.raisons) if (!/trop long/.test(x)) e.push(`contrôle de sécurité : ${x}`);
  return e;
}

/**
 * Résout une liste de rôles bruts (intégrés puis couches de projets, du plus lointain au plus proche) → { roles, erreurs }.
 * Une couche qui reprend un id existant le SURCHARGE (base implicite = la version d'en dessous). Pur.
 */
export function resoudre(couches) {
  const bruts = new Map(); // id → pile de bruts (du plus bas au plus haut)
  for (const c of couches) for (const b of c) { if (!b?.id) continue; (bruts.get(b.id) || bruts.set(b.id, []).get(b.id)).push(b); }
  const faits = new Map(), erreurs = [];
  const resoudreId = (id, niveau = null, chemin = []) => {
    const pile = bruts.get(id); if (!pile) return { erreur: `base inconnue « ${id} »` };
    const i = niveau == null ? pile.length - 1 : niveau;
    const cle = `${id}#${i}`;
    if (faits.has(cle)) return faits.get(cle);
    if (chemin.includes(cle) || chemin.length > MAX_HERITAGE) return { erreur: `héritage circulaire ou trop profond (${[...chemin, cle].join(' → ')})` };
    const b = pile[i];
    let res;
    if (b._erreur) res = { erreur: b._erreur };
    else {
      const eb = erreursBrut(b);
      // Base : explicite (base: <id>) ; sinon, pour une surcharge, la version d'en dessous du même id.
      const baseId = b.base ? String(b.base) : null;
      let base = null, herite = [];
      if (baseId && baseId !== id) { const r = resoudreId(baseId, null, [...chemin, cle]); if (r.erreur) eb.push(r.erreur); else { base = r.def; herite = [baseId, ...(r.def.herite || [])]; } }
      else if (i > 0) { const r = resoudreId(id, i - 1, [...chemin, cle]); if (r.erreur) eb.push(r.erreur); else { base = r.def; herite = r.def.herite || []; } }
      else if (baseId === id) eb.push('un rôle ne peut pas être sa propre base');
      const def = composer(b, base);
      Object.assign(def, { herite, source: b._source, surcharge: i > 0 && (!baseId || baseId === id), permanent: !!b._permanent || !!base?.permanent });
      // Base illisible ou inconnue : seule cette erreur compte (le reste en découle).
      const e = eb.length && (baseId || i > 0) && !base ? eb : [...eb, ...validerRole(def)];
      delete def._erreurs;
      res = e.length ? { erreur: e.join(' ; '), erreurs: e } : { def };
    }
    faits.set(cle, res);
    return res;
  };
  const roles = [];
  for (const id of [...bruts.keys()].sort()) {
    const r = resoudreId(id);
    if (r.def) roles.push(r.def); else erreurs.push({ id, erreurs: r.erreurs || [r.erreur] });
  }
  return { roles, erreurs };
}

const caches = new Map();
/**
 * Rôles vus depuis un projet : intégrés (prompts/roles) + couches des projets de la racine au projet (donnees/
 * roles-bibliotheque). dossiers = dossiers des projets, du plus lointain au plus proche. → { roles, erreurs }.
 */
export function chargerRoles(root, { dossiers = [] } = {}) {
  const base = join(root, 'prompts', 'roles');
  const ds = dossiers.filter(Boolean);
  const sousDirs = existsSync(base) ? readdirSync(base).map(x => join(base, x)) : [];
  const cle = `${empreinte(sousDirs)}#${empreinte(ds.map(d => join(d, DOSSIER_PROJET)))}`;
  const k = `${base}|${ds.join('|')}`;
  const c = caches.get(k); if (c && c.cle === cle) return c.val;
  const val = resoudre([lireDossierIntegre(base), ...ds.map((d, i) => lireDossierProjet(d, i === ds.length - 1 ? 'projet' : 'parent'))]);
  caches.set(k, { cle, val });
  return val;
}

/** « id (ligne courte) » pour le coordinateur, rôles utilisables par un fil seulement. */
export const listeCourte = roles => roles.filter(r => r.pour.includes('fil')).map(r => `${r.id} (${r.court})`).join(' ; ');

/** Restrictions d'un rôle (ce que le runner applique au fil). */
export function restrictions(d) {
  if (!d) return null;
  const r = d.droits || {};
  const natifs = uniq([...(r.outils_natifs_retires || []), ...(r.reseau === 'aucun' ? ['WebFetch', 'WebSearch'] : [])]);
  return { role: d.id, niveau_max: r.niveau_max || null, reseau: r.reseau || null, ecriture: r.ecriture || null, outils_natifs_retires: natifs, outils_jacquard: r.outils_jacquard ? [...r.outils_jacquard] : null, outils_jacquard_retires: [...(r.outils_jacquard_retires || [])] };
}

/** Harnais du fil restreint par le rôle : niveau et réseau ne peuvent que baisser, retraits cumulés. Pur. */
export function restreindreHarnais(H, r) {
  if (!r) return H;
  const out = { ...H, outils_retires: uniq([...(H.outils_retires || []), ...(r.outils_natifs_retires || [])]) };
  if (r.niveau_max && NIVEAUX.indexOf(r.niveau_max) < NIVEAUX.indexOf(out.niveau_max || 'execution')) out.niveau_max = r.niveau_max;
  if (r.reseau && RESEAUX.indexOf(r.reseau) < RESEAUX.indexOf(out.reseau || 'libre')) out.reseau = r.reseau;
  if (r.ecriture) out.ecriture = r.ecriture;
  if (out.reseau === 'aucun') out.connecteurs = [];
  return out;
}

/** Outils de Jacquard d'un fil à rôle : profil ∩ liste du rôle − retirés (jamais plus que le profil). Pur. */
export function outilsEffectifs(outilsProfil, r) {
  let p = [...(outilsProfil || [])];
  if (!r) return p;
  if (r.outils_jacquard) { const g = new Set([...r.outils_jacquard, ...TOUJOURS]); p = p.filter(n => g.has(n)); }
  if (r.outils_jacquard_retires?.length) p = p.filter(n => TOUJOURS.includes(n) || !r.outils_jacquard_retires.includes(n));
  return p;
}

const rangClaude = sel => { const m = /^claude:(haiku|sonnet|opus)/.exec(String(sel || '')); return m ? CLAUDE_RANG.indexOf(m[1]) : -1; };
const fournisseur = sel => String(sel || '').split(':')[0];
/**
 * Modèle d'un fil à rôle. demande = modèle choisi par l'appelant (prioritaire, remonté au plancher pour Claude) ;
 * parentSel = modèle du fil qui délègue (« autre que le parent ») ; essayer(sel) lève si indisponible. → { sel, raison }.
 */
export function choisirModele(d, { demande = null, parentSel = null, essayer = () => {} } = {}) {
  const m = d?.modele || {};
  const ok = s => { try { essayer(s); return true; } catch { return false; } };
  const plancher = s => {
    const r = rangClaude(s), p = m.plancher ? CLAUDE_RANG.indexOf(m.plancher) : -1;
    return r >= 0 && p > r && ok(`claude:${m.plancher}`) ? { sel: `claude:${m.plancher}`, raison: `plancher du rôle (${m.plancher})` } : null;
  };
  if (demande && demande !== 'auto') return plancher(demande) || { sel: demande, raison: 'modèle demandé' };
  const autre = s => !m.autre_que_parent || !parentSel || (fournisseur(s) !== fournisseur(parentSel) && s !== parentSel);
  for (const s of m.conseille || []) if (autre(s) && ok(s)) return { sel: s, raison: m.autre_que_parent && parentSel ? `conseillé, autre que le modèle du parent (${parentSel})` : 'conseillé par le rôle' };
  // 03/12 (routage léger) : le plus léger d'abord (au-dessus du plancher du rôle), Opus en dernier.
  if (m.autre_que_parent && parentSel) for (const s of ['claude:sonnet', 'claude:haiku', 'claude:opus']) if (s !== parentSel && rangClaude(s) >= (m.plancher ? CLAUDE_RANG.indexOf(m.plancher) : 0) && ok(s)) return { sel: s, raison: `autre modèle que le parent (${parentSel})` };
  return { sel: 'auto', raison: `chaîne du type « ${m.type || 'chat'} »` };
}

export const allocationEffort = d => EFFORTS[d?.effort] ?? EFFORTS.moyen;

/**
 * Outils coupés par le rôle, dits au début (fiche 50a918e9132d, 06/12 : le designer appelait Bash, retiré par son rôle,
 * et prenait une erreur évitable). Ligne vide si le rôle ne coupe rien. Pur.
 */
export function ligneOutilsCoupes(d) {
  const r = restrictions(d);
  const n = r?.outils_natifs_retires || [];
  return n.length ? `Outils coupés pour ce rôle : ${n.join(', ')}. Ne les appelle pas ; passe par les outils de Jacquard listés dans ton prompt.` : '';
}

/** Consigne d'un fil lancé : rôle (consigne, skills, fin, compte rendu) puis la consigne de l'appelant. */
export function consigneAvecRole(d, consigne, { skillsDispo = null } = {}) {
  if (!d) return String(consigne || '');
  const sk = (d.skills || []).filter(s => !skillsDispo || skillsDispo.includes(s));
  return [
    `# Ton rôle : ${d.nom}`, d.consigne, ligneOutilsCoupes(d),
    sk.length ? `## Skills utiles\n${sk.map(s => `- ${s}`).join('\n')}\n(Charge-les avec l'outil Skill, ou lire_skill, quand le moment vient.)` : '',
    `## Fini quand (rôle)\n${d.fin}`, `## Compte rendu attendu\n${d.compte_rendu}\nForme (commune à tous les rôles) : ${FORMAT_COMPTE_RENDU}`, '---', String(consigne || '').trim(),
  ].filter(Boolean).join('\n\n');
}
/** Bloc ajouté au prompt système d'un principal ou d'un pilote (rôle par affectation). Stable d'un tour à l'autre. */
export function blocRoleSysteme(d) {
  if (!d) return '';
  const sk = d.skills || [];
  return [`# Ton rôle : ${d.nom}`, d.consigne, ligneOutilsCoupes(d), sk.length ? `Skills utiles : ${sk.join(', ')}.` : '', d.compte_rendu ? `## Quand tu rends compte\n${d.compte_rendu}` : ''].filter(Boolean).join('\n\n');
}

/** Recherche dans les rôles (mot-clé, sans accents ; tous les mots doivent figurer). */
export function chercherRoles(roles, q = '') {
  const mots = sansAccents(q).toLowerCase().split(/\s+/).filter(Boolean);
  if (!mots.length) return roles;
  return roles.map(r => {
    const t = sansAccents([r.id, r.nom, r.court, r.description, r.quand, ...(r.mots || []), ...(r.skills || []), ...(r.herite || []), ...(r.competences || []).map(c => c.nom)].join(' ')).toLowerCase();
    const fort = sansAccents(`${r.id} ${r.nom} ${(r.mots || []).join(' ')}`).toLowerCase();
    const s = mots.reduce((n, w) => n + (t.includes(w) ? 1 + (fort.includes(w) ? 1 : 0) : -100), 0);
    return [s, r];
  }).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]).map(([, r]) => r);
}

// ------------------------------------------------------------------------------------------------ rôles des fils et affectations
/** Créneau d'un fil : 'principal' (conversation principale), 'pilote' (coordinateur d'un projet) ou null (fil de travail). */
export function creneauDu(thread, projet, task_id = null) {
  if (!thread || thread.kind !== 'coordinateur' || task_id || thread.id === 'verif') return null;
  return projet?.kind === 'racine' ? 'principal' : 'pilote';
}
const ouvrir = (db) => {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS roles_fils (thread_id TEXT PRIMARY KEY, role TEXT NOT NULL, cree_le TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS roles_affectations (cle TEXT PRIMARY KEY, role TEXT NOT NULL, par TEXT, maj_le TEXT NOT NULL)`);
};
/** Dossiers des projets du plus lointain au plus proche (pour les surcharges). */
const dossiersDe = (db, projectDir, project_id) => { if (!project_id || !projectDir) return []; try { return db.ancestors(project_id).map(p => projectDir(p.id)); } catch { return []; } };

/**
 * Rôle effectif d'un fil → { def, restrictions, source: 'fil'|'principal'|'pilote', id } ou null.
 *   - fil lancé avec un rôle (roles_fils) : ce rôle ; introuvable → PRUDENCE (lecture seule), jamais plus de droits ;
 *   - principal / pilote : rôle affecté (roles_affectations, le plus proche des parents pour un pilote), sinon défaut ;
 *     introuvable → défaut du créneau (le comportement habituel), journalisé par l'appelant.
 */
export function roleDuFil(db, thread, { root, projectDir = null, task_id = null } = {}) {
  if (!thread || thread.id === 'verif') return null;
  let projet = null; try { projet = db.getProject(thread.project_id); } catch {}
  const vue = () => chargerRoles(root, { dossiers: dossiersDe(db, projectDir, thread.project_id) }).roles;
  let id = null; try { id = db.raw.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(thread.id)?.role || null; } catch {}
  if (id) {
    try { const d = vue().find(r => r.id === id && r.pour.includes('fil')); if (d) return { def: d, restrictions: restrictions(d), source: 'fil', id }; } catch {}
    return { def: null, restrictions: { ...PRUDENCE, role: id }, source: 'fil', id, introuvable: true };
  }
  const cr = creneauDu(thread, projet, task_id);
  if (!cr) return null;
  const aff = affectationDe(db, cr, thread.project_id);
  const cand = [aff?.role, DEFAUTS[cr]].filter(Boolean);
  let roles = []; try { roles = vue(); } catch {}
  for (const c of cand) { const d = roles.find(r => r.id === c && r.pour.includes(cr)); if (d) return { def: d, restrictions: restrictions(d), source: cr, id: d.id, ...(aff && c !== aff.role ? { introuvable: aff.role } : {}) }; }
  return aff ? { def: null, restrictions: null, source: cr, id: null, introuvable: aff.role } : null;
}
/** Affectation d'un créneau : principal (global) ou pilote (projet, sinon le parent le plus proche). */
export function affectationDe(db, creneau, project_id = null) {
  try {
    if (creneau === 'principal') return db.raw.prepare(`SELECT role, par, maj_le FROM roles_affectations WHERE cle = 'principal'`).get() || null;
    const chaine = (db.ancestors(project_id) || []).map(p => p.id).reverse();
    for (const pid of chaine) { const r = db.raw.prepare(`SELECT role, par, maj_le FROM roles_affectations WHERE cle = ?`).get(`pilote:${pid}`); if (r) return { ...r, projet: pid }; }
  } catch {}
  return null;
}

// Rôles qu'on ne désactive pas (module « Skills et rôles ») : ceux qui tiennent un créneau (principal, pilote) et les rôles
// permanents (auditeur) ; un rôle désactivé n'est plus proposé ni accepté par lancer_fil (les fils déjà lancés le gardent).
export const indesactivable = r => !!r && (r.permanent || (r.pour || []).some(p => p !== 'fil'));

export function createRolesFils({ db, root, projectDir = null, etats = null }) {
  ouvrir(db);
  const inactifs = () => { try { return etats ? etats.inactifs('role') : new Set(); } catch { return new Set(); } };
  // toutes: true → aussi les désactivés (marqués actif: false) : module « Skills et rôles », Bibliothèque de l’utilisateur.
  const vue = (project_id = null, { toutes = true } = {}) => {
    const v = chargerRoles(root, { dossiers: dossiersDe(db, projectDir, project_id) }), ina = inactifs();
    const roles = v.roles.map(r => ({ ...r, actif: indesactivable(r) || !ina.has(r.id) }));
    return { ...v, roles: toutes ? roles : roles.filter(r => r.actif) };
  };
  return {
    tous: vue,
    get: (id, project_id = null, { toutes = false } = {}) => vue(project_id, { toutes }).roles.find(r => r.id === String(id || '').trim().toLowerCase()) || null,
    ids: (project_id = null, pour = 'fil') => vue(project_id, { toutes: false }).roles.filter(r => r.pour.includes(pour)).map(r => r.id),
    estInactif: id => !!id && inactifs().has(String(id).trim().toLowerCase()),
    /**
     * Module « Skills et rôles » : retouche d'un rôle dans un projet (fichier donnees/roles-bibliotheque/<id>.yaml, surcharge
     * du rôle d'en dessous). Champs de présentation seulement (jamais de droits : une surcharge ne peut que restreindre,
     * et ici elle n'y touche pas). Valeur vide = reprendre celle de la base. → rôle résolu
     */
    retoucher(id, project_id, champs = {}) {
      id = String(id || '').trim().toLowerCase(); if (!ID.test(id)) throw new Error('rôle invalide');
      if (!project_id || !projectDir) throw new Error('choisis le projet où retoucher ce rôle');
      if (!vue(project_id).roles.some(r => r.id === id)) throw new Error(`rôle inconnu : ${id}`);
      const d = join(projectDir(project_id), DOSSIER_PROJET), f = join(d, `${id}.yaml`);
      let y = {}; try { y = existsSync(f) ? YAML.parse(readFileSync(f, 'utf8')) || {} : {}; } catch { throw new Error('surcharge existante illisible : corrige-la à la main'); }
      for (const k of ['nom', 'court', 'description', 'quand', 'pas_quand', 'effort']) if (champs[k] !== undefined) { const v = String(champs[k] || '').trim().slice(0, 2000); if (v) y[k] = v; else delete y[k]; }
      if (champs.mots !== undefined) { const l = liste(typeof champs.mots === 'string' ? champs.mots.split(',') : champs.mots).map(m => String(m).trim()).filter(Boolean).slice(0, 30); if (l.length) y.mots = l; else delete y.mots; }
      if (champs.competences !== undefined) { const l = lireCompetences(champs.competences).map(c => (c.niveau ? `${c.nom}:${c.niveau}` : c.nom)); if (l.length) y.competences = l.join(', '); else delete y.competences; }
      if (champs.consigne_ajout !== undefined) { const v = String(champs.consigne_ajout || '').trim().slice(0, 6000); y.ajoute = { ...(y.ajoute || {}) }; if (v) y.ajoute.consigne = v; else delete y.ajoute.consigne; if (!Object.keys(y.ajoute).length) delete y.ajoute; }
      mkdirSync(d, { recursive: true });
      const t = `${f}.tmp-${process.pid}`; writeFileSync(t, YAML.stringify(y)); renameSync(t, f);
      const r = vue(project_id).roles.find(x => x.id === id);
      if (!r) { const e = chargerRoles(root, { dossiers: dossiersDe(db, projectDir, project_id) }).erreurs.find(x => x.id === id); throw new Error(`rôle invalide après retouche : ${(e?.erreurs || []).join(' ; ')}`); }
      return r;
    },
    attribuer(thread_id, role) { db.raw.prepare(`INSERT INTO roles_fils(thread_id, role, cree_le) VALUES (?, ?, ?) ON CONFLICT(thread_id) DO UPDATE SET role = excluded.role`).run(thread_id, role, new Date().toISOString()); },
    roleDe: thread_id => { try { return db.raw.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(thread_id)?.role || null; } catch { return null; } },
    /** Affectations vues d'un projet : principal, pilote (effectif, avec d'où il vient) et les choix possibles. */
    affectations(project_id = null) {
      const rs = vue(project_id).roles;
      const pil = project_id ? affectationDe(db, 'pilote', project_id) : null;
      const pr = affectationDe(db, 'principal');
      return {
        principal: { role: pr?.role || DEFAUTS.principal, choisi: !!pr, par: pr?.par || null },
        pilote: project_id ? { role: pil?.role || DEFAUTS.pilote, choisi: !!pil, herite_de: pil && pil.projet !== project_id ? pil.projet : null, par: pil?.par || null } : null,
        choix: { principal: rs.filter(r => r.pour.includes('principal')).map(r => r.id), pilote: rs.filter(r => r.pour.includes('pilote')).map(r => r.id) },
      };
    },
    /** Remplace le rôle d'un créneau (null = retour au défaut). Le rôle doit exister et être prévu pour ce créneau. */
    affecter({ creneau, project_id = null, role = null, par = 'proprio' }) {
      if (!['principal', 'pilote'].includes(creneau)) throw new Error('créneau : principal ou pilote');
      if (creneau === 'pilote' && !project_id) throw new Error('pilote : projet attendu');
      const cle = creneau === 'principal' ? 'principal' : `pilote:${project_id}`;
      if (role == null || role === '') { db.raw.prepare(`DELETE FROM roles_affectations WHERE cle = ?`).run(cle); return { cle, role: null }; }
      const d = vue(creneau === 'pilote' ? project_id : null).roles.find(r => r.id === role);
      if (!d) throw new Error(`rôle inconnu « ${role} »`);
      if (!d.pour.includes(creneau)) throw new Error(`le rôle « ${role} » n'est pas prévu pour « ${creneau} » (pour: ${d.pour.join(', ')})`);
      db.raw.prepare(`INSERT INTO roles_affectations(cle, role, par, maj_le) VALUES (?, ?, ?, ?) ON CONFLICT(cle) DO UPDATE SET role = excluded.role, par = excluded.par, maj_le = excluded.maj_le`).run(cle, role, String(par).slice(0, 80), new Date().toISOString());
      return { cle, role };
    },
  };
}
