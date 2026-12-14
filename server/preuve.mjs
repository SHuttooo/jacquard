// Pas de « fait » sans preuve, pour les FILS (audit du 29/11, axe 5 ; priorité de l’utilisateur : « il dit fait sans vérifier »).
// Les tâches ont déjà leur vérificateur (runner.verifier, rôle « verification »). Ici, les fils délégués (lancer_fil,
// ouvrir_fil) et les fils de chantier : quand un tour se termine sur une réponse qui ANNONCE un résultat (fait, corrigé,
// livré, en service, tests OK, commit…), le serveur rassemble lui-même les preuves qu'il peut lire sans agent (git du
// chantier, sorties de tests vues pendant le tour, livrer_chantier, commit en service), et un PETIT modèle (Haiku ; à
// défaut Gemini Flash) répond court : vérifié / non vérifié + ce qui manque.
// Effets (runner.mjs) : badge sous la réponse et dans le compte rendu au coordinateur ; si non vérifié, UNE relance du
// fil avec ce qui manque (jamais de boucle). Coût borné : entrée tronquée, sortie de deux lignes. Réglage « preuve » de
// jacquard.yaml ou local.yaml (actif: false pour couper), pas dans regles.yaml.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, lstatSync, mkdirSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { candidatsDuRole, selectionModele } from './moteurs-par-role.mjs';
import { chaineDeFond, texteBascule, secoursPermis, estQuota } from './fond-secours.mjs';

export const MARQUEUR_RELANCE = '(Vérification de preuve';
export const BADGE_OK = '✓ Vérifié';
export const BADGE_KO = '⚠ Non vérifié';

/** Réglages (section « preuve » de jacquard.yaml / local.yaml) avec leurs valeurs par défaut. */
export function reglagesPreuve(r = {}) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
  return {
    actif: r.actif !== false && process.env.JACQUARD_PREUVE !== '0',
    relance: r.relance !== false,
    // « fournisseur:modèle » à essayer dans l'ordre ; « antigravity:flash » = la famille Flash (ou Lite) annoncée par agy.
    modeles: Array.isArray(r.modeles) && r.modeles.length ? r.modeles.map(selectionModele) : ['claude:haiku', 'antigravity:flash'],
    reponse_max_car: n(r.reponse_max_car, 6000),
    preuves_max_car: n(r.preuves_max_car, 6000),
    delai_s: n(r.delai_s, 120),
  };
}

// Annonce d'un résultat : verbes d'achèvement à la 1re personne ou au passif, livraison, mise en service, tests verts,
// commit. Volontairement large : le petit modèle tranche ensuite. Une réponse qui n'annonce rien n'est pas contrôlée.
const D = String.raw`(?<![\p{L}\p{N}_])`, F = String.raw`(?![\p{L}\p{N}_])`;
const RE_ANNONCE = new RegExp([
  String.raw`${D}(c'|c’)est (fait|corrigé|réglé|livré|en service|terminé|bon|prêt)${F}`,
  String.raw`${D}(j'ai|j’ai|on a|nous avons)\s+(bien\s+|déjà\s+|tout\s+)?(fait|corrigé|réglé|livré|commité|commit|poussé|fusionné|déployé|ajouté|créé|modifié|réparé|implémenté|terminé|fini|testé|vérifié|lancé les tests|mis en service|appliqué|écrit|remplacé|supprimé)`,
  String.raw`${D}(est|sont|a été|ont été)\s+(bien\s+)?(fait|faite|faits|corrigée?s?|réglée?s?|livrée?s?|en service|déployée?s?|fusionnée?s?|commitée?s?|terminée?s?|implémentée?s?|ajoutée?s?|réparée?s?)${F}`,
  String.raw`${D}tests?\s+(ok|verts?|passent|passés|réussis?|au vert)${F}`,
  String.raw`${D}(\d+\s*(\/\s*\d+\s*)?tests?\s+(ok|verts?|passent|réussis?))${F}`,
  String.raw`${D}(tout passe|tous les tests passent|aucun échec)${F}`,
  String.raw`${D}commits?\s+[0-9a-f]{7,40}${F}`,
  String.raw`${D}livr(é|ée|és|ées|aison faite|aison réussie)${F}`,
  String.raw`${D}en service${F}`,
  String.raw`(^|\n)\s*(✓|✅)\s*\S`,
  String.raw`${D}(terminé|fini|réglé|corrigé|livré)\s*[.!:]`,
].join('|'), 'iu');

/** Vrai si la réponse annonce un résultat (et n'est pas seulement une question ou une réponse courte sans fait). */
export function annonceResultat(texte) {
  const t = String(texte || '').trim();
  if (t.length < 20) return false;
  if (!RE_ANNONCE.test(t)) return false;
  // Une simple question en retour (« Veux-tu que je … ? ») sans rien d'autre n'est pas une annonce.
  const phrases = t.split(/(?<=[.!?])\s+/).filter(Boolean);
  if (phrases.length <= 2 && /\?\s*$/.test(t) && !/\b(fait|corrigé|livré|commit)\b/i.test(phrases[0] || '')) return false;
  return true;
}

/** Dernière ligne « Statut : … » de la réponse : 'termine', 'pas_fini' ou null. */
export function dernierStatut(texte) {
  const l = [...String(texte || '').matchAll(/(?:^|\n)[\s>*_-]*statut\s*[:：]\s*\**\s*(termin[ée]e?|pas\s+fini|bloqu[ée]e?)/giu)];
  if (!l.length) return null;
  return /^termin/i.test(l[l.length - 1][1]) ? 'termine' : 'pas_fini';
}

