import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { arbreListeFils } from '../web/fils-roles.js';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';

const db = openDb(':memory:');
db.raw.exec(`CREATE TABLE demandes (id INTEGER, thread_id TEXT, type TEXT, titre TEXT, statut TEXT);
  CREATE TABLE activity (id INTEGER, thread_id TEXT, texte TEXT, at TEXT)`);
const projet = db.createProject({ id: 'essai', name: 'Essai' });
const ancien = db.createThread({ project_id: projet.id });
const pilote = db.coordinatorThread(projet.id);
const manuel = db.createThread({ project_id: projet.id });
const recus = [];
const bus = new EventEmitter();
const orch = createOrchestration({
  db, runner: { running: new Map(), bus, logActivity() {}, emit() {} }, getRegles: () => ({}),
  notifier: (id, texte, consigne, options) => recus.push({ id, texte, options }),
});
const noeuds = orch.instantane(() => true, { parent: pilote.id }).noeuds;
for (const fil of [ancien, manuel]) assert.equal(noeuds.find(n => n.id === fil.id)?.parent_thread_id, pilote.id);

const delegue = db.createThread({ project_id: projet.id });
db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(manuel.id, delegue.id);
const tache = db.createThread({ project_id: projet.id, kind: 'tache' });
const isole = db.createThread({ project_id: projet.id, hors_pilote: true });
const prive = db.createThread({ project_id: projet.id, incognito: true });
const autre = db.createProject({ id: 'autre', name: 'Autre' });
const libre = db.createThread({ project_id: autre.id });
for (const fil of [ancien, manuel, tache, delegue]) {
  assert.equal(orch.listerFils().fils.find(n => n.id === fil.id)?.parent, pilote.id);
}
assert.equal(db.getThread(delegue.id).parent_thread_id, manuel.id);
const arbre = arbreListeFils(db.listThreads(projet.id).map(t => ({ ...t, pilote_id: db.piloteDuFil(t) })),
  () => 'inactif', { filtre: 'tous' });
for (const fil of [ancien, manuel, tache]) assert.equal(arbre.find(n => n.t.id === fil.id)?.niv, 1);
assert.equal(arbre.find(n => n.t.id === delegue.id)?.niv, 2);
assert.equal(arbre.find(n => n.t.id === isole.id)?.niv, 0);
const enfantPrive = db.createThread({ project_id: projet.id });
db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(prive.id, enfantPrive.id);
db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(pilote.id, isole.id);
assert.equal(db.piloteDuFil(db.getThread(enfantPrive.id)), null);
for (const fil of [isole, prive, libre, pilote]) assert.equal(db.piloteDuFil(fil), null);

const terminer = (fil, contenu, meta) => {
  const message = db.addMessage({ thread_id: fil.id, role: 'assistant', author: 'modele-test', content: contenu, meta });
  bus.emit('ev', { type: 'message', thread_id: fil.id, message });
  if (!meta?.preuve?.en_cours) bus.emit('tour_fin_pilote', { thread: fil, message });
  return message;
};
terminer(manuel, 'Rapport du fil manuel');
assert.equal(recus.length, 1);
assert.equal(recus[0].id, pilote.id);
assert.match(recus[0].texte, /Rapport du fil manuel/);
assert.equal(recus[0].options.reveil, true);
terminer(isole, 'Rapport hors Pilote');
terminer(prive, 'Rapport privé');
terminer(enfantPrive, 'Rapport issu du fil privé');
terminer(libre, 'Rapport sans Pilote');
assert.equal(recus.length, 1);
const controle = terminer(tache, 'Rapport de tâche vérifié', { preuve: { en_cours: true } });
assert.equal(recus.length, 1);
bus.emit('tour_fin_pilote', { thread: tache, message: { ...controle, meta: { preuve: { verifie: true } } } });
assert.equal(recus.length, 2);
assert.match(recus[1].texte, /Rapport de tâche vérifié/);
db.addMessage({ thread_id: delegue.id, role: 'user', author: 'jacquard', content: 'Suite de la délégation' });
const rapport = 'Le fil délégué a vérifié suffisamment de points pour transmettre son résultat aux deux destinataires.';
terminer(db.getThread(delegue.id), rapport);
assert.deepEqual(recus.slice(2).map(r => r.id).sort(), [manuel.id, pilote.id].sort());
console.log('Rattachement, arborescence et comptes rendus au Pilote vérifiés');
