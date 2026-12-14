import assert from 'node:assert/strict';
import { lireVerdict } from '../server/preuve.mjs';

for (const texte of ['PAS VÉRIFIÉ', 'Non, rien de vérifié', 'VÉRIFIÉ ?', 'VÉRIFIÉ\nManque : test non lancé',
  'VÉRIFIÉ\nManque : rien\nNon', 'NON VÉRIFIÉ', 'VÉRIFIÉ\nManque :', 'VÉRIFIÉ\nManque : rien mais erreur',
  '{"verifie":true,"manque":"reste à tester"}', '{"verifie":true,"manque":false}',
  '{"verifie":false,"verifie":true}', 'PAS {"verifie":true}', '{"verifie":true,"erreur":"x"}']) {
  assert.notEqual(lireVerdict(texte)?.verifie, true, texte);
}
assert.equal(lireVerdict('PAS VÉRIFIÉ').verifie, false);
assert.equal(lireVerdict('VÉRIFIÉ ?'), null);
for (const t of ['VÉRIFIÉ', '**VÉRIFIÉ**\r\nManque : rien.', '{"verifie":true,"manque":""}']) {
  assert.equal(lireVerdict(t)?.verifie, true);
}
import { verdictTache } from '../server/runner.mjs';
import { conversationCodexNas } from '../server/providers/codex-cli.mjs';
const bon = { complet: true, manque: [], preuves: 'Git vérifié', regles_respectees: true };
assert.deepEqual(verdictTache(null, JSON.stringify(bon)), bon);
assert.deepEqual(verdictTache({ ...bon, _quota: true, a_la_porte: true }), bon);
for (const diff of [{preuves:''}, {regles_respectees:false}, {manque:['absent']}, {livrable_principal_verifie:false}]) {
  assert.equal(verdictTache({ ...bon, ...diff }), null);
}
assert.equal(verdictTache(null, 'non ' + JSON.stringify(bon)), null);
assert.equal(verdictTache(null, '{"complet":false,' + JSON.stringify(bon).slice(1)), null);
const tache = { code:true, tacheMcp:true, mcpConfig:{mcpServers:{jacquard:{}}} };
assert.equal(conversationCodexNas(tache,'test'), true);
for (const diff of [{chantierFil:true}, {jsonSchema:{}}, {mcpConfig:null}, {tacheMcp:false}]) {
  assert.equal(conversationCodexNas({...tache,...diff},'test'), false);
}
assert.equal(conversationCodexNas(tache,'test','session'),false);
console.log('Verdicts stricts et routage des tâches OK');
