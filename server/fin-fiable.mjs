import { selectionModele } from './moteurs-par-role.mjs';
import { memeModele } from './modele-trace.mjs';
// Fin de tour fiable (lot 1, 29/11/2026) : plus de « fini » faux, plus de travail long sans bilan.
// Complète server/preuve.mjs (contrôle par un petit modèle) et le délai de tour de server/runner.mjs :
//  1. Fils de code (projet « code », chantiers de jacquard-next) : contrôle AUTOMATIQUE d'abord (tests du projet relancés
//     par le serveur, en bac à sable sans réseau ; git status / commits), puis avis d'un AUTRE modèle que celui qui a codé
//     (code Claude → avis Gemini ou Codex ; code Gemini → avis Claude). Tests rouges → l'agent est relancé avec la sortie
//     des tests, jusqu'au vert, 5 fois au plus, puis statut honnête « pas fini ». (Idée : boucle tests/correction d'Aider
//     et d'OpenHands ; vérificateur d'une autre famille pour ne pas se relire soi-même.)
//  2. Avis à 80 % du délai du tour (« il te reste ~4 min : termine ou fais le point », comme le « wrap-up notice » de
//     Hermes), dernier tour SANS outils pour écrire le bilan (période de grâce de gemini-cli : « do not call any other
//     tools »), arrêt après 3 suites automatiques d'affilée sans progrès mesurable (ni commit, ni fichier, ni outil utile),
//     au lieu de boucler (détection de boucle d'OpenCode « doom loop »).
//  3. Fin explicite (attempt_completion de Cline, complete_task de gemini-cli) : un tour de travail qui a modifié des
//     fichiers finit par un bloc « Bilan » avec « Statut : TERMINÉ » ou « PAS FINI » ; s'il l'oublie, Jacquard lui demande
//     ce bilan une fois, dans un court tour sans outils. Les conversations simples (aucun outil à effet) ne changent pas.
// Réglages : section « fin » de jacquard.yaml / local.yaml (pas regles.yaml).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, mkdirSync, statSync, lstatSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { estTest, estLivraison, commandeDe, statutSansBac } from './preuve.mjs';
import { SOUS_DOSSIER } from './telechargement.mjs';

