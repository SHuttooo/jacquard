// Page de connexion sans cookie (03/12, correctif de la boucle de rechargement def284d) : lance test/ui/t45 depuis la suite
// du banc (scripts/test-*.mjs), pour qu'il tourne à chaque fois et pas seulement avec « npm run test:ui ».
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const r = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'test', 'ui', 't45-sans-cookie-pas-de-rechargement.mjs'), ROOT], { stdio: 'inherit', timeout: 180000 });
if (r.error) console.log('ÉCHEC lancement de t45 :', r.error.message);
process.exit(r.status ?? 1);
