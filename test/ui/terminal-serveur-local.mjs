import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright';
import executeur from '../../electron/executeur-pc.cjs';
import { createCommandesPC } from '../../server/commandes-pc.mjs';

// Edge et serveur HTTP enfant réels. L'authentification et le transport PC sont simulés en mémoire.
const web = new URL('../../web/', import.meta.url);
const origine = 'http://jacquard.test';
const projet = { id: 'jacquard', name: 'Projet témoin' };
const fil = { id: 'fil', project_id: projet.id, title: 'Site de test' };
const commande = 'node site.cjs';
const langage = process.platform === 'win32' ? 'powershell' : 'bash';
const contenu = ['```' + langage, commande, '```'].join('\n');
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, project_id TEXT, thread_id TEXT, commande TEXT NOT NULL, dossier TEXT, statut TEXT NOT NULL DEFAULT 'pret', sortie TEXT, code INTEGER, cree_le TEXT NOT NULL, fini_le TEXT);
CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id TEXT, role TEXT, content TEXT)`);
db.prepare('INSERT INTO messages VALUES (1, ?, ?, ?)').run(fil.id, 'assistant', contenu);
const dossier = await mkdtemp(join(tmpdir(), 'jacquard-terminal-ui-'));
const navigateur = await chromium.launch({ executablePath: process.env.PW_CHROME || undefined });
const ctrl = new AbortController();
let execution, executions = 0, adresse, arretee;
try {
  await writeFile(join(dossier, 'site.cjs'), `const s=require('node:http').createServer((q,r)=>r.end('site témoin'));
s.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+s.address().port));`);
  const pc = { associe: true, en_ligne: true, os: process.platform === 'win32' ? 'windows' : 'linux',
    capacites: ['analyse', 'langages', 'arret', 'partiel', 'duree_longue'] };
  const commandes = createCommandesPC({ db, emit: () => {}, audit: () => {}, pc: () => pc });
  const page = await navigateur.newPage({ serviceWorkers: 'block' });
  const erreurs = [];
  page.on('console', m => { if (m.type() === 'error') erreurs.push(m.text()); });
  const api = {
    '/api/login/etat': { connecte: true, moi: { id: 'proprio', role: 'admin', racine: projet.id, nom: 'Test' } },
    '/api/projects': [projet], '/api/projects/jacquard': { project: projet, chemin: [projet], enfants: [], fils: [], threads: [fil], tasks: [], taches: [], donnees: [] },
    '/api/threads/fil': { thread: fil, messages: [{ id: 1, thread_id: fil.id, created_at: new Date().toISOString(), author: 'codex', role: 'assistant', content: contenu }] },
    '/api/pc': pc, '/api/envois': [], '/api/recents': { fils: [], compteurs: {} }, '/api/activity': [], '/api/tasks': [], '/api/demandes': [], '/api/regles': { niveaux: {}, architectures: {} },
  };
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()), p = u.pathname;
    if (u.origin !== origine) return route.abort();
    if (route.request().headers().accept === 'text/event-stream') return route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' });
    if (p.startsWith('/api/pc/commande')) {
      let statut, json;
      await commandes.routes({ req: { method: route.request().method(), url: p + u.search, headers: {} }, res: {}, p,
        U: { id: 'proprio' }, readBody: async () => route.request().postDataJSON() || {}, json: (_, code, corps) => { statut = code; json = corps; },
        owns: (_, id) => id === projet.id, threadDe: id => id === fil.id && fil });
      if (p === '/api/pc/commande' && statut < 300) {
        const analyse = commandes.prochain(pc.capacites);
        commandes.retour(analyse.id, { analyse: { decision: 'allow', os: pc.os, dossier } });
      } else if (p.endsWith('/executer') && statut < 300) {
        const t = commandes.prochain(pc.capacites);
        assert.equal(t.duree_longue, true);
        executions++;
        execution = executeur.executer({ ...t, dossier, signal: ctrl.signal, surSortie(sortie) {
          commandes.retour(t.id, { partiel: true, sortie });
          adresse = sortie.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        } }).then(r => commandes.retour(t.id, r));
      } else if (p.endsWith('/arreter') && statut < 300) {
        assert.equal(json.arret, true); ctrl.abort(); arretee = true;
      }
      return route.fulfill({ status: statut, json });
    }
    if (p.startsWith('/api/')) return route.fulfill({ json: api[p] ?? {} });
    const nom = p.slice(1) || 'index.html';
    try { return await route.fulfill({ contentType: nom.endsWith('.js') ? 'text/javascript' : nom.endsWith('.css') ? 'text/css' : 'text/html', body: await readFile(new URL(nom, web)) }); }
    catch { return route.fulfill({ status: 404 }); }
  });
  await page.goto(origine + '/#/p/jacquard/t/fil', { waitUntil: 'domcontentloaded' });
  await page.locator('.cmd-exec').click();
  await page.getByLabel('Garder en cours jusqu’à l’arrêt manuel').check();
  assert.equal(executions, 0);
  await page.locator('#cmd-modal [data-oui]').click();
  const panneau = page.locator('#terminal-fil');
  await panneau.waitFor();
  await panneau.getByText(/http:\/\/127\.0\.0\.1:\d+/).first().waitFor({ timeout: 30000 });
  assert.equal(await (await fetch(adresse)).text(), 'site témoin');

  await page.locator('#nav-direct-btn').click();
  await panneau.waitFor({ state: 'hidden' });
  await page.locator('#nav-pane').waitFor();
  await page.getByRole('button', { name: 'Terminal du fil', exact: true }).click();
  await panneau.waitFor();
  await page.locator('#nav-pane').waitFor({ state: 'hidden' });
  await panneau.getByRole('button', { name: /fermer|replier|masquer/i }).first().click();
  await panneau.waitFor({ state: 'hidden' });
  assert.equal(await (await fetch(adresse)).text(), 'site témoin');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Voir le terminal', exact: true }).click();
  await panneau.waitFor();
  assert.equal(executions, 1);
  assert.deepEqual(erreurs, []);
  if (process.env.CAPTURE_TERMINAL) await page.screenshot({ path: process.env.CAPTURE_TERMINAL });
  await panneau.getByRole('button', { name: /^Arrêter\b/ }).click();
  await execution;
  assert.ok(arretee);
  await assert.rejects(() => fetch(adresse));
  console.log('Edge : proposition confirmée, serveur HTTP joignable panneau replié, terminal retrouvé après rechargement, arrêt ciblé et port libéré.');
} finally {
  ctrl.abort();
  await execution;
  await navigateur.close();
  db.close();
  await rm(dossier, { recursive: true, force: true });
}
