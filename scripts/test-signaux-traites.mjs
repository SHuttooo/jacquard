// Passage d'auto-amélioration (04/12, fiche 6a12a281115a), sans appel de modèle (base temporaire, faux Auditeur) :
//  1. un signal confié à un passage TERMINÉ est traité, même si l'Auditeur a conclu « rien à faire » : il ne revient plus
//     dans les faits ; un passage annulé ou bloqué le rend candidat tout de suite ; un passage en cours le garde soumis ;
//  2. la ligne d'information « Schéma : base en version … » n'est jamais citée ni empreintée comme l'erreur : deux échecs
//     différents précédés de cette ligne ne sont plus « la même erreur » ;
//  3. un test qui échoue dans un fil de Jacquard Évolution (npm test, node scripts/test-…) n'est pas une « erreur répétée » ;
//     ailleurs, la même erreur 3 fois reste signalée.
// Usage : node --no-warnings scripts/test-signaux-traites.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createAutoAmelioration, sansLignesInfo, RE_COMMANDE_TEST } from '../server/auto-amelioration.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-signaux-traites-'));
const db = openDb(join(dir, 'u.db'));
db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
const bus = new EventEmitter();
const runner = { bus, emit: ev => bus.emit('ev', { at: new Date().toISOString(), ...ev }) };
const audits = [];
let prochaineTache = null;
const A = createAutoAmelioration({ db, competences: { lister: () => [] }, runner, dossierEvolution: () => join(dir, 'evolution'),
  lancerAudit: async o => { audits.push(o); return { ok: true, task_id: prochaineTache }; } });
const statut = id => db.raw.prepare('SELECT statut FROM auto_signaux WHERE id = ?').get(id)?.statut;
const SCHEMA = 'Schéma : base en version 1 (migrations 1)';

// ---------- 2. Lignes d'information ----------
check('sansLignesInfo : ligne « Schéma : » retirée', sansLignesInfo(`${SCHEMA}\nAssertionError: attendu 3, reçu 2`) === 'AssertionError: attendu 3, reçu 2', JSON.stringify(sansLignesInfo(`${SCHEMA}\nAssertionError: attendu 3, reçu 2`)));
check('sansLignesInfo : avertissement SQLite de Node retiré', !/ExperimentalWarning|trace-warnings/.test(sansLignesInfo('(node:812) ExperimentalWarning: SQLite is an experimental feature\n(Use `node --trace-warnings ...` to show where the warning was created)\nErreur réelle')));
check('sansLignesInfo : un texte qui PARLE du schéma au milieu d\'une ligne est gardé', sansLignesInfo('Erreur : Schéma : base en version 0 attendue') === 'Erreur : Schéma : base en version 0 attendue');
check('sansLignesInfo : null → vide', sansLignesInfo(null) === '');

// Fil hors Évolution : deux échecs DIFFÉRENTS précédés de la ligne de schéma → deux signaux distincts, exemple sans la ligne.
const fil = db.createThread({ project_id: proj.id, title: 'Fil' });
let k = 0;
const echec = (th, texte, commande = 'node outil.mjs') => { const id = `t${++k}`; runner.emit({ type: 'tool', thread_id: th, tool: { id, name: 'Bash', input: { command: commande } } }); runner.emit({ type: 'tool_result', thread_id: th, id, error: true, text: texte }); };
echec(fil.id, `${SCHEMA}\nTypeError: x is not a function`);
echec(fil.id, `${SCHEMA}\nENOENT: no such file or directory, open 'a.json'`);
const sigs = db.raw.prepare(`SELECT * FROM auto_signaux WHERE type = 'erreur_repetee'`).all();
check('deux erreurs différentes → deux signaux (plus « la même » à cause du schéma)', sigs.length === 2, JSON.stringify(sigs.map(s => s.exemple)));
check('exemple cité sans la ligne d\'information', sigs.every(s => !/Schéma/.test(s.exemple)) && sigs.some(s => /TypeError/.test(s.exemple)), JSON.stringify(sigs.map(s => s.exemple)));

