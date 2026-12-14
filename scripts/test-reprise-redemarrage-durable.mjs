import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';
import { createAttente } from '../server/attente.mjs';
import { demandesSansTour } from '../server/reprise-redemarrage.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-reprise-durable-'));
process.env.JACQUARD_TEST_DIR = dir;
const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
const faux = {
  id: 'claude', nom: 'Moteur fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
  status: async () => ({ ok: true }),
  async *chat() { yield { type: 'text', text: 'Réponse complète.' }; yield { type: 'done' }; },
};
let db;
function demarrer() {
  db = openDb(join(dir, 'jacquard.db'));
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  return createRunner({ db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { claude: faux } }), token: 'test', port: 1 });
}

try {
  const avant = demarrer();
  const commence = db.createThread({ project_id: 'jacquard', title: 'Journal indisponible' });
  db.raw.exec(`CREATE TRIGGER test_echec_journal BEFORE INSERT ON tours BEGIN SELECT RAISE(ABORT, 'journal indisponible'); END`);
  await assert.rejects(avant.runTurn({ thread: commence, sel: 'claude:sonnet', author: 'proprio', text: 'Demande non journalisée.' }),
    /journal indisponible/);
  assert.equal(db.listMessages(commence.id).length, 0, 'la demande et le tour sont écrits ensemble');
  db.raw.exec('DROP TRIGGER test_echec_journal');
  const fils = {};
  for (const nom of ['SIGTERM', 'Panne', 'Fini', 'Refus']) {
    const thread = db.createThread({ project_id: 'jacquard', title: nom });
    const m = db.addMessage({ thread_id: thread.id, role: 'user', author: 'proprio', content: nom });
    const id = avant.fia.tours.debut({ thread_id: thread.id, project_id: 'jacquard', message_id: m.id, kind: 'chat' });
    avant.fia.tours.essai(id, { provider: 'claude', model: 'sonnet', essais: 1 });
    fils[nom] = { thread, id };
  }
  avant.fia.tours.arretControle([fils.SIGTERM.id]);
  // Coupure juste après l’écriture d’une réponse complète et avant la clôture du tour.
  db.addMessage({ thread_id: fils.Fini.thread.id, role: 'assistant', author: 'claude', content: 'Réponse complète.' });
  db.addMessage({ thread_id: fils.Panne.thread.id, role: 'assistant', author: 'claude',
    content: 'Réponse partielle.', meta: { debut_de_reponse: true } });
  const ancien = db.createThread({ project_id: 'jacquard', title: 'Ancienne demande sans journal' });
  db.addMessage({ thread_id: ancien.id, role: 'user', author: 'proprio', content: 'À reprendre.' });
  db.addMessage({ thread_id: fils.Fini.thread.id, role: 'user', author: 'proprio',
    content: 'Lu pendant la réponse.', meta: { lu_en_route: true } });
  assert.deepEqual(demandesSansTour(db.raw, '2000-01-01').map(t => t.id), [ancien.id],
    'le rattrapage historique exclut les tours journalisés et les messages lus en route');
  const enArret = db.createThread({ project_id: 'jacquard', title: 'Arrêt demandé avant la panne' });
  const arrete = avant.fia.tours.debut({ thread_id: enArret.id, kind: 'chat' });
  avant.fia.tours.demanderArret(enArret.id);
  avant.fia.tours.arretControle([arrete]);
  // Processus encore vivant dans une autre instance : la sortie est invérifiable.
  const detache = db.createThread({ project_id: 'jacquard', title: 'CLI détaché' });
  const perdu = avant.fia.tours.debut({ thread_id: detache.id, kind: 'chat' });
  avant.fia.tours.processus(perdu, process.pid);
  db.raw.close();

  const apres = demarrer();
  db.raw.exec(`CREATE TABLE demandes (id INTEGER PRIMARY KEY, cle TEXT UNIQUE, type TEXT, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT, titre TEXT, detail TEXT, statut TEXT DEFAULT 'ouverte', cree_le TEXT, vivante INTEGER)`);
  const attente = createAttente({ db, runner: apres, dataDir: dir });
  apres.crochets.signalerReprise = spec => attente.deposer(spec);
  apres.ajouterGardeArret(id => id === fils.Refus.thread.id);
  const fin = once(apres.bus, 'reprises-test', { signal: AbortSignal.timeout(10000) });
  const termines = new Set();
  apres.bus.on('ev', e => {
    if (e.type === 'busy' && !e.busy) termines.add(e.thread_id);
    if (termines.size === 2) apres.bus.emit('reprises-test');
  });
  assert.equal(apres.recupererTours().orphelins, 6);
  assert.equal(apres.fia.tours.get(arrete).etat, 'interrompu');
  assert.equal(apres.fia.tours.get(perdu).cause, 'processus_non_rattache');
  assert.deepEqual(await apres.arreterEtVerifier(detache.id), { ok: false, etat: 'inverifiable' });
  await fin;
  assert.equal(apres.recupererTours().orphelins, 0);
  for (const nom of ['SIGTERM', 'Panne']) {
    const { id, thread } = fils[nom];
    const suites = db.raw.prepare('SELECT * FROM tours WHERE reprise_de = ?').all(id);
    assert.deepEqual(suites.map(t => [t.etat, t.reprises]), [['fini', nom === 'SIGTERM' ? 0 : 1]], nom);
    assert.equal(db.listMessages(thread.id).filter(m => m.content === 'Réponse complète.').length, 1, nom);
  }
  assert.equal(db.raw.prepare('SELECT COUNT(*) n FROM tours WHERE reprise_de = ?').get(fils.Fini.id).n, 0);
  assert.equal(apres.fia.tours.get(fils.Refus.id).etat, 'abandonne');
  const refuse = fils.Refus.thread.id;
  assert.match(db.listMessages(refuse).map(m => m.content).join('\n'), /n'a pas pu être repris automatiquement/);
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM demandes WHERE thread_id = ? AND statut = 'ouverte'").get(refuse).n, 1);
  assert.equal(apres.fia.tours.get(fils.Fini.id).etat, 'fini');
  assert.equal(db.listMessages(fils.Fini.thread.id).filter(m => m.content === 'Réponse complète.').length, 1);
  console.log('Reprise durable : SIGTERM, panne, réponse complète sans doublon et refus visible vérifiés.');
} finally {
  db?.raw.close();
  rmSync(dir, { recursive: true, force: true });
}
