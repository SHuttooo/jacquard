import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createCommandesPC } from '../server/commandes-pc.mjs';
import { createRoutesPC } from '../server/routes-pc.mjs';
import executeur from '../electron/executeur-pc.cjs';
import protocolePC from '../electron/protocole-pc.cjs';

const dir = mkdtempSync(join(tmpdir(), 'protocole-pc-'));
const dossier = () => join(dir, 'retours');
const caps = 'analyse,protocole1';
let db, cmd, routes, effets = 0, audits = 0, panne = '', pc;
function serveur() {
  db = new DatabaseSync(join(dir, 'nas.sqlite'));
  db.exec(`CREATE TABLE IF NOT EXISTS pc_travaux (id INTEGER PRIMARY KEY, commande TEXT, dossier TEXT, sortie TEXT,
    code INTEGER, statut TEXT, cree_le TEXT, fini_le TEXT, thread_id TEXT)`);
  cmd = createCommandesPC({ db, audit: () => { audits++; } });
  routes = createRoutesPC({ PC: {}, pcJetonOk: t => t === 'fixture', verifierEtatPC() {}, cmdPC: cmd,
    readBody: async req => req.body, json(res, code, body) { assert.equal(code, 200); res.headersSent = true; res.body = body; } });
}
async function requete(methode, adresse, body, capacites = caps) {
  const url = new URL(adresse, 'http://fixture.invalid');
  const req = { method: methode, url: adresse, body, headers: { 'x-pc-jeton': 'fixture', 'x-pc-capacites': capacites } };
  const res = {};
  await routes(req, res, { p: url.pathname, url });
  return res.body;
}
const tirer = c => requete('GET', '/api/pc/travail', null, c);
const poster = async (id, body) => {
  const res = await requete('POST', '/api/pc/travail/' + id, body);
  if (panne === (body.prise ? 'prise' : 'resultat')) { panne = ''; throw new Error('réponse perdue'); }
  return res;
};
const connecter = () => protocolePC.creerProtocolePC({ dossier, poster });
const ajouter = (statut, origine = 'bouton') => Number(db.prepare("INSERT INTO pc_travaux(commande,statut,origine,cree_le) VALUES ('fixture',?,?,?)").run(statut, origine, new Date().toISOString()).lastInsertRowid);
try {
  serveur(); pc = connecter();
  const id = ajouter('analyse');
  const a = await tirer();
  assert.equal((await tirer()).action_id, a.action_id); // Réponse GET perdue.
  assert.deepEqual(await tirer('analyse'), {});
  await pc.recevoir(a, () => pc.envoyer(id, { analyse: { decision: 'allow', raison: 'fixture' } }));
  assert.equal(cmd.lire(id).statut, 'a_confirmer');
  // Simule ici la confirmation utilisateur ; aucune instruction n'est exécutée.
  db.prepare("UPDATE pc_travaux SET statut='pret' WHERE id=?").run(id);
  const t = await tirer();
  assert.notEqual(t.action_id, a.action_id);
  panne = 'resultat';
  const travailler = async () => { effets++; await pc.envoyer(id, { sortie: 'résultat synthétique', code: 0 }); };
  await pc.recevoir(t, travailler, { attendreFin: true });
  assert.equal(readdirSync(dossier()).length, 1);
  assert.equal(audits, 1);
  db.close(); serveur(); pc = connecter();
  await pc.retransmettre();
  assert.equal(readdirSync(dossier()).length, 0);
  await pc.recevoir(t, travailler, { attendreFin: true });
  assert.equal(effets, 1); assert.equal(audits, 1); assert.equal(cmd.lire(id).sortie, 'résultat synthétique');
  const autre = { protocole: 1, action_id: t.action_id, tentative: randomUUID(), sortie: 'autre résultat' };
  assert.equal((await poster(id, autre)).ok, false);
  assert.equal((await poster(id, { sortie: 'ancien client' })).ok, false);
  const perdu = ajouter('pret', 'agent');
  const p = await tirer('protocole1');
  panne = 'prise';
  await assert.rejects(() => pc.recevoir(p, travailler), /perdue/);
  pc = connecter(); await pc.retransmettre();
  assert.equal(effets, 1); assert.match(cmd.lire(perdu).sortie, /résultat est inconnu/);
  const ancien = ajouter('pret', 'agent');
  assert.deepEqual(await tirer(''), { id: ancien, commande: 'fixture', dossier: null });
  assert.equal((await poster(ancien, { sortie: 'historique', code: 0 })).ok, true);
  const concurrent = ajouter('pret', 'agent');
  const ct = await tirer();
  const essais = [randomUUID(), randomUUID()];
  const accuses = await Promise.all(essais.map(tentative => poster(concurrent, {
    protocole: 1, action_id: ct.action_id, tentative, prise: true,
  })));
  assert.equal(accuses.filter(r => r.ok).length, 1);
  // L'entrée de l'appli prend un outil synthétique inconnu, puis renvoie son refus sans lancer de programme.
  const outil = ajouter('pret', 'pc_outil');
  db.prepare('UPDATE pc_travaux SET commande=? WHERE id=?').run('pcoutil:{"outil":"fixture_inconnue"}', outil);
  const jetonFichier = join(dir, 'jeton');
  writeFileSync(jetonFichier, 'fixture');
  const termine = Promise.withResolvers();
  let exe;
  const fetch = async (url, opts) => {
    const u = new URL(url);
    const corps = opts.body ? JSON.parse(opts.body) : null;
    const rep = await requete(opts.method || 'GET', u.pathname, corps, opts.headers['x-pc-capacites']);
    if (corps && !corps.prise && rep.ok) { exe.arreter(); termine.resolve(); }
    return { status: 200, json: async () => rep };
  };
  exe = executeur.creerExecuteur({ origin: 'http://fixture.invalid', jetonFichier, root: dir, racine: dir, fetch });
  const limite = setTimeout(() => termine.reject(new Error("L’appli n’a pas rendu le résultat")), 3000);
  try { exe.demarrer(); await termine.promise; } finally { exe.arreter(); clearTimeout(limite); }
  assert.match(cmd.lire(outil).sortie, /fixture_inconnue/);
  console.log('Routes NAS ↔ PC vérifiées : négociation, prise perdue, reconnexion SQLite/PC, résultat dupliqué, concurrence et ancien client.');
} finally { db?.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
