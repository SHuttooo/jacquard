import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('runTurn transmet et persiste l’effort explicite de Codex', async t => {
  const root = mkdtempSync(join(tmpdir(), 'jacquard-effort-codex-'));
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
  const db = openDb(join(root, 'test.db'));
  try {
    const appels = [];
    const modele = 'modele-synthetique';
    const codex = {
      id: 'codex', type: 'codex-cli', nom: 'Codex simulé', modele_defaut: modele,
      supportsHistory: true, status: async () => ({ ok: true }),
      async *chat({ agent, model }) {
        appels.push({ effort: agent.effort, model });
        yield { type: 'text', text: 'Réponse de la fixture.' };
        yield { type: 'done', usage: { modele_exact: model } };
      },
    };
    const getRegles = () => ({ roles: { chat: ['codex:' + modele] }, niveaux: { lecture: { outils: [] } } });
    const contexte = createContexte({ root, projetsDir: join(root, 'projets'), db, getRegles });
    const runner = createRunner({ db, root, token: 'test', port: 1, contexte, getRegles,
      getProviders: () => ({ byId: { codex }, list: [codex] }),
      archive: createArchive({ localDir: join(root, 'archive') }),
      reglages: () => ({ preuve: { actif: false }, fin: { actif: false } }),
    });
    const projet = db.createProject({ name: 'Projet de test' });
    for (const effort of ['medium', null]) {
      const thread = db.createThread({ project_id: projet.id, title: 'Fil synthétique' });
      await runner.runTurn({ thread, sel: 'codex:' + modele, effort, text: 'Bonjour', author: 'test' });
      const tours = db.raw.prepare('SELECT provider, etat, effort FROM tours WHERE thread_id=?').all(thread.id);
      assert.deepEqual(tours.map(row => ({ ...row })), [{ provider: 'codex', etat: 'fini', effort: effort || 'defaut' }]);
      assert.deepEqual(appels.splice(0), [{ model: modele, effort: effort ?? undefined }]);
    }
  } finally { db.raw.close(); }
});