/** Dossiers de travail annoncés à l'exécutant et au vérificateur d'une recherche. */
export function travailRecherche({ titre = '', consigne = '', role }, fil) {
  const texte = `${titre}\n${consigne}`;
  if (!/^[\w-]+$/.test(fil || '') || /lecture seule|(?:n['’]écris|ne (?:crée|modifie)) (?:aucun|aucune) fichier|ne modifie rien[.\n]|ne modifie rien$/i.test(texte)) return null;
  if (role !== 'chercheur' && !/\b(veille|recherche)\b/i.test(titre) && !/\b(fais (?:la|une) veille|recherche|cherche)\b/i.test(consigne)) return null;
  const telechargements = `${SOUS_DOSSIER}/`, brouillon = `donnees/brouillons/${fil}/`;
  return {
    dossiers: [telechargements, brouillon],
    consigne: `Utilise « telecharger » pour les sources publiques, rangées dans ${telechargements}. Si un script de travail est nécessaire, crée-le directement dans ${brouillon}. Ces deux emplacements font partie du périmètre pour les nouveaux fichiers de travail, y compris si la consigne dit « Ne modifie rien d’autre ». Respecte les interdictions explicites d’écrire, de télécharger ou de créer des scripts ainsi que les règles du projet.`,
  };
}

export function finiAvecReserves(v) {
  return !v._indisponible && v.regles_respectees === true && v.complet === false && v.livrable_principal_verifie === true &&
    v.manques_secondaires_seulement === true && Array.isArray(v.manque) &&
    v.manque.some(m => typeof m === 'string' && m.trim()) && typeof v.preuves === 'string' && !!v.preuves.trim();
}

export const MARQUEUR_TESTS = '(Tests rouges';
export const MARQUEUR_BILAN_FIN = '(Bilan de fin';
export const MARQUEUR_SANS_PROGRES = '(Bilan obligatoire';
export const MARQUEUR_AVIS = '(Avis de Jacquard : il te reste';

const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
/** Réglages (section « fin » de jacquard.yaml / local.yaml) avec leurs valeurs par défaut. */
export function reglagesFin(r = {}) {
  const c = r.code || {};
  return {
    actif: r.actif !== false && process.env.JACQUARD_FIN_FIABLE !== '0',
    avis_pct: Math.min(Math.max(n(r.avis_pct, 80), 10), 99),       // avis « il te reste… » à ce % du délai du tour
    sans_progres_max: Math.max(1, n(r.sans_progres_max, 3)),          // suites automatiques d'affilée sans progrès avant l'arrêt
    bilan_explicite: r.bilan_explicite !== false,                     // demander le bilan (une fois) à un tour de travail qui l'oublie
    code: {
      actif: c.actif !== false,
      relances_max: Math.max(0, n(c.relances_max, 5)),                // relances « tests rouges » au plus
      delai_tests_s: Math.min(Math.max(n(c.delai_tests_s, 300), 10), 900),
      commande_tests: c.commande_tests ? String(c.commande_tests) : null, // commande imposée (sinon : détectée)
      // Avis : « fournisseur:modèle » par fournisseur qui a codé ; à défaut, ordre ci-dessous sans celui qui a codé.
      avis: c.avis && typeof c.avis === 'object' ? c.avis : null,
      avis_ordre: Array.isArray(c.avis_ordre) && c.avis_ordre.length ? c.avis_ordre.map(selectionModele) : ['antigravity:flash', 'codex:', 'claude:sonnet', 'claude:haiku'],
    },
  };
}

// ---------------------------------------------------------------- 2. Avis à 80 % du délai
/** Texte de l'avis donné à l'agent en cours de travail (injecté au prochain point d'arrêt entre deux outils). */
export function texteAvis(resteMs) {
  const min = Math.max(1, Math.round(resteMs / 60e3));
  const reste = resteMs >= 90e3 ? `~${min} min` : `~${Math.max(5, Math.round(resteMs / 1000))} s`;
  return `${MARQUEUR_AVIS} ${reste} avant la fin de ce tour (délai maximum). Termine l'étape en cours ou fais le point : commite ce qui est prêt, ne commence rien de long, puis écris ton bilan — fait (avec sa preuve : commit, sortie de test, fichier) / reste à faire / Statut : TERMINÉ ou PAS FINI.)`;
}

// ---------------------------------------------------------------- Progrès mesurable
const RE_ECRIT = /^(Write|Edit|MultiEdit|NotebookEdit|ecrire_fichier|modifier_fichier|afficher_fichier)$/;
const nomCourt = t => String(t?.name || '').replace(/^mcp__[^_]+__/, '');
const RE_GIT_EFFET = /\bgit\s+(-C\s+\S+\s+)?(commit|merge|cherry-pick|revert|rebase|am|apply)\b/;
/** Outil « utile » : il a un effet vérifiable (écriture, commit, tests, livraison) et n'a pas échoué. */
// Action seulement DÉPOSÉE comme demande d'accord (« Demande Q12 déposée dans « En attente de toi » ») : rien n'a été fait,
// l’utilisateur décidera. Ni progrès, ni « travail » : pas de bilan demandé pour un tour qui attend l’utilisateur (intégration 29/11).
export const enAttenteAccord = t => /Demande Q\d+ déposée|déposée dans « En attente de toi »/.test(String(t?.result ?? ''));
export function outilUtile(t) {
  if (!t || t.error || enAttenteAccord(t)) return false;
  return RE_ECRIT.test(nomCourt(t)) || estTest(t) || estLivraison(t) || RE_GIT_EFFET.test(commandeDe(t));
}
/** Outil à effet (écriture ou commande qui modifie), réussi ou non : ce tour a « travaillé ». */
export function outilAEffet(t) {
  if (enAttenteAccord(t)) return false;
  return RE_ECRIT.test(nomCourt(t)) || estLivraison(t) || RE_GIT_EFFET.test(commandeDe(t)) || (/^(Bash|PowerShell|commande)$/.test(nomCourt(t)) && !/^\s*(git\s+(status|log|diff|show)|ls|cat|head|tail|grep|rg|find|pwd|wc)\b/.test(commandeDe(t)));
}

function git(args, cwd) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }).trim(); } catch { return null; }
}
/** Empreinte git d'un dossier (HEAD + état des fichiers), ou null si ce n'est pas un dépôt. */
export function empreinteGit(dir) {
  if (!dir || !existsSync(dir) || git(['rev-parse', '--is-inside-work-tree'], dir) !== 'true') return null;
  const head = git(['rev-parse', 'HEAD'], dir) || '';
  // Sans les fichiers masqués ou créés par le bac à sable (*credentials*, .env*, .claude/… : souci 13 du 03/12).
  const st = statutSansBac((git(['status', '--porcelain', '--untracked-files=normal'], dir) || '').split('\n'), dir).gardees.join('\n');
  // Le contenu des fichiers modifiés compte aussi (deux éditions successives du même fichier = progrès).
  const diff = git(['diff', 'HEAD', '--no-color', '--no-ext-diff'], dir) || '';
  // next au début du tour (03/12) : ce qui en était déjà atteignable n'est pas du travail du fil (fusion de next pendant
  // le tour). Un commit fait pendant le tour ne peut jamais en être atteignable.
  const next = (git(['show-ref', '--verify', '--hash', 'refs/heads/next'], dir) || '').split('\n')[0] || null;
  return { head, etat: createHash('sha1').update(st + '\n' + diff).digest('hex').slice(0, 16), sales: st.split('\n').filter(Boolean).length, next };
}
/** Le tour a-t-il progressé ? Nouveau commit, fichiers changés, ou au moins un outil utile. */
export function progresMesurable({ avant = null, apres = null, outils = [] } = {}) {
  const raisons = [];
  if (avant && apres && avant.head !== apres.head) raisons.push('nouveau commit');
  else if (avant && apres && avant.etat !== apres.etat) raisons.push('fichiers modifiés');
  const utiles = outils.filter(outilUtile).length;
  if (utiles) raisons.push(`${utiles} outil(s) utile(s)`);
  return { progres: raisons.length > 0, raisons, utiles, aEffet: outils.some(outilAEffet) };
}

