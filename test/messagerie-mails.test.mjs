// Messagerie unifiée v2 (06/12) : entités HTML des mails décodées en texte, mails automatiques jamais « à répondre ».
// Usage : node --test test/messagerie-mails.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBoite } from '../server/messages-boite.mjs';
import { decoderEntites, expediteurAutomatique } from '../server/messages-modele.mjs';

test('decoderEntites : nommées, accents, numériques ; inconnues et invalides gardées', () => {
  assert.equal(decoderEntites('instantan&eacute; r&eacute;alisation &Eacute;t&eacute; &agrave; &ccedil;a &ocirc; &euml;'), 'instantané réalisation Été à ça ô ë');
  assert.equal(decoderEntites('&#233;t&#xE9; &rsquo;&hellip; &nbsp;'), 'été ’…  ');
  assert.equal(decoderEntites('&amp;lt;script&amp;gt;'), '&lt;script&gt;', 'un seul décodage');
  assert.equal(decoderEntites('&inconnu; &#0; &#x202E;'), '&inconnu; &#0; &#x202E;');
});

test('expediteurAutomatique : noreply, alertes emploi, banques ; pas une personne ; pas hors mail', () => {
  assert.ok(expediteurAutomatique({ reseau: 'gmail', de_id: 'no-reply@service-exemple.fr' }));
  assert.ok(expediteurAutomatique({ reseau: 'gmail', de_id: 'ne-pas-repondre@banque-exemple.fr' }));
  assert.ok(expediteurAutomatique({ reseau: 'gmail', de_nom: 'Indeed', de_id: 'jobs@indeed.com' }));
  assert.ok(expediteurAutomatique({ reseau: 'outlook', de_nom: 'Newsletter du club' }));
  assert.ok(!expediteurAutomatique({ reseau: 'gmail', de_nom: 'Claire', de_id: 'claire.rh@entreprise.fr' }));
  assert.ok(!expediteurAutomatique({ reseau: 'whatsapp', de_nom: 'Banque', de_id: 'no-reply' }));
});

test('boîte : extraits et textes Gmail décodés (affichés en texte), mails automatiques sans « à répondre »', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-mails-'));
  const bx = creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') });
  try {
    bx.ajouter([
      { reseau: 'gmail', compte: 'perso', conversation: 'f1', conversation_titre: 'Votre r&eacute;servation', id: 'm1', de: { nom: 'Service', id: 'no-reply@exemple.fr' }, date: '2026-12-06T10:00:00Z', texte: 'Confirmation instantan&eacute;e de votre r&eacute;alisation <b>' },
      { reseau: 'gmail', compte: 'perso', conversation: 'f2', conversation_titre: 'Entretien', id: 'm2', de: { nom: 'Claire', id: 'claire@entreprise.fr' }, date: '2026-12-06T11:00:00Z', texte: 'Disponible mardi ?' },
      { reseau: 'whatsapp', compte: 'perso', conversation: 'w', de: { nom: 'Paul' }, date: '2026-12-06T12:00:00Z', texte: 'Tom &amp; Léa viennent' },
    ], { origine: 'test', nom: 't' });
    const l = bx.lister({});
    const auto = l.find(c => c.titre === 'Votre réservation');
    assert.ok(auto, 'titre décodé');
    assert.match(auto.extrait, /instantanée de votre réalisation <b>/);
    assert.equal(auto.a_repondre, false); assert.equal(auto.automatique, true);
    assert.equal(l.find(c => c.titre === 'Entretien').a_repondre, true);
    assert.equal(l.find(c => c.reseau === 'whatsapp').extrait, 'Tom &amp; Léa viennent', 'hors mail : texte gardé tel quel');
    assert.equal(bx.totaux().a_repondre, 2, 'Entretien + WhatsApp, pas le mail automatique');
    const conv = bx.conversation(auto.conv);
    assert.equal(conv.messages[0].texte, 'Confirmation instantanée de votre réalisation <b>');
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});