// ---------- 3. Tests de chantier dans Jacquard Évolution ----------
for (const c of ['npm test', 'cd /app && node --no-warnings scripts/test-preuve.mjs', 'node --test server/', 'bash scripts/suite.sh rapide']) check(`commande de test reconnue : ${c}`, RE_COMMANDE_TEST.test(c));
for (const c of ['node server/index.mjs', 'git commit -m "test"', 'cat scripts/test-preuve.mjs', 'npm install']) check(`pas une commande de test : ${c}`, !RE_COMMANDE_TEST.test(c));
const filNext = db.createThread({ project_id: 'jacquard-next', title: 'Chantier' });
for (let i = 0; i < 3; i++) echec(filNext.id, `${SCHEMA}\n1 échec(s)`, 'node --no-warnings scripts/test-preuve.mjs');
check('chantier Évolution : 3 échecs du même test → aucun signal d\'erreur répétée', !db.raw.prepare(`SELECT 1 FROM auto_signaux WHERE fils LIKE ?`).get(`%${filNext.id}%`));
for (let i = 0; i < 3; i++) echec(filNext.id, 'Error: Cannot find module x', 'node server/outil.mjs');
check('chantier Évolution : une commande qui n\'est pas un test reste suivie', db.raw.prepare(`SELECT n FROM auto_signaux WHERE type = 'erreur_repetee' AND fils LIKE ?`).get(`%${filNext.id}%`)?.n === 3);
const fil3 = db.createThread({ project_id: proj.id, title: 'Autre' });
for (let i = 0; i < 3; i++) echec(fil3.id, '1 échec(s)', 'npm test');
const s3 = db.raw.prepare(`SELECT * FROM auto_signaux WHERE type = 'erreur_repetee' AND fils LIKE ?`).get(`%${fil3.id}%`);
check('hors Évolution : le même test en échec 3 fois reste signalé (candidat)', s3?.n === 3 && s3.statut === 'candidat', JSON.stringify(s3));

// ---------- 1. Signaux traités par un passage terminé ----------
const tache = () => db.createTask({ project_id: 'jacquard-next', titre: 'Passage auto-amélioration', consigne: 'juger les signaux', origine: 'auditeur' }).id;
prochaineTache = tache();
const avant = A.candidats().map(s => s.id);
const p1 = await A.passage({ origine: 'test' });
check('passage : candidats confiés à l\'Auditeur (soumis)', p1.task_id === prochaineTache && avant.length > 0 && avant.every(id => statut(id) === 'soumis'), JSON.stringify({ p1, avant: avant.map(statut) }));
await A.passage();
check('passage en cours : signaux toujours soumis, pas de nouvel audit', avant.every(id => statut(id) === 'soumis') && audits.length === 1);
db.updateTask(prochaineTache, { etat: 'fait' });
const p2 = await A.passage();
check('passage terminé sans action (« rien à faire ») : signaux traités', avant.every(id => statut(id) === 'traite'), JSON.stringify(avant.map(statut)));
check('… et ils ne reviennent plus dans les faits ni dans un nouvel audit', p2.rien === true && audits.length === 1 && A.candidats().length === 0);
// Trois jours plus tard, la règle des 3 jours ne les ressort pas.
db.raw.prepare(`UPDATE auto_signaux SET dernier = ?`).run(new Date(Date.now() - 4 * 86400e3).toISOString());
await A.passage();
check('4 jours après : toujours traités (la remise en candidat ne les touche plus)', avant.every(id => statut(id) === 'traite') && audits.length === 1);

// Passage annulé : rendu tout de suite.
db.raw.prepare(`UPDATE auto_signaux SET dernier = ?`).run(new Date().toISOString());
const fil4 = db.createThread({ project_id: proj.id, title: 'Encore' });
for (let i = 0; i < 3; i++) echec(fil4.id, 'SyntaxError: Unexpected token', 'node a.mjs');
const nouveau = A.candidats().map(s => s.id);
prochaineTache = tache();
await A.passage();
check('nouveau signal soumis au 2e audit', nouveau.length === 1 && statut(nouveau[0]) === 'soumis' && audits.length === 2, JSON.stringify({ nouveau, s: nouveau.map(statut), audits: audits.length }));
db.updateTask(prochaineTache, { etat: 'annule' });
prochaineTache = tache();
await A.passage();
check('passage annulé : signal rendu candidat et confié au passage suivant', statut(nouveau[0]) === 'soumis' && audits.length === 3 && db.raw.prepare('SELECT task_id FROM auto_signaux WHERE id = ?').get(nouveau[0]).task_id === prochaineTache);

try { db.raw.close?.(); } catch {}
try { rmSync(dir, { recursive: true, force: true }); } catch {}
console.log(`\n[signaux-traites] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
