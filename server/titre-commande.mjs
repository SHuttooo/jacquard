// Titre lisible d'une commande lancée sur le PC (01/12/2026, retour de l’utilisateur sur la liste des fils : « $ErrorActionPreference
// ='Stop'; $d='\\dri… », « pas clair »). Comme la description d'une commande dans Claude Code : un verbe à l'infinitif et
// son objet, en français, 3 à 8 mots, JAMAIS de code. La commande exacte reste dans le détail (survol, « i »).
//   1. le titre donné par l'agent (paramètre « titre » d'executer_sur_pc), s'il est propre ;
//   2. sinon un résumé tiré de la commande elle-même (verbe reconnu + nom du fichier ou du dossier visé) ;
//   3. sinon « Commande sur le PC ».
// Module pur, sans dépendance : testé par scripts/test-titre-commande.mjs.

const MAX = 70;
// Un titre ne doit rien contenir qui ressemble à du code.
const CODE = /[$;|{}<>`=\\]|&&|\b[A-Z][a-z]+-[A-Z][A-Za-z]+\b|(^|\s)-{1,2}[a-z]/;

const VERBES = [
  [/^(copy-item|cp|copy|xcopy|robocopy)$/i, 'Copier'],
  [/^(move-item|mv|move)$/i, 'Déplacer'],
  [/^(rename-item|ren|rename)$/i, 'Renommer'],
  [/^(remove-item|rm|del|erase|rmdir|rd)$/i, 'Supprimer'],
  [/^(mkdir|md)$/i, 'Créer le dossier'],
  [/^(set-content|out-file|add-content|tee-object)$/i, 'Écrire'],
  [/^(expand-archive|unzip)$/i, 'Décompresser'],
  [/^(compress-archive|zip)$/i, 'Compresser'],
  [/^(invoke-webrequest|iwr|wget|curl|curl\.exe|invoke-restmethod|irm|start-bitstransfer)$/i, 'Télécharger'],
  [/^(start-process|start|saps|invoke-item|ii|explorer|explorer\.exe)$/i, 'Ouvrir'],
  [/^(stop-process|kill|taskkill|spps)$/i, 'Arrêter'],
  [/^(get-process|ps|tasklist)$/i, 'Lister les programmes ouverts'],
  [/^(get-childitem|ls|dir|gci|tree)$/i, 'Lister'],
  [/^(get-content|cat|type|gc)$/i, 'Lire'],
  [/^(select-string|sls|findstr|grep)$/i, 'Chercher dans'],
  [/^(test-path)$/i, 'Vérifier'],
  [/^(get-item|get-itemproperty|gi)$/i, 'Regarder'],
  [/^(blender|blender\.exe)$/i, 'Lancer Blender'],
  [/^(ffmpeg|ffmpeg\.exe)$/i, 'Convertir'],
];
// Actions qui changent quelque chose : elles passent avant les lectures pour nommer la commande.
const ACTIONS = new Set(['Copier', 'Déplacer', 'Renommer', 'Supprimer', 'Créer le dossier', 'Créer', 'Écrire', 'Décompresser', 'Compresser', 'Télécharger', 'Ouvrir', 'Arrêter', 'Installer', 'Lancer', 'Lancer Blender', 'Convertir', 'Cloner', 'Mettre à jour', 'Envoyer', 'Enregistrer']);
const SANS_OBJET = new Set(['Lister les programmes ouverts', 'Lancer Blender']);
const OPTIONS_A_VALEUR = /^-(destination|filter|include|exclude|pattern|encoding|itemtype|value|argumentlist|windowstyle|outfile|uri|method|name|newname|erroraction)$/i;

const sansGuillemets = s => String(s || '').replace(/^["']|["']$/g, '');
const court = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Nom lisible d'un chemin : dernier élément, sans variable ni joker. */
function nomDe(arg, vars) {
  let a = sansGuillemets(arg).replace(/\$\{?(\w+)\}?/g, (m, v) => vars[v.toLowerCase()] ?? '');
  a = a.replace(/[\\/]+$/, '');
  const der = a.split(/[\\/]/).filter(Boolean).pop() || '';
  if (!der || /[*?$]/.test(der) || der.length < 2) return '';
  // Sans extension (« Facture novembre », pas « Facture novembre.pdf ») et pas trop long.
  return court(der.replace(/\.[a-z0-9]{1,5}$/i, '') || der, 42);
}

/** Découpe une ligne de commande en mots (guillemets respectés). */
function mots(s) {
  const out = []; const re = /"([^"]*)"|'([^']*)'|(\S+)/g; let m;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function analyser(instr, vars) {
  const ms = mots(instr.trim());
  if (!ms.length) return null;
  if (ms[0] === '&' || ms[0] === '.') ms.shift();
  let [cmd = '', ...args] = ms;
  cmd = cmd.replace(/^&\s*/, '').replace(/^\.\\/, '');
  const base = cmd.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  // Gestionnaires et outils à sous-commande.
  if (/^(npm|pnpm|yarn)$/.test(base)) {
    if (/^(i|install|ci|add)$/.test(args[0] || '')) return { verbe: 'Installer', objet: args.find(a => !a.startsWith('-') && a !== args[0]) || 'les dépendances' };
    if (/^(test|t)$/.test(args[0] || '')) return { verbe: 'Lancer', objet: 'les tests' };
    if (args[0] === 'run' && args[1]) return { verbe: 'Lancer', objet: `« ${args[1]} »` };
    return { verbe: 'Lancer', objet: base };
  }
  if (/^(pip|pip3|winget|choco|scoop)$/.test(base) && /^(install|add)$/.test(args[0] || '')) return { verbe: 'Installer', objet: args.filter(a => !a.startsWith('-')).slice(1).join(', ') || 'un logiciel' };
  if (base === 'git') {
    const s = args[0] || '';
    if (s === 'clone') return { verbe: 'Cloner', objet: nomDe(args.find((a, i) => i > 0 && !a.startsWith('-')) || '', vars).replace(/\.git$/, '') || 'un dépôt' };
    if (s === 'pull' || s === 'fetch') return { verbe: 'Mettre à jour', objet: 'le dépôt' };
    if (s === 'push') return { verbe: 'Envoyer', objet: 'les modifications' };
    if (s === 'commit') return { verbe: 'Enregistrer', objet: 'les modifications' };
    if (s === 'checkout' || s === 'restore') return { verbe: 'Restaurer', objet: nomDe(args.at(-1), vars) || 'des fichiers' };
    return { verbe: 'Regarder', objet: 'le dépôt' };
  }
  if (base === 'docker') return { verbe: args[0] === 'ps' ? 'Lister les conteneurs' : 'Commande Docker', objet: '' };
  if (/^(python|python3|py|node|pwsh|powershell)(\.exe)?$/.test(base)) {
    const f = args.find(a => /\.(py|m?js|ps1)$/i.test(a));
    return f ? { verbe: 'Lancer', objet: nomDe(f, vars) } : null;
  }
  if (base === 'new-item') {
    const dossier = /directory/i.test(args.join(' '));
    const cible = args.find((a, i) => !a.startsWith('-') && !OPTIONS_A_VALEUR.test(args[i - 1] || ''));
    return { verbe: dossier ? 'Créer le dossier' : 'Créer', objet: nomDe(cible || '', vars) };
  }
  const v = VERBES.find(([re]) => re.test(base));
  if (!v) return /\.(ps1|bat|cmd)$/i.test(base) ? { verbe: 'Lancer', objet: base.replace(/\.(ps1|bat|cmd)$/i, '') } : null;
  // Premier argument qui n'est ni une option ni la valeur d'une option (sauf -Path / -LiteralPath, qui donnent la cible).
  let cible = '';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-(path|literalpath|filepath|uri)$/i.test(a)) { cible = args[i + 1] || ''; break; }
    if (a.startsWith('-') || /^\/[A-Za-z?]{1,6}(:\S*)?$/.test(a)) continue;
    if (OPTIONS_A_VALEUR.test(args[i - 1] || '')) continue;
    cible = a; break;
  }
  const DEFAUT = { Copier: 'des fichiers', 'Déplacer': 'des fichiers', Supprimer: 'des fichiers', Lister: 'un dossier', Lire: 'un fichier', 'Télécharger': 'un fichier' };
  return { verbe: v[1], objet: SANS_OBJET.has(v[1]) ? '' : nomDe(cible, vars) || DEFAUT[v[1]] || '' };
}

/** Résumé d'une commande (PowerShell, cmd ou bash) en mots simples. '' si on ne sait pas le dire. */
export function resumerCommande(commande) {
  let c = String(commande || '').trim();
  if (!c) return '';
  // Travaux propres à l'appli du PC.
  let m;
  if ((m = /^telechargement:(.+)$/s.exec(c))) return court(`Récupérer ${m[1].trim()} des Téléchargements`, MAX);
  if ((m = /^pcoutil:(.+)$/s.exec(c))) {
    let o = {}; try { o = JSON.parse(m[1]); } catch {}
    const p = o.params || {}; const nom = nomDe(p.chemin || p.fichier || p.nom || p.cible || p.url || '', {}) || p.application || p.appli || '';
    const verbe = /ouvrir/.test(o.outil || '') ? 'Ouvrir' : /recuperer/.test(o.outil || '') ? 'Récupérer' : /deposer/.test(o.outil || '') ? 'Déposer' : 'Agir';
    const suite = verbe === 'Récupérer' ? ' du PC' : verbe === 'Déposer' ? ' sur le PC' : '';
    return nom ? court(`${verbe} ${nom}${suite}`, MAX) : `${verbe} ${verbe === 'Ouvrir' ? 'une appli' : 'un fichier'}${suite || ' sur le PC'}`;
  }
  // ssh hôte "commande" : la commande distante compte.
  if ((m = /^ssh\b[^"']*["'](.+)["']\s*$/s.exec(c))) { const r = resumerCommande(m[1]); return r ? court(`${r} (sur le NAS)`, MAX) : 'Commande sur le NAS'; }
  // Boucles bash « for … do X; done » et blocs ForEach : on garde le corps.
  c = c.replace(/^for\s+\w+\s+in\b[^;]*;\s*do\s+/i, '').replace(/;\s*done\s*$/i, '');
  const vars = {};
  const actions = [];
  for (let instr of c.split(/\r?\n|;|&&|\|\||\|/)) {
    instr = instr.trim().replace(/^\{|\}$/g, '').replace(/^(foreach\s*\([^)]*\)|%)\s*\{?/i, '').trim();
    if (!instr || instr.startsWith('#')) continue;
    // $var = 'valeur' : retenue pour lire les chemins plus loin.
    if ((m = /^\$(\w+)\s*=\s*(.+)$/s.exec(instr))) { if (!/^erroractionpreference$/i.test(m[1])) vars[m[1].toLowerCase()] = sansGuillemets(m[2].trim()); continue; }
    if (/^(set-location|cd|sl|pushd|popd|write-host|write-output|echo|clear|cls|set-strictmode|import-module|param|return|exit|out-null|select-object|sort-object|where-object|measure-object|format-\w+)\b/i.test(instr)) continue;
    const a = analyser(instr, vars);
    if (a) actions.push(a);
  }
  if (!actions.length) return '';
  const principales = actions.filter(a => ACTIONS.has(a.verbe));
  const l = principales.length ? principales : actions;
  const p = l[0];
  const memes = l.filter(a => a.verbe === p.verbe);
  let objet = p.objet;
  if (memes.length > 1) {
    const noms = [...new Set(memes.map(a => a.objet).filter(Boolean))];
    objet = noms[0] || '';
    if (noms.length > 1) { const q = court(noms[0], 32); objet = `${/\s/.test(q) ? `« ${q} »` : q} et ${noms.length - 1} autre${noms.length > 2 ? 's' : ''}`; }
  }
  const t = objet ? `${p.verbe} ${/\s/.test(objet) && !/^(«|les |le |la |un |une |des |\d+ )/.test(objet) ? `« ${objet} »` : objet}` : p.verbe;
  return court(t, MAX);
}

/** Le titre donné par l'agent est-il présentable (des mots, pas du code) ? */
export function titrePropre(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length >= 4 && s.length <= 90 && !CODE.test(s) ? s : '';
}

/**
 * Titre d'une commande PC pour les listes : { titre, deviné }.
 * o.titre : titre donné par l'agent ; o.lieu : 'PC' par défaut (pour le repli).
 */
export function titreCommande(commande, { titre = '', lieu = 'PC' } = {}) {
  const propre = titrePropre(titre);
  if (propre) return court(propre.replace(/\.$/, ''), MAX);
  const r = resumerCommande(commande);
  if (r && !CODE.test(r.replace(/«[^»]*»/g, ''))) return r;
  return `Commande sur le ${lieu}`;
}
