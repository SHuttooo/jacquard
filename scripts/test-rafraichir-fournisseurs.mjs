// Exécuter les branches HTTP et le cache réels du serveur avec un fournisseur en mémoire.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../server/index.mjs',import.meta.url),'utf8');
const cache = source.slice(source.indexOf('const etatsFournisseurs'),source.indexOf('const arrondiPct'));
const routes = source.slice(source.indexOf("    if (p === '/api/providers/pause'"),source.indexOf("    if (p === '/api/regles')"));
let numero=0, options, maintenant=0;
const f = {id:'faux', async status(o){ options=o; return {ok:true,models:[++numero]}; }};
const demander = vm.runInNewContext(cache + `
  (async (method='GET', p='/api/providers')=>{
    const req={method}, res={}, principal=true;
    ${routes}
  })`,{setTimeout, Date:{now:()=>maintenant}, q:()=>null, getProviders:()=>({list:[f],configures:{},pauses:{}}), json:(_,code,r)=>r.fournisseurs[0]});
const post = () => demander('POST','/api/providers/rafraichir');
assert.equal((await demander()).models[0],1);
assert.equal((await demander()).models[0],1,'Le GET utilise le cache');
assert.equal(await demander('GET','/api/providers/rafraichir'),undefined,'Aucune invalidation par GET');
assert.equal((await post())?.models[0],2,'Le POST relit les états');
assert.equal(options.rafraichir,true,'Le cache interne est également contourné');
assert.equal(options.autostart,false);
assert.equal((await demander()).models[0],2);
assert.equal((await post()).models[0],2,'Deux POST rapprochés ne relancent pas les CLI');
maintenant += 10000;
let terminer, appels=0;
f.status = () => new Promise(ok=>{appels++; terminer=ok;});
const rafale = Promise.all([post(),post(),post()]);
await new Promise(ok=>setImmediate(ok));
assert.equal(appels,1,'Une seule sonde pour les POST concurrents');
assert.equal((await demander()).models[0],2,'Le GET conserve le dernier résultat pendant la sonde');
terminer({models:['nouveau']});
assert.deepEqual((await rafale).map(r=>r.models[0]),['nouveau','nouveau','nouveau']);
assert.equal((await demander()).models[0],'nouveau');
console.log('Route POST, caches, concurrence OK');
