import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createCommandesPC, CAPACITES_V2 } from '../server/commandes-pc.mjs';
import { createRoutesPC } from '../server/routes-pc.mjs';

// Aucun exécuteur ni fournisseur : validation des états persistants et du protocole HTTP.
const dir = mkdtempSync(join(tmpdir(), 'pc-longue-'));
let db, cmd, clock = Date.now(), accessible = true;
const etat = { associe: true, en_ligne: true, capacites: [...CAPACITES_V2, 'protocole1', 'duree_longue'], os: 'windows' };
const events = [], audits = [];
function ouvrir() {
  db = new DatabaseSync(join(dir, 'base.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS pc_travaux(id INTEGER PRIMARY KEY, owner TEXT, project_id TEXT, thread_id TEXT,
    commande TEXT, dossier TEXT, statut TEXT, cree_le TEXT, fini_le TEXT, sortie TEXT, code INTEGER);
    CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, thread_id TEXT, role TEXT, content TEXT);`);
  cmd = createCommandesPC({ db, pc: () => etat, maintenant: () => clock, emit: ev => events.push(ev), audit: ev => audits.push(ev) });
}
async function requete(method, path, body = {}, user = 'proprio') {
  let code, rep;
  const url = new URL(path, 'http://fixture.invalid');
  await cmd.routes({ req: { method, url: path }, p: url.pathname, U: { id: user },
    readBody: async () => body, json: (_, c, b) => { code = c; rep = b; }, res: {},
    owns: (_, id) => accessible && id === 'p', threadDe: id => id === 'f' ? { id, project_id: 'p' } : null });
  return { code, rep };
}
async function analyser(decision = 'allow') {
  const r = await requete('POST', '/api/pc/commande', { thread_id: 'f', langage: 'powershell', commande: 'Get-Date' });
  assert.equal(r.code, 200);
  const t = cmd.prochain(CAPACITES_V2);
  assert.equal(t.mode, 'analyse');
  cmd.retour(t.id, { analyse: { decision, raison: 'fixture', dossier: 'C:\\autorise' } });
  return t.id;
}
try {
  ouvrir();
  db.prepare("INSERT INTO messages(thread_id,role,content) VALUES ('f','assistant','```powershell\nGet-Date\n```')").run();
  db.prepare("INSERT INTO messages(thread_id,role,content) VALUES ('f','system','```powershell\nGet-Secret\n```')").run();
  assert.equal(cmd.presenteDansFil('f', 'Date'), false);
  assert.equal(cmd.presenteDansFil('f', 'Get-Secret'), false);
  const id = await analyser('deny');
  assert.equal((await requete('POST', `/api/pc/commande/${id}/executer`, { duree_longue: true })).code, 409);
  assert.equal(cmd.lire(id).statut, 'a_confirmer');
  assert.equal((await requete('POST', `/api/pc/commande/${id}/executer`, { duree_longue: 'true', accepte_avertissement: true })).code, 400);
  etat.capacites = CAPACITES_V2;
  assert.equal((await requete('POST', `/api/pc/commande/${id}/executer`, { duree_longue: true, accepte_avertissement: true })).code, 409);
  etat.capacites = [...CAPACITES_V2, 'protocole1', 'duree_longue'];
  const r = await requete('POST', `/api/pc/commande/${id}/executer`, { duree_longue: true, accepte_avertissement: true });
  assert.equal(r.code, 200); assert.equal(r.rep.duree_longue, true); assert.equal(r.rep.force, true);
  assert.ok(audits.some(a => a.action === 'pc-commande-executee' && a.duree_longue === true));
  assert.deepEqual(cmd.prochain(CAPACITES_V2), {});
  assert.deepEqual(cmd.prochain(['duree_longue']), {});
  const travail = cmd.prochain(etat.capacites);
  assert.equal(travail.duree_longue, true); assert.equal(travail.dossier, 'C:\\autorise');
  const tentative = randomUUID(), protocole = { protocole: 1, action_id: travail.action_id, tentative };
  assert.equal(cmd.retour(id, { ...protocole, prise: true }).ok, true);
  assert.equal(cmd.retour(id, { ...protocole, partiel: true, sortie: 'secret limité'.repeat(20000) }).ok, true);
  assert.equal(cmd.lire(id).sortie.length, 200000);
  clock += 24 * 3600e3;
  db.close(); ouvrir();
  assert.deepEqual(await cmd.prochainAttente(etat.capacites, 0), {});
  assert.equal(cmd.lire(id).statut, 'en_cours'); assert.equal(cmd.vue(cmd.lire(id)).duree_longue, true);
  // Une longue commande active reste listée après plus de 60 commandes plus récentes.
  for (let i = 0; i < 65; i++) db.prepare("INSERT INTO pc_travaux(owner,project_id,thread_id,origine,commande,statut,cree_le) VALUES ('proprio','p','f','bouton','Get-Date','fini',?)").run(new Date(clock).toISOString());
  const liste = (await requete('GET', '/api/pc/commandes?thread_id=f')).rep;
  assert.equal(liste.length, 61); assert.ok(liste.some(t => t.id === id && t.duree_longue && t.statut === 'en_cours'));
  accessible = false;
  assert.equal((await requete('GET', `/api/pc/commande/${id}`)).code, 404);
  assert.equal((await requete('POST', `/api/pc/commande/${id}/arreter`)).code, 404);
  assert.equal((await requete('GET', '/api/pc/commandes?thread_id=f')).code, 404);
  accessible = true;
  assert.equal((await requete('POST', `/api/pc/commande/${id}/arreter`, {}, 'autre')).code, 403);
  assert.equal((await requete('POST', `/api/pc/commande/${id}/arreter`)).rep.arret, true);
  db.close(); ouvrir();
  assert.equal(cmd.retour(id, { ...protocole, partiel: true, sortie: 'dernière sortie' }).arreter, true);
  assert.equal(cmd.retour(id, { ...protocole, sortie: 'arrêt confirmé', code: null, duree_ms: 86400000 }).ok, true);
  assert.equal(cmd.lire(id).statut, 'fini');
  assert.equal(cmd.vue(cmd.lire(id)).duree_longue, true);
  assert.ok(events.some(e => e.type === 'pc_commande' && e.commande.duree_longue));
  clock += 61e3;
  const vieux = await analyser(); clock += 16 * 60e3;
  assert.equal((await requete('POST', `/api/pc/commande/${vieux}/executer`, { duree_longue: true })).code, 409);
  assert.equal(cmd.lire(vieux).statut, 'expire');
  const ordinaire = await analyser();
  assert.equal((await requete('POST', `/api/pc/commande/${ordinaire}/executer`)).rep.duree_longue, false);
  assert.equal(cmd.prochain(CAPACITES_V2).duree_longue, false);
  cmd.retour(ordinaire, { sortie: 'terminé', code: 0 });
  const enFile = await analyser();
  await requete('POST', `/api/pc/commande/${enFile}/executer`, { duree_longue: true });
  assert.equal((await requete('POST', `/api/pc/commande/${enFile}/arreter`)).rep.statut, 'annule');
  assert.deepEqual(cmd.prochain(etat.capacites), {});
  // L'en-tête doit conserver la capacité contenant un underscore.
  const PC = {};
  const routes = createRoutesPC({ PC, pcJetonOk: () => true, verifierEtatPC() {}, cmdPC: cmd,
    json: (res) => { res.headersSent = true; }, readBody: async () => ({}) });
  await routes({ method: 'GET', headers: { 'x-pc-capacites': etat.capacites.join(',') } }, {},
    { p: '/api/pc/travail', url: new URL('http://fixture.invalid/api/pc/travail') });
  assert.ok(PC.capacites.includes('duree_longue'));
  console.log('Commandes PC longue durée : garde, capacités, filtrage, accès, reprise sans rejeu, arrêt, expiration et sorties validés.');
} finally { db?.close(); rmSync(dir, { recursive: true, force: true }); }
