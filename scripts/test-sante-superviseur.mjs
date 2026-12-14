import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSanteProfonde } from '../server/sante-profonde.mjs';

const nom = 'jacquard-sonde-' + process.pid;
const socket = process.platform === 'win32' ? '\\\\.\\pipe\\' + nom : join(tmpdir(),nom);
const verifier = chemin => createSanteProfonde({socketSuperviseur:chemin,delaiSuperviseurMs:150,
  miniTour:async()=>'ok',delaiTourMs:30,mcp:async()=>({ok:true})}).verifier();
assert.equal((await verifier(null)).etat,'ok','Hors NAS, aucun superviseur requis');
function arret(s) {
  assert.equal(s.etat,'degrade','Superviseur indisponible signalé hors du verdict de déploiement');
  assert.match(s.controles.superviseur_codex.detail,/superviseur Codex arrêté/);
  assert.match(s.controles.superviseur_codex.detail,/systemctl --user start superviseur-codex.service/);
}
arret(await verifier(socket));
let repondre = false;
const clients = [];
const serveur = createServer({allowHalfOpen:true}, client=>{
  clients.push(client);
  client.on('data',()=>assert.fail('Aucune demande de tour pour la santé'));
  client.on('end',()=>{ if (repondre) client.end(); });
});
// Les tubes nommés Windows ne permettent pas la demi-fermeture des sockets Unix.
const windows = process.platform === 'win32';
if (windows) serveur.listen(0,'127.0.0.1');
else serveur.listen(socket);
await once(serveur,'listening');
const adresse = windows ? {host:'127.0.0.1',port:serveur.address().port} : socket;
try {
  arret(await verifier(adresse));
  repondre = true;
  const s = await verifier(adresse);
  assert.equal(s.etat,'ok','Le superviseur répond de nouveau');
  assert.equal(s.controles.superviseur_codex.ok,true);
  console.log('Santé superviseur absent, muet, rétabli et hors NAS OK');
} finally {
  for (const c of clients) c.destroy();
  serveur.close();
}
