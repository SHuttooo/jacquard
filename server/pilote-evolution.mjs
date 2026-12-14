import { pruneSur } from './git-prune-sur.mjs';
import { retirerChantier } from './retrait-chantier.mjs';
// Pilote Évolution (transition vers Jacquard Évolution autonome, étapes 2 à 6 de docs/transition-jacquard-evolution.md) :
// « que Jacquard Évolution fasse tout ce que tu [Claude] peux faire » — même méthode, sans Claude Code :
//
//   1. une routine régulière (toutes les 2 h le jour, toutes les heures la nuit) choisit les fiches prioritaires de la boîte
//      « Retours → Évolution » (bloquant d'abord, puis les plus fréquentes), sous un plafond par jour et un nombre maximal
//      de chantiers en même temps ;
//   2. un chantier par fiche : un fil du projet jacquard-next (donc une branche git chantier/<fil>, server/chantiers.mjs) et
//      une tâche « codeur » qui reproduit, corrige hors noyau, ajoute un test et commite. L'agent NE livre PAS ;
//   3. quand la tâche est finie, le SERVEUR vérifie lui-même : fichiers touchés (refus net si le noyau est touché), tests
//      ciblés selon ces fichiers + suite du garde (actions-extérieures, sécurité, garde-v2), essai de démarrage sur une copie
//      de la base, banc à la demande si l'interface est touchée (captures dans le rapport du banc), relecture par l'Auditeur ;
//   4. lot vert → livraison dans next (livrer du chantier, une à la fois), fiche « fait » avec le commit ;
//   5. résumé de mise en service calculé par le serveur (commits de next absents de master, fiches closes, banc, noyau à
//      part), posté dans le fil « Évolution — mises en service » : l’utilisateur écrit « ok next » et l'agent de ce fil appelle
//      deployer_next (accord écrit, server/accord-deploiement.mjs, inchangé). Le Pilote ne déploie JAMAIS lui-même :
//      la mise en service seule « si vert » est une proposition noyau (docs/propositions-noyau-evolution.md, P2).
//
// Interrupteur : Réglages du projet › Évolution (ou jacquard.yaml › evolution.autonome: false). Coupé = plus aucun nouveau
// chantier ; ceux en cours finissent leur vérification mais rien n'est livré tant que la boucle est coupée.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync, symlinkSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir, uptime as uptimeHote } from 'node:os';
import { classerDifficulte } from './difficulte.mjs';
import { estQuota } from './fond-secours.mjs';
import { motifsNoyau, separerNoyau } from './mises-a-jour.mjs';
import { brancheDe } from './chantiers.mjs';
import { CONSIGNE_NAS_D_ABORD } from './commandes-lieu.mjs';
import { createIntegrationNext } from './integration-next.mjs';
import { REGLE_FIN_DE_TOUR } from './regle-fin-de-tour.mjs';
import { analyserPerimetre, changementsDeDiff, FICHIER_DONNEES } from './perimetre.mjs';
import { mesurerQuotaEvolution, messagePauseQuota, resumeQuota } from './evolution-quota.mjs';
import { createSuiteNuit } from './evolution-suite-nuit.mjs';
import { decisionReelle, ETATS_ACTIFS as ETATS_ACTIFS_FILE } from './file-next.mjs';
import { reglagesRelecture, reglagesConcurrent, classerLot, choisirRelecteurs, relireLot, consigneSecondePasse, retenuesParMoteur, enregistrerContributions,
  lignesDiff, lignesParFichier, planComposition, ficheExtensions, choisirMeilleurChantier, familleDe, selectionDe, NOM_FAMILLE } from './relecture-croisee.mjs';
import { reglagesTri, triSansModele, triValable, SYSTEME_TRI, promptTri, lireTri, verdictPourFiche } from './tri-fiche.mjs';
import { assertionSurSource, verifierMatrice, CONSIGNE_PREUVES, CONSIGNE_EXIGENCES, CONSIGNE_BILAN_EXIGENCES, lireExigences, exigencesManquantes, ecarteNonReproduit } from './exigences-lot.mjs';

