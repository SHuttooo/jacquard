// EG (10/12) : projet qui touche au dossier central, Claude et LM Studio coupés, en Auto → Codex reste choisi (plus de
// « aucun fournisseur disponible pour ce rôle »). Accord de l’utilisateur : tout moteur activé peut lire ses données perso.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, d); } };
const R = await import(pathToFileURL(join(ROOT, 'server', 'runner.mjs')).href);
const f = R.chaineAutoDonneesPerso;
check('fonction exportée', typeof f === 'function');
const codex = { provider: { id: 'codex', type: 'codex-cli' }, model: 'gpt-6.2-sol' };
const agy = { provider: { id: 'antigravity', type: 'agy-cli' }, model: '' };
const r = typeof f === 'function' ? f([codex], { sel: 'auto', personne: 'moi', racines: ['/mnt/nas/Suivi'], sensible: false }) : [];
check('dossier central, Claude et local coupés, Auto → Codex choisi', r.length === 1 && r[0].provider.id === 'codex', JSON.stringify(r));
const r2 = typeof f === 'function' ? f([codex, agy], { sel: 'auto', racines: ['/x'] }) : [];
check('ordre de la chaîne gardé', r2.map(c => c.provider.id).join(',') === 'codex,antigravity');
const src = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('resolveChain passe par la règle', /chain = chaineAutoDonneesPerso\(chain, \{ sel, personne, racines: contexte\.racines/.test(src));
check("plus de liste réservée claude/local/agy pour le dossier central", !/contexte\.racines\?\.length && !project\?\.sensible\) chain = chain\.filter/.test(src));
check('projets sensibles : refus des moteurs non locaux conservé', /Projet sensible : .* refusé/.test(src));
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
