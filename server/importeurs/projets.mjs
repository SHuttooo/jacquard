// Projet (dossier de travail) d'une conversation, à partir de son cwd : regroupe les worktrees, bancs d'essai et
// espaces temporaires sous un nom stable.
export function projetDe(cwd) {
  if (!cwd) return null;
  const p = String(cwd).replace(/\\/g, '/').replace(/\/+$/, '');
  // Worktrees : <projet>/.claude/worktrees/<nom> → <projet>
  let m = p.match(/^(.*?)\/\.claude\/worktrees\/[^/]+/);
  if (m) return projetDe(m[1]);
  if (/Claude-Data\/.*scratch-workspaces|\/scratch-\d{4}-\d{2}-\d{2}/i.test(p)) return 'espace-temporaire';
  if (/(Temp|tmp)\/jacquard-|jacquard-(banc|cap|chg|choix|coord|test|mesure|deleg)/i.test(p)) return 'jacquard-bancs';
  m = p.match(/\/(?:jacquard\/data\/projets|projets\/jacquard\/projets|app\/data\/projets)\/([^/]+)/i);
  if (m) return `jacquard/${m[1]}`;
  // Worktrees de Jacquard à côté du dépôt (jacquard-archives, jacquard-suivi-conv…) → jacquard
  const nom = p.split('/').filter(Boolean).pop() || p;
  if (/^jacquard(-[\w-]+)?$/i.test(nom)) return 'jacquard';
  if (/^[a-z]:$/i.test(nom) || /^(UTILISATEUR|home|Users)$/i.test(nom)) return 'accueil';
  return nom;
}
