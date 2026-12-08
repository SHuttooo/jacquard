// Déploiement par l'agent sur l'accord écrit de l’utilisateur (règle du 29/11/2026 : « je ne veux plus devoir faire moi-même
// Appliquer […] mais Jacquard Évolution devra attendre un message précis, par exemple ok next »).
//
//  1. L’utilisateur écrit une phrase d'accord (« ok next » par défaut, liste dans config/protege.yaml › accord_deploiement)
//     en PREMIÈRE LIGNE d'un message, dans un fil du projet « Jacquard — évolution ». Seule la route de l'interface
//     (session de l’utilisateur) note l'accord : un message d'agent, un relais ou un réveil automatique n'en crée jamais.
//  2. L'accord vaut pour le next de cet instant (commit noté) et pour UN déploiement, pendant validite_h heures.
//     Si next bouge après l'accord, l'accord ne vaut plus : l'agent redemande.
//  3. L'agent du fil appelle deployer_next : la partie hors noyau passe par la porte d'Appliquer (tests, essai de
//     démarrage, santé, retour arrière) ; la partie noyau devient une demande « accord_fil » que l'hôte du NAS
//     (maj.sh surveiller, chaque minute) applique après avoir revérifié l'accord ET le message dans la base, puis
//     reconstruit l'image si le Dockerfile ou docker-compose.yml change.
// Les accords sont écrits dans data/deploiements/accords (intouchable pour les agents : config/protege.yaml).
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';

export const PROJET_EVOLUTION = 'jacquard-next';
export const PHRASES_DEFAUT = ['ok next'];
export const VALIDITE_H_DEFAUT = 24;

// Première ligne, sans accents, casse, ponctuation ni espaces en trop : « OK next ! » = « ok next ».
export const normaliser = s => String(s || '').trim().split('\n')[0].normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function estPhraseAccord(texte, phrases = PHRASES_DEFAUT) {
  const l = normaliser(texte);
  return !!l && phrases.map(normaliser).filter(Boolean).includes(l);
}
// Réglages lus dans config/protege.yaml (noyau, lecture seule dans le conteneur) : un agent ne peut pas ajouter « ok ».
export const PAR_JOUR_MAX = 8;
export function reglagesAccord(protegeYaml) {
  let a = null;
  try { a = (YAML.parse(String(protegeYaml || '')) || {}).accord_deploiement; } catch {}
  const phrases = Array.isArray(a?.phrases) && a.phrases.map(normaliser).filter(p => p.length >= 4).length ? a.phrases.map(String) : PHRASES_DEFAUT;
  const h = Number(a?.validite_h);
  // Mise en service seule « si vert » (P2, 02/12, docs/propositions-noyau-evolution.md) : désactivée par défaut (ok_next).
  const auto = a?.auto && typeof a.auto === 'object' ? a.auto : {};
  const fen = Array.isArray(auto.fenetre) && auto.fenetre.length === 2 && auto.fenetre.every(x => /^\d{1,2}:\d{2}$/.test(String(x))) ? auto.fenetre.map(String) : ['02:00', '06:00'];
  const exclus = [...EXCLUS_AUTO];
  for (const x of Array.isArray(auto.exclus) ? auto.exclus : []) { try { exclus.push(new RegExp(String(x))); } catch {} }
  return { phrases, validite_h: h > 0 && h <= 72 ? h : VALIDITE_H_DEFAUT, actif: a?.actif !== false,
    mode: a?.mode === 'auto_si_vert' ? 'auto_si_vert' : 'ok_next',
    // Livraison au fil de l'eau (07/12) : jusqu'à PAR_JOUR_MAX par 24 h (2 avant) ; suite « derniere_verte » = la dernière
    // suite complète verte (cette nuit ou la précédente) sur un ANCÊTRE de next suffit quand tous les commits ajoutés
    // depuis viennent de lots vérifiés verts ; « meme_commit » (défaut) = suite de cette nuit sur ce commit exact.
    auto: { par_jour: Math.min(Math.max(Math.floor(Number(auto.par_jour)) || 2, 1), PAR_JOUR_MAX), fenetre: fen, calme_min: Math.max(Number(auto.calme_min) || 30, 10), exclus,
      suite: auto.suite === 'derniere_verte' ? 'derniere_verte' : 'meme_commit' } };
}