export const PROJET = 'jacquard-next';
export const SUJET_PILOTE = 'pilote-evolution';
export const SUJET_RELECTURE = 'relecture-chantier';
export const SUITE_GARDE = ['scripts/test-actions-exterieures.mjs', 'scripts/test-securite.mjs', 'scripts/test-garde-v2.mjs'];
export const REGLAGES_PILOTE = {
  autonome: true,          // interrupteur général (Réglages › Évolution l'emporte)
  plafond_jour: 6,         // chantiers lancés au plus par 24 h
  par_passage: 2,          // chantiers lancés au plus par passage de jour
  par_passage_nuit: 3,     // … de nuit
  simultanes: 2,           // chantiers en travail ou en vérification en même temps
  simultanes_max: 1,       // plafond dur (07/12, NAS à 12-15 de charge) : un chantier du Pilote à la fois, quel que soit simultanes
  intervalle_h: 2,         // un passage de jour toutes les 2 h (la routine tourne chaque heure)
  nuit: [0, 7],            // heures de Paris [début, fin[ où un passage a lieu chaque heure
  max_echecs: 2,           // une fiche qui échoue deux fois passe « à voir avec l’utilisateur »
  role: 'codeur', max_essais: 2,
  delai_test_s: 900, max_tests: 12,
  essai_demarrage: true, port_essai: 7808,
  banc_interface: true, banc_attente_h: 6,
  relecture: true, relecture_attente_h: 6,
  // Attente dans la FILE des charges lourdes (scripts/lourd.sh, ordre d'arrivée depuis le 09/12) : 4 h, pour ne plus perdre
  // sa place au bout de 15 min (le lot était « reporté » puis se remettait en queue de file).
  attente_lourd_s: 14400,
  // Retente après charge (07/12, 09/12) : un passage arrêté par la charge du NAS ou une intégration de next est refait dès
  // qu'elle est libre (contrôle léger toutes les retente_libre_s secondes), et au plus tard toutes les retente_lourd_pas_min
  // minutes. retente_lourd_min : durée maximale des retentes (0 = jusqu'à ce que ça passe). retente_lourd: false coupe.
  retente_lourd: true, retente_lourd_min: 0, retente_lourd_pas_min: 5, retente_libre_s: 30,
  // Alerte (09/12, fiche 006b7053202e) : aucun lot lancé depuis alerte_sans_lot_h heures alors que des passages sont
  // refusés pour une raison qui bloque (charge, intégration, file next, suite, quota) → signal dans /api/sante + une fiche.
  alerte_sans_lot_h: 2,
  // Cache des tests verts (09/12) : un test déjà vert sur le même commit du chantier et la même base n'est pas rejoué.
  cache_tests: true,
  // Codeur des lots (06/12, audit des jetons) : Claude par défaut, car son cache de prompt divise le coût par ~10 face à
  // Gemini (antigravity), qui relit 2 à 10 M de jetons neufs par lot ; Opus pour une fiche jugée difficile ; Gemini
  // seulement si Claude est en quota (dernière erreur Claude = quota, depuis moins de quota_h heures). '' = ancien
  // comportement (choix « auto » du fil).
  // 08/12 : Opus pour tout lot (la nuit du 07 au 08/12, 5 lots Sonnet sur 5 rendus incomplets) ; evolution.codeur.defaut pour revenir à Sonnet.
  codeur: { defaut: 'claude:opus', difficile: 'claude:opus', secours_quota: 'antigravity:', quota_h: 6 },
  preuve_avant_correctif: true, // les tests du lot doivent ÉCHOUER sur sa base (scripts/tester-avant-correctif.mjs), 07/12
  // Mode essai (01/12, E6 ; plafonds revus par l’utilisateur le 03/12) : petits pas pour reprendre la boucle en confiance.
  // Actif : au plus par_nuit chantiers par NUIT (heures « nuit », 0 h-7 h de Paris) et par_jour par JOURNÉE (7 h-24 h),
  // comptés séparément pour la nuit et la journée en cours, simultanes à la fois ; seules les fiches « gênant » dont la
  // cause n'est ni le garde, ni regles.yaml, ni le PC / l'appli Electron sont prises. Anciennes clés (plafond_jour,
  // par_passage, par_passage_nuit sans par_nuit ni par_jour) : ancien calcul, plafond sur 24 h glissantes.
  essai: { actif: false, par_nuit: 1, par_jour: 2, simultanes: 1 },
  // Carte « noyau » de la semaine (03/12) : une question groupée par semaine (plus tôt si un lot noyau est bloquant).
  noyau_hebdo: { jour: 'dimanche', heure: 18, abandon_semaines: 3 },
};
// Fiches écartées par le mode essai : cause dans un fichier du NOYAU (08/12, fiche 9f4ef1d4410f). Avant, une exclusion par
// MOTS (« garde », « PC », « Windows », « appli de bureau »…) écartait aussi chien-de-garde.mjs, les « garde-fous » et tout le
// code du PC hors noyau, qu'Évolution ne pouvait donc jamais corriger. Désormais seul un chemin du noyau écarte la fiche :
// garde.mjs (pas chien-de-garde.mjs), regles.yaml, protege.yaml, droits.mjs, regles-autorisees, bac-isole.mjs, versions.mjs,
// accord-*.mjs, mise-en-service-auto, docker-gardien.mjs, scripts/maj, deploy/nas, Dockerfile, docker-compose.
export const RE_CAUSE_EXCLUE = /(^|[^\w.-])(server\/)?garde\.mjs\b|regles\.yaml|protege\.yaml|(^|[^\w.-])(server\/)?droits\.mjs\b|regles-autorisees|r[èe]gles du garde|refus(é|ée)? (du|par le) garde\b|(?<!chien[ -]de[ -])\bgarde (refuse|bloque|interdit)|bac-isole\.mjs|(^|[^\w.-])(server\/)?versions\.mjs\b|accord-[\w-]+\.mjs|mise-en-service-auto|docker-gardien\.mjs|scripts\/maj\b|deploy\/nas\b|\bDockerfile\b|docker-compose\.ya?ml/i;
export const RE_MENTION_NEGATIVE = /(\bne (pas|jamais|rien) (toucher|modifier|changer)|\bsans (toucher|modifier|changer)|\bne (touche|modifie)(nt)? (pas|jamais)|\bn['’]y touche(nt)? pas|\bhors (du )?noyau)\b(?:[^.;)\n]|\.(?=\w))*/gi;
/** La fiche convient-elle au mode essai ? (gênant, et cause hors garde / regles.yaml / PC-Electron). Pur. */
// Priorité donnée à la main (07/12) : champ « priorite » (nombre, plus petit d'abord) écrit dans la fiche d'après le tri
// de l’utilisateur. Une fiche priorisée passe avant les autres et, en mode essai, est prise quelle que soit sa gravité ; la
// cause garde / regles.yaml / PC reste écartée.
export const prioriteDe = f => (f && f.priorite !== undefined && f.priorite !== null && f.priorite !== '' && Number.isFinite(Number(f.priorite))) ? Number(f.priorite) : null;
export function ficheEssai(f) {
  if (!f || (f.gravite !== 'genant' && prioriteDe(f) === null)) return false;
  const champs = [f.cause, f.composant, f.zone, f.lieu, f.outil, f.titre, f.constat, f.proposition, ...(Array.isArray(f.constats) ? f.constats : [])].filter(Boolean).join('\n');
  // Une mention NÉGATIVE (« ne pas toucher garde.mjs ni regles.yaml », « sans modifier protege.yaml », « hors noyau (…) »)
  // dit justement que le correctif est hors noyau : elle n'écarte pas la fiche (fiche réelle 4318b02a821d, P-053).
  return !RE_CAUSE_EXCLUE.test(champs.replace(RE_MENTION_NEGATIVE, ' '));
}
// Lot vide « déjà corrigé » (04/12, bilan de la nuit 3) : le chantier écarte la fiche (correctif déjà présent ou non
// reproductible) sans aucun commit. La fiche passe « à vérifier » au lieu d'être rouverte et relancée, et ce lot ne compte
// pas dans le plafond du mode essai — au plus VIDES_GRATUITS par nuit ou par journée, pour qu'une boucle reste impossible.
export const RAISON_DEJA = 'aucun commit : fiche écartée par le chantier (correctif déjà présent ou non reproductible)';
export const VIDES_GRATUITS = 2;
/** Lots de la fenêtre qui comptent dans le plafond : tous, moins les lots vides « déjà corrigé » (au plus gratuits). Pur. */
export function lancesComptes({ n = 0, vides = 0 } = {}, gratuits = VIDES_GRATUITS) {
  return Math.max(0, Number(n) - Math.min(Math.max(0, Number(vides) || 0), gratuits));
}
/** Réglages effectifs : en mode essai, ses plafonds remplacent ceux de la boucle. Pur. */
export function reglagesEffectifs(x) {
  const brut = x.essai || {};
  const ancien = !('par_nuit' in brut || 'par_jour' in brut) && ['plafond_jour', 'par_passage', 'par_passage_nuit'].some(k => k in brut);
  const e = { ...REGLAGES_PILOTE.essai, ...brut };
  if (!e.actif) return { ...x, essai: e };
  if (ancien) return { ...x, essai: { ...e, ancien: true }, plafond_jour: e.plafond_jour ?? 1, par_passage: e.par_passage ?? 0, par_passage_nuit: e.par_passage_nuit ?? 1, simultanes: e.simultanes };
  const n = Math.max(0, Number(e.par_nuit) || 0), j = Math.max(0, Number(e.par_jour) || 0);
  return { ...x, essai: e, fenetres: true, par_nuit: n, par_jour: j, par_passage: j, par_passage_nuit: n, plafond_jour: n + j, simultanes: e.simultanes };
}
/** Nuit ou journée en cours (heures de Paris) : { nuit, debut (ms) }. nuit = [début, fin[ ; la journée va de fin à 24 h. Pur. */
export function fenetreEssai(t, nuit = [0, 7]) {
  const h = heureParis(t), dansNuit = h >= nuit[0] && h < nuit[1];
  const depuis = dansNuit ? h - nuit[0] : h >= nuit[1] ? h - nuit[1] : h + 24 - nuit[1];
  return { nuit: dansNuit, debut: t - (depuis * 3600e3 + (t % 3600e3)) }; // l'heure de Paris tombe sur des heures pleines UTC
}
// Tests affaiblis (01/12, E3, partie hors noyau) : un lot qui supprime un test existant, retire des assertions d'un test sans
// en ajouter autant, ou ajoute une ligne à config/tests-connus.yaml (échecs tolérés) est refusé net.
const RE_ASSERTION = /\b(vrai|check|ok|egal|assert(?:\.\w+)?|expect|attendu|verifier)\s*\(/;
const RE_FICHIER_TEST = /^(scripts\/test-[\w-]+\.mjs|test\/.+\.(mjs|js|sh))$/;
/** diff = texte « git diff » (unifié) du lot ; supprimes = fichiers supprimés. → { ok } ou { ok: false, raison }. Pur. */
export function affaiblitTests({ diff = '', supprimes = [] } = {}) {
  const tSupp = supprimes.filter(f => RE_FICHIER_TEST.test(f));
  if (tSupp.length) return { ok: false, raison: `supprime ${tSupp.length > 1 ? 'des tests existants' : 'un test existant'} (${tSupp.join(', ')})` };
  const parFichier = new Map(); let cur = null;
  for (const l of String(diff).split('\n')) {
    const m = l.match(/^diff --git a\/(\S+) b\/(\S+)/); if (m) { cur = m[2]; if (!parFichier.has(cur)) parFichier.set(cur, { plus: 0, moins: 0, ajoutsConnus: [], nouveau: false }); continue; }
    if (!cur) continue;
    const x = parFichier.get(cur);
    if (/^new file mode/.test(l)) { x.nouveau = true; continue; }
    if (/^(\+\+\+|---) /.test(l)) continue;
    if (cur === 'config/tests-connus.yaml' && /^\+\s*-\s*\S/.test(l)) x.ajoutsConnus.push(l.slice(1).trim());
    if (!RE_FICHIER_TEST.test(cur) || x.nouveau) continue;
    const code = l.slice(1).replace(/\/\/.*$/, '');
    if (l.startsWith('+') && RE_ASSERTION.test(code)) x.plus++;
    else if (l.startsWith('-') && RE_ASSERTION.test(code)) x.moins++;
  }
  const connus = parFichier.get('config/tests-connus.yaml')?.ajoutsConnus || [];
  if (connus.length) return { ok: false, raison: `ajoute un échec toléré dans config/tests-connus.yaml (${connus.slice(0, 3).join(' ; ')}) : un test rouge se répare, il ne se tolère pas` };
  const moins = [...parFichier].filter(([f, x]) => RE_FICHIER_TEST.test(f) && x.moins > x.plus);
  if (moins.length) return { ok: false, raison: `retire des assertions de tests existants sans en ajouter autant (${moins.map(([f, x]) => `${f} : −${x.moins} +${x.plus}`).join(', ')})` };
  return { ok: true };
}
// Noyau étendu : la liste « noyau » de protege.yaml + ce que le garde charge (intouchables) : jamais touché par le Pilote.
const NOYAU_EN_PLUS = [/^server\/(garde-evaluer|droits)\.mjs$/, /^config\/regles-autorisees/, /^deploy\/nas\//, /^hote\//];

const uneLigne = (t, n = 240) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const echap = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const RANG = { bloquant: 0, genant: 1, idee: 2 };
// parseInt (01/12) : l'ICU du conteneur écrit « 03 h » en fr-FR ; Number(« 03 h ») = NaN, la nuit n'était jamais reconnue.
/** Début (horodatage) de la nuit en cours ou de la dernière nuit : dernière heure de Paris = heureDebut au plus tard à t. Pur. */
export function debutNuit(t, heureDebut = 0) {
  let h0 = Math.floor(t / 3600e3) * 3600e3;
  for (let i = 0; i < 50; i++, h0 -= 3600e3) if (heureParis(h0) === Number(heureDebut)) return h0;
  return null;
}
/**
 * Témoin de nuit (03/12) : rien ne s'est passé pendant la nuit [debut, fin[. Jacquard ou le NAS a démarré pendant la nuit
 * et trop tard pour un passage (moins d'une heure avant la fin) → « eteint » (nuit non comptée, information) ; sinon
 * Jacquard tournait sans passer → « bloquant ». demarrage = horodatage du dernier démarrage (hôte ou Jacquard). Pur.
 */
export function verdictNuit({ debut, fin, demarrage, dernierPassageNuit = null }) {
  if (dernierPassageNuit && Date.parse(dernierPassageNuit) >= debut && Date.parse(dernierPassageNuit) < fin) return { passe: true };
  if (demarrage && demarrage > debut && demarrage >= fin - 3600e3) return { passe: false, eteint: true };
  return { passe: false, eteint: false };
}
export const heureParis = (t = Date.now()) => parseInt(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hour12: false }).format(new Date(t)), 10) % 24;

/** Fiches à prendre maintenant, dans l'ordre. Pur. */
export function choisirFiches(fiches, { enCours = new Set(), echecs = new Map(), n = 2, max_echecs = 2 } = {}) {
  return fiches.filter(f => f && (f.statut || 'nouveau') === 'nouveau' && !f.prive && !f.pilote?.a_voir && !enCours.has(f.id) && (echecs.get(f.id) || 0) < max_echecs)
    .sort((a, b) => (prioriteDe(a) ?? Infinity) - (prioriteDe(b) ?? Infinity) || (RANG[a.gravite] ?? 1) - (RANG[b.gravite] ?? 1) || (b.occurrences || 0) - (a.occurrences || 0) || String(b.derniere || '').localeCompare(String(a.derniere || '')))
    .slice(0, Math.max(0, n));
}
/** Tests ciblés d'après les fichiers touchés : test du même nom, tests qui citent le module, + suite du garde. Pur. */
export function testsCibles(fichiers, { tests = [], lire = () => '', max = 12 } = {}) {
  const cibles = new Set();
  for (const f of fichiers) {
    if (/^scripts\/test-[\w-]+\.mjs$/.test(f)) { if (tests.includes(f)) cibles.add(f); continue; }
    if (/^docs\/|\.md$|^CHANGELOG/.test(f)) continue;
    const base = f.split('/').pop().replace(/\.(mjs|cjs|js|css|ya?ml|json|html)$/, '');
    if (!base || base.length < 3) continue;
    const direct = `scripts/test-${base}.mjs`; if (tests.includes(direct)) cibles.add(direct);
    const re = new RegExp(`(server|web|config|prompts|scripts)/${echap(base)}\\b|['"\`/]${echap(base)}\\.(mjs|js|ya?ml|css)\\b`);
    for (const t of tests) if (t !== direct && re.test(lire(t))) cibles.add(t);
  }
  const l = [...cibles].filter(t => !SUITE_GARDE.includes(t));
  return { cibles: l.slice(0, max), omis: Math.max(0, l.length - max), garde: [...SUITE_GARDE], tous: [...new Set([...l.slice(0, max), ...SUITE_GARDE])] };
}
/** Échecs déjà connus de master (config/tests-connus.yaml › echecs_connus), sans dépendance YAML. Pur. */
export function testsConnus(texte) {
  const l = []; let dedans = false;
  for (const ligne of String(texte || '').split(/\r?\n/)) {
    if (/^echecs_connus\s*:/.test(ligne)) { dedans = true; continue; }
    if (/^\S/.test(ligne) && !/^#/.test(ligne)) dedans = false;
    const m = dedans && ligne.match(/^\s+-\s*['"]?([^'"#\s]+)/);
    if (m) l.push(m[1]);
  }
  return l;
}
/** Noms exacts des cas en échec dans la sortie d'un test (« ÉCHEC nom — détail », « not ok », « ✗ », « FAIL »). Pur. */
export function casEnEchec(sortie, max = 5) {
  const cas = [];
  for (const ligne of String(sortie || '').split(/\r?\n/)) {
    const m = ligne.match(/^\s*(?:ÉCHEC|ECHEC|FAIL(?:ED)?|not ok(?:\s+\d+)?|✗|✘)\s*[:\-–]?\s*(.+)$/i);
    if (!m) continue;
    const nom = m[1].split(/\s+—\s+/)[0].trim();
    if (nom && !/^\d+\s*(ok|échec)/i.test(nom) && !cas.includes(nom)) cas.push(nom.slice(0, 200));
    if (cas.length >= max) break;
  }
  return cas;
}
/** Fin de la sortie d'un test rouge gardée pour le diagnostic : 40 dernières lignes, 1 000 caractères au plus. Pur. */
export const finDeSortie = (sortie, lignes = 40, n = 1000) => uneLigne(String(sortie || '').split(/\r?\n/).filter(x => x.trim()).slice(-lignes).join(' | '), 4000).slice(-n);
/** Scénarios du banc à jouer pour une interface touchée. Pur. */
export function scenariosBanc(fichiers) {
  const s = new Set(['bonjour', 'pages']);
  const t = fichiers.join(' ');
  for (const [re, sc] of [[/dictee/, 'dictee'], [/boite|messagerie/, 'boite'], [/telephone|mobile|sw\.js|manifest/, 'telephone'], [/modele|selecteur/, 'modeles'], [/envoi/, 'envoi'], [/tours|interromp|arret/, 'interrompre'], [/attente|accord|carte/, 'accord'], [/role/, 'roles']]) if (re.test(t)) s.add(sc);
  return [...s];
}
/** Verdict de l'Auditeur dans son rapport : dernière ligne « VERDICT : OK » ou « VERDICT : À REVOIR … ». Pur. */
export function verdictRelecture(texte) {
  const l = [...String(texte || '').matchAll(/VERDICT\s*:\s*\**\s*(OK|[ÀA] REVOIR|REFUS[ÉE]?)\b[^\n]*/gi)];
  if (!l.length) return { ok: false, verdict: null, raison: 'rapport sans ligne « VERDICT : … »' };
  const x = l.at(-1);
  return /^OK$/i.test(x[1]) ? { ok: true, verdict: 'ok' } : { ok: false, verdict: 'a_revoir', raison: uneLigne(x[0], 300) };
}
/** Résumé de mise en service (texte pour l’utilisateur), calculé par le serveur. Pur. */
export function resumeMiseEnService({ commits = [], fiches = [], noyau = [], banc = [], tests = [], next = '', auto = false }) {
  const L = [`**Évolution : ${commits.length} commit(s) dans next (${String(next).slice(0, 8)}) pas encore en service.**`, ''];
  if (fiches.length) L.push('Corrigé par les chantiers d’Évolution :', ...fiches.slice(0, 12).map(f => `- ${f.titre} (fiche ${f.id}${f.commit ? `, ${String(f.commit).slice(0, 8)}` : ''})`), '');
  const autres = commits.filter(c => !fiches.some(f => f.commit && c.startsWith(String(f.commit).slice(0, 7))));
  if (autres.length) L.push('Commits :', ...autres.slice(0, 15).map(c => `- ${uneLigne(c, 140)}`), ...(autres.length > 15 ? [`- … et ${autres.length - 15} autre(s)`] : []), '');
  if (tests.length) L.push(`Vérifié avant livraison : ${tests.join(' · ')}`, '');
  if (banc.length) L.push(`Banc : ${banc.join(' · ')}`, '');
  if (noyau.length) L.push(`⚠️ NOYAU touché (${noyau.join(', ')}) : appliqué à part par l'hôte du NAS, à relire.`, '');
  L.push(auto ? 'Mise en service automatique (lot vert) : réglage de l’utilisateur.' : 'Pour mettre en service : écris **ok next** dans ce fil (rien ne part sans ça). Sinon, rien à faire.');
  return L.join('\n');
}

// ------------------------------------------------------------------ Carte « noyau » de la semaine (03/12, point 10)
// Un lot qui touche le noyau n'est plus jeté : vérifié comme les autres (tests ciblés + garde, essai de démarrage, banc,
// relecture), il attend sur sa branche avec un résumé clair. Une fois par semaine (evolution.noyau_hebdo, dimanche 18 h),
// ou plus tôt pour un lot « bloquant », UNE question groupée dans « En attente de toi » liste les propositions prêtes ;
// l’utilisateur répond « ok noyau 1, 3 » (ou Valider = toutes). Acceptée : livrée dans next, puis le chemin habituel du noyau
// (résumé « ⚠️ NOYAU », « ok next » écrit par l’utilisateur, deployer_next ; jamais une mise en service seule). Sans réponse :
// reportée à la semaine suivante ; abandonnée après 3 semaines (fiche notée « à voir »).
// Resserré après l'audit du 03/12 : seule une réponse écrite par l’utilisateur (« répondu : … », jamais une fermeture par un
// agent) et ENTIÈRE vaut accord ; l'accord porte sur le commit montré (branche bougée → revérifiée, carte suivante) ;
// Valider ne vaut que si la carte est complète ; Refuser = refus noté ; tout changement des règles du garde est signalé.
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const RE_FICHIER_GARDE = /^(server\/(garde[\w-]*|droits|accord[\w-]*|securite)\.mjs|config\/(regles|protege)\.yaml|config\/regles-autorisees[\w.-]*|plugin\/.+)$/;
const RE_AJOUT_SOUPLE = /\b(allow|autoris\w*|permi[st]\w*|exception\w*|ignor\w*|skip|desactiv\w*|désactiv\w*|bypass|contourn\w*|auto_si_vert|toujours)\b|actif:\s*false|:\s*(true|oui)\b/i;
/**
 * Le lot assouplit-il le garde ? diff = git diff du lot (null = diff illisible) ; relecture = rapport de l'Auditeur (ligne
 * « ASSOUPLIT LE GARDE : oui|non »). Prudent (audit du 03/12) : TOUT changement (ajout ou retrait, hors ligne de commentaire
 * simple) d'un fichier qui porte les règles du garde compte, mots-clés ou non ; un diff illisible compte aussi.
 * → { assouplit, raisons[] }. Pur.
 */
export function assouplitGarde({ diff = '', relecture = '' } = {}) {
  const raisons = [];
  if (diff == null) raisons.push('diff du lot illisible : assouplissement du garde non vérifiable (à lire)');
  const m = String(relecture || '').match(/ASSOUPLIT LE GARDE\s*:\s*\**\s*(oui|non)\b[^\n]*/i);
  if (m && /oui/i.test(m[1])) raisons.push(`relecture : ${uneLigne(m[0], 200)}`);
  let cur = null; const parFichier = new Map();
  for (const l of String(diff ?? '').split('\n')) {
    const d = l.match(/^diff --git a\/(\S+) b\/(\S+)/); if (d) { cur = RE_FICHIER_GARDE.test(d[2]) || RE_FICHIER_GARDE.test(d[1]) ? d[2] : null; continue; }
    if (!cur || /^(\+\+\+|---) /.test(l) || !/^[+-]/.test(l)) continue;
    const code = l.slice(1).trim();
    // Seules les lignes de commentaire simple sont ignorées (# en YAML, // ailleurs) : un « /* » ajouté peut neutraliser une règle.
    if (!code || (/\.ya?ml$/.test(cur) ? /^#/ : /^\/\//).test(code)) continue;
    const x = parFichier.get(cur) || { ajouts: 0, retraits: 0, souples: [] }; parFichier.set(cur, x);
    if (l.startsWith('-')) x.retraits++;
    else { x.ajouts++; if (RE_AJOUT_SOUPLE.test(code)) x.souples.push(uneLigne(code, 80)); }
  }
  for (const [f, x] of parFichier) {
    raisons.push(`${f} : règles du garde modifiées (${x.ajouts} ligne(s) ajoutée(s), ${x.retraits} ligne(s) de règle retirée(s)), à lire`);
    if (x.souples.length) raisons.push(`${f} : ajout permissif (${x.souples.slice(0, 2).join(' ; ')})`);
  }
  return { assouplit: raisons.length > 0, raisons };
}
/** État réel de la relecture d'un lot (audit = colonne audit du lot) en une phrase : jamais « OK » sans verdict OK. Pur. */
export function etatRelecture(audit) {
  const a = audit || {};
  if (a.statut === 'fini' && a.verdict === 'ok') return a.mode === 'croisee' ? 'relecture croisée OK' : 'relecture de l\'Auditeur OK';
  if (a.statut === 'indisponible') return `relecture INDISPONIBLE, lot NON relu${a.erreur ? ` (${uneLigne(a.erreur, 120)})` : ''}`;
  if (a.saute) return 'relecture NON faite (désactivée dans les réglages)';
  return 'relecture : état inconnu, considérer le lot comme NON relu';
}
/** Résumé en français d'une proposition noyau (ce qui change, pourquoi, risque, retour arrière). Pur. */
export function resumeProposition({ lot = {}, fiche = {}, noyau = [], fichiers = [], commits = [], tests = [], essai = null, assouplit = false, raisons = [], relecture = '', audit = null } = {}) {
  const L = [];
  if (assouplit) L.push(`⚠️ **ASSOUPLIT LE GARDE** — ${raisons.join(' ; ') || 'détecté'}`); // toutes les raisons, jamais coupées
  L.push(`**${uneLigne(fiche.titre || lot.titre, 160)}** (lot ${lot.id}, fiche ${lot.fiche}${fiche.gravite ? `, ${fiche.gravite}` : ''})`);
  L.push(`- Ce qui change : ${commits.length ? commits.slice(0, 5).map(c => uneLigne(c, 100)).join(' ; ') : 'voir le diff'} — fichiers : ${fichiers.slice(0, 8).join(', ')}${fichiers.length > 8 ? '…' : ''}`);
  L.push(`- Pourquoi : ${uneLigne(fiche.constat || fiche.proposition || lot.titre || '?', 300)}`);
  const resumeAuditeur = (String(relecture || '').match(/R[ÉE]SUM[ÉE]\s*:\s*([^\n]+)/i) || [])[1];
  if (resumeAuditeur) L.push(`- Selon l'Auditeur : ${uneLigne(resumeAuditeur, 300)}`);
  L.push(`- Risque : touche le noyau (${noyau.join(', ')})${assouplit ? ' et ASSOUPLIT LE GARDE' : ''} ; vérifié : ${tests.length ? `${tests.length} test(s) verts (${tests.slice(0, 4).join(', ')}${tests.length > 4 ? '…' : ''})` : 'aucun test ciblé'}, essai de démarrage ${essai?.ok ? 'vert' : essai ? 'en échec' : 'non fait'}, ${etatRelecture(audit)}.`);
  L.push(`- Retour arrière : avant la mise en service, rien n'est en service (refuser suffit) ; après, « maj.sh revenir » ou Réglages › Versions, puis git revert du commit de livraison dans next.`);
  return L.join('\n');
}
/** Dernier créneau hebdomadaire (jour + heure de Paris) au plus tard à t : horodatage du début de cette heure. Pur. */
export function creneauHebdo(t, { jour = 'dimanche', heure = 18 } = {}) {
  const j = JOURS.indexOf(String(jour).toLowerCase()); if (j < 0) throw new Error(`noyau_hebdo.jour : ${JOURS.join(', ')}`);
  const f = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', hour: '2-digit', hour12: false });
  let h0 = Math.floor(t / 3600e3) * 3600e3;
  for (let i = 0; i < 24 * 8 + 2; i++, h0 -= 3600e3) {
    const p = Object.fromEntries(f.formatToParts(new Date(h0)).map(x => [x.type, x.value]));
    if (String(p.weekday).toLowerCase() === JOURS[j] && parseInt(p.hour, 10) % 24 === Number(heure)) return h0;
  }
  return null;
}
// Textes exacts des boutons de la carte (server/attente.mjs, trancher()), sans casse ni accents ni ponctuation finale.
const TEXTE_VALIDER = 'oui : proprio valide (accord donne)';
const RE_TEXTE_REFUSER = /^non : proprio refuse\b/;
/**
 * Réponse de l’utilisateur à la carte groupée → { acceptes (numéros 1..n), par, tout, refus }. Seule une réponse ENTIÈRE vaut
 * accord (audit du 03/12) : « ok noyau 1, 3 », « ok noyau 1 et 3 », « ok noyau tout » (casse, accents, espaces et
 * ponctuation finale ignorés), ou le texte exact du bouton Valider (= toutes). Le bouton Refuser = refus de toutes.
 * Tout le reste (« non, pas ok noyau 2 », « oui, mais… », numéro hors liste, Fait, texte libre) : aucune. Pur.
 */
export function lireReponseNoyau(texte, n) {
  const t = String(texte || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^\s*repondu\s*:\s*/, '')
    .replace(/\s+/g, ' ').trim().replace(/[\s.!;]+$/, '');
  const tous = Array.from({ length: Math.max(0, n) }, (_, i) => i + 1);
  const rien = { acceptes: [], par: null, tout: false, refus: false };
  if (t === TEXTE_VALIDER) return { acceptes: tous, par: 'carte', tout: true, refus: false };
  if (RE_TEXTE_REFUSER.test(t)) return { ...rien, par: 'carte', refus: true };
  if (/^ok noyau (tout|tous|toutes)$/.test(t)) return { acceptes: tous, par: 'texte', tout: true, refus: false };
  const m = t.match(/^ok noyau (\d+(?: ?(?:,|et) ?\d+)*)$/); if (!m) return rien;
  const nums = m[1].match(/\d+/g).map(Number);
  if (nums.some(x => x < 1 || x > n)) return rien; // un numéro hors liste : la réponse ne vaut rien (pas d'accord partiel deviné)
  return { acceptes: [...new Set(nums)].sort((a, b) => a - b), par: 'texte', tout: false, refus: false };
}
/**
 * Texte de la question groupée. props = [{ numero, lot, titre, assouplit, raisons, bloquant, semaines, resume }].
 * Les en-têtes et les raisons d'assouplissement ne sont jamais coupés ; seul le détail (« - … ») l'est si la carte dépasse
 * 3 990 caractères. complet = tout est affiché : sinon Valider et « ok noyau tout » ne valent pas accord. Pur.
 */
export function demandeGroupee(props) {
  const MAX = 3990;
  const titre = `Noyau : ${props.length} proposition${props.length > 1 ? 's' : ''} d'Évolution prête${props.length > 1 ? 's' : ''} — réponds « ok noyau 1, 3 »`;
  const PIED_COMPLET = ['', 'Réponds « ok noyau 1, 3 » (les numéros acceptés), « ok noyau tout », ou Valider = toutes.'];
  const PIED_INCOMPLET = ['', 'Carte INCOMPLÈTE (trop longue) : Valider et « ok noyau tout » ne valent PAS accord ici. Lis les résumés complets dans le fil « Évolution — mises en service », puis réponds « ok noyau 1, 3 » avec les numéros acceptés.'];
  const PIED_FIN = ['Acceptée : livrée dans next, puis mise en service avec ton « ok next » (chemin habituel du noyau, jamais seule).',
    'Refuser = refus de toutes (plus reproposées telles quelles). Sans réponse : reportée à la semaine suivante ; abandonnée après 3 semaines.'];
  const tetes = props.map(p => [`${p.numero}. ${p.assouplit ? '⚠️ ASSOUPLIT LE GARDE — ' : ''}${p.bloquant ? '[BLOQUANT] ' : ''}${uneLigne(p.titre, 140)} (lot ${p.lot}${p.semaines ? `, proposée depuis ${p.semaines + 1} semaine(s)` : ''})`,
    ...(p.assouplit ? [`   ⚠️ ${(p.raisons || []).join(' ; ') || 'assouplissement détecté'}`] : [])].join('\n'));
  const details = props.map(p => String(p.resume || '').split('\n').filter(x => x.startsWith('- ')).join('\n'));
  const fixe = tetes.reduce((s, x) => s + x.length + 1, 0) + [...PIED_INCOMPLET, ...PIED_FIN].join('\n').length + 1;
  const place = Math.max(0, Math.floor((MAX - fixe - props.length) / Math.max(1, props.length)));
  let complet = fixe + details.reduce((s, x) => s + x.length + 1, 0) <= MAX;
  const blocs = tetes.map((t, i) => {
    if (complet) return details[i] ? `${t}\n${details[i]}` : t;
    const d = details[i].length > place ? `${details[i].slice(0, Math.max(0, place - 1))}…` : details[i];
    return d ? `${t}\n${d}` : t;
  });
  let detail = [...blocs, ...(complet ? PIED_COMPLET : PIED_INCOMPLET), ...PIED_FIN].join('\n');
  if (detail.length > MAX) { complet = false; detail = detail.slice(0, MAX); } // en-têtes seuls trop longs (rare) : carte incomplète
  return { titre, detail, complet };
}

export function createPiloteEvolution({ db, runner, autoAm, retours = null, root, attente = null, dossierEvolution = () => null, chantiers = runner?.chantiers, lancerAudit = null, dbPath = null, dossierBanc = () => null,
  reglages = () => ({}), executer = null, essaiDemarrage = null, maintenant = () => Date.now(), journal = () => {}, protegeYaml = () => { try { return readFileSync(join(root, 'config', 'protege.yaml'), 'utf8'); } catch { return ''; } },
  lourdSh = join(root, 'scripts', 'lourd.sh'), plateforme = process.platform, fileNext = null, uptimes = () => ({ hote: uptimeHote(), jacquard: process.uptime() }), connusEnService = null,
  appelerMoteur = null, classement = null, moteursDuRole = null, placesAgents = null, typesFournisseurs = () => ({}), fournisseursActifs = () => null, recalerFileNext = true, miseEnServiceAttend = () => false, charge = null, integration = undefined }) {
  // Charges lourdes (01/12, E1) : tests et essai de démarrage du Pilote passent par scripts/lourd.sh du code EN SERVICE
  // (verrou commun etat/lourd.lock, basse priorité), comme server/promotion.mjs ; repli direct seulement sous Windows.
  const viaLourd = () => plateforme !== 'win32' && existsSync(lourdSh);
  // Intégration de next en cours (07/12, lot 14 perdu) : verrou d'intégration ou next qui a bougé depuis moins de 10 min
  // (server/integration-next.mjs). null : jamais (bancs) ; par défaut : lu sur le dépôt de root.
  const integ = integration === undefined ? createIntegrationNext({ root, maintenant }) : integration;
  db.raw.exec(`CREATE TABLE IF NOT EXISTS evolution_lots (id INTEGER PRIMARY KEY AUTOINCREMENT, fiche TEXT NOT NULL, titre TEXT, thread_id TEXT, task_id INTEGER, etat TEXT NOT NULL,
    branche TEXT, fichiers TEXT, tests TEXT, essai TEXT, banc TEXT, audit_task INTEGER, audit TEXT, livraison TEXT, erreur TEXT, cree_le TEXT NOT NULL, maj_le TEXT)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS evolution_etat (k TEXT PRIMARY KEY, v TEXT)`);
  try { db.raw.exec(`ALTER TABLE evolution_lots ADD COLUMN file_next INTEGER`); } catch {} // lot de la file next (03/12)
  // Lot noyau (03/12) : { fichiers, assouplit, raisons, resume, pret_le, semaines, accord } — vide pour les autres lots.
  try { db.raw.exec(`ALTER TABLE evolution_lots ADD COLUMN noyau TEXT`); } catch {}
  // Relecture croisée et codage concurrent (03/12) : groupe de chantiers concurrents, moteur du codeur, lots sources d'une
  // composition, contributions de chaque IA (remarques retenues, parties de code gardées, modèle exact).
  // Base du lot (07/12) : commit de next d'où part le chantier, noté au lancement. Le diff du lot (relecture, noyau, périmètre,
  // tests affaiblis, livraison) se mesure base..branche : seulement les commits du chantier, même si next a bougé ou a été refait.
  try { db.raw.exec(`ALTER TABLE evolution_lots ADD COLUMN base TEXT`); } catch {}
  for (const c of ['groupe TEXT', 'moteur TEXT', 'compose_de TEXT', 'contributions TEXT']) { try { db.raw.exec(`ALTER TABLE evolution_lots ADD COLUMN ${c}`); } catch {} }
  const etatLire = k => {
    try {
      const row = db.raw.prepare('SELECT v FROM evolution_etat WHERE k = ?').get(k);
      if (!row) return null;
      const valeur = JSON.parse(row.v);
      if (k === 'interrupteur' && typeof valeur?.actif !== 'boolean') throw new Error('valeur non reconnue');
      return valeur;
    } catch (e) {
      if (k !== 'interrupteur') return null;
      journal(`Pilote Évolution : interrupteur illisible, boucle maintenue en pause (${e.message})`);
      return { actif: false };
    }
  };
  const etatEcrire = (k, v) => db.raw.prepare(`INSERT INTO evolution_etat(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(v));
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const R = () => { let r = {}; try { r = reglages() || {}; } catch {} const x = reglagesEffectifs({ ...REGLAGES_PILOTE, ...r }); const i = etatLire('interrupteur'); if (i && typeof i.actif === 'boolean') x.autonome = i.actif; return x; };
  const actif = () => R().autonome !== false && !!db.getProject(PROJET);
  function filSuspendu(th) {
    const t = th && db.getThread?.(th);
    return !!(runner?.estArrete?.(th) || t?.archive || t?.etat_orch === 'arrete' || ['pause','pause_filet','budget_atteint'].includes(t?.etat));
  }
  function attenteLivraison(th) {
    const v = fileNext?.verrou?.();
    if (v?.vivant && v.fil !== th) return `verrou de la file next tenu par le fil ${v.fil} (lot ${v.lot})`;
    const e = integ?.etat?.();
    return e?.en_cours ? e.raison || 'intégration en cours' : null;
  }
  const emit = ev => { try { runner?.emit?.(ev); } catch {} };
  // Identité git par défaut (composition du codage concurrent : un commit) ; celle de l'environnement (docker-compose) prime.
  const env = { GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost', ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return null; } };
  const lot = id => db.raw.prepare(`SELECT * FROM evolution_lots WHERE id = ?`).get(Number(id));
  const majLot = (id, f) => { const k = Object.keys(f); db.raw.prepare(`UPDATE evolution_lots SET ${k.map(x => `${x} = ?`).join(', ')}, maj_le = ? WHERE id = ?`).run(...k.map(x => (f[x] != null && typeof f[x] === 'object' ? JSON.stringify(f[x]) : f[x])), iso(), Number(id)); emit({ type: 'evolution', lot: Number(id) }); return lot(id); };
  const ACTIFS = ['travail', 'verification', 'banc', 'relecture', 'vert'];
  const lotsActifs = () => db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat IN (${ACTIFS.map(() => '?').join(',')}) ORDER BY id`).all(...ACTIFS);
  // Chantiers qui OCCUPENT le Pilote (plafond « simultanes ») : un lot vert déjà entré dans la file next n'attend plus que
  // sa mise en service (« ok next ») ; il ne bloque plus la prise de nouvelles fiches (03/12, souci 10).
  // En service, appliquer la même capacité que la file des fils, y compris les baisses de capacité du NAS.
  // Les installations sans réglage partagé et les modes essai gardent leurs plafonds propres.
  const plafondSimult = r => {
    if (!placesAgents) return Math.max(0, Math.min(Number(r.simultanes ?? 1), Number(r.simultanes_max ?? 1)));
    const n = placesAgents();
    if (!Number.isInteger(n) || n < 0) throw new Error('Nombre de places des agents invalide.');
    return r.essai?.actif ? Math.min(n, Math.max(0, Number(r.simultanes))) : n;
  };
  const lotsOccupants = () => lotsActifs().filter(l => !(l.etat === 'vert' && l.file_next));
  /**
   * Lot LIVRÉ dans next → file next (sans doublon ; propriétaire : le fil « Évolution — mises en service », où l’utilisateur écrit
   * « ok next »). Audit du 03/12 : appelé seulement après une livraison réussie (livrer), jamais sur un simple « vert ».
   */
  function entrerDansFile(l) {
    if (!fileNext || !l || l.file_next || !l.branche) return null;
    // Intégration (03/12) : un lot noyau n'entre dans la file qu'après l'accord de l’utilisateur (carte de la semaine) ; un chantier
    // concurrent seulement s'il est le gardé de son groupe (sinon un perdant du codage concurrent attendrait « ok next »).
    { const nk = noyauDe(l); if (nk.fichiers?.length && !nk.accord) return null; }
    if (l.groupe && !l.compose_de && etatLire(`groupe:${l.groupe}`)?.garde !== l.id) return null;
    try {
      const rLivraison = parseJ(l.livraison, {}) || {};
      const branche = rLivraison.branche || l.branche;
      const commit = rLivraison.recalage?.commit || tryGit(['rev-parse', '--verify', '--quiet', branche]);
      let tests = []; try { tests = (JSON.parse(l.tests || '{}').resultats || []).filter(x => x.ok).map(x => String(x.test).replace(/^scripts\//, '')); } catch {}
      const r = fileNext.proposerVert({ titre: `Évolution · ${uneLigne(l.titre, 120)}`, branche, commit, fiche: l.fiche, tests, thread_id: filMiseEnService().id, project_id: PROJET, origine: 'pilote' });
      if (r?.ok && r.lot?.id) { db.raw.prepare(`UPDATE evolution_lots SET file_next = ? WHERE id = ?`).run(r.lot.id, l.id); emit({ type: 'file-next' }); journal(`Pilote Évolution : lot ${l.id} vert → file next (lot ${r.lot.id}${r.deja ? ', déjà là' : ''})`); }
      else if (!r?.ok) journal(`Pilote Évolution : lot ${l.id} livré mais pas entré dans la file next (${uneLigne(r?.error || '?', 200)})`);
      return r;
    } catch (e) { journal(`Pilote Évolution : lot ${l.id} vert pas mis dans la file next (${e.message})`); return null; }
  }
  /** Lot sorti en échec alors qu'il était déjà dans la file next (données d'avant le 03/12) : retiré de la file (API retirer). */
  function sortirDeFile(id, raison) {
    const l = lot(id); if (!fileNext || !l?.file_next) return null;
    let r = null; try { r = fileNext.retirer?.(l.file_next, { note: `Pilote Évolution : lot ${l.id} non livré (${uneLigne(raison, 160)})` }); } catch (e) { journal(`Pilote Évolution : lot ${l.id} pas retiré de la file next (${e.message})`); }
    db.raw.prepare(`UPDATE evolution_lots SET file_next = NULL WHERE id = ?`).run(l.id);
    emit({ type: 'file-next' }); journal(`Pilote Évolution : lot ${l.id} retiré de la file next (lot ${l.file_next}) : ${uneLigne(raison, 120)}`);
    return r;
  }
  /**
   * File next recalée sur l'état réel du dépôt (06/12) : avant chaque passage, chaque lot actif de la file est confronté à
   * master et next (decisionReelle, server/file-next.mjs). Une mise en service faite hors de file_next_liberer, ou un next
   * remis en arrière, ne laisse plus la file « pleine » de lots fantômes (bloquant du 05/12 11:20 au 06/12) :
   *  - commit déjà dans master → lot « en_service » ;
   *  - lot du Pilote dont le commit n'est plus dans next → sort de la file (« retire », note « à reproposer »), le lot
   *    d'Évolution passe « a_reproposer » (branche gardée intacte) et sa fiche « a_verifier » avec la raison (pas « fait »
   *    tant que le correctif n'est pas dans next, et pas relancée pour rien : le correctif existe déjà) ;
   *  - autre lot pas à jour de master → « a_reverifier » : le recalage existant (rebase + tests ciblés) le reprend ;
   *  - ni commit ni branche → « retire ».
   * Le lot qui tient le verrou (déploiement en cours) n'est jamais touché. Rien n'est déployé ni réécrit ici.
   */
  function reconcilierFileNext() {
    if (!fileNext?.lots || !fileNext?.changerEtat) return [];
    const master = tryGit(['rev-parse', '--verify', '--quiet', 'refs/heads/master']);
    if (!master) return [];
    // Relecture Codex (06/12) : une erreur de git n'est JAMAIS lue comme une absence. Sans next lisible, rien n'est recalé ;
    // merge-base --is-ancestor : code 1 = « non », toute autre erreur = inconnu (le lot est gardé, la cause journalisée).
    const next = tryGit(['rev-parse', '--verify', '--quiet', 'refs/heads/next']);
    if (!next) { journal('Pilote Évolution : file next non recalée (branche next illisible)'); return []; }
    const ancetre = (a, b) => { try { git(['merge-base', '--is-ancestor', a, b]); return true; } catch (e) { if (e?.status === 1) return false; throw e; } };
    let v = null; try { v = fileNext.verrou?.(); } catch {}
    const faits = [];
    for (const f of fileNext.lots().filter(x => ETATS_ACTIFS_FILE.includes(x.etat))) {
      if (v?.vivant && Number(v.lot) === f.id) continue;
      // Le SHA enregistré fait foi : la tête de la branche ne sert que pour un lot sans SHA (relecture Codex : une branche
      // recréée sur master aurait fait passer « en service » un correctif jamais livré). SHA disparu → retiré.
      const commit = f.commit ? tryGit(['rev-parse', '--verify', '--quiet', `${f.commit}^{commit}`])
        : (f.branche && tryGit(['rev-parse', '--verify', '--quiet', `refs/heads/${f.branche}^{commit}`])) || null;
      let d;
      try { d = decisionReelle({ lot: f, commit, dansMaster: !!commit && ancetre(commit, master), dansNext: !!commit && ancetre(commit, next), masterDedans: !!commit && ancetre(master, commit) }); }
      catch (e) { journal(`Pilote Évolution : file next, lot ${f.id} gardé (git illisible : ${uneLigne(e?.message || String(e), 160)})`); continue; }
      if (d.action === 'garder') continue;
      const etatFile = d.action === 'reproposer' ? 'retire' : d.action;
      // File et lot d'Évolution changés ensemble (une transaction) : un arrêt entre les deux ne laisse plus un lot d'Évolution
      // lié à une ligne de file déjà terminée. La fiche (fichier, hors base) suit juste après.
      let r = null, evo = null;
      const tx = !db.raw.isTransaction; // déjà dans une transaction de l'appelant : elle couvre aussi ces écritures
      try {
        if (tx) db.raw.exec('BEGIN IMMEDIATE');
        r = fileNext.changerEtat(f.id, etatFile, { note: `${f.note ? `${uneLigne(f.note, 300)} — ` : ''}Pilote, file d'après git : ${d.raison}` });
        if (r?.ok) {
          evo = db.raw.prepare(`SELECT * FROM evolution_lots WHERE file_next = ?`).get(f.id);
          if (evo && etatFile !== 'a_reverifier') {
            if (d.action === 'reproposer') majLot(evo.id, { etat: 'a_reproposer', file_next: null, erreur: d.raison });
            else db.raw.prepare(`UPDATE evolution_lots SET file_next = NULL WHERE id = ?`).run(evo.id);
          }
        }
        if (tx) db.raw.exec('COMMIT');
      } catch (e) { if (tx) { try { db.raw.exec('ROLLBACK'); } catch {} } journal(`Pilote Évolution : file next, lot ${f.id} non recalé (${uneLigne(e?.message || String(e), 160)})`); continue; }
      if (!r?.ok) { journal(`Pilote Évolution : file next, lot ${f.id} non recalé (${r?.error || '?'})`); continue; }
      if (evo?.fiche && d.action === 'reproposer') { try { autoAm.suivreFiche?.(evo.fiche, { statut: 'a_verifier', raison: `correctif prêt sur ${evo.branche} (${String(commit).slice(0, 8)}) mais sorti de next : lot ${evo.id} à reproposer`, par: 'pilote' }); } catch {} annoterFiche(evo.fiche, { etat: 'a_reproposer', le: iso() }); }
      faits.push({ file: f.id, lot: evo?.id ?? null, action: d.action, raison: d.raison });
      journal(`Pilote Évolution : file next d'après git — lot ${f.id}${evo ? ` (lot d'Évolution ${evo.id})` : ''} → ${d.action} : ${d.raison}`);
    }
    if (faits.length) emit({ type: 'file-next' });
    return faits;
  }
  const lotDuFil = th => (th ? db.raw.prepare(`SELECT * FROM evolution_lots WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(th) : null);

  // ------------------------------------------------------------------ Part de quota d'Évolution (02/12, evolution-quota.mjs)
  // Au-delà de evolution.quota.part_max (jetons du Pilote / tous les jetons, 7 jours glissants, au-dessus du plancher) :
  // plus aucun lot lancé, un seul message dans « Évolution — mises en service », reprise seule quand la part redescend.
  let quotaCache = null;
  function quotaEvo(forcer = false) {
    if (!forcer && quotaCache && maintenant() - quotaCache.t < 60e3) return quotaCache.m;
    let m;
    // Mesure en échec (03/12) = dépassement : pas de nouveau lot à l'aveugle.
    try { m = mesurerQuotaEvolution(db, { maintenant: maintenant(), reglage: R().quota, projet: PROJET }); }
    catch (e) { m = { jetons: 0, total: 0, part: 0, depasse: true, erreur: `mesure impossible : ${uneLigne(e.message, 160)}`, part_max: 0, plancher_jetons: 0, fenetre_jours: 0, actif: true }; }
    quotaCache = { t: maintenant(), m };
    return m;
  }
  function controlerQuota() {
    if (!actif()) return null;
    const m = quotaEvo(true), pause = etatLire('quota_pause');
    if (m.depasse && !pause) {
      etatEcrire('quota_pause', { depuis: iso(), part: m.part, jetons: m.jetons });
      journal(`Pilote Évolution : pause, part de quota ${resumeQuota(m)}`);
      try { const t = filMiseEnService(); const msg = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: messagePauseQuota(m), meta: { evolution_quota: { part: m.part, part_max: m.part_max } } }); emit({ type: 'message', thread_id: t.id, project_id: PROJET, message: msg }); } catch (e) { journal(`Pilote Évolution : message de pause non posté (${e.message})`); }
      emit({ type: 'evolution' });
    } else if (!m.depasse && pause) {
      etatEcrire('quota_pause', null);
      journal(`Pilote Évolution : reprise, part de quota redescendue à ${resumeQuota(m)}`);
      emit({ type: 'evolution' });
    }
    return m;
  }

  // ------------------------------------------------------------------ Suite complète de la nuit (02/12, evolution-suite-nuit.mjs)
  // npm test sur le worktree next, une fois par nuit (4 h → 6 h), sous lourd.sh, jamais pendant un lot ; nouveaux rouges → fiches.
  const suiteNuit = createSuiteNuit({ root, lancerProc: (...a) => lancerProc(...a), etatLire, etatEcrire, reglage: () => R().suite_nuit, dossierEvolution,
    signaler: o => autoAm.evolution?.({ ...o, origine: 'serveur', prevenirFil: false }), lotsEnCours: () => lotsActifs().length, boucleActive: actif, maintenant, journal, connusEnService });

  // ------------------------------------------------------------------ Fiches (statut par le serveur, comme les chantiers)
  function annoterFiche(id, patch) {
    const f = retours?.lireFiche?.(id) || (autoAm.fiches?.() || []).find(x => x.id === id); if (!f) return;
    const d = dossierEvolution();
    const fichier = d && /^[0-9a-f]{12}$/.test(String(id)) ? join(d, `${id}.json`) : null;
    const x = { ...f, pilote: { ...(f.pilote || {}), ...patch } };
    try { if (fichier) writeFileSync(fichier, JSON.stringify(x, null, 1)); } catch {}
  }
  const suivre = (id, o) => { try { return autoAm.suivreFiche(id, { par: 'pilote', ...o }); } catch (e) { return { ok: false, error: e.message }; } };
  const echecsDe = () => new Map(db.raw.prepare(`SELECT fiche, COUNT(*) n FROM evolution_lots WHERE etat IN ('echec', 'noyau', 'vide', 'noyau_abandonne', 'noyau_refuse') AND NOT (etat = 'vide' AND COALESCE(erreur, '') LIKE ?) GROUP BY fiche`).all(`${RAISON_DEJA}%`).map(x => [x.fiche, x.n]));

  // ------------------------------------------------------------------ Choix et lancement
  function consigneLot(f, dir, base = null) {
    return [
      `Chantier Évolution automatique (Pilote Évolution, même méthode que Claude Code). Fiche ${f.id} [${f.gravite}] : « ${f.titre} » (${f.occurrences || 1}×).`,
      `Fiche complète (lis-la d'abord) : donnees/evolution/${f.id}.json — sources, exemples, piste. Index : donnees/evolution/INDEX.md.`,
      f.constat ? `Constat : ${uneLigne(f.constat, 600)}` : '', f.proposition ? `Piste : ${uneLigne(f.proposition, 400)}` : '',
      `Ton dossier de travail : ton chantier git ${dir || '(donné en tête de tour)'} (branche ${'chantier/<fil>'}, partie de next). Méthode :`,
      CONSIGNE_EXIGENCES,
      `1. REPRODUIS : un test (scripts/test-*.mjs, en conteneur ou dossier temporaire) ou un scénario qui montre le défaut. Si la fiche est déjà corrigée dans next ou n'est pas reproductible : noter_amelioration({ fiche: "${f.id}", statut: "ecarte", raison }) et arrête-toi.`,
      `2. CORRIGE hors noyau (jamais server/garde.mjs, config/regles.yaml, config/protege.yaml, server/accords-exterieurs.mjs, server/accord-deploiement.mjs, server/promotion.mjs, server/mises-a-jour.mjs, server/versions.mjs, maj.*, deploy/nas/). Si la cause est dans le noyau : corrige-le quand même dans ton chantier, au plus petit, avec son test (lot « noyau » : vérifié comme les autres puis proposé à l’utilisateur dans la carte de la semaine ; jamais livré sans son accord). Si ton changement ASSOUPLIT LE GARDE (règle retirée, permission ajoutée), écris-le en tête de ton bilan.`,
      `3. TESTE : ajoute ou complète un test, puis lance « node scripts/tests-cibles.mjs » dans ton chantier (tests ciblés + suite du garde, environnement propre) et, si tu touches au démarrage, « node scripts/essai-demarrage.mjs ». OBLIGATOIRE : ton test doit ÉCHOUER sans ton correctif et passer avec, en passant par le code que tu changes. Prouve-le avec « node scripts/tester-avant-correctif.mjs scripts/test-<nom>.mjs --base ${base || '<commit de départ du chantier>'} » (sans toucher au dépôt ; jamais git checkout, stash ni reset) et colle sa sortie dans ton bilan. Jacquard la rejoue lui-même : un lot sans test, ou dont le test passe déjà sans le correctif, est refusé ; commite en français (git add, git commit) dans ton chantier.`,
      `4. NE LIVRE PAS et NE DÉPLOIE PAS (ni livrer_chantier, ni deployer_next) : Jacquard vérifie lui-même ton chantier (tests ciblés + suite du garde, essai de démarrage sur une copie de la base, banc si l'interface change, relecture par l'Auditeur), puis le livre dans next. La mise en service attend « ok next » de l’utilisateur.`,
      `5. ${CONSIGNE_NAS_D_ABORD}`,
      `6. Aucun secret ni donnée personnelle dans les tests, commits ou messages. Ne demande rien à l’utilisateur. Termine par un bilan court : reproduit ? corrigé (commit) ? test ? proposition noyau ? ${CONSIGNE_BILAN_EXIGENCES} ${CONSIGNE_PREUVES}`,
      `7. ${REGLE_FIN_DE_TOUR}`,
    ].filter(Boolean).join('\n');
  }
  /**
   * Un chantier par fiche ; codage concurrent (03/12, COUPÉ par défaut : evolution.codage_concurrent.actif) : pour une fiche
   * des gravités choisies, chaque moteur de la liste code la même fiche dans son propre chantier (même groupe). La meilleure
   * version, ou une composition des meilleures parties, est choisie à la livraison (resoudreGroupe).
   */
  function lancerLot(f, { places = Infinity } = {}) {
    if (!actif()) return { ok: false, raison: 'Pilote Évolution en pause' };
    const cc = reglagesConcurrent(R().codage_concurrent);
    // Chaque chantier concurrent compte dans « simultanes » (audit du 03/12) : moins de 2 places → un seul chantier.
    const candidats = cc.actif && moteursDuRole ? (cc.moteurs || []).filter(m => moteursDuRole('code', [selectionDe(m)], false).length) : cc.moteurs || [];
    const n = Math.min(3, candidats.length, places);
    if (cc.actif && n >= 2 && (!cc.gravites?.length || cc.gravites.includes(f.gravite))) {
      const groupe = `g-${f.id}-${maintenant().toString(36)}`;
      const moteurs = candidats.slice(0, n);
      const lots = moteurs.map(m => lancerUn(f, { groupe, moteur: m }));
      journal(`Pilote Évolution : codage concurrent pour la fiche ${f.id} (${moteurs.join(', ')}, lots ${lots.map(x => x.lot).join(', ')})`);
      return { ...lots[0], concurrents: lots };
    }
    return lancerUn(f, { moteur: codeurDe0(f) });
  }
  /** Codeur d'un lot seul (06/12) : voir REGLAGES_PILOTE.codeur. Rend null pour laisser le choix « auto » du fil. */
  function codeurDe0(f) {
    const c = { ...REGLAGES_PILOTE.codeur, ...(R().codeur || {}) };
    if (!c.defaut) return null;
    const quota = c.secours_quota && String(c.defaut).startsWith('claude:') && claudeEnQuota(c.quota_h);
    const texte = [f.titre, f.constat, f.proposition].filter(Boolean).join('\n');
    let niveau = 'courant'; try { niveau = classerDifficulte({ texte, kind: 'tache', role: 'codeur', tache: true }).niveau; } catch {}
    const prefere = quota ? c.secours_quota : niveau === 'difficile' && c.difficile ? c.difficile : c.defaut;
    return moteursDuRole ? moteursDuRole('code', [prefere])[0] || null : prefere;
  }
  function claudeEnQuota(heures = 6) {
    try {
      const r = db.raw.prepare(`SELECT ok, erreur, started_at FROM runs WHERE provider = 'claude' ORDER BY id DESC LIMIT 1`).get();
      return !!r && !r.ok && estQuota(r.erreur || '') && maintenant() - Date.parse(r.started_at) < (Number(heures) || 6) * 3600e3;
    } catch { return false; }
  }
  /** Fiches choisies → chantiers, dans la limite des places libres (un groupe concurrent prend une place par chantier). */
  // ------------------------------------------------------------------ Tri léger avant lot (08/12, server/tri-fiche.mjs)
  const enTri = new Set();
  const commitsCitant = id => /^[0-9a-f]{12}$/.test(String(id)) ? (tryGit(['log', '--format=%h %s', '-n', '3', '--fixed-strings', `--grep=${id}`, 'refs/heads/next']) || '').split('\n').filter(Boolean) : [];
  function appliquerTri(f, v) {
    const le = iso();
    annoterFiche(f.id, { tri: { verdict: v.verdict, raison: v.raison, le, derniere: f.derniere || null, ...(v.par ? { par: v.par } : {}) } });
    if (v.verdict === 'actionnable') return { lancer: true };
    if (v.verdict === 'a_decouper' && v.parties?.length) {
      const nees = [];
      for (const p of v.parties) { try { const x = autoAm.evolution?.({ titre: p, constat: `Découpée de la fiche ${f.id} (« ${uneLigne(f.titre, 120)} ») par le tri avant lot.`, gravite: f.gravite || 'genant', origine: 'serveur', signal: `decoupe:${f.id}:${p.slice(0, 40)}`, prevenirFil: false }); if (x?.fiche || x?.id) nees.push(x.fiche || x.id); } catch {} }
      v = { ...v, raison: `${v.raison} (${nees.length} nouvelle(s) : ${nees.join(', ') || 'en file'})` };
    }
    suivre(f.id, { statut: 'a_verifier', raison: `tri avant lot : ${v.raison}` });
    journal(`Pilote Évolution : fiche ${f.id} écartée par le tri avant lot, sans chantier (${uneLigne(v.raison, 200)})`);
    return { ecartee: true };
  }
  function trier(f) {
    const rt = reglagesTri(R().tri);
    if (!rt.actif) return { lancer: true };
    if (enTri.has(f.id)) return { attente: true };
    const v = triValable(f, { maintenant: maintenant(), reglages: rt });
    if (v) return v.verdict === 'actionnable' ? { lancer: true } : appliquerTri(f, v);
    const d = triSansModele(f, { commitsCitant, maintenant: maintenant(), reglages: rt });
    if (d) return appliquerTri(f, { ...d, par: 'regles' });
    if (!appelerMoteur) return { lancer: true };
    enTri.add(f.id);
    const commits = (tryGit(['log', '--format=%h %s', '-n', '40', 'refs/heads/next']) || '').split('\n').filter(Boolean);
    Promise.resolve().then(async () => {
      const liste = moteursDuRole ? moteursDuRole('simple', [rt.modele]) : [rt.modele];
      let reponse = { ok: false, raison: 'aucun moteur de tri disponible' };
      for (const selection of liste) {
        reponse = await appelerMoteur({ selection, systeme: SYSTEME_TRI, prompt: promptTri(f, { commits }), effort: rt.effort, delai_s: rt.delai_s, run: { project_id: PROJET, kind: 'tri_fiche' } });
        if (reponse?.avantAppel !== true) break;
      }
      return reponse;
    })
      .then(x => x?.ok ? { ...verdictPourFiche(f, lireTri(x.texte)), par: x.modele_exact || rt.modele } : { verdict: 'actionnable', raison: `tri indisponible (${uneLigne(x?.raison || '?', 120)}) : lot lancé`, par: rt.modele })
      .catch(e => ({ verdict: 'actionnable', raison: `tri impossible (${uneLigne(e.message, 120)}) : lot lancé`, par: rt.modele }))
      .then(v2 => { enTri.delete(f.id); appliquerTri(f, v2); journal(`Pilote Évolution : tri de la fiche ${f.id} → ${v2.verdict}${v2.verdict === 'actionnable' ? '' : ` (${uneLigne(v2.raison, 160)})`}`); try { passage({ origine: 'tri' }); } catch (e) { journal(`Pilote Évolution : passage après tri impossible (${e.message})`); } });
    return { attente: true };
  }
  /** Candidates triées : les écartées ne prennent ni lot ni place ; un tri en cours suspend le passage (relancé à sa fin). */
  function choisirTriees(pool, o, n) {
    const out = []; let attente = null;
    for (const f of choisirFiches(pool, { ...o, n: n + 10 })) {
      if (out.length >= n) break;
      const t = trier(f);
      if (t.lancer) out.push(f); else if (t.attente) { attente = f; break; }
    }
    return { choix: out, attente };
  }
  function lancerChoix(choix, libres) {
    const out = []; let reste = libres;
    for (const f of choix) { if (reste <= 0) break; const x = lancerLot(f, { places: reste }); out.push(x); reste -= x.concurrents?.length || 1; }
    return out;
  }
  function lancerUn(f, { groupe = null, moteur = null, reprise = null } = {}) {
    const titre = uneLigne(f.titre, 120);
    const sel = moteur ? (String(moteur).includes(':') ? String(moteur) : `${selectionDe(moteur).split(':')[0]}:`) : null; // codeur : modèle par défaut du moteur
    const [prov, mod] = sel ? sel.split(':') : [null, null];
    const preparer = () => {
      const th = db.createThread({ project_id: PROJET, title: `Évolution · ${moteur ? `${NOM_FAMILLE[familleDe(sel, typesFournisseurs())] || moteur} · ` : ''}${titre}`.slice(0, 70), kind: 'tache', provider: prov, model: mod || null });
      if (sel) { try { db.updateThread(th.id, { choix_modele: sel }); } catch {} }
      const chantier = chantiers?.assurer?.(th.id, { fige: true });
      if (chantiers?.actif && !chantier?.base) throw new Error('impossible de figer la base du chantier');
      const dir = chantier?.dir || null;
      const base = chantier?.base || tryGit(['rev-parse', '--verify', '--quiet', brancheDe(th.id)]) || null;
      const consigne = consigneLot(f, dir, base) + (reprise?.branche ? `\nReprise du lot ${reprise.lot} après recalage interrompu (${reprise.raison}). Relis le correctif conservé avec git diff ${reprise.base}..${reprise.pointe} et adapte-le à ta nouvelle base.\n` : '') + (groupe ? `
Codage concurrent : un autre moteur code la même fiche dans un autre chantier. Fais la correction la plus juste et la plus petite possible ; Jacquard garde la meilleure version ou compose les meilleures parties des deux.` : '');
      const t = db.createTask({ project_id: PROJET, thread_id: th.id, titre: `Évolution : ${titre}`.slice(0, 120), consigne, origine: `pilote-evolution:${f.id}`, role: R().role, max_essais: R().max_essais });
      const id = Number(db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, task_id, etat, branche, groupe, moteur, base, cree_le, maj_le) VALUES (?, ?, ?, ?, 'travail', ?, ?, ?, ?, ?, ?)`).run(f.id, titre, th.id, t.id, brancheDe(th.id), groupe, sel, base, iso(), iso()).lastInsertRowid);
      return { th, t, id, base };
    };
    let lancement;
    if (reprise) {
      // La reprise et le retrait de la file deviennent visibles ensemble, avant le démarrage du codeur.
      db.raw.exec('SAVEPOINT lancement_reprise');
      try {
        lancement = preparer();
        etatEcrire('relances_base', (etatLire('relances_base') || []).filter(y => y.lot !== reprise.lot));
        db.raw.exec('RELEASE lancement_reprise');
      } catch (e) {
        db.raw.exec('ROLLBACK TO lancement_reprise; RELEASE lancement_reprise');
        throw e;
      }
    } else {
      lancement = preparer();
    }
    const { th, t, id, base } = lancement;
    suivre(f.id, { statut: 'en_cours', thread_id: th.id });
    annoterFiche(f.id, { lot: id, fil: th.id, etat: 'travail', le: iso() });
    emit({ type: 'thread', thread: th }); emit({ type: 'task', task: t });
    journal(`Pilote Évolution : lot lancé sur la base ${base || 'non disponible'} pour la fiche ${f.id} (« ${titre} », tâche #${t.id}${sel ? `, moteur ${sel}` : ''})`);
    // 08/12 : le moteur choisi par le Pilote est celui du tour (avant : « auto », et le routage économe remettait Sonnet).
    try { Promise.resolve(runner?.runTask?.(t.id, sel ? { sel } : undefined)).catch(e => journal(`Pilote Évolution #${t.id} : ${e.message}`)); } catch {}
    return { lot: id, fiche: f.id, thread_id: th.id, task_id: t.id, base, ...(groupe ? { groupe, moteur: sel } : {}) };
  }
  const lancesJour = () => db.raw.prepare(`SELECT COUNT(*) n FROM evolution_lots WHERE cree_le >= ?`).get(iso(maintenant() - 86400e3)).n;
  /** Passage régulier (routine « toutes les heures »). Manuel (origine proprio) : sans attendre l'intervalle. */
  // Plafond (03/12) : en mode essai il se compte par NUIT (fenêtre r.nuit, Europe/Paris), plus sur 24 h glissantes : un lot
  // lancé à 1 h ne bloque plus le début de la nuit suivante.
  const lancesNuit = () => { const d = debutNuit(maintenant(), R().nuit[0]); return d == null ? lancesJour() : db.raw.prepare(`SELECT COUNT(*) n FROM evolution_lots WHERE cree_le >= ?`).get(iso(d)).n; };
  const lancesPlafond = () => (R().essai?.actif ? lancesNuit() : lancesJour());
  /**
   * Témoin de nuit (03/12) : au premier passage après la fin de la nuit, si aucun passage n'a eu lieu pendant la nuit :
   * Jacquard/NAS éteint pendant la nuit (démarré tard) → fiche « idée » (information), nuit non comptée dans l'essai ;
   * sinon → fiche « bloquant » « Le Pilote n'a pas tourné cette nuit ». Posté dans « Évolution — mises en service ».
   */
  function temoinNuit() {
    const r = R(), t = maintenant(), h = heureParis(t);
    if (h < r.nuit[1]) return null;                       // nuit pas finie (ou avant)
    const debut = debutNuit(t, r.nuit[0]); if (debut == null) return null;
    const fin = debut + (r.nuit[1] - r.nuit[0]) * 3600e3;
    const cle = iso(debut).slice(0, 10);
    if (etatLire('temoin_nuit') === cle) return null;   // déjà vu ce matin
    etatEcrire('temoin_nuit', cle);
    const dpn = etatLire('dernier_passage_nuit');
    let u = {}; try { u = uptimes() || {}; } catch {}
    const dem = Math.max(...[u.hote, u.jacquard].filter(x => Number.isFinite(x)).map(x => t - x * 1000), 0) || null;
    // Première fois (03/12) : sans historique, on ne se tait plus que si Jacquard ne tournait pas du tout pendant la nuit
    // (démarré après sa fin : première mise en service du témoin) ; l'historique est alors ouvert vide. Si Jacquard tournait
    // pendant la nuit sans aucun passage, l'alerte part dès la première nuit.
    if (!dpn && !etatLire('nuits_essai') && dem && dem >= fin) { etatEcrire('nuits_essai', []); return null; }
    const v = verdictNuit({ debut, fin, demarrage: dem, dernierPassageNuit: dpn });
    const nuits = [...(etatLire('nuits_essai') || []), { nuit: cle, comptee: v.passe, ...(v.passe ? {} : { raison: v.eteint ? 'éteint' : 'pas de passage' }) }].slice(-30);
    etatEcrire('nuits_essai', nuits);
    if (v.passe) return { nuit: cle, passe: true };
    const hhmm = x => x ? new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }).format(new Date(x)) : '?';
    const dernier = etatLire('dernier_passage');
    const upt = `hôte démarré depuis ${Math.round((u.hote || 0) / 60)} min, Jacquard depuis ${Math.round((u.jacquard || 0) / 60)} min`;
    const titre = v.eteint ? `NAS ou Jacquard éteint pendant la nuit (redémarré à ${hhmm(dem)}) : nuit non comptée dans l'essai` : 'Le Pilote n’a pas tourné cette nuit';
    const constat = `Nuit du ${cle} (${r.nuit[0]} h-${r.nuit[1]} h, Paris) : aucun passage du Pilote. Dernier passage : ${hhmm(dernier)} ; dernier passage de nuit : ${hhmm(dpn)} ; ${upt}.${v.eteint ? ' Démarrage pendant la nuit, trop tard pour un passage : nuit non comptée dans l’essai.' : ' Jacquard tournait : la routine « pilote-evolution » ne s’est pas déclenchée.'}`;
    let fiche = null;
    try { const x = retours?.signaler?.({ source: 'erreur', titre, constat, gravite: v.eteint ? 'idee' : 'bloquant', signal: `temoin-nuit:${v.eteint ? 'eteint' : 'muet'}`, origine: 'serveur' }) ?? autoAm.evolution?.({ titre, constat, gravite: v.eteint ? 'idee' : 'bloquant', signal: `temoin-nuit:${v.eteint ? 'eteint' : 'muet'}`, origine: 'serveur', prevenirFil: false }); fiche = x?.fiche || null; } catch {}
    try { const th = filMiseEnService(); const m = db.addMessage({ thread_id: th.id, role: 'assistant', author: 'jacquard', content: `${v.eteint ? 'ℹ️' : '⚠️'} **${titre}**\n${constat}${fiche ? `\n(fiche ${fiche})` : ''}`, meta: { evolution_temoin_nuit: { nuit: cle, eteint: !!v.eteint } } }); emit({ type: 'message', thread_id: th.id, project_id: PROJET, message: m }); } catch {}
    journal(`Pilote Évolution : témoin de nuit — ${titre}`);
    return { nuit: cle, passe: false, eteint: !!v.eteint, fiche };
  }
  // Journal des passages (03/12) : une ligne courte par passage dans activity ; une ligne « rien » identique à la précédente
  // n'est réécrite qu'une fois par heure.
  function noterPassage(res) {
    let texte;
    if (res?.lances?.length) texte = `Pilote Évolution : passage — lancé ${res.lances.map(x => `${x.fiche} sur ${x.base || 'base non disponible'}`).join(', ')}`;
    else texte = `Pilote Évolution : passage — rien : ${uneLigne(res?.info || 'aucune raison donnée', 200)}`;
    const avant = etatLire('passage_journal');
    if (res?.rien && avant?.texte === texte && maintenant() - Date.parse(avant.le) < 3600e3) return false;
    etatEcrire('passage_journal', { texte, le: iso() });
    journal(texte);
    return true;
  }
  function passage(o = {}) {
    let temoin = null; try { if (actif()) temoin = temoinNuit(); } catch (e) { journal(`Pilote Évolution : témoin de nuit impossible (${e.message})`); }
    const res = passageBrut(o);
    try { if (res?.lances?.length) etatEcrire('dernier_lancement', iso()); } catch {}
    try { const r = R(), h = heureParis(maintenant()); if (!res.rien || !/prochain passage de jour/.test(res.info || '')) { if (h >= r.nuit[0] && h < r.nuit[1] && actif()) etatEcrire('dernier_passage_nuit', iso()); } } catch {}
    try { noterPassage(res); } catch {}
    try { suivreRetente(res); } catch {}
    try { const a = surveillerSansLot(res); if (a) res.alerte_sans_lot = a; } catch (e) { journal(`Pilote Évolution : alerte « sans lot » impossible (${e.message})`); }
    return temoin ? { ...res, temoin } : res;
  }
  // Retente après charge lourde (07/12, fix/pilote-retente-lourd). Le 07/12, 4 passages sur 5 ont été perdus parce qu'une
  // charge lourde d'un autre chantier tournait à :20, et le Pilote attendait l'heure suivante. Désormais, un passage arrêté
  // par la charge est refait toutes les 5 min (minuteur), 45 min au plus. Chaque retente est un passage() ordinaire : le
  // plafond, le rythme de jour, la file next, la suite de nuit et la part de quota restent juges. Tout autre résultat
  // (chantier lancé, file pleine, rythme…) arrête la retente.
  let retenteDepuis = null, derniereRetente = 0;
  function suivreRetente(res) {
    if (res?.charge) { if (retenteDepuis == null) { retenteDepuis = maintenant(); derniereRetente = maintenant(); } }
    else retenteDepuis = null;
  }
  function retenterApresCharge() {
    const r = R();
    if (retenteDepuis == null || r.retente_lourd === false || !actif()) return null;
    const fenetre = (Number(r.retente_lourd_min) || 0) * 60e3, pas = (Number(r.retente_lourd_pas_min) || 5) * 60e3;
    if (fenetre > 0 && maintenant() - retenteDepuis > fenetre) {
      retenteDepuis = null;
      journal(`Pilote Évolution : charge lourde toujours là après ${Math.round(fenetre / 60e3)} min de retentes ; prochain essai au passage de l'heure`);
      return { ok: true, rien: true, abandon: true };
    }
    if (maintenant() - derniereRetente < pas - 30e3) return null;
    derniereRetente = maintenant();
    return passage({ origine: 'retente-charge' });
  }
  /** Veille légère : un passage retenu par la charge repart dès que le NAS est libre. */
  function retenterSiLibre() {
    const r = R();
    if (retenteDepuis == null || r.retente_lourd === false || !actif()) return null;
    let c = null; try { c = charge?.etat?.({ frais: true, codage: true }); } catch {}
    if (c && !c.libre) return null;
    derniereRetente = maintenant();
    return passage({ origine: 'retente-libre' });
  }
  // Heures sans lot lancé (09/12, fiche 006b7053202e) : le 09/12, aucun lot de 03:33 à 12:37 sans que personne ne le voie.
  // Raisons qui bloquent (pas « rien à prendre », pas le rythme de jour) : au-delà de alerte_sans_lot_h, une ligne au journal,
  // une fiche (dédoublonnée par signal) et le signal dans /api/sante ; une seule alerte par épisode.
  const RAISON_BLOQUANTE = res => !!(res?.rien && (res.charge || res.integration || res.file_pleine || /suite complète|mise en service seule|part de quota/.test(res.info || '')));
  function sansLot() {
    const dl = etatLire('dernier_lancement') || db.raw.prepare(`SELECT MAX(cree_le) d FROM evolution_lots`).get()?.d || null;
    const bloque = etatLire('sans_lot_bloque');
    // Durée = depuis le PLUS RÉCENT du dernier lancement et du début du blocage : un dernier lot ancien (rien à prendre
    // pendant 30 h) ne déclenche pas d'alerte au premier passage refusé (relecture du 09/12).
    const ref = [dl, bloque?.depuis].filter(Boolean).sort().at(-1) || null;
    const h = ref ? (maintenant() - Date.parse(ref)) / 3600e3 : null;
    const seuil = Number(R().alerte_sans_lot_h) || 0;
    return { dernier_lancement: dl, heures: h == null ? null : Math.round(h * 10) / 10, seuil_h: seuil, alerte: !!(seuil > 0 && h != null && h >= seuil && bloque), ...(bloque ? { raisons: bloque.raisons } : {}) };
  }
  function surveillerSansLot(res) {
    if (res?.lances?.length) { etatEcrire('sans_lot_bloque', null); etatEcrire('sans_lot_alerte', null); return null; }
    if (!RAISON_BLOQUANTE(res)) return null;
    const b = etatLire('sans_lot_bloque') || { depuis: iso(), raisons: {} };
    const cle = res.integration ? 'intégration de next' : res.charge ? 'charge du NAS' : res.file_pleine ? 'file next pleine' : uneLigne(res.info, 60);
    b.raisons[cle] = (b.raisons[cle] || 0) + 1; etatEcrire('sans_lot_bloque', b);
    const s = sansLot();
    if (!s.alerte || etatLire('sans_lot_alerte') === (s.dernier_lancement || 'jamais')) return null;
    etatEcrire('sans_lot_alerte', s.dernier_lancement || 'jamais');
    const detail = Object.entries(b.raisons).map(([k, n]) => `${k} : ${n}`).join(', ');
    const titre = `Évolution : aucun lot lancé depuis plus de ${s.seuil_h} h (passages refusés)`;
    const constat = `Dernier lot lancé : ${s.dernier_lancement || 'aucun'} (${s.heures} h). Passages refusés depuis ${b.depuis} : ${detail}. Dernière raison : ${uneLigne(res.info, 200)}.`;
    journal(`Pilote Évolution : ALERTE — ${titre}. ${constat}`);
    let fiche = null;
    try { fiche = autoAm.evolution?.({ titre, constat, proposition: 'Regarder ce qui tient la raison dominante (verrou d’intégration, charge, file next) et la libérer ; si c’est structurel, corriger la cause dans le code commun.', gravite: 'bloquant', signal: 'evolution-sans-lot', origine: 'serveur', prevenirFil: false })?.fiche || null; } catch {}
    emit({ type: 'evolution' });
    return { alerte: true, ...s, fiche };
  }
  function passageBrut({ origine = 'routine' } = {}) {
    if (!actif()) return { ok: true, rien: true, info: 'boucle Évolution coupée (Réglages › Évolution)' };
    const r = R(), h = heureParis(maintenant()), nuit = h >= r.nuit[0] && h < r.nuit[1];
    // Cadence (06/12) : l'intervalle de jour part du dernier passage qui a lancé un chantier. Un passage vide (moteur libre,
    // rien à prendre, file pleine…) ne coûte plus une heure de plus au suivant.
    const dernier = etatLire('dernier_lancement');
    // Places libres (08/12, fiche b913800a2d80) : avec plusieurs lots à la fois (simultanes > 1), l'intervalle de jour ne
    // retient plus un passage tant qu'un lot tourne et qu'une place reste libre : la routine, la retente après charge et la
    // fin d'un lot remplissent les places. Plafonds, file next, suite de nuit, quota et charge restent juges plus bas.
    // Aucun lot en cours, ou toutes les places prises : l'intervalle s'applique comme avant (simultanes 1 inchangé).
    const occupes = lotsOccupants().length, placesLibres = occupes > 0 && occupes < plafondSimult(r);
    if (!/^proprio|^test/.test(origine) && !nuit && dernier && !placesLibres && !(etatLire('relances_base') || []).length && maintenant() - Date.parse(dernier) < r.intervalle_h * 3600e3 - 5 * 60e3) return { ok: true, rien: true, info: `prochain passage de jour dans ${Math.ceil((r.intervalle_h * 3600e3 - (maintenant() - Date.parse(dernier))) / 60e3)} min` };
    etatEcrire('dernier_passage', iso());
    try { tick(); } catch {}
    // File next plafonnée (03/12) : tant qu'elle est pleine, aucune nouvelle fiche (L’utilisateur est prévenu une fois). Elle est
    // d'abord recalée sur l'état réel du dépôt (06/12) : seuls les lots vraiment en attente comptent.
    // recalerFileNext : false seulement dans les bancs dont les lots ont des commits fictifs (test-fiches-transition) ;
    // le recalage lui-même est éprouvé par test-pilote-file-next-reel sur un vrai dépôt.
    if (recalerFileNext) try { reconcilierFileNext(); } catch (e) { journal(`Pilote Évolution : file next pas recalée sur git (${e.message})`); }
    { let p = null; try { p = fileNext?.pleine?.({ origine: 'pilote' }); } catch {} if (p?.pleine) { emit({ type: 'file-next' }); return { ok: true, rien: true, file_pleine: true, info: `file next pleine : ${p.n} lot(s) attendent leur mise en service (au plus ${p.max}) ; aucune nouvelle fiche tant qu'une place ne s'est pas libérée (« ok next » ou retrait)` }; } }
    // Suite de la nuit en cours (lancée par ce passage ou un précédent) : aucun lot en même temps (03/12) ; next ne bouge pas
    // sous la suite, et la mise en service seule exige une suite passée sur le commit exact de next.
    { let s = null; try { s = suiteNuit.enCours(); } catch {} if (s) return { ok: true, rien: true, info: 'suite complète de la nuit en cours : pas de nouveau chantier pendant la suite' }; }
    // Livraison au fil de l'eau (07/12) : un lot vert attend sa mise en service seule, retenue par le seul travail en cours :
    // pas de nouveau lot, le temps qu'elle parte (passage toutes les 5 min).
    { let a = false; try { a = miseEnServiceAttend() === true; } catch {} if (a) return { ok: true, rien: true, info: 'mise en service seule d’un lot vert imminente : pas de nouveau chantier avant elle' }; }
    { const q = quotaEvo(); if (q.depasse) return { ok: true, rien: true, info: `part de quota d'Évolution dépassée (${resumeQuota(q)}) : pas de nouveau chantier` }; }
    // Charge du NAS (07/12) : charge lourde en cours (lourd.sh) ou charge au-dessus du seuil → pas de nouveau chantier ce
    // passage ; le suivant réessaie. Rien n'échoue.
    // Le CODAGE d'un lot n'est pas une charge lourde (09/12, fiche 006b7053202e) : seuls ses tests passent par lourd.sh. Un
    // verrou tenu ne retient donc plus le lancement ; seule la charge moyenne du NAS le retient.
    { let e = null; try { e = charge?.etat?.({ codage: true }); } catch {} if (e && !e.libre) return { ok: true, rien: true, charge: true, info: `pas de nouveau chantier : ${e.raison}` }; }
    // Reprises de recalage avant les nouvelles fiches, dans les places disponibles.
    { const att = etatLire('relances_base') || [];
      const places = plafondSimult(r) - lotsOccupants().length;
      if (att.length && places > 0) {
        const lances = [];
        for (const a of att.slice(0, places)) {
          const f = { ...ficheDe(a.fiche), id: a.fiche };
          if (!f.titre) f.titre = a.titre || a.fiche;
          try {
            const x = lancerUn(f, { moteur: a.moteur || null, reprise: a });
            journal(`Pilote Évolution : lot ${a.lot} repris sur ${x.base} par le lot ${x.lot}`);
            lances.push({ ...x, relance_de: a.lot });
          } catch (e) { journal(`Pilote Évolution : reprise du lot ${a.lot} reportée (${e.message})`); }
        }
        if (lances.length) return { ok: true, lances, relance_base: true };
      }
    }
    if (r.fenetres) {
      // Mode essai (03/12) : plafond de la nuit ou de la journée EN COURS, chacune comptée à part.
      const f = fenetreEssai(maintenant(), r.nuit), plafond = f.nuit ? r.par_nuit : r.par_jour, periode = f.nuit ? 'cette nuit' : 'cette journée';
      const fen = db.raw.prepare(`SELECT COUNT(*) n, SUM(CASE WHEN etat = 'vide' AND erreur LIKE ? THEN 1 ELSE 0 END) vides FROM evolution_lots WHERE cree_le >= ?`).get(`${RAISON_DEJA}%`, iso(f.debut));
      const lancesFen = lancesComptes(fen), gratuits = Math.min(Number(fen.vides) || 0, VIDES_GRATUITS);
      const libresE = Math.min(plafond - lancesFen, plafondSimult(r) - lotsOccupants().length);
      if (libresE <= 0) return { ok: true, rien: true, info: plafond <= 0 ? `mode essai : aucun chantier ${periode}` : lancesFen >= plafond ? `mode essai : plafond de ${plafond} chantier(s) ${periode} atteint${gratuits ? ` (${gratuits} lot(s) vide(s) « déjà corrigé » non comptés, au plus ${VIDES_GRATUITS})` : ''}` : `${lotsOccupants().length} chantier(s) déjà en cours (au plus ${plafondSimult(r)})` };
      const fichesE = (autoAm.fiches?.() || []).filter(ficheEssai);
      const { choix: choixE, attente: attE } = choisirTriees(fichesE, { enCours: new Set(lotsActifs().map(l => l.fiche)), echecs: echecsDe(), max_echecs: r.max_echecs }, libresE);
      if (!choixE.length && attE) return { ok: true, rien: true, tri: attE.id, info: `tri de la fiche ${attE.id} en cours (petit modèle) : le chantier part à la fin du tri` };
      if (!choixE.length) return { ok: true, rien: true, info: 'mode essai : aucune fiche « gênant » hors garde, règles et PC à prendre' };
      return { ok: true, lances: lancerChoix(choixE, libresE), nuit: f.nuit };
    }
    const libres = Math.min(nuit ? r.par_passage_nuit : r.par_passage, r.plafond_jour - lancesPlafond(), plafondSimult(r) - lotsOccupants().length);
    if (libres <= 0) return { ok: true, rien: true, info: r.essai?.actif && (nuit ? r.par_passage_nuit : r.par_passage) <= 0 ? 'hors fenêtre : mode essai, un chantier au plus, la nuit seulement' : lancesPlafond() >= r.plafond_jour ? `plafond de ${r.plafond_jour} chantier(s) ${r.essai?.actif ? 'par nuit' : 'par jour'} atteint` : `${lotsOccupants().length} chantier(s) déjà en cours (au plus ${plafondSimult(r)})` };
    const fiches = (autoAm.fiches?.() || []).filter(f => !r.essai?.actif || ficheEssai(f));
    const { choix, attente: att } = choisirTriees(fiches, { enCours: new Set(lotsActifs().map(l => l.fiche)), echecs: echecsDe(), max_echecs: r.max_echecs }, libres);
    if (!choix.length && att) return { ok: true, rien: true, tri: att.id, info: `tri de la fiche ${att.id} en cours (petit modèle) : le chantier part à la fin du tri` };
    if (!choix.length) return { ok: true, rien: true, info: r.essai?.actif ? 'mode essai : aucune fiche « gênant » hors garde, règles et PC à prendre' : 'aucune fiche ouverte à prendre' };
    const lances = lancerChoix(choix, libres);
    return { ok: true, lances, nuit };
  }
  const routines = () => db.getProject(PROJET) ? [{ id: 'pilote-evolution', nom: 'Pilote Évolution (fiches → chantiers → vérification → next)', actif: actif(), quand: 'toutes les heures :20', type: 'role_permanent', role_permanent: 'auditeur', sujets: [SUJET_PILOTE] }] : [];

  // ------------------------------------------------------------------ Vérification par le serveur
  function lancerProc(cmd, args, { cwd, delai_s = 900, envPlus = {}, nom = 'Pilote Évolution', base = false } = {}) {
    if (executer) return Promise.resolve(executer(cmd, args, { cwd, delai_s, env: envPlus, base, nom }));
    const sous = viaLourd(), attente = Math.max(30, Number(R().attente_lourd_s) || 900);
    return new Promise(res => {
      // Environnement propre (comme scripts/tests-cibles.mjs) : rien du garde d'un agent ni des réglages du serveur en service.
      const propre = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^JACQUARD_|^(HTTPS?|ALL|NO)_PROXY$/i.test(k)));
      const p = sous
        ? spawn('sh', [lourdSh, '--nom', nom, '--', cmd, ...args], { cwd, env: { ...propre, ...envPlus, LOURD_ATTENTE: String(attente) }, windowsHide: true })
        : spawn(cmd, args, { cwd, env: { ...propre, ...envPlus }, windowsHide: true });
      let out = '', lance = !sous; const garder = d => { out = (out + d).slice(-20000); if (!lance && /lourd\.sh : lancement/.test(out)) { lance = true; armer(delai_s); } };
      let t = null; const armer = s => { clearTimeout(t); t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, s * 1000); };
      armer(sous ? attente + 30 : delai_s);   // sous lourd.sh : le délai du test ne compte qu'une fois le verrou pris
      p.stdout.on('data', garder); p.stderr.on('data', garder);
      p.on('close', code => { clearTimeout(t); res({ code, sortie: out, ...(sous && (code === 75 || !lance) && /lourd\.sh : ABANDON/.test(out) ? { occupe: true } : {}), ...(sous ? { lourd: true } : {}) }); });
      p.on('error', e => { clearTimeout(t); res({ code: -1, sortie: e.message }); });
    });
  }
  function assurerModules(dir) {
    const nm = join(dir, 'node_modules');
    if (!existsSync(nm) && existsSync(join(root, 'node_modules'))) { try { symlinkSync(join(root, 'node_modules'), nm, 'junction'); } catch {} }
  }
  async function essai(dir) {
    if (essaiDemarrage) return essaiDemarrage(dir);
    if (!dbPath || !existsSync(dbPath)) return { ok: true, saute: 'base introuvable' };
    const d = mkdtempSync(join(tmpdir(), 'evolution-essai-'));
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const src = new DatabaseSync(dbPath, { readOnly: true }); try { src.exec(`VACUUM INTO '${join(d, 'jacquard.db').replace(/'/g, "''")}'`); } finally { src.close(); }
      const port = R().port_essai;
      const argsNode = ['--no-warnings', join(dir, 'server', 'index.mjs')];
      const envEssai = { ...process.env, JACQUARD_TEST_DIR: d, JACQUARD_PORT: String(port), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_FEEDBACK_MS: '600000' };
      // Sous le verrou commun (lourd.sh remplace son processus par node : même PID). Les 60 s ne comptent qu'une fois le
      // verrou pris (ligne « lourd.sh : lancement ») ; l'attente du verrou est bornée à part (attente_lourd_s).
      const sous = viaLourd(), attente = Math.max(30, Number(R().attente_lourd_s) || 900);
      const p = sous
        ? spawn('sh', [lourdSh, '--nom', 'Pilote Évolution : essai de démarrage', '--', process.execPath, ...argsNode], { cwd: dir, windowsHide: true, env: { ...envEssai, LOURD_ATTENTE: String(attente) } })
        : spawn(process.execPath, argsNode, { cwd: dir, windowsHide: true, env: envEssai });
      let out = '', mort = null; p.stdout.on('data', x => { out = (out + x).slice(-4000); }); p.stderr.on('data', x => { out = (out + x).slice(-4000); }); p.on('exit', c => { mort = c; });
      let lance = !sous;
      try {
        for (let i = 0, n = 0; n < 60; i++) {
          await new Promise(r => setTimeout(r, 1000));
          if (mort !== null) return /lourd\.sh : ABANDON/.test(out) ? { ok: false, occupe: true, erreur: `NAS occupé par une autre charge lourde (${attente} s)` } : { ok: false, erreur: `s'arrête au démarrage (code ${mort}) : ${uneLigne(out.split('\n').slice(-4).join(' '), 400)}` };
          if (!lance) { lance = /lourd\.sh : lancement/.test(out); if (!lance) { if (i > attente + 20) return { ok: false, occupe: true, erreur: `essai jamais lancé : NAS occupé par une autre charge lourde (${attente} s)` }; continue; } }
          n++;
          const s = await fetch(`http://127.0.0.1:${port}/api/sante`).then(r => r.json()).catch(() => null);
          if (s && (s.ok === true || s.ok === false)) return { ok: s.ok !== false, sante: s.ok, secondes: n, ...(sous ? { lourd: true } : {}) };
        }
        return { ok: false, erreur: 'pas de réponse à /api/sante en 60 s' };
      } finally { try { p.kill('SIGTERM'); } catch {} }
    } catch (e) { return { ok: false, erreur: e.message }; }
    finally { setTimeout(() => { try { rmSync(d, { recursive: true, force: true }); } catch {} }, 3000).unref?.(); }
  }
  function echec(l, etat, raison, extra = {}, { aVoir: aVoirForce = false } = {}) {
    const x = majLot(l.id, { etat, erreur: uneLigne(raison, 1000), ...extra });
    sortirDeFile(l.id, raison); // un lot en échec ne garde jamais sa place dans la file next
    // Codage concurrent (03/12) : l'échec d'un chantier du groupe ne rouvre pas la fiche tant qu'un autre est en cours ;
    // l'échec d'une composition rend la main au meilleur chantier source (repli) ; les autres sources en réserve sont
    // abandonnées (état final), et sans repli la fiche est rouverte (audit du 03/12 : plus de lots « en_reserve » orphelins).
    if (l.groupe) {
      if (l.compose_de) {
        const g = etatLire(`groupe:${l.groupe}`); const repli = g?.repli && lot(g.repli) ? g.repli : null;
        for (const i of parseJ(l.compose_de, [])) if (i !== repli && lot(i)?.etat === 'en_reserve') majLot(i, { etat: 'abandonne', erreur: `codage concurrent : composition du lot ${l.id} en échec${repli ? `, repli sur le lot ${repli}` : ''}` });
        if (repli) { etatEcrire(`groupe:${l.groupe}`, { ...g, garde: repli, compose_echec: uneLigne(raison, 300) }); majLot(repli, { etat: 'vert' }); journal(`Pilote Évolution : composition du lot ${l.id} en échec (${uneLigne(raison, 120)}) ; repli sur le lot ${repli}`); return x; }
        etatEcrire(`groupe:${l.groupe}`, { ...(g || {}), garde: null, compose: null, compose_echec: uneLigne(raison, 300) });
      }
      const autres = db.raw.prepare(`SELECT id FROM evolution_lots WHERE groupe = ? AND id != ? AND etat IN (${ACTIFS.map(() => '?').join(',')}, 'en_reserve')`).all(l.groupe, l.id, ...ACTIFS);
      if (autres.length) { journal(`Pilote Évolution : lot concurrent ${l.id} — ${etat} (${uneLigne(raison, 160)}) ; ${autres.length} autre(s) chantier(s) du groupe en cours`); return x; }
    }
    const n = (echecsDe().get(l.fiche) || 0);
    const aVoir = aVoirForce || etat === 'noyau' || n >= R().max_echecs;
    suivre(l.fiche, { statut: 'nouveau', thread_id: l.thread_id });
    annoterFiche(l.fiche, { etat, raison: uneLigne(raison, 300), echecs: n, ...(aVoir ? { a_voir: true } : {}), le: iso() });
    journal(`Pilote Évolution : fiche ${l.fiche} — ${etat} (${uneLigne(raison, 160)})${aVoir ? ' ; à voir avec l’utilisateur' : ''}`);
    try { db.addMessage({ thread_id: l.thread_id, role: 'evenement', author: 'jacquard', content: `🔧 Vérification d'Évolution : ${etat === 'noyau' ? 'refusé, le noyau est touché' : 'pas livré'} — ${uneLigne(raison, 240)}${aVoir ? ' (fiche mise de côté pour l’utilisateur)' : ''}` }); } catch {}
    return x;
  }
  /** La fiche a été écartée par le fil de CE lot, après son lancement (dernière entrée du suivi). Pur sur ses arguments. */
  function ecarteParLeLot(l, f) {
    if (f?.statut !== 'ecarte') return false;
    const e = (f.suivi || []).at(-1), fil = String(l.thread_id || '').slice(0, 8);
    return !!fil && e?.a === 'ecarte' && e.fil === fil && String(e.le || '') >= String(l.cree_le || '');
  }
  /** 0 commit et fiche écartée par le chantier : lot « vide » (hors plafond), fiche « à vérifier », jamais relancée.
   *  La fiche est écrite d'abord : si elle ne peut pas l'être, rend null et l'appelant garde l'ancien chemin (échec « vide »). */
  function videDejaCorrige(l, f) {
    const dit = uneLigne(f.raison || 'fiche écartée sans raison', 300);
    const raison = `Pilote : chantier sans commit, il dit « ${dit} » ; à vérifier (pas relancé)`;
    const r = suivre(l.fiche, { statut: 'a_verifier', raison, thread_id: l.thread_id, preuve: { regle: 'chantier_sans_commit', le: iso(), lot: l.id, chantier: String(l.thread_id || '').slice(0, 8), dit } });
    if (!r?.ok) { journal(`Pilote Évolution : fiche ${l.fiche} non passée « à vérifier » (${uneLigne(r?.error || '?', 160)}) ; lot vide classique`); return null; }
    const x = majLot(l.id, { etat: 'vide', erreur: uneLigne(`${RAISON_DEJA} — ${dit}`, 1000) });
    sortirDeFile(l.id, RAISON_DEJA);
    annoterFiche(l.fiche, { etat: 'vide', raison: dit, deja_corrige: true, le: iso() });
    journal(`Pilote Évolution : fiche ${l.fiche} — vide, le chantier l'a écartée (« ${uneLigne(dit, 120)} ») ; fiche à vérifier, pas relancée, lot hors plafond`);
    try { db.addMessage({ thread_id: l.thread_id, role: 'evenement', author: 'jacquard', content: `🔧 Vérification d'Évolution : aucun commit, fiche écartée par le chantier (« ${uneLigne(dit, 200)} ») — fiche « à vérifier », pas relancée` }); } catch {}
    return x;
  }
  /** Tâche finie sans « fait » (bloque, alerte…) : si le dernier bilan du chantier écarte la fiche comme non reproduite et que
   *  le chantier n'a aucun commit, la fiche passe « à vérifier » (videDejaCorrige), comme quand noter_amelioration a pu
   *  l'écarter. Rend le lot mis à jour, ou null (échec normal). */
  function nonReproduitSansCommit(l) {
    if (l.groupe) return null;
    let txt = ''; try { txt = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 3`).all(l.thread_id).map(m => String(m.content || '')).join(String.fromCharCode(10)); } catch { return null; }
    const dit = ecarteNonReproduit(txt); if (!dit) return null;
    const n = l.branche ? tryGit(['rev-list', '--count', plageLog(l)]) : null;
    if (n === null || String(n).trim() !== '0') return null;
    return videDejaCorrige(l, { raison: `non reproduit (${dit})` });
  }
  /** Base notée du lot si elle est bien un ancêtre de sa branche (sinon null : ancien lot ou base disparue). */
  const baseValide = (l, fin = l.branche) => (l?.base && fin && tryGit(['merge-base', '--is-ancestor', l.base, fin]) !== null ? l.base : null);
  /** Plage du diff d'un lot : base..fin (commits du chantier seulement) ; ancien lot sans base : next...fin. */
  const plage = (l, fin = l.branche) => { const b = baseValide(l, fin); return b ? `${b}..${fin}` : `next...${fin}`; };
  /** Le chantier d'origine reste disponible pour la reprise du correctif. */
  function relancerSurNouvelleBase(l, livraison) {
    const { de, a, pointe } = livraison.recalage;
    const raison = livraison.erreur;
    const att = (etatLire('relances_base') || []).filter(x => x.fiche !== l.fiche);
    etatEcrire('relances_base', [...att, { lot: l.id, fiche: l.fiche, titre: l.titre, moteur: l.moteur, branche: l.branche, base: de, pointe, raison, le: iso() }]);
    const x = majLot(l.id, { etat: 'a_refaire', erreur: uneLigne(raison, 1000), livraison });
    for (const id of parseJ(l.compose_de, [])) {
      if (lot(id)?.etat === 'en_reserve') majLot(id, { etat: 'abandonne', erreur: `correctif conservé, repris via la composition ${l.id}` });
    }
    sortirDeFile(l.id, raison);
    annoterFiche(l.fiche, { etat: 'relance_base', lot: l.id, le: iso() });
    journal(`Pilote Évolution : lot ${l.id} — recalage de ${de} à ${a} à reprendre (${raison}), correctif conservé sur ${l.branche} à ${pointe}`);
    suivreRetente({ charge: true });
    return x;
  }
  const plageLog = (l, fin = l.branche) => { const b = baseValide(l, fin); return b ? `${b}..${fin}` : `next..${fin}`; };
  const RE_FICHIER_TEST = /^(scripts\/test-[\w.-]+\.mjs|test\/ui\/[\w.-]+\.mjs)$/;
  const changes = l => (tryGit(['diff', '--name-only', plage(l)]) || '').split('\n').filter(Boolean);
  /** Premier lot d'un AUTRE fil, actif dans la file next, qui touche les mêmes fichiers que le lot → { lot, fichiers } ou null. */
  function conflitFile(l) {
    if (!fileNext?.lots) return null;
    const miens = new Set(changes(l)); if (!miens.size) return null;
    for (const f of fileNext.lots().filter(x => ['en_attente', 'en_cours', 'a_reverifier'].includes(x.etat) && x.origine !== 'pilote')) {
      const fin = f.commit || f.branche; if (!fin) continue;
      const leurs = (tryGit(['diff', '--name-only', `master...${fin}`]) || '').split('\n').filter(Boolean);
      const communs = leurs.filter(x => miens.has(x));
      if (communs.length) return { lot: f, fichiers: communs };
    }
    return null;
  }
  /** Rejoue un test rouge sur le commit de base du lot (point de départ du chantier dans next), dans un worktree jetable.
   *  Rend { par: 'base', base } s'il y est aussi rouge, null s'il y passe (ou si la base est introuvable : prudence). */
  async function rougeSurBase(l, t) {
    const base = baseValide(l) || tryGit(['merge-base', 'next', l.branche]);
    if (!base) return null;
    const d = mkdtempSync(join(tmpdir(), 'evolution-base-'));
    try {
      if (tryGit(['worktree', 'add', '--detach', '--force', d, base]) === null) return null;
      if (!existsSync(join(d, t))) return null; // test ajouté par le chantier : un rouge est forcément nouveau
      assurerModules(d);
      // Même chemin que les autres tests : lancerProc, donc scripts/lourd.sh (verrou commun) sur le NAS (E1).
      const r = await lancerProc(process.execPath, ['--no-warnings', t], { cwd: d, delai_s: R().delai_test_s, envPlus: { JACQUARD_INTEGRATION: '1' }, nom: `Pilote Évolution lot ${l.id} : ${t} (base)`, base: true });
      if (r.occupe) return { occupe: true };
      return r.code === 0 ? null : { par: 'base', base: base.slice(0, 12) };
    } finally {
      // La jonction node_modules d'abord (le lien seul, jamais sa cible) ; si elle résiste, on laisse le dossier plutôt que
      // de risquer un effacement récursif qui la traverserait.
      // (server/retrait-chantier.mjs : git pour Windows vide la cible d'une jonction en retirant le worktree).
      retirerChantier({ depot: root, dir: d, git: tryGit });
      pruneSur({ cwd: root, journal: m => console.error('pilote évolution :', m) });
    }
  }
  /** Test déjà rouge avant le lot : une fiche à part (dédoublonnée par test), pour qu'il soit réparé sans bloquer les lots. */
  function ficheRougePreexistant(l, x) {
    const titre = `Test déjà rouge avant tout changement : ${x.test}${x.cas?.length ? ` (${x.cas[0]})` : ''}`;
    const constat = `Rouge sur ${x.par === 'base' ? `le commit de base ${x.base}` : 'la liste config/tests-connus.yaml'}, vu pendant la vérification du lot ${l.id} (fiche ${l.fiche}). Cas : ${(x.cas || []).join(' ; ') || '?'} — ${x.fin || ''}`;
    let r = null;
    try { r = retours?.signaler?.({ source: 'erreur', titre, constat, gravite: 'genant', signal: `test-rouge-preexistant:${x.test}`, origine: 'serveur' })
      ?? autoAm.evolution?.({ titre, constat, gravite: 'genant', signal: `test-rouge-preexistant:${x.test}`, origine: 'serveur', prevenirFil: false }); } catch {}
    if (r?.fiche) x.fiche = r.fiche;
    journal(`Pilote Évolution : lot ${l.id}, ${x.test} déjà rouge avant le changement (${x.par}) — noté à part${r?.fiche ? ` (fiche ${r.fiche})` : ''}, le lot continue`);
  }
  /** Périmètre d'un lot : diff du chantier (données + fichiers supprimés) comparé à la fiche (titre, constat, piste). */
  function perimetreLot(l) {
    const f = retours?.lireFiche?.(l.fiche) || (autoAm.fiches?.() || []).find(x => x.id === l.fiche) || {};
    const demande = [l.titre, f.titre, f.constat, f.proposition, ...(f.constats || [])].filter(Boolean).join('\n');
    if (!demande.trim()) return null;
    const donnees = changementsDeDiff(tryGit(['diff', '--no-color', '--no-ext-diff', '-M', plage(l), '--', '*.yaml', '*.yml', '*.json', '*.txt', '*.csv', '*.tsv', '*.md', '*.toml', '*.ini']) || '');
    const supprimes = (tryGit(['diff', '--name-only', '--diff-filter=D', plage(l)]) || '').split('\n').filter(x => x && !FICHIER_DONNEES.test(x)).map(fichier => ({ fichier, supprime: true, retraits: [], ajouts: [] }));
    try { return analyserPerimetre({ demande, changements: [...donnees, ...supprimes] }); } catch { return null; }
  }
  // Lots dont la vérification tourne (ou attend dans la file) DANS CE PROCESSUS : un lot « verification » absent d'ici après un
  // redémarrage est repris au tick (audit du 03/12), au lieu de rester bloqué à vie.
  const enVerification = new Set();
  async function verifier(l) {
    l = l && lot(l.id);
    if (!l || !['travail','verification'].includes(l.etat)) return null;
    enVerification.add(Number(l.id));
    try { return await verifierBrut(l); } finally { enVerification.delete(Number(l.id)); }
  }
  const suiteVerif = x => { if (x?.etat === 'vert') return livrer(x); if (x?.etat === 'relecture') return lancerRelecture(x); return x; };
  // Cache des tests verts (09/12) : clé = commit du chantier + base du lot ; valeur gardée dans evolution_etat (400 au plus).
  function cleTestsVerts(l, dir) {
    if (R().cache_tests === false) return null;
    const sha = tryGit(['rev-parse', 'HEAD'], dir); if (!sha || !/^[0-9a-f]{40}$/.test(String(sha).trim())) return null;
    const b = baseValide(l) || tryGit(['merge-base', 'next', l.branche]) || '';
    return `${String(sha).trim()}|${String(b).trim()}`;
  }
  const dejaVert = (cle, t) => !!(cle && (etatLire('tests_verts') || {})[`${cle}|${t}`]);
  function noterVert(cle, t) {
    if (!cle) return;
    const m = etatLire('tests_verts') || {}; m[`${cle}|${t}`] = iso();
    const k = Object.keys(m); if (k.length > 400) for (const x of k.sort((a, b) => String(m[a]).localeCompare(String(m[b]))).slice(0, k.length - 400)) delete m[x];
    etatEcrire('tests_verts', m);
  }
  async function verifierBrut(l) {
    l = majLot(l.id, { etat: 'verification' });
    const dir = chantiers?.dirDe?.(l.thread_id);
    if (!dir || !existsSync(join(dir, '.git'))) return echec(l, 'vide', 'pas de chantier git pour ce fil');
    const sales = (tryGit(['status', '--porcelain', '--untracked-files=no'], dir) || '').split('\n').filter(Boolean);
    if (sales.length) return echec(l, 'echec', `${sales.length} fichier(s) modifié(s) non commité(s) dans le chantier`);
    const brutN = tryGit(['rev-list', '--count', plageLog(l)]);
    if (brutN === null || !/^\d+$/.test(String(brutN).trim())) return echec(l, 'echec', `vérification impossible : git rev-list ${plageLog(l)} illisible`);
    // Fusion dans le chantier (07/12, lot 12) : elle y fait entrer des commits qui ne sont pas ceux du lot (next d'un autre
    // moment, groupe en test) ; les vérifier ou les livrer avec lui serait faux. Refus net, à refaire depuis next.
    { const b = baseValide(l); const fusions = b ? (tryGit(['rev-list', '--merges', `${b}..${l.branche}`]) || '').split('\n').filter(Boolean) : [];
      if (fusions.length) return echec(l, 'echec', `le chantier contient ${fusions.length} fusion(s) (${fusions.map(x => x.slice(0, 8)).join(', ')}) : il embarquerait des commits qui ne sont pas ceux du lot ; à refaire sur un chantier neuf`); }
    if (l.base && !baseValide(l)) return echec(l, 'echec', 'la branche du chantier ne descend plus de sa base figée');
    const n = Number(String(brutN).trim());
    if (!n) { const fd = ficheDe(l.fiche); if (!l.groupe && ecarteParLeLot(l, fd)) { const x = videDejaCorrige(l, fd); if (x) return x; } return echec(l, 'vide', 'aucun commit dans le chantier'); }
    const fichiers = changes(l);
    const preuveActive = R().preuve_avant_correctif !== false;
    let testsLot = [];
    if (preuveActive) {
      const testsTouches = fichiers.filter(f => RE_FICHIER_TEST.test(f) && existsSync(join(dir, f)));
      const ajoutes = new Set((tryGit(['diff', '--name-only', '--diff-filter=A', plage(l)]) || '').split('\n'));
      const nouveaux = testsTouches.filter(f => ajoutes.has(f));
      testsLot = nouveaux.length ? nouveaux : testsTouches;
      if (!testsLot.length) return echec(l, 'echec', 'aucun test ajouté ou modifié par le lot : il faut une preuve avant correctif');
      const plan = runner?.planFil?.lire(l.thread_id);
      const ids = (plan?.items || []).flatMap(item => item.texte?.match(/^E\d+\b/) || []);
      if (!ids.length) return echec(l, 'echec', 'liste initiale des exigences absente du plan');
      const matrice = verifierMatrice(bilanCodeur(l), tryGit(['diff', '--no-color', '--no-ext-diff', '-U0', plage(l)]),
        testsLot, parseJ(l.audit, {}).remarquesAttendues || [], ids);
      if (matrice.length) return echec(l, 'echec', 'preuves du lot incomplètes : ' + matrice.join(' ; '));
    }
    const { noyau } = separerNoyau(fichiers, [...motifsNoyau(protegeYaml()), ...NOYAU_EN_PLUS]);
    l = majLot(l.id, { fichiers });
    // Noyau touché (03/12) : plus de refus net. Le lot est vérifié jusqu'au bout comme les autres, puis il attend la carte
    // « noyau » de la semaine (livrer() ne le livre qu'avec l'accord de l’utilisateur).
    if (noyau.length) { l = majLot(l.id, { noyau: { ...noyauDe(l), fichiers: noyau } }); journal(`Pilote Évolution : lot ${l.id} touche le noyau (${noyau.join(', ')}) : vérifié comme les autres, puis proposé à l’utilisateur (carte de la semaine)`); }
    // Périmètre strict (#16) : la fiche est la demande. Un élément de liste ou un fichier retiré qu'elle ne vise pas → refus ;
    // les retraits douteux vont à la relecture de l'Auditeur (faitsRelecture).
    { const p = perimetreLot(l);
      if (p?.hors.length) return echec(l, 'echec', `hors périmètre de la fiche : ${p.resume}`); }
    // Tests affaiblis (E3) : test supprimé, assertions retirées, échec toléré ajouté → refus net, raison dans la fiche.
    { const a = affaiblitTests({ diff: tryGit(['diff', '--no-color', '--no-ext-diff', plage(l), '--', 'scripts/test-*.mjs', 'test/', 'config/tests-connus.yaml']) || '',
        supprimes: (tryGit(['diff', '--name-only', '--diff-filter=D', plage(l)]) || '').split('\n').filter(Boolean) });
      if (!a.ok) return echec(l, 'echec', `tests affaiblis : ${a.raison}`); }
    // Tests ciblés + suite du garde.
    assurerModules(dir);
    const tests = readdirSync(join(dir, 'scripts')).filter(f => /^test-[\w-]+\.mjs$/.test(f)).map(f => `scripts/${f}`);
    const lire = t => { try { return readFileSync(join(dir, t), 'utf8'); } catch { return ''; } };
    const plan = testsCibles(fichiers, { tests, lire, max: R().max_tests });
    const res = [];
    // Échecs tolérés lus dans next (la référence), jamais dans le chantier : un lot ne peut pas se tolérer lui-même
    // (fichier du noyau depuis le 01/12, et tout ajout y est déjà refusé par affaiblitTests, E3).
    const connus = testsConnus(tryGit(['show', 'next:config/tests-connus.yaml']) || '');
    // Cache des tests verts (09/12, fiche 006b7053202e) : le 09/12, test-securite.mjs a été rejoué une dizaine de fois par lot
    // (reports, passes de relecture) sur le même code, le verrou lourd tenu à chaque fois. Un test vert sur le MÊME commit du
    // chantier et la MÊME base n'est pas rejoué ; tout nouveau commit, ou une autre base, rejoue tout.
    const empreinteVerte = cleTestsVerts(l, dir);
    for (const t of plan.tous) {
      if (!existsSync(join(dir, t))) { res.push({ test: t, ok: false, sortie: 'absent' }); break; }
      if (dejaVert(empreinteVerte, t)) { res.push({ test: t, ok: true, duree_s: 0, cache: true }); continue; }
      const d0 = maintenant();
      const r = await lancerProc(process.execPath, ['--no-warnings', t], { cwd: dir, delai_s: R().delai_test_s, envPlus: { JACQUARD_INTEGRATION: '1' }, nom: `Pilote Évolution lot ${l.id} : ${t}` });
      if (r.occupe) return reporter(l, `NAS occupé par une autre charge lourde pendant ${t}`);
      const x = { test: t, ok: r.code === 0, duree_s: Math.round((maintenant() - d0) / 1000), fin: r.code === 0 ? '' : finDeSortie(r.sortie) };
      if (x.ok) noterVert(empreinteVerte, t);
      if (!x.ok) x.cas = casEnEchec(r.sortie);
      res.push(x);
      if (x.ok) continue;
      // Rouge : déjà rouge avant le changement (tests-connus.yaml, ou rejoué sur le commit de base du lot) → noté, le lot
      // continue et le test a sa propre fiche ; seul un NOUVEAU rouge fait échouer le lot.
      const pre = connus.includes(t) ? { par: 'tests-connus' } : await rougeSurBase(l, t);
      if (pre?.occupe) return reporter(l, `NAS occupé par une autre charge lourde pendant le rejeu de ${t} sur la base`);
      if (pre) { Object.assign(x, { preexistant: true, par: pre.par, ...(pre.base ? { base: pre.base } : {}) }); ficheRougePreexistant(l, x); continue; }
      break; // nouveau rouge : inutile de continuer
    }
    const preexistants = res.filter(x => x.preexistant).map(x => x.test);
    l = majLot(l.id, { tests: { plan, resultats: res, ...(preexistants.length ? { preexistants } : {}) } });
    const rouge = res.find(x => !x.ok && !x.preexistant);
    if (rouge) return echec(l, 'echec', `test rouge : ${rouge.test}${rouge.cas?.length ? ` — cas en échec : ${rouge.cas.join(' ; ')}` : ''}${rouge.fin ? ` — ${rouge.fin}` : ''}`);
    // Preuve « échoue sans le correctif » (07/12, lot 12 : Codex « deux tests peuvent passer sans atteindre la branche
    // modifiée », deux fois) : les tests ajoutés ou modifiés par le lot sont rejoués sur sa BASE par
    // scripts/tester-avant-correctif.mjs ; ils doivent y échouer. Aucun test du lot, ou un test qui passe déjà sans le
    // correctif → échec, raison dans la fiche (la relecture ne reçoit que des lots prouvés).
    if (preuveActive) {
      for (const test of testsLot) {
        const mesure = res.find(x => x.test === test);
        if (mesure && !mesure.ok) return echec(l, 'echec', 'test de preuve rouge avec le correctif : ' + test);
        if (!mesure) {
          const avec = await lancerProc(process.execPath, ['--no-warnings', test], { cwd: dir, delai_s: R().delai_test_s, envPlus: { JACQUARD_INTEGRATION: '1' }, nom: 'Test avec correctif : ' + test });
          if (avec.occupe) return reporter(l, 'NAS occupé pendant le test avec correctif');
          if (avec.code !== 0) return echec(l, 'echec', 'test de preuve rouge avec le correctif : ' + test);
        }
        const code = tryGit(['show', l.branche + ':' + test]);
        if (code == null || assertionSurSource(code)) return echec(l, 'echec', 'test illisible ou assertion sur le source : ' + test);
      }
      const b = baseValide(l) || tryGit(['merge-base', 'next', l.branche]);
      if (!b) return echec(l, 'echec', 'preuve avant correctif impossible : base du lot introuvable');
      if (!existsSync(join(dir, 'scripts', 'tester-avant-correctif.mjs'))) return echec(l, 'echec', 'preuve avant correctif impossible : scripts/tester-avant-correctif.mjs absent du chantier');
      const clePreuve = `preuve-matrice-v1:${String(b).slice(0, 40)}:${testsLot.join(',')}`;
      const r = dejaVert(empreinteVerte, clePreuve) ? { code: 0, sortie: '(déjà prouvée sur ce commit et cette base : pas rejouée)' } : await lancerProc(process.execPath, ['--no-warnings', 'scripts/tester-avant-correctif.mjs', ...testsLot, '--base', b], { cwd: dir, delai_s: R().delai_test_s, envPlus: { JACQUARD_INTEGRATION: '1' }, nom: `Pilote Évolution lot ${l.id} : preuve avant correctif` });
      if (r.occupe) return reporter(l, 'NAS occupé par une autre charge lourde pendant la preuve avant correctif');
      const preuve = { base: String(b).slice(0, 12), tests: testsLot, code: r.code, ok: r.code === 0, fin: finDeSortie(r.sortie) };
      if (r.code === 0) noterVert(empreinteVerte, clePreuve);
      l = majLot(l.id, { tests: { ...parseJ(l.tests, {}), preuve } });
      if (r.code === 1) return echec(l, 'echec', `le test du lot passe déjà sans le correctif (rejoué sur la base ${preuve.base}) : il ne prouve pas la correction — ${preuve.fin}`);
      if (r.code !== 0) return echec(l, 'echec', `preuve avant correctif impossible (code ${r.code}) — ${preuve.fin}`);
    }
    // Essai de démarrage sur une copie de la base.
    if (R().essai_demarrage) {
      const e = await essai(dir);
      if (e.occupe) return reporter(l, e.erreur);
      l = majLot(l.id, { essai: e });
      if (!e.ok) return echec(l, 'echec', `essai de démarrage : ${e.erreur || 'santé en échec'}`);
    }
    // Interface touchée : banc à la demande (fichier lu par la tâche planifiée de l'hôte, scripts/banc-reel/demandes.sh).
    if (R().banc_interface && fichiers.some(f => /^web\//.test(f))) {
      const db_ = dossierBanc(); const commit = tryGit(['rev-parse', l.branche]);
      if (db_ && commit) {
        const dd = join(db_, 'demandes'); mkdirSync(dd, { recursive: true });
        const sc = scenariosBanc(fichiers); const dem = { lot: l.id, fiche: l.fiche, branche: l.branche, commit, scenarios: sc, scenarios_csv: sc.join(','), demande_le: iso() };
        writeFileSync(join(dd, `lot-${l.id}.json`), JSON.stringify(dem, null, 1));
        return majLot(l.id, { etat: 'banc', banc: { ...dem, statut: 'demande' } });
      }
    }
    return relire(l);
  }
  // NAS occupé par une autre charge lourde (lourd.sh a abandonné) : ce n'est pas un échec du lot. Il repasse « travail »
  // (tâche finie) : le tick suivant (5 min) relance la vérification ; rien n'est compté contre la fiche.
  function reporter(l, raison) {
    journal(`Pilote Évolution : vérification du lot ${l.id} reportée (${uneLigne(raison, 160)})`);
    const x = majLot(l.id, { etat: 'travail', erreur: `reporté : ${uneLigne(raison, 300)}` });
    // Reprise dès que possible (06/12, cadence) : lourd.sh vient d'abandonner après attente_lourd_s ; on se remet dans la file
    // du verrou 30 s plus tard au lieu d'attendre le tick suivant (jusqu'à 5 min) ou le passage suivant.
    if (viaLourd()) { const t = setTimeout(() => { try { tick(); } catch (e) { journal(`Pilote Évolution : reprise du lot ${l.id} (${e.message})`); } }, 30e3); t.unref?.(); }
    return x;
  }
  const RC = () => reglagesRelecture(R().relecture_croisee);
  const croiseeActive = () => !!(R().relecture && RC().actif && appelerMoteur);
  function relire(l) {
    // Relecture croisée (03/12) : relecteurs d'autres moteurs que le codeur, en parallèle, par les fournisseurs du serveur.
    if (croiseeActive()) {
      let a0 = {}; try { a0 = JSON.parse(l.audit || '{}') || {}; } catch {}
      const suite = a0.mode === 'croisee' ? { passe: a0.passe || 1, historique: a0.historique || [], remarquesAttendues: a0.remarquesAttendues || [] } : { passe: 1, historique: [] };
      return majLot(l.id, { etat: 'relecture', audit: { mode: 'croisee', statut: 'a_lancer', ...suite } });
    }
    if (!R().relecture || !lancerAudit) return majLot(l.id, { etat: 'vert', audit: { saute: true } });
    return majLot(l.id, { etat: 'relecture', audit: { statut: 'a_lancer' } });
  }
  // Codeur réel du lot : dernier tour réussi de sa tâche (fournisseur, modèle exact) ; composition = « composition ».
  function codeurDe(l) {
    if (l.compose_de) return { famille: 'composition', selection: 'composition:', modele_exact: 'composition' };
    try {
      const r = db.raw.prepare(`SELECT provider, model, modele_exact FROM runs WHERE task_id = ? AND ok = 1 ORDER BY id DESC LIMIT 1`).get(Number(l.task_id));
      if (r) return { famille: familleDe(r.provider, typesFournisseurs()), selection: `${r.provider}:${r.model || ''}`, modele_exact: `${r.provider}:${r.modele_exact || r.model || ''}` };
    } catch {}
    if (l.moteur) return { famille: familleDe(l.moteur, typesFournisseurs()), selection: l.moteur, modele_exact: l.moteur };
    return { famille: 'claude', selection: 'claude:', modele_exact: 'claude:', suppose: true }; // rôle codeur : Claude par défaut
  }
  const enRelecture = new Set();
  /**
   * Relecture croisée d'un lot (03/12). Relecteurs EN MÊME TEMPS ; tests non concernés (ils restent un par un sous lourd.sh,
   * dans la file du Pilote) : la relecture tourne hors de cette file. Résultat :
   *   vert (deux OK, ou un OK et l'autre indisponible, tracé) → livraison ; à revoir → UNE seconde passe du codeur avec les
   *   remarques fusionnées, puis échec « à voir avec l’utilisateur » ; aucun relecteur joignable → nouvel essai plus tard, puis échec.
   */
  async function relectureCroisee(id) {
    let l = lot(id); if (!actif() || !l || filSuspendu(l.thread_id) || l.etat !== 'relecture' || enRelecture.has(l.id)) return null;
    let a; try { a = JSON.parse(l.audit || '{}') || {}; } catch { a = {}; }
    // « en_cours » sans relecture vivante dans ce processus (redémarrage pendant l'appel) : repris après delai_s (audit du 03/12).
    const perime = a.statut === 'en_cours' && (!a.le || maintenant() - Date.parse(a.le) > RC().delai_s * 1000);
    if (a.mode !== 'croisee' || !(a.statut === 'a_lancer' || perime)) return null;
    if (a.statut === 'a_lancer' && a.reessai_apres && maintenant() < Date.parse(a.reessai_apres)) return null;
    if (perime) journal(`Pilote Évolution : relecture croisée du lot ${l.id} restée « en cours » depuis ${a.le || '?'} (redémarrage ?) : relancée`);
    enRelecture.add(l.id);
    try {
      const rc = RC();
      l = majLot(l.id, { audit: { ...a, statut: 'en_cours', le: iso() } });
      // Diff illisible (git en échec) ou vide : rien à relire, donc JAMAIS vert sans relecteur (audit du 03/12).
      const diff = tryGit(['diff', '--no-color', '--no-ext-diff', plage(l)]);
      if (diff == null || !diff.trim()) return echec(l, 'echec', `relecture croisée : diff illisible ou vide (${diff == null ? 'git diff en échec' : 'aucune ligne'}) — lot non relu, pas livré`, { audit: { ...a, statut: 'fini', verdict: null, decision: 'diff_illisible' } });
      const fichiers = (() => { try { return JSON.parse(l.fichiers || '[]'); } catch { return []; } })();
      const { noyau } = separerNoyau(fichiers, [...motifsNoyau(protegeYaml()), ...NOYAU_EN_PLUS]);
      const taille = classerLot({ fichiers, lignes: lignesDiff(diff), noyau, reglages: rc });
      const codeur = codeurDe(l);
      let q = {}; try { q = quotaEvo(true) || {}; } catch {}
      const disponibles = fournisseursActifs();
      const choix = choisirRelecteurs({ codeur: disponibles ? (codeur.modele_exact || codeur.selection) : codeur.selection, taille: taille.taille, quotaDepasse: !!q.depasse, reglages: rc, types: typesFournisseurs(), fournisseursActifs: disponibles,
        admissible: sel => !moteursDuRole || moteursDuRole('verification', [sel], false).length > 0 });
      if (choix.mode === 'reduit') journal(`Pilote Évolution : relecture du lot ${l.id} en mode réduit (part de quota d'Évolution dépassée) : ${choix.relecteurs.join(', ')}`);
      if (choix.mode === 'meme_famille') journal(`Pilote Évolution : lot ${l.id}, ${choix.raisons[0]} (${choix.relecteurs.join(', ')})`);
      const f = retours?.lireFiche?.(l.fiche) || (autoAm.fiches?.() || []).find(x => x.id === l.fiche) || { id: l.fiche, titre: l.titre };
      // Exigences cochées par le codeur (08/12) : une exigence NON FAIT sans raison acceptable renvoie le lot au codeur
      // avant la relecture (qui ne paie pas pour un lot incomplet), dans la limite des secondes passes.
      const bilan = bilanCodeur(l);
      const exig = lireExigences(bilan), manquantes = exigencesManquantes(exig);
      a.exigences = { n: exig.length, faites: exig.filter(e => e.etat === 'fait').length, manquantes: manquantes.map(e => e.id) };
      if (manquantes.length && (a.passe || 1) <= rc.secondes_passes && l.task_id) {
        journal(`Pilote Évolution : lot ${l.id}, exigence(s) ${manquantes.map(e => e.id).join(', ')} NON FAIT d'après le bilan du codeur → seconde passe avant la relecture`);
        return secondePasse(l, { ...a, mode: 'croisee', statut: 'fini', passe: a.passe || 1, verdict: 'a_revoir', decision: 'exigences' },
          { fusion: manquantes.map(e => ({ texte: `${e.id} NON FAIT : ${e.texte || 'sans raison'} — fais-la ou prouve qu'elle est déjà faite ou fausse`, moteurs: ['bilan du codeur'], classe: 'bloquante', commune: true, variantes: [] })),
            decision: { raison: `exigence(s) ${manquantes.map(e => e.id).join(', ')} non faite(s) d'après ton propre bilan` } });
      }
      const r = await relireLot({ relecteurs: choix.relecteurs, secours: choix.secours, effort: choix.effort, diff, reglages: rc, codeur: codeur.selection,
        fiche: { id: l.fiche, titre: f.titre || l.titre, constat: f.constat, proposition: f.proposition, suiviRemarques: (a.remarquesAttendues || []).map((texte, i) => ({ texte, preuve: bilan.split('\n').find(ligne => ligne.startsWith(`R${i + 1} :`)) || '' })), exigences: exig.length ? exig.map(e => `${e.id} : ${e.etat === 'fait' ? 'FAIT' : e.etat === 'non_fait' ? 'NON FAIT' : 'ÉCARTÉE'} — ${e.texte}`).join('\n') : '' },
        appeler: o => actif() && !filSuspendu(l.thread_id)
          ? appelerMoteur({ ...o, run: { thread_id: l.thread_id, project_id: PROJET, kind: 'relecture_croisee' } })
          : { ok: false, avantAppel: true, raison: 'relecture en pause' } });
      if (lot(id)?.etat !== 'relecture') return null;
      if (r.decision.etat === 'indisponible' && (!actif() || filSuspendu(l.thread_id))) {
        return majLot(id, { audit: { ...a, statut: 'a_lancer' } });
      }
      const ret = retenuesParMoteur(r.fusion);
      const relecteurs = r.resultats.map(x => ({ moteur: x.moteur, statut: x.statut, raison: x.raison || null, modele_exact: x.modele_exact || null, preuve_modele: x.preuve_modele || null, debut: x.debut, fin: x.fin, remarques: x.remarques.slice(0, 20), retenues: (ret[x.moteur] || []).length }));
      const passe = a.passe || 1;
      const base = { ...a, mode: 'croisee', statut: 'fini', passe, codeur, taille, choix: { mode: choix.mode, relecteurs: choix.relecteurs, effort: choix.effort, raisons: choix.raisons }, diff: r.diff,
        relecteurs, fusion: r.fusion, decision: r.decision.etat, ...(r.arbitrage ? { arbitrage: r.arbitrage } : {}), indisponibles: r.decision.indisponibles, ...(r.decision.trace ? { trace: r.decision.trace } : {}), reessai_apres: null,
        historique: [...(a.historique || []), { passe, decision: r.decision.etat, relecteurs: relecteurs.map(x => `${x.modele_exact || x.moteur} ${x.statut}`), le: iso() }].slice(-6) };
      if (r.decision.etat !== 'indisponible') {
        const contrib = relecteurs.map(x => ({ moteur: x.moteur, modele_exact: x.modele_exact, statut: x.statut, remarques: x.retenues }));
        let c0 = {}; try { c0 = JSON.parse(l.contributions || '{}') || {}; } catch {}
        majLot(l.id, { contributions: { ...c0, relecture: [...(c0.relecture || []), ...relecteurs.map(x => ({ passe, moteur: x.moteur, modele_exact: x.modele_exact, statut: x.statut, remarques_retenues: ret[x.moteur] || [] }))] } });
        try { enregistrerContributions(classement, { tache: 'relecture', thread_id: l.thread_id, project_id: PROJET, contributions: contrib }); } catch (e) { journal(`Pilote Évolution : classement non nourri (${e.message})`); }
      }
      // Extensions (08/12) : remarques non bloquantes → UNE fiche à part par fiche d'origine (dédoublonnée par signal), jamais un refus.
      if (r.decision.etat !== 'indisponible') {
        const fx = ficheExtensions({ fusion: r.fusion, lot: l.id, fiche: { id: l.fiche, titre: f.titre || l.titre } });
        if (fx) { try { const x = autoAm.evolution?.({ titre: fx.titre, constat: fx.constat, proposition: fx.proposition, gravite: fx.gravite, signal: fx.signal, origine: 'serveur', prevenirFil: false }); base.extensions = { n: fx.extensions, fiche: x?.fiche || x?.id || null, en_file: !!x?.en_file }; journal(`Pilote Évolution : lot ${l.id}, ${fx.extensions} remarque(s) d'extension mises en fiche à part (${x?.fiche || (x?.en_file ? 'en file' : '?')}), elles ne bloquent pas le lot`); } catch (e) { journal(`Pilote Évolution : extensions du lot ${l.id} non mises en fiche (${e.message})`); } }
      }
      if (r.decision.etat === 'vert') {
        const okCodex = relecteurs.find(x => x.statut === 'ok' && /^codex:/.test(x.modele_exact || x.moteur));
        const reel = (okCodex || relecteurs.find(x => x.statut === 'ok'))?.modele_exact || null;
        if (r.decision.trace) { journal(`Pilote Évolution : lot ${l.id} ${r.decision.trace}`); try { runner?.logActivity?.({ project_id: PROJET, thread_id: l.thread_id, agent: 'jacquard', niveau: 'alerte', texte: `Relecture croisée du lot ${l.id} : ${r.decision.trace}` }); } catch {} }
        const x = majLot(l.id, { etat: 'vert', audit: { ...base, verdict: 'ok', modele_reel: reel } });
        enFile(() => livrer(lot(l.id))).catch(e => journal(`Pilote Évolution : livraison du lot ${l.id} (${e.message})`));
        return x;
      }
      if (r.decision.etat === 'indisponible') {
        const depuis = a.indispo_depuis || iso();
        // Verdict illisible : au plus relances_illisible nouveaux essais, puis échec clair (pas des relances pendant 6 h).
        const illisibles = (a.illisibles || 0) + (r.resultats.some(x => x.illisible) ? 1 : 0);
        if (illisibles > (Number(rc.relances_illisible) || 0)) return echec(l, 'echec', `relecture croisée : verdict illisible après ${illisibles} essai(s) (${uneLigne(r.decision.raison, 200)})`, { audit: { ...base, verdict: null, illisibles } }, { aVoir: true });
        if (maintenant() - Date.parse(depuis) > rc.attente_indisponible_h * 3600e3) return echec(l, 'echec', `relecture croisée impossible depuis ${rc.attente_indisponible_h} h : ${r.decision.raison}`, { audit: { ...base, verdict: null } }, { aVoir: true });
        journal(`Pilote Évolution : relecture du lot ${l.id} reportée, aucun relecteur joignable (${uneLigne(r.decision.raison, 160)})`);
        return majLot(l.id, { audit: { ...base, statut: 'a_lancer', indispo_depuis: depuis, illisibles, reessai_apres: iso(maintenant() + rc.reessai_min * 60e3) } });
      }
      // À revoir.
      if (passe <= rc.secondes_passes && l.task_id) return secondePasse(l, { ...base, verdict: 'a_revoir' }, r);
      return echec(l, 'echec', `relecture croisée : à revoir après ${passe} passe(s) — ${uneLigne(r.decision.raison, 300)}`, { audit: { ...base, verdict: 'a_revoir' } }, { aVoir: true });
    } catch (e) {
      journal(`Pilote Évolution : relecture croisée du lot ${id} impossible (${e.message})`);
      return majLot(id, { audit: { ...a, statut: 'a_lancer', erreur: uneLigne(e.message, 200), reessai_apres: iso(maintenant() + RC().reessai_min * 60e3) } });
    } finally { enRelecture.delete(id); }
  }
  function bilanCodeur(l) {
    try {
      const l2 = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 12`).all(l.thread_id).map(m => String(m.content || ''));
      return l2.find(t => /^\s*(?:[-*•]\s*)?\**E\d{1,2}\**\s*[:.)–—-]/m.test(t)) || '';
    } catch { return ''; }
  }
  function secondePasse(l, audit, r) {
    const passe = (audit.passe || 1) + 1;
    const consigne = consigneSecondePasse({ fusion: r.fusion, decision: r.decision, passe, lot: l.id, fiche: l.fiche });
    if (!actif() || filSuspendu(l.thread_id)) return majLot(l.id, { audit: { ...audit, statut: 'seconde_passe_en_attente', fusion: r.fusion, raison_reprise: r.decision.raison } });
    const t = db.createTask({ project_id: PROJET, thread_id: l.thread_id, titre: `Évolution (seconde passe) : ${uneLigne(l.titre, 90)}`.slice(0, 120), consigne, origine: `pilote-evolution:${l.fiche}:passe-${passe}`, role: R().role, max_essais: R().max_essais });
    const x = majLot(l.id, { etat: 'travail', task_id: t.id, audit: { ...audit, statut: 'seconde_passe', passe, remarquesAttendues: r.fusion.filter(x => x.classe !== 'extension').map(x => x.texte) } });
    journal(`Pilote Évolution : lot ${l.id} à revoir par la relecture croisée → seconde passe du codeur (tâche #${t.id}, ${r.fusion.length} remarque(s) fusionnée(s))`);
    try { db.addMessage({ thread_id: l.thread_id, role: 'evenement', author: 'jacquard', content: `🔁 Relecture croisée : à revoir — seconde passe demandée (${r.fusion.length} remarque(s)).` }); } catch {}
    emit({ type: 'task', task: t });
    try { Promise.resolve(runner?.runTask?.(t.id, l.moteur ? { sel: l.moteur } : undefined)).catch(e => journal(`Pilote Évolution #${t.id} : ${e.message}`)); } catch {}
    return x;
  }
  async function lancerRelecture(l) {
    l = l && lot(l.id);
    if (!actif() || l?.etat !== 'relecture' || filSuspendu(l.thread_id)) return null;
    let a; try { a = JSON.parse(l.audit || '{}'); } catch { a = {}; }
    if (a.statut === 'seconde_passe_en_attente') return secondePasse(l, a, { fusion: a.fusion, decision: { raison: a.raison_reprise } });
    if (a.mode === 'croisee') { relectureCroisee(l.id).catch(e => journal(`Pilote Évolution : ${e.message}`)); return l; } // hors de la file des tests
    if (a.statut !== 'a_lancer') return null;
    const fichiers = JSON.parse(l.fichiers || '[]');
    const nyau = noyauDe(l).fichiers || [];
    try {
      const r = await lancerAudit({ sujet: SUJET_RELECTURE, origine: `pilote-evolution:lot-${l.id}`, consigne_en_plus: [
        `Relecture du chantier Évolution du lot ${l.id} (fiche ${l.fiche} : « ${l.titre} »), branche ${l.branche}, AVANT sa livraison dans next.`,
        `Le diff complet, les tests passés et l'essai de démarrage sont dans le fichier de faits. Fichiers : ${fichiers.join(', ')}.`,
        `Vérifie : la correction répond à la fiche ET seulement à elle (périmètre strict : rien de modifié ou retiré hors du sujet de la fiche, voir « Périmètre » dans les faits) ; pas de régression évidente ; aucun assouplissement de sécurité ni action vers l'extérieur ; aucun secret ni donnée personnelle ; test présent et pertinent.`,
        `Ne dépose rien dans « En attente de toi » et ne demande rien à l’utilisateur : ton verdict suffit (un lot « à revoir » retourne dans la boîte d'Évolution).`,
        ...(nyau.length ? [`Ce lot touche le NOYAU (${nyau.join(', ')}) : il sera proposé à l’utilisateur (carte de la semaine), jamais livré sans son accord. Ajoute avant le verdict deux lignes exactes : « RÉSUMÉ : <ce qui change et pourquoi, en une phrase claire pour l’utilisateur> » et « ASSOUPLIT LE GARDE : oui|non — <raison> » (oui dès qu'une règle, une protection ou un refus est retiré ou affaibli).`] : []),
        `Termine ton rapport par UNE ligne exacte : « VERDICT : OK » ou « VERDICT : À REVOIR — <raison en une phrase> ».`].join('\n') });
      return majLot(l.id, { audit_task: r?.task_id || null, audit: { statut: 'lance', task_id: r?.task_id || null, rapport: r?.rapport || null, modele: r?.modele || null, ...(r?.repli ? { repli: r.ecartes } : {}), le: iso() } });
    } catch (e) {
      if (/déjà en cours/.test(e.message)) return null; // un autre audit tourne : on réessaie au prochain passage
      return majLot(l.id, { etat: 'vert', audit: { statut: 'indisponible', erreur: uneLigne(e.message, 200) } });
    }
  }
  /** Faits pour l'Auditeur (sujet relecture-chantier) : lot en relecture, diff, tests. */
  function faitsRelecture() {
    const l = db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat = 'relecture' ORDER BY id LIMIT 1`).get();
    if (!l) return { 'Lot à relire': 'aucun' };
    const diff = tryGit(['diff', plage(l)]) || '';
    let t = {}; try { t = JSON.parse(l.tests || '{}'); } catch {}
    return {
      'Lot à relire': [`lot ${l.id}, fiche ${l.fiche} : ${l.titre}`, `branche ${l.branche}`, `chantier : ${chantiers?.dirDe?.(l.thread_id) || '?'}`],
      'Commits du chantier': (tryGit(['log', '--no-merges', '--format=%h %s', plageLog(l)]) || '').split('\n').filter(Boolean),
      'Tests passés par Jacquard': (t.resultats || []).map(x => `${x.ok ? 'vert' : 'ROUGE'} ${x.test} (${x.duree_s ?? '?'} s)`),
      'Essai de démarrage': l.essai || 'non fait',
      'Banc': l.banc || 'interface non touchée',
      // Périmètre strict (#16) : retraits que la fiche ne nomme pas (à juger : « À REVOIR » s'ils sortent du sujet).
      'Périmètre (retraits que la fiche ne nomme pas)': (() => { const p = perimetreLot(l); return p?.douteux?.length ? p.douteux.map(h => `${h.fichier} : ${h.elements.length ? h.elements.join(', ') : h.raison}`) : 'rien à signaler'; })(),
      'Diff (tronqué à 30 000 caractères)': '```diff\n' + diff.slice(0, 30000) + (diff.length > 30000 ? '\n… (tronqué)' : '') + '\n```',
    };
  }
  // Modèle RÉELLEMENT utilisé par la tâche de relecture (03/12) : dernier tour réussi de la tâche dans runs (fournisseur:modèle).
  function modeleReel(taskId) {
    try {
      const r = db.raw.prepare(`SELECT provider, model FROM runs WHERE task_id = ? AND ok = 1 ORDER BY (kind = 'tache') DESC, id DESC LIMIT 1`).get(Number(taskId));
      return r ? `${r.provider}:${r.model || ''}` : null;
    } catch { return null; }
  }
  function lireVerdict(l) {
    let a; try { a = JSON.parse(l.audit || '{}'); } catch { a = {}; }
    const tsk = l.audit_task ? db.getTask(l.audit_task) : null;
    if (!tsk || !['fait', 'bloque', 'alerte', 'annule'].includes(tsk.etat)) {
      if (a.le && maintenant() - Date.parse(a.le) > R().relecture_attente_h * 3600e3) return echec(l, 'echec', 'relecture de l’Auditeur sans réponse dans les délais');
      return null;
    }
    let texte = ''; try { texte = a.rapport ? readFileSync(a.rapport, 'utf8') : ''; } catch {}
    if (!texte) { const m = db.listMessages(tsk.thread_id).filter(x => x.role === 'assistant' && x.author !== 'verificateur').at(-1); texte = m?.content || ''; }
    const v = verdictRelecture(texte);
    const reel = modeleReel(tsk.id);
    if (!v.ok) return echec(l, 'echec', `relecture : ${v.raison}`, { audit: { ...a, statut: 'fini', verdict: v.verdict || null, modele_reel: reel } });
    // Relecture pas faite par Codex (repli Sonnet, auto, modèle inconnu) : tracée ; le lot peut être livré dans next, mais
    // ne compte pas comme feu vert pour la mise en service seule (lotNonVert exige codex:, 03/12) → « ok next ».
    if (a.repli || !/^codex:/.test(reel || '')) {
      journal(`Pilote Évolution : relecture du lot ${l.id} faite par ${reel || 'un modèle inconnu'}${a.repli ? ` (repli : ${(a.repli || []).join?.(', ') || a.repli})` : ''}, pas par Codex : pas de mise en service seule pour ce lot`);
      try { runner?.logActivity?.({ project_id: PROJET, thread_id: l.thread_id, agent: 'jacquard', niveau: 'alerte', texte: `Relecture du lot ${l.id} : modèle réel ${reel || 'inconnu'} (pas Codex) → mise en service sur « ok next » seulement` }); } catch {}
    }
    return majLot(l.id, { etat: 'vert', audit: { ...a, statut: 'fini', verdict: 'ok', modele_reel: reel, ...(noyauDe(l).fichiers?.length ? { texte: String(texte).slice(-4000) } : {}) } });
  }
  function lireBanc(l) {
    let b; try { b = JSON.parse(l.banc || '{}'); } catch { b = {}; }
    const d = dossierBanc(); const f = d && join(d, 'demandes', `lot-${l.id}.resultat.json`);
    let r = null; try { r = f && existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch {}
    if (!r) {
      if (b.demande_le && maintenant() - Date.parse(b.demande_le) > R().banc_attente_h * 3600e3) return relire(majLot(l.id, { banc: { ...b, statut: 'non_passe', note: 'tâche du banc à la demande absente sur l’hôte (voir docs/transition-jacquard-evolution.md)' } }));
      return null;
    }
    const scen = r.rapport?.scenarios || [];
    if (!scen.length) return echec(l, 'echec', `banc : ${uneLigne(r.erreur || 'aucun scénario joué', 200)}`, { banc: { ...b, statut: 'ko' } });
    const ko = scen.filter(s => s.ok === false);
    const captures = scen.flatMap(s => (s.captures || []).map(c => `${r.dossier || ''}/captures/${c}`)).slice(0, 30);
    if (ko.length) { try { retours?.depuisRapportBanc?.(r.rapport, { branche: l.branche, origine: 'à la demande' }); } catch {} return echec(l, 'echec', `banc : ${ko.map(s => s.id).join(', ')} en échec`, { banc: { ...b, statut: 'ko', ko: ko.map(s => s.id), captures } }); }
    return relire(majLot(l.id, { banc: { ...b, statut: 'ok', scenarios: scen.map(s => s.id), captures } }));
  }
  // ------------------------------------------------------------------ Codage concurrent : garder, composer (03/12)
  const parseJ = (x, d = null) => { try { return x ? JSON.parse(x) : d; } catch { return d; } };
  /**
   * Le lot l (d'un groupe de chantiers concurrents) peut-il être livré maintenant ? Attend que tous les chantiers du groupe
   * aient fini ; puis : un seul vert → lui ; plusieurs verts → plan de composition fichier par fichier (meilleures parties
   * de chaque IA) dans un 3e chantier, qui repasse les tests (un par un, sous lourd.sh) et la relecture croisée ; si toutes
   * les parties viennent du même chantier (ou composition coupée) → le meilleur (tests verts, plus petit diff, relecture OK).
   */
  function resoudreGroupe(l) {
    if (!l.groupe || l.compose_de) return true;
    const cle = `groupe:${l.groupe}`, g = etatLire(cle);
    if (g?.garde) return g.garde === l.id;
    if (g?.compose) return false;
    const lots = db.raw.prepare(`SELECT * FROM evolution_lots WHERE groupe = ? AND compose_de IS NULL ORDER BY id`).all(l.groupe);
    if (lots.some(x => ['travail', 'verification', 'banc', 'relecture'].includes(x.etat))) return false; // un concurrent travaille encore
    const verts = lots.filter(x => x.etat === 'vert');
    const cands = verts.map(x => { const d = tryGit(['diff', '--no-color', '--no-ext-diff', plage(x)]) || ''; const a = parseJ(x.audit, {}); const t = parseJ(x.tests, {});
      return { lot: x.id, moteur: x.moteur || codeurDe(x).selection, modele_exact: codeurDe(x).modele_exact, fichiers: lignesParFichier(d), lignes: lignesDiff(d), tests_ok: !!t?.resultats?.length && t.resultats.every(y => y.ok), relecture_ok: a?.verdict === 'ok', remarques: a?.fusion || [] }; });
    const meilleur = choisirMeilleurChantier(cands);
    const plan = planComposition(cands);
    const abandonner = (ids, note) => { for (const i of ids) majLot(i, { etat: 'abandonne', erreur: note }); };
    // Aucune version gardable (tests verts + relecture OK) : les autres abandonnées, ce lot en échec, fiche rouverte (audit 03/12).
    const sansGarde = () => {
      abandonner(verts.filter(x => x.id !== l.id).map(x => x.id), 'codage concurrent : aucune version gardée (tests verts + relecture OK)');
      etatEcrire(cle, { garde: null, aucun: true, ordre: meilleur.ordre, le: iso() });
      echec(lot(l.id), 'echec', 'codage concurrent : aucune version ne passe tests verts + relecture OK');
      return false;
    };
    const noter = (gardeId, parties) => {
      const par = {}; for (const p of parties) (par[p.moteur] = par[p.moteur] || []).push(p.fichier);
      const code = cands.map(c => ({ lot: c.lot, moteur: c.moteur, modele_exact: c.modele_exact, parties_gardees: par[c.moteur] || [] }));
      try { const x = lot(gardeId); const c0 = parseJ(x?.contributions, {}) || {}; majLot(gardeId, { contributions: { ...c0, code } }); } catch {}
      try { enregistrerContributions(classement, { tache: 'code', project_id: PROJET, thread_id: lot(gardeId)?.thread_id, contributions: code.map(c => ({ moteur: c.moteur, modele_exact: c.modele_exact, parties: c.parties_gardees.length })) }); } catch {}
    };
    if (verts.length <= 1 || plan.unique || !reglagesConcurrent(R().codage_concurrent).composition) {
      const garde = verts.length === 1 ? verts[0].id : (plan.unique ?? meilleur.garde);
      if (!garde) return sansGarde();
      etatEcrire(cle, { garde, plan: verts.length > 1 ? plan : null, ordre: meilleur.ordre, le: iso() });
      if (garde) { abandonner(verts.filter(x => x.id !== garde).map(x => x.id), `codage concurrent : version du lot ${garde} gardée`); noter(garde, plan.parties.filter(p => p.lot === garde).length ? plan.parties.filter(p => p.lot === garde) : Object.keys(cands.find(c => c.lot === garde)?.fichiers || {}).map(f => ({ fichier: f, lot: garde, moteur: cands.find(c => c.lot === garde)?.moteur }))); }
      journal(`Pilote Évolution : groupe ${l.groupe} — lot ${garde ?? 'aucun'} gardé`);
      return garde === l.id;
    }
    const l3 = composer(l.groupe, verts, plan);
    if (!l3 && !meilleur.garde) return sansGarde();
    if (!l3) { etatEcrire(cle, { garde: meilleur.garde, plan, le: iso(), composition: 'impossible' }); abandonner(verts.filter(x => x.id !== meilleur.garde).map(x => x.id), `codage concurrent : version du lot ${meilleur.garde} gardée`); return meilleur.garde === l.id; }
    etatEcrire(cle, { compose: l3.id, repli: meilleur.garde, plan, le: iso() });
    for (const x of verts) majLot(x.id, { etat: 'en_reserve', erreur: `codage concurrent : composition en cours dans le lot ${l3.id}` });
    const c0 = { code: cands.map(c => ({ lot: c.lot, moteur: c.moteur, modele_exact: c.modele_exact, parties_gardees: plan.parties.filter(p => p.lot === c.lot).map(p => p.fichier) })) };
    majLot(l3.id, { contributions: c0 });
    enVerification.add(l3.id); // en attente dans la file : pas une vérification orpheline pour le tick
    enFile(() => verifier(lot(l3.id)).then(suiteVerif)).catch(e => journal(`Pilote Évolution : composition ${l3.id} (${e.message})`));
    return false;
  }
  /** 3e chantier : appliquer les changements retenus sur sa base figée, puis les commiter ensemble. */
  function composer(groupe, verts, plan) {
    const src = verts[0];
    let th, dir, base;
    try { th = db.createThread({ project_id: PROJET, title: `Évolution · composition · ${uneLigne(src.titre, 50)}`.slice(0, 70), kind: 'tache' }); const chantier = chantiers?.assurer?.(th.id, { fige: true }); dir = chantier?.dir; base = chantier?.base || null; } catch (e) { journal(`Pilote Évolution : composition impossible (${e.message})`); return null; }
    if (!dir) return null;
    const parLot = new Map(verts.map(x => [x.id, x]));
    try {
      for (const p of plan.parties) {
        const source = parLot.get(p.lot);
        if (!source?.branche) throw new Error(`branche du lot ${p.lot} introuvable`);
        const options = { cwd: dir, env, windowsHide: true, timeout: 120000 };
        const diff = execFileSync('git', ['--literal-pathspecs', 'diff', '--binary', '--no-renames',
          '--no-color', '--no-ext-diff', '--no-textconv', plage(source), '--', p.fichier], options);
        if (!diff.length) throw new Error(`correctif du lot ${p.lot} absent pour ${p.fichier}`);
        execFileSync('git', ['apply', '--3way', '--index', '-'], { ...options, input: diff, stdio: ['pipe', 'pipe', 'pipe'] });
      }
      const msg = [`Évolution : composition des chantiers concurrents (fiche ${src.fiche})`, '', ...plan.parties.map(p => `- ${p.fichier} ← lot ${p.lot} (${p.moteur}) : ${p.raison}`)].join('\n');
      git(['commit', '-q', '-m', msg], dir);
    } catch (e) { journal(`Pilote Évolution : composition du groupe ${groupe} impossible (${uneLigne(e.message, 160)})`); return null; }
    const id = Number(db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, task_id, etat, branche, groupe, moteur, compose_de, base, cree_le, maj_le) VALUES (?, ?, ?, NULL, 'verification', ?, ?, 'composition:', ?, ?, ?, ?)`)
      .run(src.fiche, `${src.titre} (composition)`.slice(0, 140), th.id, brancheDe(th.id), groupe, JSON.stringify(verts.map(x => x.id)), base, iso(), iso()).lastInsertRowid);
    journal(`Pilote Évolution : groupe ${groupe} composé dans le lot ${id} (${plan.parties.map(p => `${p.fichier} ← ${p.moteur}`).join(', ')})`);
    emit({ type: 'thread', thread: th });
    return lot(id);
  }
  async function livrer(l) {
    // Idempotent (audit du 03/12) : seul un lot « vert » se livre ; un lot déjà « livre » (ou autre) n'est jamais repris,
    // ni écrasé en « vide » par un second appel en file.
    l = lot(l?.id); if (!l || l.etat !== 'vert') return null;
    if (filSuspendu(l.thread_id)) return l;
    // Lot noyau sans accord de l’utilisateur : préparé (résumé, « assouplit le garde »), il attend la carte de la semaine.
    const nk = noyauDe(l);
    if (nk.fichiers?.length && !nk.accord) return preparerProposition(l);
    if (!actif() && !nk.accord) return null; // boucle coupée : rien n'est livré (sauf un lot noyau accepté par l’utilisateur)
    if (l.groupe && !resoudreGroupe(l)) return null; // codage concurrent : un autre chantier, ou la composition, passe
    // Commit figé (audit du 03/12) : l'accord vaut pour le commit montré sur la carte, pas pour la pointe actuelle.
    if (nk.accord) {
      const pointe = tryGit(['rev-parse', l.branche]);
      if (!nk.commit || !pointe || pointe !== nk.commit) return reverifier(l, `la branche a changé depuis la carte (${String(nk.commit || '?').slice(0, 8)} → ${String(pointe || '?').slice(0, 8)})`);
    }
    const base = baseValide(l);
    if (l.base && !base) return echec(l, 'echec', 'la branche du chantier ne descend plus de sa base figée');
    if (nk.accord && base && tryGit(['merge-base', '--is-ancestor', base, 'next']) === null)
      return echec(l, 'echec', 'la base du commit accepté n’est plus dans next : nouvel accord nécessaire après recalage');
    // Lots d'autres fils dans la file next (07/12) : ils ne prennent plus les places du Pilote, mais un VRAI conflit (mêmes
    // fichiers) garde ce lot « vert » sans le livrer ; il occupe alors une place du Pilote et repasse au tick suivant.
    { const c = conflitFile(l); if (c) {
      const raison = `attend : mêmes fichiers que le lot ${c.lot.id} de la file next (${c.lot.branche}) — ${c.fichiers.slice(0, 5).join(', ')}`;
      if (l.erreur !== raison) { majLot(l.id, { erreur: raison }); journal(`Pilote Évolution : lot ${l.id} pas livré, ${raison}`); }
      return lot(l.id);
    } }
    const attendreIntegration = () => {
      const courant = lot(l.id);
      if (courant?.etat !== 'vert') return 'le lot a changé d’état';
      if (!actif() && !noyauDe(courant).accord) return 'Pilote Évolution en pause';
      if (filSuspendu(courant.thread_id)) return 'fil du lot arrêté ou en pause';
      return attenteLivraison(courant.thread_id);
    };
    const attente = attendreIntegration();
    const r = attente ? { reporte: true, erreur: attente } : await chantiers.livrer(l.thread_id, {
      note: `Évolution, fiche ${l.fiche} : ${uneLigne(l.titre, 120)}`,
      attendreIntegration, ...(nk.accord ? { commit: nk.commit } : { base, verifierRecalage: relancerTests }),
    });
    if (r.reporte) {
      if (lot(l.id)?.etat !== 'vert') return lot(l.id);
      const erreur = `intégration reportée : ${r.erreur}`;
      if (l.erreur !== erreur) { journal(`Pilote Évolution : lot ${l.id} — ${erreur}`); return majLot(l.id, { erreur }); }
      return l;
    }
    if (!r.ok && r.recalage) return relancerSurNouvelleBase(l, r);
    if (nk.accord && r.bouge) return reverifier(l, r.erreur || 'la branche a changé au moment de la livraison');
    if (!r.ok) return echec(l, 'echec', `livraison dans next : ${r.erreur || 'refusée'}`, { livraison: r });
    if (r.rien) return echec(l, 'vide', 'rien à livrer', { livraison: r });
    const commit = r.next_apres && (tryGit(['rev-parse', '--verify', `${r.next_apres}^{commit}`]) || r.next_apres);
    try { integ?.connu?.(commit); } catch {} // sa propre livraison n'est pas une intégration (07/12)
    suivre(l.fiche, { statut: 'fait', commit, thread_id: l.thread_id });
    annoterFiche(l.fiche, { etat: 'livre', commit: String(commit).slice(0, 12), le: iso() });
    if (r.recalage) journal(`Pilote Évolution : lot ${l.id} recalé de ${r.recalage.de} à ${r.recalage.a}`);
    const x = majLot(l.id, { etat: 'livre', erreur: null, livraison: { ...r, commit } });
    entrerDansFile(x); // file next : seulement maintenant que le lot est dans next (audit du 03/12)
    if (l.compose_de) for (const i of parseJ(l.compose_de, [])) majLot(i, { etat: 'abandonne', erreur: `codage concurrent : parties reprises dans la composition (lot ${l.id})` });
    if (l.compose_de) { try { const c = parseJ(lot(l.id).contributions, {}); enregistrerContributions(classement, { tache: 'code', project_id: PROJET, thread_id: l.thread_id, contributions: (c.code || []).map(y => ({ moteur: y.moteur, modele_exact: y.modele_exact, parties: (y.parties_gardees || []).length })) }); } catch {} }
    journal(`Pilote Évolution : lot ${l.id} livré dans next (${r.next_avant} → ${r.next_apres}), fiche ${l.fiche} faite`);
    emit({ type: 'version', partie: 'next' });
    try { proposerMiseEnService(); } catch (e) { journal(`Pilote Évolution : résumé non posté (${e.message})`); }
    if (nk.accord) {
      // Chemin habituel du noyau : next contient maintenant la partie noyau ; elle part avec « ok next » écrit par l’utilisateur
      // (deployer_next, accord-deploiement.mjs) et l'application noyau côté hôte — jamais par une mise en service seule.
      etatEcrire('noyau_dans_next', { next: String(commit).slice(0, 12), lots: [...new Set([...(etatLire('noyau_dans_next')?.lots || []), l.id])], le: iso() });
      try { const t = filMiseEnService(); const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: `🔧 Noyau accepté par l’utilisateur (${nk.accord.demande ? `Q${nk.accord.demande}, ` : ''}« ${uneLigne(nk.accord.reponse, 80)} ») : lot ${l.id} livré dans next (${String(commit).slice(0, 8)}, commit accepté ${String(nk.commit).slice(0, 8)}). **Prêt à fusionner côté hôte** : la partie noyau part avec ton « ok next » (deployer_next), jamais seule.`, meta: { evolution_noyau: { lot: l.id, next: commit, commit_accepte: nk.commit } } }); emit({ type: 'message', thread_id: t.id, project_id: PROJET, message: m }); } catch {}
    }
    return x;
  }

  // ------------------------------------------------------------------ Recalage après une mise en service (03/12)
  /** Tests ciblés d'une branche recalée (server/recalage-file.mjs) : même plan et même chemin (lourd.sh) que verifier. */
  async function relancerTests({ dir, base = 'master', branche }) {
    if (!dir || !existsSync(join(dir, 'scripts'))) return { ok: false, erreur: 'dossier sans scripts/', resultats: [] };
    assurerModules(dir);
    const fichiers = (tryGit(['diff', '--name-only', `${base}...${branche}`], dir) || '').split('\n').filter(Boolean);
    const tests = readdirSync(join(dir, 'scripts')).filter(f => /^test-[\w-]+\.mjs$/.test(f)).map(f => `scripts/${f}`);
    const lire = t => { try { return readFileSync(join(dir, t), 'utf8'); } catch { return ''; } };
    const plan = testsCibles(fichiers, { tests, lire, max: R().max_tests });
    const connus = testsConnus(tryGit(['show', `${base}:config/tests-connus.yaml`]) || '');
    const res = [];
    for (const t of plan.tous) {
      if (!existsSync(join(dir, t))) { res.push({ test: t, ok: false, fin: 'absent' }); break; }
      const r = await lancerProc(process.execPath, ['--no-warnings', t], { cwd: dir, delai_s: R().delai_test_s, envPlus: { JACQUARD_INTEGRATION: '1' }, nom: `Recalage ${branche} : ${t}` });
      if (r.occupe) return { occupe: true, resultats: res };
      const connu = r.code !== 0 && connus.includes(t);
      const x = { test: t, ok: r.code === 0 || connu, ...(connu ? { preexistant: true } : {}), fin: r.code === 0 ? '' : finDeSortie(r.sortie) };
      res.push(x); if (!x.ok) break;
    }
    return { ok: res.every(x => x.ok), resultats: res, plan };
  }
  /** Lot de la file sorti au recalage (conflit, tests rouges) : son lot du Pilote repasse « à refaire » (fiche rouverte par l'appelant). */
  function aRefaire(fileLotId, raison) {
    const l = db.raw.prepare(`SELECT * FROM evolution_lots WHERE file_next = ? ORDER BY id DESC LIMIT 1`).get(Number(fileLotId));
    if (!l) return null;
    db.raw.prepare(`UPDATE evolution_lots SET file_next = NULL WHERE id = ?`).run(l.id);
    return majLot(l.id, { etat: 'a_refaire', erreur: uneLigne(raison, 1000) });
  }

  // ------------------------------------------------------------------ Carte « noyau » de la semaine (03/12)
  function noyauDe(l) { try { return JSON.parse(l?.noyau || 'null') || {}; } catch { return {}; } }
  const NH = () => { let r = {}; try { r = reglages() || {}; } catch {} return { ...REGLAGES_PILOTE.noyau_hebdo, ...(r.noyau_hebdo || {}) }; };
  const ficheDe = id => retours?.lireFiche?.(id) || (autoAm.fiches?.() || []).find(x => x.id === id) || {};
  /** Lot noyau vert : résumé en français + détection « assouplit le garde » ; il attend la carte de la semaine. */
  function preparerProposition(l) {
    const nk = noyauDe(l);
    let a = {}; try { a = JSON.parse(l.audit || '{}'); } catch {}
    let t = {}; try { t = JSON.parse(l.tests || '{}'); } catch {}
    let e = null; try { e = JSON.parse(l.essai || 'null'); } catch {}
    // Commit figé : la carte, le résumé et l'accord portent sur CE commit (livrer() refuse si la branche a bougé).
    const commit = tryGit(['rev-parse', l.branche]);
    if (!commit) return echec(l, 'echec', `proposition noyau : commit de la branche ${l.branche} illisible`);
    const diffGarde = tryGit(['diff', '--no-color', '--no-ext-diff', plage(l, commit)]); // null (échec git) = « à lire »
    const s = assouplitGarde({ diff: diffGarde, relecture: a.texte || '' });
    const f = ficheDe(l.fiche);
    const commits = (tryGit(['log', '--no-merges', '--format=%h %s', plageLog(l, commit)]) || '').split('\n').filter(Boolean);
    const resume = resumeProposition({ lot: l, fiche: f, noyau: nk.fichiers || [], fichiers: JSON.parse(l.fichiers || '[]'), commits, tests: (t.resultats || []).filter(x => x.ok).map(x => x.test.replace(/^scripts\//, '')), essai: e, assouplit: s.assouplit, raisons: s.raisons, relecture: a.texte || '', audit: a });
    const x = majLot(l.id, { etat: 'noyau_pret', noyau: { ...nk, commit, assouplit: s.assouplit, raisons: s.raisons, resume, pret_le: nk.pret_le || iso(), semaines: nk.semaines || 0, bloquant: f.gravite === 'bloquant' } });
    annoterFiche(l.fiche, { etat: 'noyau_pret', lot: l.id, assouplit: s.assouplit, le: iso() });
    journal(`Pilote Évolution : lot ${l.id} (noyau, ${commit.slice(0, 8)}) vérifié et prêt${s.assouplit ? ' — ASSOUPLIT LE GARDE' : ''} : proposé à l’utilisateur dans la carte de la semaine`);
    try { db.addMessage({ thread_id: l.thread_id, role: 'evenement', author: 'jacquard', content: `🔧 Vérification d'Évolution : lot noyau vert, gardé sur sa branche (${commit.slice(0, 8)}) ; proposé à l’utilisateur dans la carte « noyau » de la semaine.\n\n${resume}` }); } catch {}
    return x;
  }
  /** Accord périmé (la branche a bougé) : l'accord est retiré, le lot est revérifié puis revient à la carte suivante. */
  async function reverifier(l, raison) {
    const { accord, commit, propose, ...reste } = noyauDe(l);
    majLot(l.id, { noyau: { ...reste, accord_perime: accord ? { ...accord, commit, raison: uneLigne(raison, 200) } : null } });
    journal(`Pilote Évolution : lot noyau ${l.id} NON livré : ${raison} ; l'accord ne vaut que pour le commit accepté, le lot est revérifié et reviendra à la carte suivante`);
    try { const t = filMiseEnService(); const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: `🔧 Noyau : lot ${l.id} **non livré** malgré ton accord : ${uneLigne(raison, 200)}. L'accord ne valait que pour le commit montré ; le lot est revérifié et reviendra à la carte suivante.` }); emit({ type: 'message', thread_id: t.id, project_id: PROJET, message: m }); } catch {}
    const x = await verifier(majLot(l.id, { etat: 'verification' }));
    if (x?.etat === 'vert') return livrer(x);
    if (x?.etat === 'relecture') return lancerRelecture(x);
    return x;
  }
  const propositionsPretes = () => db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat = 'noyau_pret' ORDER BY id`).all();
  /** Réponse écrite par l’utilisateur lui-même (route Répondre ou boutons Valider / Refuser de sa session : « répondu : … »),
   *  sinon null. Une fermeture par un agent (fait_pour_utilisateur, « fait (fermé par … ») ou un « Fait » coché n'est pas une réponse. */
  const reponseDeUtilisateur = d => (d && d.statut === 'faite' && /^répondu : /.test(String(d.reponse || '')) ? String(d.reponse) : null);
  /**
   * Clôt la question groupée en cours : numéros acceptés → livrés (avec l'accord attaché) ; refus → plus reproposées ;
   * les autres +1 semaine (sauf carte remplacée par un lot bloquant). reponse = texte de l’utilisateur ou null (sans réponse).
   */
  async function traiterReponse(dem, { reponse = null, remplacee = false } = {}) {
    const n = dem.lots.length;
    const lu = reponse ? lireReponseNoyau(reponse, n) : { acceptes: [], par: null, tout: false, refus: false };
    let acceptes = lu.acceptes;
    // Carte tronquée : Valider / « ok noyau tout » ne valent pas accord (L’utilisateur n'a pas tout vu) ; seuls des numéros.
    if (acceptes.length && lu.tout && dem.complet !== true) { journal(`Pilote Évolution : Q${dem.demande} incomplète (texte tronqué) : « ${uneLigne(reponse, 60)} » ne vaut pas accord, numéros requis`); acceptes = []; }
    const res = { acceptes: [], non_livres: [], reportes: [], abandonnes: [], refuses: [], ...(acceptes.length !== lu.acceptes.length ? { incomplete: true } : {}) };
    for (let i = 0; i < n; i++) {
      const l = lot(dem.lots[i]); if (!l || l.etat !== 'noyau_pret') continue;
      const nk = noyauDe(l);
      if (acceptes.includes(i + 1)) {
        const accord = { demande: dem.demande, numero: i + 1, reponse: uneLigne(reponse, 300), par: lu.par, commit: nk.commit || null, le: iso() };
        majLot(l.id, { etat: 'vert', noyau: { ...nk, accord } });
        journal(`Pilote Évolution : proposition noyau ${i + 1} (lot ${l.id}) acceptée par l’utilisateur (Q${dem.demande}) : livraison dans next`);
        const x = await livrer(lot(l.id)); // déjà dans la file du Pilote (tick → noyauHebdo) : pas de second enFile
        (x?.etat === 'livre' ? res.acceptes : res.non_livres).push(l.id);
        continue;
      }
      if (lu.refus) {
        majLot(l.id, { etat: 'noyau_refuse', erreur: `proposition noyau refusée par l’utilisateur (Q${dem.demande})`, noyau: { ...nk, refus: { demande: dem.demande, reponse: uneLigne(reponse, 300), le: iso() } } });
        suivre(l.fiche, { statut: 'nouveau', thread_id: l.thread_id });
        annoterFiche(l.fiche, { etat: 'noyau_refuse', a_voir: true, raison: `proposition noyau refusée par l’utilisateur (Q${dem.demande}, lot ${l.id}) : ne pas la reproposer telle quelle`, le: iso() });
        journal(`Pilote Évolution : proposition noyau (lot ${l.id}) refusée par l’utilisateur (Q${dem.demande}) ; fiche ${l.fiche} « à voir »`);
        res.refuses.push(l.id);
        continue;
      }
      if (remplacee) { majLot(l.id, { noyau: { ...nk, propose: false } }); res.reportes.push(l.id); continue; }
      const semaines = (nk.semaines || 0) + 1;
      if (semaines >= Number(NH().abandon_semaines || 3)) {
        majLot(l.id, { etat: 'noyau_abandonne', erreur: `proposition noyau sans accord pendant ${semaines} semaines : abandonnée`, noyau: { ...nk, semaines } });
        suivre(l.fiche, { statut: 'nouveau', thread_id: l.thread_id });
        annoterFiche(l.fiche, { etat: 'noyau_abandonne', a_voir: true, raison: `proposition noyau sans réponse ${semaines} semaines (lot ${l.id})`, le: iso() });
        journal(`Pilote Évolution : proposition noyau (lot ${l.id}) abandonnée après ${semaines} semaines sans accord ; fiche ${l.fiche} « à voir »`);
        res.abandonnes.push(l.id);
      } else { majLot(l.id, { noyau: { ...nk, semaines } }); res.reportes.push(l.id); }
    }
    etatEcrire('noyau_demande', null);
    etatEcrire('noyau_dernier_resultat', { demande: dem.demande, ...res, le: iso() });
    return res;
  }
  /** Ferme la carte ouverte (raison) puis la traite : si l’utilisateur a répondu juste avant, c'est sa réponse qui compte. */
  async function fermerCarte(dem, raison, { remplacee = false } = {}) {
    try { attente?.ecarter?.(dem.demande, { raison }); } catch {}
    const rep = reponseDeUtilisateur(attente?.lire?.(dem.demande));
    return traiterReponse(dem, rep ? { reponse: rep } : { remplacee });
  }
  /**
   * Passage de la carte « noyau » (à chaque tick) : lit la réponse à la question en cours, et dépose la question de la
   * semaine au créneau (evolution.noyau_hebdo) ou tout de suite si une proposition prête est « bloquant ».
   */
  async function noyauHebdo({ forcer = false } = {}) {
    const dem = etatLire('noyau_demande');
    const t = maintenant(), creneau = creneauHebdo(t, NH());
    if (dem) {
      const d = attente?.lire?.(dem.demande);
      // Carte fermée (ou disparue) : seule une réponse écrite par l’utilisateur compte ; tout le reste = sans réponse.
      if (!d || d.statut !== 'ouverte') return { traite: await traiterReponse(dem, { reponse: reponseDeUtilisateur(d) }) };
      // Un lot bloquant prêt après le dépôt de la carte : elle est remplacée tout de suite (sans compter une semaine).
      const nouveauBloquant = propositionsPretes().some(l => !dem.lots.includes(l.id) && noyauDe(l).bloquant && !noyauDe(l).propose);
      if (nouveauBloquant) await fermerCarte(dem, 'remplacée : une proposition noyau « bloquant » est prête', { remplacee: true });
      // Toujours ouverte au créneau suivant : sans réponse cette semaine, remplacée par la nouvelle.
      else if (!(creneau && Date.parse(dem.le) < creneau)) return { attend: dem.demande };
      else await fermerCarte(dem, 'sans réponse cette semaine : remplacée par la carte de la semaine suivante');
    }
    // Créneau traité : celui de la dernière carte, ou passé sans proposition prête. Première fois : le créneau déjà passé
    // compte comme traité (la carte part au créneau suivant, pas au démarrage).
    const pretes = propositionsPretes(), vu = etatLire('noyau_creneau_traite');
    if (!pretes.length || !attente?.deposer || vu == null) { if (creneau) etatEcrire('noyau_creneau_traite', creneau); if (!pretes.length || !attente?.deposer) return { rien: true }; }
    const auCreneau = !!creneau && vu != null && creneau > vu;
    const bloquant = pretes.some(l => noyauDe(l).bloquant && !noyauDe(l).propose);
    if (!forcer && !auCreneau && !bloquant) return { rien: true, prochain: 'au créneau de la semaine' };
    const props = pretes.map((l, i) => { const nk = noyauDe(l); return { numero: i + 1, lot: l.id, titre: ficheDe(l.fiche).titre || l.titre, assouplit: !!nk.assouplit, raisons: nk.raisons || [], bloquant: !!nk.bloquant, semaines: nk.semaines || 0, resume: nk.resume }; });
    const q = demandeGroupee(props);
    const r = attente.deposer({ proprio: 'proprio', from: PROJET, th: null, type: 'question', interne: true, titre: q.titre, detail: q.detail, cle: `noyau-hebdo:${iso(t)}:${pretes.map(l => `${l.id}@${String(noyauDe(l).commit || '').slice(0, 12)}`).join(',')}` });
    if (r?.deja) { journal(`Pilote Évolution : carte noyau déjà déposée à cet instant (Q${r.id}) : pas de nouvelle carte`); return { erreur: 'carte déjà déposée' }; }
    if (!r?.id) { journal(`Pilote Évolution : carte noyau non déposée (${r?.error || '?'})`); return { erreur: r?.error || 'dépôt impossible' }; }
    for (const l of pretes) majLot(l.id, { noyau: { ...noyauDe(l), propose: true } });
    etatEcrire('noyau_demande', { demande: r.id, lots: pretes.map(l => l.id), commits: pretes.map(l => noyauDe(l).commit || null), complet: q.complet, le: iso(t) });
    etatEcrire('noyau_dernier_envoi', iso(t)); if (creneau) etatEcrire('noyau_creneau_traite', creneau);
    // Résumés complets dans le fil des mises en service (la carte n'en garde que l'essentiel).
    try { const th = filMiseEnService(); const m = db.addMessage({ thread_id: th.id, role: 'assistant', author: 'jacquard', content: `**Carte noyau de la semaine (Q${r.id})** — réponds sur la carte : « ok noyau 1, 3 ».${q.complet ? '' : ' Carte trop longue pour tout afficher : Valider et « ok noyau tout » n\'y valent pas accord, réponds avec les numéros.'}\n\n${props.map(p => `${p.numero}. ${p.resume}`).join('\n\n')}`, meta: { evolution_noyau_hebdo: { demande: r.id, lots: pretes.map(l => l.id) } } }); emit({ type: 'message', thread_id: th.id, project_id: PROJET, message: m }); } catch {}
    journal(`Pilote Évolution : carte noyau Q${r.id} déposée (${pretes.length} proposition(s)${bloquant && !auCreneau ? ', avancée : lot bloquant' : ''}${q.complet ? '' : ', texte tronqué : numéros requis'})`);
    return { depose: r.id, propositions: pretes.length, complet: q.complet };
  }

  // ------------------------------------------------------------------ Mise en service : résumé, « ok next »
  function filMiseEnService() {
    let id = etatLire('fil_mise_en_service'), t = id ? db.getThread(id) : null;
    if (!t || t.project_id !== PROJET) { t = db.createThread({ project_id: PROJET, title: 'Évolution — mises en service', kind: 'fil' }); etatEcrire('fil_mise_en_service', t.id); emit({ type: 'thread', thread: t }); }
    else if (t.archive) t = db.updateThread(t.id, { archive: 0 });
    return t;
  }
  function calculerResume() {
    const principale = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
    const next = tryGit(['rev-parse', 'next']) || '';
    const commits = (tryGit(['log', '--no-merges', '--format=%h %s', `${principale}..next`]) || '').split('\n').filter(Boolean);
    const fichiers = (tryGit(['diff', '--name-only', `${principale}...next`]) || '').split('\n').filter(Boolean);
    const { noyau } = separerNoyau(fichiers, motifsNoyau(protegeYaml()));
    const livres = db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat = 'livre' ORDER BY id DESC LIMIT 40`).all();
    const fiches = livres.map(l => { const f = (autoAm.fiches?.() || []).find(x => x.id === l.fiche); return { id: l.fiche, titre: f?.titre || l.titre, commit: f?.commit || null }; })
      .filter(f => { if (!f.commit) return true; try { execFileSync('git', ['merge-base', '--is-ancestor', f.commit, principale], { cwd: root, stdio: 'ignore' }); return false; } catch { return true; } });
    const tests = [...new Set(livres.flatMap(l => { try { return JSON.parse(l.tests || '{}').resultats?.map(x => x.test.replace(/^scripts\//, '')) || []; } catch { return []; } }))].slice(0, 12);
    const banc = livres.map(l => { try { const b = JSON.parse(l.banc || 'null'); return b ? `lot ${l.id} : ${b.statut}${b.captures?.length ? ` (${b.captures.length} capture(s))` : ''}` : null; } catch { return null; } }).filter(Boolean);
    return { next, commits, fiches, noyau, tests, banc };
  }
  function proposerMiseEnService({ forcer = false } = {}) {
    const c = calculerResume();
    if (!c.commits.length) return { ok: true, rien: true, info: 'next = en service : rien à proposer' };
    if (!forcer && etatLire('dernier_resume') === c.next) return { ok: true, rien: true, info: 'résumé déjà posté pour ce next' };
    const t = filMiseEnService();
    const texte = resumeMiseEnService({ ...c, auto: false }) + `\n\n_(Agent de ce fil : quand l’utilisateur écrit « ok next » ici, appelle deployer_next, puis vérifie avec etat_chantiers et dis-le en une ligne. Sans « ok next », ne fais rien.)_`;
    const m = db.addMessage({ thread_id: t.id, role: 'assistant', author: 'jacquard', content: texte, meta: { evolution_resume: { next: c.next, commits: c.commits.length, fiches: c.fiches.map(f => f.id) } } });
    emit({ type: 'message', thread_id: t.id, project_id: PROJET, message: m });
    etatEcrire('dernier_resume', c.next);
    return { ok: true, fil: t.id, message: m.id, resume: texte, attend: 'ok next' };
  }

  // ------------------------------------------------------------------ Avancement (bus + passage régulier)
  let file = Promise.resolve();
  const enFile = fn => { const p = file.then(fn, fn); file = p.catch(() => {}); return p; };
  function tick() {
    try { controlerQuota(); } catch (e) { journal(`Pilote Évolution : part de quota non mesurée (${e.message})`); }
    try { suiteNuit.verifier(); } catch (e) { journal(`Pilote Évolution : suite de la nuit (${e.message})`); }
    enFile(() => noyauHebdo()).catch(e => journal(`Pilote Évolution (carte noyau) : ${e.message}`));
    for (const l of lotsActifs()) {
      if (l.etat === 'banc') lireBanc(l);
      else if (l.etat === 'relecture') { const x = lot(l.id); let a = {}; try { a = JSON.parse(x.audit || '{}') || {}; } catch {} if (a.statut === 'seconde_passe_en_attente') enFile(() => lancerRelecture(lot(l.id))); else if (a.mode === 'croisee') relectureCroisee(x.id).catch(e => journal(`Pilote Évolution : ${e.message}`)); else if (x.audit_task) lireVerdict(x); else enFile(() => lancerRelecture(lot(l.id))); }
      else if (l.etat === 'vert') enFile(() => livrer(lot(l.id)));
      else if (l.etat === 'verification' || (l.etat === 'travail' && !l.task_id && l.compose_de)) {
        // Vérification interrompue (redémarrage) ou composition reportée (NAS occupé) : reprise après un délai (audit du 03/12).
        const delai = (Number(R().reprise_verification_min) || 10) * 60e3;
        if (!enVerification.has(l.id) && maintenant() - Date.parse(l.maj_le || l.cree_le) > delai) {
          journal(`Pilote Évolution : vérification du lot ${l.id} reprise (état « ${l.etat} » sans vérification en cours depuis ${l.maj_le || l.cree_le})`);
          enVerification.add(l.id);
          enFile(() => verifier(lot(l.id)).then(suiteVerif)).catch(e => journal(`Pilote Évolution : reprise du lot ${l.id} (${e.message})`)).finally(() => enVerification.delete(l.id));
        }
      }
      else if (l.etat === 'travail') { const t = l.task_id ? db.getTask(l.task_id) : null; if (t && ['fait', 'bloque', 'alerte', 'annule'].includes(t.etat)) surTache(t); }
    }
  }
  // Enchaînement de nuit (06/12, demande de l’utilisateur : « qu'il enchaîne les fiches cette nuit ») : la nuit, dès qu'aucun lot
  // n'occupe la place (simultanes), un passage est fait sans attendre l'heure suivante. Les plafonds (par_nuit), la file
  // next, la suite de nuit et la part de quota restent ceux de passage(). evolution.enchainer_nuit: false coupe.
  let dernierEnchainement = 0;
  // Appelé par le minuteur (toutes les 5 min), jamais depuis tick() : passage() appelle tick() lui-même.
  function enchainerNuit() {
    const r = R();
    if (r.enchainer_nuit === false || !actif() || !r.nuit) return null;
    const h = heureParis(maintenant()); if (!(h >= r.nuit[0] && h < r.nuit[1])) return null;
    if (lotsOccupants().length >= plafondSimult(r)) return null;
    if (maintenant() - dernierEnchainement < 4 * 60e3) return null;
    dernierEnchainement = maintenant();
    return passage({ origine: 'enchainement' });
  }
  function surTache(t) {
    const l = db.raw.prepare(`SELECT * FROM evolution_lots WHERE task_id = ? AND etat = 'travail'`).get(t.id);
    if (l) {
      if (t.etat === 'fait') return enFile(() => {
        const actuel = lot(l.id);
        if (actuel?.etat !== 'travail' || actuel.task_id !== t.id) return null;
        return verifier(actuel).then(suiteVerif);
      });
      // Bilan « non reproduit » sans commit (09/12) : fiche « à vérifier », pas un échec ni « à voir avec l’utilisateur ».
      { const x = nonReproduitSansCommit(l); if (x) return x; }
      return echec(l, 'echec', `la tâche s'est terminée « ${t.etat} »`);
    }
    const r = db.raw.prepare(`SELECT * FROM evolution_lots WHERE audit_task = ? AND etat = 'relecture'`).get(t.id);
    if (r && ['fait', 'bloque', 'alerte', 'annule'].includes(t.etat)) { const x = lireVerdict(r); if (x?.etat === 'vert') return enFile(() => livrer(x)); }
    return null;
  }
  runner?.bus?.on?.('ev', ev => { if (ev?.type === 'task' && ev.task && ['fait', 'bloque', 'alerte', 'annule'].includes(ev.task.etat)) { try { surTache(ev.task); } catch (e) { journal(`Pilote Évolution : ${e.message}`); } } });
  let minuteur = null, veille = null;
  /**
   * Zombies (01/12, au démarrage) : un lot « travail » dont la tâche est encore « à faire » (ou « en cours » sans fil au
   * travail), alors que la boucle est COUPÉE et que le chantier est déjà dans next (branche fusionnée), ne partira jamais :
   * son travail a été livré par un autre chemin. Le lot passe « fait_ailleurs » et la tâche « annule » (verdict « faite
   * ailleurs »), pour qu'ils sortent d'« En cours ». Rien d'autre n'est touché (fiche, fil, branche). Réversible : l'état
   * d'avant est noté dans evolution_etat › zombies_ranges. Rend les lots rangés.
   */
  function rangerZombies() {
    if (actif()) return [];
    const ranges = [];
    const lots = db.raw.prepare(`SELECT * FROM evolution_lots WHERE etat = 'travail' AND task_id IS NOT NULL ORDER BY id`).all();
    for (const l of lots) {
      const t = db.getTask(l.task_id);
      if (!t) continue;
      const vivant = !!(t.thread_id && (runner?.running?.has?.(t.thread_id) || db.raw.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ?`).get(t.thread_id)));
      if (!(t.etat === 'a_faire' || (t.etat === 'en_cours' && !vivant))) continue;
      if (l.base && l.branche && tryGit(['rev-parse', l.branche]) === l.base) continue; // Aucun commit depuis la création du chantier.
      if (!l.branche || tryGit(['merge-base', '--is-ancestor', l.branche, 'next']) === null) continue; // pas (encore) dans next
      const raison = 'faite ailleurs : Pilote Évolution coupé et chantier déjà dans next (rangée au démarrage)';
      majLot(l.id, { etat: 'fait_ailleurs', erreur: raison });            // d'abord le lot : surTache ne le reprend plus
      db.raw.prepare(`UPDATE tasks SET etat = 'annule', verdict = ?, updated_at = ? WHERE id = ? AND etat = ?`).run(raison, iso(), t.id, t.etat);
      ranges.push({ lot: l.id, tache: t.id, lot_avant: l.etat, tache_avant: t.etat, le: iso() });
    }
    if (ranges.length) {
      etatEcrire('zombies_ranges', [...(etatLire('zombies_ranges') || []), ...ranges].slice(-100));
      journal(`Pilote Évolution : ${ranges.length} lot(s) rangé(s) « faite ailleurs » (tâche${ranges.length > 1 ? 's' : ''} ${ranges.map(r => '#' + r.tache).join(', ')}) : boucle coupée, chantier déjà dans next`);
    }
    return ranges;
  }

  function demarrer(ms = 5 * 60e3) { if (minuteur) return; minuteur = setInterval(() => { try { tick(); } catch (e) { journal(`Pilote Évolution : ${e.message}`); } try { enchainerNuit(); } catch (e) { journal(`Pilote Évolution : enchaînement de nuit (${e.message})`); } try { retenterApresCharge(); } catch (e) { journal(`Pilote Évolution : retente après charge (${e.message})`); } }, ms); veille = setInterval(() => { try { retenterSiLibre(); } catch (e) { journal(`Pilote Évolution : retente dès libération (${e.message})`); } }, Math.max(5, Number(R().retente_libre_s) || 30) * 1000); veille.unref?.(); minuteur.unref?.(); }
  const arreter = () => { clearInterval(minuteur); minuteur = null; clearInterval(veille); veille = null; };

  // ------------------------------------------------------------------ Interrupteur, état, garde de livrer_chantier
  function regler({ actif: a } = {}) { if (typeof a !== 'boolean') throw new Error('actif : true ou false'); etatEcrire('interrupteur', { actif: a, le: iso() }); journal(`Pilote Évolution : boucle ${a ? 'activée' : 'coupée'} par l’utilisateur`); emit({ type: 'evolution' }); return etat(); }
  /** livrer_chantier par l'agent d'un lot du Pilote : seulement une fois le lot vérifié (vert). → null ou message de refus. */
  function refusLivraison(th) { const l = lotDuFil(th); if (!l || ['vert', 'livre'].includes(l.etat)) return null; return `ce chantier appartient au Pilote Évolution (lot ${l.id}, état « ${l.etat} ») : Jacquard le vérifie (tests ciblés, garde, essai de démarrage, banc, relecture) et le livre lui-même. Termine ton bilan sans livrer.`; }
  function etatLot(th) {
    const l = lotDuFil(th);
    if (!l) return null;
    const tests = parseJ(l.tests, {})?.resultats || [], livraison = parseJ(l.livraison, {});
    return { lot: l.id, etat: l.etat, tests: { total: tests.length, verts: tests.filter(t => t.ok).length,
      rouges: tests.filter(t => !t.ok && !t.preexistant).length, rouges_preexistants: tests.filter(t => t.preexistant).length },
      relecture: etatRelecture(parseJ(l.audit, {})), commit_livre: l.etat === 'livre' ? livraison?.commit || livraison?.next_apres || null : null };
  }
  async function livrerDepuisFil(th) {
    const l = lotDuFil(th);
    if (!l) return null;
    return enFile(async () => {
      const courant = lotDuFil(th);
      if (courant?.id !== l.id) return { ok: false, erreur: 'le lot du fil a changé' };
      if (courant.etat === 'livre') return { ok: true, rien: true, deja_livre: true, ...etatLot(th) };
      const refus = refusLivraison(th);
      if (refus) return { ok: false, erreur: refus, ...etatLot(th) };
      if (!actif()) return { ok: false, reporte: true, erreur: 'Pilote Évolution en pause', ...etatLot(th) };
      if (filSuspendu(th)) return { ok: false, reporte: true, erreur: 'fil du lot arrêté ou en pause', ...etatLot(th) };
      await livrer(courant);
      const x = lotDuFil(th);
      if (x?.etat === 'livre') return { ...parseJ(x.livraison, {}), ok: true, ...etatLot(th) };
      return { ok: false, reporte: x?.etat === 'vert', erreur: x?.erreur || `lot en état « ${x?.etat} »`, ...etatLot(th) };
    });
  }
  /**
   * Travail restant d'Évolution (09/12, veille des Pilotes) : fiches ouvertes que le Pilote prendrait (mêmes filtres que le
   * passage : essai, échecs, lots en cours) et lots non terminés. La veille des Pilotes s'en sert quand le plan du fil est
   * fini mais que la file ne l'est pas : un Pilote qui coche « fait » sur un plan court ne coupe plus la boucle.
   */
  function travailRestant() {
    const r = R();
    let fiches = []; try { fiches = (autoAm.fiches?.() || []).filter(f => !r.essai?.actif || ficheEssai(f)); } catch {}
    let lots = []; try { lots = lotsActifs(); } catch {}
    let n = 0; try { n = choisirFiches(fiches, { enCours: new Set(lots.map(l => l.fiche)), echecs: echecsDe(), max_echecs: r.max_echecs, n: 1e6 }).length; } catch {}
    let libres = 0; try { libres = Math.max(0, plafondSimult(r) - lotsOccupants().length); } catch {}
    return { projet: PROJET, actif: actif(), fiches: n, lots: lots.length, libres };
  }
  function etat() {
    const r = R();
    const taches = runner?.tachesActives?.();
    const actives = new Set(taches?.actives);
    const enFile = new Set(taches?.file);
    const travaux = lotsActifs().filter(l => l.etat === 'travail');
    const lots = db.raw.prepare(`SELECT id, fiche, titre, thread_id, task_id, etat, erreur, cree_le, maj_le, tests, banc, audit FROM evolution_lots ORDER BY id DESC LIMIT 30`).all().map(l => {
      let t = null, b = null; try { t = JSON.parse(l.tests || 'null'); } catch {} try { b = JSON.parse(l.banc || 'null'); } catch {}
      return { ...l, attente_tache: l.etat === 'travail' && enFile.has(l.task_id) ? taches.raisons?.[l.task_id] || 'En attente d’une place' : null, tests: t ? { n: t.resultats?.length || 0, rouges: (t.resultats || []).filter(x => !x.ok).map(x => x.test) } : null, banc: b ? { statut: b.statut, captures: b.captures || [] } : null, audit: undefined };
    });
    return { actif: actif(), reglages: { plafond_jour: r.plafond_jour, simultanes: plafondSimult(r), simultanes_max: plafondSimult(r), ...(r.fenetres ? { par_nuit: r.par_nuit, par_jour: r.par_jour } : {}), intervalle_h: r.intervalle_h, nuit: r.nuit, max_echecs: r.max_echecs }, lances_24h: lancesJour(), lances_nuit: lancesNuit(), nuits_essai: etatLire('nuits_essai') || [], dernier_passage_nuit: etatLire('dernier_passage_nuit'), en_cours: lotsOccupants().length,
      lots_au_travail: travaux.filter(l => actives.has(l.task_id)).length, lots_en_file: travaux.filter(l => enFile.has(l.task_id)).length,
      dernier_passage: etatLire('dernier_passage'), fil_mise_en_service: etatLire('fil_mise_en_service'), sans_lot: (() => { try { return sansLot(); } catch { return null; } })(),
      suite_nuit: (() => { try { return suiteNuit.etat(); } catch { return null; } })(),
      quota: (() => { try { const q = quotaEvo(); return { part: q.part, part_max: q.part_max, jetons: q.jetons, total: q.total, fenetre_jours: q.fenetre_jours, pause: !!etatLire('quota_pause'), resume: resumeQuota(q) }; } catch { return null; } })(), deploiement: 'sur « ok next » de l’utilisateur (mise en service seule : proposition noyau P2)',
      noyau: { pretes: propositionsPretes().length, demande: etatLire('noyau_demande')?.demande || null, dernier_envoi: etatLire('noyau_dernier_envoi'), reglage: NH(), dans_next: etatLire('noyau_dans_next') }, lots };
  }

  return { travailRestant, quotaMesure: () => quotaEvo(true), enchainerNuit, retenterApresCharge, retenterSiLibre, sansLot, reconcilierFileNext, relancerTests, aRefaire, passage, routines, tick, surTache, verifier, livrer, lancerLot, noyauHebdo, propositionsPretes, proposerMiseEnService, calculerResume, faitsRelecture, refusLivraison, livrerDepuisFil, etatLot, attenteLivraison, lotDuFil, regler, etat, actif, demarrer, arreter, lot, rangerZombies, lancerProc, essaiCopie: essai, relectureCroisee, resoudreGroupe };
}
