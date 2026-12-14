// Service hôte. Le serveur Jacquard possède le socket privé. Aucun chemin, binaire,
// argument Docker ou identifiant de compte ne provient du message d'un fil.
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { constants, chmodSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { argumentsTour, lireConfigChantiers, arreterTourGit, verifierVerrous, planChantier } from './chantier-codex-nas.mjs';

const exec = promisify(execFile);
const docker = async (...args) => (await exec('docker', args, { timeout: 30000, maxBuffer: 1024 * 1024 })).stdout.trim();
const [racine, identite, seccomp, worker, configChantiers] = process.argv.slice(2).map(p => resolve(p));
if (!worker || process.argv.length < 6 || process.argv.length > 7) throw Error('Arguments attendus : ipc, auth.json, profil seccomp, worker [, chantiers.json].');
// Chantiers Git (11/12) : racines et correspondances déclarées par l'hôte. Sans ce fichier, aucun tour de chantier.
const chantiers = configChantiers ? lireConfigChantiers(configChantiers) : null;
const chantiersActifs = new Set();
const uid = 1000;
const racineStat = lstatSync(racine);
if (racine !== realpathSync(racine) || !racineStat.isDirectory() || racineStat.uid !== uid ||
    (racineStat.mode & 0o077) !== 0 || process.getuid() !== uid) throw Error('Répertoire IPC privé et superviseur de même utilisateur requis.');
for (const fichier of [identite, seccomp, worker, ...(configChantiers ? [configChantiers] : [])]) {
  if (fichier !== realpathSync(fichier) || !lstatSync(fichier).isFile() || /[,\r\n]/.test(fichier)) throw Error('Fichier de configuration hôte invalide.');
}
const image = await docker('image', 'inspect', 'jacquard:local', '--format', '{{.Id}}');
if (!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Image Jacquard non identifiable.');
const label = 'jacquard.superviseur-codex=' + createHash('sha256').update(racine).digest('hex');
const socket = join(racine, 'socket');
const prive = '/tmp/jacquard-codex-' + label.slice(-16);
const service = process.env.JACQUARD_CONTENEUR_SERVICE || 'jacquard';
if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(service)) throw Error('Nom de service invalide.');
const actifs = new Map();
const domaines = new Set(['api.openai.com', 'chatgpt.com', 'auth.openai.com']);
const ipv4Publique = a => net.isIPv4(a) && !/^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.(?:18|19)|22[4-9]|23\d|24\d|25[0-5])(?:\.|$)/.test(a);

// Aucun réseau dans le conteneur. CONNECT conserve le TLS de bout en bout, y
// compris pendant les réponses longues. Une connexion inactive est libérée.
async function ouvrirProxy(chemin) {
  const connexions = new Set();
  const serveur = net.createServer(client => {
    if (connexions.size >= 16) { client.destroy(); return; }
    connexions.add(client);
    let entete = '', amont;
    const fermer = () => { connexions.delete(client); client.destroy(); amont?.destroy(); };
    client.on('close', fermer).on('error', fermer).setTimeout(10000, fermer);
    async function lire(bloc) {
      entete += bloc.toString('ascii');
      if (entete.length > 128) return fermer();
      if (!entete.includes('\n')) return;
      client.off('data', lire).pause();
      const nom = /^CONNECT ([a-z0-9.-]+):443\n$/.exec(entete)?.[1];
      if (!domaines.has(nom)) { client.end('REFUS\n'); return; }
      try {
        const adresses = await lookup(nom, {all: true, family: 4});
        const adresse = adresses.find(a => ipv4Publique(a.address));
        if (!adresse || client.destroyed) return fermer();
        amont = net.connect(443, adresse.address);
        amont.on('error', fermer).on('close', fermer);
        amont.once('connect', () => {
          client.setTimeout(600000);
          client.write('OK\n');
          client.pipe(amont).pipe(client);
        });
      } catch { fermer(); }
    }
    client.on('data', lire);
  });
  await new Promise((ok, ko) => serveur.once('error', ko).listen(chemin, ok));
  chmodSync(chemin, 0o600);
  return () => { for (const c of connexions) c.destroy(); serveur.close(); };
}