/** Ce tour mérite-t-il un contrôle de preuve ? (fil délégué ou de chantier, pas une tâche, pas le coordinateur). */
export function doitVerifier({ thread, task_id = null, kind = 'chat', texte = '', interrompu = null, arret = null, erreur = false, chantier = false, reglages = reglagesPreuve() }) {
  if (!reglages.actif || !thread || task_id || kind !== 'chat' || thread.kind === 'coordinateur' || thread.kind === 'tache') return false;
  if (interrompu || arret || erreur) return false;
  if (!thread.parent_thread_id && !chantier) return false;
  // 01/12 (oral d'anglais) : une réponse qui se déclare elle-même « Statut : PAS FINI » n'annonce pas un travail fini ; le
  // contrôle (et sa relance « pour apporter la preuve ») partait sur « J'ai fait générer le PowerPoint… », phrase qui
  // expliquait justement pourquoi le résultat était raté. Rien de faux à attraper : pas de contrôle.
  if (dernierStatut(texte) === 'pas_fini') return false;
  return annonceResultat(texte);
}

const RE_TEST = /(\bnpm (run )?test\b|\bnode\b[^\n]*\b(scripts\/)?test[-\w]*\.m?js\b|test-un\.sh|\bpytest\b|\bvitest\b|\bjest\b|\bgo test\b|\bcargo test\b|\bmake test\b|tests-integration)/i;
/** Chemins de fichiers cités dans un texte (entre accents graves, ou mots avec une extension connue) → état vu sur le disque. */
const EXT_CITEES = 'pdf|pptx|docx|xlsx|odt|ods|odp|md|txt|csv|png|jpe?g|svg|gif|webp|mp4|mp3|wav|zip|py|mjs|cjs|js|ts|json|ya?ml|html|css|typ|stl|step|blend';
const RE_CITE = new RegExp('`([^`\\n]{2,200}?\\.(?:' + EXT_CITEES + '))`|(?:^|[\\s(«"\'])((?:[\\w.~-]+/)*[\\w.-]+\\.(?:' + EXT_CITEES + '))(?=[\\s),.;:»"\']|$)', 'gim');
export function fichiersCites(texte, bases = [], debut = null, max = 12) {
  const vus = new Set(); const out = [];
  const t0 = debut ? Date.parse(debut) : NaN;
  for (const m of String(texte || '').matchAll(RE_CITE)) {
    const c = (m[1] || m[2] || '').trim(); if (!c || vus.has(c) || /^https?:/i.test(c)) continue; vus.add(c);
    let trouve = null;
    for (const b of bases) {
      const p = isAbsolute(c) ? c : resolve(b, c); const r = relative(b, p);
      if (!r || r.startsWith('..') || isAbsolute(r)) continue;
      try { const st = statSync(p); if (st.isFile()) { trouve = st; break; } } catch {}
    }
    const h = trouve ? new Date(trouve.mtimeMs).toISOString().slice(11, 16) : '';
    const quand = trouve && Number.isFinite(t0) ? (trouve.mtimeMs >= t0 - 2000 ? ', ÉCRIT PENDANT CE TOUR' : ', avant ce tour') : '';
    out.push({ chemin: c, etat: !trouve ? 'INTROUVABLE dans le dossier du fil' : `existe (${trouve.size} octets, modifié à ${h} UTC${quand})` });
    if (out.length >= max) break;
  }
  return out;
}

/** Commande d'un appel d'outil (Bash, PowerShell, commande de jacquard-fichiers), ou ''. */
export const commandeDe = t => String(t?.input?.command ?? t?.input?.commande ?? t?.input?.cmd ?? '');
export const estTest = t => RE_TEST.test(commandeDe(t));
export const estLivraison = t => /livrer_chantier/.test(String(t?.name || ''));

function git(args, cwd) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim(); } catch { return null; }
}
// Fichiers que le bac à sable de Bash masque ou crée (03/12, souci 13) : .env*, *credentials*, dossiers de réglages des
// moteurs (.claude/, .codex/, .gemini/, .jacquard/, .ssh/). Le bac les remplace par /dev/null ou crée un fichier vide comme
// point de montage : « git status » les montre modifiés ou non suivis alors que l'agent n'y a pas touché. Jamais une preuve
// de changement, ni un reproche (relance du 03/12 pour un « .credentials.json modifié »).
export const RE_MASQUE_BAC = /(^|\/)(\.env[^/]*|[^/]*credentials[^/]*)$|(^|\/)\.(claude|codex|gemini|jacquard|ssh)(\/|$)/i;
/** Chemin d'une ligne de « git status --porcelain » / « --short » (renommage : la cible ; guillemets retirés). */
// Pas de slice(3) : la sortie de git() est rognée, la 1re ligne perd son espace de tête (« M a.txt » au lieu de « M a.txt »).
export const cheminStatut = l => String(l).replace(/^\s*[MADRCUT?! ]{1,2}\s/, '').replace(/^.* -> /, '').replace(/^"(.*)"$/, '$1').replace(/\\/g, '/');
/**
 * Lignes de statut git sans les artefacts du bac : { gardees, masquees }. Second audit du 03/12 (défaut 17) : seuls les
 * fichiers NON SUIVIS (« ?? ») au nom du bac sont écartés, et un fichier SUIVI au nom du bac seulement s'il est un artefact
 * connu dans dir (périphérique /dev/null monté par-dessus). Une vraie modification d'un fichier suivi (.env.example,
 * x-credentials.mjs, .claude/settings.json…) reste visible.
 */