// ---------------------------------------------------------------- 3. Bilan explicite
const RE_BILAN = /(^|\n)\s*(#{1,4}\s*|\*\*|\|\s*)?(bilan|r[ée]capitulatif|compte rendu)\b/i;
const RE_STATUT = /statut\s*(final)?\s*\**\s*[:：]\s*\**\s*(termin[ée]e?|fini|ok|pas fini|pas termin[ée]e?|incomplet|bloqu[ée]e?|en cours)/i;
/** Bloc de bilan dans une réponse : { statut: 'termine' | 'pas_fini' | null } ; null s'il n'y a pas de bilan. */
export function lireBilan(texte) {
  const t = String(texte || '');
  const s = t.match(RE_STATUT);
  if (!s && !RE_BILAN.test(t)) return null;
  if (!s) return { statut: null };
  return { statut: /pas|incomplet|bloqu|en cours/i.test(s[2]) ? 'pas_fini' : 'termine' };
}
export const CONSIGNE_BILAN_ETAT = ' FIN DE TRAVAIL : quand ton tour a modifié des fichiers ou lancé des commandes, commence par le résultat, puis un court « Bilan » sans récit (2 à 4 lignes : la preuve — commit, sortie de test, fichier — et ce qui reste), et une dernière ligne « Statut : TERMINÉ » ou « Statut : PAS FINI ». Ne dis TERMINÉ que si c\'est prouvé, et jamais tant qu\'un sous-fil que tu as lancé (lancer_fil) n\'a pas rendu son résultat : alors « Statut : PAS FINI », avec les sous-fils encore ouverts. Le statut juge CE QUE UTILISATEUR T\'A DEMANDÉ DANS SON DERNIER MESSAGE, pas tout le projet ni le but du fil : demande faite et prouvée = TERMINÉ, même si la suite du projet reste à faire ou si tu attends son choix (écris alors « Statut : TERMINÉ — en attente de ton choix »). PAS FINI = ce qu\'il a demandé là n\'est pas fait.';
/**
 * Bilan « TERMINÉ » alors qu'un sous-fil lancé par ce fil travaille encore (06/12, fiche a54e442fd26a : « Statut : TERMINÉ —
 * le sous-fil travaille encore ») : le travail n'est pas fini tant qu'il n'a pas rendu son résultat. → { statut, ouverts }.
 */
export function statutAvecSousFils(bilan, ouverts = []) {
  const o = (ouverts || []).filter(Boolean);
  if (bilan?.statut !== 'termine' || !o.length) return { statut: bilan?.statut ?? null, ouverts: [] };
  return { statut: 'pas_fini', ouverts: o };
}
export function consigneBilanFin() {
  return `${MARQUEUR_BILAN_FIN} : ton tour a modifié des fichiers ou lancé des commandes mais ne finit pas par un bilan. N'utilise AUCUN outil (ils sont coupés pour ce tour) et ne reprends pas le travail. Écris seulement le bilan, 12 lignes au plus : fait (avec sa preuve réelle, déjà visible dans ce fil : commit, sortie de test, fichier) / reste à faire, puis une dernière ligne « Statut : TERMINÉ » ou « Statut : PAS FINI ». Le statut juge la DERNIÈRE demande de l’utilisateur (faite et prouvée = TERMINÉ, même si la suite du projet reste à faire ou attend son choix), pas tout le projet.)`;
}
// Notes de travail de l'agent (carnet du fil, mémoire, plan) : les écrire n'est pas « travailler sur des fichiers ».
const RE_NOTES = /(^|[\\/])(CARNET|MEMOIRE[\w-]*|NOTES?|PLAN|JOURNAL)\.md$/i;
const cheminDe = t => { const i = t?.input || {}; return String(i.chemin ?? i.path ?? i.file_path ?? i.Path ?? ''); };
/**
 * Faut-il demander le « Bilan de fin » (tour court sans outils) ? Audit du fil « imprimante » (02/12, tour 626) : la seule
 * écriture était CARNET.md, la réponse était complète, et le bilan « Statut : TERMINÉ » qui a suivi a pris la place de la
 * réponse aux yeux de l’utilisateur (« pourquoi tu me le donnes pas ici »). Le bilan ne remplace jamais une vraie réponse :
 *  - pas de bilan si les seuls effets du tour sont des notes de l'agent (carnet, mémoire, plan) ;
 *  - hors fil de code, pas de bilan si le tour finit par une vraie réponse (texte de 300 caractères ou plus).
 * Les fils de code (tests, commits) gardent le bilan demandé.
 */
export function bilanUtile({ out = '', outils = [], filCode = false } = {}) {
  const effets = outils.filter(outilAEffet);
  if (!effets.length) return false;
  if (effets.every(t => RE_ECRIT.test(nomCourt(t)) && RE_NOTES.test(cheminDe(t)))) return false;
  if (!filCode && String(out || '').trim().length >= 300) return false;
  return true;
}
export function consigneSansProgres(nb) {
  return `${MARQUEUR_SANS_PROGRES} : ${nb} suites automatiques d'affilée n'ont rien fait avancer (ni commit, ni fichier, ni outil utile). Jacquard arrête de relancer. N'utilise AUCUN outil (ils sont coupés pour ce tour). Écris seulement le bilan vérifié à partir de ce qui est dans ce fil : fait (avec sa preuve) / reste à faire et ce qui bloque, puis « Statut : PAS FINI », 15 lignes au plus.)`;
}

// ---------------------------------------------------------------- 1. Fils de code : tests, avis croisé
/** Fil de code : projet de type « code » ou chantier de jacquard-next. Jamais la conversation principale ni une tâche. */
export function estFilDeCode({ thread, project = null, chantier = false, task_id = null }) {
  if (!thread || task_id || thread.kind === 'coordinateur' || thread.kind === 'tache') return false;
  return !!chantier || project?.kind === 'code';
}

// Commandes de tests que le serveur accepte de relancer : forme simple, sans enchaînement ni redirection ni variable.
const RE_CMD_TEST = /^(node(\s+--[\w=-]+)*\s+[\w./-]*test[\w.-]*\.m?js|npm\s+(run\s+)?test(\s+--silent)?|npx\s+(vitest|jest)(\s+run)?|python3?\s+-m\s+pytest(\s+-q)?(\s+[\w./-]+)*|pytest(\s+-q)?(\s+[\w./-]+)*|go\s+test(\s+\.\/\.\.\.)?|cargo\s+test|make\s+test|bash\s+[\w./-]*test[\w.-]*\.sh|sh\s+[\w./-]*test[\w.-]*\.sh)$/;
/** Suite complète d'un dépôt Node (« npm test », « npm run test »). */
export const RE_SUITE_COMPLETE = /^npm\s+(run\s+)?test(\s+--silent)?$/;
const sure = c => !/[;&|`$<>(){}\\\n'"]/.test(c);
/**
 * Commandes de tests lancées par l'agent pendant le tour, que le serveur peut relancer telles quelles (forme simple ;
 * « cd <dossier du fil> && … » accepté). Au plus 3, la dernière d'abord retenue.
 */
export function commandesTestsDuTour(outils = [], dir = null) {
  const vues = [];
  for (const t of outils) {
    if (!estTest(t)) continue;
    let c = commandeDe(t).trim().replace(/\s+2>&1\s*$/, '');
    const m = c.match(/^cd\s+(\S+)\s*&&\s*(.+)$/);
    if (m) {
      if (!dir) continue;
      const r = relative(resolve(dir), resolve(dir, m[1]));
      if (r !== '' && (r.startsWith('..') || isAbsolute(r))) continue; // ailleurs que le dossier du fil : pas relancé
      if (r !== '') continue; // sous-dossier : forme trop variable, on n'essaie pas
      c = m[2].trim();
    }
    if (!sure(c.replace(/\s+2>&1$/, '')) || !RE_CMD_TEST.test(c)) continue;
    if (!vues.includes(c)) vues.push(c);
  }
  return vues.slice(-3);
}
/** Commande de tests du projet, détectée dans ses fichiers (package.json, pytest, go, cargo, Makefile), ou null. */
export function detecterTests(dir) {
  if (!dir || !existsSync(dir)) return null;
  const lire = f => { try { return readFileSync(join(dir, f), 'utf8'); } catch { return null; } };
  const pkg = lire('package.json');
  if (pkg) { try { const s = JSON.parse(pkg).scripts?.test; if (s && !/no test specified/.test(s)) return 'npm test --silent'; } catch {} }
  if (existsSync(join(dir, 'pytest.ini')) || /\[tool\.pytest/.test(lire('pyproject.toml') || '') || (existsSync(join(dir, 'tests')) && (existsSync(join(dir, 'setup.py')) || existsSync(join(dir, 'pyproject.toml'))))) return 'python3 -m pytest -q';
  if (existsSync(join(dir, 'go.mod'))) return 'go test ./...';
  if (existsSync(join(dir, 'Cargo.toml'))) return 'cargo test';
  if (/^test\s*:/m.test(lire('Makefile') || '')) return 'make test';
  return null;
}

// Point 21 Astrolab (07/12) : « Contrôle automatique : tests non relancés (bwrap: Can't mount tmpfs on
// /newroot/app/data/jacquard-next/node_modules: No such file or directory) » à chaque tour des chantiers de jacquard-next.
// data/jacquard-next/node_modules est un LIEN vers /app/node_modules ; le plan du bac le masque (enfant de data/), et le
// masquer suivait le lien : échec de bwrap, puis le codeur demandait à l’utilisateur de lancer ses tests. Comme argsBwrap
// (server/bac-isole.mjs) : un lien n'est jamais un point de montage (sa cible a ses propres règles : /app/node_modules
// est du dépôt en lecture), ni un chemin déjà caché sous un masque posé plus haut. Rien d'autre ne change : mêmes
// dossiers en écriture, même réseau coupé, mêmes masques sur les vrais dossiers et fichiers.
const estLien = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
/** Arguments de bubblewrap du contrôle des tests (pur sauf lecture du disque). fs : { allowWrite, denyRead }. */
export function argsBwrapTests(fs = {}, { dir, commande }) {
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--die-with-parent'];
  const ecr = (fs.allowWrite || []).filter(p => existsSync(p) && !estLien(p));
  for (const p of ecr) a.push('--bind', p, p);
  const sous = (p, base) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
  const masques = [];
  for (const p of [...(fs.denyRead || [])].sort()) {
    if (!existsSync(p) || estLien(p)) continue;
    if (masques.some(m => sous(p, m))) continue; // déjà caché par un masque plus haut
    let dossier = false; try { dossier = statSync(p).isDirectory(); } catch { continue; }
    if (dossier) { a.push('--tmpfs', p); masques.push(p); } else a.push('--ro-bind', '/dev/null', p);
  }
  a.push('--chdir', dir, '--', 'sh', '-c', commande);
  return a;
}

/**
 * Lance une commande de tests dans le dossier du fil, en bac à sable bubblewrap SANS réseau (même configuration que le
 * Bash de l'agent : il n'a pas plus de droits que l'agent lui-même). Hors Linux, ou sans bac à sable : pas lancé.
 * → { commande, code, sortie, vert, duree_ms } ou { commande, indisponible: 'raison' }.
 */
export function lancerCommandeTests({ commande, dir, sandbox = null, delai_s = 300, tmp = null, sansBac = false, signal = null }) {
  return new Promise(res => {
    if (!commande || !dir || !existsSync(dir)) return res({ commande, indisponible: 'dossier ou commande absents' });
    let bin = 'sh', args = ['-c', commande];
    if (!sansBac) {
      if (process.platform !== 'linux' || !sandbox) return res({ commande, indisponible: 'pas de bac à sable (Linux) : tests non relancés par Jacquard' });
      for (const p of sandbox.filesystem?.allowWrite || []) { try { mkdirSync(p, { recursive: true }); } catch {} }
      const a = argsBwrapTests(sandbox.filesystem || {}, { dir, commande });
      bin = 'bwrap'; args = a;
    }
    const t0 = Date.now();
    let c;
    const env = { PATH: process.env.PATH, HOME: tmp || dir, TMPDIR: tmp || undefined, LANG: 'C.UTF-8', CI: '1', NODE_OPTIONS: '' };
    // L'image NAS installe Chromium hors du HOME temporaire des tests.
    if (process.env.PLAYWRIGHT_BROWSERS_PATH) env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH;
    try { c = spawn(bin, args, { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return res({ commande, indisponible: e.message }); }
    let s = '', fini = false, horsDelai = false;
    const borne = x => (x.length > 80000 ? x.slice(0, 20000) + '\n…\n' + x.slice(-50000) : x);
    const finir = r => { if (fini) return; fini = true; clearTimeout(minuteur); signal?.removeEventListener?.('abort', tuer); res(r); };
    const tuer = () => { try { c.kill('SIGKILL'); } catch {} };
    const minuteur = setTimeout(() => { horsDelai = true; s +=`\n(arrêtée après ${delai_s} s)`; tuer(); }, delai_s * 1000);
    signal?.addEventListener?.('abort', tuer);
    c.stdout.on('data', x => { s = borne(s + x); });
    c.stderr.on('data', x => { s = borne(s + x); });
    c.on('error', e => finir({ commande, indisponible: /ENOENT/.test(e.message) ? `${bin} introuvable` : e.message }));
    c.on('close', code => {
      // bwrap absent ou refusé (espaces de noms interdits) : pas un échec des tests.
      if (bin === 'bwrap' && code !== 0 && /bwrap: (No permissions|Creating new namespace|setting up uid map|Can't)/.test(s)) return finir({ commande, indisponible: `bac à sable indisponible (${s.trim().split('\n')[0].slice(0, 120)})` });
      // Trop longs : on ne conclut pas « rouge » (ce serait relancer l'agent pour rien).
      if (horsDelai) return finir({ commande, indisponible: `tests trop longs (plus de ${delai_s} s)`, sortie: s });
      finir({ commande, code, sortie: s, vert: code === 0, duree_ms: Date.now() - t0 });
    });
  });
}
/** Contrôle automatique : relance les tests du tour (ou ceux du projet), s'arrête au premier rouge. */
// detecter : chercher la commande du projet si l'agent n'a lancé aucun test (pas pour les chantiers de Jacquard : sa suite
// complète est trop longue et demande le réseau ; l'agent y lance lui-même les tests qui comptent).
// parDefaut : commande lancée si l'agent n'a lancé aucun test pendant le tour (chantiers de Jacquard : tests ciblés du diff,
// 03/12 — sans elle le vérificateur jugeait sur le seul texte et réclamait des preuves, d'où un tour de plus).
export async function controleTests({ outils = [], dir, reglages = reglagesFin(), executer = lancerCommandeTests, sandbox = null, tmp = null, signal = null, detecter = true, parDefaut = null }) {
  const cmds = reglages.code.commande_tests ? [reglages.code.commande_tests] : commandesTestsDuTour(outils, dir);
  if (!cmds.length && detecter) { const d = detecterTests(dir); if (d) cmds.push(d); }
  if (!cmds.length && parDefaut) cmds.push(parDefaut);
  // Chantiers (10/12) : un « npm test » de l'agent (souvent refusé par le garde dans son bac) relançait la suite COMPLÈTE
  // ici : trop longue, dépendante du réseau, de Docker et de Chromium, donc rouge à chaque fois ; aucun chantier n'était
  // jamais « vert », donc jamais livré à la file next. La suite complète y est remplacée par les tests ciblés du diff.
  if (parDefaut && !detecter) { const l = cmds.map(c => (RE_SUITE_COMPLETE.test(c) ? parDefaut : c)); cmds.length = 0; for (const c of l) if (!cmds.includes(c)) cmds.push(c); }
  if (!cmds.length) return { aucun: true, resultats: [] };
  const resultats = [];
  for (const commande of cmds) {
    const r = await executer({ commande, dir, sandbox, tmp, delai_s: reglages.code.delai_tests_s, signal });
    resultats.push(r);
    if (r.indisponible || !r.vert) break;
  }
  const ind = resultats.find(r => r.indisponible);
  if (ind) return { indisponible: ind.indisponible, resultats };
  return { vert: resultats.every(r => r.vert), resultats, rouge: resultats.find(r => !r.vert) || null };
}
const queue = (t, k) => { const s = String(t || '').trimEnd(); return s.length > k ? '(…)\n' + s.slice(-k) : s; };
/** Texte du contrôle automatique pour les preuves et le contrôleur. */
export function texteControle(c, { git = null } = {}) {
  const l = ['## Contrôle automatique de Jacquard (tests relancés par le serveur, en bac à sable)'];
  if (!c || c.aucun) l.push('Aucune commande de tests connue pour ce projet (ni lancée pendant le tour, ni détectée).');
  else if (c.indisponible) l.push(`Tests non relancés : ${c.indisponible}.`);
  else for (const r of c.resultats) l.push(`\`${r.commande}\` → ${r.vert ? 'VERT' : `ROUGE (code ${r.code})`} en ${Math.round((r.duree_ms || 0) / 1000)} s\n${queue(r.sortie, r.vert ? 600 : 2500)}`);
  if (git) l.push(`Git : ${git.sales ? `${git.sales} fichier(s) non commité(s)` : 'rien de non commité'}`);
  return l.join('\n');
}
export function consigneTestsRouges({ n: k, max, rouge }) {
  return `${MARQUEUR_TESTS} — relance ${k}/${max} : Jacquard a relancé lui-même les tests après ton tour, ils échouent. Commande : \`${rouge?.commande}\` (code ${rouge?.code}). Fin de la sortie :\n\`\`\`\n${queue(rouge?.sortie, 3000)}\n\`\`\`\nCorrige la cause (pas le test, sauf s'il est faux : dis-le alors), relance cette commande toi-même, commite, puis termine par ton bilan avec « Statut : TERMINÉ » ou « PAS FINI ».${k >= max ? ' C\'est la DERNIÈRE relance automatique.' : ''})`;
}

