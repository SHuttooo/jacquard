import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createEtapes } from '../server/etapes-tour.mjs';
import { createReprisesRedemarrage } from '../server/reprise-redemarrage.mjs';
import { routesAgents } from '../server/routes-agents.mjs';
import { sansEffet } from '../server/fiabilite.mjs';

function dossier(t) {
  const dir = mkdtempSync(join(tmpdir(),'reprise-actions-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function journal(t,dir=dossier(t)) {
  const j = createEtapes({dir});
  t.after(()=>j.fermer());
  return j;
}

test('Deux appels du même outil ne se prêtent pas leurs résultats après une coupure', t=>{
  const dir = dossier(t), j=journal(t,dir);
  for (const nom of ['A','B']) j.avant({tour:1,id:nom,outil:'mcp__jacquard__creer_tache',entree:{nom}});
  const id=j.avant({tour:1,source:'route',outil:'creer_tache',entree:{nom:'B',_thread:'fil'}});
  j.apres({tour:1,id,ok:true,resultat:'preuve B'});
  j.fermer();
  const relu=journal(t,dir);
  assert.deepEqual(relu.etapesDe([1]).filter(x=>x.source==='flux').map(x=>x.etat),['inconnu','ok']);
  assert.equal(relu.resumeReprise([1]).split('preuve B').length,2);
});

test('Le résumé conserve les actions hors flux et les résultats antérieurs',t=>{
  const j=journal(t);
  const id=j.avant({tour:1,source:'route',outil:'creer_tache',entree:{nom:'A'}});
  j.apres({tour:1,id,ok:true,resultat:'preuve A'});
  j.avant({tour:2,id:'lecture',outil:'Read'});
  assert.match(j.resumeReprise([1,2]),/preuve A/);
});

test('Un identifiant réutilisé après succès ne valide pas le deuxième appel',t=>{
  const j=journal(t);
  j.avant({tour:1,id:'x',outil:'Write'});
  j.apres({tour:1,id:'x',ok:true});
  j.avant({tour:1,id:'x',outil:'Write'});
  assert.deepEqual(j.etapesDe([1]).map(e=>e.etat),['ok','inconnu']);
});

async function demander(runner) {
  return routesAgents({TOKEN:'test', readBody:async()=>({_thread:'fil',_project:'projet',nom:'A'}),
    ownerOf:()=> 'proprio',runner:{logActivity(){},...runner},json:(_,status,data)=>({status,data})},
    {headers:{'x-jacquard-token':'test'}},{end(){}},{p:'/api/agent/creer_tache'});
}

test('Répéter une demande au résultat inconnu ne vaut jamais confirmation',async()=>{
  let executions=0;
  for (const premiere of [true,false,false]) {
    const r=await demander({dejaFaitAvantCoupure:()=>({tour:3,etat:'inconnu',premiere}),
      etapeRoute(){executions++;throw Error('rejeu');}});
    assert.equal(r.status,409);
    assert.equal(r.data.deja_fait,'inconnu');
  }
  assert.equal(executions,0);
});

test('Journal non inscriptible, aucune action ne démarre',async t=>{
  const j=journal(t);
  mkdirSync(j.fichier);
  const r=await demander({etapeRoute(){j.avant({tour:1,source:'route',outil:'creer_tache'});throw Error('action démarrée');}});
  assert.equal(r.status,503);
  assert.equal(j.etapesDe([1]).length,0);
});

test('Un compteur de reprises corrompu ne remet pas les tentatives à zéro',t=>{
  const r=createReprisesRedemarrage({dir:dossier(t)});
  for(const s of ['{','[]','null','{"fil:1":{"n":-1,"le":"2026-12-12"}}','{"fil:1":{"n":1,"le":"?"}}']){
    writeFileSync(r.fichier,s);
    assert.equal(r.autoriser('fil',1).ok,false);
    assert.equal(readFileSync(r.fichier,'utf8'),s);
  }
});

test('Un nom qui commence par Read ne suffit pas à autoriser un nouvel essai',()=>{
  assert.equal(sansEffet([{name:'ReadAndWrite'}]),false);
  assert.equal(sansEffet([{name:'Read'}]),true);
});
