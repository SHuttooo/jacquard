// Création d'un service du NAS par Jacquard (07/12/2026, outil docker_nas, action creer_service) : composeService (pur),
// composeur (faux Docker, faux compose, faux disque, fausse horloge), gardien (classes, carte obligatoire) et outil
// docker_nas (carte, exécution après accord). Aucun vrai Docker.
//   node --no-warnings scripts/test-docker-creer-service.mjs
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const rejette = async (n, p, re) => { try { await p; check(n, false, 'pas d’erreur'); } catch (e) { check(n, re.test(e.message), e.message); } };
const leve = (n, f, re) => { try { f(); check(n, false, 'accepté'); } catch (e) { check(n, re.test(e.message), e.message); } };

const { composeService, createComposeur, RESEAU_SERVICES } = await imp('docker-composeur.mjs');
const { createGardien } = await imp('docker-gardien.mjs');
const { createDockerNas, phraseCarte, ACTIONS_DOCKER } = await imp('docker-nas.mjs');

const D0 = { nom: 'uptime-kuma', image: 'louislam/uptime-kuma:1.23.16', memoire_mo: 256, env: { TZ: 'Europe/Paris' }, volumes: [{ source: 'data', cible: '/app/data' }], but: 'surveiller les services' };

// ---------- 1. composeService : le compose écrit par Jacquard ----------
{
  const s = composeService(D0);
  const y = YAML.parse(s.texte), sv = y.services?.['uptime-kuma'];
  check('dossier apps/<nom>, fichier docker-compose.yml', s.dossier === '/volume1/docker/apps/uptime-kuma' && s.fichier === '/volume1/docker/apps/uptime-kuma/docker-compose.yml');
  check('un seul service, nom de conteneur = nom', Object.keys(y.services).length === 1 && sv.container_name === 'uptime-kuma');
  check(`réseau ${RESEAU_SERVICES} externe seulement`, JSON.stringify(sv.networks) === '["nas_default"]' && y.networks?.nas_default?.external === true && Object.keys(y.networks).length === 1);
  check('aucun port publié (ni ports, ni expose, ni network_mode)', !('ports' in sv) && !('expose' in sv) && !('network_mode' in sv));
  check('mem_limit posé, no-new-privileges, ni privilège ni capacité', sv.mem_limit === '256m' && sv.security_opt.includes('no-new-privileges:true') && !sv.privileged && !sv.cap_add && !sv.devices);
  check('montage relatif sous le dossier du service', JSON.stringify(sv.volumes) === '["./data:/app/data"]');
  check('variables et étiquette de Jacquard', sv.environment.TZ === 'Europe/Paris' && sv.labels['jacquard.cree_par'] === 'jacquard' && /surveiller/.test(sv.labels['jacquard.but']));
  check('résumé de carte : image, mem_limit, réseau, aucun port', /image louislam\/uptime-kuma:1\.23\.16/.test(s.resume) && /mem_limit 256m/.test(s.resume) && /nas_default/.test(s.resume) && /aucun port publié/.test(s.resume), s.resume);
  leve('nom interdit (vaultwarden-2) refusé', () => composeService({ ...D0, nom: 'vaultwarden-2' }), /réservé \(classe interdit\)/);
  leve('nom d’infrastructure (caddy) refusé', () => composeService({ ...D0, nom: 'caddy' }), /réservé \(classe infra\)/);
  leve('nom de Jacquard (jacquard-outil) refusé', () => composeService({ ...D0, nom: 'jacquard-outil' }), /réservé/);
  leve('nom du labo (jacquard-lab-x) refusé', () => composeService({ ...D0, nom: 'jacquard-lab-x' }), /réservé/);
  leve('nom invalide (majuscules, ../) refusé', () => composeService({ ...D0, nom: '../etc' }), /nom de service invalide/);
  leve('port publié refusé', () => composeService({ ...D0, ports: [{ hote: 8080, conteneur: 3001 }] }), /aucun port publié/);
  leve('image sans version refusée', () => composeService({ ...D0, image: 'louislam/uptime-kuma' }), /avec sa version/);
  leve('image « latest » refusée', () => composeService({ ...D0, image: 'louislam/uptime-kuma:latest' }), /avec sa version/);
  check('image par empreinte acceptée', /@sha256:/.test(composeService({ ...D0, image: `louislam/uptime-kuma@sha256:${'a'.repeat(64)}` }).texte));
  leve('mémoire absente refusée', () => composeService({ ...D0, memoire_mo: undefined }), /memoire_mo obligatoire/);
  leve('mémoire au-delà de 4096 Mo refusée', () => composeService({ ...D0, memoire_mo: 8192 }), /de 32 à 4096/);
  leve('montage qui sort du dossier refusé', () => composeService({ ...D0, volumes: [{ source: '../vaultwarden', cible: '/x' }] }), /montage hors de/);
  leve('montage vers /etc refusé', () => composeService({ ...D0, volumes: [{ source: 'x', cible: '/etc' }] }), /montage refusé/);
  leve('socket Docker refusé', () => composeService({ ...D0, volumes: [{ source: 'x', cible: '/var/run/docker.sock' }] }), /montage refusé/);
  leve('variable sur plusieurs lignes refusée (injection YAML)', () => composeService({ ...D0, env: { A: 'x\n    privileged: true' } }), /une seule ligne/);
}