// ------------------------------------------------------------------ Mise en service seule « si vert » (P2, 02/12/2026)
// Fichiers JAMAIS mis en service seuls (toujours « ok next »), en plus du noyau de protege.yaml : garde et ses modules,
// règles et réglages, accords et envois vers l'extérieur, déploiement et hôte, PC et appli Electron. La liste de
// protege.yaml › accord_deploiement.auto.exclus s'AJOUTE à celle-ci (elle ne peut pas la réduire).
const RE_TESTS = /^scripts\/test-/;
// npm-shrinkwrap.json (prioritaire sur package-lock.json) et .npmrc (registre, scripts) : relecture Codex du 03/12.
const RE_PACKAGE_JSON = /^(package(-lock)?\.json|npm-shrinkwrap\.json|\.npmrc)$/;
export const EXCLUS_AUTO = [
  /^server\/garde/, /^server\/(droits|securite|accords|accords-exterieurs|accord-deploiement|remontee-accords|resume-accord|promotion|mises-a-jour|versions|mise-en-service-auto)\.mjs$/,
  /^config\//, /^plugin\//,
  /^server\/(gmail|google-apis|mcp-google|echeances-google|messagerie[\w-]*|messages-[\w-]+|file-messages|push|proposer-envoi)\.mjs$/,
  /^deploy\//, /^scripts\/(maj|lourd)/, /^hote\//, /^Dockerfile/, /^docker-compose/,
  /^electron\//, /^server\/(commandes-pc|routes-pc|recuperation-pc|executeur-pc|pc-[\w-]+)\.mjs$/, /^server\/zones-protegees-pc/, /^pc\//, /^installeurs\//,
  // Chaîne qui décide du « vert » (audit croisé du 03/12) : un lot qui la touche pourrait se déclarer vert lui-même.
  // Pilote, rôles (Auditeur), quota, suite de la nuit, chantiers, périmètre, attente, mises à jour de l'appli, santé
  // profonde, consignes de l'Auditeur, dépendances et commande « npm test », tests, outils de test, d'essai et de publication.
  /^server\/(pilote-evolution|roles-permanents|evolution-quota|evolution-suite-nuit|chantiers|perimetre|attente|appli-maj|sante-profonde)\.mjs$/,
  // Relecture croisée, file next (et sa reprise, ses routes, son recalage), fermeture des fiches, preuves git, fin fiable,
  // récurrents, rejeu PC, deuxième avis, accord transmis (défaut 8 de l'audit croisé du 03/12, motifs exacts).
  /^server\/(relecture-croisee|file-next|file-next-auto|routes-file-next|recalage-file|fermeture-fiches|preuve|fin-fiable|recurrents|pc-en-attente|mcp-deuxieme-avis|accord-transmis)\.mjs$/,
  /^prompts\/roles\/auditeur\//, RE_PACKAGE_JSON,
  RE_TESTS, /^scripts\/suite/, /^scripts\/(tests-cibles|essai-demarrage|lancer-tests)/, /^scripts\/publier-appli/,
  /^config\/tests-connus\.yaml$/,
];
/**
 * Exception aux tests (accord écrit de l’utilisateur, 03/12/2026 14 h 55 : « ok tests ajoutés hors exclusions ») : un NOUVEAU
 * fichier de test (statut A du diff, absent de la branche en service, scripts/test-*.mjs) n'est pas exclu. Modifier,
 * supprimer ou renommer un test existant, toucher config/tests-connus.yaml ou un lanceur de tests reste exclu. Seul
 * RE_TESTS est levé : si un autre motif (ex. protege.yaml › auto.exclus) vise le fichier, il reste exclu. Pur.
 */
