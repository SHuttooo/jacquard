// EG (10/12, Pilote b1d74dc1) : un FICHIER dans le plan d'écriture (memoire.md, CONTEXTE.md) ne doit jamais devenir une
// racine d'écriture du bac interne de Codex (« Can't mkdir parents for …/CONTEXTE.md/.git: Not a directory », code 101).
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { racinesEcritureCodex } from '../server/providers/codex-cli.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, d); } };
const W = mkdtempSync(join(tmpdir(), 'codex-racines-'));
try {
  const cwd = join(W, 'chantier'), proj = join(W, 'jacquard-next'), git = join(W, 'depot.git');
  for (const d of [cwd, proj, git]) mkdirSync(d, { recursive: true });
  const fichier = join(proj, 'CONTEXTE.md'), memoire = join(proj, 'memoire.md');
  writeFileSync(fichier, 'x'); writeFileSync(memoire, 'y');
  const r = racinesEcritureCodex({ allowWrite: [cwd, git, fichier, memoire, join(W, 'absent')] }, { cwd });
  check('dossier git gardé', r.includes(git), JSON.stringify(r));
  check('fichiers du plan jamais racines de Codex', !r.includes(fichier) && !r.includes(memoire), JSON.stringify(r));
  check('chemin absent ignoré', !r.includes(join(W, 'absent')));
} finally { rmSync(W, { recursive: true, force: true }); }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
