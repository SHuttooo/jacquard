import assert from 'node:assert/strict';
import { statutFinTour } from '../server/statut-tour.mjs';
import { etatFil } from '../web/fils-roles.js';
import { raisonsNonResolu } from '../server/cycle-fil.mjs';
import { brancherReactions } from '../server/reactions.mjs';
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';

const raw = new DatabaseSync(':memory:');
raw.exec("CREATE TABLE messages(id INTEGER PRIMARY KEY,thread_id,role,author,content,meta); CREATE TABLE tours(id INTEGER PRIMARY KEY,thread_id,etat)");
const bus = new EventEmitter();
brancherReactions({ db:{raw}, bus, emit() {} });
const erreurs = [];
for (const [content, meta, attendu, etat] of [
  ['⚠️ Erreur (ChatGPT / Codex) : refus', {}, 'echec', 'echec'],
  ['Bilan', { preuve: { impossible:true } }, 'pas_fini', 'a_relire'],
  ['Bilan', { preuve: { en_cours:true } }, 'pas_fini', 'a_relire'],
  ['⏹ Interrompu.', { interrompu:true }, 'interrompu', 'arrete'],
  ['Bilan', { preuve: { verifie:true } }, 'termine', 'fini'],
]) {
  const statut = statutFinTour({content,meta:JSON.stringify(meta)});
  const n = {etat:etat === 'a_relire' ? 'fini' : etat, fin:attendu, resolu_le:'ancien'};
  const direct = {id:'f',fin_tour:statut.statut,resolu_le:'ancien'};
  assert.equal(etatFil(direct), etat, 'fil hors pilote ou ancien');
  assert.equal(etatFil(direct, {busy:new Set(['f'])}), 'en_cours');
  const vue = etatFil({id:'f'}, {orch:new Map([['f',n]])});
  raw.exec("DELETE FROM messages; DELETE FROM tours; INSERT INTO messages VALUES(1,'f','user','proprio','essai','{}'); INSERT INTO tours VALUES(1,'f','fini')");
  const busy = busy => bus.emit('ev',{type:'busy',thread_id:'f',busy});
  busy(true); await pause(20);
  raw.prepare("INSERT INTO messages VALUES(2,'f','assistant','codex',?,?)").run(content,JSON.stringify(meta));
  busy(false);
  const fait = raw.prepare('SELECT meta FROM messages WHERE id=1').get().meta.includes('✅');
  if (statut.statut!==attendu || vue!==etat || fait!==(attendu==='termine') || !raisonsNonResolu({statut}).length !== (attendu==='termine')) erreurs.push({attendu,vue,fait,statut:statut.statut});
}
raw.close();
assert.deepEqual(erreurs,[]);
console.log('5/5 — statut, résolution automatique, barre des fils et accusé de réception');
import { createPreuve } from '../server/preuve.mjs';
let appels = 0;
const provider = {
  id:'codex', type:'codex-cli',
  async status() { return {ok:true, capacites:{natif:{ok:false},conversation:{ok:true}}}; },
  async *chat() { appels++; yield {type:'text',text:'inattendu'}; }
};
const controle = createPreuve({
  db:{getProject:()=>({}),addRun(){}}, getProviders:()=>({byId:{codex:provider}}),
  resolveChain:()=>[{provider,model:'temoin'}]
});
const verdict = await controle.verifier({ thread:{id:'f',project_id:'p'}, modeles:['codex:temoin'], reponse:'Bilan',preuves:'test' });
assert.equal(appels,0);
assert.match(verdict.indisponible[0].raison,/contrôle indépendant/);
console.log('Contrôle sans capacité native : aucun appel, indisponibilité explicite');
