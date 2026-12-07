// Code source du serveur HTTP pour les tests qui LISENT le code (garde-fous écrits dans les routes) : server/index.mjs
// plus les modules de routes qui en sont sortis (découpage du 30/11 : server/routes-*.mjs). Un test qui cherchait une
// route dans index.mjs la retrouve ainsi où qu'elle soit.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
export function sourceServeur(root) {
  const dir = join(root, 'server');
  const modules = readdirSync(dir).filter(n => /^routes-.*\.mjs$/.test(n)).sort();
  return [readFileSync(join(dir, 'index.mjs'), 'utf8'), ...modules.map(n => readFileSync(join(dir, n), 'utf8'))].join('\n');
}
