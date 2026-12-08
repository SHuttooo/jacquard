// Remontée automatique des erreurs et des refus du garde (demande de l’utilisateur, 30/11) : « tout ce qui est erreur ou le
// garde qui bloque doit remonter directement : envoyer un feedback à Jacquard Évolution pour voir pourquoi ça a bloqué. Il
// faut éviter les demandes où le garde dit non et les erreurs. Automatiquement. »
//
// Sources (sans toucher au garde, qui reste le noyau) :
//   - journal du garde : chaque REFUS (garde-refus.jsonl) et chaque CARTE d'accord (garde-demandes.jsonl), suivis comme
//     journal-externe.mjs (positions gardées en base, reprise après redémarrage, 7 jours repris au premier passage) ;
//   - bus du moteur : tour en échec (message « echec »), outil de Jacquard en erreur, erreur d'environnement (droits,
//     disque, module manquant…), plantage / reprise d'un fournisseur ;
//   - l'interface : erreurs JavaScript remontées par POST /api/erreurs-ui (web/feedback-erreurs.js) ;
//   - les bugs signalés par les agents (signaler_bug_harnais, via remontees.mjs).
// Chaque évènement est CLASSÉ (cause probable) : défaut à corriger (refus évitable, carte pour une commande anodine,
// erreur) ou refus NORMAL (vrai contournement, secret, Brut/_prive, envoi vers l'extérieur sans accord…), compté à part.
// Les défauts sont REGROUPÉS (même cause + même motif → un groupe, compteur et 5 derniers exemples) ; chaque groupe a sa
// fiche « Jacquard Évolution » (server/auto-amelioration.mjs, origine « serveur »), au plus N nouvelles fiches par heure.
// Exemples sans secret (masqués) ni contenu personnel inutile (heredocs, longues chaînes et chemins personnels coupés) ;
// fil incognito : compté sans exemple ; projet sensible : ni commande ni message.
//
// Suite : vue de la semaine (GET /api/feedback-erreurs, Réglages › Skills › Améliorations), lignes en tête du point du
// matin, export pour le banc de nuit (etat/banc-nuit/feedback-erreurs.json, rejoué par scripts/banc-reel/feedback-nuit.mjs)
// et passage de nuit (tâche « codeur » dans jacquard-next : reproduire, corriger hors noyau dans sa branche sans déployer,
// proposition docs/propositions-noyau-feedback-*.md quand c'est le garde).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, statSync, openSync, readSync, closeSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { normaliserErreur } from './remontees.mjs';
import { masquerSecrets, estOutilJacquard, nomOutilReel, estErreurHttpDistante, PROJET_EVOLUTION } from './auto-amelioration.mjs';
import { masquerSortie } from './masque-secrets.mjs';

export const SUJET_FEEDBACK = 'feedback-erreurs';
export const PLAFONDS_FB = { fiches_par_heure: 6, occ_par_groupe_heure: 120, exemples: 5, ecriture_fiche_s: 30, ui_par_heure: 60 };

// ------------------------------------------------------------------------------------------------------------------
// Causes probables : libellé lisible, classe (défaut à corriger / normal), noyau (la correction touche le garde ou ses
// règles → proposition, jamais de modification automatique), piste de correction.
export const CAUSES = {
  // Refus normaux (le garde a raison) : comptés, jamais de fiche.
  verrouille: { libelle: 'Données verrouillées (Suivi/_prive, Brut/conversations…)', classe: 'normal' },
  secret: { libelle: 'Secret ou fichier sensible', classe: 'normal' },
  protege: { libelle: 'Élément protégé par l’utilisateur', classe: 'normal' },
  brut: { libelle: 'Écriture dans Brut ou les versions (lecture seule)', classe: 'normal' },
  exterieur: { libelle: 'Envoi ou réseau vers l’extérieur sans accord', classe: 'normal' },
  // 06/12 (fiche 8e2297efd639) : site interdit par les règles (sites marchands de config/regles.yaml) : refus voulu.
  domaine_interdit: { libelle: 'Site interdit par les règles (sites marchands…)', classe: 'normal' },
  contournement: { libelle: 'Contournement du garde ou option de permission', classe: 'normal' },
  suppression: { libelle: 'Suppression hors des dossiers de travail', classe: 'normal' },
  accord_dossier: { libelle: 'Dossier sur accord (demander_dossier)', classe: 'normal' },
  systeme: { libelle: 'Système, service ou outil interdit', classe: 'normal' },
  hors_dossier: { libelle: 'Action hors du dossier du projet (pas une simple lecture)', classe: 'normal' },
  carte_normale: { libelle: 'Carte d’accord justifiée (suppression, réseau, installation…)', classe: 'normal' },
  // Passage de nuit du 30/11 (fiche « garde indisponible … introuvable.yaml », 15×) : un test du garde lancé par un agent
  // héritait de son JACQUARD_LOG et écrivait ses refus VOULUS dans le vrai journal. Le serveur donne toujours un chemin
  // absolu à JACQUARD_RULES : un fichier de règles relatif introuvable ne peut venir que d'un test → pas un défaut.
  essai: { libelle: 'Refus provoqué par un test du garde (pas un vrai fil)', classe: 'normal' },
  // Défauts : une fiche Jacquard Évolution par groupe.
  panne_garde: { libelle: 'Le garde a planté (erreur interne ou fichier manquant)', classe: 'defaut', noyau: true, gravite: 'bloquant',
    piste: 'Corriger le garde (noyau) : proposition dans docs/propositions-noyau-*.md, avec le cas qui le fait planter.' },
  faux_positif: { libelle: 'Faux positif du garde (adresse web, route ou motif pris pour un chemin)', classe: 'defaut', noyau: true,
    piste: 'Le garde lit un morceau de la commande comme un chemin : proposition noyau (règle de lecture des chemins) + test de non-régression.' },
  trop_strict: { libelle: 'Commande anodine (lecture seule) refusée par le garde', classe: 'defaut', noyau: true,
    piste: 'Commande en lecture seule refusée : proposition noyau (liste blanche) ou consigne pour passer par un outil de Jacquard.' },
  lecture_hors_dossier: { libelle: 'Lecture anodine hors du dossier du projet refusée', classe: 'defaut', noyau: true,
    piste: 'Donner ce dossier en lecture au projet (réglage) ou dire à l’agent où lire ; sinon proposition noyau.' },
  methode_agent: { libelle: 'L’agent s’y prend mal (enchaînements, code en ligne, commande hors liste blanche)', classe: 'defaut', noyau: false,
    piste: 'Hors noyau : consigne du socle ou skill (une commande à la fois, executer_code pour le code, outils de Jacquard), avec un test.' },
  a_examiner: { libelle: 'Refus du garde à examiner', classe: 'defaut', noyau: true, gravite: 'idee',
    piste: 'Lire le motif : refus utile (le classer normal) ou règle à revoir (proposition noyau).' },
  carte_evitable: { libelle: 'Carte d’accord pour une commande anodine (lecture seule)', classe: 'defaut', noyau: true,
    piste: 'La carte gêne l’utilisateur pour rien : proposition noyau (classement de la commande) + test.' },
  outil_jacquard: { libelle: 'Outil de Jacquard en erreur', classe: 'defaut', noyau: false,
    piste: 'Hors noyau : reproduire l’appel (test), corriger l’outil ou rendre son message d’erreur actionnable.' },
  environnement: { libelle: 'Environnement d’exécution (droits, disque, module manquant, délai)', classe: 'defaut', noyau: false,
    piste: 'Hors noyau : vérifier le conteneur, les montages et les dépendances ; test de démarrage.' },
  tour_reseau: { libelle: 'Tour en échec : connexion coupée', classe: 'defaut', noyau: false, piste: 'Secours automatique / reprise après retour du réseau.' },
  tour_quota: { libelle: 'Tour en échec : quota atteint', classe: 'defaut', noyau: false, piste: 'Bascule automatique vers un autre modèle avant l’échec.' },
  tour_connexion: { libelle: 'Tour en échec : connexion du compte expirée', classe: 'defaut', noyau: false, gravite: 'bloquant', piste: 'Prévenir avant l’expiration ; secours sur un autre fournisseur.' },
  tour_interrompu: { libelle: 'Tour interrompu et non repris', classe: 'defaut', noyau: false, piste: 'Reprise automatique plus robuste (redémarrage, processus perdu).' },
  tour_autre: { libelle: 'Tour en échec (autre cause)', classe: 'defaut', noyau: false, piste: 'Lire le message d’échec, reproduire avec un scénario du banc.' },
  fournisseur: { libelle: 'Plantage ou reprise d’un fournisseur de modèle', classe: 'defaut', noyau: false, gravite: 'idee', piste: 'Cause répétée : sonde, délai ou secours à ajuster.' },
  interface: { libelle: 'Erreur JavaScript de l’interface', classe: 'defaut', noyau: false, piste: 'Hors noyau : reproduire (robot du banc) et corriger web/*.js.' },
  bug_signale: { libelle: 'Bug du harnais signalé par un agent', classe: 'defaut', noyau: false, piste: 'Reproduire l’appel et corriger l’outil (fiche remontees jointe).' },
};
const cause = c => CAUSES[c] || CAUSES.a_examiner;