export function statutSansBac(lignes = [], dir = null) {
  const gardees = [], masquees = [];
  const artefact = l => {
    const c = cheminStatut(l);
    if (!RE_MASQUE_BAC.test(c)) return false;
    if (/^\s*\?\?\s/.test(String(l))) return true;
    if (!dir) return false;
    try { return lstatSync(join(dir, c)).isCharacterDevice(); } catch { return false; }
  };
  for (const l of lignes) if (l && String(l).trim()) (artefact(l) ? masquees : gardees).push(l);
  return { gardees, masquees };
}
/** Une branche de ce nom existe-t-elle ? Essaie le nom tel quel, puis chantier/<nom> : nom complet (refs/heads/…) ou null. */
export function brancheExistante(depot, nom) {
  const n = String(nom || '').replace(/^refs\/heads\//, '');
  if (!depot || !n) return null;
  for (const c of [n, `chantier/${n}`, n + '/travail', `chantier/${n}/travail`]) if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${c}`], depot)) return `refs/heads/${c}`;
  return null;
}
/** Derniers fichiers touchés dans un dépôt (non commités d'abord, puis ceux des derniers commits) : [{ chemin, quand }]. */
export function fichiersGitRecents(dir, n = 5) {
  if (!dir || !existsSync(join(dir, '.git'))) return [];
  const out = [];
  const maintenant = new Date().toISOString();
  for (const l of statutSansBac((git(['status', '--porcelain', '--untracked-files=normal'], dir) || '').split('\n'), dir).gardees) out.push({ chemin: join(dir, cheminStatut(l)), quand: maintenant });
  let quand = null;
  for (const l of (git(['log', '-10', '--name-only', '--format=@%cI'], dir) || '').split('\n')) {
    if (l.startsWith('@')) { quand = l.slice(1); continue; }
    if (l.trim()) out.push({ chemin: join(dir, l.trim()), quand: quand || '' });
  }
  const vus = new Set();
  return out.filter(x => !vus.has(x.chemin) && vus.add(x.chemin)).slice(0, n);
}
const coupe = (t, n) => { const s = String(t || ''); return s.length > n ? `${s.slice(0, Math.round(n * 0.3))}\n(…)\n${s.slice(-Math.round(n * 0.7))}` : s; };

const dansDepot = d => d && existsSync(d) && git(['rev-parse', '--is-inside-work-tree'], d) === 'true';

/** Vérifie les branches et les commits cités dans les dépôts accessibles au serveur. */
export function releveGitCites(texte, { dossierGit, racine, branchePrincipale } = {}) {
  const sansLiens = String(texte).replace(/\]\([^)]*\)|https?:\/\/\S+|#\/\S+|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ');
  // Branches citées par leur nom (chantier/<id>, refs/heads/…) : vérifiées comme branches, jamais comme des commits.
  const branchesCitees = [...new Set((sansLiens.match(/(?:refs\/heads\/)?\bchantier\/[\w.-]+(?:\/travail)?/g) || []).map(b => b.replace(/^refs\/heads\//, '').replace(/[.]+$/, '')))].slice(0, 5);
  // Hash : pas ceux qui font partie d'un nom de branche ou de chemin (« chantier/acead7c5 » : id du fil, pas un commit).
  const hashes = [...new Set((sansLiens.replace(/(?:refs\/heads\/)?\bchantier\/[\w.-]+(?:\/travail)?/g, ' ').match(/(?<![\w/.-])[0-9a-f]{7,40}\b/g) || []).filter(h => /[a-f]/.test(h) && /\d/.test(h)))].slice(0, 5);
  if (!branchesCitees.length && !hashes.length) return [];
  const depots = [...new Set([dossierGit, racine])].filter(dansDepot);
  if (!depots.length) return [];
  const depot = depots.includes(racine) ? racine : depots[0];
  const lignes = [];
  if (branchesCitees.length) {
    lignes.push('## Branches citées dans la réponse (vérifiées par le serveur)');
    for (const b of branchesCitees) {
      const d = depots.find(x => brancheExistante(x, b));
      const ref = d && brancheExistante(d, b);
      lignes.push(ref ? `- ${b} : EXISTE (${ref}, dernier commit ${git(['log', '-1', '--format=%h %s', ref], d)?.slice(0, 90) || '?'})` : `- ${b} : INTROUVABLE (ni refs/heads/${b} ni refs/heads/chantier/${b})`);
    }
  }
  if (hashes.length) {
    const principale = branchePrincipale || git(['rev-parse', '--abbrev-ref', 'HEAD'], depot) || 'master';
    lignes.push(`## Commits cités dans la réponse (dépôts du fil et de service, branche en service = ${principale})`);
    for (const h of hashes) {
      let sha = null;
      const source = depots.find(d => {
        const oid = git(['rev-parse', '--verify', h], d);
        if (!oid?.startsWith(h) || git(['cat-file', '-t', oid], d) !== 'commit') return false;
        sha = oid;
        return true;
      });
      if (!source) {
        // Un id court peut être celui d'une branche (chantier/<id du fil>) : c'est alors une branche, pas un commit absent.
        const d = depots.find(x => brancheExistante(x, h)), ref = d && brancheExistante(d, h);
        lignes.push(ref ? `- ${h} : pas un commit, c'est la BRANCHE ${ref.replace(/^refs\/heads\//, '')} (${ref}, existe)` : `- ${h} : INTROUVABLE (ni commit ni branche)`);
        continue;
      }
      const dans = b => git(['merge-base', '--is-ancestor', sha, b], depot) !== null;
      const sujet = git(['log', '-1', '--format=%s', sha], source) || '';
      const ou = [git(['rev-parse', '--verify', '--quiet', 'next'], depot) && dans('next') ? 'dans next' : null, dans(principale) ? 'EN SERVICE' : 'pas en service'].filter(Boolean).join(', ');
      lignes.push(`- ${h} « ${sujet.slice(0, 80)} » : existe, ${ou}`);
    }
  }
  return lignes;
}

