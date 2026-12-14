// Banc local réel : aucun Electron, NAS, modèle ou réseau extérieur.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as pause } from 'node:timers/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import executeur from '../electron/executeur-pc.cjs';

if (process.platform !== 'win32') { console.log('Essai Job Object : Windows requis.'); process.exit(0); }
assert(executeur.CAPACITES.includes('duree_longue'));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-pc-longue-'));
const quote = s => "'" + s.replace(/'/g, "''") + "'";
const ctrl = new AbortController();
let port, pid;
try {
  const info = join(dir, 'pret.json'), script = join(dir, 'serveur.cjs');
  writeFileSync(script, `const http=require('node:http'),fs=require('node:fs');const s=http.createServer((q,r)=>r.end('banc-local'));s.listen(0,'127.0.0.1',()=>fs.writeFileSync(${JSON.stringify(info)},JSON.stringify({port:s.address().port,pid:process.pid})));setInterval(()=>console.log('journal borne'),100);`);
  let termine = false;
  // Le shell qui a lancé le serveur disparaît : le job doit garder son enfant
  // détaché sous contrôle jusqu'à Arrêter, même après la fin du shell.
  const commande = `Start-Process -FilePath ${quote(process.execPath)} -ArgumentList ${quote('"' + script + '"')} -WindowStyle Hidden -PassThru | ForEach-Object { Write-Output $_.Id }`;
  const travail = executeur.executer({ langage: 'powershell', commande, dossier: dir,
    duree_longue: true, dureeMax: 100, signal: ctrl.signal }).then(r => { termine = true; return r; });
  try {
    for (let i=0; i<200 && !existsSync(info) && !termine; i++) await pause(100);
    assert(existsSync(info), 'Serveur HTTP détaché démarré');
    ({ port, pid } = JSON.parse(readFileSync(info, 'utf8')));
    assert.equal(await (await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(2000) })).text(), 'banc-local');
    await pause(350); assert.equal(termine, false, 'Le mode volontaire dépasse la limite ordinaire et la fin du shell');
    ctrl.abort();
    const r = await Promise.race([travail, pause(15000, undefined, { ref: false }).then(() => { throw new Error('Arrêt trop lent'); })]);
    assert.equal(r.arrete, 'arrêtée à ta demande'); assert(r.sortie.length < 201000);
    assert.throws(() => process.kill(pid, 0), 'Le descendant a été tué');
    await assert.rejects(fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(2000) }));
    const socket = createServer(); await new Promise((ok, ko) => { socket.once('error', ko); socket.listen(port, '127.0.0.1', ok); });
    await new Promise(ok => socket.close(ok));
    console.log(`OK Windows : enfant détaché ${pid}, HTTP localhost ${port}, arrêt réel et port réutilisable.`);
  } finally { ctrl.abort(); await travail; }
  const borne = await executeur.executer({ langage: 'powershell', commande: `& ${quote(process.execPath)} -e ${quote("process.stdout.write('URL http://127.0.0.1:1234\\n'+'x'.repeat(300000)+'\\nDERNIER_LOG')")}`, dossier: dir, duree_longue: true });
  assert.equal(borne.code, 0, borne.sortie); assert(borne.sortie.length < 201000); assert.match(borne.sortie, /sortie coupée/);
  assert(borne.sortie.includes('URL http://127.0.0.1:1234'), 'URL initiale conservée'); assert(borne.sortie.slice(-2000).includes('DERNIER_LOG'), 'Dernier log conservé dans la fin de fenêtre');
  const ordinaire = await executeur.executer({ langage: 'powershell', commande: 'Start-Sleep -Seconds 5', dossier: dir, duree_longue: 'true', dureeMax: 100 });
  assert.equal(ordinaire.arrete, 'plus de 10 minutes', 'Une chaîne ne doit jamais lever la limite');
  const dejaArrete = new AbortController(); dejaArrete.abort();
  const annule = await executeur.executer({ langage: 'powershell', commande: 'throw "ne doit pas demarrer"', dossier: dir, duree_longue: true, signal: dejaArrete.signal });
  assert.equal(annule.duree_ms, 0);
  console.log('OK : fenêtre glissante bornée, URL initiale et dernier log conservés, booléen strict et signal annulé avant lancement.');
  // Simulation d'un crash du client : le superviseur ferme son job sans que le
  // client puisse appeler executer.stop().
  rmSync(info, { force: true });
  const workerPath = join(dir, 'client.cjs');
  const modulePath = fileURLToPath(new URL('../electron/executeur-pc.cjs', import.meta.url));
  writeFileSync(workerPath, `require(${JSON.stringify(modulePath)}).executer(${JSON.stringify({ langage: 'powershell', commande, dossier: dir, duree_longue: true })});`);
  const worker = spawn(process.execPath, [workerPath], { windowsHide: true, stdio: 'ignore' });
  try {
    for (let i=0; i<200 && !existsSync(info); i++) await pause(100);
    assert(existsSync(info)); const orphan = JSON.parse(readFileSync(info, 'utf8'));
    worker.kill('SIGKILL');
    let vivant = true;
    for (let i=0; i<100 && vivant; i++) { try { process.kill(orphan.pid, 0); await pause(100); } catch { vivant = false; } }
    assert.equal(vivant, false, 'La disparition du client doit tuer son serveur');
    await assert.rejects(fetch(`http://127.0.0.1:${orphan.port}`, { signal: AbortSignal.timeout(2000) }));
    console.log(`OK : client Node interrompu, serveur enfant ${orphan.pid} et port ${orphan.port} fermés.`);
  } finally { if (worker.exitCode === null) spawnSync('taskkill', ['/pid', String(worker.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); }
} finally {
  ctrl.abort();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
