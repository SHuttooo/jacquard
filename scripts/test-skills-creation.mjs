// Skills de création (design web, 3D web, animation, art génératif) : chaque skill passe les contrôles de sécurité des
// skills automatiques (controlerSkill), a un en-tête complet (name = dossier, description, roles, mots), cite sa source
// et sa licence (Apache-2.0 / MIT), et aucun script exécutable n'accompagne les skills. Module seul, sans serveur ni modèle.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { controlerSkill } from '../server/auto-amelioration.mjs';
import { verifierSkillsIntegrees } from '../server/catalogue.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const SKILLS = [
  'design-direction-artistique', 'design-controle-qualite', 'typographie-web', 'palettes-et-themes', 'accessibilite-interface',
  'animation-ui-sobre', 'animation-choregraphie-performance', 'gsap-animation', 'threejs-scene-3d', 'threejs-shaders-effets',
  'threejs-performance-et-modeles', 'react-three-fiber', 'art-generatif-p5', 'affiche-visuel-statique', 'app-web-react-composants',
  'dataviz-soignee', 'gif-anime-leger',
];
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

for (const nom of SKILLS) {
  const dir = join(ROOT, 'plugin', 'skills', nom);
  const f = join(dir, 'SKILL.md');
  check(`${nom} : SKILL.md présent`, existsSync(f));
  if (!existsSync(f)) continue;
  const t = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(t);
  check(`${nom} : en-tête`, !!fm);
  if (!fm) continue;
  const champ = k => (new RegExp(`^${k}:\\s*(.*)$`, 'm').exec(fm[1]) || [])[1] || '';
  check(`${nom} : name = dossier`, champ('name') === nom);
  check(`${nom} : roles et mots renseignés`, champ('roles').length > 2 && champ('mots').split(',').length >= 4);
  const c = controlerSkill({ nom, description: champ('description'), corps: fm[2] });
  check(`${nom} : contrôles de sécurité`, c.ok, c.raisons.join(' | '));
  check(`${nom} : source et licence citées`, /Sources?\s*:/.test(fm[2]) && /(Apache-2\.0|MIT)/.test(fm[2]));
  check(`${nom} : aucun autre fichier (pas de script)`, readdirSync(dir).every(x => x === 'SKILL.md'), readdirSync(dir).join(','));
}
const echecs = verifierSkillsIntegrees(ROOT);
check('Toutes les skills intégrées passent les contrôles', echecs.length === 0, JSON.stringify(echecs));
console.log(`\n${ok} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
