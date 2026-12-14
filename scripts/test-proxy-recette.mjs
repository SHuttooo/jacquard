import assert from 'node:assert/strict';
import net from 'node:net';
import {PassThrough} from 'node:stream';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {creerProxyFournisseur} from './proxy-fournisseur-recette.mjs';
assert.notEqual(process.platform,'win32','Banc Unix du superviseur NAS');
const d=mkdtempSync(join(tmpdir(),'proxy-recette-'));
let connexions=0;
const connecter=()=>{connexions++;const flux=new PassThrough();queueMicrotask(()=>flux.emit('connect'));return flux;};
const socket=join(d,'proxy.sock');
const proxy=await creerProxyFournisseur(socket,{resoudre:async()=>[{address:'203.0.113.10'}],connecter});
const demander=(chemin,texte)=>new Promise((ok,ko)=>{const c=net.connect(chemin);c.once('connect',()=>c.write(texte+'\n'));c.once('data',b=>{ok(String(b));c.destroy();});c.on('error',ko);});
try {
 assert.equal(await demander(socket,'CONNECT example.org:443'),'REFUS\n');
 assert.equal(await demander(socket,'CONNECT api.openai.com:80'),'REFUS\n');
 for(let i=0;i<16;i++)assert.equal(await demander(socket,'CONNECT api.openai.com:443'),'OK\n');
 assert.equal(await demander(socket,'CONNECT api.openai.com:443'),'REFUS\n');
 assert.equal(connexions,16,'Seize connexions maximum, aucun coût modèle');
 const prive=join(d,'prive.sock');
 const p=await creerProxyFournisseur(prive,{resoudre:async()=>[{address:'127.0.0.1'}],connecter});
 try{assert.equal(await demander(prive,'CONNECT chatgpt.com:443'),'REFUS\n');assert.equal(connexions,16);}finally{p.fermer();}
 await assert.rejects(()=>creerProxyFournisseur(join(d,'invalide.sock'),{maximumConnexions:17}),/Budget/);
 console.log('Proxy : hôtes/ports hors liste refusés, IP privée refusée, 16 connexions bornées et 17e refusée. Aucun fournisseur, compte ou turn/start.');
} finally {proxy.fermer();rmSync(d,{recursive:true,force:true});}