/**
 * Preuves que le serveur peut lire LUI-MÊME, sans agent :
 * - git du dossier du fil (chantier de jacquard-next, ou dossier de travail s'il est un dépôt) : commits faits pendant le
 *   tour, fichiers non commités, commits pas encore livrés dans next ;
 * - pour chaque hash cité dans la réponse : existe-t-il, est-il dans le chantier, dans next, en service (branche active) ;
 * - sorties des tests lancés pendant le tour (fin de la sortie) et résultat de livrer_chantier ;
 * - fichiers écrits pendant le tour.
 */
export function collecterPreuves({ texte = '', outils = [], extraits = [], dossierGit = null, racine = null, debut = null, branchePrincipale = null, max = 6000, accords = [], perimetre = '', etatChantier = null, nextAvant = null }) {
  const lignes = [];
  // Périmètre strict (#16) : la comparaison demande / diff passe EN TÊTE (jamais coupée par la troncature).
  if (perimetre) lignes.push(perimetre);
  // Souci 13 (03/12) : tout ce qui suit est lu par le SERVEUR dans le vrai dépôt (hors du bac à sable de l'agent).
  if (dansDepot(dossierGit)) {
    const br = git(['rev-parse', '--abbrev-ref', 'HEAD'], dossierGit);
    const ref = br && br !== 'HEAD' ? git(['symbolic-ref', '-q', 'HEAD'], dossierGit) : null;
    // nextAvant (03/12) : les commits DÉJÀ atteignables depuis next au début du tour (next fusionné pendant le tour : notes
    // de version, CHANGELOG.md…) ne sont pas ceux du fil. Un commit fait pendant le tour ne l'est jamais : commits directs,
    // branche annexe fusionnée et fusions restent tous listés. Sans nextAvant : tout, comme avant.
    const horsNext = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(nextAvant || '')) && git(['cat-file', '-t', String(nextAvant)], dossierGit) === 'commit' ? ['--not', String(nextAvant)] : [];
    const commits = debut ? git(['log', `--since=${debut}`, '--format=%h %ad %s', '--date=format:%d/%m %H:%M', '-15', 'HEAD', ...horsNext], dossierGit) : null;
    const dernier = git(['log', '-3', '--format=%h %ad %s', '--date=format:%d/%m %H:%M'], dossierGit);
    const { gardees: sales, masquees } = statutSansBac((git(['status', '--porcelain', '--untracked-files=normal'], dossierGit) || '').split('\n'), dossierGit);
    lignes.push(`## Git du dossier du fil, lu par le serveur hors du bac à sable (fait foi) : ${dossierGit}, branche ${br || '?'}${ref ? ` (${ref}, existe)` : ''}`);
    lignes.push(`Commits faits pendant ce tour : ${commits ? `\n${commits}` : 'AUCUN'}`);
    if (!commits && dernier) lignes.push(`Derniers commits (avant ce tour) :\n${dernier}`);
    if (commits) { const stat = git(['diff', '--shortstat', `HEAD~${Math.min(commits.split('\n').length, 15)}`, 'HEAD'], dossierGit); if (stat) lignes.push(`Changements de ces commits : ${stat}`); }
    lignes.push(`Fichiers modifiés non commités : ${sales.length ? `${sales.length} (${sales.slice(0, 8).join(', ')})` : 'aucun'}`);
    if (masquees.length) lignes.push(`Ignorés (fichiers masqués ou créés par le bac à sable, pas des changements de l'agent) : ${masquees.slice(0, 5).map(cheminStatut).join(', ')}`);
    if (git(['rev-parse', '--verify', '--quiet', 'next'], dossierGit) && br && br.startsWith('chantier/')) {
      lignes.push(`Commits du chantier pas encore livrés dans next : ${git(['rev-list', '--count', `next..${br}`], dossierGit) ?? '?'}`);
    }
  } else if (dossierGit) lignes.push(`## Git : le dossier du fil n'est pas un dépôt git (${dossierGit})`);
  // Bonus souci 13 : état du chantier déjà calculé par le serveur (etat_chantiers › ton_chantier), joint tel quel.
  if (etatChantier) lignes.push(`## État du chantier (etat_chantiers, calculé par le serveur)\n${coupe(typeof etatChantier === 'string' ? etatChantier : JSON.stringify(etatChantier), 900)}`);
  lignes.push(...releveGitCites(texte, { dossierGit, racine, branchePrincipale }));
  if (racine && dansDepot(racine)) {
    const principale = branchePrincipale || git(['rev-parse', '--abbrev-ref', 'HEAD'], racine);
    const service = git(['log', '-1', '--format=%h %ad %s', '--date=format:%d/%m %H:%M'], racine);
    if (service) lignes.push(`## En service (${principale}) : ${service}`);
  }
  // Ce que le tour a réellement fait.
  const tests = outils.filter(estTest), livr = outils.filter(estLivraison);
  const ecrits = [...new Set(outils.map(t => t.fichier || (/^(Write|Edit|MultiEdit|ecrire_fichier|modifier_fichier)$/.test(String(t.name || '').replace(/^mcp__[^_]+__/, '')) ? String(t.input?.file_path || t.input?.chemin || '') : '')).filter(Boolean))];
  const cmds = extraits.filter(x => x.type === 'commande');
  lignes.push(`## Pendant ce tour : ${outils.length} appel(s) d'outil, ${tests.length} lancement(s) de tests, ${cmds.length} autre(s) commande(s) avec sortie, ${livr.length} livraison(s), ${ecrits.length} fichier(s) écrit(s), ${accords.length} commande(s) exécutée(s) par Jacquard après accord de l’utilisateur`);
  if (ecrits.length) lignes.push(`Fichiers écrits : ${ecrits.slice(0, 12).join(', ')}`);
  // Fichiers CITÉS dans la réponse (01/12, oral d'anglais : PDF et pptx produits par un script du bac à sable et par
  // convertir_document, jugés absents puis « hors périmètre » faute de Write) : le serveur regarde s'ils existent et s'ils
  // ont été écrits pendant le tour, dans le dossier du fil (ou à la racine), jamais au-dehors.
  const cites = fichiersCites(texte, [dossierGit, racine].filter(Boolean), debut);
  if (cites.length) lignes.push(`## Fichiers cités dans la réponse (vus par le serveur)\n${cites.map(c => `- ${c.chemin} : ${c.etat}`).join('\n')}`);
  // Lectures (01/12, fils sans Bash : chercheur, designer, rédacteur jugés « non vérifiés » alors que leurs sources
  // étaient lues) : pages web, téléchargements, recherches, fichiers et mails lus pendant le tour, avec le début du résultat.
  const RE_LECTURE = /^(WebFetch|WebSearch|Read|Grep|Glob|telecharger|lire_fichier|lecture_rapide|chercher_mails|lire_mail|chercher_drive|lire_fichier_drive|drive_lister_recents|sheets_lire|lire_agenda|chercher_conversations|chercher_archive|lire_fil|lire_youtube|chercher_youtube|navigateur_voir|navigateur_aller|recherche_web)$/;
  const lectures = outils.filter(t => !t.error && RE_LECTURE.test(String(t.name || '').replace(/^mcp_{1,2}[\w-]+?_{1,2}(?=[a-z])/i, '')));
  if (lectures.length) {
    const cible = t => String(t.input?.url ?? t.input?.query ?? t.input?.file_path ?? t.input?.chemin ?? t.input?.pattern ?? t.input?.recherche ?? t.input?.q ?? t.input?.fil ?? t.input?.id ?? '').slice(0, 160);
    lignes.push(`## Sources lues pendant ce tour (${lectures.length})\n${lectures.slice(-8).map(t => `- ${String(t.name).replace(/^mcp_{1,2}[\w-]+?_{1,2}(?=[a-z])/i, '')} « ${cible(t)} »${t.result ? ` → ${coupe(String(t.result).replace(/\s+/g, ' '), 220)}` : ''}`).join('\n')}`);
  }
  // Actions de Jacquard faites par l'agent (message à un autre fil, carte, fil lancé, document converti…) et CONTENU écrit
  // (01/12 : « la confirmation envoyée au fil Jacquard n'est pas prouvée », « le contenu de la ligne 8 n'apparaît pas »).
  const RE_ACTION = /^(ecrire_a_un_fil|ecrire_a_un_projet|lancer_fil|proposer_envoi|brouillon_mail|proposer_evenement|programmer_rappel|noter_amelioration|signaler_bug_harnais|afficher_fichier|convertir_document|generer_image|diagramme|image_traiter|video_monter|pdf_operation|demander_a_utilisateur|demander_dossier|plan_du_fil|brouillon|utiliser_outil)$/;
  const nomCourt = t => String(t.name || '').replace(/^mcp_{1,2}[\w-]+?_{1,2}(?=[a-z])/i, '');
  const actions = outils.filter(t => RE_ACTION.test(nomCourt(t)));
  if (actions.length) lignes.push(`## Actions de Jacquard pendant ce tour (${actions.length})\n${actions.slice(-8).map(t => `- ${nomCourt(t)}${t.error ? ' (EN ERREUR)' : ''} ${coupe(JSON.stringify(t.input || {}), 160)}${t.result ? ` → ${coupe(String(t.result).replace(/\s+/g, ' '), 160)}` : ''}`).join('\n')}`);
  // Rendus regardés par Claude pour un agent qui ne voit pas les images (convertir_document, regard_claude, 01/12 nuit :
  // « NON VÉRIFIÉ : planche PNG jamais regardée » alors que Gemini ne peut pas l'ouvrir) : l'avis vaut regard de la planche.
  const regards = outils.filter(t => !t.error && nomCourt(t) === 'convertir_document' && /"regard_claude"\s*:\s*\{[^}]*"avis"/.test(String(t.result || '')));
  if (regards.length) lignes.push(`## Rendus regardés par Claude pour l'agent (il ne voit pas les images ; vaut vérification visuelle)\n${regards.slice(-4).map(t => { const r = String(t.result); const i = r.indexOf('"regard_claude"'); return `- ${coupe(r.slice(i, i + 700).replace(/\\n/g, ' ').replace(/\s+/g, ' '), 600)}`; }).join('\n')}`);
  const contenus = outils.filter(t => !t.error && /^(Write|Edit|MultiEdit)$/.test(String(t.name || '')) && (t.input?.content || t.input?.new_string));
  if (contenus.length) lignes.push(`## Contenu écrit (extraits)\n${contenus.slice(-4).map(t => `- ${t.input.file_path || '?'} : « ${coupe(String(t.input.new_string ?? t.input.content).replace(/\s+/g, ' '), 300)} »`).join('\n')}`);
  // Audit du 30/11 : sorties des autres commandes (python, pdfinfo, ls…) et des commandes exécutées par Jacquard après accord.
  for (const x of cmds.slice(-4)) lignes.push(`### Commande : « ${String(x.commande || '').slice(0, 200)} »${x.erreur ? ' (en erreur)' : ''}\n${coupe(x.sortie, 700)}`);
  for (const a of accords.slice(-4)) lignes.push(`### Exécuté par Jacquard après accord de l’utilisateur (${String(a.le || '').slice(11, 16)})\n${coupe(a.texte, 1200)}`);
  for (const x of extraits.filter(x => x.type !== 'commande').slice(-4)) lignes.push(`### ${x.type === 'livraison' ? 'livrer_chantier' : 'Tests'} : \`${String(x.commande || '').slice(0, 200)}\`${x.erreur ? ' (en erreur)' : ''}\n${coupe(x.sortie, 1500)}`);
  return coupe(lignes.join('\n'), max);
}

