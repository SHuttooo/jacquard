// Mains libres du bot (web/mains-libres.js) : envoi après silence, « stop », accords jamais envoyés seuls. Pur.
import test from 'node:test';
import assert from 'node:assert/strict';
import { doitEnvoyer, decisionMainsLibres, demandeStop, sansStop, ressembleAccord } from '../web/mains-libres.js';

test('envoi après le silence réglé, seulement si on a parlé', () => {
  assert.equal(doitEnvoyer({ silenceEch: 16000 * 1.4, silenceS: 1.5, aParle: true }), false);
  assert.equal(doitEnvoyer({ silenceEch: 16000 * 1.5, silenceS: 1.5, aParle: true }), true);
  assert.equal(doitEnvoyer({ silenceEch: 16000 * 9, aParle: false }), false, 'rien dit : on attend');
  assert.equal(doitEnvoyer({ silenceEch: 16000 * 9, aParle: true, dejaEnvoye: true }), false);
  assert.equal(doitEnvoyer({ silenceEch: 16000 * 0.6, silenceS: 0.1, aParle: true }), true, 'plancher 0,6 s');
});

test('« stop » coupe ; le texte avant reste, non envoyé', () => {
  assert.ok(demandeStop('Stop.')); assert.ok(demandeStop('coupe le micro'));
  assert.equal(demandeStop('stop les notifications de Discord'), false);
  assert.deepEqual(decisionMainsLibres('Stop'), { action: 'couper', texte: '' });
  assert.deepEqual(decisionMainsLibres('Rappelle-moi le rendez-vous. Stop.'), { action: 'couper', texte: 'Rappelle-moi le rendez-vous.' });
  assert.equal(sansStop('Bonjour. Coupe le micro'), 'Bonjour.');
});

test('les accords ne partent jamais seuls', () => {
  for (const s of ['ok Q12', 'Envoie E7', 'ok next', 'je valide', "d'accord q 3"]) { assert.ok(ressembleAccord(s), s); assert.equal(decisionMainsLibres(s).action, 'garder'); }
  assert.equal(decisionMainsLibres('Où en est le chantier du terminal ?').action, 'envoyer');
  assert.equal(decisionMainsLibres('  ').action, 'rien');
});
