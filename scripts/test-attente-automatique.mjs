import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { openDb } from '../server/db.mjs';
import { createFileMessages } from '../server/file-messages.mjs';

const db = openDb(':memory:');
const thread = db.createThread({ project_id: 'jacquard', title: 'Fil destinataire' });
const origine = db.createThread({ project_id: 'jacquard', title: 'Fil d’origine' });
const events = [];
const file = createFileMessages({ db, emit: event => events.push(event) });
const { injection } = file.ouvrirCanal(thread, 'claude');
let recus = [];
injection.brancher({ surNouveau() {
  const nouveaux = injection.prendre({ urgent: true });
  recus.push(...nouveaux);
  injection.livre(nouveaux.map(x => x.id));
} });

const ids = [1, 2, 3].map(n => file.ajouter(thread, {
  texte: `↻ Suite du fil « Fil d’origine »\n\nContenu <${n}>`,
  sel: 'auto', author: `fil:${origine.id}`, envoi: 'apres',
}).id);
assert.equal(file.visibles(thread.id).length, 3);
assert.equal(recus.length, 0);
assert.equal(file.envoyerMaintenant(thread.id, ids[1]).code, 200);
assert.deepEqual(recus.map(x => [x.id, x.auteur]), [[ids[1], `fil:${origine.id}`]]);
assert.deepEqual(file.visibles(thread.id).map(x => x.id), [ids[0], ids[2]]);
assert.equal(events.filter(x => x.type === 'message_livre' && x.id === ids[1]).length, 1);
assert.equal(file.envoyerMaintenant(thread.id, ids[1]).code, 409);

const autre = db.createThread({ project_id: 'jacquard', title: 'Fil sans canal' });
const humain = file.ajouter(autre, { texte: 'Saisie', author: 'proprio' }).id;
const auto = file.ajouter(autre, { texte: 'Bilan automatique', author: 'jacquard', envoi: 'apres' }).id;
assert.equal(file.envoyerMaintenant(thread.id, auto).code, 404);
assert.equal(file.envoyerMaintenant(autre.id, humain).code, 404);
assert.equal(file.envoyerMaintenant(autre.id, auto).mode, 'file');
assert.equal(file.visibles(autre.id).find(x => x.id === auto).envoi, 'orienter');

const source = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const rendu = source.match(/^function attenteAutomatiqueHtml\([^]*?^}/m)?.[0];
assert.ok(rendu, 'Le rendu de la file automatique est disponible');
const html = runInNewContext(`${rendu}\nattenteAutomatiqueHtml(x)`, {
  x: file.visibles(thread.id)[0], ic: () => '↻',
  esc: x => String(x).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
});
assert.match(html, /<details[^>]*>\s*<summary[^>]*>[^]*Fil d’origine[^]*En attente[^]*<\/summary>/);
assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
assert.match(html, /Contenu &lt;1&gt;/);
assert.match(html, /data-attente-envoyer="\d+"[^>]*>Envoyer maintenant/);
console.log('OK — trois messages, détail replié et livraison unique pendant le tour');