const SYSTEME = `Tu contrôles une annonce de résultat d'un agent, à partir de PREUVES rassemblées par le serveur (git, sorties de tests et de commandes, livraison, commandes exécutées par Jacquard après l'accord de l’utilisateur : leur sortie vaut preuve comme si l'agent les avait lancées). Tu ne crois pas l'agent sur parole : une annonce (fait, corrigé, livré, en service, tests OK, commit) est vérifiée seulement si une preuve la confirme. Une annonce prudente (« pas encore testé », « reste à faire ») n'est pas un problème. Réponds en DEUX lignes, rien d'autre :
ligne 1 : VÉRIFIÉ ou NON VÉRIFIÉ
ligne 2 : Manque : <ce qui manque, concret, 200 caractères au plus> (ou « Manque : rien »)
Git : tu juges l'état git (branches, commits, fichiers modifiés) UNIQUEMENT sur les sections git des preuves, lues par le serveur dans le vrai dépôt, hors du bac à sable de l'agent : elles font foi. Ce que l'agent dit avoir vu dans son propre git status ne compte pas. Une branche existe si les preuves le disent (nom complet, ex. chantier/<id> ou refs/heads/…) ; un id de fil n'est pas un commit. Les fichiers masqués par le bac à sable (.env*, *credentials*, .claude/…) ne sont jamais un changement à reprocher.
Périmètre strict : l'agent ne modifie QUE ce qui est demandé. Si la section « Périmètre » des preuves montre un changement que la demande ne vise pas (fichier ou élément retiré, fichier touché sans rapport avec la demande), réponds NON VÉRIFIÉ et « Manque : hors périmètre : <liste> », même si le reste est prouvé.
Le périmètre est le dossier du PROJET entier, pas seulement donnees/ : un fichier créé ou écrit dans le projet à un chemin que la demande donne (ex. architecture/ARCHITECTURE.md), ou pour faire ce qu'elle demande, n'est jamais hors périmètre. Les consignes de rôle (« écris tes plans dans donnees/ ») sont des habitudes, pas des limites : ne juge jamais hors périmètre un fichier parce qu'il est en dehors de donnees/. Hors périmètre = un changement que la demande ne vise pas (élément retiré, fichier sans rapport avec elle).`;
export const SYSTEME_PREUVE = SYSTEME;

