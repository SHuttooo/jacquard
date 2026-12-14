import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoutesBoite } from '../server/messages-routes.mjs';

test('Mail privé visible par l’utilisateur, sans autorisation implicite pour Jacquard', async t => {
  const dossier = mkdtempSync(join(tmpdir(), 'mail-n3-'));
  let appels = 0;
  const routes = createRoutesBoite({ dossierArchive: join(dossier, 'archive'), dossierCles: join(dossier, 'cles'), fichierIndex: join(dossier, 'index.db'),
    prive: () => ({ mots: ['confidentiel'] }), niveaux: () => ({ 'gmail:secret': 'N3' }),
    readBody: async req => req.body, json: (res, code, data) => Object.assign(res, { code, data }), appelerModele: () => { appels++; } });
  const boite = routes.boite();
  t.after(() => { boite.db.close(); rmSync(dossier, { recursive: true, force: true }); });
  const mail = { reseau: 'gmail', compte: 'perso', id: 'm1', conversation: 'f1', conversation_titre: 'Objet témoin',
    date: new Date().toISOString(), de: { nom: 'Alice', id: 'alice@example.org' }, texte: 'Aperçu témoin' };
  boite.ajouter([mail]);
  const conv = boite.lister()[0].conv;
  boite.marquer(conv, { niveau: 'N3' });
  const appel = async (suite, body, id = 'proprio') => {
    const res = {};
    await routes({ method: body ? 'POST' : 'GET', body }, res, new URL('http://test/api/boite' + suite), { id });
    return res;
  };
  assert.equal((await appel('?voir_prive=1', null, 'agent')).code, 403);
  assert.ok((await appel('')).data.conversations[0].prive_masque);
  assert.equal((await appel('/acces-ia', { conv, portee: 'toujours' })).code, 200);
  for (const chemin of ['/jacquard', '/suggestions']) {
    // Sans le geste explicite de l’utilisateur (prive_ok, confirmé dans l'interface), rien ne part au modèle.
    // Avec ce geste, c'est son choix : couvert par test/messagerie-acces-ia.test.mjs.
    for (const prive_ok of [false]) {
      const rep = await appel(chemin + '?voir_prive=1', { conv, voir_prive: true, prive_ok });
      assert.equal(rep.code, 409);
      assert.doesNotMatch(JSON.stringify(rep), /Alice|témoin/);
    }
  }
  assert.equal(appels, 0);
  const ui = readFileSync(new URL('../web/boite.js', import.meta.url), 'utf8');
  const voir = /const E = .*voirPrive: true/.test(ui);
  const c = (await appel('?voir_prive=' + Number(voir))).data.conversations[0];
  assert.equal(c.titre, mail.conversation_titre);
  assert.match(c.extrait, /Aperçu témoin/);
  assert.ok(c.participants.includes('Alice'));
  assert.equal(c.niveau, 'N3');
  assert.ok(boite.brouillonPrive({ conv }));
  assert.ok(boite.brouillonPrive({ transfert: boite.conversation(conv).messages[0].cle }));
  const brut = { id: 'm1', fil: 'f1', de: 'Alice', objet: mail.conversation_titre, texte: mail.texte };
  const agent = routes.pourAgent({ chercher: async () => [brut, { ...brut, id: 'suite' }, { id: 'm2', objet: 'Public' },
    { id: 'm3', extrait: 'confidentiel' }], lire: async () => brut,
    piecesJointes: async () => { assert.fail('accès aux pièces privées'); }, piece: async () => 'contenu privé' });
  assert.deepEqual(await agent.chercher('perso'), [{ id: 'm2', objet: 'Public' }]);
  assert.doesNotMatch(JSON.stringify(await agent.lire('perso', 'm1')), /Alice|témoin/);
  await assert.rejects(agent.piecesJointes('perso', 'm1'), /privé/);
  await assert.rejects(agent.piece('perso', 'm1', {}), /privé/);
  assert.deepEqual(await agent.chercher('secret'), []);
  boite.ajouter([{ ...mail, reseau: 'mail', id: '<mail@test>', conversation: '<mail@test>' }]);
  boite.marquer(boite.lister().find(m => m.reseau === 'mail').conv, { niveau: 'N3' });
  const imap = routes.pourAgent({ chercher: async () => [{ id: '42', message_id: '<mail@test>', objet: 'Objet témoin' }] }, 'mail');
  assert.deepEqual(await imap.chercher('perso'), []);
  boite.marquer(conv, { niveau: 'N2' });
  assert.equal(boite.brouillonPrive({ conv }), false);
});

test('Les outils de lecture et le veilleur passent par le filtre de la boîte', () => {
  const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.ok(/const gmailAgent = routesBoite\.pourAgent\(gmail\)/.test(index));
  assert.ok(/routesAgents\(\{ .*gmail: gmailAgent,/.test(index));
  assert.ok(/sourcesVeilleur\(\{ gmail: gmailAgent,/.test(index));
  const agents = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
  assert.ok(/pourAgent\([\s\S]{1,250}'mail'\)/.test(agents));
});