/**
 * Modèles de l'avis croisé : un AUTRE fournisseur que celui qui a codé d'abord (Claude → Gemini/Codex, Gemini → Claude),
 * le même fournisseur (autre modèle) seulement en dernier recours. Rend des « fournisseur:modèle ».
 */
export function modelesCroises(codeur, { reglages = reglagesFin(), types = {}, byId, modeleAuteur, secours = [], accepte = () => true } = {}) {
  const c = reglages.code;
  const id = String(codeur || '');
  const specifique = c.avis?.[id];
  const liste = [...new Set([].concat(specifique || c.avis_ordre, specifique ? [] : secours).map(selectionModele))];
  const famille = x => types[x] || x;
  const valides = liste.filter(sel => {
    const [fid, modele] = sel.split(':');
    if (!byId) return true;
    const p = byId[fid];
    if (!p || p.actif === false || !accepte(p, modele || p.modele_defaut)) return false;
    if (famille(fid) !== famille(id)) return true;
    const exact = modele || p.modele_defaut;
    return !memeModele(exact, modeleAuteur) && !memeModele(modeleAuteur, exact);
  });
  if (specifique) return valides;
  return [...valides.filter(s => famille(s.split(':')[0]) !== famille(id)),
    ...valides.filter(s => famille(s.split(':')[0]) === famille(id))];
}

