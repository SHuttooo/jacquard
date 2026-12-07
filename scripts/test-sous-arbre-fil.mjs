// Un fil déplacé emporte tout son sous-arbre (01/12/2026). Usage : node --no-warnings scripts/test-sous-arbre-fil.mjs
import { DatabaseSync } from 'node:sqlite';
import { sousArbreFil, deplacerSousArbre } from '../server/sous-arbre-fil.mjs';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 300)); } };
const R = new DatabaseSync(':memory:');
R.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT, parent_thread_id TEXT)`);
const f = (id, p, par = null) => R.prepare(`INSERT INTO threads VALUES (?, ?, ?)`).run(id, p, par);
f('oral', 'jacquard'); f('v6-relecture', 'jacquard', 'oral'); f('v6-pptx', 'jacquard', 'oral'); f('designer', 'jacquard', 'v6-pptx'); f('autre', 'jacquard'); f('boucle-a', 'jacquard', 'boucle-b'); f('boucle-b', 'jacquard', 'boucle-a');
const db = { raw: R };
check('sous-arbre : le fil, ses N-1 et son N-2, pas les autres', JSON.stringify(sousArbreFil(db, 'oral').sort()) === JSON.stringify(['designer', 'oral', 'v6-pptx', 'v6-relecture']), sousArbreFil(db, 'oral'));
check('une boucle de parents ne bloque rien', sousArbreFil(db, 'boucle-a').length === 2);
R.prepare(`UPDATE threads SET project_id = 'cours' WHERE id = 'oral'`).run();
const l = deplacerSousArbre(db, 'oral', 'cours');
const p = id => R.prepare(`SELECT project_id, parent_thread_id FROM threads WHERE id = ?`).get(id);
check('déplacement : tous les descendants changent de projet, liens parent-enfant gardés', ['v6-relecture', 'v6-pptx', 'designer'].every(id => p(id).project_id === 'cours') && p('designer').parent_thread_id === 'v6-pptx' && p('autre').project_id === 'jacquard' && l[0] === 'oral', JSON.stringify(l));
console.log(`\n${ok} OK, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
