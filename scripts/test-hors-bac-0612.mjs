// Suites de tests qui ne peuvent pas passer dans le bac à sable d'un agent (fiche 2aedb8e6f4c7, 05/12) : l'agent les
// lançait lui-même avec l'outil « commande », les voyait rougir (réseau coupé, _prive masqué) et prenait l'annonce de
// tests-cibles pour la cause de son rouge. Rien n'est ouvert dans le bac : l'agent reçoit une note claire, et
// tests-cibles dit « écarté, ce n'est pas un échec » et le redit dans son bilan. Sans réseau ni modèle.
//   node --no-warnings scripts/test-hors-bac-0612.mjs
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as I from '../server/indices-erreurs.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };
const lire = f => readFileSync(join(ROOT, f), 'utf8');

// ---------- 1. Note donnée à l'agent ----------
check('HORS_BAC exporté (3 suites)', Array.isArray(I.HORS_BAC) && I.HORS_BAC.length === 3 && I.HORS_BAC.includes('scripts/test-securite.mjs'));
const note = c => I.indiceErreur('ÉCHEC 7 cas\nError: connect ECONNREFUSED', { ecriture: ['/tmp'], commande: c });
for (const c of ['node scripts/test-securite.mjs', 'cd /app && node --no-warnings scripts/test-actions-exterieures.mjs', 'node scripts/test-banc-reel.mjs 2>&1 | tail -5'])
  check(`« ${c} » → note « ne peuvent pas passer dans ton bac », sans contournement`, /ne peuvent pas passer dans ton bac/.test(note(c)) && /Ne les relance pas/.test(note(c)) && /tests-cibles/.test(note(c)), note(c));
check('autre test en échec → pas cette note', !/ne peuvent pas passer/.test(note('node scripts/test-roles.mjs')));
check('nom voisin (test-securite-bis) → pas cette note', !/ne peuvent pas passer/.test(note('node scripts/test-securite-bis.mjs')));
check('tests-cibles (il les écarte déjà) → pas cette note', !/ne peuvent pas passer/.test(note('node scripts/tests-cibles.mjs scripts/test-securite.mjs')));
check('sans commande connue : notes d\'avant inchangées', /n'écrit pas dans ce dossier/.test(I.indiceErreur('EROFS: read-only file system', { ecriture: ['/tmp'] })));
check('commande réussie (sortie vide) → rien', I.indiceErreur('', { commande: 'node scripts/test-securite.mjs' }) === '');

// ---------- 2. Branchements ----------
check('outil « commande » (Gemini, Qwen) : la commande est passée à la note', /indiceErreur\(r\.sortie, \{ \.\.\.ctxBac\(\), commande: a\.commande \}\)/.test(lire('server/mcp-fichiers.mjs')));
check('crochet après Bash (Claude) : la commande est passée à la note', /commande: e\.tool_input\?\.command/.test(lire('server/apres-outil.mjs')));
const tc = lire('scripts/tests-cibles.mjs');
check('tests-cibles : liste commune (import de HORS_BAC)', /import \{ HORS_BAC \} from '\.\.\/server\/indices-erreurs\.mjs'/.test(tc) && !/const HORS_BAC = \[/.test(tc));
check('tests-cibles : le bilan redit ce qui est écarté', /écartés du bac, lancés par Jacquard à la vérification du lot/.test(tc));

// ---------- 3. tests-cibles en vrai (--liste : plan seulement, rien n'est lancé) ----------
const env = { ...process.env }; for (const k of Object.keys(env)) if (/^JACQUARD_/.test(k)) delete env[k];
const plan = extra => spawnSync(process.execPath, ['--no-warnings', 'scripts/tests-cibles.mjs', '--liste', 'server/garde.mjs'], { cwd: ROOT, env: { ...env, JACQUARD_LOG: '', ...extra }, encoding: 'utf8' });
const dans = plan({ JACQUARD_FIL: 'essai' });
const testsDans = (dans.stdout.match(/^Tests : (.*)$/m) || [])[1] || '';
check('dans un bac : « Écartés … (ce n\'est PAS un échec) »', dans.status === 0 && /Écartés dans ton bac à sable \(ce n'est PAS un échec\)/.test(dans.stdout), dans.stdout + dans.stderr);
check('dans un bac : suites écartées absentes du plan', !!testsDans && !/test-securite\.mjs|test-actions-exterieures\.mjs/.test(testsDans), testsDans.slice(0, 300));
const hors = plan({});
check('hors bac : aucune annonce, suites dans le plan', hors.status === 0 && !/Écartés/.test(hors.stdout) && /test-securite\.mjs/.test(hors.stdout), hors.stdout.slice(0, 300));
const sansGarde = spawnSync(process.execPath, ['--no-warnings', 'scripts/tests-cibles.mjs', '--liste', 'server/roles.mjs', '--sans-garde'], { cwd: ROOT, env: { ...env, JACQUARD_LOG: '', JACQUARD_FIL: 'essai' }, encoding: 'utf8' });
check('dans un bac sans suite du garde à lancer : pas d\'annonce inutile', sansGarde.status === 0 && !/Écartés/.test(sansGarde.stdout), sansGarde.stdout.slice(0, 300));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
