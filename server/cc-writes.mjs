// Claude Code (CLI 2.1.x) crée lui-même <dossier de travail>/.claude/.cc-writes : un dossier temporaire pour ses écritures
// atomiques, vide une fois l'écriture finie. Le runner refuse tout tour quand un dossier .claude existe dans le projet
// (il pourrait changer les réglages de l'agent) : ce dossier technique bloquait la conversation principale (26/11/2026,
// 20:10). Ici, et SEULEMENT quand .claude ne contient rien d'autre qu'un .cc-writes VIDE, il est écarté (déplacé, jamais
// supprimé) dans <dossier>/.jacquard-ecartes/claude-<horodatage>/, puis le contrôle habituel s'applique. Tout autre contenu
// (settings.json, commandes, agents, un fichier dans .cc-writes…) reste refusé comme avant : la détection n'est pas
// affaiblie.
import { existsSync, readdirSync, statSync, renameSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function ccWritesSeul(dirClaude) {
  try {
    const l = readdirSync(dirClaude);
    // .claude entièrement VIDE (Claude Code a retiré son .cc-writes en laissant le dossier) : même cas technique. Il a bloqué
    // tout le projet « Jacquard — évolution » le 27/11 à 01:23.
    if (l.length === 0) return true;
    if (l.length !== 1 || l[0] !== '.cc-writes') return false;
    const w = join(dirClaude, '.cc-writes');
    return statSync(w).isDirectory() && readdirSync(w).length === 0;
  } catch { return false; }
}

// Rend { ecarte: chemin } si le .claude technique a été mis de côté, null sinon (rien à faire ou contenu suspect).
export function ecarterCcWrites(dossierProjet, maintenant = new Date()) {
  const d = join(dossierProjet, '.claude');
  if (!existsSync(d) || !ccWritesSeul(d)) return null;
  const base = join(dossierProjet, '.jacquard-ecartes');
  mkdirSync(base, { recursive: true });
  let cible = join(base, `claude-${maintenant.toISOString().replace(/[:.]/g, '-')}`);
  for (let i = 2; existsSync(cible); i++) cible = `${cible}-${i}`;
  renameSync(d, cible);
  try {
    const lis = join(base, 'LISEZMOI.txt');
    if (!existsSync(lis)) writeFileSync(lis, "Dossiers .claude techniques écartés automatiquement par Jacquard (server/cc-writes.mjs) : ils ne contenaient qu'un .cc-writes vide, créé par Claude Code pour ses écritures. Rien n'est supprimé ; ces dossiers peuvent être effacés à la main.\n", 'utf8');
  } catch {}
  return { ecarte: cible };
}

// .claude purement TECHNIQUE (rien d'autre qu'un .cc-writes, même NON vide) : un autre agent Claude Code est en train
// d'écrire dans le même dossier de projet (fils en parallèle, 30/11 : TP3 et TP4). Ce n'est pas un réglage : on ne le
// déplace pas (il est utilisé), on ne refuse pas le tour. settings.json, commandes, agents… restent refusés.
// Bac à sable Bash de Claude Code (bubblewrap) : pour INTERDIRE l'écriture de .claude/settings.json, agents, hooks…
// dans chaque dossier autorisé, il crée des POINTS DE MONTAGE VIDES à ces noms (fichier de 0 octet ou dossier vide).
// Constaté le 30/11 à 20:49 : /mnt/nas/Projets/jacquard/.claude/agents (0 octet) apparu pendant une commande Bash, et tous
// les tours du projet Jacquard refusés. Un fichier vide ou un dossier vide ne règle rien : toléré, pas déplacé (le bac à
// sable peut l'utiliser). Un seul octet dans l'un d'eux, ou un autre nom, reste refusé.
const STUBS_BAC = new Set(['settings.json', 'settings.local.json', 'agents', 'commands', 'skills', 'hooks', 'workflows', 'routines', 'output-styles', 'launch.json', 'scheduled_tasks.json', 'loop.md']);
function stubVide(chemin) {
  try { const s = statSync(chemin); return s.isDirectory() ? readdirSync(chemin).length === 0 : (s.isFile() && s.size === 0); } catch { return false; }
}

export function claudeTechnique(dirClaude) {
  try {
    const l = readdirSync(dirClaude);
    // .cc-writes : dossier (même utilisé) OU fichier de 0 octet (stub du bac à sable, qui l'interdit aussi).
    return l.every(x => (x === '.cc-writes' && (statSync(join(dirClaude, x)).isDirectory() || stubVide(join(dirClaude, x)))) || (STUBS_BAC.has(x) && stubVide(join(dirClaude, x))));
  } catch { return false; }
}
