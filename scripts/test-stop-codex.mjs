import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createRunner } from '../server/runner.mjs';
import { createArchive } from '../server/archive.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createCodexCli } from '../server/providers/codex-cli.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'stop-codex-'));
process.env.JACQUARD_TEST_DIR = dir;
const db = openDb(join(dir, 'test.db'));
try {
  const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
  const contexte = createContexte({ root, db, projetsDir: join(dir, 'projets'), getRegles: () => regles });
  const pret = Promise.withResolvers();
  const commande = join(dir, 'codex');
  writeFileSync(commande, `#!${process.execPath}
require('node:fs').writeSync(1, JSON.stringify({ type: 'thread.started', thread_id: String(process.pid) }) + '\\n');
setTimeout(() => {}, 8000);
`, { mode: 0o700 });
  const codex = createCodexCli({ commande, isolement: false });
  let departs = 0;
  const faux = {
    id: 'codex', nom: 'Codex simulé', type: 'faux', status: async () => ({ ok: true }),
    async *chat({ signal, prompt }) {
      if (!String(prompt).includes('Travail simulé')) { yield { type: 'text', text: 'Titre' }; return; }
      if (++departs === 1) {
        try {
          for await (const evenement of codex.chat({ prompt, cwd: dir, signal })) {
            if (evenement.type === 'session') pret.resolve(Number(evenement.id));
            yield evenement;
          }
        } catch (e) { pret.reject(e); throw e; }
      }
      yield { type: 'text', text: 'Fin.' };
      yield { type: 'done' };
    },
  };
  const runner = createRunner({ root, db, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { codex: faux } }), port: 1, token: 'test' });
  const thread = db.createThread({ project_id: 'jacquard', title: 'Arrêt Codex' });
  const tour = (author, options) => runner.runTurn({ thread, sel: 'codex:test', text: 'Travail simulé', author, ...options });
  const fin = tour('proprio');
  const pid = await Promise.race([pret.promise, fin.then(r => { throw Error('Processus non démarré : ' + r?.message?.content); })]);
  const debut = performance.now();
  runner.stop(thread.id, 'manuel');
  await fin;
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(runner.running.has(thread.id), false);
  const duree = Math.round(performance.now() - debut);
  assert.ok(duree < 5000, duree + ' ms');
  await assert.rejects(tour('jacquard'), { arrete: true });
  assert.equal(departs, 1);
  await tour('proprio', { repriseManuelle: true });
  assert.equal(departs, 2);
  console.log(`Processus mort et fil libre en ${duree} ms, réveil bloqué, reprise manuelle vérifiée.`);
} finally {
  db.raw.close();
  rmSync(dir, { recursive: true, force: true });
}
