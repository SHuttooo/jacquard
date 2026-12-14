// Commandes PC sans carte (07/12 soir, l’utilisateur : « Je ne veux pas devoir accepter tout, c'est des choses simples »,
// « il faut faire un garde comme Claude Code »). Avant : TOUTE commande d'un agent sur le PC = une carte, même
// « git branch » ou « git ls-remote ». Désormais, comme le mode Auto de Claude Code : un fil en Exécution (ou en Édition
// dans un projet de code), hors mode Plan et hors projet sensible, lance tout seul ce qui se défait (lectures, git local,
// merge sans push, compilation, écriture de fichiers du dépôt). Reste une carte : l'irrémédiable grave seulement
// (suppression, push et réécriture d'historique, envoi vers l'extérieur, système). Le garde du PC revérifie toujours
// chaque commande au moment de la lancer et bloque ses interdits (secrets, zones protégées) : rien ne change pour eux.

// Premier mot de chaque morceau de commande (séparateurs ; && || | et retours à la ligne), en minuscules, sans « & » ni « . ».
function premiersMots(cmd) {
  return String(cmd || '').split(/;|&&|\|\||\||\r?\n/).map(s => s.trim().replace(/^[&.]\s*/, '').replace(/^["']|["']$/g, ''))
    .filter(Boolean).map(s => s.split(/\s+/)[0].toLowerCase().replace(/\.exe$/, ''));
}

const SUPPRESSION = new Set(['remove-item', 'ri', 'rm', 'rmdir', 'rd', 'del', 'erase', 'clear-recyclebin', 'clear-content', 'remove-itemproperty', 'clear-itemproperty']);
const SYSTEME = new Set(['format', 'format-volume', 'diskpart', 'stop-computer', 'restart-computer', 'shutdown', 'bcdedit', 'set-executionpolicy',
  'stop-process', 'taskkill', 'winget', 'choco', 'msiexec', 'sc', 'schtasks', 'register-scheduledtask', 'set-service', 'new-service', 'remove-service',
  'net', 'netsh', 'icacls', 'takeown', 'cipher', 'vssadmin', 'wmic', 'send-mailmessage', 'scp', 'sftp', 'ftp', 'rsync', 'ssh']);
// git : ce qui envoie, détruit du travail non sauvegardé ou réécrit l'historique.
const GIT_GRAVE = /\bgit(\.exe)?\s+(-C\s+\S+\s+)?(push|send-email|request-pull|filter-branch|filter-repo|clean\b|reset\s+[^;&|]*--hard|checkout\s+[^;&|]*\s--\s|checkout\s+--\s|restore\b|branch\s+[^;&|]*-[dD]\b|branch\s+[^;&|]*--delete|tag\s+[^;&|]*-d\b|stash\s+(drop|clear)|reflog\s+(expire|delete)|update-ref\s+-d|gc\s+[^;&|]*--prune|remote\s+(add|set-url|remove|rm|rename)|lfs\s+push|config\s+[^;&|]*--(global|system))/i;
// Envoi vers l'extérieur par le réseau (lire une page reste permis).
const ENVOI = /\b(Invoke-WebRequest|Invoke-RestMethod|iwr|irm|curl|wget)\b[^;&|\n]*(-Method\s+['"]?(Post|Put|Delete|Patch)|-X\s*['"]?(POST|PUT|DELETE|PATCH)|--data\b|--data-\w+|\s-d\s|\s-F\s|--form\b|--upload-file|-InFile|-Body\b|-T\s)/i;
const PUBLIE = /\b(npm|pnpm|yarn|bun)\s+(publish|unpublish|deprecate)\b|\bgh\s+(pr|issue|release|repo|gist|api)\b|\b(twine|cargo)\s+(upload|publish)\b|\bdocker\s+push\b/i;
const REGISTRE = /\breg(\.exe)?\s+(delete|add|import)\b|Remove-Item\s+[^;&|]*HK(LM|CU)|\bSet-ItemProperty\s+[^;&|]*HK(LM|CU)|\bNew-ItemProperty\b/i;

// 08/12-c (carte Q282, « git push origin lot/75 lot/78 2>&1 | Out-String; git ls-remote … ») : pousser des branches de
// travail nommées (ni main, master, HEAD, refs/, +, :, .., ni option autre que -u/-q/-v) n'a plus de carte d'office. Le
// garde du PC (avis préalable, obligatoire pour partir sans carte) vérifie que le remote est bien la forge Forgejo et que
// rien ne réécrit son adresse ; sinon il répond « ask » et la carte revient. Phrases de l’utilisateur du 07/12 soir et du 08/12.
const PUSH_TRAVAIL = /^git(?:\.exe)?\s+push(?:\s+(?:-u|--set-upstream|-q|--quiet|-v|--verbose))*\s+(?:[A-Za-z][\w.-]*|https?:\/\/[\w.:\/-]+)((?:\s+[A-Za-z0-9_][\w./-]*)+)$/i;
function sansPushTravail(c) {
  return String(c || '').split(/(;|&&|\|\||\||\r?\n)/).map(seg => {
    const s = seg.replace(/\s*\d?>&\d/g, '').replace(/\s*2>\s*\$null/gi, '').trim(), m = s.match(PUSH_TRAVAIL);
    return m && m[1].trim().split(/\s+/).every(b => !/(^|\/)(main|master|head)$/i.test(b) && !/^refs\//i.test(b) && !/\.\.|\/\/|\/$/.test(b)) ? ' ' : seg;
  }).join('');
}

/** Raison de garder une carte (irrémédiable grave), ou null si la commande se défait. */
export function raisonCartePC(cmd) {
  const c = String(cmd || '');
  const mots = premiersMots(c);
  const sup = mots.find(m => SUPPRESSION.has(m)); if (sup) return `suppression (${sup})`;
  const sys = mots.find(m => SYSTEME.has(m)); if (sys) return `commande système ou réseau sortant (${sys})`;
  if (GIT_GRAVE.test(sansPushTravail(c))) return 'git : envoi, suppression ou réécriture d’historique';
  if (ENVOI.test(c)) return 'envoi de données sur le réseau';
  if (PUBLIE.test(c)) return 'publication en ligne';
  if (REGISTRE.test(c)) return 'registre Windows';
  // Code lancé depuis un texte (Invoke-Expression, -EncodedCommand) : on ne sait pas ce qu'il fera.
  if (/\b(Invoke-Expression|iex)\b|-e(nc(odedcommand)?)?\s+[A-Za-z0-9+/=]{16,}/i.test(c)) return 'code construit à la volée (Invoke-Expression, commande encodée)';
  return null;
}

/**
 * Faut-il une carte pour cette commande PC ? { carte: bool, raison }.
 * permissions : mode du fil (« plan » = lecture seule) ; niveau : niveau effectif du fil (lecture | edition | execution).
 */
// Lecture pure (07/12, preuve Q253 : « Lecture seule sur ton PC : lit Saved\compilation.log » attendait une validation) :
// une commande qui ne fait que lire n'a JAMAIS de carte, quel que soit le mode ou le niveau (hors projet sensible).
// Analyse déterministe de server/resume-accord.mjs (la même qui écrit « Lecture seule » sur la carte), plus un contrôle git
// strict : « git stash », « git branch nom », « git tag v1 » y passent pour des lectures alors qu'ils changent le dépôt.
import { faitsCommande } from './resume-accord.mjs';
const GIT_LIT = new Set(['log', 'status', 'diff', 'show', 'rev-parse', 'ls-files', 'blame', 'shortlog', 'describe', 'grep', 'cat-file', 'ls-tree', 'merge-base', 'rev-list', 'whatchanged', 'name-rev', 'for-each-ref', 'show-ref', 'count-objects', 'check-ignore', 'version', 'help']);
function gitLit(seg) {
  const m = seg.match(/\bgit(?:\.exe)?\s+(?:-C\s+\S+\s+|--no-pager\s+)*([\w-]+)(.*)$/i); if (!m) return true;
  const sub = m[1].toLowerCase(), args = m[2].trim().split(/\s+/).filter(Boolean);
  if (GIT_LIT.has(sub)) return true;
  const positionnels = args.filter(x => !x.startsWith('-'));
  // 08/12 (carte Q270) : « git branch --show-current », « --contains <commit> » sont des lectures (le commit n'est pas un nom de branche à créer).
  if (sub === 'branch' || sub === 'tag') return !args.some(x => /^-(d|D|m|M|c|C|f|-delete|-move|-copy|-force|-set-upstream-to|-unset-upstream|-edit-description)$/.test(x)) && (!positionnels.length || args.some(x => /^(-l|--list|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(x)));
  // git ls-remote vers un remote NOMMÉ (origin…) : lit la liste des branches, n'écrit rien. Une adresse écrite (https://…,
  // chemin) reste non lue comme lecture : elle pourrait emporter des données dans l'URL (règle du 07/12).
  if (sub === 'ls-remote') { const p = args.filter(x => !x.startsWith('-')); return !!p[0] && /^[A-Za-z][\w.-]*$/.test(p[0]); }
  if (sub === 'remote') return !positionnels.length || /^(show|get-url)$/.test(positionnels[0]);
  if (sub === 'stash') return /^(list|show)$/.test(positionnels[0] || '');
  if (sub === 'config') return args.some(x => /^(--get|--get-all|--get-regexp|-l|--list)$/.test(x));
  return false;
}
export function lecturePC(cmd) {
  const c = String(cmd || '');
  if (!c.trim() || raisonCartePC(c)) return false;
  const f = faitsCommande(c);
  // git ls-remote est classé « réseau » (il interroge la forge) mais ne fait que lire : lecture ici (08/12, Q271, fiche 17f32ce8901c).
  if (!f.categories.length || !f.segments.every((x, i) => x.categorie === 'lecture' || (x.categorie === 'reseau' && !x.envoi && /ls-remote/.test(x.quoi || '')))) return false;
  return c.split(/;|&&|\|\||\||\r?\n/).every(gitLit);
}

// Modes du fil (07/12) : « demander » = une carte pour chaque commande (sauf règle « Toujours ») ; « auto » = Classique,
// par défaut (carte seulement pour l'irrémédiable grave) ; « turbo » = carte seulement pour supprimer, envoyer, publier
// ou pousser (la suppression garde sa carte même en Turbo, règle du 26/11), quel que soit le niveau ; « plan » = lecture seule.
// Édition (08/12, phrase noyau de l’utilisateur : « en mode Édition, une copie, un build, un script ou un aperçu qui ne touchent
// que le dossier du projet ne demandent plus d'accord ») : chaque morceau est une lecture, ou un de ces gestes avec des
// chemins RELATIFS au dossier du projet (ni lecteur, ni « .. », ni \serveur, ni ~, ni variable d'environnement). Le garde
// du PC donne en plus son avis avant de partir sans carte (dossier du projet seulement : sinon « ask » → carte).
// [\\/] : barre oblique OU contre-oblique (les chemins Windows en ont ; [\/] seul ne prenait que « / »).
const CHEMIN_HORS = /(^|[\s'"=,(])([A-Za-z]:[\\/]|[\\/]{2}|[\\/]|~|\.\.([\\/]|$|\s))|\$env:|\$\{?[A-Za-z_]+\}?[\\/]|%[A-Za-z_]+%|\$\(/;
const CHEMIN_SCRIPT = String.raw`(?!\S*\.\.)(?:\.[\\/])?(?![A-Za-z]:|[\\/]|\.\.)[\w.\-\\/]+`;
const GESTES_PROJET = [
  // copie et dossiers dans le projet
  /^(copy-item|cpi|cp|copy)\s+\S/i,
  /^(new-item|ni|mkdir|md)\s+\S/i,
  // build, tests et aperçu (serveur local) des outils courants
  /^(npm|pnpm|yarn|bun)(\.cmd)?\s+(run\s+)?(build|dev|preview|start|serve|test|lint|check|typecheck|format)(:[\w-]+)?(\s|$)/i,
  /^npx(\.cmd)?\s+(--no-install\s+)?(astro|vite|next|nuxt|tsc|eslint|prettier|vitest|jest|playwright|serve|http-server)(\s|$)/i,
  /^dotnet\s+(build|test|run|restore|format)(\s|$)/i,
  /^cargo\s+(build|test|run|check|fmt|clippy)(\s|$)/i,
  /^go\s+(build|test|run|vet)(\s|$)/i,
  /^(msbuild|make|ninja|gradlew?|mvn)(\.exe|\.bat|\.cmd)?(\s|$)/i,
  /^cmake\s+(--build|-S|-B)(\s|$)/i,
  // script du projet : .\Build.bat, cmd /c Build.bat, powershell -File .\x.ps1, node x.mjs, python x.py
  new RegExp(String.raw`^${CHEMIN_SCRIPT}\.(bat|cmd|ps1)(\s|$)`, 'i'),
  new RegExp(String.raw`^cmd(\.exe)?\s+\/c\s+${CHEMIN_SCRIPT}\.(bat|cmd)(\s|$)`, 'i'),
  new RegExp(String.raw`^(powershell|pwsh)(\.exe)?\s+(-\w+(\s+(Bypass|RemoteSigned))?\s+)*-File\s+${CHEMIN_SCRIPT}\.ps1(\s|$)`, 'i'),
  new RegExp(String.raw`^(node|python3?|py)(\.exe)?\s+${CHEMIN_SCRIPT}\.(m?js|cjs|ts|py)(\s|$)`, 'i'),
];
const sansBruitPC = c => String(c || '').replace(/\s*\d?>&\d/g, '').replace(/\s*2>\s*\$null/gi, '').replace(/\|\s*(Out-String|Out-Null|Select-Object\s+-(First|Last)\s+\d+)\b/gi, '').trim();
/** La commande n'est-elle faite que de lectures et de copies, builds, scripts ou aperçus DANS le dossier du projet ? */
export function travailProjetPC(cmd) {
  const c = sansBruitPC(cmd);
  if (!c || raisonCartePC(c) || /[`<>]|\|\||(^|[^|])\|(?!\|)/.test(c.replace(/\s*\|\s*$/, ''))) return false;
  const segs = c.split(/;|&&|\r?\n/).map(x => x.trim()).filter(Boolean);
  if (!segs.length) return false;
  return segs.every(seg => lecturePC(seg) || (GESTES_PROJET.some(re => re.test(seg)) && !CHEMIN_HORS.test(seg.replace(/^cmd(\.exe)?\s+\/c\s+/i, 'cmd ').replace(/^\S+/, ''))));
}

const GRAVE_TURBO = /^(suppression|git : envoi|envoi|publication)|réseau sortant \((ssh|scp|sftp|ftp|rsync|send-mailmessage)\)/;
export function cartePC({ cmd, projet = null, permissions = null, niveau = null, regles = [] } = {}) {
  if (projet?.sensible) return { carte: true, raison: 'projet sensible' };
  if (lecturePC(cmd)) return { carte: false, raison: 'lecture seule' };
  if (permissions === 'plan') return { carte: true, raison: 'fil en mode Plan (lecture seule)' };
  if (projet?.id && couvertParRegle(cmd, projet.id, regles)) return { carte: false, raison: 'toujours autorisé pour ce projet' };
  if (permissions === 'demander') return { carte: true, raison: 'mode Demander : chaque commande t’est demandée' };
  const r = raisonCartePC(cmd);
  if (permissions === 'turbo') return r && GRAVE_TURBO.test(r) ? { carte: true, raison: r } : { carte: false, raison: 'mode Turbo' };
  const code = projet?.kind === 'code' || (projet?.kind === 'racine' && projet?.owner_id === 'proprio');
  if (niveau === 'edition' && !r && travailProjetPC(cmd)) return { carte: false, raison: 'Édition : copie, build, script ou aperçu dans le dossier du projet' };
  if (!(niveau === 'execution' || (code && niveau === 'edition'))) return { carte: true, raison: niveau === 'lecture' ? 'fil en Lecture' : 'fil sans le niveau Exécution' };
  return r ? { carte: true, raison: r } : { carte: false, raison: 'se défait (lecture, git local, compilation…)' };
}

// ---------- « Toujours pour ce projet » (carte à trois boutons) ----------
// Règle mémorisée dans data/regles-autorisees.json : { outil: 'executer_sur_pc', prefixe: 'git merge', projet }. Préfixe =
// les deux premiers mots d'une commande SIMPLE (pas d'enchaînement, d'affectation ni d'interpréteur : comme pour Bash).
// Jamais pour une suppression ni ce qui envoie : raisonCartePC garde alors sa carte à chaque fois.
// 07/12 soir (Q254, « git push origin proto/socle 2>&1 | Out-String; git status -s ») : une commande composée garde son
// « Toujours » si UN SEUL de ses morceaux n'est pas une lecture (les lectures passent seules) ; et un push SIMPLE vers une
// branche de travail (ni main ni master, ni --force, ni suppression, ni refspec) peut être « toujours permis » pour CE
// remote et CETTE branche (préfixe = la commande entière), jamais pour tout push.
const SANS_BRUIT = c => String(c || '').replace(/\s*\d?>&\d/g, '').replace(/\s*2>\s*\$null/gi, '').replace(/\|\s*Out-String\b/gi, '').trim();
const morceaux = c => SANS_BRUIT(c).split(/;|&&|\|\||\||\r?\n/).map(x => x.trim()).filter(Boolean);
function pushBranche(seg) {
  const m = String(seg).match(/^git(?:\.exe)?\s+push\s+(\w[\w.-]*)\s+(\w[\w./-]*)$/i);
  // ni main/master/HEAD sous un autre nom (refs/heads/main, heads/master, origin/main), ni ref complète, ni « .. »
  if (!m || /(^|\/)(main|master|head)$/i.test(m[2]) || /^refs\//i.test(m[2]) || /\.\./.test(m[2])) return null;
  return `git push ${m[1]} ${m[2]}`;
}
function regleMorceau(c, projet) {
  const push = pushBranche(c); if (push) return { outil: 'executer_sur_pc', prefixe: push, projet };
  if (/[;&|`<>\n]|\$\(/.test(c)) return null;
  const mots = c.split(/\s+/);
  const prefixe = mots[0] + (mots[1] && /^[a-z][\w-]*$/i.test(mots[1]) ? ' ' + mots[1] : '');
  if (/^([A-Za-z_$][\w:]*=|(bash|sh|cmd|powershell|pwsh|python3?|py|node|deno|bun|perl|ruby|iex|invoke-expression)\b)/i.test(prefixe)) return null;
  // Intégration 07/12 : jamais de « Toujours » pour ce qui garde sa carte (suppression, git grave, envoi, publication, système, registre, code à la volée).
  if (raisonCartePC(c)) return null;
  return { outil: 'executer_sur_pc', prefixe, projet };
}
export function reglePC(cmd, projet) {
  if (!String(cmd || '').trim() || !projet) return null;
  const autres = morceaux(cmd).filter(m => !lecturePC(m));
  return autres.length === 1 ? regleMorceau(autres[0], projet) : null;
}
/** La commande est-elle couverte par une règle « Toujours pour ce projet » ? (chaque morceau qui n'est pas une lecture) */
export function couvertParRegle(cmd, projet, regles = []) {
  if (!projet || !String(cmd || '').trim()) return false;
  const autres = morceaux(cmd).filter(m => !lecturePC(m)); if (!autres.length) return false;
  return autres.every(m => { const r = regleMorceau(m, projet); return r && (regles || []).some(x => x && x.outil === 'executer_sur_pc' && x.projet === projet && x.prefixe === r.prefixe); });
}