export const RE_NOUVEAU_TEST = /^scripts\/test-[^/]+\.mjs$/;
// packageTests : package.json ne change que sa liste de tests (packageSeulementTests ci-dessous, calculé sur les JSON
// avant/après) ; seul le motif package.json est alors levé, pour package.json seulement (jamais package-lock.json).
export function exclusAuto(f, exclus, ajouts = [], { packageTests = false } = {}) {
  const motifs = exclus.filter(re => re.test(f));
  if (!motifs.length) return false;
  if (f === 'package.json' && packageTests === true && motifs.every(re => re === RE_PACKAGE_JSON)) return false;
  return !(RE_NOUVEAU_TEST.test(f) && ajouts.includes(f) && motifs.every(re => re === RE_TESTS));
}
/**
 * Exception package.json (accord écrit de l’utilisateur, 03/12/2026 21 h 14 : « ok noyau package.json liste des tests ») :
 * chaque lot ajoute son test à « npm test », et package.json était toujours exclu, donc rien ne partait seul. Accepté
 * SEULEMENT si, sur les JSON parsés avant/après : tout est identique (dépendances, autres scripts, postinstall, champs…)
 * sauf les scripts « test » / « test:ui » déjà présents ; leur nouvelle valeur est une suite « && » de lancements de
 * fichiers de test, chacun « node [--no-warnings] scripts/test-<nom>.mjs » (test:ui : test/ui/<nom>.mjs), sans
 * argument ni autre commande ; et aucun lancement d'avant ne disparaît (ajouts et réordonnancement seulement).
 * JSON illisible, clé ajoutée ou retirée, autre script touché → refus. Pur. → { ok, raison }.
 */
