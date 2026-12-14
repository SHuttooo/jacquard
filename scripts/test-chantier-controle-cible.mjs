// EG (10/12) : dans un chantier, un « npm test » lancé par l'agent ne doit plus faire relancer la suite complète par le
// contrôle automatique (toujours rouge → aucun chantier vert → aucune livraison) : ce sont les tests ciblés qui tournent.
import { controleTests, reglagesFin } from '../server/fin-fiable.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, d); } };
const CIBLES = 'node scripts/tests-cibles.mjs';
const lances = [];
const executer = async ({ commande }) => { lances.push(commande); return { commande, code: 0, vert: true, sortie: 'ok' }; };
const R = reglagesFin(); R.code = { ...R.code, commande_tests: null };
const dir = process.cwd();
const outils = [{ name: 'Bash', input: { command: 'npm test' } }];
const c = await controleTests({ outils, dir, reglages: R, executer, detecter: false, parDefaut: CIBLES });
check('chantier : npm test de l’agent → tests ciblés relancés', lances.join('|') === CIBLES, lances.join('|'));
check('chantier : contrôle vert', c.vert === true);
lances.length = 0;
await controleTests({ outils: [{ name: 'Bash', input: { command: 'npm test' } }, { name: 'Bash', input: { command: 'node scripts/test-x.mjs' } }], dir, reglages: R, executer, detecter: false, parDefaut: CIBLES });
check('chantier : un test précis de l’agent est gardé, sans doublon', lances.includes('node scripts/test-x.mjs') && lances.filter(x => x === CIBLES).length === 1 && !lances.some(x => /^npm/.test(x)), lances.join('|'));
lances.length = 0;
await controleTests({ outils, dir, reglages: R, executer, detecter: true, parDefaut: null });
check('projet de code ordinaire : npm test reste relancé tel quel', lances.join('|') === 'npm test', lances.join('|'));
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