/** Lit la réponse courte du modèle : { verifie, manque } ; null si illisible. */
export function lireVerdict(texte) {
  const t = String(texte || '').trim();
  if (!t) return null;
  let oui, manque = '';
  if (t.startsWith('{')) {
    // Objet plat strict. JSON.parse seul accepterait deux clés verifie contradictoires.
    let j;
    try { j = JSON.parse(t); } catch { return null; }
    const cles = Object.keys(j);
    const champs = t.match(/"(?:\\.|[^"\\])*"\s*:/g) || [];
    if (champs.length !== cles.length || cles.some(k => !['verifie', 'manque'].includes(k))
      || typeof j.verifie !== 'boolean' || ('manque' in j && typeof j.manque !== 'string')) return null;
    oui = j.verifie;
    manque = (j.manque || '').trim();
  } else {
    const [titre, suite, ...reste] = t.split(/\r?\n/);
    const verdict = titre.trim().replace(/^\*\*(.+)\*\*$/, '$1').trim();
    if (reste.length || !/^(?:(?:non|pas)[\s-]+)?v[ée]rifi[ée]$/iu.test(verdict)) return null;
    oui = /^v/i.test(verdict);
    if (suite !== undefined) {
      const m = suite.trim().match(/^manque\s*:\s*(.+)$/iu);
      if (!m) return null;
      manque = m[1].trim();
    }
  }
  if (/^rien\.?$/i.test(manque)) manque = '';
  const hp = /hors[\s-]*p[ée]rim[eè]tre/iu.test(manque);
  if (oui && manque && !hp) return null;
  return { verifie: oui && !hp, manque: manque.slice(0, 300), ...(manque.length > 300 ? { manque_tronque: true } : {}), ...(hp ? { hors_perimetre: true } : {}) };
}

/** Raison courte d'un échec de moteur (une ligne, 160 caractères au plus) ; binaire absent = message clair. */
export function raisonCourte(m) {
  const t = String(m?.message ?? m ?? '').replace(/\s+/g, ' ').trim();
  if (/introuvable/i.test(t)) return t.slice(0, 160);
  if (/ENOENT/i.test(t)) return 'binaire introuvable (ENOENT)';
  if (/TimeoutError|aborted due to timeout|operation was aborted/i.test(t)) return 'délai dépassé';
  return t.slice(0, 160) || 'erreur sans message';
}
/** Ligne du fil quand aucun moteur de la chaîne n'a pu conclure (souci 12 : plus de silence). */
export function ligneIndisponible(liste = []) {
  if (!liste.length) return '';
  return liste.map(x => `> ⚠ Vérification ${x.moteur} indisponible : ${x.raison}`).join('\n');
}
// Dossier de travail des contrôleurs (03/12, souci 12) : jamais « aucun dossier » (Codex recevait « -C undefined »).
// Un dossier vide sous le temporaire du système : le contrôleur juge sur les preuves du serveur, il n'a rien à lire.
export function dossierControle() {
  const d = join(tmpdir(), 'jacquard-verification');
  try { mkdirSync(d, { recursive: true }); } catch {}
  return d;
}