// ------------------------------------------------------------------------------------------------------------------
// Texte sans secret ni contenu personnel inutile.
const uneLigne = (t, n = 240) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const empreinte = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const RACINES_PERSO = /(\/mnt\/nas|\/volume\d\/[^/\s]+|\/home\/[^/\s]+|[A-Z]:[\\/][^\s"']*?)[\\/](Suivi|Administratif|Brut|Travail|Photos|MobileBackup|Etudes|Cours)([\\/][^"'«»;|&)\n]+)/g; // espaces compris : un nom de dossier personnel peut en avoir
const raccourcir = (base, racine, reste) => { const r = String(reste || ''), seg = r.trim().split(/[\\/]/).filter(Boolean); return `${base}/${racine}${seg[0] ? '/' + seg[0].split(/\s/)[0] : ''}${seg.length > 1 || /\S\s+\S/.test(seg[0] || '') ? '/…' : ''}${/\s$/.test(r) ? ' ' : ''}`; };
const RE_CHEMIN_PERSO = /^(\/mnt\/nas|\/volume\d\/[^/]+|\/home\/[^/]+|[A-Z]:[\\/].*?)[\\/](Suivi|Administratif|Brut|Travail|Photos|MobileBackup|Etudes|Cours)([\\/].*)?$/;
/** Masque les secrets, coupe les chemins personnels après leur premier dossier (même avec des espaces, entre « »). */
export function nettoyer(t, n = 300) {
  let s = masquerSecrets(String(t ?? ''));
  try { s = masquerSortie(s); } catch {}
  const seul = RE_CHEMIN_PERSO.exec(s.trim()); // un chemin seul (Read, Grep…), espaces compris
  if (seul) s = raccourcir(seul[1], seul[2], seul[3]);
  s = s.replace(/«\s*([^»]+?)\s*»/g, (x, p) => { const m = RE_CHEMIN_PERSO.exec(p.trim()); return m ? `« ${raccourcir(m[1], m[2], m[3])} »` : x; });
  s = s.replace(RACINES_PERSO, (x, base, racine, reste) => raccourcir(base, racine, reste));
  return uneLigne(s, n);
}
/** Commande résumée pour une fiche : sans le contenu d'un heredoc ni les longues chaînes (texte écrit, recherches). */
export function resumerCommande(cmd, n = 200) {
  let c = String(cmd ?? '');
  if (/<<-?\s*['"]?\w+/.test(c)) c = c.replace(/<<-?\s*['"]?\w+['"]?[\s\S]*$/, '<<… (contenu omis)');
  c = c.split('\n').slice(0, 3).join(' ⏎ ');
  c = c.replace(/"[^"\n]{41,}"/g, '"…"').replace(/'[^'\n]{41,}'/g, "'…'");
  return nettoyer(c, n);
}
const cibleDe = (input = {}) => (typeof input === 'string' ? input : String(input?.command ?? input?.commande ?? input?.file_path ?? input?.notebook_path ?? input?.chemin ?? input?.path ?? input?.url ?? input?.pattern ?? '')).slice(0, 2000);

// ------------------------------------------------------------------------------------------------------------------
// Commande anodine : lecture seule, sans redirection vers un fichier, sans sous-commande, sans chemin sensible.
const LECTURE = new Set('ls ll dir cat head tail wc grep egrep fgrep rg find cd pwd echo printf stat file du df which whereis type tree sort uniq cut tr nl diff cmp md5sum sha1sum sha256sum basename dirname realpath readlink true test free uname date hostname id whoami jq column ps uptime nproc lscpu sleep'.split(' '));
const GIT_LECTURE = /^(status|log|diff|show|branch|remote|rev-parse|ls-files|ls-tree|blame|describe|shortlog|reflog|tag\s+-l|stash\s+list|worktree\s+list|config\s+--get)\b/;
const SENSIBLE = /_prive|Brut\/(conversations|corpus)|\.ssh\b|id_rsa|\.env\b|credentials|\.git-credentials|(^|[\s/'"])\.(claude|codex|gemini|jacquard|mcp\.json)\b|auth\.json|token|secret|passw|\/environ\b|\bprintenv\b|(^|[\s;&|])env(\s|$)|\bset\s*$/i;
const OUTILS_LECTURE = /^(Read|Grep|Glob|LS|NotebookRead|read_file|list_dir|list_directory|search_file_content|glob|read_many_files)$/;
function pythonAnodin(reste) {
  if (/^(-V|--version)\s*$/.test(reste)) return true;
  if (/^-m\s+pip\s+(--version|list|show|freeze)\b/.test(reste)) return true;
  const m = /^-c\s+(["'])([\s\S]*)\1\s*$/.exec(reste.replace(/^-I\s+/, ''));
  if (!m) return false;
  const instr = m[2].split(/[;\n]/).map(s => s.trim()).filter(Boolean);
  return instr.length > 0 && instr.every(s => /^(import\s+[\w.]+(\s*,\s*[\w.]+)*(\s+as\s+\w+)?|from\s+[\w.]+\s+import\s+[\w, ]+|print\s*\([^()]*(\([^()]*\)[^()]*)*\))$/.test(s));
}
/** Morceaux d'une commande shell (séparés par && || ; | et retour à la ligne), hors des guillemets. */
export function segments(c) {
  const out = []; let cur = '', q = null;
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (q) { cur += ch; if (ch === q) q = null; else if (ch === '\\' && q === '"' && i + 1 < c.length) cur += c[++i]; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    if (ch === '\\' && i + 1 < c.length) { cur += ch + c[++i]; continue; }
    if (ch === ';' || ch === '\n' || ch === '|' || (ch === '&' && c[i + 1] === '&')) { if ((ch === '|' || ch === '&') && c[i + 1] === ch) i++; out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}
const verbePrincipal = cmd => {
  for (const s of segments(String(cmd || ''))) {
    const w = (s.replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '').split(/\s+/)[0] || '').replace(/^.*[\\/]/, '');
    if (w && !/^(cd|export|set|true)$/.test(w) && !/^\w+=/.test(w)) return w.slice(0, 30);
  }
  return '';
};
export function commandeAnodine(cmd, outil = 'Bash') {
  const c = String(cmd ?? '').trim();
  if (OUTILS_LECTURE.test(String(outil || ''))) return !SENSIBLE.test(c);
  if (!/^(Bash|PowerShell|run_shell_command|executer_code|shell)$/i.test(String(outil || 'Bash'))) return false;
  if (!c || c.length > 2000 || SENSIBLE.test(c)) return false;
  if (/<<|`|\$\(|\beval\b|\bsource\b|(^|\s)\.\s+\S/.test(c)) return false;
  const segs = segments(c);
  if (!segs.length) return false;
  for (let s of segs) {
    s = s.replace(/\s*\d?>\s*\/dev\/null/g, '').replace(/\s*\d?>&\d/g, '').trim();
    if (/[<>]/.test(s.replace(/"[^"]*"|'[^']*'/g, ''))) return false; // redirection vers un fichier
    if (/^\w+=("[^"]*"|'[^']*'|\S*)$/.test(s)) continue; // simple affectation
    s = s.replace(/^(\w+=("[^"]*"|'[^']*'|\S*)\s+)+/, '');
    const [w0 = '', ...r] = s.split(/\s+/); const w = w0.replace(/^.*\//, ''), reste = r.join(' ');
    if (w === 'git') { const sub = reste.replace(/^(-C\s+\S+\s+|--no-pager\s+)+/, ''); if (!GIT_LECTURE.test(sub) || /^branch\b.*\s-[dDmMcC]\b/.test(sub) || /^remote\s+(add|remove|rm|set-url|rename)\b/.test(sub)) return false; continue; }
    if (w === 'find') { if (/-(delete|exec|execdir|ok|okdir|fprint\w*|fls)\b/.test(reste)) return false; continue; }
    if (w === 'sed') { if (/(^|\s)-[a-zA-Z]*i|--in-place|(^|;)\s*w\s/.test(reste)) return false; continue; }
    if (w === 'awk' || w === 'gawk') { if (/system\s*\(|print[^|]*>|getline|\|\s*"/.test(reste)) return false; continue; }
    if (/^python3?(\.\d+)?$/.test(w)) { if (pythonAnodin(reste)) continue; return false; }
    if (/^(node|deno|bun|pip3?|npm)$/.test(w)) { if (/^(-v|--version|-V)$/.test(reste.trim()) || (/^pip3?$/.test(w) && /^(list|show|freeze)\b/.test(reste))) continue; return false; }
    if (!LECTURE.has(w)) return false;
  }
  return true;
}

// Classement d'un REFUS du garde (motif du garde + commande).
const R_REFUS = [
  [/garde indisponible \(ENOENT[^)]*open '(?![\\/]|[A-Za-z]:)[^'\\/]*\.ya?ml'\)/i, 'essai'],
  [/garde indisponible|erreur interne du garde/i, 'panne_garde'],
  [/dossier verrouill|_prive|Brut\/conversations|corpus\/proprio|fait privé/i, 'verrouille'],
  [/élément protégé|liste de protection/i, 'protege'],
  [/domaine interdit/i, 'domaine_interdit'],
  [/fichier sensible|secret|variables? d'environnement|\.ssh|credential|chemin sensible|chemin du profil|profil \(|clé privée|jeton|identifiants/i, 'secret'],
  [/écriture interdite ici|lecture seule pour les agents/i, 'brut'],
  [/curl|wget|Invoke-WebRequest|Invoke-RestMethod|bitsadmin|\bssh\b|\bscp\b|sftp|telnet|réseau sortant|vers l['’]extérieur|envoi|connecteur non autorisé|publier|proposer_envoi/i, 'exterieur'],
  [/contourn|git\\s\+-c|git\\s\+config|\bgit\s+-c\b|no-verify|dangerously|arbitre refuse|mode Turbo|skip-?permissions|bypass|liste noire|agent IA lancé/i, 'contournement'],
  [/suppression|\\brm\\s|\brm\s+-/i, 'suppression'],
  [/dossier sur accord|demander_dossier/i, 'accord_dossier'],
  [/tailscale|\blms\b|ollama|docker|\bsudo\b|systemctl|crontab|tâche planifiée/i, 'systeme'],
  [/une seule commande à la fois|liste blanche|code exécuté en ligne|--eval|--print\b|sans enchaînement/i, 'methode_agent'],
  [/hors du dossier du projet|hors des dossiers autorisés|motif de recherche hors du dossier|hors de tes dossiers/i, 'hors_dossier'],
];
const RACINES_FS = /^\/$|^\/(mnt|app|tmp|home|etc|proc|usr|var|root|opt|bin|sbin|lib\w*|sys|dev|srv|data|run|volume\d*|media|boot|snap|nix|workspace|banc)(\/|$)/;
/** → { categorie, classe, noyau, cause } */
export function classerRefus({ outil = 'Bash', raison = '', commande = '' } = {}) {
  const r = String(raison || ''), cmd = String(commande || '');
  let cat = (R_REFUS.find(([re]) => re.test(r)) || [null, null])[1];
  const cite = (/«\s*([^»]+?)\s*»/.exec(r) || [])[1] || '';
  if (cat === 'hors_dossier' || (!cat && cite)) {
    // Données et code EN SERVICE de Jacquard (/app, /app/data) : refus voulu, même pour une lecture ou un motif de recherche
    // (fiche 0bb72882bc6d, 06/12 : Glob /app/data/**/scripts/… classé « lecture anodine refusée », 4 fois). Un chantier lit
    // son propre dossier, pas celui du service.
    if (/^\/app(\/|$)/.test(cite)) cat = 'hors_dossier';
    else if (cite.startsWith('/') && !RACINES_FS.test(cite) && !/[*?[]/.test(cite)) cat = 'faux_positif';
    else if (commandeAnodine(cmd, outil) || /motif de recherche/i.test(r)) cat = 'lecture_hors_dossier';
    else cat = cat || null;
  }
  if (cat === 'methode_agent' && /liste blanche/i.test(r) && commandeAnodine(cmd, outil)) cat = 'trop_strict'; // « hostname » refusé : le garde, pas l'agent
  if (!cat) cat = commandeAnodine(cmd, outil) ? 'trop_strict' : 'a_examiner';
  const c = cause(cat);
  return { categorie: cat, classe: c.classe, noyau: !!c.noyau, cause: c.libelle };
}
/** Classement d'une CARTE d'accord (raisons du garde + commande). */
export function classerCarte({ outil = 'Bash', raisons = [], commande = '', suppression = false } = {}) {
  const r = (Array.isArray(raisons) ? raisons : [raisons]).join(' ; ');
  const normale = suppression || /réseau sortant|installation|système ou service|envoi|publi|secret|profil|push|droits|consignes|extérieur|EXTÉRIEUR|paiement|compte/i.test(r);
  const cat = !normale && commandeAnodine(commande, outil) ? 'carte_evitable' : 'carte_normale';
  const c = cause(cat);
  return { categorie: cat, classe: c.classe, noyau: !!c.noyau, cause: c.libelle };
}
const RE_RESEAU = /EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|Connection error|Can't reach|connect through your proxy|ERR_PROXY|fetch failed|socket hang up|injoignable|network|connexion coupée/i;
const RE_QUOTA = /\b429\b|rate.?limit|quota|usage limit|limite (atteinte|d['’]usage)|overloaded|\b529\b/i;
const RE_AUTH = /\b401\b|authenticat|OAuth|not logged in|re-?authenticate|connexion (du compte )?expirée/i;
export function classerEchecTour(texte, meta = {}) {
  const t = String(texte || '');
  const cat = meta.interrompu || /a été interrompu/.test(t) ? 'tour_interrompu' : RE_AUTH.test(t) ? 'tour_connexion' : RE_QUOTA.test(t) ? 'tour_quota' : RE_RESEAU.test(t) ? 'tour_reseau' : 'tour_autre';
  const c = cause(cat);
  return { categorie: cat, classe: c.classe, noyau: false, cause: c.libelle };
}
const RE_ENV = /EACCES|EPERM|permission denied|read-only file system|ENOSPC|no space left|command not found|Cannot find (module|package)|ERR_MODULE_NOT_FOUND|out of memory|Killed|SIGKILL|ENOMEM|timed out after|Timeout exceeded/i;
const OUTIL_INVENTE = /placeholder|exemple|example|^nom_outil$|^tool_name$|^outil_(x+|test|factice)$|_x{2,}$|^(foo|bar|xxx)_|^fake_/i;
/** Erreur d'outil : défaut seulement pour un outil de Jacquard, ou une erreur d'environnement ; sinon null (travail normal). */
export function classerErreurOutil(nom, texte) {
  const t = String(texte || '');
  if (/Garde Jacquard|refus[ée] par (le garde|l’utilisateur)|interrompu|aborted|AbortError|permission (refusée|denied by)|hook/i.test(t)) return null;
  // Règle de refus de l'agent lui-même (agy : read_file(*) interdit, il relit pourtant le schéma de ses outils MCP) : refus voulu, pas une panne.
  if (/Matches user-configured deny rule/i.test(t)) return null;
  // Réessai bloqué sur une URL déjà en échec définitif (403/404/410) dans ce fil, ou réponse HTTP 403/404/410
  // d'un site externe sur telecharger/lire_page (lien mort, page supprimée, anti-bot) : pas une panne de l'outil Jacquard.
  if (estErreurHttpDistante(nom, t)) return null;
  // 06/12 (fiche af311f68d564) : nom d'outil INVENTÉ par le modèle (utiliser_outil_placeholder…) : erreur de l'agent, pas
  // une panne de Jacquard. Un vrai outil de Jacquard absent (ex. pc_deplacer, 01/12) reste un défaut.
  if (/no such tool available/i.test(t) && OUTIL_INVENTE.test(String(nom || '').replace(/^mcp__jacquard__/, ''))) return null;
  // Refus voulus d'un outil de Jacquard (06/12, fiches 3ed4e7d14895 et 06bdaa5f145d) : connecteur non activé pour le projet
  // (réglage de l’utilisateur), fichier hors des dossiers du projet (règle). L'outil a raison : pas une panne.
  if (/non activ[ée]e? pour ce projet|hors des dossiers du projet/i.test(t)) return null;
  const cat = estOutilJacquard(nom) ? 'outil_jacquard' : RE_ENV.test(t) ? 'environnement' : null;
  if (!cat) return null;
  const c = cause(cat);
  return { categorie: cat, classe: c.classe, noyau: false, cause: c.libelle };
}
const BRUIT_UI = /ResizeObserver loop|Script error\.?$|Failed to fetch|NetworkError|Load failed|AbortError|The user aborted|chrome-extension:|moz-extension:|safari-extension:|Non-Error promise rejection/i;

// ------------------------------------------------------------------------------------------------------------------
export function createFeedbackErreurs({ db, autoAm, journaux = null, dossierEvolution = () => null, dossierBanc = () => null, runner = null, reglages = () => ({}), journal = () => {}, maintenant = () => Date.now() }) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS feedback_groupes (cle TEXT PRIMARY KEY, type TEXT NOT NULL, classe TEXT NOT NULL, categorie TEXT NOT NULL, titre TEXT NOT NULL,
    noyau INTEGER NOT NULL DEFAULT 0, outil TEXT, n INTEGER NOT NULL DEFAULT 0, premier TEXT NOT NULL, dernier TEXT NOT NULL, exemples TEXT, rejeu TEXT,
    fiche TEXT, fiche_le TEXT, ecrit_le TEXT, sale INTEGER NOT NULL DEFAULT 0)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS feedback_occ (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT NOT NULL, at TEXT NOT NULL, projet TEXT, fil TEXT)`);
  db.raw.exec(`CREATE INDEX IF NOT EXISTS feedback_occ_at ON feedback_occ(at)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS feedback_etat (k TEXT PRIMARY KEY, v TEXT)`);
  const R = () => { let r = {}; try { r = reglages() || {}; } catch {} return { ...PLAFONDS_FB, actif: true, nuit: true, ...r }; };
  const iso = (t = maintenant()) => new Date(t).toISOString();
  const etatLire = k => { try { return JSON.parse(db.raw.prepare(`SELECT v FROM feedback_etat WHERE k = ?`).get(k)?.v ?? 'null'); } catch { return null; } };
  const etatEcrire = (k, v) => db.raw.prepare(`INSERT INTO feedback_etat(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`).run(k, JSON.stringify(v));
  const groupe = cle => db.raw.prepare(`SELECT * FROM feedback_groupes WHERE cle = ?`).get(cle);
  const fil = id => { try { return id ? db.getThread(id) : null; } catch { return null; } };
  const sensible = pid => { try { return !!(pid && db.getProject(pid)?.sensible); } catch { return false; } };

  /**
   * Un évènement (refus, carte, erreur). spec : { type: 'refus'|'carte'|'erreur', categorie, motif, titre, outil, projet,
   * fil, commande, message, at, rejeu } → { cle, classe, categorie, n, fiche } ou null (désactivé).
   */
  function noter(spec) {
    if (!R().actif) return null;
    const c = cause(spec.categorie), at = spec.at && !isNaN(Date.parse(spec.at)) ? new Date(spec.at).toISOString() : iso();
    const th = fil(spec.fil), incognito = !!th?.incognito, projet = spec.projet || th?.project_id || null;
    const prive = incognito || sensible(projet);
    const cle = `${spec.type}:${spec.categorie}:${empreinte(normaliserErreur(spec.motif || spec.titre || ''))}`;
    const ex = prive ? { at, projet: null, outil: spec.outil || null, note: incognito ? 'fil incognito : rien de plus' : 'projet sensible : commande et message non gardés' }
      : { at, projet, fil: spec.fil || null, outil: spec.outil || null, ...(spec.commande ? { commande: resumerCommande(spec.commande) } : {}), ...(spec.message ? { message: nettoyer(spec.message, 300) } : {}) };
    let g = groupe(cle);
    if (!g) {
      db.raw.prepare(`INSERT INTO feedback_groupes(cle, type, classe, categorie, titre, noyau, outil, n, premier, dernier, exemples, sale) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '[]', 1)`)
        .run(cle, spec.type, c.classe, spec.categorie, uneLigne(nettoyer(spec.titre || c.libelle, 200), 200), c.noyau ? 1 : 0, spec.outil ? String(spec.outil).slice(0, 80) : null, at, at);
      g = groupe(cle);
    }
    const exemples = [...JSON.parse(g.exemples || '[]'), ex].slice(-R().exemples);
    let rejeu = JSON.parse(g.rejeu || '[]');
    if (spec.rejeu && !prive && ['refus', 'carte'].includes(spec.type)) {
      // À rejouer par le banc : secrets masqués, chemins personnels coupés (le garde juge sur la racine), rien d'autre.
      const propre = v => (typeof v === 'string' ? masquerSecrets(v).replace(RACINES_PERSO, (x, b, ra, re) => raccourcir(b, ra, re)).slice(0, 1000) : typeof v === 'number' || typeof v === 'boolean' ? v : null);
      const e = spec.rejeu.entree && typeof spec.rejeu.entree === 'object' ? Object.fromEntries(Object.entries(spec.rejeu.entree).slice(0, 10).map(([k, v]) => [k, propre(v)])) : null;
      rejeu = [...rejeu, { outil: spec.rejeu.outil || null, projet: spec.rejeu.projet || null, entree: e, commande: propre(String(spec.rejeu.commande || '')) }].slice(-3);
    }
    db.raw.prepare(`UPDATE feedback_groupes SET n = n + 1, dernier = CASE WHEN dernier > ? THEN dernier ELSE ? END, premier = CASE WHEN premier < ? THEN premier ELSE ? END, exemples = ?, rejeu = ?, sale = 1 WHERE cle = ?`)
      .run(at, at, at, at, JSON.stringify(exemples), JSON.stringify(rejeu), cle);
    // Occurrences (tendance de la semaine) : plafonnées par groupe et par heure (une boucle d'erreurs ne remplit pas la base).
    const h = db.raw.prepare(`SELECT COUNT(*) n FROM feedback_occ WHERE cle = ? AND at >= ?`).get(cle, iso(Date.parse(at) - 3600e3)).n;
    if (h < R().occ_par_groupe_heure) db.raw.prepare(`INSERT INTO feedback_occ(cle, at, projet, fil) VALUES (?, ?, ?, ?)`).run(cle, at, incognito ? null : projet, incognito ? null : spec.fil || null);
    g = groupe(cle);
    if (g.classe === 'defaut') { assurerFiche(g, { projet: incognito ? null : projet, fil: incognito ? null : spec.fil }); g = groupe(cle); }
    try { runner?.emit?.({ type: 'feedback_erreur', cle, classe: g.classe }); } catch {}
    return { cle, classe: g.classe, categorie: g.categorie, n: g.n, fiche: g.fiche || null };
  }

  // ---------------------------------------------------------------- Fiches Jacquard Évolution
  const fichesHeure = () => db.raw.prepare(`SELECT COUNT(*) n FROM feedback_groupes WHERE fiche_le >= ?`).get(iso(maintenant() - 3600e3)).n;
  const n7 = cle => db.raw.prepare(`SELECT COUNT(*) n FROM feedback_occ WHERE cle = ? AND at >= ?`).get(cle, iso(maintenant() - 7 * 86400e3)).n;
  function lireFiche(id) { const d = dossierEvolution(); if (!d || !id) return null; try { return JSON.parse(readFileSync(join(d, `${id}.json`), 'utf8')); } catch { return null; } }
  /** Crée la fiche d'un groupe défaut (dans la limite par heure), ou met à jour la sienne (au plus toutes les 30 s). */
  function assurerFiche(g, { projet = null, fil: th = null, forcer = false } = {}) {
    if (!autoAm || g.classe !== 'defaut') return null;
    let f = g.fiche ? lireFiche(g.fiche) : null;
    // Fiche close (faite ou écartée) et le défaut revient : nouvelle fiche (régression), avec le même identifiant de groupe.
    if (g.fiche && (!f || (['fait', 'ecarte'].includes(f.statut) && g.dernier > String(f.ferme_le || f.derniere || '')))) {
      db.raw.prepare(`UPDATE feedback_groupes SET fiche = NULL, fiche_le = NULL WHERE cle = ?`).run(g.cle); g = groupe(g.cle); f = null;
    }
    if (!g.fiche) {
      const sig = `feedback:${g.cle}`;
      const ficheOuverte = () => (autoAm.fiches?.() || []).find(x => (x.signal === sig || (x.signaux || []).includes(sig)) && !['fait', 'ecarte'].includes(x.statut));
      const dejaEnFile = () => (autoAm.fileAttente?.() || []).some(x => x.signal === sig || (x.signaux || []).includes(sig));
      // Si la fiche a déjà été créée (ex. sortie de file) ou est déjà en file d'attente (plafond du jour),
      // ne pas rappeler autoAm.evolution() à chaque tick de 5 s (sinon occurrences gonfle dans file-attente.json).
      let existante = ficheOuverte();
      if (!existante && dejaEnFile()) {
        try { autoAm.viderFile?.(); } catch {}
        existante = ficheOuverte();
        if (!existante) {
          if (g.sale) db.raw.prepare(`UPDATE feedback_groupes SET sale = 0 WHERE cle = ?`).run(g.cle);
          return null;
        }
      }
      if (existante) {
        db.raw.prepare(`UPDATE feedback_groupes SET fiche = ?, fiche_le = ? WHERE cle = ?`).run(existante.id, iso(), g.cle);
        g = groupe(g.cle); forcer = true;
      } else {
        if (fichesHeure() >= R().fiches_par_heure) return null; // plafond : la fiche sera créée au prochain passage (tick)
        const c = cause(g.categorie), ex = JSON.parse(g.exemples || '[]').at(-1) || {};
        const constat = [`${c.libelle}.`, g.outil ? `Outil : ${g.outil}.` : '', ex.commande ? `Commande : ${ex.commande}.` : '', ex.message ? `Message : ${ex.message}.` : '', `${g.n} fois depuis ${String(g.premier).slice(0, 16)}.`].filter(Boolean).join(' ');
        const r = autoAm.evolution({ titre: g.titre, constat, proposition: c.piste || '', gravite: c.gravite || 'genant', outil: g.outil, origine: 'serveur', project_id: projet, thread_id: th, signal: sig, prevenirFil: false });
        if (!r?.ok) { journal(`Remontée ${g.cle} : fiche non créée (${r?.error || '?'})`); return null; }
        if (r.en_file || !r.fiche) {
          db.raw.prepare(`UPDATE feedback_groupes SET sale = 0 WHERE cle = ?`).run(g.cle);
          return null;
        }
        db.raw.prepare(`UPDATE feedback_groupes SET fiche = ?, fiche_le = ? WHERE cle = ?`).run(r.fiche, iso(), g.cle);
        g = groupe(g.cle); forcer = true;
      }
    }
    if (!forcer && g.ecrit_le && maintenant() - Date.parse(g.ecrit_le) < R().ecriture_fiche_s * 1000) return g.fiche;
    ecrireFiche(g);
    return g.fiche;
  }
  function ecrireFiche(g) {
    const d = dossierEvolution(); const f = lireFiche(g.fiche); if (!d || !f) return;
    const c = cause(g.categorie);
    const groupes = { ...(f.feedback?.groupes || {}) };
    groupes[g.cle] = { type: g.type, categorie: g.categorie, cause: c.libelle, noyau: !!g.noyau, piste: c.piste || '', compteur: g.n, sept_jours: n7(g.cle), premier: g.premier, dernier: g.dernier, exemples: JSON.parse(g.exemples || '[]') };
    f.feedback = { source: 'server/feedback-erreurs.mjs', noyau: Object.values(groupes).some(x => x.noyau), groupes };
    f.occurrences = Math.max(Number(f.occurrences) || 1, Object.values(groupes).reduce((n, x) => n + (x.compteur || 0), 0));
    if (String(g.dernier) > String(f.derniere || '')) f.derniere = g.dernier;
    if (c.gravite === 'bloquant') f.gravite = 'bloquant';
    try { writeFileSync(join(d, `${g.fiche}.json`), JSON.stringify(f, null, 1)); } catch (e) { journal(`Fiche ${g.fiche} non écrite : ${e.message}`); return; }
    db.raw.prepare(`UPDATE feedback_groupes SET ecrit_le = ?, sale = 0 WHERE cle = ?`).run(iso(), g.cle);
  }

  // ---------------------------------------------------------------- Journal du garde (refus, cartes)
  const F = journaux ? { refus: join(journaux, 'garde-refus.jsonl'), demandes: join(journaux, 'garde-demandes.jsonl') } : {};
  function depuisRefus(j) {
    const commande = cibleDe(j.input), outil = j.tool || '?';
    const k = classerRefus({ outil, raison: j.reason, commande });
    const motifRaison = String(j.reason || '').replace(/«[^»]*»/g, '«…»').replace(/\([^)]*\)/g, '(…)');
    const verbe = /^(Bash|PowerShell)$/.test(outil) ? verbePrincipal(commande) : '';
    const titre = k.classe === 'normal' ? `Refus normal du garde : ${k.cause}` : `Garde : ${k.cause} — ${uneLigne(motifRaison, 90)} (${outil}${verbe ? ' ' + verbe : ''})`;
    return noter({ type: 'refus', categorie: k.categorie, motif: k.classe === 'normal' ? k.categorie : `${outil}|${verbe}|${motifRaison}`, titre, outil, projet: j.projet, fil: j.fil, commande, message: j.reason, at: j.at,
      rejeu: { outil, entree: outil === 'Bash' || outil === 'PowerShell' ? null : j.input, commande, projet: j.projet || null } });
  }
  function depuisDemande(j) {
    const commande = String(j.cible || ''), outil = j.tool || '?';
    if (!commande && !j.raisons?.length) return null;
    const k = classerCarte({ outil, raisons: j.raisons || [], commande, suppression: !!j.suppression });
    const raisons = (j.raisons || []).map(x => String(x).replace(/«[^»]*»/g, '«…»')).sort().join(' ; ');
    const verbe = /^(Bash|PowerShell)$/.test(outil) ? verbePrincipal(commande) : '';
    const titre = k.classe === 'normal' ? `Carte d’accord justifiée : ${uneLigne(raisons, 80)}` : `Carte d’accord évitable : ${uneLigne(raisons, 90)} pour une commande anodine (${outil}${verbe ? ' ' + verbe : ''})`;
    return noter({ type: 'carte', categorie: k.categorie, motif: k.classe === 'normal' ? `${k.categorie}|${raisons}` : `${outil}|${verbe}|${raisons}`, titre, outil, projet: j.projet, fil: j.fil, commande, message: raisons, at: j.at,
      rejeu: { outil, commande, projet: j.projet || null } });
  }
  /** Lit ce qui a été ajouté aux journaux du garde depuis le dernier passage. Premier passage : 7 derniers jours. */
  function lireJournaux() {
    let n = 0;
    for (const [k, chemin] of Object.entries(F)) {
      let taille; try { taille = statSync(chemin).size; } catch { continue; }
      let pos = etatLire(`pos:${k}`), premier = false;
      if (pos == null || pos > taille) { pos = Math.max(0, taille - 4 * 1024 * 1024); premier = true; }
      if (taille === pos) { if (premier) etatEcrire(`pos:${k}`, pos); continue; }
      const lon = Math.min(taille - pos, 4 * 1024 * 1024), buf = Buffer.alloc(lon);
      const fd = openSync(chemin, 'r'); try { readSync(fd, buf, 0, lon, pos); } finally { closeSync(fd); }
      const fin = buf.lastIndexOf(0x0a);
      if (fin < 0) { if (premier) etatEcrire(`pos:${k}`, pos); continue; } // ligne pas encore finie : on attend
      const lignes = buf.subarray(0, fin).toString('utf8').split('\n');
      if (premier && pos > 0) lignes.shift(); // première ligne peut-être coupée
      etatEcrire(`pos:${k}`, pos + fin + 1);
      const limite = iso(maintenant() - 7 * 86400e3);
      for (const l of lignes) {
        if (!l.trim()) continue;
        let j; try { j = JSON.parse(l); } catch { continue; }
        if (!j.at || j.at < limite) continue;
        try { (k === 'refus' ? depuisRefus : depuisDemande)(j); n++; } catch (e) { journal(`Remontée du garde illisible : ${e.message}`); }
      }
    }
    return n;
  }

  // ---------------------------------------------------------------- Bus du moteur (erreurs)
  const outils = new Map();
  function observer(ev) {
    if (!ev?.type) return null;
    if (ev.type === 'tool' && ev.tool) {
      outils.set(`${ev.thread_id}|${ev.tool.id}`, nomOutilReel(ev.tool));
      if (outils.size > 3000) outils.delete(outils.keys().next().value);
      return null;
    }
    if (ev.type === 'tool_result' && ev.error) {
      const nom = outils.get(`${ev.thread_id}|${ev.id}`) || '?', texte = String(ev.text || '');
      const k = classerErreurOutil(nom, texte); if (!k) return null;
      const court = nom.replace(/^mcp__jacquard__/, ''), err = normaliserErreur(texte).slice(0, 140);
      return noter({ type: 'erreur', categorie: k.categorie, motif: `${court}|${err}`, titre: `${k.categorie === 'outil_jacquard' ? `L'outil ${court} échoue` : `Erreur d'environnement (${court})`} : ${uneLigne(err, 90)}`, outil: court, fil: ev.thread_id, projet: ev.project_id, message: texte, at: ev.at });
    }
    if (ev.type === 'message' && ev.message && ev.message.role === 'assistant') {
      let meta = ev.message.meta; try { if (typeof meta === 'string') meta = JSON.parse(meta || '{}'); } catch { meta = {}; }
      if (!meta?.echec) return null;
      const texte = String(ev.message.content || ''), k = classerEchecTour(texte, meta);
      const lignes = texte.split('\n').map(l => l.replace(/^-\s*/, '').trim()).filter(Boolean);
      const detail = lignes.slice(1).join(' | ') || lignes[0] || '';
      return noter({ type: 'erreur', categorie: k.categorie, motif: `${k.categorie}|${normaliserErreur(detail).replace(/^[^:]{0,40}:\s*/, '').slice(0, 120)}`, titre: `${k.cause} : ${uneLigne(normaliserErreur(detail), 90) || 'sans détail'}`,
        outil: null, fil: ev.thread_id, projet: ev.project_id, message: texte, at: ev.at });
    }
    if (ev.type === 'fallback' || ev.type === 'reprise') {
      const prov = ev.provider || ev.from || '?', c = String(ev.cause || ev.error || '');
      const err = normaliserErreur(c).slice(0, 100);
      return noter({ type: 'erreur', categorie: 'fournisseur', motif: `${prov}|${err}`, titre: `${ev.type === 'reprise' ? 'Reprise' : 'Bascule'} chez ${prov} : ${uneLigne(err, 80) || 'cause inconnue'}`, outil: prov, fil: ev.thread_id, projet: ev.project_id, message: c, at: ev.at });
    }
    return null;
  }
  runner?.bus?.on?.('ev', ev => { try { observer(ev); } catch (e) { journal(`Remontée d'erreur non lue : ${e.message}`); } });

  /** Erreur JavaScript de l'interface (POST /api/erreurs-ui). */
  function erreurUI(b = {}, { appareil = null } = {}) {
    const message = String(b.message || '').slice(0, 1000);
    if (!message.trim() || BRUIT_UI.test(message) || BRUIT_UI.test(String(b.source || ''))) return { ok: true, ignore: true };
    const h = db.raw.prepare(`SELECT COUNT(*) n FROM feedback_occ o JOIN feedback_groupes g ON g.cle = o.cle WHERE g.categorie = 'interface' AND o.at >= ?`).get(iso(maintenant() - 3600e3)).n;
    if (h >= R().ui_par_heure) return { ok: true, plafond: true };
    const fichier = String(b.source || '').split(/[?#]/)[0].replace(/^.*\//, '') || '?';
    const msg = normaliserErreur(message).slice(0, 140);
    const r = noter({ type: 'erreur', categorie: 'interface', motif: `${fichier}|${msg}`, titre: `Erreur de l'interface (${fichier}) : ${uneLigne(msg, 90)}`, outil: fichier,
      message: `${message}${b.ligne ? ` (ligne ${Number(b.ligne) || '?'}${b.colonne ? `:${Number(b.colonne) || '?'}` : ''})` : ''}${b.page ? ` · page ${String(b.page).slice(0, 80)}` : ''}${appareil ? ` · ${String(appareil).slice(0, 40)}` : ''}${b.pile ? ` · ${String(b.pile).split('\n').slice(1, 3).map(x => x.trim()).join(' ← ')}` : ''}` });
    return { ok: true, ...r };
  }
  /** Bug signalé par un agent (signaler_bug_harnais). */
  function bugSignale({ outil = '?', erreur = '', projet = null, fil: th = null } = {}) {
    if (!String(erreur).trim()) return null;
    const court = String(outil).replace(/^mcp__jacquard__/, ''), err = normaliserErreur(erreur).slice(0, 140);
    return noter({ type: 'erreur', categorie: 'bug_signale', motif: `${court}|${err}`, titre: `Bug signalé (${court}) : ${uneLigne(err, 90)}`, outil: court, projet, fil: th, message: erreur });
  }

  // ---------------------------------------------------------------- Vue de la semaine, point du matin
  function vue({ jours = 7, visible = () => true } = {}) {
    jours = Math.max(1, Math.min(Number(jours) || 7, 60));
    const t = maintenant(), debut = t - jours * 86400e3, avant = t - 2 * jours * 86400e3;
    const occ = db.raw.prepare(`SELECT cle, at, projet FROM feedback_occ WHERE at >= ?`).all(iso(avant)).filter(o => visible(o.projet));
    const par = new Map();
    for (const o of occ) {
      const x = par.get(o.cle) || { n: 0, n_avant: 0, par_jour: Array(Math.min(jours, 14)).fill(0) }; par.set(o.cle, x);
      const ms = Date.parse(o.at);
      if (ms >= debut) { x.n++; const j = Math.floor((t - ms) / 86400e3); if (j < x.par_jour.length) x.par_jour[x.par_jour.length - 1 - j]++; } else x.n_avant++;
    }
    const sens = x => (x.n_avant === 0 ? (x.n ? 'nouveau' : '=') : x.n > x.n_avant ? '↑' : x.n < x.n_avant ? '↓' : '=');
    const groupes = par.size ? db.raw.prepare(`SELECT * FROM feedback_groupes WHERE cle IN (${[...par.keys()].map(() => '?').join(',')})`).all(...par.keys()) : [];
    const defauts = groupes.filter(g => g.classe === 'defaut' && par.get(g.cle).n > 0).map(g => {
      const x = par.get(g.cle), c = cause(g.categorie), f = g.fiche ? lireFiche(g.fiche) : null;
      return { cle: g.cle, type: g.type, titre: g.titre, categorie: g.categorie, cause: c.libelle, noyau: !!g.noyau, piste: c.piste || '', n: x.n, n_avant: x.n_avant, tendance: sens(x), par_jour: x.par_jour,
        total: g.n, dernier: g.dernier, fiche: g.fiche, statut_fiche: f?.statut || null, exemples: JSON.parse(g.exemples || '[]').filter(e => visible(e.projet)).slice(-3) };
    }).sort((a, b) => b.n - a.n || String(b.dernier).localeCompare(String(a.dernier)));
    const normaux = new Map();
    for (const g of groupes.filter(g => g.classe === 'normal')) {
      const x = par.get(g.cle), k = normaux.get(g.categorie) || { categorie: g.categorie, cause: cause(g.categorie).libelle, n: 0, n_avant: 0 };
      k.n += x.n; k.n_avant += x.n_avant; normaux.set(g.categorie, k);
    }
    const lN = [...normaux.values()].filter(x => x.n || x.n_avant).map(x => ({ ...x, tendance: sens(x) })).sort((a, b) => b.n - a.n);
    const somme = (l, k) => l.reduce((s, x) => s + x[k], 0);
    const totaux = { defauts: somme(defauts, 'n'), defauts_avant: groupes.filter(g => g.classe === 'defaut').reduce((s, g) => s + par.get(g.cle).n_avant, 0), normaux: somme(lN, 'n'), normaux_avant: somme(lN, 'n_avant'),
      refus_evitables: somme(defauts.filter(d => d.type === 'refus'), 'n'), cartes_evitables: somme(defauts.filter(d => d.type === 'carte'), 'n'), erreurs: somme(defauts.filter(d => d.type === 'erreur'), 'n') };
    return { jours, depuis: iso(debut), totaux, defauts: defauts.slice(0, 30), normaux: lN, nuit: nuit(), en_attente_de_fiche: db.raw.prepare(`SELECT COUNT(*) n FROM feedback_groupes WHERE classe = 'defaut' AND fiche IS NULL`).get().n };
  }
  /** Résultat du dernier passage de nuit (banc : etat/banc-nuit/feedback-nuit.json), s'il a moins de 36 h. */
  function nuit() {
    const d = dossierBanc(); if (!d) return null;
    try {
      const r = JSON.parse(readFileSync(join(d, 'feedback-nuit.json'), 'utf8'));
      if (maintenant() - Date.parse(r.fin || r.debut) > 36 * 3600e3) return null;
      let branche = null; try { const b = readFileSync(join(d, 'feedback-nuit-branche.txt'), 'utf8').trim(); if (b) branche = b; } catch {}
      return { fin: r.fin, rejoues: r.rejoues || 0, reproduits: r.reproduits || 0, corriges_dans_next: r.corriges_dans_next || 0, proposition: r.proposition || null, branche };
    } catch { return null; }
  }
  /** Lignes mises EN TÊTE du point du matin (rien s'il n'y a rien). */
  function lignesMatin() {
    const v = vue({ jours: 7 }), j1 = vue({ jours: 1 });
    if (!v.totaux.defauts && !v.totaux.normaux) return [];
    const fl = d => (d.tendance === 'nouveau' ? ' (nouveau)' : d.tendance === '↑' ? ` ↑ (semaine d’avant : ${d.n_avant})` : d.tendance === '↓' ? ` ↓ (avant : ${d.n_avant})` : '');
    const l = [`🔧 Erreurs et refus évitables : ${j1.totaux.defauts} en 24 h, ${v.totaux.defauts} sur 7 jours (refus ${v.totaux.refus_evitables}, cartes ${v.totaux.cartes_evitables}, erreurs ${v.totaux.erreurs}) ; refus normaux du garde : ${v.totaux.normaux} (pas des défauts).`];
    for (const [i, d] of v.defauts.slice(0, 3).entries()) l.push(`  ${i + 1}. ${d.titre} — ${d.n}×${fl(d)}${d.noyau ? ' · noyau : proposition' : ''}${d.fiche ? ` · fiche ${d.fiche}` : ''}`);
    const n = v.nuit;
    if (n) l.push(`  Nuit : ${n.rejoues} cas rejoués sur le code next, ${n.reproduits} reproduits, ${n.corriges_dans_next} déjà corrigés${n.branche ? ` ; proposition noyau dans la branche ${n.branche}` : n.proposition ? ` ; proposition : ${n.proposition}` : ''}.`);
    return l;
  }

  // ---------------------------------------------------------------- Banc de nuit : export, faits, passage
  /** Fiches à traiter en priorité (les plus fréquentes sur 7 jours), avec de quoi les rejouer. */
  function prioritaires(max = 15) {
    return vue({ jours: 7 }).defauts.slice(0, max).map(d => ({ ...d, rejeu: JSON.parse(groupe(d.cle)?.rejeu || '[]') }));
  }
  function exporterPourNuit() {
    const d = dossierBanc(); if (!d) return null;
    const l = prioritaires(15);
    const corps = { genere_le: iso(), defauts: l.map(x => ({ cle: x.cle, type: x.type, titre: x.titre, categorie: x.categorie, cause: x.cause, noyau: x.noyau, n_7j: x.n, fiche: x.fiche, rejeu: x.rejeu })) };
    const empr = empreinte(JSON.stringify(corps.defauts));
    if (etatLire('export') === empr) return null;
    try { mkdirSync(d, { recursive: true }); const f = join(d, 'feedback-erreurs.json'); writeFileSync(f + '.tmp', JSON.stringify(corps, null, 1)); renameSync(f + '.tmp', f); etatEcrire('export', empr); return f; } catch (e) { journal(`Export pour le banc de nuit impossible : ${e.message}`); return null; }
  }
  function faits() {
    const v = vue({ jours: 7 }), n = v.nuit;
    let rejeu = null; try { rejeu = JSON.parse(readFileSync(join(dossierBanc(), 'feedback-nuit.json'), 'utf8')); } catch {}
    const parCle = new Map((rejeu?.resultats || []).map(r => [r.cle, r]));
    return {
      'Fiches à traiter EN PRIORITÉ (7 jours, les plus fréquentes d’abord)': v.defauts.slice(0, 10).map((d, i) => {
        const r = parCle.get(d.cle);
        return `${i + 1}. [${d.categorie}${d.noyau ? ', NOYAU' : ', hors noyau'}] ${d.titre} — ${d.n}× en 7 j (${d.tendance}) · fiche donnees/evolution/${d.fiche || '(pas encore)'}.json · piste : ${d.piste}${r ? ` · rejeu de la nuit : ${r.verdict}${r.decisions?.length ? ` (${r.decisions.map(x => x.type).join(', ')})` : ''}` : ''}\n   Exemples : ${d.exemples.map(e => `${String(e.at).slice(0, 16)} ${e.outil || ''} ${e.commande ? `« ${e.commande} »` : ''} ${e.message ? `: ${e.message}` : ''}`.trim()).join(' | ')}`;
      }),
      'Refus normaux du garde (pour information : ce ne sont pas des défauts)': v.normaux.map(x => `${x.cause} : ${x.n} (semaine d’avant : ${x.n_avant})`),
      'Banc de nuit (rejeu des refus et cartes sur le code next)': n ? [`${n.rejoues} rejoués, ${n.reproduits} reproduits, ${n.corriges_dans_next} déjà corrigés dans next${n.branche ? ` ; proposition noyau : branche ${n.branche}` : ''}`] : ['pas de rejeu récent'],
    };
  }
  /** Passage de nuit : une tâche « codeur » dans jacquard-next pour les fiches les plus fréquentes (une par nuit au plus). */
  async function passageNuit({ origine = 'routine' } = {}) {
    if (!R().nuit) return { ok: true, rien: true, info: 'passage de nuit désactivé (feedback_erreurs.nuit: false)' };
    if (!db.getProject(PROJET_EVOLUTION)) return { ok: false, error: `projet ${PROJET_EVOLUTION} absent` };
    const jour = iso().slice(0, 10);
    if (etatLire('nuit:jour') === jour) return { ok: true, rien: true, info: 'passage de nuit déjà fait aujourd’hui' };
    const recents = etatLire('nuit:traites') || {};
    // Fiche 7f46832ef053 : une fiche passée « a_verifier » par fermeture-auto (0 nouvelle occurrence depuis le correctif) n'est pas reprise la nuit (elle est rouverte automatiquement si le défaut réapparaît). Filtre appliqué à tout le classement, puis 3 premières (relecture Codex du 06/12 : sinon 10 fiches a_verifier en tête cachaient la 11e).
    const l = prioritaires(Infinity).filter(d => (d.n >= 2 || d.categorie === 'panne_garde') && !['fait', 'ecarte', 'a_verifier'].includes(d.statut_fiche) && !(recents[d.cle] && maintenant() - Date.parse(recents[d.cle]) < 3 * 86400e3)).slice(0, 3);
    if (!l.length) return { ok: true, rien: true, info: 'aucune fiche fréquente à traiter' };
    const d = dossierEvolution(); if (!d) return { ok: false, error: 'dossier de Jacquard Évolution introuvable' };
    const f = faits();
    const dirNuit = join(d, 'nuit'); mkdirSync(dirNuit, { recursive: true });
    const fichierFaits = join(dirNuit, `feedback-${jour}.md`);
    writeFileSync(fichierFaits, [`# Erreurs et refus évitables — passage de nuit du ${jour}`, '', 'Écrit par Jacquard (server/feedback-erreurs.mjs). Exemples masqués (secrets, contenus personnels).', '',
      ...Object.entries(f).flatMap(([t, v]) => [`## ${t}`, '', ...(Array.isArray(v) ? v : [String(v)]).map(x => (/^\d+\./.test(x) ? x : `- ${x}`)), '']),
      `## À traiter cette nuit`, '', ...l.map(x => `- ${x.titre} (fiche ${x.fiche || '-'}, ${x.noyau ? 'NOYAU → proposition' : 'hors noyau → correction dans ta branche'})`), ''].join('\n'));
    const consigne = [
      `Passage de nuit « erreurs et refus évitables » (demande de l’utilisateur : « il faut éviter les demandes où le garde dit non et les erreurs, automatiquement »).`,
      `Lis d'abord : ${fichierFaits}`,
      `Pour chacune des ${l.length} fiche(s) de la rubrique « À traiter cette nuit » (les plus fréquentes d'abord) :`,
      `1. REPRODUIS : un test (scripts/test-*.mjs) ou un scénario qui montre le défaut ; dis-le si tu n'y arrives pas.`,
      `2. Cause HORS NOYAU et correction sûre (consigne du socle, skill, outil de Jacquard, interface, serveur hors garde) : corrige dans TA branche de chantier, avec le test, commit en français. NE DÉPLOIE RIEN : ni deployer_next, ni fusion dans next ou master.`,
      `3. Cause dans le NOYAU (server/garde.mjs, config/regles.yaml, config/protege.yaml) : n'y touche pas ; écris la proposition dans docs/propositions-noyau-feedback-${jour}.md de ta branche (cas reproduit, règle en cause, changement proposé, test de non-régression) et commite-la.`,
      `4. Mets la fiche à jour (donnees/evolution/<id>.json : « statut »: « en_cours », champ « nuit » : ce que tu as fait, branche, commit).`,
      `Jamais de secret ni de contenu personnel dans les tests ou les commits (les exemples sont déjà masqués). Ne demande rien à l’utilisateur. Termine par un bilan court : fiche → reproduit ? corrigé (commit) ? proposition ?`,
    ].join('\n');
    const t = db.createTask({ project_id: PROJET_EVOLUTION, titre: `Nuit : erreurs et refus évitables — ${jour}`, consigne, origine: `routine:feedback-nuit:${String(origine).slice(0, 30)}`, role: 'codeur', max_essais: 1 });
    etatEcrire('nuit:jour', jour);
    for (const x of l) recents[x.cle] = iso();
    etatEcrire('nuit:traites', Object.fromEntries(Object.entries(recents).filter(([, v]) => maintenant() - Date.parse(v) < 14 * 86400e3)));
    try { runner?.emit?.({ type: 'task', task: t }); } catch {}
    journal(`Erreurs et refus évitables : passage de nuit, tâche #${t.id} (${l.length} fiche(s))`, PROJET_EVOLUTION);
    try { Promise.resolve(runner?.runTask?.(t.id)).catch(e => journal(`Passage de nuit #${t.id} : ${e.message}`, PROJET_EVOLUTION)); } catch {}
    return { ok: true, task_id: t.id, fiches: l.map(x => x.fiche), faits: fichierFaits };
  }
  const routines = () => db.getProject(PROJET_EVOLUTION) ? [{ id: 'feedback-nuit', nom: 'Erreurs et refus évitables (passage de nuit)', actif: R().nuit !== false, quand: 'tous les jours 03:40', type: 'role_permanent', role_permanent: 'auditeur', sujets: [SUJET_FEEDBACK] }] : [];

  // ---------------------------------------------------------------- Passage régulier
  let dernierExport = 0;
  function tick() {
    try { lireJournaux(); } catch (e) { journal(`Journal du garde non lu : ${e.message}`); }
    // Fiches en attente (plafond par heure) puis fiches à réécrire (compteurs), les plus fréquentes d'abord.
    for (const g of db.raw.prepare(`SELECT * FROM feedback_groupes WHERE classe = 'defaut' AND (fiche IS NULL OR sale = 1) ORDER BY n DESC LIMIT 50`).all()) { try { assurerFiche(g); } catch {} }
    if (maintenant() - dernierExport > 10 * 60e3) { dernierExport = maintenant(); exporterPourNuit(); db.raw.prepare(`DELETE FROM feedback_occ WHERE at < ?`).run(iso(maintenant() - 60 * 86400e3)); }
  }
  let minuteur = null;
  function demarrer(ms = 5000) { if (minuteur) return; try { tick(); } catch {} minuteur = setInterval(() => { try { tick(); } catch {} }, ms); minuteur.unref?.(); }
  const arreter = () => { clearInterval(minuteur); minuteur = null; };

  return { noter, observer, erreurUI, bugSignale, lireJournaux, tick, demarrer, arreter, vue, lignesMatin, faits, passageNuit, routines, exporterPourNuit, prioritaires, groupe };
}
