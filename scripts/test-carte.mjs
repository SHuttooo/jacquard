// Tests de la vue Architecture (server/carte.mjs) : stade de chaque fil et tâche, sur une base jetable.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCarte } from '../server/carte.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };

const db = openDb(join(mkdtempSync(join(tmpdir(), 'jacquard-carte-')), 'jacquard.db'));
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
db.raw.prepare(`UPDATE projects SET owner_id = 'm'`).run();
const p = db.createProject({ name: 'Essai', parent_id: racine.id, but: 'tester la carte', owner_id: 'm' });
const running = new Map();
const fil = (titre, ...msgs) => { const t = db.createThread({ project_id: p.id, title: titre }); for (const role of msgs) db.addMessage({ thread_id: t.id, role, author: role === 'user' ? 'proprio' : 'agent', content: 'x' }); return t; };

const fait = fil('fait', 'user', 'assistant');
const enCours = fil('en cours', 'user'); running.set(enCours.id, {});
const attend = fil('attend', 'user', 'assistant');
db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES ('q1', 'choix', ?, ?, 'Valider ?', ?)`).run(p.id, attend.id, new Date().toISOString());
const echoue = fil('échoué', 'user');
db.addRun({ thread_id: echoue.id, project_id: p.id, kind: 'chat', provider: 'claude', ok: false, erreur: 'quota atteint', started_at: new Date().toISOString() });
const interrompu = fil('interrompu', 'user');
const vide = fil('vide');
const k1 = db.createTask({ project_id: p.id, titre: 'bloquée', consigne: '-' }); db.raw.prepare(`UPDATE tasks SET etat = 'bloque' WHERE id = ?`).run(k1.id ?? k1);
db.createTask({ project_id: p.id, titre: 'à faire', consigne: '-' });

const e = createCarte({ db, running }).etat('m');
const st = t => e.fils.find(f => f.id === t.id)?.stade;
check('fil qui a répondu → fait', st(fait) === 'fait', st(fait));
check('fil en train de répondre → en cours', st(enCours) === 'travaille', st(enCours));
check('demande ouverte → t’attend (avec le titre)', st(attend) === 'attend' && e.fils.find(f => f.id === attend.id).detail === 'Valider ?');
check('dernière exécution en erreur → échoué (avec la raison)', st(echoue) === 'echoue' && /quota/.test(e.fils.find(f => f.id === echoue.id).detail));
check('message sans réponse ni exécution → échoué (interrompu)', st(interrompu) === 'echoue');
check('fil vide → prévu', st(vide) === 'prevu');
check('tâche bloquée → t’attend, tâche à faire → prévu', e.taches.some(t => t.titre === 'bloquée' && t.stade === 'attend') && e.taches.some(t => t.titre === 'à faire' && t.stade === 'prevu'));
check('projet décrit (but) et pilote séparé des fils', e.projets.find(x => x.id === p.id)?.but === 'tester la carte' && !e.fils.some(f => f.kind === 'coordinateur'));
db.raw.prepare(`UPDATE threads SET archive = 1 WHERE id = ?`).run(fait.id);
check('fil archivé absent', !createCarte({ db, running }).etat('m').fils.some(f => f.id === fait.id));
check('autre propriétaire : rien', createCarte({ db, running }).etat('autre').projets.length === 0);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
