// Résumé d'une demande d'accord, en langage clair, SANS JAMAIS MENTIR (demande de l’utilisateur, 26/11).
// La phrase vient d'une analyse déterministe de l'action réelle (outil, commande découpée en sous-commandes, verbes
// réellement présents, cibles réelles, portée de server/portee.mjs, raison du garde), jamais de ce que l'agent en dit.
// Pas de modèle : un gabarit. L'intention déclarée par l'agent (description de l'outil) est rendue à part (« selon
// l'agent ») et comparée aux faits : si elle les contredit, avertissement. Aucune reformulation ne masque un fait
// grave (suppression, écriture, réseau, installation, code exécuté, hors projet, commande non analysée).
import { masquerGuillemets } from './portee.mjs';

const remettre = (s, ch) => s.replace(/\u0001(\d+)\u0001/g, (_, i) => ch[Number(i)]);
// Catégories, de la plus grave à la moins grave (ordre d'affichage).
export const ORDRE = ['suppression', 'ecriture', 'installation', 'reseau', 'code', 'inconnu', 'lecture'];
const LECTURE = new Set(['ls', 'dir', 'cat', 'type', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'wc', 'stat', 'file', 'du', 'df', 'tree', 'pwd', 'echo', 'printf', 'which', 'where', 'whereis', 'command', 'sort', 'uniq', 'cut', 'tr', 'awk', 'diff', 'cmp', 'md5sum', 'sha256sum', 'basename', 'dirname', 'realpath', 'readlink', 'date', 'whoami', 'id', 'uname', 'env', 'printenv', 'test', 'true', 'false', 'jq', 'column', 'nl', 'od', 'xxd', 'strings', 'pdftotext', 'pdfinfo', 'Get-ChildItem', 'Get-Content', 'Get-Item', 'Test-Path', 'Select-String', 'Get-Date', 'Measure-Object', 'Get-Command', 'Resolve-Path', 'Write-Output', 'Write-Host',
  'Get-ItemProperty', 'Get-FileHash', 'Get-Location', 'Get-Process', 'Split-Path', 'Join-Path', 'Get-PSDrive', 'Get-Volume']);
