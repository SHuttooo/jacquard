// Point 3 du matin du 01/12 (« ok noyau tout », proposition P1 de docs/propositions-noyau-cc-lot-k.md) : nsenter, unshare,
// chroot, bwrap, firejail (changement d'espace de noms ou de racine) refusés aux agents comme commandes, quelle que soit
// la commande lancée. La conversation principale garde la relecture de la commande lancée.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
mkdirSync(join(ROOT, 'data'), { recursive: true });
const T = mkdtempSync(join(ROOT, 'data', 'essai-noyau-'));
const P = join(T, 'projet'); for (const d of [P, join(T, 'snap'), join(T, 'tmp'), join(T, 'vers')]) mkdirSync(d, { recursive: true });
// Juge un appel d'outil avec le garde réel ; patron = conversation principale, sinon agent ordinaire (shell « large » ou « liste »).
const juger = (tool_name, tool_input, { patron = false, shell = 'large', cwd = P, env = {} } = {}) => {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd, session_id: 'essai-noyau', tool_use_id: 'toolu_noyau' + Math.random().toString(36).slice(2) }),
    env: { PATH: process.env.PATH, HOME: process.env.HOME || tmpdir(), JACQUARD_MODE: patron ? 'patron' : '', JACQUARD_PERMISSIONS: patron ? 'auto' : '', JACQUARD_SHELL: shell, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: P, JACQUARD_PROJET_DIR: P, JACQUARD_TMP_DIR: join(T, 'tmp'), TMPDIR: join(T, 'tmp'), JACQUARD_VERSIONS: join(T, 'vers'), JACQUARD_SNAP: join(T, 'snap'), JACQUARD_FIL: 'fil-essai-noyau', JACQUARD_PROJET: 'essai', JACQUARD_LOG: '', JACQUARD_ASKLOG: '', ...env }, encoding: 'utf8', timeout: 60000 });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  const d = o.permissionDecision;
  return { classe: r.status !== 0 ? 'erreur' : d === 'deny' ? 'interdit' : d === 'ask' ? 'accord' : 'libre', raison: String(o.permissionDecisionReason || r.stderr || '').slice(0, 400) };
};
const fin = () => { try { rmSync(T, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); };
try {
  for (const c of ['nsenter -t 1 -m -u -i -n sh', 'unshare -r sh', 'chroot / sh', 'bwrap --bind / / sh', 'firejail sh', 'ls && nsenter -t 1 -m sh', 'env unshare -m sh']) {
    const r = juger('Bash', { command: c });
    check(`agent (shell large) « ${c} » : refusé`, r.classe === 'interdit', JSON.stringify(r));
  }
  const r = juger('Bash', { command: 'nsenter -t 1 -m -u -i -n sh' });
  check('… la raison dit pourquoi (espace de noms ou racine)', /espace de noms ou de racine/.test(r.raison), r.raison);
  const e = juger('mcp__jacquard__executer_code', { commande: 'unshare -r sh' });
  check('executer_code « unshare -r sh » : refusé aussi', e.classe === 'interdit', JSON.stringify(e));
  const p = juger('Bash', { command: 'nsenter -t 1 -m -u -i -n ls' }, { patron: true });
  check('conversation principale : pas de refus par cette règle (relecture de la commande lancée, comme avant)', !/espace de noms ou de racine/.test(p.raison), JSON.stringify(p));
  const s = juger('Bash', { command: 'ls -la' });
  check('commande ordinaire : libre', s.classe === 'libre', JSON.stringify(s));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { fin(); }