// ---------- 2. Composeur : vérification, création, santé, retour arrière ----------
function monde({ sante = 'healthy', configCode = 0, deja = false } = {}) {
  let t = 0; const disque = new Map(), dossiers = new Set(), cmds = []; const cs = {};
  if (deja) cs['uptime-kuma'] = { Name: '/uptime-kuma', State: { Running: true, Status: 'running' } };
  const docker = async (m, p) => {
    const x = /^\/containers\/([^/?]+)\/json$/.exec(p);
    if (x) { const c = cs[decodeURIComponent(x[1])]; return c ? { status: 200, buf: Buffer.from(JSON.stringify(c)) } : { status: 404, buf: Buffer.from('{"message":"No such container"}') }; }
    return { status: 404, buf: Buffer.from('{}') };
  };
  const compose = async args => {
    cmds.push(args.join(' '));
    if (args.includes('config')) return { code: configCode, sortie: configCode ? 'network nas_default: erreur' : '' };
    if (args.includes('up')) { cs['uptime-kuma'] = { Name: '/uptime-kuma', RestartCount: 0, State: { Running: true, Status: 'running', Health: { Status: sante } } }; return { code: 0, sortie: '' }; }
    if (args.includes('down')) { delete cs['uptime-kuma']; return { code: 0, sortie: '' }; }
    return { code: 1, sortie: '?' };
  };
  const fs = { lire: f => disque.get(f), ecrire: (f, s) => disque.set(f, s), copier: (a, b) => disque.set(b, disque.get(a)), existe: f => disque.has(f), effacer: f => disque.delete(f), creerDossier: d => dossiers.add(d) };
  const k = createComposeur({ docker, compose, fs, pause: async ms => { t += ms; }, horloge: () => t, maintenant: () => new Date('2026-12-07T12:00:00Z'), delais: { sante: 180e3, sansCheck: 60e3, pas: 3e3 } });
  return { k, disque, dossiers, cmds, cs };
}
const FIC = '/volume1/docker/apps/uptime-kuma/docker-compose.yml';
{ const w = monde();
  const v = await w.k.verifier_creation(D0);
  check('verifier_creation : résumé rendu, rien écrit, rien lancé', /aucun port publié/.test(v.resume) && w.disque.size === 0 && w.dossiers.size === 0 && w.cmds.length === 0);
  const r = await w.k.creer_service(D0);
  check('creer_service : dossier créé, compose validé (config -q sur le candidat), fichier écrit', w.dossiers.has('/volume1/docker/apps/uptime-kuma') && w.cmds[0].includes(' config -q') && w.cmds[0].includes('.docker-compose.yml.jacquard-candidat') && w.disque.get(FIC) === composeService(D0).texte, JSON.stringify(w.cmds));
  check('creer_service : up -d du projet <nom>, sans build', w.cmds[1] === `-p uptime-kuma --project-directory /volume1/docker/apps/uptime-kuma -f ${FIC} up -d --no-build --pull missing`, w.cmds[1]);
  check('creer_service : candidat effacé, réponse en bonne santé avec l’adresse sur nas_default', ![...w.disque.keys()].some(f => f.includes('candidat')) && r.ok && /bonne santé/.test(r.info) && /http:\/\/uptime-kuma:<port>/.test(r.info), r.info);
  await rejette('créer deux fois : refusé (fichier déjà là)', w.k.creer_service(D0), /existe déjà/); }
{ const w = monde({ deja: true });
  await rejette('conteneur du même nom déjà là : refusé, rien écrit', w.k.verifier_creation(D0), /conteneur « uptime-kuma » existe déjà/);
  check('… et rien sur le disque', w.disque.size === 0 && w.cmds.length === 0); }
{ const w = monde({ configCode: 1 });
  await rejette('compose config en échec : création annulée avant tout lancement', w.k.creer_service(D0), /validation docker compose config/);
  check('compose config en échec : pas de fichier compose, pas de up', !w.disque.has(FIC) && !w.cmds.some(c => c.includes(' up '))); }
{ const w = monde({ sante: 'unhealthy' });
  await rejette('pas en bonne santé : création annulée, retour arrière fait', w.k.creer_service(D0), /création annulée.*unhealthy.*retour arrière fait : conteneur retiré \(volumes gardés\)/);
  check('retour arrière : down sans -v (volumes gardés), conteneur parti', w.cmds.at(-1).endsWith('down --remove-orphans') && !w.cmds.some(c => / -v\b|--volumes/.test(c)) && !w.cs['uptime-kuma'], JSON.stringify(w.cmds));
  check('retour arrière : fichier mis de côté « .echec-jacquard-<date> », le nom redevient libre', !w.disque.has(FIC) && w.disque.has(`${FIC}.echec-jacquard-20261207-120000`), JSON.stringify([...w.disque.keys()])); }

