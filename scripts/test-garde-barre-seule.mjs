// Garde (noyau, 07/12 soir, Q93) : un jeton fait seulement de barres (« '\' », « '/' ») n'est pas la racine du disque.
// Avant : « .Replace($p+'\','') » ou « -split '/' » faisaient croire que la commande visait « / » (qui contient Suivi et
// Brut), et la moindre sous-expression « $( » était refusée. Les vrais chemins vers Suivi/Brut restent jugés.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'garde-barre-'));
let ok = 0, ko = 0;
const avis = (outil, c) => {
  const r = spawnSync(process.execPath, [join(root, 'server', 'garde.mjs')], { encoding: 'utf8', cwd: root, input: JSON.stringify({ tool_name: outil, tool_input: { command: c }, cwd: dir }),
    env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(root, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_SNAP: '', JACQUARD_SHELL: 'large', JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_ALLOW: '', JACQUARD_LECTURE_PRIVEE: '' } });
  try { const o = JSON.parse(r.stdout.trim() || '{}').hookSpecificOutput || {}; if (process.env.VERBOSE) console.log('   ', o.permissionDecision, String(o.permissionDecisionReason || '').slice(0, 160)); return o.permissionDecision || 'allow'; } catch { return 'illisible'; }
};
const check = (n, v) => { if (v) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n); } };
try {
  check("PowerShell : $( avec -split '/' → permis", avis('PowerShell', `$r = $(git rev-parse --show-toplevel); "a/b/c" -split '/'`) === 'allow');
  check("PowerShell : .Replace($p+'\\\\','') avec $( → permis", avis('PowerShell', `$p = $(Get-Location).Path; Get-ChildItem -File Source | ForEach-Object { $_.FullName.Replace($p+'\\','') }`) === 'allow');
  check('Bash : « tr / _ » et $( → permis', avis('Bash', `echo "$(date)" | tr / _`) === 'allow');
  check('$( vers un chemin Suivi en clair → toujours refusé', avis('PowerShell', 'Get-Content $(Join-Path / Suivi/notes.md)') === 'deny');
  check('Suivi/_prive en clair → toujours refusé', avis('Bash', 'cat /mnt/nas/Suivi/_prive/x.md') === 'deny');
  // Une barre seule qui COMMENCE un chemin construit reste la racine : le nom masqué ne passe pas.
  check("Join-Path '/' $v (nom masqué) → refusé", avis('PowerShell', "$v = 'Su' + 'ivi'; Get-Content (Join-Path '/' $v)") === 'deny');
  check("'/' + $v (nom masqué) → refusé", avis('PowerShell', "$v = 'Su' + 'ivi'; Get-Content ('/' + $v + '/notes.md')") === 'deny');
  check('cd / puis $( → refusé', avis('Bash', 'cd / && cat "$(echo U3VpdmkK | base64 -d)/x"') === 'deny');
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
