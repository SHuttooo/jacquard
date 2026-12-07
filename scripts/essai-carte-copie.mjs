// Essai sur une COPIE de la vraie base (lecture seule de la base en service) : blocs « Échoué » de l'Architecture avec le
// code en service (/app) et avec ce chantier. Usage, dans le conteneur jacquard : node scripts/essai-carte-copie.mjs
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ICI = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const d = mkdtempSync(join(tmpdir(), 'carte-'));
new DatabaseSync('/app/data/jacquard.db', { readOnly: true }).exec(`VACUUM INTO '${join(d, 'j.db')}'`);
const echoues = async racine => {
  const { openDb } = await import(pathToFileURL(join(racine, 'server', 'db.mjs')).href);
  const { createCarte } = await import(pathToFileURL(join(racine, 'server', 'carte.mjs')).href);
  const db = openDb(join(d, 'j.db'));
  const e = createCarte({ db, running: new Map() }).etat('proprio');
  return [...e.taches.filter(t => t.stade === 'echoue').map(t => `tâche #${t.id} ${t.titre.slice(0, 40)} : ${t.detail_stade}`), ...e.fils.filter(f => f.stade === 'echoue').map(f => `fil ${f.title.slice(0, 40)} : ${f.detail}`)];
};
const avant = await echoues('/app'), apres = await echoues(ICI);
console.log(`EN SERVICE : ${avant.length} échoué(s)\n  ${avant.join('\n  ')}\nCHANTIER : ${apres.length} échoué(s)\n  ${apres.join('\n  ')}`);
rmSync(d, { recursive: true, force: true });
