import assert from 'node:assert/strict';
import { requeteWorker } from './worker-codex-nas.mjs';
import { createPreuve, SYSTEME_PREUVE } from '../server/preuve.mjs';
import { createCodexCli } from '../server/providers/codex-cli.mjs';

const requete = { id: 2, method: 'turn/start', params: { threadId: 'test', input: [{type:'text', text:'Test'}], effort:'low' } };
const etat = { verification: true, fournisseur: true, filOuvert: true, serveurs: [] };
for (const options of [{verification:false}, {serveurs:['jacquard']}, {fournisseur:false}, {filOuvert:false}, {tourLance:true}]) {
  assert.throws(() => requeteWorker(requete, {...etat,...options}), /refusée/);
}
assert.equal(requeteWorker(requete, etat).method,'turn/start');
assert.throws(() => requeteWorker(requete, etat), /refusée/);
assert.throws(() => requeteWorker({id:1,method:'thread/start',params:{sandbox:'workspace-write'}},{}));
console.log('Worker : contrôle unique, sans MCP, sans écriture, refus sans proxy et sans fil.');

const options = { commande:process.execPath, type:'codex-cli', id:'codex', verification_nas:true };
const agent = {verificationNas:true, sandbox:'read-only'};
const appeler = async (p, a) => { for await (const _ of p.chat({prompt:'Test',agent:a})) assert.fail(); };
const eteint = createCodexCli(options, {routeNas:()=>false});
await assert.rejects(appeler(eteint,agent), /Contrôle NAS/);
if (process.platform === 'linux' && !process.env.JACQUARD_TEST_DIR) {
  process.env.CODEX_HOME='/home/node/.codex';
  const p = createCodexCli(options, {routeNas:()=>true, etatBac:async(_,nas)=>({ok:nas}), etatConnexion:async()=>({out:'Logged in'})});
  assert.equal((await p.status()).capacites.verificationNas,true);
  for (const ajout of [{code:true},{chantierFil:true},{mcpConfig:{}},{sandbox:'workspace-write'},{relaisMcp:{}}]) {
    await assert.rejects(appeler(p,{...agent,...ajout}), /Contrôle NAS/);
  }
  console.log('NAS : les demandes de capacités supplémentaires sont refusées avant le lancement.');
}
let appels=0;
const provider = { ...options, status: async()=>({ok:true,capacites:{natif:{ok:false},verificationNas:true}}),
  async *chat(req) {
    appels++;
    assert.deepEqual(req.agent,{...agent,effort:'low'});
    assert.equal(req.systemPrompt,SYSTEME_PREUVE);
    yield {type:'text',text:'NON VÉRIFIÉ\nManque : fichier absent'};
  }
};
const preuve=createPreuve({db:{getProject:()=>({}),addRun(){}},getProviders:()=>({byId:{codex:provider}}),resolveChain:()=>[{provider,model:'temoin'}]});
const v=await preuve.verifier({thread:{id:'f',project_id:'p'},modeles:['codex:temoin'],preuves:'absent'});
assert.equal(v.verifie,false);
assert.equal(appels,1);
console.log('Vérification simulée distincte du bac natif, verdict négatif conservé.');
