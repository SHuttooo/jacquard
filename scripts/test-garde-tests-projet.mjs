// Garde : tests du projet lancés dans un chantier (accord de l’utilisateur le 06/12, « ok garde tests du projet », fiche 2aedb8e6f4c7).
// Un scripts/test-*.mjs du chantier, IDENTIQUE à la copie de référence (celle d'où tourne le garde), n'est plus jugé sur son
// texte ; un script de test créé ou modifié dans le chantier reste jugé ; rien ne change si le chantier est la référence.
// Sans réseau ni modèle : le garde est seulement consulté, aucun script n'est lancé.
//   node --no-warnings scripts/test-garde-tests-projet.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 300)); } };

const base = mkdtempSync(join(tmpdir(), 'garde-tests-projet-'));
const CH = join(base, 'chantier'), T = join(base, 'tmp');
mkdirSync(join(CH, 'scripts'), { recursive: true }); mkdirSync(T, { recursive: true });
const BANC = 'test-cc-ecarts.mjs';                           // banc réel qui lance bwrap exprès
copyFileSync(join(ROOT, 'scripts', BANC), join(CH, 'scripts', BANC));
writeFileSync(join(CH, 'scripts', 'test-neuf-garde.mjs'), "import { execSync } from 'node:child_process';\nexecSync('bwrap --bind / / sh');\n");

const juger = (commande, chantier = CH, extra = {}) => {
  const env = { ...process.env, JACQUARD_DIRS: chantier, JACQUARD_PROJET_DIR: chantier, JACQUARD_CHANTIER: chantier, JACQUARD_FIL: 'essai', JACQUARD_SHELL: 'large', JACQUARD_TMP_DIR: T, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_ALLOW: '', JACQUARD_SNAP: '', JACQUARD_VERSIONS: join(T, 'v'), JACQUARD_LECTURE_PRIVEE: '', JACQUARD_MODE: '', ...extra };
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: commande }, cwd: chantier }), encoding: 'utf8', env });
  let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
  return { d: o.permissionDecision || 'allow', raison: o.permissionDecisionReason || r.stderr || '' };
};
const refuse = r => r.d === 'deny' || r.d === 'ask';

try {
  const id = juger(`node --no-warnings scripts/${BANC}`);
  check('banc du dépôt inchangé dans le chantier → autorisé', id.d === 'allow', JSON.stringify(id));
  check('même banc sans option → autorisé', juger(`node scripts/${BANC}`).d === 'allow');

  writeFileSync(join(CH, 'scripts', BANC), readFileSync(join(ROOT, 'scripts', BANC), 'utf8') + "\n// modifié dans le chantier\n");
  const mod = juger(`node --no-warnings scripts/${BANC}`);
  check('banc modifié dans le chantier → toujours jugé (refusé)', refuse(mod), JSON.stringify(mod));
  copyFileSync(join(ROOT, 'scripts', BANC), join(CH, 'scripts', BANC));

  const neuf = juger('node scripts/test-neuf-garde.mjs');
  check('script de test créé par l\'agent → toujours jugé (refusé)', refuse(neuf), JSON.stringify(neuf));

  const suite = juger(`node scripts/${BANC} && bwrap --bind / / sh`);
  check('commande interdite après un banc autorisé → refusée', refuse(suite), JSON.stringify(suite));

  const confondu = juger(`node scripts/${BANC}`, ROOT);
  check('chantier = référence du garde → pas d\'exception (refusé)', refuse(confondu), JSON.stringify(confondu));

  const sansChantier = juger(`node scripts/${BANC}`, CH, { JACQUARD_CHANTIER: '' });
  check('hors chantier → pas d\'exception (refusé)', refuse(sansChantier), JSON.stringify(sansChantier));
} finally { rmSync(base, { recursive: true, force: true }); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
