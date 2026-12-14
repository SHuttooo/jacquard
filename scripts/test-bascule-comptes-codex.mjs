import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { creerProfilsCodex, reglerProfilCodex } from '../server/profils-codex.mjs';
import { createCodexCli } from '../server/providers/codex-cli.mjs';
import { lireQuotas, notePlanEvent } from '../server/quota.mjs';

test('Réglages et runTurn : sélection propriétaire persistante et quotas indépendants', async t => {
  const root = mkdtempSync(join(tmpdir(), 'instance-codex-'));
  const ancien = process.env.JACQUARD_TEST_DIR;
  process.env.JACQUARD_TEST_DIR = root;
  t.after(() => {
    if (ancien === undefined) delete process.env.JACQUARD_TEST_DIR;
    else process.env.JACQUARD_TEST_DIR = ancien;
    rmSync(root, { recursive: true, force: true });
  });
  const { openDb } = await import('../server/db.mjs');
  const { createRunner } = await import('../server/runner.mjs');
  const { createContexte } = await import('../server/contexte.mjs');
  const { createArchive } = await import('../server/archive.mjs');
  const dossier = join(root, 'profils'), historique = join(root, 'defaut'), fichier = join(root, 'instance.db');
  mkdirSync(join(dossier, 'deux'), { recursive: true });
  mkdirSync(historique);
  let db = openDb(fichier);
  let liste = ['deux', 'absent'];
  const registres = () => creerProfilsCodex({ raw: db.raw, dossier, config: () => liste, homeDefaut: () => historique });
  let registre = registres();
  const mesures = { defaut: 19, deux: 84 };
  const fin = Math.floor(Date.now() / 1000) + 3600;
  const lancements = [];
  function fournisseur() {
    return createCodexCli({ id: 'codex', type: 'codex-cli', commande: process.execPath, isolement: false, modele_defaut: 'test' }, {
      profil: registre.actif(), etatConnexion: async () => ({ out: 'Logged in using ChatGPT' }),
      async *tourServeur(options) {
        const id = basename(options.env.CODEX_HOME);
        assert.ok(Object.hasOwn(mesures, id));
        lancements.push({ profil: id, reprise: options.sessionId || null });
        const sessions = join(options.env.CODEX_HOME, 'sessions');
        mkdirSync(sessions, { recursive: true });
        writeFileSync(join(sessions, 'rollout-fictif.jsonl'), JSON.stringify({ timestamp: new Date().toISOString(),
          type: 'event_msg', payload: { type: 'token_count', rate_limits: { plan_type: id, primary: { used_percent: mesures[id], resets_at: fin + mesures[id] } } } }));
        yield { type: 'session', id: 'session-' + id };
        yield { type: 'quota', data: { rateLimits: { planType: id, primary: { usedPercent: mesures[id], resetsAt: fin + mesures[id] } } } };
        yield { type: 'text', text: 'Réponse de la fixture.' };
        yield { type: 'done', usage: { modele_exact: 'test' } };
      },
    });
  }
  let lecteur = lireQuotas;
  const quotas = async () => (await lecteur({ fournisseurs: [fournisseur()] }, { codex: { trouver: () => null } }))[0];
  const regler = (methode = 'GET', body = null, principal = true) => reglerProfilCodex({ registre, principal,
    methode, lire: async () => body, quotas, surChoix() {} });
  try {
    const config = () => ({ roles: { chat: ['codex:test'] }, niveaux: { lecture: { outils: [] } } });
    const nouveauRunner = () => {
      const contexte = createContexte({ root, projetsDir: join(root, 'projets'), db, getRegles: config });
      const runner = createRunner({ db, root, token: 'test', port: 1, contexte, getRegles: config,
        getProviders: () => { const codex = fournisseur(); return { byId: { codex }, list: [codex] }; },
        archive: createArchive({ localDir: join(root, 'archive') }), reglages: () => ({ preuve: { actif: false }, fin: { actif: false } }),
      });
      runner.bus.on('ev', ev => { if (ev.type === 'quota') notePlanEvent(ev.provider, ev.data); });
      return runner;
    };
    let runner = nouveauRunner();
    const projet = db.createProject({ name: 'Instance de test' });
    const fil = db.createThread({ project_id: projet.id, title: 'Fil A et B' });
    const tour = async () => runner.runTurn({ thread: db.getThread(fil.id), sel: 'codex:test', text: 'Question', author: 'test' });
    await tour();
    const verifier = async id => {
      const [code, vue] = await regler();
      assert.equal(code, 200);
      assert.equal(vue.actif, id);
      assert.equal(vue.plan, id);
      assert.equal(vue.fenetres[0].usedPct, mesures[id]);
      assert.equal(vue.fenetres[0].resetsAt, new Date((fin + mesures[id]) * 1000).toISOString());
      assert.ok(!JSON.stringify(vue).includes(root));
      assert.deepEqual(Object.keys(vue.profils[0]).sort(), ['disponible', 'id']);
    };
    await verifier('defaut');
    assert.equal((await regler('PUT', { id: 'deux' }, false))[0], 403);
    for (const body of [{ id: 'absent' }, { id: '../deux' }, { id: 'deux', home: root }]) assert.equal((await regler('PUT', body))[0], 400);
    assert.equal((await regler('PUT', { id: 'deux' }))[0], 200);
    await tour();
    await verifier('deux');
    db.raw.close();
    db = openDb(fichier);
    registre = registres();
    runner = nouveauRunner();
    lecteur = (await import('../server/quota.mjs?cache-vide-test')).lireQuotas;
    await verifier('deux');
    liste = [];
    assert.equal(registre.actif().disponible, false);
    const [code, retire] = await regler();
    assert.equal(code, 200);
    assert.deepEqual(retire.profils.find(p => p.id === 'deux'), { id: 'deux', disponible: false });
    assert.deepEqual(retire.fenetres, []);
    await regler('PUT', { id: 'defaut' });
    await verifier('defaut');
    await tour();
    assert.deepEqual(lancements, [{ profil: 'defaut', reprise: null }, { profil: 'deux', reprise: null }, { profil: 'defaut', reprise: 'session-defaut' }]);
  } finally { db.raw.close(); }
});
