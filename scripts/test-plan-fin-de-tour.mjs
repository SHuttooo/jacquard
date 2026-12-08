import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';
import { etapeSuivante } from '../server/chien-de-garde.mjs';
import { planHtml } from '../web/plan-fil.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-plan-fin-'));
process.env.JACQUARD_TEST_DIR = dir;
const db = openDb(join(dir, 'jacquard.db'));
try {
  const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  const thread = db.createThread({ project_id: 'jacquard', title: 'Fin du plan' });
  const faux = {
    id: 'claude', nom: 'Claude fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
    status: async () => ({ ok: true }),
    async *chat() {
      runner.planFil.agir(thread.id, { action: 'definir', etapes: [
        { texte: 'Lire', etat: 'fait' },
        { texte: 'Coder', etat: 'en_cours', actif: 'Code en cours' },
        { texte: 'Tester' },
      ] });
      yield { type: 'text', text: 'Fin du tour.' };
      yield { type: 'done' };
    },
  };
  const runner = createRunner({ db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { claude: faux } }), token: 'test', port: 1 });
  const events = [];
  runner.bus.on('ev', e => { if (e.thread_id === thread.id && ['plan', 'busy'].includes(e.type)) events.push(e); });
  await runner.runTurn({ thread, sel: 'claude:sonnet', text: 'Essaie le plan.', author: 'proprio' });

  const plan = runner.planFil.lire(thread.id);
  assert.deepEqual(plan.items.map(i => i.etat), ['fait', 'non_fait', 'non_fait']);
  assert.equal(plan.source, 'plan_du_fil');
  assert.equal(plan.items[1].actif, undefined);
  assert.equal(events.at(-1)?.busy, false);
  assert.deepEqual(events.at(-2)?.plan, plan);
  assert.equal(etapeSuivante(plan.items), null);
  const html = planHtml(plan);
  assert.match(html, /pf-fait/);
  assert.equal((html.match(/pas faite/g) || []).length, 2);
  assert.doesNotMatch(html, /aria-current|pf-a_faire/);
  console.log('9/9 assertions réussies : plan enregistré, événement de fin, rendu et absence de relance.');
} finally {
  db.raw.close();
  rmSync(dir, { recursive: true, force: true });
}
