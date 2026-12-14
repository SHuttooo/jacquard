import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {argumentsSandboxBanc} from '../server/providers/sandbox-banc-code.mjs';
import {argumentsCliBanc} from './prevol-parcours-code.mjs';
import {createCodexCli} from '../server/providers/codex-cli.mjs';
const keys=['JACQUARD_BANC_11','JACQUARD_TEST_DIR','JACQUARD_BANC_WINDOWS_SANDBOX'];
const avant=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
const dir=mkdtempSync(join(tmpdir(),'sandbox-banc-test-'));
const mxc=['-c','windows.sandbox="mxc"'];
try{
 for(const env of [{},{JACQUARD_BANC_WINDOWS_SANDBOX:'mxc'},{JACQUARD_BANC_11:'1',JACQUARD_BANC_WINDOWS_SANDBOX:'mxc'},{JACQUARD_TEST_DIR:dir,JACQUARD_BANC_WINDOWS_SANDBOX:'invalide'}])assert.deepEqual(argumentsSandboxBanc({env,plateforme:'win32'}),[]);
 const env={JACQUARD_BANC_11:'1',JACQUARD_TEST_DIR:dir,JACQUARD_BANC_WINDOWS_SANDBOX:'mxc'};
 assert.deepEqual(argumentsSandboxBanc({env,plateforme:'win32'}),mxc);
 assert.throws(()=>argumentsSandboxBanc({env,plateforme:'linux'}),/uniquement/);
 assert.throws(()=>argumentsSandboxBanc({env:{...env,JACQUARD_BANC_WINDOWS_SANDBOX:'disabled'},plateforme:'win32'}),/uniquement/);
 for(const k of keys)delete process.env[k];
 let captures=[];
 const fournisseur=createCodexCli({id:'codex',nom:'Synthétique'},{tourServeur:async function*(o){captures.push(o);yield{type:'done',usage:{}}}});
 async function capturer(){for await(const e of fournisseur._chat({b:process.execPath,cwd:dir,compte:dir,prompt:'aucune génération',model:'gpt-6.2-sol',agent:{sandbox:'workspace-write',effort:'medium'}}))assert.equal(e.type,'done');return captures.at(-1)}
 const a=await capturer();const cliAvant=argumentsCliBanc({modele:'gpt-6.2-sol',effort:'medium',cwd:dir});
 assert.deepEqual(a.args,['app-server','--listen','stdio://','-c','analytics.enabled=false','-c','sandbox_workspace_write.network_access=false']);
 assert(!cliAvant.some(x=>x.startsWith('windows.')));
 if(process.platform==='win32'){
  Object.assign(process.env,env);const b=await capturer();const cliApres=argumentsCliBanc({modele:'gpt-6.2-sol',effort:'medium',cwd:dir});
  assert.deepEqual(b.args,[...a.args.slice(0,3),...mxc,...a.args.slice(3)]);
  assert.deepEqual(cliApres,[...cliAvant.slice(0,2),...mxc,...cliAvant.slice(2)]);
  assert.equal(b.sandbox,a.sandbox);assert.equal(b.effort,a.effort);assert.equal(b.model,a.model);assert.deepEqual(b.input,a.input);
 }
 console.log('Sandbox banc : sélection MXC confinée au test, paramètres hors banc identiques, modèle/effort/prompt inchangés. Aucun modèle lancé.');
}finally{for(const k of keys)if(avant[k]===undefined)delete process.env[k];else process.env[k]=avant[k];rmSync(dir,{recursive:true,force:true})}
