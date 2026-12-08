// Point 13 Astrolab (07/12) : un Pilote (Astrolab) ne pouvait pas lancer de fil dans jacquard-next ; le refus ne disait pas
// quoi faire. La frontière entre projets reste (elle est de sécurité) ; le refus montre la voie permise :
// ecrire_a_un_projet vers le coordinateur du projet visé, qui lance le fil chez lui.
import { readFileSync } from 'node:fs';
let ok = 0, ko = 0;
const vrai = (v, nom) => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}`); } };
const ra = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
const mc = readFileSync(new URL('../server/mcp.mjs', import.meta.url), 'utf8');
const l = ra.split('\n').find(x => x.includes("un Pilote ne lance des fils que dans son projet ou ses sous-projets")) || '';
vrai(/sousArbre/.test(l) && /403/.test(l), 'frontière entre projets inchangée (403 hors de son sous-arbre)');
vrai(/ecrire_a_un_projet\(\{ projet: '\$\{/.test(l) && /attend_reponse: true/.test(l), 'le refus donne la voie permise : ecrire_a_un_projet vers le projet visé, avec attend_reponse');
vrai(l.includes("replace(/[^\\w-]/g, '')"), 'id du projet nettoyé avant d’être recopié dans le message');
const base = (mc.match(/const BASE = \[([^\]]*)\]/) || [])[1] || '';
vrai(base.includes("'ecrire_a_un_projet'") && /pilote: \[\.\.\.BASE/.test(mc), 'un Pilote a bien ecrire_a_un_projet');
console.log(`\n${ok} ok, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
