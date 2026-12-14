import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createRunner } from '../server/runner.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { routesAgents } from '../server/routes-agents.mjs';
import { resultatLecturePlanExec } from '../server/providers/codex-cli.mjs';
import { verifierLecture, CONSIGNE_PLAN } from './parcours-plan-fil.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const d = mkdtempSync(join(tmpdir(), 'jacquard-plan-'));
process.env.JACQUARD_TEST_DIR = d;
const db = openDb(join(d, 'test.db'));
try {
  const regles = YAML.parse(readFileSync(join(root, 'config', 'regles.yaml'), 'utf8'));
  const contexte = createContexte({ root, projetsDir: join(d, 'projets'), db, getRegles: () => regles });
  const projet = db.createProject({ name: 'Parcours synthétique', architecture: 'solo' }).id;
  const thread = db.createThread({ project_id: projet, title: 'Lire le plan' });
  const fil = thread.id;
  const modele = 'gpt-6.2-sol';
  const id = 'appel-synthetique';
  const input = { action: 'voir' };
  const name = 'mcp__jacquard__plan_du_fil';
  const moteur = { type: 'codex-cli', id: 'codex', nom: 'Fixture', modele_defaut: modele,
    status: async () => ({ ok: true }), async *chat({ prompt }) {
      assert.ok(prompt.includes(CONSIGNE_PLAN)); yield { type: 'tool', id, name, input };
      let reponse;
      const req = { headers: { 'x-jacquard-token': 'test' } }, res = { end(v) { reponse = v; } };
      await routesAgents({ TOKEN: 'test', db, runner, ownerOf: () => 'fixture',
        readBody: () => ({ _thread: fil, _project: projet, ...input }),
        json: (res, code, data) => { res.statusCode = code; res.end(JSON.stringify(data)); } },
      req, res, { p: '/api/agent/plan_du_fil' });
      assert.equal(res.statusCode, 200);
      const item = { type: 'mcp_tool_call', server: 'jacquard', tool: 'plan_du_fil', id, arguments: input,
        status: 'completed', result: { content: [{ type: 'text', text: reponse }] } };
      const resultat = resultatLecturePlanExec(item);
      assert.ok(resultat);
      assert.equal(resultatLecturePlanExec({ ...item, tool: 'lire_mail' }), null);
      assert.equal(resultatLecturePlanExec({ ...item, result: {} }), null);
      assert.equal(resultatLecturePlanExec({ ...item, status: 'failed' }), null);
      yield resultat;
      yield { type: 'text', text: 'Le plan est vide.' };
      yield { type: 'done', usage: { modele_exact: modele } };
    } };
  const runner = createRunner({ db, root, port: 1, token: 'test', contexte, getRegles: () => regles,
    archive: createArchive({ localDir: join(d, 'archive') }), getProviders: () => ({ byId: { codex: moteur }, list: [moteur] }),
    reglages: () => ({ preuve: { actif: false }, fin: { actif: false } }) });
  await runner.runTurn({ thread, sel: 'codex:' + modele, effort: 'low', author: 'proprio', text: CONSIGNE_PLAN });
  const base = { fil, projet, vue: { thread, plan: runner.planFil.lire(fil), messages: db.listMessages(fil) },
    activite: runner.listActivity({ project_id: projet, thread_id: fil }),
    run: db.raw.prepare('SELECT * FROM runs WHERE thread_id=?').get(fil) };
  assert.equal(verifierLecture(base).appel, id);
  // Un serveur en mode différé utilise le même gestionnaire de lecture.
  const differe = structuredClone(base);
  const a = differe.activite.find(x => x.agent === 'codex ' + modele && x.detail && JSON.parse(x.detail).id === id);
  const detail = JSON.parse(a.detail);
  detail.outil = 'mcp__jacquard__utiliser_outil'; detail.input = { nom: 'plan_du_fil', arguments: input };
  a.detail = JSON.stringify(detail);
  const m = differe.vue.messages.find(x => x.role === 'assistant'), meta = JSON.parse(m.meta);
  meta.tools[0].name = detail.outil; meta.tools[0].result = JSON.stringify({ ok: true, plan: null });
  m.meta = JSON.stringify(meta);
  assert.equal(verifierLecture(differe).appel, id);
  for (const modifier of [
    b => { b.activite = b.activite.filter(a => a.agent !== 'agent'); },
    b => { b.activite.forEach(a => { a.thread_id = 'autre'; }); },
    b => { b.vue.messages.find(m => m.role === 'assistant').meta = '{}'; },
    b => { const m = b.vue.messages.find(m => m.role === 'assistant'), meta = JSON.parse(m.meta); meta.tools[0].id = 'autre'; m.meta = JSON.stringify(meta); },
    b => { const m = b.vue.messages.find(m => m.role === 'assistant'), meta = JSON.parse(m.meta); delete meta.tools[0].result; m.meta = JSON.stringify(meta); },
  ]) {
    const b = structuredClone(base); modifier(b); assert.throws(() => verifierLecture(b));
  }
  console.log('Parcours 1 synthétique : requête serveur, appel et résultat corrélés ; cinq preuves incomplètes refusées.');
} finally {
  db.raw.close(); rmSync(d, { recursive: true, force: true });
}
