// Portée d'une action (demande de l’utilisateur, 25/11) : combien de fichiers, combien d'octets, où, et si on peut revenir
// en arrière. Au-delà d'un seuil (beaucoup de fichiers ou de données), la carte demande une confirmation renforcée :
// taper le nombre de fichiers. Estimation par le serveur, à partir des chemins cités dans la commande.
//
// 26/11 (faux positif Q24) : le texte entre guillemets n'est jamais lu comme un opérateur (« --format='%an <%ae>' »
// n'est pas une redirection), et seuls comptent les chemins des sous-commandes qui agissent : la cible réelle d'une
// redirection « > », les arguments de rm / mv / cp / chmod / sed -i…, jamais les dossiers de cd, ls, git log, etc.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, basename, dirname, relative } from 'node:path';
import { homedir } from 'node:os';

// Remplace chaque chaîne entre guillemets par un repère \u0001n\u0001 ; rend le texte et les chaînes d'origine (sans guillemets).
export function masquerGuillemets(cmd) {
  const chaines = [];
  const texte = String(cmd).replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, m => { chaines.push(m.slice(1, -1)); return `\u0001${chaines.length - 1}\u0001`; });
  return { texte, chaines };
}
const remettre = (s, chaines) => s.replace(/\u0001(\d+)\u0001/g, (_, i) => chaines[Number(i)]);

const GRAVITE = ['copier', 'déplacer', 'changer les droits de', 'écraser', 'supprimer'];
const ACTIONS = [
  ['supprimer', /\b(rm|rmdir|del|erase|rd|Remove-Item|unlink|shred)\b|\s-delete\b/i],
  ['déplacer', /\b(mv|move|Move-Item|ren|rename|Rename-Item)\b|\brobocopy\b.*\/move\b/i],
  ['copier', /\b(cp|copy|Copy-Item|rsync|robocopy)\b/i],
  ['changer les droits de', /\b(chmod|chown|icacls|takeown)\b/i],
  ['écraser', /\bsed\s+(-\w*\s+)*-i|\b(Set-Content|Out-File|Clear-Content|truncate)\b/i],
];
// Redirection qui écrase : « > fichier », « 1> fichier » ; pas « >> » (ajout), ni « 2>&1 » / « >&2 », ni /dev/null.
const REDIRECTION = /(^|[^>&\d<])\d?>(?![>&])\s*([^\s|;&<>]+)/g;
const POUBELLE = /^(\/dev\/null|NUL|\$null)$/i;
const MOTS_COMMANDE = /^(rm|mv|cp|del|move|copy|rmdir|find|chmod|chown|sed|xargs|sudo|Remove-Item|Move-Item|Copy-Item|Rename-Item|Set-Content|Out-File|Clear-Content|truncate|rsync|robocopy|icacls|takeown|unlink|shred|erase|rd|ren|rename)$/i;
const jetonsDe = s => [...s.matchAll(/(?:^|[\s"'=(>])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.*-]+(?:[\\/][^\s"'`|;&<>)]*)?)/gi)].map(m => m[1]).filter(t => !/^-/.test(t) && !MOTS_COMMANDE.test(t));

/**
 * Analyse sans toucher au disque : { action, cibles } (cibles = chemins tels qu'écrits) ou null si rien n'est modifié.
 */
export function analyserCommande(cmd) {
  const { texte, chaines } = masquerGuillemets(cmd);
  let action = null; const cibles = [];
  const plusGrave = a => { if (!action || GRAVITE.indexOf(a) > GRAVITE.indexOf(action)) action = a; };
  // Sous-commandes : les séparateurs entre guillemets sont masqués, ils ne coupent rien.
  for (const seg of texte.split(/&&|\|\||[;|\n]/)) {
    let reste = seg;
    for (const m of seg.matchAll(REDIRECTION)) {
      const cible = remettre(m[2], chaines);
      reste = reste.replace(m[0], m[1]);
      if (POUBELLE.test(cible) || /^&/.test(cible)) continue;
      plusGrave('écraser'); cibles.push(cible);
    }
    const a = ACTIONS.find(([, rx]) => rx.test(reste));
    if (!a) continue;
    plusGrave(a[0]);
    cibles.push(...jetonsDe(remettre(reste, chaines.map(c => `"${c}"`))).map(t => t.replace(/^["']|["']$/g, '')));
  }
  return action ? { action, cibles } : null;
}

export function estimerPortee(outil, input = {}, cwd = process.cwd()) {
  const cmd = String(input.command || input.commande || '');
  const fp = input.file_path || input.notebook_path;
  if (fp) return { action: outil === 'Write' && existsSync(resolve(cwd, fp)) ? 'écraser' : 'écrire', fichiers: 1, octets: 0, chemins: [resolve(cwd, fp)], reversible: true, hors_projet: relative(cwd, resolve(cwd, fp)).startsWith('..') };
  if (!cmd) return null;
  const an = analyserCommande(cmd);
  if (!an) return null;
  let fichiers = 0, octets = 0; const chemins = [];
  const compter = p => { const pile = [p]; while (pile.length && fichiers < 20000) { const x = pile.pop(); let st; try { st = statSync(x); } catch { continue; } if (st.isDirectory()) { try { for (const e of readdirSync(x)) pile.push(join(x, e)); } catch {} } else { fichiers++; octets += st.size; } } };
  for (const t of an.cibles.slice(0, 50)) {
    const abs_ = resolve(cwd, t.replace(/^~(?=[\\/])/, homedir()));
    if (t.includes('*')) {
      const d = dirname(abs_), rx = new RegExp('^' + basename(abs_).replace(/[.+^$()|[\]{}]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      try { for (const e of readdirSync(d)) if (rx.test(e)) { chemins.push(join(d, e)); compter(join(d, e)); } } catch {}
    } else if (existsSync(abs_)) { chemins.push(abs_); compter(abs_); }
  }
  if (!chemins.length) return null;
  return { action: an.action, fichiers, octets, chemins: chemins.slice(0, 6), total_chemins: chemins.length, reversible: !['supprimer', 'écraser', 'changer les droits de'].includes(an.action), hors_projet: chemins.some(c => relative(cwd, c).startsWith('..')) };
}
