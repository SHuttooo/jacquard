// Affiche la sortie brute de « agy -p /usage » (et /quota) en JSON, pour voir son format.
// Commande officielle en lecture seule : aucun tour de modèle, aucun quota consommé.
import { execFileSync } from 'node:child_process';

for (const cmd of ['/usage', '/quota']) {
  try {
    const out = execFileSync('agy', ['-p', cmd, '--output-format', 'json'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    console.log(`=== ${cmd} (code 0)\n${out}`);
  } catch (e) {
    console.log(`=== ${cmd} (code ${e.status})\nstdout: ${String(e.stdout || '').slice(0, 2000)}\nstderr: ${String(e.stderr || '').slice(0, 2000)}`);
  }
}
