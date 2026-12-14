import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../web/panneau-droit.js', import.meta.url), 'utf8')
  .replace(/import .* from '\/en-cours.js';/, 'const enCours = () => null, chargerEnCours = async () => {};')
  .replace(/from '\/(.+?).js';/g, (_, nom) => "from '" + new URL('../web/' + nom + '.js', import.meta.url).href + "';");
const P = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const zone = () => ({ innerHTML: '', dataset: {}, querySelectorAll: () => [], querySelector: () => null });
const zones = Object.fromEntries(['right-body', 'pd-atoi-z', 'pd-flux-z', 'pd-liv-z'].map(k => [k, zone()]));
let clic, destination;
globalThis.document = { addEventListener(n, fn) { if (n === 'click') clic = fn; }, getElementById: k => zones[k],
  querySelectorAll: () => [], querySelector: () => null };
const ids = ['actif', 'question', 'carte', 'accord', 'envoi', 'permission', 'repos'];
const S = { pid: 'p', thread: { id: 'repos' }, proj: { project: { id: 'p' }, fils: [
  ...ids.map(id => ({ id, title: 'Fil ' + id, project_id: 'p' })), { id: 'autre', project_id: 'q' }] },
  permissions: [{ thread_id: 'permission' }],
  envois: [{ thread_id: 'envoi', statut: 'en_attente' }, { thread_id: 'repos', statut: 'refuse' }],
  demandes: ['question', 'carte', 'accord', 'accord'].map(thread_id => ({ thread_id, statut: 'ouverte', owner: 'proprio' })) };
const minuterie = globalThis.setInterval;
globalThis.setInterval = () => {};
P.installerPanneau({ S, esc: String, go: d => { destination = d; }, demandesHtml: () => 'Q393', compteAttente: () => 1, tachesHtml: () => '',
  contexteEtatsFils: () => ({ orch: new Map(), busy: new Set(['actif', 'accord']), attente: new Set(S.demandes.map(d => d.thread_id)) }) });
globalThis.setInterval = minuterie;
P.rendreFlux();
const html = Object.values(zones).map(z => z.innerHTML).join('');
assert.doesNotMatch(html, /Q393|p:autre|q:autre/);
assert.match(html, /En cours.*Fil actif.*T.attend.*Fil question.*Fil carte.*Fil accord.*Fil envoi.*Fil permission.*Inactifs.*Fil repos/s);
for (const id of ids) assert.equal(html.split('data-thread-go="p:' + id + '"').length, 2);
clic({ preventDefault() {}, target: { closest: s => s === '#right [data-thread-go]' ? { dataset: { threadGo: 'p:question' } } : null } });
assert.deepEqual(destination, { pid: 'p', tid: 'question' });
console.log('Une ligne cliquable par fil du projet, aucune carte, attente prioritaire.');
