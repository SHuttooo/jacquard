// Script de statusline : capture les quotas transmis par l'outil (Claude Code ou Antigravity)
// et les écrit dans data/quota/<fournisseur>.json. Lit le JSON de la statusline sur stdin.
//   node server/statusline-capture.mjs            -> Claude Code (défaut)
//   node server/statusline-capture.mjs antigravity
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dossier = path.join(racine, 'data', 'quota');
const fournisseur = process.argv[2] === 'antigravity' ? 'antigravity' : 'claude';

let brut = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (brut += d));
process.stdin.on('end', () => {
  let j = {};
  try { j = JSON.parse(brut || '{}'); } catch { /* entrée invalide : on garde {} */ }
  // On ne garde que le strict nécessaire (jamais de chemins ni de transcript).
  const sortie = {
    observedAt: new Date().toISOString(),
    model: j.model ?? null,
    rate_limits: j.rate_limits ?? null,
    quota: j.quota ?? null,
  };
  const utile = sortie.rate_limits || sortie.quota;
  try {
    if (utile) {
      fs.mkdirSync(dossier, { recursive: true });
      const cible = path.join(dossier, `${fournisseur}.json`);
      fs.writeFileSync(cible + '.prep', JSON.stringify(sortie, null, 2));
      fs.renameSync(cible + '.prep', cible);
    }
  } catch { /* la statusline ne doit jamais planter */ }
  const rl = sortie.rate_limits;
  const pct = (x) => (x?.used_percentage != null ? Math.round(x.used_percentage) + '%' : '?');
  process.stdout.write(rl ? `5h ${pct(rl.five_hour)} · 7j ${pct(rl.seven_day)}` : fournisseur);
});