// Le chemin du relais est interprété uniquement dans le système de fichiers du
// service, avec ses droits. Le broker Docker hôte ne s'y connecte jamais.
const relaisService = `
const net=require('node:net'), fs=require('node:fs');
const nom=process.argv[1];
const stat=fs.lstatSync(nom);
if(!stat.isSocket() || stat.uid!==1000) process.exit(1);
const s=net.connect(nom);
process.stdin.pipe(s); s.pipe(process.stdout);
process.stdin.on('end',()=>s.destroy()); process.stdout.on('error',()=>s.destroy());
s.on('error',()=>process.exit(1)); s.on('close',()=>process.exit(0));
`;
async function ouvrirRelais(chemin, cible) {
  const connexions = new Set();
  const serveur = net.createServer(client => {
    if (connexions.size >= 8) { client.destroy(); return; }
    const enfant = spawn('docker', ['exec','-i','--user','1000:10', service, 'node','-e', relaisService, cible],
      {stdio:['pipe','pipe','ignore']});
    const fermer = () => { connexions.delete(fermer); client.destroy(); enfant.stdin.end(); };
    connexions.add(fermer);
    enfant.on('error', fermer).once('close', fermer);
    enfant.stdin.on('error', fermer);
    client.on('close', fermer).on('error', fermer);
    client.pipe(enfant.stdin);
    enfant.stdout.pipe(client);
  });
  await new Promise((ok, ko) => serveur.once('error', ko).listen(chemin, ok));
  return () => { for (const fermer of connexions) fermer(); serveur.close(); };
}

// Ouvrir composant par composant sans suivre de lien, puis copier depuis le
// descripteur déjà validé. Docker ne reçoit aucun chemin contrôlé par le service.
async function copierIdentite(destination) {
  let fd = await open('/', constants.O_DIRECTORY);
  let contenu;
  try {
    const composants = identite.split('/').filter(Boolean);
    for (const [i, composant] of composants.entries()) {
      const options = constants.O_NOFOLLOW | (i + 1 < composants.length ? constants.O_DIRECTORY : constants.O_NONBLOCK);
      const suivant = await open('/proc/self/fd/' + fd.fd + '/' + composant, options);
      await fd.close();
      fd = suivant;
    }
    const stat = await fd.stat();
    if (!stat.isFile() || stat.uid !== uid || stat.nlink !== 1 || stat.size > 128 * 1024) throw Error('Profil non conforme.');
    contenu = Buffer.alloc(stat.size);
    if ((await fd.read(contenu,0,stat.size,0)).bytesRead !== stat.size) throw Error('Profil en cours de modification.');
    const copie = await open(destination, 'wx', 0o400);
    try { await copie.writeFile(contenu); } finally { await copie.close(); }
  } finally { contenu?.fill(0); await fd.close(); }
}

// Ne jamais détruire le socket d'un autre superviseur vivant.
try {
  const etat = lstatSync(socket);
  if (!etat.isSocket() || etat.uid !== uid) throw Error('Entrée IPC inattendue.');
  const mort = await new Promise(resolve => {
    const sonde = net.connect(socket);
    sonde.once('connect', () => { sonde.destroy(); resolve(false); });
    sonde.once('error', e => resolve(e.code === 'ECONNREFUSED'));
  });
  if (!mort || lstatSync(socket).ino !== etat.ino) throw Error('Superviseur déjà actif.');
  unlinkSync(socket);
} catch (e) { if (e.code !== 'ENOENT') throw e; }

