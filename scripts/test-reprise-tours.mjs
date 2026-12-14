// Le journal distingue un PID réutilisé et borne les reprises après coupure.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';


const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-reprise-tours-'));
process.env.JACQUARD_TEST_DIR = dir;
const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
const faux = {
  id: 'claude', nom: 'Moteur fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
  status: async () => ({ ok: true }),
  async *chat() { appels++; yield { type: 'text', text: 'Réponse complète.' }; yield { type: 'done' }; },
};
let db, processus, appels = 0, origine = 'demarrage-test/1';
function demarrer() {
  db = openDb(join(dir, 'jacquard.db'));
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  return createRunner({ identifierProcessus: () => origine, db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { claude: faux } }), token: 'test', port: 1 });
}


try {
  const avant = demarrer();
  const thread = db.createThread({ project_id: 'jacquard', title: 'Reprise de la demande' });
  const m = db.addMessage({ thread_id: thread.id, role: 'user', author: 'utilisateur', content: 'Demande à reprendre.' });
  let coupe = avant.fia.tours.debut({ thread_id: thread.id, project_id: 'jacquard', message_id: m.id, kind: 'chat' });
  avant.fia.tours.essai(coupe, { provider: 'claude', model: 'sonnet', essais: 1 });
  const manuel = db.createThread({ project_id: 'jacquard', title: 'Arrêt manuel' });
  const arret = avant.fia.tours.debut({ thread_id: manuel.id, project_id: 'jacquard', kind: 'chat' });
  avant.fia.tours.fin(arret, { etat: 'arrete', cause: 'arret' });

  function reouvrir() {
    db.raw.close();
    return demarrer();
  }
  function finDuTour(runner) {
    return once(runner.bus, 'tour-fin-test', { signal: AbortSignal.timeout(6000) });
  }
  function ecouter(runner) {
    runner.bus.on('ev', e => {
      if (e.type === 'busy' && !e.busy && e.thread_id === thread.id) runner.bus.emit('tour-fin-test');
    });
  }
  function simulerPanne() {
    const suite = db.raw.prepare('SELECT * FROM tours WHERE reprise_de = ?').get(coupe);
    assert.equal(suite.etat, 'fini');
    coupe = suite.id;
    // Rétablit en base le dernier instant avant la réponse du moteur.
    db.raw.prepare("DELETE FROM messages WHERE thread_id = ? AND id > ?").run(thread.id, suite.message_id);
    db.raw.prepare("UPDATE tours SET etat = 'en_cours', pid = NULL, ended_at = NULL WHERE id = ?").run(coupe);
    return suite.reprises;
  }

  if (avant.fia.tours.processus) {
    processus = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
      { detached: true, windowsHide: true, stdio: 'ignore' });
    await once(processus, 'spawn');
    avant.fia.tours.processus(coupe, processus.pid);
  }
  let apres = reouvrir();
  ecouter(apres);
  let fin = finDuTour(apres);
  if (processus) {
    assert.equal(apres.fia.tours.orphelins(new Map()).length, 0, 'le CLI attendu est toujours vivant');
    origine = 'demarrage-test/2';
  }
  // L'assertion de délai peut échouer avant l'attente de fin.
  fin.catch(() => {});
  assert.equal(apres.recupererTours().orphelins, 1, 'un PID repris par un processus étranger ne doit pas bloquer la reprise');
  const premier = db.createThread({ project_id: 'jacquard', title: 'Premier tour' });
  const tour = apres.runTurn({ thread: premier, sel: 'claude:sonnet', author: 'utilisateur', text: 'Nouvelle demande.' });
  tour.catch(() => {});
  await Promise.all([fin, tour]);
  assert.equal(appels, 2, 'un premier tour et une reprise');
  assert.equal(simulerPanne(), 1);
  assert.equal(apres.fia.tours.get(arret).etat, 'arrete');

  apres = reouvrir();
  ecouter(apres);
  fin = finDuTour(apres);
  assert.equal(apres.recupererTours().repris, 1);
  await fin;
  assert.equal(simulerPanne(), 2);

  apres = reouvrir();
  assert.equal(apres.recupererTours().repris, 0);
  assert.equal(apres.recupererTours().orphelins, 0);
  assert.equal(appels, 3);
  assert.equal(db.listMessages(thread.id).filter(m => /limite de 2 reprises atteinte/.test(m.content)).length, 1);
  console.log('✓ Premier tour et reprise malgré un PID réutilisé, arrêt manuel conservé, plafond durable et avis unique.');
} catch (e) {
  console.error('✗', e.message);
  process.exitCode = 1;
} finally {
  if (processus && processus.exitCode === null && processus.signalCode === null && processus.pid) {
    const sortie = once(processus, 'exit');
    processus.kill();
    await sortie;
  }
  db?.raw.close();
  rmSync(dir, { recursive: true, force: true });
}
