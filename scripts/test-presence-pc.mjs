import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as apresEvenements } from 'node:timers/promises';
import { suivrePresencePC } from '../server/presence-pc.mjs';
import { createPcEnAttente } from '../server/pc-en-attente.mjs';
import { createRoutesPC } from '../server/routes-pc.mjs';

test('contacts PC anciens et récents, mode jeu, silence et expiration hors ligne', async t => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const pc = { vu: 0 };
  let date = Date.UTC(2026, 11, 10), lie = true, delaiReponse = 0, passages = 0;
  t.mock.method(Date, 'now', () => date);
  const timers = new Map(), publications = [], relectures = [];
  async function avancer(ms) {
    const fin = date + ms;
    for (;;) {
      const prochaine = [...timers.entries()].sort((a, b) => a[1] - b[1])[0];
      if (!prochaine || prochaine[1] > fin) break;
      const [action, quand] = prochaine;
      timers.delete(action);
      date = quand;
      await action();
    }
    date = fin;
  }
  const file = createPcEnAttente({ db: { raw }, pcEnLigne: () => lie && date - pc.vu < 20000,
    jeuEnCours: () => pc.jeu === true, maintenant: () => date, reglages: () => ({ expiration_h: 1 }),
    garde: async () => ({ type: 'permis' }), appelInterne: async (_, a) => { relectures.push(a.chemin); return { status: 200 }; },
    surDepot: () => presence.reveiller(),
  });
  const presence = suivrePresencePC({ pc, associe: () => lie, publier: ev => publications.push(ev), maintenant: () => date,
    programmer: (action, delai) => { timers.set(action, date + delai); return action; }, annuler: timer => timers.delete(timer),
    file: { tic: () => { passages++; return file.tic(); }, prochaineExpiration: file.prochaineExpiration },
  });
  const routes = createRoutesPC({ PC: pc, verifierEtatPC: presence.verifier, pcJetonOk: () => true,
    cmdPC: { prochainAttente: async () => { await avancer(delaiReponse); return {}; } },
    json: res => { res.writableEnded = true; },
  });
  async function contact(headers = {}, duree = 0) {
    delaiReponse = duree;
    const p = '/api/pc/travail';
    const url = new URL(duree ? p + '?attente=15' : p, 'http://fixture.invalid');
    await routes({ method: 'GET', headers }, {}, { p, url });
    await apresEvenements();
  }
  await presence.verifier();
  await avancer(2 * 3600000);
  assert.equal(passages, 1);
  assert.equal(timers.size, 0);
  const depose = chemin => file.mettreEnAttente({ action: 'pc_lire', args: { chemin } }).id;
  const expire = depose('expire');
  await apresEvenements();
  await avancer(3600000 - 1);
  assert.equal(file.lire(expire).statut, 'attente');
  await avancer(1);
  assert.equal(file.lire(expire).statut, 'expiree');
  const relu = depose('quand disponible');
  await contact({ 'x-pc-jeu': '1' });
  assert.equal(file.lire(relu).statut, 'attente');
  assert.deepEqual(relectures, []);
  const pendantJeu = passages;
  await contact({ 'x-pc-jeu': '1' });
  assert.equal(passages, pendantJeu);
  // L'ancien client omet jeu et capacités et demande une réponse immédiate.
  await contact();
  assert.equal(file.lire(relu).statut, 'faite');
  assert.deepEqual(relectures, ['quand disponible']);
  // Un client récent reste en ligne vingt secondes après la réponse longue.
  await contact({ 'x-pc-capacites': 'commandes' }, 12000);
  await avancer(19999);
  assert.deepEqual(publications, [{ associe: true, en_ligne: true }]);
  await avancer(1);
  assert.deepEqual(publications.at(-1), { associe: true, en_ligne: false });
  assert.equal(timers.size, 0);
  lie = false;
  await presence.verifier();
  assert.deepEqual(publications.at(-1), { associe: false, en_ligne: false });
});