let pret = false;
const serveur = net.createServer({ pauseOnConnect: true }, client => {
  client.on('error', () => client.destroy());
  if (!pret || actifs.size >= 4) { client.destroy(); return; }
  const nom = 'jacquard-codex-' + randomUUID();
  let staging, enfant, sorti = false, creation, lancement, nettoyage, plan = null;
  const relais = [];
  const fermer = () => {
    if (nettoyage) return nettoyage;
    sorti = true;
    client.destroy();
    nettoyage = (async () => {
      // Une déconnexion peut survenir pendant docker create.
      try { await lancement; } catch {}
      for (const fermer of relais) fermer();
      enfant?.kill();
      try {
        const v = await arreterTourGit(plan, !!enfant, async () => {
          if (creation) await docker('rm', '-f', nom);
        });
        if (v.length) console.error('Chantier ' + plan.branche + ' : ' + v.length + ' verrou(s) Git retiré(s).');
        if (plan) chantiersActifs.delete(plan.branche);
      } catch {
        // Si Docker ne confirme pas l'arrêt, maintenir le chantier réservé jusqu'au redémarrage contrôlé.
        console.error('Arrêt ou verrous à vérifier pour ' + nom + (plan ? ' ' + plan.branche : ''));
      }
      actifs.delete(nom);
      if (staging) await rm(staging, {recursive:true, force:true}).catch(() => console.error('Dossier privé à vérifier pour ' + nom));
    })();
    return nettoyage;
  };
  actifs.set(nom, fermer);
  client.once('close', fermer).setTimeout(10000, () => client.destroy());
  let debut = Buffer.alloc(0);
  async function recevoir(bloc) {
    const fin = bloc.indexOf(10);
    if (debut.length + (fin < 0 ? bloc.length : fin) > 160) return client.destroy();
    debut = Buffer.concat([debut, fin < 0 ? bloc : bloc.subarray(0, fin)]);
    if (fin < 0) return;
    client.pause().off('data', recevoir);
    if (fin + 1 < bloc.length) client.unshift(bloc.subarray(fin + 1));
    client.setTimeout(0);
    lancement = (async () => {
      const objet = JSON.parse(debut);
      const cles = Object.keys(objet).sort().join();
      const verification = cles === 'tour,verification' && objet.verification === true && process.env.JACQUARD_VERIFICATION_NAS === '1';
      if ((!verification && !['tour', 'chantier,tour'].includes(cles)) || typeof objet.tour !== 'string' || !/^tour-[a-zA-Z0-9]{6}$/.test(objet.tour)) throw Error('Demande de tour invalide.');
      if ('chantier' in objet) {
        if (!chantiers) throw Error('Chantiers non configurés sur cet hôte.');
        const p = planChantier(chantiers, objet.chantier, { uid });
        // Un seul tour à la fois par chantier : deux tours n'écrivent jamais dans le même worktree.
        if (chantiersActifs.has(p.branche)) throw Error('Chantier déjà occupé.');
        chantiersActifs.add(p.branche);
        plan = p;
      }
      const tour = join(racine, objet.tour);
      const stat = lstatSync(tour);
      if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077)) throw Error('Tour non privé.');
      staging = await mkdtemp(join(prive, 'tour-'));
      const source = join(staging, 'sockets');
      await mkdir(source, {mode:0o700});
      await copierIdentite(join(staging, 'auth.json'));
      if (plan) { const f = await open(join(staging, 'vide'), 'wx', 0o444); await f.close(); }
      for (const fichier of ['mcp-jacquard.sock', 'mcp-jacquard-fichiers.sock']) {
        let s;
        try { s = lstatSync(join(tour, fichier)); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
        if (!s.isSocket() || s.uid !== uid) throw Error('Relais non conforme.');
        relais.push(await ouvrirRelais(join(source,fichier), join('/app/data/superviseur-codex', objet.tour, fichier)));
      }
      if (verification && relais.length) throw Error('Aucun outil pour le contrôle indépendant.');
      if (verification || relais.length) relais.push(await ouvrirProxy(join(source, 'fournisseur.sock')));
      if (sorti) return;
      if (plan) verifierVerrous(plan);
      creation = docker('create', ...argumentsTour({ nom, label, seccomp, source, auth: join(staging, 'auth.json'), worker, plan, vide: join(staging, 'vide') }),
        ...(verification ? ['-e', 'JACQUARD_VERIFICATION=1'] : []), '--entrypoint', 'node', image, '/worker.mjs');
      await creation;
      if (sorti) return;
      if (plan) verifierVerrous(plan);
      enfant = spawn('docker', ['start', '-ai', nom], {stdio: ['pipe', 'pipe', 'pipe']});
      enfant.stdin.on('error', () => client.destroy());
      enfant.stderr.resume(); // Les erreurs du fournisseur peuvent contenir du contenu du fil.
      enfant.on('error', () => client.destroy());
      enfant.stdout.pipe(client, {end: false});
      enfant.once('close', () => client.end());
      client.pipe(enfant.stdin);
    })();
    try { await lancement; } catch (e) {
      // Ne pas journaliser de texte du client ni le contenu de la configuration.
      console.error('Lancement du tour refusé (' + (e.code || e.name) + ').');
      await fermer();
    }
  }
  client.on('data', recevoir).resume();
});
process.umask(0o077);
// Réserver le socket avant le nettoyage pour qu'un deuxième superviseur ne
// puisse pas supprimer des tours créés par le premier au démarrage.
await new Promise((ok, ko) => serveur.once('error', ko).listen(socket, ok));
const anciens = (await docker('ps', '-aq', '--filter', 'label=' + label)).split(/\s+/).filter(Boolean);
for (const id of anciens) if (/^[0-9a-f]{12,64}$/.test(id)) await docker('rm', '-f', id);
await mkdir(prive, {recursive:true, mode:0o700});
const etatPrive = lstatSync(prive);
if (!etatPrive.isDirectory() || etatPrive.uid !== uid || (etatPrive.mode & 0o077)) throw Error('Zone hôte privée requise.');
for (const entree of await readdir(prive)) {
  if (/^tour-[a-zA-Z0-9]{6}$/.test(entree)) await rm(join(prive,entree), {recursive:true,force:true});
}
pret = true;
console.log('SUPERVISEUR_PRET image=' + image);
async function arreter() {
  serveur.close();
  await Promise.allSettled([...actifs.values()].map(fermer => fermer()));
}
process.once('SIGINT', arreter);
process.once('SIGTERM', arreter);
