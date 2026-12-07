#!/usr/bin/env node
// Convertisseur bureautique en ligne de commande (mêmes fonctions que l'outil convertir_document) :
//   node scripts/bureautique.mjs convertir <source> <format> [cible]   → écrit le fichier (jamais par-dessus un existant)
//   node scripts/bureautique.mjs relire <fichier>                     → résumé (onglets, formules, erreurs…) en JSON
//   node scripts/bureautique.mjs atelier                              → état de l'atelier (Pandoc, Typst, LibreOffice)
// Pour l’utilisateur ou un test ; les agents passent par l'outil convertir_document (garde, dossier du projet).
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { convertirFichier, nomSortie, cheminLibre, lireSourceAuto, resume } from '../server/bureautique.mjs';
import { santeAtelier } from '../server/atelier.mjs';

const [cmd, a, b, c] = process.argv.slice(2);
try {
  if (cmd === 'convertir' && a && b) {
    const src = resolve(a);
    const r = await convertirFichier(src, b, { racines: [dirname(src)] });
    const cible = cheminLibre(c ? resolve(c) : resolve(dirname(src), nomSortie(src, b)));
    writeFileSync(cible, r.donnees);
    console.log(JSON.stringify({ ok: true, fichier: cible, outil: r.outil, taille: r.donnees.length }));
  } else if (cmd === 'relire' && a) {
    const src = resolve(a);
    console.log(JSON.stringify(resume(await lireSourceAuto(src, { racines: [dirname(src)] })), null, 1));
  } else if (cmd === 'atelier') console.log(JSON.stringify(await santeAtelier({ forcer: true }), null, 1));
  else { console.log('usage : convertir <source> <format> [cible] | relire <fichier> | atelier'); process.exit(2); }
} catch (e) { console.error(`erreur : ${e.message}`); process.exit(1); }