/**
 * Contrôleur : choisit le petit modèle, l'appelle avec une entrée tronquée, rend le verdict. Si aucun modèle n'a pu
 * conclure : null quand rien n'a échoué (pas de badge, plutôt qu'un faux « non vérifié »), sinon { indisponible: [{ moteur,
 * raison }] } (moteur absent, non connecté, en erreur) pour que le fil le dise. Un verdict rendu après des échecs porte
 * ces échecs dans « echecs ».
 */
export function createPreuve({ db, getProviders, resolveChain, disponible = p => p.status().catch(() => ({ ok: false })), reglages = () => ({}),
  secours = () => [], ecarte = () => null, noterEchec = () => null, logActivity = () => {}, connuOk = () => true }) {
  const R = () => reglagesPreuve(reglages() || {});
  // modeles : liste « fournisseur:modèle » imposée (avis croisé des fils de code, server/fin-fiable.mjs) ; sinon le réglage.
  async function chaine(project, modeles = null) {
    const byId = getProviders().byId || {};
    const preferences = modeles ?? R().modeles;
    const { candidats } = candidatsDuRole({ preferences, role: 'verification', project,
      byId, resolveChain, secoursAuto: modeles == null, accepte: c => !ecarte(c.provider) });
    const out = [];
    for (const candidat of candidats) {
      const { provider, model } = candidat;
      if (provider.type === 'agy-cli' && /^(flash|lite)$/i.test(model)) {
        const st = await disponible(provider).catch(() => null);
        const famille = Object.keys(st?.familles || {}).find(k => /flash|lite/i.test(k));
        if (famille) out.push({ ...candidat, model: famille });
      } else out.push(candidat);
    }
    return out;
  }
  async function verifier({ thread, consigne = '', reponse, preuves, signal = null, modeles = null }) {
    const r = R();
    const project = db.getProject(thread.project_id);
    const prompt = `# Demande faite au fil\n${coupe(consigne, 1500) || '(non précisée)'}\n\n# Réponse de l'agent (annonce à contrôler)\n${coupe(reponse, r.reponse_max_car)}\n\n# Preuves rassemblées par le serveur (pas par l'agent)\n${coupe(preuves, r.preuves_max_car)}\n\nLes annonces de la réponse sont-elles confirmées par ces preuves ? Deux lignes.`;
    const echecs = [];
    const moteur = (p, m) => `${p.id}${m ? ' ' + m : ''}`;
    const cwd = dossierControle();
    // Secours hors Claude (06/12) : quota Claude épuisé → Gemini puis Codex ; le moteur qui a écrit la réponse passe en dernier.
    let auteur = null; try { auteur = db.raw.prepare(`SELECT provider FROM runs WHERE thread_id = ? AND kind != 'verification' ORDER BY id DESC LIMIT 1`).get(thread.id)?.provider || null; } catch {}
    let sec = []; try { sec = secours(project) || []; } catch {} // filtrés pour CE projet (sensible : aucun)
    let precedent = null, quotaVu = false;
    const chFond = chaineDeFond(await chaine(project, modeles), { secours: modeles == null ? sec : [], ecarte, auteur });
    if (!chFond.length) return { indisponible: [{ moteur: 'vérification', raison: 'aucun moteur autorisé et disponible pour ce contrôle' }] };
    for (const [i, { provider, model }] of chFond.entries()) {
      if (signal?.aborted) break;
      if (!secoursPermis(chFond, i, { quotaVu, auteur, connuOk })) continue;
      if (precedent && !signal?.aborted) { try { logActivity({ project_id: thread.project_id, thread_id: thread.id, agent: 'jacquard', texte: texteBascule({ tache: 'Contrôle de preuve', de: precedent, vers: { provider, model }, raison: precedent.raison }) }); } catch {} }
      const st = await disponible(provider).catch(e => ({ ok: false, detail: e?.message }));
      if (!st?.ok) { echecs.push({ moteur: moteur(provider, model), raison: raisonCourte(st?.detail || 'non disponible') }); precedent = precedent || { provider, model, raison: st?.detail || 'non disponible' }; if (ecarte(provider)?.quota || estQuota(st?.detail)) quotaVu = true; continue; }
      // Le contrôle sans outils MCP ne passe pas par le conteneur de chantier.
      const verificationNas = provider.type === 'codex-cli' && st.capacites?.verificationNas === true;
      if (!verificationNas && provider.type === 'codex-cli' && st.capacites?.natif?.ok === false) {
        const raison = 'contrôle indépendant sans outils indisponible sur cette machine';
        echecs.push({ moteur: moteur(provider, model), raison });
        precedent = precedent || { provider, model, raison };
        continue;
      }
      const t0 = Date.now();
      let text = '', usage = null;
      try {
        const req = provider.supportsHistory ? { history: [{ role: 'system', content: SYSTEME }, { role: 'user', content: prompt }] } : { prompt };
        const agent = verificationNas ? { verificationNas: true, sandbox: 'read-only', effort: 'low' } : provider.type === 'claude-cli' ? { tools: [], ephemeral: true, effort: 'low' } : {};
        const sig = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(r.delai_s * 1000), ...(signal ? [signal] : [])]) : AbortSignal.timeout(r.delai_s * 1000);
        for await (const ev of provider.chat({ ...req, systemPrompt: SYSTEME, model, cwd, signal: sig, agent })) {
          if (ev.type === 'text') text += ev.text; else if (ev.type === 'done') { usage = ev.usage; if (!text.trim() && ev.final) text = ev.final; }
          if (text.length > 2000) break; // sortie courte : on n'attend pas un roman
        }
        db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'verification', provider: provider.id, model, niveau: 'lecture', incognito: thread.incognito, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(),
          input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens, cache_tokens: usage?.cache_tokens, cache_ecrit: usage?.cache_ecrit, neufs: usage?.neufs, cost_equiv_usd: usage?.cost_equiv_usd,
          modele_exact: usage?.modele_exact, appels: usage?.appels, session_id: usage?.session_id, model_usage_session: usage?.model_usage_session, parent_thread_id: thread.parent_thread_id || null });
        const v = lireVerdict(text);
        if (v) return { ...v, modele: moteur(provider, model), cout_usd: usage?.cost_equiv_usd ?? null, ...(echecs.length ? { echecs } : {}) };
        echecs.push({ moteur: moteur(provider, model), raison: text.trim() ? 'réponse illisible' : 'réponse vide' });
      } catch (e) {
        db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'verification', provider: provider.id, model, ok: false, erreur: e.message, duree_ms: Date.now() - t0, started_at: new Date(t0).toISOString(), fini_at: new Date().toISOString(), parent_thread_id: thread.parent_thread_id || null });
        if (!signal?.aborted) { echecs.push({ moteur: moteur(provider, model), raison: raisonCourte(e) }); try { noterEchec(provider, e?.message || String(e)); } catch {} precedent = { provider, model, raison: e?.message || String(e) }; if (estQuota(e)) quotaVu = true; }
      }
    }
    return echecs.length && !signal?.aborted ? { indisponible: echecs } : null;
  }
  return { verifier, reglages: R, chaine };
}

