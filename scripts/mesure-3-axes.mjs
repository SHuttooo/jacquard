// Mesure des 3 axes (contexte, fiabilité, vitesse) sur la base de Jacquard, en lecture seule.
//   node scripts/mesure-3-axes.mjs [chemin/jacquard.db] [--depuis 2026-11-26T00:00:00Z] [--fil <id>] [--json]
// Même calcul que GET /api/mesure-3-axes (server/mesure-3-axes.mjs).
import { DatabaseSync } from 'node:sqlite';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mesurer, texte } from '../server/mesure-3-axes.mjs';

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : null; };
const valeurs = new Set(['depuis', 'fil'].map(n => args.indexOf('--' + n)).filter(i => i >= 0).map(i => i + 1));
const chemin = args.find((a, i) => !a.startsWith('--') && !valeurs.has(i)) || join(resolve(fileURLToPath(import.meta.url), '..', '..'), 'data', 'jacquard.db');
let depuis = opt('depuis');
if (depuis && !/T/.test(depuis)) depuis = `${depuis}T00:00:00.000Z`;
const db = new DatabaseSync(chemin, { readOnly: true });
const m = mesurer(db, { depuis, fil: opt('fil') });
console.log(args.includes('--json') ? JSON.stringify(m, null, 2) : texte(m));
