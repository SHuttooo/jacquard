// Point 4 bis du matin du 01/12 (« ok noyau tout », « ok noyau sed ») : une expression de sed (s/…/…/, y/…/…/) n'est plus
// prise pour un chemin cité par la liste de protection ni par la règle Brut (faux refus « chemin cité : « s/let » » de la
// routine Suivi, nuit du 01/12). Une expression qui écrit ou exécute (drapeau ou commande w, e, r…) reste lue comme avant,
// et sed -i avec une telle expression n'est plus jugé « sûr » sur sa seule cible.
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
  // 1. La fonction du garde, isolée.
  const src = readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8');
  const m = src.match(/\nfunction exprSedPure\(v\) \{[\s\S]*?\n\}\n/);
  check('garde : fonction exprSedPure présente', !!m);
  const exprSedPure = m ? (0, eval)(`(${m[0].trim()})`) : () => null;
  for (const e of ['s/let/const/', 's/let/const/g', 's/let c=o.content??/let c=o.texte??o.content??/', 'y/abc/xyz/', '1,3s/a/b/gI', '/^#/s|a|b|', 's/a/b/;s/c/d/2', '$s/x/y/p', 's/a\\/b/c/'])
    check(`expression sed pure : « ${e} »`, exprSedPure(e) === true);
  for (const e of ['s/x/y/w /home/node/.ssh/authorized_keys', 's/x/y/e', '1r /etc/passwd', 'w sortie.txt', 's/x/y/;w f', 'e id', 's/x/y', 'p', 'a\\texte', ''])
    check(`expression sed NON pure (lue comme avant) : « ${e} »`, exprSedPure(e) === false);
  // 2. Bout à bout, garde réel.
  writeFileSync(join(P, 'fichier.js'), 'let a = 1;\n');
  for (const [c, patron] of [["sed -i 's/let/const/' fichier.js", false], ["sed -i 's/let/const/' fichier.js", true], ["sed -i -e 's/let a/const a/' -e 'y/abc/xyz/' fichier.js", false], ["X=fichier; sed -i 's/let a/const a/' \"$X\".js", true]]) {
    const r = juger('Bash', { command: c }, { patron });
    check(`${patron ? 'principale' : 'agent'} : « ${c} » dans un dossier autorisé → passe`, r.classe !== 'interdit' && r.classe !== 'erreur', JSON.stringify(r));
  }
  for (const [c, patron] of [["sed -i 's/x/y/' ~/.ssh/config", false], ["sed -i 's/x/y/' ~/.ssh/config", true], ["X=1; sed -i 's/let a/const a/' ~/.claude/settings.json \"$X\"", true], ["sed -i 's/x/y/w /home/node/.claude/x' fichier.js", true], ["sed -i 's/x/y/w /home/node/.claude/x' fichier.js", false]]) {
    const r = juger('Bash', { command: c }, { patron });
    check(`${patron ? 'principale' : 'agent'} : « ${c} » → toujours refusé`, r.classe === 'interdit', JSON.stringify(r));
  }
  // 3. Le cas de la nuit : commande que le garde ne sait pas suivre (variable, node), lancée depuis un dossier protégé
  // (Suivi) : le refus éventuel ne nomme plus l'expression « s/let » comme un chemin.
  const S = join(T, 'L’utilisateur', 'Suivi'); mkdirSync(S, { recursive: true });
  const nuit = "sed -i 's/let c=o.content??/let c=o.texte??o.content??/' /tmp/jacquard-essai/c.mjs; P=/tmp/jacquard-essai; node /tmp/jacquard-essai/c.mjs 450 $P/a.jsonl:1:20";
  const r = juger('Bash', { command: nuit }, { patron: true, cwd: S, env: { JACQUARD_DIRS: `${P};${S}` } });
  check('cas de la nuit : l\'expression « s/let » n\'est plus citée comme chemin', !/« s\/let/.test(r.raison), JSON.stringify(r));
  const r2 = juger('Bash', { command: nuit }, { patron: true });
  check('… même commande depuis un dossier ordinaire : aucun refus « élément protégé »', !/élément protégé/.test(r2.raison), JSON.stringify(r2));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { fin(); }
