import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';
import { routesAgents } from '../server/routes-agents.mjs';

const root = mkdtempSync(join(tmpdir(), 'lots-synthetiques-'));
let db, pilote, runner;
let appels = 0, verrou = false, prise = null, verrouFile = null;
const fil = 'fil-fixture', origine = 'jacquard-next';
function ouvrir() {
  db = { raw: new DatabaseSync(join(root, 'lots.sqlite')), getProject: () => ({ id: origine }),
    addMessage() {}, getThread: () => ({ id: fil, project_id: origine }) };
  db.raw.exec('CREATE TABLE IF NOT EXISTS fils_recurrents(thread_id TEXT PRIMARY KEY)');
  runner = { logActivity() {}, emit() {}, chantiers: { etat: () => ({}), livrer: (th, options) => {
    assert.notEqual(th, fil, 'Un lot du Pilote doit passer par son registre.');
    return { ok: false, reporte: true, erreur: options.attendreIntegration() };
  } } };
  pilote = createPiloteEvolution({ root, db, runner, autoAm: { fiches: () => [], suivreFiche() {} },
    fileNext: { verrou: () => verrouFile },
    integration: { etat: () => ({ en_cours: verrou, raison: 'verrou synthétique' }) },
    chantiers: { livrer: async (_th, options) => {
      if (prise) await prise();
      const attente = options.attendreIntegration();
      if (attente) return { ok: false, reporte: true, erreur: attente };
      appels++;
      return { ok: true, next_avant: '11111111', next_apres: '22222222', livre: 1 };
    } },
    appelerMoteur: () => assert.fail('appel modèle'), lancerAudit: () => assert.fail('appel auditeur') });
}
function pause(actif) {
  db.raw.prepare("INSERT OR REPLACE INTO evolution_etat(k,v) VALUES ('interrupteur', ?)").run(JSON.stringify({ actif }));
}
async function route(action, thread = fil) {
  const req = { method: 'POST', headers: { 'x-jacquard-token': 'test' } };
  const res = { end(v) { this.valeur = JSON.parse(v); } };
  await routesAgents({ TOKEN: 'test', readBody: () => ({ _thread: thread, _project: origine }), ownerOf: () => 'proprio',
    enrichirChantiers: (_db, e) => e, db, runner, pilote,
    json(r, c, v) { r.statusCode = c; r.end(JSON.stringify(v)); } }, req, res, { p: '/api/agent/' + action });
  return { code: res.statusCode, valeur: res.valeur };
}
try {
  ouvrir();
  db.raw.prepare("INSERT INTO evolution_lots(id,fiche,thread_id,task_id,etat,tests,cree_le) VALUES (62,'fixture',?,1,'travail',?,?)")
    .run(fil, JSON.stringify({ resultats: [{ test: 'fixture', ok: true }] }), new Date().toISOString());
  const ancienEvenement = pilote.surTache({ id: 1, etat: 'fait' });
  db.raw.exec("UPDATE evolution_lots SET etat='vert' WHERE id=62");
  await ancienEvenement;
  assert.equal(pilote.lot(62).etat, 'vert');
  pause(false);
  db.raw.close(); ouvrir();
  assert.equal(pilote.actif(), false);
  assert.equal((await route('livrer_chantier')).code, 409);
  assert.equal((await route('etat_chantiers')).valeur.lot_evolution.tests.verts, 1);
  assert.equal(pilote.etatLot(fil).commit_livre, null);
  db.raw.exec("UPDATE evolution_etat SET v='valeur illisible' WHERE k='interrupteur'");
  assert.equal(pilote.actif(), false);
  assert.equal((await route('livrer_chantier')).code, 409);
  pause(true); verrou = true;
  assert.match((await route('livrer_chantier')).valeur.erreur, /verrou synthétique/);
  assert.equal(appels, 0);
  verrou = false;
  verrouFile = { vivant: true, lot: 73, fil: 'autre' };
  assert.match((await route('livrer_chantier')).valeur.erreur, /lot 73/);
  assert.match((await route('livrer_chantier', 'chantier-ordinaire')).valeur.erreur, /lot 73/);
  assert.equal(appels, 0); verrouFile = null;
  prise = async () => pause(false);
  assert.match((await route('livrer_chantier')).valeur.erreur, /en pause/);
  assert.equal(appels, 0);
  prise = null; pause(true);
  const [un, deux] = await Promise.all([route('livrer_chantier'), route('livrer_chantier')]);
  assert.equal(appels, 1); assert.equal(un.code, 200); assert.equal(deux.valeur.deja_livre, true);
  db.raw.close(); ouvrir();
  assert.equal((await route('livrer_chantier')).valeur.commit_livre, '22222222');
  assert.equal((await route('etat_chantiers')).valeur.lot_evolution.etat, 'livre');
  assert.equal(await pilote.verifier({ id: 62 }), null); assert.equal(pilote.lot(62).etat, 'livre');
  console.log('Lot 62 synthétique : pause persistante, verrou, changement en file, événements périmés et livraison idempotente via les routes.');
} finally { db?.raw.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
