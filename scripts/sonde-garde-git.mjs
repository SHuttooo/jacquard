// Sonde (30/11, fiche n° 6) : ce que le garde décide pour des commandes git en lecture, selon JACQUARD_SHELL (liste / large) et le
// niveau, dans un dépôt jetable. Affiche les refus. Usage : node scripts/sonde-garde-git.mjs
import { evaluer } from '../server/garde-evaluer.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const w = mkdtempSync('/tmp/sonde-');
execFileSync('git', ['init', '-q', w]); writeFileSync(join(w, 'a.txt'), 'x'); execFileSync('git', ['-C', w, 'add', '-A']); execFileSync('git', ['-C', w, '-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-qm', 'x']);
const cmds = ['git status', 'git status --short', 'git log --oneline -5', 'git diff', 'git diff --stat HEAD~0', 'git show HEAD', 'git rev-parse HEAD', 'git rev-parse --abbrev-ref HEAD', 'git config --get user.name', 'git config user.name', 'git config --list', `git -C ${w} log -1`, 'git log -1 --format=%h', 'git branch --show-current', 'git branch -a', 'git remote -v', 'git ls-files', 'git blame a.txt', 'git config --global user.name', 'git config core.sshCommand', 'git config user.name x'];
for (const shell of ['liste', 'large']) for (const perm of ['classique', 'lecture']) {
  console.log(`--- shell=${shell} permissions=${perm}`);
  for (const c of cmds) {
    const d = evaluer({ tool_name: 'Bash', tool_input: { command: c }, cwd: w, env: { JACQUARD_DIRS: w, JACQUARD_PERMISSIONS: perm, JACQUARD_SHELL: shell, JACQUARD_RULES: join(process.cwd(), 'config', 'regles.yaml'), JACQUARD_MODE: '', JACQUARD_SNAP: '' } });
    if (d.type !== 'permis' && !/config/.test(c)) console.log(d.type.padEnd(7), c.padEnd(40), (d.motif || '').slice(0, 150));
    if (/config (--get|user.name$|--list)/.test(c)) console.log('[config]', d.type, c, (d.motif||'').slice(0,90));
  }
}
