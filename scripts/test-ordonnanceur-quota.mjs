import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { createArchive } from '../server/archive.mjs';
import { createRunner } from '../server/runner.mjs';
import { createOrdonnanceur } from '../server/ordonnanceur.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-ordo-quota-'));
process.env.JACQUARD_TEST_DIR = dir;
const regles = YAML.parse(readFileSync(join(root, 'config/regles.yaml'), 'utf8'));
let horloge = Date.now(), actif = true, places = 1, appels = 0, db, ord;
const modele = {
  id: 'claude', nom: 'Fictif', type: 'faux', modele_defaut: 'sonnet', supportsHistory: false,
  status: async () => ({ ok: true }), async *chat() { appels++; throw new Error('appel imprévu'); },
};
function demarrer() {
  db = openDb(join(dir, 'essai.db'));
  const contexte = createContexte({ root, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  ord = createOrdonnanceur({ raw: db.raw, maintenant: () => horloge, planifier: () => ({}), annuler: () => {} });
  return createRunner({ db, root, contexte, archive: createArchive({ localDir: join(dir, 'archive') }),
    getRegles: () => regles, getProviders: () => ({ list: [modele], byId: { claude: modele } }),
    simultanesTaches: () => places, repriseSuspendue: () => !actif, ordonnanceur: ord, token: 'test', port: 1 });
}
try {
  let runner = demarrer();
  const choix = 'claude:sonnet', reset = new Date(horloge + 600000).toISOString();
  runner.majQuotas([{ provider:'claude', fenetres:[{ id:'primary', usedPct:100,
    observedAt:new Date(horloge).toISOString(), resetsAt:reset }] }]);
  const t = db.createTask({ project_id:'jacquard', titre:'Quota', consigne:'Test local', origine:'pilote-evolution' });
  await runner.runTask(t.id, { sel:choix });
  const cle = 'tache:' + t.id, e = ord.prevue(cle);
  assert.ok(e?.du_le >= Date.parse(reset));
  assert.equal(e.donnees.sel, choix);
  assert.equal(db.getTask(t.id).essais, 0);
  assert.equal(db.getTask(t.id).etat, 'a_faire');
  await pause(150);
  ord.arreter(); db.raw.close();
  actif = false; places = 0; horloge = e.du_le + 1;
  runner = demarrer(); runner.reprendre(); ord.demarrer();
  assert.equal(ord.prevue(cle).quoi, 'tache_suspendue');
  assert.equal(runner.tachesActives().file.length, 0);
  runner.emit({ type:'evolution' }); ord.passer();
  assert.equal(ord.prevue(cle).quoi, 'tache_suspendue');
  actif = true;
  runner.emit({ type:'evolution' }); ord.passer();
  assert.deepEqual(runner.tachesActives().file, [t.id]);
  assert.equal(ord.prevue(cle).quoi, 'tache_admission');
  assert.equal(ord.prevue(cle).donnees.sel, choix);
  await pause(10);
  ord.arreter(); db.raw.close();
  runner = demarrer(); runner.reprendre(); ord.demarrer();
  assert.deepEqual(runner.tachesActives().file, [t.id]);
  assert.deepEqual(runner.retirerTachesFile(id => id === t.id), [t.id]);
  assert.equal(ord.prevue(cle), null);
  runner.reprendre(); ord.passer();
  assert.deepEqual(runner.tachesActives().file, []);
  assert.equal(appels, 0);
  console.log('Quota réellement rencontré, échéance persistée, pause conservée, modèle conservé après deux redémarrages et annulation définitive du réveil.');
} finally {
  await pause(0); // Les accus�s de livraison asynchrones pr�c�dent la fermeture de SQLite.
  ord?.arreter(); db?.raw.close();
  rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100});
}