// Relecture Codex (03/12) : chaîne validée telle que npm la passe au shell (aucune normalisation, aucun caractère de
// contrôle, séparateur exact « && » entre espaces simples) ; clés propres seulement (Object.hasOwn, pas de __proto__ ni
// constructor hérités) ; comparaison récursive indépendante de l'ordre des clés, nombres non finis refusés ; nombre
// d'occurrences de chaque lancement jamais en baisse ; un lancement d'avant gardé tel quel n'est pas revalidé.
const SEG_TEST = { test: /^node(?: --no-warnings)? (scripts\/test-[\w.-]+\.mjs)$/, 'test:ui': /^node(?: --no-warnings)? (test\/ui\/[\w.-]+\.mjs)$/ };
const SEP_TESTS = ' && ';
const objetJson = x => x !== null && typeof x === 'object' && !Array.isArray(x);
// Ordre des clés compris (relecture Codex 2 : l'ordre de « exports » / « imports » change le module chargé) ; profondeur
// bornée (refus plutôt qu'exception).
function egalJson(x, y, p = 0) {
  if (p > 200) return false;
  if (typeof x === 'number' || typeof y === 'number') return Number.isFinite(x) && Number.isFinite(y) && x === y;
  if (Array.isArray(x) || Array.isArray(y)) return Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => egalJson(v, y[i], p + 1));
  if (objetJson(x) || objetJson(y)) {
    if (!objetJson(x) || !objetJson(y)) return false;
    const kx = Object.keys(x), ky = Object.keys(y);
    return kx.length === ky.length && kx.every((k, i) => ky[i] === k && egalJson(x[k], y[k], p + 1));
  }
  return x === y;
}
const compter = l => { const m = new Map(); for (const x of l) m.set(x, (m.get(x) || 0) + 1); return m; };
export function packageSeulementTests(avantTexte, apresTexte) {
  let a, b;
  // Relecture Codex 3 : le chargeur de Node compare certaines clés sous leur forme brute (simdjson) ; une clé écrite avec
  // un échappement \uXXXX serait identique pour JSON.parse mais pas pour Node. Tout échappement \u dans la nouvelle
  // version → refus (le package.json réel n'en contient aucun).
  if (typeof apresTexte !== 'string' || /\\u/.test(apresTexte)) return { ok: false, raison: 'package.json : échappement \\u (forme brute différente pour Node)' };
  try { a = JSON.parse(avantTexte); b = JSON.parse(apresTexte); } catch { return { ok: false, raison: 'package.json illisible (JSON invalide)' }; }
  if (!objetJson(a) || !objetJson(b)) return { ok: false, raison: 'package.json : pas un objet' };
  const valeur = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
  const cles = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of cles) {
    if (k === 'scripts') continue;
    if (Object.hasOwn(a, k) !== Object.hasOwn(b, k) || !egalJson(valeur(a, k), valeur(b, k))) return { ok: false, raison: `package.json : « ${k} » changé` };
  }
  const sa = valeur(a, 'scripts'), sb = valeur(b, 'scripts');
  if (!objetJson(sa) || !objetJson(sb)) return { ok: false, raison: 'package.json : scripts absents ou illisibles' };
  const ks = [...new Set([...Object.keys(sa), ...Object.keys(sb)])];
  let change = false;
  const nouveaux = [];
  for (const k of ks) {
    if (Object.hasOwn(sa, k) && Object.hasOwn(sb, k) && egalJson(sa[k], sb[k])) continue;
    if (!Object.hasOwn(SEG_TEST, k)) return { ok: false, raison: `package.json : script « ${k} » changé (seule la liste des tests peut changer seule)` };
    if (!Object.hasOwn(sa, k) || !Object.hasOwn(sb, k) || typeof sa[k] !== 'string' || typeof sb[k] !== 'string') return { ok: false, raison: `package.json : script « ${k} » ajouté ou retiré` };
    if ([...sb[k]].some(c => { const n = c.codePointAt(0); return n < 0x20 || (n >= 0x7f && n <= 0x9f) || n === 0x2028 || n === 0x2029; })) return { ok: false, raison: `package.json : caractère de contrôle (saut de ligne…) dans « ${k} »` };
    // Relecture Codex 2 : un fragment d'avant non canonique n'est gardé que s'il n'a aucune syntaxe shell (guillemet,
    // commentaire, $, ;, |, redirection…) qui ferait de « && » autre chose qu'une frontière de commande, et ces fragments
    // la liste d'avant reste dans le même ordre (sous-suite de la nouvelle : ex. construire avant de tester).
    const autres = l => l.filter(x => !SEG_TEST[k].test(x));
    const fa = sa[k].split(SEP_TESTS), fb = sb[k].split(SEP_TESTS);
    const brut = autres(fa).find(x => !/^[\w ./:=@,+-]+$/.test(x));
    if (brut !== undefined) return { ok: false, raison: `package.json : « ${brut.slice(0, 80)} » dans « ${k} » contient de la syntaxe shell` };
    const avant = compter(fa), apres = compter(fb);
    for (const [x, n] of avant) if ((apres.get(x) || 0) < n) return { ok: false, raison: `package.json : « ${x.slice(0, 80)} » retiré de « ${k} »` };
    for (const [x, n] of apres) {
      if ((avant.get(x) || 0) >= n) continue; // lancement d'avant, gardé tel quel
      const m = SEG_TEST[k].exec(x);
      if (!m) return { ok: false, raison: `package.json : « ${x.slice(0, 80)} » dans « ${k} » n'est pas le lancement d'un fichier de test` };
      nouveaux.push(m[1]);
    }
    { let i = 0; for (const x of fb) if (i < fa.length && x === fa[i]) i++; if (i < fa.length) return { ok: false, raison: `package.json : lancements d'avant de « ${k} » déplacés (seuls des ajouts sont admis)` }; }
    change = true;
  }
  return change ? { ok: true, nouveaux: [...new Set(nouveaux)] } : { ok: false, raison: 'package.json : aucun changement de la liste des tests' };
}
const minutes = hm => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + m; };
/** Heure de Paris (h décimale, ex. 2,5 = 2 h 30) dans [début, fin[ (fenêtre qui peut passer minuit). Pur. */
export function dansFenetre(heure, fenetre = ['02:00', '06:00']) {
  const m = Math.floor(heure * 60), a = minutes(fenetre[0]), b = minutes(fenetre[1]);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
/**
 * Décision PURE de mise en service automatique de next. Toutes les conditions sont obligatoires ; la première qui manque
 * donne la raison (alors on attend « ok next »). → { ok: true } ou { ok: false, raison }.
 *   fichiers : diff en service...next (sans détection des renommages : ancien ET nouveau chemin) ; ajouts : fichiers au
 *   statut A absents de la branche en service (seuls les NOUVEAUX scripts/test-*.mjs en profitent, voir exclusAuto) ; noyau : ceux du noyau ; commitsHorsLots : commits de next qui ne viennent d'aucun
 *   lot livré par le Pilote ; lotsNonVerts : [{ id, raison }] lots livrés sans vérification complète ; faits24h : mises en
 *   service automatiques des dernières 24 h ; heure : heure de Paris décimale ; lourdLibre : verrou des charges lourdes
 *   libre ; suiteRouges : rouges de la suite de la nuit pas encore résolus ; pause : pause après un retour arrière.
 * Resserrements du 03/12 (audit croisé Codex + Gemini) :
 *   next : commit candidat ; erreursGit : commandes git en échec pendant le rassemblement des faits (→ refus, jamais
 *   « liste vide ») ; suite : état de la suite de la nuit { statut, date, commit, n, hors_connus } — elle doit être
 *   FINIE, de CETTE nuit (dateNuit, Paris), passée sur CE commit de next, non vide et sans rouge hors échecs connus ;
 *   revenus : commits de next déjà revenus en arrière (« ok auto » lève la pause, pas ce refus : next doit changer) ;
 *   lotsEnCours / toursEnCours : lots du Pilote ou tours d'agents au travail (un redémarrage les couperait).
 */
export function verifierAuto({ reglages, commits = [], fichiers = [], ajouts = [], noyau = [], commitsHorsLots = [], lotsNonVerts = [], faits24h = 0, heure = 12, calmeDepuisMin = 0, sante = false, lourdLibre = false, suiteRouges = [], pause = null,
  next = null, erreursGit = [], suite = null, dateNuit = null, dateVeille = null, suiteAncetre = false, revenus = [], lotsEnCours = 0, toursEnCours = 0, packageTests = false }) {
  if (!reglages?.actif || reglages.mode !== 'auto_si_vert') return { ok: false, raison: 'mode « ok next » : mise en service sur accord écrit de l’utilisateur' };
  if (pause) return { ok: false, raison: `mise en service seule en pause depuis un retour arrière (${pause.raison || pause.depuis}) : attend « ok auto » de l’utilisateur` };
  if (erreursGit.length) return { ok: false, raison: `faits incomplets (git en échec : ${erreursGit.slice(0, 3).join(', ')}) : rien ne part` };
  if (!commits.length) return { ok: false, raison: 'rien de nouveau dans next', rien: true };
  if (!next) return { ok: false, raison: 'commit de next inconnu' };
  if (revenus.includes(next)) return { ok: false, raison: `next ${String(next).slice(0, 8)} est déjà revenu en arrière une fois : il ne repart pas seul tant que next n'a pas changé (« ok next » reste possible)` };
  if (noyau.length) return { ok: false, raison: `noyau touché (${noyau.slice(0, 4).join(', ')}) : toujours « ok next »` };
  const exclu = fichiers.find(f => exclusAuto(f, reglages.auto.exclus, ajouts, { packageTests }));
  if (exclu) return { ok: false, raison: `${exclu} : garde, règles, réglages, accords, envois, déploiement ou PC → toujours « ok next »` };
  if (commitsHorsLots.length) return { ok: false, raison: `${commitsHorsLots.length} commit(s) de next ne viennent d'aucun lot vérifié du Pilote (${commitsHorsLots.slice(0, 3).map(c => String(c).slice(0, 8)).join(', ')})` };
  if (lotsNonVerts.length) return { ok: false, raison: `lot ${lotsNonVerts[0].id} pas vérifié complètement (${lotsNonVerts[0].raison})` };
  if (faits24h >= reglages.auto.par_jour) return { ok: false, raison: `plafond de ${reglages.auto.par_jour} mises en service seules par 24 h atteint` };
  if (!dansFenetre(heure, reglages.auto.fenetre)) return { ok: false, raison: `hors de la fenêtre ${reglages.auto.fenetre.join(' → ')} (heure de Paris)` };
  if (suiteRouges.length) return { ok: false, raison: `la suite de la nuit a un rouge non résolu (${suiteRouges.slice(0, 3).join(', ')})` };
  // Suite d'abord, mise en service ensuite : sans suite complète et verte de cette nuit sur ce commit, pas de mise en service cette nuit.
  if (!suite || suite.statut !== 'fini') return { ok: false, raison: `suite de la nuit pas finie (${suite?.statut || 'pas lancée'}) : pas de mise en service seule sans elle` };
  if (reglages.auto.suite === 'derniere_verte') {
    // La suite reste exigée : finie, verte, de cette nuit ou de la précédente, sur next ou un ancêtre de next (fait git).
    if (!dateNuit || ![dateNuit, dateVeille].filter(Boolean).includes(suite.date)) return { ok: false, raison: `dernière suite complète trop ancienne (${suite.date || '?'}) : il faut celle de cette nuit ou de la précédente` };
    if (!suite.commit || !(suite.commit === next || suiteAncetre === true)) return { ok: false, raison: `suite passée sur ${String(suite.commit || '?').slice(0, 8)}, qui n'est pas un ancêtre de next ${String(next).slice(0, 8)}` };
  } else if (!dateNuit || suite.date !== dateNuit) return { ok: false, raison: `suite de la nuit pas passée cette nuit (dernière : ${suite.date || '?'})` };
  else if (!suite.commit || suite.commit !== next) return { ok: false, raison: `suite de la nuit passée sur ${String(suite.commit || '?').slice(0, 8)}, next est à ${String(next).slice(0, 8)} : pas de mise en service avant une suite sur ce commit` };
  if (!(Number(suite.n) > 0)) return { ok: false, raison: 'suite de la nuit vide (aucun script passé)' };
  if (!Array.isArray(suite.hors_connus) || suite.hors_connus.length) return { ok: false, raison: `suite de la nuit pas verte (${Array.isArray(suite.hors_connus) ? suite.hors_connus.slice(0, 3).join(', ') : 'rouges inconnus'})` };
  if (lotsEnCours > 0 || toursEnCours > 0) return { ok: false, raison: `${lotsEnCours} lot(s) du Pilote et ${toursEnCours} tour(s) d'agent en cours : un redémarrage les couperait` };
  if (!lourdLibre) return { ok: false, raison: 'une charge lourde tourne (etat/lourd.lock) : next pas libre' };
  if (calmeDepuisMin < reglages.auto.calme_min) return { ok: false, raison: `L’utilisateur a écrit il y a ${Math.round(calmeDepuisMin)} min (calme exigé : ${reglages.auto.calme_min} min)` };
  if (sante !== true) return { ok: false, raison: 'santé actuelle de Jacquard pas bonne' };
  return { ok: true };
}

export function createAccords({ dir, reglages = () => reglagesAccord(''), nextHead = () => null, maintenant = () => Date.now() }) {
  const D = join(dir, 'accords'); mkdirSync(D, { recursive: true });
  const ecrire = a => { writeFileSync(join(D, `${a.id}.json`), JSON.stringify(a, null, 1)); return a; };
  const lire = id => { try { return JSON.parse(readFileSync(join(D, `${String(id).replace(/[^\w]/g, '')}.json`), 'utf8')); } catch { return null; } };
  const liste = () => readdirSync(D).filter(f => f.endsWith('.json')).map(f => lire(f.slice(0, -5))).filter(Boolean).sort((a, b) => String(b.id).localeCompare(String(a.id)));
  let n = 0;
  // Appelé par la route de l'interface seulement (message tapé par l’utilisateur). Renvoie l'accord noté, ou null.
  function noter({ thread_id, project_id, user, texte }) {
    if (user !== 'proprio' || project_id !== PROJET_EVOLUTION || !thread_id) return null;
    const r = reglages();
    if (!r.actif || !estPhraseAccord(texte, r.phrases)) return null;
    const commit = nextHead();
    if (!commit) return null;
    // Un nouvel accord dans le même fil remplace l'ancien encore libre (un seul accord vivant par fil).
    for (const x of liste().filter(x => x.thread_id === thread_id && x.statut === 'libre')) ecrire({ ...x, statut: 'remplace' });
    const t = maintenant();
    return ecrire({ id: `A${t}${String(++n).padStart(2, '0')}`, thread_id, project_id, user, phrase: normaliser(texte), le: new Date(t).toISOString(), commit, statut: 'libre' });
  }
  const vivant = a => a && a.statut === 'libre' && maintenant() - new Date(a.le).getTime() <= reglages().validite_h * 3600e3;
  const dernier = thread_id => liste().find(a => a.thread_id === thread_id && vivant(a)) || null;
  // Décision pure de l'outil deployer_next : { ok, accord } ou { ok:false, erreur }.
  function verifierPourDeployer(thread_id, { from, head = nextHead() } = {}) {
    if (!reglages().actif) return { ok: false, erreur: 'le déploiement par accord écrit est coupé (config/protege.yaml › accord_deploiement.actif)' };
    if (from !== PROJET_EVOLUTION || !thread_id) return { ok: false, erreur: 'deployer_next : seulement depuis un fil du projet « Jacquard — évolution »' };
    const a = dernier(thread_id);
    const phrase = reglages().phrases[0];
    if (!a) return { ok: false, attendre: true, erreur: `pas d'accord de l’utilisateur dans ce fil : dis-lui en quelques lignes ce qui partirait en service, demande-lui d'écrire « ${phrase} » dans ce fil, puis attends sa réponse (ne redemande pas, ne contourne pas)` };
    if (head && a.commit !== head) return { ok: false, attendre: true, erreur: `next a changé depuis l'accord de l’utilisateur (accord pour ${a.commit.slice(0, 8)}, next est à ${String(head).slice(0, 8)}) : résume-lui ce qui a changé et redemande « ${phrase} »` };
    return { ok: true, accord: a };
  }
  const utiliser = (id, info = {}) => { const a = lire(id); if (!a) return null; return ecrire({ ...a, ...info, statut: 'utilise', utilise_le: new Date(maintenant()).toISOString() }); };
  return { noter, dernier, verifierPourDeployer, utiliser, lire, liste, dir: D };
}

// Vérification côté HÔTE (scripts/maj.mjs) avant d'appliquer une demande du noyau « accord_fil » : l'accord existe, a été
// utilisé pour CE déploiement (même commit cible), est récent, et le message de l’utilisateur est bien dans la base.
// message = ligne de la table messages (thread_id, author, content, created_at) ou null.
export function verifierAccordHote({ demande, accord, message, reglages, maintenant = Date.now() }) {
  if (!demande || demande.statut !== 'accord_fil') return 'demande pas en « accord_fil »';
  if (!reglages?.actif) return 'déploiement par accord coupé';
  if (!accord) return 'accord introuvable';
  if (accord.id !== demande.accord) return 'accord différent de celui de la demande';
  if (accord.user !== 'proprio' || accord.project_id !== PROJET_EVOLUTION) return 'accord hors du projet Jacquard — évolution ou pas de l’utilisateur';
  if (accord.commit !== demande.cible) return `accord pour ${String(accord.commit).slice(0, 8)}, demande pour ${String(demande.cible).slice(0, 8)}`;
  const age = maintenant - new Date(accord.le).getTime();
  if (!(age >= 0 && age <= (reglages.validite_h + 2) * 3600e3)) return 'accord trop ancien';
  if (!message) return 'message de l’utilisateur introuvable dans la base';
  if (message.thread_id !== accord.thread_id || message.author !== 'proprio' || message.role !== 'user') return 'message pas de l’utilisateur ou pas dans le fil de l\'accord';
  if (!estPhraseAccord(message.content, reglages.phrases)) return 'le message ne commence pas par une phrase d\'accord';
  // Message tapé pendant une réponse : il attend dans la file et n'entre dans le fil qu'ensuite (d'où la marge après).
  const ecart = new Date(message.created_at).getTime() - new Date(accord.le).getTime();
  if (!(ecart >= -15 * 60e3 && ecart <= reglages.validite_h * 3600e3)) return 'message et accord trop éloignés dans le temps';
  return null; // valide
}
// Message de l’utilisateur correspondant à l'accord (lecture seule de la base, côté hôte).
export function messageDeLAccord(dbPath, accord) {
  if (!existsSync(dbPath) || !accord) return null;
  return import('node:sqlite').then(({ DatabaseSync }) => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const debut = new Date(new Date(accord.le).getTime() - 15 * 60e3).toISOString();
      const rows = db.prepare(`SELECT thread_id, role, author, content, created_at FROM messages WHERE thread_id = ? AND author = 'proprio' AND role = 'user' AND created_at >= ? ORDER BY id ASC LIMIT 200`).all(accord.thread_id, debut);
      return rows.find(r => normaliser(r.content) === accord.phrase) || null;
    } finally { db.close(); }
  });
}
