import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

let appels = 0, frame, echelle;
const zone = { isConnected: true, textContent: '', getBoundingClientRect: () => ({x:0,y:40,width:400,height:300}),
  append(b) { this.bouton = b; } };
const terminalLocal = {
  async afficher() {
    appels++;
    if (appels === 1) throw Error('Error invoking remote method');
    if (appels === 2) return {ok:false,raison:'trop-petit'};
    return {ok:true};
  },
  async masquer() {},
};
const page = vm.createContext({
  document: { documentElement:{dataset:{}}, querySelector:()=>null, createElement:()=>({}), addEventListener() {} },
  window: {jacquardDesktop:{terminalLocal},devicePixelRatio:1,matchMedia:()=>({addEventListener:(_,f)=>{ echelle=f; }})},
  MutationObserver: class { observe() {} }, setInterval() {}, addEventListener() {},
  requestAnimationFrame: f=>{ frame=f; }, cancelAnimationFrame() {}, zone,
});
vm.runInContext(readFileSync(new URL('../web/terminal-fil.js',import.meta.url),'utf8').replaceAll('export ','') + `
  installerTerminalFil({bureau:()=>true,threadId:()=>null});
  panneau={querySelector:()=>zone}; ouvert=true; onglet='shell'; courant='A'; placerShell();
`, page);
await frame();
assert.doesNotMatch(zone.textContent,/Error invoking/, 'Aucune exception brute dans la page');
assert.equal(zone.bouton.textContent,'Réessayer');
zone.bouton.onclick();
await frame();
assert.match(zone.textContent,/Agrandis le panneau/, 'Échec à taille identique réessayé');
page.placerShell(); await frame();
page.placerShell(); await frame();
assert.equal(appels,3,'Seul un succès mémorise le rectangle');
echelle(); await frame();
assert.equal(appels,4,'Changement de résolution à rectangle inchangé');
console.log('Placement page, message, reprise et échelle OK');