/**
 * Ce qui manque, en une phrase lisible pour le badge (04/12, fil TP : badge de 300 caractères coupé au milieu d'un mot,
 * « hors périmètre : `st »). AFFICHAGE SEULEMENT : le verdict, la relance et le texte complet (meta.preuve.manque,
 * consigne de relance) ne changent pas. Points séparés par « ; » : un point coupé (texte arrivé tronqué) ou à accent
 * grave orphelin est retiré, les suivants sont comptés (« +2 autres points »), jamais de mot coupé.
 */
export function resumeManque(m, max = 200) {
  let t = String(m || '').replace(/\s+/g, ' ').trim();
  if (!t) return 'la preuve de ce qui est annoncé manque';
  const tronque = t.length >= 295;
  let pts = t.split(/\s*;\s*/).map(x => x.replace(/[.\s]+$/, '').trim()).filter(Boolean);
  if (tronque && pts.length > 1) pts.pop();
  pts = pts.map(x => ((x.match(/`/g) || []).length % 2 ? x.replace(/`/g, '') : x));
  const pris = [];
  for (const p of pts) { if (pris.length && [...pris, p].join(' ; ').length > max) break; pris.push(p); }
  let r = pris.join(' ; ');
  if (r.length > max) { r = r.slice(0, max); r = r.slice(0, Math.max(r.lastIndexOf(' '), 40)).replace(/[\s,;:(«-]+$/, '') + '…'; if ((r.match(/`/g) || []).length % 2) r = r.replace(/`/g, ''); }
  const reste = pts.length - pris.length + (tronque && t.split(/\s*;\s*/).length > 1 ? 1 : 0);
  return reste > 0 ? `${r} (+${reste} autre${reste > 1 ? 's' : ''} point${reste > 1 ? 's' : ''})` : r;
}

/** Ligne de badge ajoutée sous la réponse : une phrase courte (le détail complet reste dans meta.preuve). */
export function ligneBadge(v, { relance = false } = {}) {
  if (!v) return '';
  return v.verifie
    ? `> ${BADGE_OK} par Jacquard (preuves : git, tests, livraison)${v.modele ? ` · ${v.modele}` : ''}`
    : `> ${BADGE_KO} par Jacquard : ${(r => (r.endsWith('…') ? r : r + '.'))(resumeManque(v.manque))}${relance ? ' Le fil est relancé une fois pour apporter la preuve.' : ''}${v.modele ? ` · ${v.modele}` : ''}`;
}
/** Badge + échecs des moteurs essayés avant (souci 12 : une contre-vérification qui n'a pas tourné se voit). */
export function ligneBadgeComplete(v, opts = {}) {
  const b = ligneBadge(v, opts);
  const e = v?.echecs?.length ? `> (avant : ${v.echecs.map(x => `vérification ${x.moteur} indisponible : ${x.raison}`).join(' ; ')})` : '';
  return [b, e].filter(Boolean).join('\n');
}

/** Consigne de la relance (une seule) : ce qui manque, et ce qu'on attend. */
export function consigneRelance(v) {
  return `${MARQUEUR_RELANCE} : Jacquard a contrôlé ta dernière réponse avec les preuves qu'il peut lire lui-même (git, sorties de tests, livraison) et ne trouve pas la preuve de ce que tu annonces. Ce qui manque : ${v?.manque || 'la preuve de ce qui est annoncé'}. Apporte cette preuve (lance la commande et cite sa sortie réelle, commite, livre) OU corrige ton annonce (dis clairement ce qui n'est pas fait). Puis termine par un bilan court : fait (avec sa preuve) / reste à faire. C'est la seule relance automatique.)`;
}