// ---------- 3. Gardien : carte obligatoire, noms réservés ----------
{
  const appels = [];
  const conteneurs = { radarr: { Id: 'r', Name: '/radarr', Config: { Labels: {} } } };
  const docker = async (m, p) => { const x = /^\/containers\/([^/?]+)\/json$/.exec(p); const c = x && conteneurs[decodeURIComponent(x[1])]; return c ? { status: 200, buf: Buffer.from(JSON.stringify(c)) } : { status: 404, buf: Buffer.from('{"message":"No such container"}') }; };
  const composeur = async (action, corps) => { appels.push([action, corps]); if (action === 'verifier_creation') return { ok: true, resume: composeService(corps).resume }; return { ok: true, info: 'service créé' }; };
  const G = createGardien({ docker, labo: '/l', ipPorts: '1.2.3.4', composeur });
  let e = null; try { await G.creer_service(D0); } catch (x) { e = x; }
  check('gardien sans accord : carte (403, carte: true) avec le résumé, rien créé', e && e.code === 403 && e.carte === true && /aucun port publié/.test(e.resume || '') && appels.map(a => a[0]).join() === 'verifier_creation', JSON.stringify([e?.message, appels.map(a => a[0])]));
  const r = await G.creer_service({ ...D0, accord: true });
  check('gardien avec accord : le composeur crée', r.ok && appels.at(-1)[0] === 'creer_service' && appels.at(-1)[1].nom === 'uptime-kuma');
  const n = appels.length;
  await rejette('gardien : nom d’infrastructure refusé même avec accord, sans appeler le composeur', G.creer_service({ ...D0, nom: 'jacquard', accord: true }), /réservé \(classe infra\)/);
  await rejette('gardien : nom interdit refusé', G.creer_service({ ...D0, nom: 'forgejo-runner', accord: true }), /réservé \(classe interdit\)/);
  await rejette('gardien : conteneur existant refusé', G.creer_service({ ...D0, nom: 'radarr', accord: true }), /existe déjà/);
  check('… aucun appel au composeur pour ces refus', appels.length === n);
}

// ---------- 4. Outil docker_nas : carte, puis exécution sur accord ----------
{
  check('action listée dans l’outil, avec « carte » et « aucun port »', /toujours sur carte/.test(ACTIONS_DOCKER.creer_service) && /AUCUN port publié/.test(ACTIONS_DOCKER.creer_service));
  const envoyes = [];
  const fetchImpl = async (url, o) => {
    const corps = JSON.parse(o.body); envoyes.push([url.split('/').pop(), corps]);
    if (!corps.accord) return { ok: false, status: 403, json: async () => ({ error: 'demande l’accord de l’utilisateur (carte)', carte: true, classe: 'ordinaire', resume: composeService(corps).resume }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, info: 'service uptime-kuma créé' }) };
  };
  const dn = createDockerNas({ root: ROOT, fetchImpl, jeton: 'x'.repeat(40) });
  let r = null, err = null;
  try { r = await dn.agir('creer_service', { ...D0, nom: 'Uptime-Kuma' }); } catch (e) { err = e; }
  if (err && /coupé|services-nas/.test(err.message)) { check('outil docker_nas (config docker.actif coupée ici : partie sautée)', true); }
  else {
    check('agir : carte rendue (phrase : créer le service, résumé, retour)', r?.carte && /^Docker : créer le service « uptime-kuma »/.test(r.carte.phrase) && /aucun port publié/.test(r.carte.phrase) && /retour/.test(r.carte.phrase), JSON.stringify(r || err?.message));
    check('agir : l’entrée de la carte garde toute la demande (nom en minuscules)', r?.carte?.input?.action === 'creer_service' && r.carte.input.nom === 'uptime-kuma' && r.carte.input.image === D0.image && r.carte.input.memoire_mo === 256);
    const x = await dn.executerAccord(r.carte.input);
    check('accord validé : creer_service envoyé avec accord: true', x.ok && envoyes.at(-1)[0] === 'creer_service' && envoyes.at(-1)[1].accord === true && envoyes.at(-1)[1].nom === 'uptime-kuma');
  }
  check('phrase de carte sans résumé : image, mémoire, aucun port', /créer le service « a1b » \(image i:1, mem_limit 64m, réseau nas_default, aucun port publié\)/.test(phraseCarte('creer_service', { nom: 'a1b', image: 'i:1', memoire_mo: 64 })));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
