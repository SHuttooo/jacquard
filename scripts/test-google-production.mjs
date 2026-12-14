import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGmail } from '../server/gmail.mjs';
import { entreesEcheances } from '../server/echeances-google.mjs';
import { DatabaseSync } from 'node:sqlite';

test('Les cartes déjà ouvertes sont actualisées sans doublon puis retirées en Production', async t => {
  const { actualiserCartesGoogle } = await import('../server/echeances-google.mjs');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE demandes(id INTEGER PRIMARY KEY, cle TEXT, statut TEXT, detail TEXT);
    INSERT INTO demandes VALUES (392, 'google-echeance:perso:t', 'ouverte', '{"attente":1,"detail":"ancien"}'),
      (393, 'google-expire:pro:t', 'ouverte', '{"attente":1,"detail":"ancien"}'),
      (394, 'autre', 'ouverte', '{}'), (395, 'google-expire:perso:z', 'faite', '{}');`);
  const comptes = ['perso', 'pro'].map(compte => ({ compte, connecte: true, echeance: { alerte: true } }));
  const fermes = [];
  const maj = () => actualiserCartesGoogle(comptes, db, id => fermes.push(id));
  maj();
  const lignes = db.prepare('SELECT detail FROM demandes ORDER BY id').all();
  assert.ok(lignes.slice(0, 2).every(d => JSON.parse(d.detail).attente && /Production/.test(JSON.parse(d.detail).detail)));
  assert.ok(lignes.slice(2).every(d => d.detail === '{}'));
  assert.deepEqual(fermes, []);
  for (const c of comptes) delete c.echeance;
  comptes[1].expire = true;
  maj();
  assert.deepEqual(fermes, [392]);
});

test('La carte explique comment sortir du mode Test, avant et après expiration', () => {
  for (const phase of ['alerte', 'depasse']) {
    const [carte] = entreesEcheances([{ compte: 'perso', connecte: true, echeance: { [phase]: true, expire_le: new Date().toISOString() } }]);
    assert.match(carte.detail, /mode Test.*7 jours.*Google Cloud Console.*Écran de consentement OAuth.*Publier l.application.*Production/);
  }
});

test('Seul un rafraîchissement réussi après J+7 lève la prévision pour ce client', async t => {
  const dossier = mkdtempSync(join(tmpdir(), 'google-test-'));
  t.after(() => rmSync(dossier, { recursive: true, force: true }));
  let date = Date.now(), refus = false;
  const gmail = createGmail({ dossier, maintenant: () => date, fetch: async (_, o) => {
    if (o.body && refus) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    return Response.json(o.body ? { refresh_token: 'faux', access_token: 'court', expires_in: 1 } : { messages: [] });
  } });
  const client = id => gmail.enregistrerClient(JSON.stringify({ installed: { client_id: id, client_secret: 'test' } }));
  client('A');
  for (const compte of ['perso', 'pro']) {
    const state = new URL(gmail.urlConnexion(compte)).searchParams.get('state');
    await gmail.terminerConnexion({ state, code: 'test' });
  }
  date += 8 * 86400e3;
  const etat = () => gmail.etat().comptes;
  assert.ok(etat().every(c => c.echeance.depasse));
  await gmail.chercher('perso');
  assert.ok(etat().every(c => !c.echeance && !c.expire));
  refus = true;
  await assert.rejects(gmail.chercher('pro'));
  assert.ok(etat().find(c => c.compte === 'pro').expire);
  client('B');
  assert.ok(etat()[0].echeance);
});