// Filtres PowerShell d'un tube (tri, sélection, mise en forme), sans effet par eux-mêmes (01/12 soir : « | Select-Object -First 5 »
// rendait une simple lecture « commande non analysée »). Seulement SANS bloc de script { … } : un bloc peut exécuter n'importe
// quoi ($_.Delete()…), et reste alors « non analysé ».
const FILTRES_PS = new Set(['Select-Object', 'Sort-Object', 'Where-Object', 'Format-Table', 'Format-List', 'Format-Wide', 'Out-String', 'ConvertTo-Json', 'ConvertFrom-Json', 'ConvertTo-Csv', 'ConvertFrom-Csv', 'Group-Object', 'Get-Unique', 'Compare-Object', 'ft', 'fl']);
const NAVIGATION = new Set(['cd', 'pushd', 'popd', 'Set-Location', 'export', 'set', 'source', '.']);
const SUPPRESSION = new Set(['rm', 'rmdir', 'del', 'erase', 'rd', 'Remove-Item', 'unlink', 'shred']);
const ECRITURE = new Set(['cp', 'mv', 'mkdir', 'touch', 'tee', 'ln', 'install', 'truncate', 'dd', 'chmod', 'chown', 'rsync', 'robocopy', 'copy', 'move', 'ren', 'rename', 'Copy-Item', 'Move-Item', 'New-Item', 'Set-Content', 'Add-Content', 'Out-File', 'Clear-Content', 'Rename-Item', 'icacls', 'takeown', 'patch', 'unzip', 'tar', 'zip']);
const RESEAU = new Set(['curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'nc', 'ncat', 'telnet', 'ftp', 'ping', 'Invoke-WebRequest', 'iwr', 'Invoke-RestMethod', 'irm', 'Start-BitsTransfer']);
const CODE = new Set(['python', 'python3', 'node', 'deno', 'bun', 'ruby', 'perl', 'php', 'bash', 'sh', 'zsh', 'pwsh', 'powershell', 'cmd', 'eval', 'Rscript', 'julia', 'octave', 'matlab']);
const GIT_LECTURE = new Set(['log', 'status', 'diff', 'show', 'remote', 'rev-parse', 'ls-files', 'blame', 'shortlog', 'describe', 'branch', 'tag', 'config', 'grep', 'cat-file', 'ls-tree', 'reflog', 'stash']);
const GIT_RESEAU = new Set(['push', 'pull', 'fetch', 'clone', 'ls-remote', 'submodule']);
const GIT_SUPPR = new Set(['clean', 'rm']);

const court = p => { const s = String(p).replace(/^["']|["']$/g, '').replace(/[\\/]+$/, ''); const m = s.split(/[\\/]/).filter(Boolean); return m.length > 2 ? `…/${m.slice(-2).join('/')}` : s; };
const hoteDe = u => { try { return new URL(u).host; } catch { return null; } };
const estChemin = t => /^([a-z]:)?[\\/~]|^\.{1,2}[\\/]|[\\/]/i.test(t) || /\.[a-z0-9]{1,5}$/i.test(t);

/** Analyse une sous-commande (texte avec guillemets masqués). Rend { categorie, quoi, cibles, hotes, envoi }. */
function analyserSegment(seg, ch) {
  const brut = seg.trim();
  if (!brut) return null;
  const mots = brut.split(/\s+/);
  let i = 0;
  while (i < mots.length && (/^\w+=/.test(mots[i]) || ['sudo', 'nohup', 'time', 'xargs', 'exec', 'env', 'command', 'timeout'].includes(mots[i]) || (mots[i - 1] === 'timeout' && /^\d/.test(mots[i])))) i++;
  const cmd0 = remettre(mots[i] || '', ch), cmd = cmd0.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  const args = mots.slice(i + 1).map(a => remettre(a, ch));
  const argsTexte = args.join(' ');
  const sansRedir = args.filter(a => !/[<>]/.test(a));
  const cibles = sansRedir.filter(a => !/^-/.test(a) && estChemin(a)).map(court);
  const redirs = [...seg.matchAll(/(^|[^>&\d<])\d?>(>?)(?![&])\s*([^\s|;&<>]+)/g)].map(m => ({ ajout: !!m[2], cible: remettre(m[3], ch) })).filter(r => !/^(\/dev\/null|NUL|\$null|&\d)$/i.test(r.cible));
  if (redirs.length) return { categorie: 'ecriture', quoi: `écrit dans ${redirs.map(r => court(r.cible)).join(', ')}${redirs.every(r => r.ajout) ? ' (ajout en fin de fichier)' : ''}`, cibles: redirs.map(r => court(r.cible)) };
  if (!cmd) return null;
  if (NAVIGATION.has(cmd)) return { categorie: 'navigation', quoi: cibles.length ? `se place dans ${cibles[0]}` : 'se déplace', cibles };
  if (cmd === 'find') {
    if (/\s-delete\b/.test(argsTexte) || /-exec\s+(rm|shred|unlink)\b/.test(argsTexte)) return { categorie: 'suppression', quoi: `supprime des fichiers trouvés dans ${cibles[0] || 'le dossier courant'}`, cibles };
    if (/-exec(dir)?\s/.test(argsTexte)) return { categorie: 'inconnu', quoi: `lance une commande sur chaque fichier trouvé (find -exec)`, cibles };
    return { categorie: 'lecture', quoi: `cherche des fichiers dans ${cibles[0] || 'le dossier courant'}`, cibles };
  }
  if (cmd === 'sed') return /(^|\s)-\w*i/.test(argsTexte) ? { categorie: 'ecriture', quoi: `modifie ${cibles.join(', ') || 'un fichier'} sur place (sed -i)`, cibles } : { categorie: 'lecture', quoi: 'transforme du texte (sed, sans écrire)', cibles };
  if (cmd === 'git') {
    // 08/12 (carte Q263) : « git -C <dossier> log » donnait la sous-commande « <dossier> » → « modifie le dépôt ».
    // Les options globales à valeur (-C, -c, --git-dir, --work-tree, --namespace) sont sautées avec leur valeur.
    const sous = args.find((a, i) => !/^-/.test(a) && !/^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(args[i - 1] || '')) || '';
    if (GIT_RESEAU.has(sous)) return { categorie: 'reseau', quoi: `git ${sous}${sous === 'push' ? ' (envoie des commits)' : ' (télécharge)'}`, cibles, envoi: sous === 'push' };
    if (GIT_SUPPR.has(sous) || (sous === 'reset' && /--hard/.test(argsTexte)) || (sous === 'checkout' && /\s--\s|(^|\s)\.$/.test(` ${argsTexte}`))) return { categorie: 'suppression', quoi: `git ${sous} (efface des modifications ou des fichiers)`, cibles };
    if (sous === 'config' && !/--(get|list|l)\b|-l\b/.test(argsTexte) && args.filter(a => !/^-/.test(a)).length >= 3) return { categorie: 'ecriture', quoi: 'change la configuration git', cibles: [] };
    if (sous === 'branch' && /\s-[mMdD]\b|--(move|delete)/.test(` ${argsTexte}`)) return { categorie: 'ecriture', quoi: 'renomme ou supprime une branche git', cibles: [] };
    if (sous === 'stash' && args.length > 1 && !/\b(list|show)\b/.test(argsTexte)) return { categorie: 'ecriture', quoi: 'git stash (met des modifications de côté)', cibles: [] };
    if (GIT_LECTURE.has(sous)) return { categorie: 'lecture', quoi: sous === 'log' || sous === 'shortlog' || sous === 'reflog' ? "lit l'historique git" : `lit l'état git (${sous})`, cibles: [] };
    return { categorie: 'ecriture', quoi: `git ${sous} (modifie le dépôt)`, cibles };
  }
  if (RESEAU.has(cmd)) {
    const urls = args.filter(a => /^https?:\/\//i.test(a)), hotes = [...new Set(urls.map(hoteDe).filter(Boolean))];
    const envoi = (cmd === 'curl' && /(^|\s)(-X\s*(POST|PUT|PATCH|DELETE)|--request\s+(POST|PUT|PATCH|DELETE)|-d\b|--data|-F\b|--form|-T\b|--upload-file|--json)/i.test(` ${argsTexte}`)) || (/^(Invoke-WebRequest|iwr|Invoke-RestMethod|irm)$/i.test(cmd) && /-Method\s+(Post|Put|Patch|Delete)|-Body\b|-InFile\b/i.test(argsTexte)) || ['scp', 'sftp', 'ssh', 'nc', 'ncat', 'telnet', 'ftp'].includes(cmd);
    const ecrit = (cmd === 'curl' && /(^|\s)(-o|--output|-O|--remote-name)\b/.test(` ${argsTexte}`)) || cmd === 'wget';
    return { categorie: 'reseau', quoi: `${envoi ? 'envoie des données à' : 'interroge'} ${hotes.join(', ') || (cmd === 'ssh' || cmd === 'scp' ? 'une autre machine' : 'une adresse réseau')}${ecrit ? ' et enregistre la réponse dans un fichier' : envoi ? '' : ' (lecture)'}`, cibles, hotes, envoi, ecrit };
  }
  if (/^(pip3?|npm|pnpm|yarn|apt(-get)?|apk|brew|winget|choco|conda|cargo|gem|dnf|yum)$/.test(cmd) || (/^python3?$/.test(cmd) && /-m\s+pip\s+install/.test(argsTexte))) {
    if (/\b(install|add|i|ci|update|upgrade|uninstall|remove)\b/.test(argsTexte)) return { categorie: 'installation', quoi: `installe ou change des logiciels (${cmd} ${args.filter(a => !/^-/.test(a)).slice(0, 5).join(' ')})`, cibles: [] };
    if (cmd === 'npm' && /\b(test|run)\b/.test(argsTexte)) return { categorie: 'code', quoi: `lance des scripts du projet (npm ${args[0]})`, cibles: [] };
    return { categorie: 'lecture', quoi: `consulte ${cmd} (${args.slice(0, 2).join(' ')})`, cibles: [] };
  }
  if (/^python3?$/.test(cmd) && /^(-m\s+pip\s+(--version|list|show|freeze)|--version|-V)\s*$/.test(argsTexte.replace(/\s*[12]?>\S*/g, '').trim() + ' ')) return { categorie: 'lecture', quoi: `consulte la version de Python ou de pip`, cibles: [] };
  if (CODE.has(cmd)) {
    const enLigne = /(^|\s)(-c|-e|--eval|\/c|-Command|-EncodedCommand)\b/.test(` ${argsTexte}`);
    const code = enLigne ? args[args.findIndex(a => /^(-c|-e|--eval|\/c|-Command|-EncodedCommand)$/.test(a)) + 1] || '' : '';
    // Seul cas reconnu comme lecture : un « import … ; print(…) » Python sans rien d'autre (vérifier qu'une bibliothèque est là).
    if (enLigne && /^python3?$/.test(cmd) && /^\s*import\s+[\w.,\s]+(;\s*(print\([^()]*(\([^()]*\)[^()]*)*\)|import\s+[\w.,\s]+)\s*)*;?\s*$/.test(code) && !/\b(open|os|subprocess|shutil|socket|requests|urllib|eval|exec|write|remove|unlink|rmtree|system)\b/.test(code.replace(/^\s*import\s+[\w.,\s]+/, ''))) return { categorie: 'lecture', quoi: `vérifie que des bibliothèques Python sont installées (${code.match(/import\s+([\w.,\s]+)/)?.[1].trim().replace(/\s+/g, ' ')})`, cibles: [] };
    return { categorie: 'code', quoi: enLigne ? `exécute du code ${cmd.replace(/3$/, '')} écrit dans la commande (effets non vérifiés)` : `lance le programme ${cibles[0] || cmd} (effets non vérifiés)`, cibles };
  }
  if (SUPPRESSION.has(cmd)) return { categorie: 'suppression', quoi: `supprime ${cibles.join(', ') || 'des fichiers'}`, cibles };
  if (ECRITURE.has(cmd)) {
    const verbe = { cp: 'copie', copy: 'copie', 'Copy-Item': 'copie', rsync: 'synchronise', robocopy: 'copie', mv: 'déplace', move: 'déplace', 'Move-Item': 'déplace', ren: 'renomme', rename: 'renomme', 'Rename-Item': 'renomme', mkdir: 'crée le dossier', 'New-Item': 'crée', touch: 'crée ou touche', chmod: 'change les droits de', chown: 'change le propriétaire de', icacls: 'change les droits de', tar: 'archive ou extrait', unzip: 'extrait', zip: 'archive' }[cmd] || 'écrit';
    return { categorie: 'ecriture', quoi: `${verbe} ${cibles.join(' → ') || 'des fichiers'}`, cibles };
  }
  if (FILTRES_PS.has(cmd) && !/[{}]/.test(brut)) return { categorie: 'lecture', quoi: null, cibles: [] };
  if (LECTURE.has(cmd)) {
    // Arguments d'une commande de lecture : tout ce qui n'est pas une option est un fichier ou un dossier lu
    // (sauf le motif de grep / rg / Select-String, et la valeur de -n / -c pour head / tail).
    const libres = sansRedir.filter((a, k) => !/^-/.test(a) && !/^-(n|c|m|A|B|C|e|maxdepth|name|iname)$/.test(sansRedir[k - 1] || ''));
    const lus = (/^(grep|egrep|fgrep|rg|Select-String)$/.test(cmd) ? libres.slice(1) : /^(echo|printf|which|where|whereis|command|test|date|whoami|id|uname|jq|awk|tr|cut|sort|uniq|column|nl)$/.test(cmd) ? [] : libres).map(court);
    // Filtre d'un tube sans fichier (… | head -40) : pas un fait à part.
    if (!lus.length && /^(head|tail|sort|uniq|cut|tr|wc|grep|egrep|fgrep|rg|awk|column|nl|less|more|jq|Select-String|Measure-Object)$/.test(cmd)) return { categorie: 'lecture', quoi: null, cibles: [] };
    cibles.splice(0, cibles.length, ...lus);
    const nom = { ls: 'liste', dir: 'liste', 'Get-ChildItem': 'liste', tree: 'liste', cat: 'lit', type: 'lit', 'Get-Content': 'lit', head: 'lit le début de', tail: 'lit la fin de', grep: 'cherche dans', rg: 'cherche dans', 'Select-String': 'cherche dans', wc: 'compte les lignes de', which: 'cherche où est installé', where: 'cherche où est installé', echo: 'affiche du texte', printf: 'affiche du texte' }[cmd] || `lit (${cmd})`;
    const obj = cmd === 'which' || cmd === 'where' ? args.filter(a => !/^-/.test(a)).join(', ') : [...new Set(cibles)].join(', ');
    return { categorie: 'lecture', quoi: `${nom}${obj ? ` ${obj}` : nom.startsWith('affiche') || nom.startsWith('lit (') ? '' : ' la sortie précédente'}`, cibles };
  }
  return { categorie: 'inconnu', quoi: `lance « ${cmd0.slice(0, 40)} » (commande non analysée : effets inconnus)`, cibles };
}

/** Faits d'une commande shell : sous-commandes analysées, catégories présentes, cibles, hôtes. */
export function faitsCommande(commande) {
  const { texte, chaines } = masquerGuillemets(String(commande || ''));
  const segments = texte.split(/&&|\|\||[;|\n]/).map(s => analyserSegment(s, chaines)).filter(Boolean);
  const cats = new Set(segments.map(s => s.categorie).filter(c => c !== 'navigation'));
  return { segments, categories: ORDRE.filter(c => cats.has(c)), hotes: [...new Set(segments.flatMap(s => s.hotes || []))], envoi: segments.some(s => s.envoi) };
}

// Mots d'intention dans la description de l'agent (anglais et français).
const DIT_LECTURE = /\b(list|lists|listing|inspect|check|checks|verify|view|show|display|read|look|find|search|count|print|get|see|explore|examine|lister|liste|inspecter|v[ée]rifier|voir|afficher|lire|chercher|compter|regarder|explorer|consulter|examiner|trouver)\b/i;
const DIT_SUPPR = /\b(delete|remove|clean|purge|erase|wipe|drop|prune|rm|supprimer|supprime|effacer|efface|nettoyer|nettoie|vider|retirer)\b/i;
const DIT_ECRIT = /\b(write|create|copy|move|rename|save|edit|modify|update|set|make|build|generate|install|init|commit|add|mkdir|écrire|écrit|créer|crée|copier|copie|déplacer|renommer|enregistrer|modifier|générer|installer|configurer|mettre|ajouter|préparer)\b/i;
const DIT_RESEAU = /\b(fetch|download|upload|curl|wget|http|https|api|github|gitlab|web|url|online|internet|remote|repo|repos|clone|push|pull|request|query|ssh|télécharger|réseau|en ligne|requête|interroger|distant|dépôt)\b/i;

/**
 * Résumé complet d'une demande d'accord. demande : { outil ('natif:Bash' | 'Bash' | 'executer_code' | 'projet'…), input,
 * cible, raisons, portee, phrase }. Rend { phrase, faits: [..], categories, lecture_seule, selon_agent, avertissements: [..], incertain }.
 */
export function resumerAccord(dem = {}) {
  const outil = String(dem.outil || '').replace(/^natif:/, '');
  const input = dem.input || {};
  const commande = input.command || input.commande || input.code || (['Bash', 'PowerShell', 'executer_code', 'executer_sur_pc'].includes(outil) ? dem.cible : '') || '';
  const selon = String(input.description || '').trim() || null;
  const faits = [], avert = [];
  let categories = [], lectureSeule = false, phrase;
  if (commande && /^(Bash|PowerShell|executer_code|executer_sur_pc)$/.test(outil)) {
    const f = faitsCommande(commande);
    categories = f.categories;
    // Une ligne par sous-commande utile, dans l'ordre (les « cd » sont repliés dans la suivante).
    for (const s of f.segments) if (s.quoi && !faits.some(x => x.texte === s.quoi)) faits.push({ categorie: s.categorie, texte: s.quoi });
    lectureSeule = categories.length > 0 && categories.every(c => c === 'lecture');
    const lieu = { executer_code: 'dans le bac à sable', executer_sur_pc: 'sur ton PC', PowerShell: 'sur ton PC (PowerShell)' }[outil] || 'sur le serveur Jacquard';
    const grave = categories.filter(c => c !== 'lecture');
    const resumeCat = { suppression: 'SUPPRIME des fichiers', ecriture: 'écrit ou modifie des fichiers', installation: 'installe des logiciels', reseau: f.envoi ? `envoie des données sur le réseau (${f.hotes.join(', ') || 'adresse non lue'})` : `interroge ${f.hotes.join(', ') || 'le réseau'}`, code: 'exécute du code dont les effets ne sont pas vérifiés', inconnu: 'lance une commande non analysée', lecture: 'lit' };
    const lus = [...new Set(f.segments.filter(s => s.categorie === 'lecture').flatMap(s => s.cibles))];
    const lecturesUtiles = [...new Set(f.segments.filter(s => s.categorie === 'lecture' && s.quoi).map(s => s.quoi))];
    phrase = lectureSeule
      ? `Lecture seule ${lieu} : ${lecturesUtiles.slice(0, 3).join(', ')}${lecturesUtiles.length > 3 ? '…' : ''} ; n'écrit rien, ne supprime rien.`
      : `${grave.map(c => resumeCat[c]).join(', ').replace(/^./, c => c.toUpperCase())} ${lieu}${categories.includes('lecture') ? `, et lit${lus.length ? ` ${lus.slice(0, 2).join(', ')}` : ' des informations'}` : ''}.`;
    if (!categories.length) phrase = `Commande ${lieu} sans action reconnue (seulement des déplacements de dossier).`;
  } else if (outil === 'Write' || outil === 'Edit' || outil === 'MultiEdit' || outil === 'NotebookEdit') {
    categories = ['ecriture'];
    const f = court(input.file_path || input.notebook_path || dem.cible || '');
    faits.push({ categorie: 'ecriture', texte: `${outil === 'Write' ? (dem.portee?.action === 'écraser' ? 'remplace tout le contenu de' : 'écrit') : 'modifie'} ${f}` });
    phrase = `${outil === 'Write' ? (dem.portee?.action === 'écraser' ? 'Remplace tout le contenu de' : 'Écrit') : 'Modifie'} le fichier ${f}.`;
  } else if (/^(Read|Glob|Grep|LS)$/.test(outil)) {
    categories = ['lecture']; lectureSeule = true;
    faits.push({ categorie: 'lecture', texte: `lit ${court(input.file_path || input.path || input.pattern || dem.cible || '')}` });
    phrase = `Lecture seule : ${faits[0].texte} ; n'écrit rien.`;
  } else if (/^(WebFetch|WebSearch)$/.test(outil) || /^mcp__playwright__/.test(outil)) {
    categories = ['reseau'];
    const h = hoteDe(input.url || '') || input.query || dem.cible || '';
    faits.push({ categorie: 'reseau', texte: outil === 'WebSearch' ? `cherche sur le web « ${String(h).slice(0, 60)} »` : `ouvre la page ${h}` });
    phrase = `${faits[0].texte.replace(/^./, c => c.toUpperCase())} (réseau, lecture).`;
  } else if (outil === 'ouvrir_pr') {
    // PR (server/modifs-fil.mjs) : faits tirés de l'action figée, jamais du texte d'un agent.
    categories = ['reseau'];
    const c = String(input.commit || '').slice(0, 8);
    faits.push({ categorie: 'reseau', texte: `pousse la branche ${input.branche} (commit ${c}) vers ${input.hote || 'la forge'}` });
    faits.push({ categorie: 'reseau', texte: `ouvre une PR « ${String(input.titre || '').slice(0, 120)} » : ${input.branche} → ${input.base} sur ${input.depot}` });
    if (input.stat) faits.push({ categorie: 'ecriture', texte: `${input.commits || '?'} commit(s) : ${input.stat}` });
    phrase = `Publie ${input.commits || ''} commit(s) sur ${input.forge === 'github' ? 'GitHub' : 'Forgejo'} (${input.depot}) et ouvre une PR vers ${input.base}.`.replace('  ', ' ');
  } else {
    // Outil de Jacquard (ranger un projet, connecteurs…) : on dit l'outil et sa cible, sans interpréter.
    categories = dem.suppression ? ['suppression'] : ['inconnu'];
    faits.push({ categorie: categories[0], texte: `${outil || 'action'} : ${String(dem.cible || dem.phrase || '').slice(0, 160)}` });
    phrase = `${dem.suppression ? 'SUPPRESSION — ' : ''}Action de Jacquard « ${outil} » sur ${String(dem.cible || dem.phrase || '?').slice(0, 120)}.`;
  }
  // Faits du serveur, toujours montrés : portée et hors projet ne sont jamais reformulés ni cachés.
  const po = dem.portee;
  if (po && po.fichiers) faits.push({ categorie: po.action === 'supprimer' ? 'suppression' : 'ecriture', texte: `portée estimée : ${po.action} ${po.fichiers} fichier${po.fichiers > 1 ? 's' : ''}${po.hors_projet ? ', hors du projet' : ''}${po.reversible ? '' : ', irréversible'}` });
  if (dem.suppression && !categories.includes('suppression')) { categories = ['suppression', ...categories]; faits.unshift({ categorie: 'suppression', texte: 'le garde l’a classée comme suppression' }); }
  // Comparaison avec ce que l'agent dit vouloir faire.
  if (selon) {
    const graves = [];
    if (categories.includes('suppression') && !DIT_SUPPR.test(selon)) graves.push('elle supprime');
    if (categories.includes('ecriture') && DIT_LECTURE.test(selon) && !DIT_ECRIT.test(selon)) graves.push('elle écrit');
    if (categories.includes('installation') && !/install/i.test(selon)) graves.push('elle installe des logiciels');
    if (categories.includes('reseau') && !DIT_RESEAU.test(selon)) graves.push(`elle utilise le réseau${f0(dem) ? ` (${f0(dem)})` : ''}`);
    if (categories.includes('reseau') && faitsCommande(commande).envoi && DIT_LECTURE.test(selon) && !/\b(send|upload|post|push|envoyer|publier)\b/i.test(selon)) graves.push('elle envoie des données');
    if (graves.length) avert.push(`La description de l'agent ne correspond pas à la commande : ${graves.join(', ')}.`);
  }
  const incertain = categories.includes('code') || categories.includes('inconnu') ? 'Une partie de la commande n’a pas pu être analysée : ses effets ne sont pas vérifiés.' : null;
  return { phrase, faits, categories, lecture_seule: lectureSeule, selon_agent: selon, avertissements: avert, incertain, raisons: dem.raisons || [] };
}
const f0 = dem => { try { return faitsCommande(dem.input?.command || dem.cible || '').hotes.join(', '); } catch { return ''; } };
