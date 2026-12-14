import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, cpSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { runLines } from '../server/providers/proc.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-parcours-tours-'));
let service, db, journal = '', cookie = '', repondre = false;
let toursModele = 0;
const modele = createServer(async (req, res) => {
  for await (const chunk of req) { /* consommer la requête avant la réponse */ }
  if (!req.url.endsWith('/chat/completions')) {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ data: [{ id: 'faux' }] }));
  }
  toursModele++;
  if (repondre) {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"Reprise confirmée."}}]}\n\ndata: [DONE]\n\n');
  }
});
async function attendre(condition, description) {
  const fin = Date.now() + 18000;
  while (Date.now() < fin) {
    if (await condition()) return;
    await pause(60);
  }
  throw Error(description + '\n' + journal.slice(-1400));
}
async function ecouter(serveur) {
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return serveur.address().port;
}
try {
  // Sortie de la vraie CLI et absence de sortie après interruption.
  const ac = new AbortController();
  let enfant, confirme = false;
  for await (const ligne of runLines(process.execPath, ['-e', 'console.log("PRET");setInterval(()=>{},1000)'], {
    signal: ac.signal, onChild: p => { enfant = p; p.on('exit', () => { confirme = true; }); },
  })) {
    assert.equal(ligne, 'PRET');
    ac.abort();
  }
  assert.ok(confirme);
  assert.throws(() => process.kill(enfant.pid, 0), { code: 'ESRCH' });

  // Instance sur deux ports libres avec un seul fournisseur, limité à la boucle locale.
  const portModele = await ecouter(modele), reservation = createServer();
  const port = await ecouter(reservation);
  await new Promise(resolve => reservation.close(resolve));
  const home = join(dir, 'home'), data = join(dir, 'data'), base = 'http://127.0.0.1:' + port;
  mkdirSync(home); mkdirSync(data);
  cpSync(join(root, 'config'), join(dir, 'config'), { recursive: true,
    filter: path => !/local\.yaml/i.test(path) });
  writeFileSync(join(dir, 'config/fournisseurs.yaml'), 'defaut: lmstudio\nfournisseurs:\n  - id: lmstudio\n    nom: Test\n    type: openai-local\n    local: true\n    modele_defaut: faux\n    url: http://127.0.0.1:' + portModele + '/v1\n');
  for (const nom of ['server','web','scripts','prompts','plugin','docs','node_modules','modeles']) {
    symlinkSync(join(root, nom), join(dir, nom), 'junction');
  }
  async function api(route, method = 'GET', body) {
    const r = await fetch(base + route, { method, headers: {
      'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}),
    }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    const sess = r.headers.get('set-cookie');
    if (sess) cookie = sess.split(';')[0];
    const obj = await r.json();
    assert.ok(r.ok, route + ' ' + r.status + ' ' + JSON.stringify(obj));
    return obj;
  }
  async function demarrer() {
    service = spawn(process.execPath, ['--preserve-symlinks-main','--preserve-symlinks', join(dir,'server/index.mjs')], {
      cwd: dir, windowsHide: true, stdio: ['ignore','pipe','pipe'],
      env: { ...process.env, HOME: home, USERPROFILE: home, JACQUARD_TEST_DIR: data,
        JACQUARD_TEST_REEL: '', JACQUARD_PORT: String(port), JACQUARD_ACCORDS_RELANCER: '0' },
    });
    service.stderr.on('data', x => { journal += x; });
    service.stdout.on('data', x => { journal += x; });
    await attendre(async () => {
      if (service.exitCode != null) throw Error(journal);
      try { return (await fetch(base + '/api/login/etat')).ok; } catch { return false; }
    }, 'démarrage du serveur');
    await api('/api/login','POST',{ identifiant: 'proprio', nom: 'M', phrase: 'phrase temporaire du parcours' });
  }
  async function interrompreService() {
    const fin = once(service, 'exit');
    service.kill('SIGKILL');
    await fin;
    service = null;
  }
  await demarrer();
  const { project } = await api('/api/projects','POST',{name:'Essai des tours',rediger:false});
  const fil = await api('/api/threads','POST',{project_id:project.id});
  const route = '/api/threads/' + fil.id;
  const message = text => api(route + '/messages','POST',{ text, sel:'lmstudio:faux' });
  db = new DatabaseSync(join(data, 'jacquard.db'), { readOnly: true });
  const tours = () => db.prepare('select * from tours where thread_id=? order by id').all(fil.id);
  await message('Premier témoin.');
  await attendre(() => toursModele > 0, 'premier appel du modèle local');
  assert.deepEqual(await api(route + '/stop','POST'), { ok:true, etat:'interrompu' });
  assert.equal(tours()[0].etat,'arrete');
  await message('Second témoin.');
  await attendre(() => toursModele >= 2 && tours().at(-1)?.etat === 'en_cours', 'second tour en cours');
  const coupe = tours().at(-1).id;
  await interrompreService();
  repondre = true;
  await demarrer();
  await attendre(() => tours().some(t => t.reprise_de === coupe && t.etat === 'fini'), 'reprise durable après coupure');
  assert.equal(tours().filter(t => t.reprise_de === coupe).length, 1);
  assert.ok(db.prepare("select id from messages where thread_id=? and role='user' and content=?").get(fil.id,'Second témoin.'));
  await interrompreService();
  console.log('CLI sortie, arrêt HTTP confirmé, message conservé et reprise unique après coupure du serveur.');
} finally {
  if (service && service.exitCode == null && service.signalCode == null) {
    const ferme = once(service, 'exit');
    service.kill(); await ferme;
  }
  db?.close();
  modele.closeAllConnections(); modele.close();
  rmSync(dir, {recursive:true,force:true,maxRetries:5,retryDelay:100});
}
