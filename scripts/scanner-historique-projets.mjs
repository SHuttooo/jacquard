#!/usr/bin/env node
// Cherche des secrets dans TOUT l'historique Git des projets (dossier historique-projets), sans jamais les afficher :
// rend dépôt, version, fichier et type de secret. Usage : node scripts/scanner-historique-projets.mjs <dossier historique-projets> [--json]
// Sortie 0 = aucune alerte forte (les alertes faibles sont listées), 1 = alerte forte trouvée (à traiter AVANT toute poussée vers Forgejo), 2 = erreur.
import { readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { analyserSecret } from '../server/historique-projets.mjs';

const dossier = process.argv[2];
if (!dossier || !existsSync(dossier)) { console.error('usage : scanner-historique-projets.mjs <dossier historique-projets>'); process.exit(2); }
const trouves = [];
for (const d of readdirSync(dossier).filter(x => x.endsWith('.git')).sort()) {
  const gd = join(dossier, d);
  const r = spawnSync('git', ['-c', 'core.quotePath=false', '--git-dir', gd, 'log', '--all', '-p', '--no-color', '--no-ext-diff', '--format=@@COMMIT %H'], { encoding: 'utf8', maxBuffer: 2 * 1024 ** 3 });
  if (r.status !== 0) { console.error(`${d} : ${String(r.stderr).trim().slice(0, 200)}`); continue; }
  let commit = '', fichier = '';
  const vus = new Set();
  for (const l of r.stdout.split('\n')) {
    if (l.startsWith('@@COMMIT ')) { commit = l.slice(9, 21); continue; }
    if (l.startsWith('+++ ')) { fichier = l.slice(4).replace(/^"(.*)"$/, '$1').replace(/^b\//, ''); continue; }
    if (!l.startsWith('+') || l.startsWith('+++')) continue;
    const a = analyserSecret(l.slice(1)); if (!a) continue;
    const k = `${d}|${fichier}|${a.quoi}|${a.fort}`; if (!vus.has(k)) { vus.add(k); trouves.push({ depot: d, version: commit, fichier, quoi: a.quoi, niveau: a.fort ? 'forte' : 'faible' }); }
  }
  console.error(`${d} : analysé`);
}
if (process.argv.includes('--json')) console.log(JSON.stringify(trouves, null, 1));
else if (!trouves.length) console.log('Aucun secret trouvé dans l’historique.');
else for (const t of trouves) console.log(`${t.depot}  ${t.version}  ${t.fichier}  → ${t.quoi} (alerte ${t.niveau})`);
process.exit(trouves.some(t => t.niveau === 'forte') ? 1 : 0);
