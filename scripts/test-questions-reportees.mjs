// 13/12 (capture de l’utilisateur, Pilote École Démo) : une question remise à plus tard ne s'affiche qu'une fois, repliée,
// et ne met pas son fil dans « T'attend » avant son retour. Contrôle des règles côté web et côté orchestration (source).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const web = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const orch = readFileSync(new URL('../server/orchestration.mjs', import.meta.url), 'utf8');
// 1. Fil « T'attend » côté web : les demandes reportées ne comptent pas.
assert.match(web, /attente: new Set\(\(S\.demandes \|\| \[\]\)\.filter\(d => d\.statut === 'ouverte' && d\.thread_id && !d\.plus_tard\)/);
// 2. Une demande = une carte : l'index des lignes couvre aussi les éléments déposés par l'agent (meta.attente).
assert.match(web, /a = mx\?\.accord \|\| mx\?\.attente; if \(a\?\.id != null\)/);
assert.match(web, /if \(!vraiAccord && meta\.accord\.id != null\) \{ const memes = accordLignes\(meta\.accord\.id\); if \(memes\.length && memes\[0\]\.id !== m\.id\) return ''; \}/);
// 3. Carte reportée : une ligne repliée « revient … », pas les boutons.
const i = web.indexOf("if (q && q.statut === 'ouverte' && q.plus_tard) {");
assert.ok(i > 0 && i < web.indexOf("if (q && q.statut === 'ouverte' && q.attente && (q.type === 'accord'"), 'la ligne repliée passe avant la carte complète');
// 4. Avis technique pour l'agent : résumé court (nouveaux messages par meta, anciens par le texte).
const m = web.match(/String\(m\.content \|\| ''\)\.match\((\/\^.*?«\/)\)/);
assert.ok(m, 'expression des anciens avis');
const re = eval(m[1]);
assert.equal(('[Q414 remise à plus tard] L’utilisateur a remis cette demande à plus tard, jusqu’au lun. 14 déc., 09:00 : « Vérifier ACRE »'.match(re) || []).slice(1).join(''), 'Q414 remise à plus tard, jusqu’au lun. 14 déc., 09:00');
assert.equal(('[Q9 remise à plus tard] L’utilisateur a remis cette demande à plus tard : « X »'.match(re) || []).slice(1).join(''), 'Q9 remise à plus tard');
// 5. Orchestration : la requête des fils qui attendent exclut les reports en cours, pas ceux dont l'échéance est passée.
const sql = orch.match(/R\.prepare\(`(SELECT d\.thread_id[\s\S]*?ORDER BY d\.id)`\)/)[1];
const b = new DatabaseSync(':memory:');
b.exec(`CREATE TABLE demandes(id INTEGER PRIMARY KEY, thread_id TEXT, type TEXT, titre TEXT, statut TEXT);
  CREATE TABLE attente_plus_tard(demande_id INTEGER, jusqua TEXT, le TEXT);
  INSERT INTO demandes VALUES (1,'a','question','reportée','ouverte'),(2,'b','question','normale','ouverte'),(3,'c','question','revenue','ouverte'),(4,'d','question','sans date','ouverte');
  INSERT INTO attente_plus_tard VALUES (1,'2999-01-01T00:00:00Z','x'),(3,'2000-01-01T00:00:00Z','x'),(4,NULL,'x');`);
assert.deepEqual(b.prepare(sql).all(new Date().toISOString()).map(r => r.thread_id), ['b', 'c']);
console.log('Questions remises à plus tard : 8 contrôles OK');
