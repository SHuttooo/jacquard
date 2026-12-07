#!/usr/bin/env node
// État des lieux (LECTURE SEULE) de la racine de Documents\Projets sur le PC (#59) : ce que Jacquard y a créé.
// Ne déplace, ne renomme et ne supprime RIEN : le rangement vers %USERPROFILE%\Jacquard\pc se fera sur accord de l’utilisateur.
//
//   node scripts/etat-lieux-projets-pc.mjs                  (racine : ~/Documents/Projets ; journal : celui de l'appli)
//   node scripts/etat-lieux-projets-pc.mjs --racine D:\X --journal C:\…\commandes-pc.jsonl --json
//
// Projets connus de l’utilisateur (jamais suspects) : dossiers « pc: » de config/projets-epingles.yaml, + le code de Jacquard.
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const D = require(join(ROOT, 'electron', 'dossier-jacquard-pc.cjs'));

const args = process.argv.slice(2);
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const racine = resolve(opt('--racine') || join(homedir(), 'Documents', 'Projets'));
// Journal des commandes de l'appli du PC (Electron : userData = %APPDATA%\<nom de l'appli>).
const appdata = process.env.APPDATA || join(homedir(), '.config');
const journal = opt('--journal') || ['jacquard', 'Jacquard', 'jacquard-pc'].map(n => join(appdata, n, 'commandes-pc.jsonl')).find(f => existsSync(f)) || null;

// Projets épinglés : « pc: C:\Users\…\Projets\Nom » → « Nom » s'il est directement sous la racine.
const connus = [];
try {
  const y = readFileSync(join(ROOT, 'config', 'projets-epingles.yaml'), 'utf8');
  for (const m of y.matchAll(/^\s*pc:\s*(.+?)\s*$/gm)) {
    const p = m[1].replace(/^['"]|['"]$/g, '');
    const parent = dirname(p.replace(/\\/g, '/')), nom = basename(p.replace(/\\/g, '/'));
    if (parent.toLowerCase() === racine.replace(/\\/g, '/').toLowerCase() && nom) connus.push(nom);
  }
} catch {}

const r = D.etatDesLieux({ racine, journal, connus });
if (args.includes('--json')) console.log(JSON.stringify({ ...r, journal }, null, 2));
else console.log(`${D.texteEtatDesLieux(r)}\n(journal des commandes : ${journal || 'introuvable'})`);
