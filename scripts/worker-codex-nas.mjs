// Un processus par tour. Le superviseur hôte fournit le conteneur, son espace PID,
// le profil en lecture et les sockets MCP individuelles autorisées par Jacquard.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';

// Chantier Git (11/12) : le superviseur a monté ce seul worktree et fixé son chemin. Le conteneur fait l'isolement ;
// Codex exécute ses commandes sans bac interne (Bubblewrap ne peut pas monter /proc ici).
const chantier = process.env.JACQUARD_CHANTIER_CWD || '';
const travail = chantier || '/tmp/travail';
const compte = '/tmp/compte';
const outils = ['jacquard', 'jacquard-fichiers'];
const flags = ['apps', 'plugins', ...(chantier ? [] : ['shell_tool', 'unified_exec', 'unified_exec_tty']), 'view_image', 'image_generation'];
const bac = chantier ? 'danger-full-access' : 'read-only';
export const sandboxesPermis = chantier ? ['read-only', 'workspace-write', 'danger-full-access', undefined] : ['read-only', undefined];

function objet(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function verifierChamps(obj, permis) {
  if (!objet(obj) || Object.keys(obj).some(k => !permis.includes(k))) throw Error('Paramètres RPC refusés.');
}

// Seules ces trames peuvent atteindre le serveur du fournisseur. Le client historique
// fournit un cwd de projet : la session de ce transport se déroule dans le dossier vide.
export function requeteWorker(message, etat) {
  verifierChamps(message, ['jsonrpc', 'id', 'method', 'params', 'error']);
  const { id, method, params = {} } = message;
  if (!method && objet(message.error) && id != null) {
    return { id, error: { code: -32601, message: 'Demande interactive refusée' } };
  }
  if (method !== 'initialized' && !Number.isSafeInteger(id)) throw Error('Identifiant RPC absent.');
  switch (method) {
    case 'initialize':
      return { id, method, params: { clientInfo: { name: 'jacquard', version: '1' }, capabilities: {} } };
    case 'initialized':
      return { method, params: {} };
    case 'account/read':
      return { id, method, params: { refreshToken: false } };
    case 'thread/start': {
      verifierChamps(params, ['cwd', 'model', 'modelProvider', 'sandbox', 'approvalPolicy', 'developerInstructions', 'ephemeral']);
      if (etat.filOuvert || !sandboxesPermis.includes(params.sandbox) ||
          !['openai', undefined].includes(params.modelProvider) || !['never', undefined].includes(params.approvalPolicy)) {
        throw Error('Ce conteneur accepte un seul fil.');
      }
      if (params.model != null && !/^[a-zA-Z0-9._-]{1,128}$/.test(params.model)) throw Error('Modèle invalide.');
      if (params.developerInstructions != null && typeof params.developerInstructions !== 'string') throw Error('Consigne invalide.');
      etat.filOuvert = true;
      return { id, method, params: { ...params, cwd: travail, modelProvider: 'openai', sandbox: bac, approvalPolicy: 'never', ephemeral: true } };
    }
    case 'mcpServerStatus/list':
      verifierChamps(params, ['threadId', 'serverName']);
      if (params.serverName && !etat.serveurs.includes(params.serverName)) throw Error('Serveur MCP inconnu.');
      break;
    case 'turn/start':
      verifierChamps(params, ['threadId', 'input', 'effort']);
      if (!etat.filOuvert || etat.tourLance || (etat.verification ? etat.serveurs.length !== 0 : !etat.serveurs.length) || !etat.fournisseur) throw Error('Génération refusée pour ce tour.');
      if (typeof params.threadId !== 'string' || !Array.isArray(params.input) || !params.input.length ||
          !params.input.every(p => { verifierChamps(p, ['type', 'text']); return p.type === 'text' && typeof p.text === 'string'; })) {
        throw Error('Seul le texte est accepté sur ce transport.');
      }
      etat.tourLance = true;
      break;
    case 'turn/interrupt':
      verifierChamps(params, ['threadId', 'turnId']);
      break;
    default:
      throw Error('Méthode refusée sur ce transport.');
  }
  return { id, method, params };
}

async function relais(nom) {
  if (!outils.includes(nom)) throw Error('Nom de relais inconnu.');
  const socket = net.connect('/tour/mcp-' + nom + '.sock');
  await once(socket, 'connect');
  process.stdin.pipe(socket).pipe(process.stdout);
  socket.on('error', () => { process.exitCode = 1; });
  socket.once('close', () => process.stdin.destroy());
}

async function proxyFournisseur() {
  const source = '/tour/fournisseur.sock';
  if (!existsSync(source)) return {};
  if (!lstatSync(source).isSocket()) throw Error('Proxy fournisseur invalide.');
  const proxy = http.createServer((_, rep) => { rep.writeHead(403); rep.end(); });
  proxy.on('connect', (req, client, head) => {
    if (!/^(api\.openai\.com|chatgpt\.com|auth\.openai\.com):443$/.test(req.url)) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
    }
    const amont = net.connect(source);
    const fermer = () => { client.destroy(); amont.destroy(); };
    amont.on('error', fermer);
    client.on('error', fermer);
    client.on('close', () => amont.destroy());
    amont.on('close', () => client.destroy());
    amont.once('connect', () => amont.write('CONNECT ' + req.url + '\n'));
    let reponse = Buffer.alloc(0);
    function lire(b) {
      reponse = Buffer.concat([reponse, b]);
      const fin = reponse.indexOf(10);
      if (fin < 0 && reponse.length < 16) return;
      if (fin !== 2 || reponse.subarray(0, fin).toString() !== 'OK') { fermer(); return; }
      amont.off('data', lire);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) amont.write(head);
      if (reponse.length > fin + 1) client.write(reponse.subarray(fin + 1));
      client.pipe(amont).pipe(client);
    }
    amont.on('data', lire);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  return { proxy, url: 'http://127.0.0.1:' + proxy.address().port };
}

// Borne en octets, même si le client coupe une trame JSON au milieu d'un caractère UTF-8.
async function transmettre(enfant, etat) {
  let parties = [], longueur = 0;
  for await (const bloc of process.stdin) {
    let debut = 0;
    while (debut < bloc.length) {
      const fin = bloc.indexOf(10, debut);
      const morceau = bloc.subarray(debut, fin < 0 ? bloc.length : fin);
      longueur += morceau.length;
      if (longueur > 8 * 1024 * 1024) throw Error('Trame RPC trop grande.');
      parties.push(morceau);
      if (fin < 0) break;
      const message = requeteWorker(JSON.parse(Buffer.concat(parties, longueur).toString('utf8')), etat);
      parties = []; longueur = 0;
      if (!enfant.stdin.write(JSON.stringify(message) + '\n')) await once(enfant.stdin, 'drain');
      debut = fin + 1;
    }
  }
  enfant.stdin.end();
}

async function demarrer() {
  if (!existsSync('/.dockerenv') || process.getuid() !== 1000 || existsSync('/var/run/docker.sock')) {
    throw Error('Environnement du worker non conforme.');
  }
  const serveurs = [];
  for (const nom of readdirSync('/tour')) {
    if (!nom.startsWith('mcp-') || !nom.endsWith('.sock')) continue;
    const service = nom.slice(4, -5);
    if (!outils.includes(service) || !lstatSync('/tour/' + nom).isSocket()) throw Error('Socket MCP invalide.');
    serveurs.push(service);
  }
  const verification = process.env.JACQUARD_VERIFICATION === '1';
  if (verification && (chantier || serveurs.length)) throw Error('Contrôle avec outils ou chantier interdit.');
  if (chantier) { if (!lstatSync(chantier).isDirectory()) throw Error('Chantier absent.'); }
  else mkdirSync(travail, { mode: 0o700 });
  mkdirSync(compte, { mode: 0o700 });
  symlinkSync('/identite/auth.json', compte + '/auth.json');
  const { proxy, url } = await proxyFournisseur();
  if (Object.values(networkInterfaces()).flat().some(i => !i.internal)) throw Error('Le worker exige un réseau privé.');
  const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: compte, CODEX_HOME: compte,
    ...(chantier ? { GIT_AUTHOR_NAME: 'Jacquard (agent)', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard',
      GIT_COMMITTER_EMAIL: 'jacquard@localhost', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0', GIT_TERMINAL_PROMPT: '0' } : {}),
    ...(url ? { HTTPS_PROXY: url, HTTP_PROXY: url, NO_PROXY: '127.0.0.1,localhost' } : {}) };
  const args = flags.flatMap(f => ['--disable', f]);
  args.push('-c', 'analytics.enabled=false', '-c', 'web_search="disabled"');
  for (const nom of serveurs) {
    const prefixe = 'mcp_servers.' + nom + '.';
    for (const option of ['command=' + JSON.stringify(process.execPath),
      'args=' + JSON.stringify(['/worker.mjs', '--relais', nom]),
      'env_vars=[]', 'default_tools_approval_mode="approve"', 'startup_timeout_sec=30', 'tool_timeout_sec=2400']) {
      args.push('-c', prefixe + option);
    }
  }
  args.push('app-server', '--listen', 'stdio://');
  const enfant = spawn('codex', args, { cwd: travail, env, stdio: ['pipe', 'pipe', 'inherit'] });
  enfant.stdout.pipe(process.stdout);
  const fin = once(enfant, 'close');
  enfant.stdin.on('error', () => enfant.kill());
  process.once('SIGTERM', () => enfant.kill());
  try {
    await Promise.race([fin, transmettre(enfant, { serveurs, verification, fournisseur: Boolean(url), filOuvert: false, tourLance: false })]);
    const [code] = await fin;
    process.exitCode = code ?? 1;
  } finally {
    enfant.kill();
    proxy?.close();
    process.stdin.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv[2] === '--relais') await relais(process.argv[3]);
    else await demarrer();
  } catch (e) {
    console.error('Worker Codex : ' + e.message);
    process.exitCode = 1;
  }
}
