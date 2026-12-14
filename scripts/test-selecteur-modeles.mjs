import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../web/app.js',import.meta.url),'utf8');
const code = source.slice(source.indexOf('const NOMS_CLAUDE'),source.indexOf('// Jacquard (patron)',source.indexOf('function pickModel(')));
const providers = [
  {id:'claude',ok:true,models:['opus','sonnet','haiku','fable','nouveau'], noms:{opus:'Opus récent', nouveau:'Nouveau modèle'}, familles:{sonnet:{nom:'Sonnet récent'}}},
  {id:'codex',ok:true,models:['actuel'],noms:{actuel:'Modèle actuel'}, modele_defaut:'ancien',machine:'NAS',version_cli:'0.172.0',cli_obsolete:true,derniere_version_cli:'0.177.4'}
];
const S = {sel:'claude:opus', providers};
let html, bouton, temps=100000;
const appels = [];
const pop = {querySelector:()=>bouton};
const page = vm.createContext({ S, Date:{now:()=>temps}, estPatron:()=>false, esc:String,
  $:s=>s==='#popover'?pop:bouton, $$:()=>[], popover:(_,texte)=>{ html=texte; bouton={isConnected:true}; },
  LS:{set(){}}, renderComposer(){}, api:async(url,opts)=>{appels.push([url,opts?.method]);return {fournisseurs:providers};} });
vm.runInContext(code,page);
const attendre = () => new Promise(ok=>setImmediate(ok));
page.pickModel();
await attendre();
assert.deepEqual(appels,[['/api/providers/rafraichir','POST']],'État inconnu ou ancien relu à l’ouverture');
for (const texte of ['Opus récent','Sonnet récent','Nouveau modèle','claude:haiku','claude:fable','Actualiser']) assert.ok(html.includes(texte),texte);
page.pickModel(false,'chatgpt');
assert.equal(appels.length,1,'État frais conservé');
assert.match(html,/CLI Codex 0.172.0 sur le NAS.*mise à jour disponible.*0.177.4/);
assert.match(html,/Modèle actuel/);
assert.doesNotMatch(html,/codex:ancien/,'Un modèle absent du catalogue ne revient pas via le défaut');
bouton.onclick({stopPropagation(){}});
await attendre();
assert.equal(appels.length,2,'Actualisation manuelle');
temps+=60001;
page.pickModel();
await attendre();
assert.equal(appels.length,3,'Relu après 60 s');
console.log('Sélecteur, versions, alias et fraîcheur OK');
