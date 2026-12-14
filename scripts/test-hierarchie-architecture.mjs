// Hiérarchie durable, sans fournisseur : SQLite temporaire et tours synthétiques uniquement.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { arbreListeFils } from '../web/fils-roles.js';
const dir = mkdtempSync(join(tmpdir(), 'jacquard-hierarchie-'));
let db;
const regles = () => ({ orchestration: { fils_simultanes: 1, profondeur_max: 4, fenetre_relais_s: 0, fenetre_relais_long_s: 0 } });
function structure() {
  db = openDb(join(dir, 'hierarchie.sqlite'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes(id INTEGER, thread_id TEXT, type TEXT, titre TEXT, statut TEXT);
    CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY, project_id TEXT,thread_id TEXT,texte TEXT,at TEXT);`);
}
function runner(departs = [], retours = []) {
  const bus = new EventEmitter(), running = new Map(), passages = [];
  const r = { bus, running, logActivity() {}, emit: ev => bus.emit('ev',ev), stop() {},
    async runTurn({thread,text}) {
      departs.push(thread.id); running.set(thread.id,true);
      db.addMessage({thread_id:thread.id,role:'user',author:'jacquard',content:text});
      const message = db.addMessage({thread_id:thread.id,role:'assistant',author:'fixture',content:'Résultat ciblé terminé.\n\nStatut : TERMINÉ'});
      running.delete(thread.id); return {message};
    } };
  const orch = createOrchestration({db,runner:r,getRegles:regles,periodique:f=>passages.push(f),notifier:(id,texte)=>retours.push({id,texte})});
  return {r,orch,passages};
}
try {
  structure();
  const projet = db.createProject({name:'Études',owner_id:'proprio',niveau:'edition'});
  const sous = db.createProject({name:'Exposé',parent_id:projet.id,niveau:'edition'});
  const voisin = db.createProject({name:'Projet indépendant',niveau:'edition'});
  const solo = db.createProject({name:'Solo',architecture:'solo'});
  const pilote = db.coordinatorThread(projet.id), piloteSous = db.coordinatorThread(sous.id);
  assert.equal(db.coordinatorThread(projet.id).id,pilote.id);
  assert.equal(db.coordinatorThread(sous.id).id,piloteSous.id);
  assert.equal(db.getProject(sous.id).owner_id,'proprio');
  assert.deepEqual(db.ancestors(sous.id).map(p=>p.id),['jacquard',projet.id,sous.id]);
  const n1 = db.createThread({project_id:projet.id,title:'Fil N-1 manuel'});
  const filSous = db.createThread({project_id:sous.id,title:'Fil du sous-projet'});
  const hors = db.createThread({project_id:projet.id,hors_pilote:true});
  const prive = db.createThread({project_id:projet.id,incognito:true});
  const priveEnfant = db.createThread({project_id:projet.id});
  db.raw.prepare('UPDATE threads SET parent_thread_id=? WHERE id=?').run(prive.id,priveEnfant.id);
  const soloFil = db.createThread({project_id:solo.id}); db.coordinatorThread(solo.id);
  assert.equal(db.piloteDuFil(n1),pilote.id);
  assert.equal(db.piloteDuFil(filSous),piloteSous.id);
  for(const t of [hors,prive,db.getThread(priveEnfant.id),soloFil]) assert.equal(db.piloteDuFil(t),null);
  const ancien = runner();
  const occupe = db.createThread({project_id:voisin.id});
  db.raw.prepare('UPDATE threads SET parent_thread_id=? WHERE id=?').run(db.coordinatorThread(voisin.id).id,occupe.id);
  ancien.r.running.set(occupe.id,true);
  const travail = ancien.orch.lancer({from:projet.id,th:n1.id,cible:projet,titre:'Vérifier une section',consigne:'Travail synthétique de hiérarchie.'});
  assert.equal(travail.en_file,true);
  const travailSous = ancien.orch.lancer({from:projet.id,th:n1.id,cible:sous,titre:'Vérifier une annexe',consigne:'Travail synthétique du sous-projet.'});
  assert.equal(travailSous.en_file,true);
  assert.equal(db.getThread(travailSous.fil).parent_thread_id,n1.id);
  assert.equal(db.piloteDuFil(db.getThread(travailSous.fil)),piloteSous.id);
  assert.equal(db.getThread(travail.fil).parent_thread_id,n1.id);
  const arbre = arbreListeFils(db.listThreads(projet.id).map(t=>({...t,pilote_id:db.piloteDuFil(t)})),()=> 'inactif',{filtre:'tous'});
  assert.equal(arbre.find(n=>n.t.id===n1.id).niv,1);
  assert.equal(arbre.find(n=>n.t.id===travail.fil).niv,2);
  const persiste = db.raw.prepare('SELECT parent_thread_id FROM orch_file WHERE thread_id=?').get(travail.fil);
  assert.equal(persiste.parent_thread_id,n1.id);
  ancien.r.running.clear(); db.raw.close();
  structure();
  assert.equal(db.coordinatorThread(projet.id).id,pilote.id);
  assert.equal(db.coordinatorThread(sous.id).id,piloteSous.id);
  assert.equal(db.piloteDuFil(db.getThread(travail.fil)),pilote.id);
  assert.equal(db.getThread(travail.fil).parent_thread_id,n1.id);
  assert.equal(db.getThread(travailSous.fil).parent_thread_id,n1.id);
  assert.equal(db.piloteDuFil(db.getThread(travailSous.fil)),piloteSous.id);
  const departs=[],retours=[],repris=runner(departs,retours);
  for(const f of repris.passages) f();
  await pause(100);
  assert.deepEqual(departs,[travail.fil,travailSous.fil]);
  assert.equal(db.raw.prepare('SELECT count(*) n FROM orch_file').get().n,0);
  for(const f of repris.passages) f(); await pause(50);
  assert.deepEqual(departs,[travail.fil,travailSous.fil]);
  assert.deepEqual(retours.map(r=>r.id).sort(),[n1.id,n1.id,pilote.id,piloteSous.id].sort());
  assert.ok(retours.every(r=>!r.texte.includes('Fil du sous-projet')));
  console.log('OK création, propriétaire, sous-projets, N-1/N-2, reprise SQLite unique et retours au parent/Pilote');
  // Un ancien coordinateur archivé ou privé ne doit jamais être rendu comme Pilote public actif.
  const ancienProjet = db.createProject({name:'Pilote archivé'});
  const vieux = db.coordinatorThread(ancienProjet.id);
  db.updateThread(vieux.id,{archive:true});
  const normal = db.createThread({project_id:ancienProjet.id});
  const publicActif = db.coordinatorThread(ancienProjet.id);
  assert.equal(publicActif.archive,0,'le projet doit retrouver un Pilote actif après archivage de l’ancien');
  assert.equal(db.piloteDuFil(normal),publicActif.id);
  assert.equal(db.getThread(vieux.id).archive,1,'la conversation archivée doit rester intacte');
  assert.equal(db.coordinatorThread(ancienProjet.id).id,publicActif.id);
  const priveProjet = db.createProject({name:'Pilote privé historique'});
  const ancienPrive = db.coordinatorThread(priveProjet.id);
  db.updateThread(ancienPrive.id,{incognito:true});
  const publicSuivant = db.coordinatorThread(priveProjet.id);
  assert.equal(publicSuivant.incognito,0);
  assert.notEqual(publicSuivant.id,ancienPrive.id);
  assert.equal(db.getThread(ancienPrive.id).incognito,1);
  assert.equal(db.raw.prepare("SELECT count(*) n FROM threads WHERE project_id=? AND kind='coordinateur' AND archive=0 AND incognito=0").get(priveProjet.id).n,1);
  console.log('OK Pilote public actif canonique, ancien archivé/privé conservé et création idempotente');
} finally {
  try {db?.raw.close();}catch{}
  if(dirname(resolve(dir))!==resolve(tmpdir()) || !basename(dir).startsWith('jacquard-hierarchie-')) throw new Error('Dossier du banc refusé');
  rmSync(dir,{recursive:true,force:true});
}
