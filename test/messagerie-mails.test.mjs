// Messagerie unifiée v2 (06/12) : entités HTML des mails décodées en texte, mails automatiques jamais « à répondre ».
// Usage : node --test test/messagerie-mails.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBoite } from '../server/messages-boite.mjs';
import { decoderEntites, expediteurAutomatique, enTetesAutomatiques } from '../server/messages-modele.mjs';
import { synchroniserGmail } from '../server/messages-connecteurs.mjs';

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

test('enTetesAutomatiques : List-Unsubscribe, List-Id, Auto-Submitted, Precedence ; rien pour un mail humain', () => {
  assert.equal(enTetesAutomatiques({ list_unsubscribe: '<mailto:desabo@appli.fr>' }), 'list-unsubscribe');
  assert.equal(enTetesAutomatiques({ list_id: 'rappels.appli.fr' }), 'list-id');
  assert.equal(enTetesAutomatiques({ auto_submitted: 'auto-generated' }), 'auto-submitted: auto-generated');
  assert.equal(enTetesAutomatiques({ auto_submitted: 'no' }), '');
  assert.equal(enTetesAutomatiques({ precedence: 'Bulk' }), 'precedence: bulk');
  assert.equal(enTetesAutomatiques({ precedence: 'first-class' }), '');
  assert.equal(enTetesAutomatiques({}), ''); assert.equal(enTetesAutomatiques(null), '');
  assert.ok(expediteurAutomatique({ reseau: 'gmail', de_nom: 'Ma Conduite', de_id: 'rappel@conduite.fr', meta: JSON.stringify({ auto: 'list-unsubscribe' }) }));
  assert.ok(!expediteurAutomatique({ reseau: 'gmail', de_nom: 'Ma Conduite', de_id: 'planning@conduite.fr', meta: '{}' }));
});

test('synchro Gmail : « Ton prochain cours approche ! » (List-Unsubscribe) jamais « à répondre », y compris déjà rangé', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-mails-'));
  const bx = creerBoite({ archive: join(dir, 'a'), index: join(dir, 'i.db'), cles: join(dir, 'c') });
  const mails = {
    r1: { id: 'r1', fil: 't1', de: 'Ma Conduite <planning@conduite-exemple.fr>', a: 'moi@exemple.org', objet: 'Ton prochain cours approche !', date: '2026-12-06T09:00:00Z', extrait: 'Ton cours est demain à 10 h', libelles: ['INBOX'], entetes_auto: { list_unsubscribe: '<https://conduite-exemple.fr/desabo>' } },
    r0: { id: 'r0', fil: 't0', de: 'Ma Conduite <planning@conduite-exemple.fr>', a: 'moi@exemple.org', objet: 'Ton cours de demain', date: '2026-12-05T09:00:00Z', extrait: 'Rappel', libelles: ['INBOX'], entetes_auto: { list_id: 'rappels.conduite-exemple.fr' } },
    h1: { id: 'h1', fil: 't2', de: 'Claire <claire@entreprise.fr>', a: 'moi@exemple.org', objet: 'Entretien', date: '2026-12-06T10:00:00Z', extrait: 'Disponible mardi ?', libelles: ['INBOX'], entetes_auto: {} },
  };
  const gmail = { existe: () => true, liste: () => [{ id: 'perso', nom: 'Perso' }], etat: () => ({ comptes: [] }),
    chercher: async () => Object.values(mails), lire: async (c, id) => ({ ...mails[id], texte: mails[id].extrait }) };
  try {
    // r0 déjà rangé AVANT la détection par en-têtes (ancienne synchro) : « à répondre » à tort.
    bx.ajouter([{ reseau: 'gmail', compte: 'perso', conversation: 't0', conversation_titre: 'Ton cours de demain', id: 'r0', de: { nom: 'Ma Conduite', id: 'planning@conduite-exemple.fr' }, date: '2026-12-05T09:00:00Z', texte: 'Rappel' }], { origine: 'test' });
    assert.equal(bx.lister({}).find(c => c.titre === 'Ton cours de demain').a_repondre, true, 'avant : à tort');
    const r = await synchroniserGmail(bx, gmail, 'perso', {});
    assert.equal(r.reclasses, 1);
    const l = bx.lister({});
    const cours = l.find(c => c.titre === 'Ton prochain cours approche !');
    assert.equal(cours.a_repondre, false); assert.equal(cours.automatique, true);
    assert.equal(l.find(c => c.titre === 'Ton cours de demain').a_repondre, false, 'déjà rangé : reclassé');
    assert.equal(l.find(c => c.titre === 'Entretien').a_repondre, true, 'un humain reste à répondre');
    assert.equal(bx.totaux().a_repondre, 1);
  } finally { bx.fermer(); rmSync(dir, { recursive: true, force: true }); }
});
