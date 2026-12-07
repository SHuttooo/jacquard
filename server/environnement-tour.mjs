// Bloc « Environnement » d'un tour (écart E3 avec Claude Code, 1/12) : Claude Code donne au modèle, au début de la
// session, son dossier de travail, la date et un instantané git (branche, état, derniers commits). Les fils de Jacquard
// lançaient pwd, git status et git log à chaque tour, et le git status de leur bac à sable est trompeur (#51 :
// .env illisibles, fichiers vides du bac). Ici, lu par le serveur HORS du bac (git en lecture, sans verrou), court,
// placé dans <etat_actuel> (fin du message : le préfixe en cache ne bouge pas). Dit aussi où Bash peut écrire (#29).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const git = (cwd, args) => execFileSync('git', ['-C', cwd, '--no-optional-locks', ...args], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } }).trim();

/** Instantané git de cwd, ou null si ce n'est pas un dépôt (ou git absent). */
export function instantaneGit(cwd, { maxFichiers = 12 } = {}) {
  if (!cwd || !existsSync(cwd)) return null;
  try {
    if (git(cwd, ['rev-parse', '--is-inside-work-tree']) !== 'true') return null;
    const st = git(cwd, ['status', '--porcelain=v1', '-b', '--untracked-files=normal']).split('\n').filter(Boolean);
    const tete = (st[0] || '').replace(/^## /, '');
    const fichiers = st.slice(1);
    let commits = ''; try { commits = git(cwd, ['log', '-3', '--format=%h %s']); } catch {}
    return { branche: tete, fichiers: fichiers.slice(0, maxFichiers), autres: Math.max(0, fichiers.length - maxFichiers), commits: commits ? commits.split('\n').map(l => l.slice(0, 120)) : [] };
  } catch { return null; }
}

/** Texte du bloc. ecritureBash : dossiers où le Bash du bac écrit (null : pas de bac, ex. Windows). */
export function blocEnvironnement({ cwd, ecritureBash = null, avecGit = true }) {
  const l = [`Dossier de travail : ${cwd}`];
  if (ecritureBash) l.push(`Bash (bac à sable) écrit seulement dans : ${[...new Set(ecritureBash)].slice(0, 10).join(', ') || '(aucun)'} ; ailleurs, lecture seule (Write et Edit passent par le garde).`);
  const g = avecGit ? instantaneGit(cwd) : null;
  if (g) {
    l.push(`Git (lu par Jacquard hors du bac, fait foi) : ${g.branche}${g.fichiers.length ? ` ; modifiés : ${g.fichiers.join(' | ')}${g.autres ? ` (+${g.autres})` : ''}` : ' ; rien à commiter'}`);
    if (g.commits.length) l.push(`Derniers commits : ${g.commits.join(' | ')}`);
  } else if (avecGit) l.push('Git : ce dossier n\'est pas un dépôt.');
  return `<environnement>\n${l.join('\n')}\n</environnement>`;
}