/**
 * Ce que l'exécutant a réellement LANCÉ pendant son dernier tour (06/12, fiche 90adae2843c0 : « Vérification : complet ✓ »
 * alors que Bash était coupé et qu'aucun test n'avait tourné ; le vérificateur, lui, ne fait que lire). extraits = relevé
 * du serveur pour le tour (extraitsTour : commandes de tests et leur sortie). → { statut, tests, echecs, attendus, libelle } :
 * statut « executee » (des tests ont tourné) ou « lecture_seule » (aucun) ; attendus = la consigne ou le rapport parle de tests.
 */
export function executionDuTour(extraits = [], { consigne = '', rapport = '' } = {}) {
  const tests = (extraits || []).filter(x => x?.type === 'tests');
  const echecs = tests.filter(x => x.erreur).length;
  const attendus = /\btests?\b|npm test|pytest|vitest|jest/i.test(`${consigne}\n${rapport}`);
  if (tests.length) return { statut: 'executee', tests: tests.length, echecs, attendus, libelle: `tests lancés par l’exécutant : ${tests.length}${echecs ? ` (${echecs} en échec)` : ''}` };
  return { statut: 'lecture_seule', tests: 0, echecs: 0, attendus, libelle: attendus ? 'aucun test lancé par l’exécutant (vérification en lecture seule)' : 'aucune commande de test lancée' };
}
