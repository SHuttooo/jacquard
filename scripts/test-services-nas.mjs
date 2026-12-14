// Tests des services du NAS, de l'outil Docker (gardien) et du guide des capacités (01/12/2026). Sans réseau : faux
// services et faux Docker. Les essais RÉELS sont dans scripts/essai-services-nas.mjs (à lancer sur le NAS).
// Usage : node --no-warnings scripts/test-services-nas.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const rejette = async (n, p, re) => { try { await p; check(n, false, 'pas d’erreur'); } catch (e) { check(n, re.test(e.message), e.message); } };

const { createServicesNas, confServices, ACTIONS, descriptionOutil, ErreurService } = await imp('services-nas.mjs');
const { specLancement, nomGere, estProtege, estGere, demultiplexer, createGardien } = await imp('docker-gardien.mjs');
const { createDockerNas } = await imp('docker-nas.mjs');
const { outilsDuRegistre, outilsSansDoc, blocCapacites, lireCapacites, sections } = await imp('capacites.mjs');
const { outilsNas } = await imp('mcp-nas.mjs');

// ---------- 1. Configuration ----------
const c = confServices(ROOT);
check('config : 13 services (wealthfolio compris)', Object.keys(c.services).length === 13, Object.keys(c.services));
check('config : adresse Tailscale', c.services.immich.url === 'http://100.64.0.10:2283', c.services.immich.url);
check('config : chaque service a des actions', Object.keys(c.services).every(s => ACTIONS[s]));
check('description générée depuis les actions', Object.keys(ACTIONS).every(s => descriptionOutil().includes(`${s} :`)));

// ---------- 2. Faux services ----------
const appels = [];
function fauxFetch(routes) {
  return async (url, o = {}) => {
    appels.push({ url, methode: o.method || 'GET', entetes: o.headers || {}, corps: o.body });
    const u = new URL(url), cle = `${o.method || 'GET'} ${u.port}${u.pathname}`;
    const r = routes[cle];
    if (!r) return new Response('{"message":"absent"}', { status: 404 });
    const v = typeof r === 'function' ? r(u, o) : r;
    return new Response(typeof v === 'string' ? v : JSON.stringify(v), { status: v?.__status || 200 });
  };
}
const CLES = { radarr: { cle: 'r'.repeat(32) }, sonarr: { cle: 's'.repeat(32) }, jellyfin: { cle: 'j'.repeat(32) }, jellyseerr: { cle: 'e'.repeat(40) }, paperless: { cle: 'p'.repeat(40) }, immich: { cle: 'i'.repeat(40) }, bazarr: { cle: 'b'.repeat(32) } };
const routes = {
  'GET 7878/api/v3/movie': [{ id: 3, title: 'Inception', year: 2010, hasFile: true, monitored: true, sizeOnDisk: 4e9 }, { id: 4, title: 'Interstellar', year: 2014, hasFile: false, monitored: true }],
  'GET 7878/api/v3/movie/lookup': [{ tmdbId: 1, title: 'Dune', year: 2021, overview: 'désert' }],
  'GET 7878/api/v3/movie/lookup/tmdb': { tmdbId: 438631, title: 'Dune', year: 2021 },
  'GET 7878/api/v3/queue': { totalRecords: 1, records: [{ movie: { title: 'Dune' }, trackedDownloadState: 'downloading', size: 100, sizeleft: 25, timeleft: '00:10:00' }] },
  'GET 7878/api/v3/calendar': [{ id: 9, title: 'Film à venir', year: 2027, digitalRelease: '2026-12-10T00:00:00Z', hasFile: false }],
  'GET 8096/Items': { Items: [{ Id: 'a1', Name: 'Inception', Type: 'Movie', ProductionYear: 2010 }] },
  'GET 8096/Sessions': [{ UserName: 'Papa', Client: 'Android TV', DeviceName: 'Salon', NowPlayingItem: { Name: 'Épisode 3', SeriesName: 'Dark' }, PlayState: { IsPaused: false } }, { UserName: 'X' }],
  'GET 5055/api/v1/search': { results: [{ id: 27205, mediaType: 'movie', title: 'Inception', releaseDate: '2010-07-15', mediaInfo: { status: 5 } }, { id: 99, mediaType: 'person', name: 'X' }] },
  'GET 5055/api/v1/movie/550': { id: 550, title: 'Fight Club', releaseDate: '1999-10-15' },
  'GET 5055/api/v1/movie/27205': { id: 27205, title: 'Inception', releaseDate: '2010-07-15', mediaInfo: { status: 5 } },
  'POST 5055/api/v1/request': { id: 1 },
  'GET 8000/api/documents/': { count: 1, results: [{ id: 12, title: 'Facture EDF', created: '2026-10-02', correspondent: 1, tags: [2], document_type: 3, __search_hit__: { highlights: 'montant <span class="match">EDF</span>' } }] },
  'GET 8000/api/documents/12/': { id: 12, title: 'Facture EDF', created: '2026-10-02', correspondent: 1, tags: [2], content: 'x'.repeat(20000) },
  'GET 8000/api/tags/': { results: [{ id: 2, name: 'énergie', document_count: 4 }] },
  'GET 8000/api/correspondents/': { results: [{ id: 1, name: 'EDF', document_count: 9 }] },
  'GET 8000/api/document_types/': { results: [{ id: 3, name: 'Facture' }] },
  'POST 2283/api/search/smart': { assets: { items: [{ id: 'u1', originalFileName: 'IMG_1.jpg', type: 'IMAGE', localDateTime: '2026-07-01T10:00:00', exifInfo: { city: 'Nice', country: 'France' } }] } },
  'GET 6767/api/movies/wanted': { total: 1, data: [{ title: 'Dune', missing_subtitles: [{ name: 'French' }] }] },
  'GET 6767/api/episodes/wanted': { total: 0, data: [] },
};
const S = createServicesNas({ root: ROOT, fetchImpl: fauxFetch(routes), cles: CLES });

const r1 = await S.lire('radarr', 'chercher', { recherche: 'incep' });
check('radarr chercher : trouvé dans la bibliothèque', r1.dans_la_bibliotheque?.[0]?.titre === 'Inception' && !r1.candidats, JSON.stringify(r1));
const r2 = await S.lire('radarr', 'chercher', { recherche: 'dune' });
check('radarr chercher : absent → candidats tmdb', r2.candidats?.[0]?.tmdb_id === 1 && /ajouter/.test(r2.note), JSON.stringify(r2));
check('radarr : clé dans X-Api-Key', appels.some(a => a.url.includes(':7878/') && a.entetes['x-api-key'] === CLES.radarr.cle));
const r3 = await S.lire('radarr', 'file', {});
check('radarr file : progression', r3.telechargements?.[0]?.progression === '75 %', JSON.stringify(r3));
const r4 = await S.lire('jellyfin', 'en_cours', {});
check('jellyfin en cours : seulement les lectures', r4.lectures.length === 1 && r4.lectures[0].titre === 'Dark — Épisode 3', JSON.stringify(r4));
check('jellyfin : en-tête MediaBrowser Token', appels.some(a => a.url.includes(':8096/') && /MediaBrowser .*Token="j{32}"/.test(a.entetes.authorization || '')));
const r5 = await S.lire('jellyseerr', 'chercher', { recherche: 'inception & co' });
check('jellyseerr chercher : films/séries seulement, état', r5.resultats.length === 1 && r5.resultats[0].etat === 'disponible', JSON.stringify(r5));
check('jellyseerr : requête encodée (espace et &)', appels.some(a => a.url.includes('query=inception%20%26%20co')));
const r6 = await S.lire('paperless', 'chercher', { recherche: 'EDF' });
check('paperless chercher : noms des tags et correspondants', r6.documents[0].correspondant === 'EDF' && r6.documents[0].tags[0] === 'énergie' && r6.documents[0].type === 'Facture' && !/span/.test(r6.documents[0].extrait), JSON.stringify(r6));
check('paperless : en-tête Token', appels.some(a => a.url.includes(':8000/') && a.entetes.authorization === `Token ${CLES.paperless.cle}`));
const r7 = await S.lire('paperless', 'lire', { id: 12 });
check('paperless lire : texte par morceaux', r7.texte.length === 12000 && r7.longueur === 20000 && /depuis: 12000/.test(r7.suite), JSON.stringify({ ...r7, texte: r7.texte.length }));
const r8 = await S.lire('immich', 'chercher', { recherche: 'plage' });
check('immich chercher : lien et lieu', r8.photos[0].lien === 'http://100.64.0.10:2283/photos/u1' && r8.photos[0].lieu === 'Nice, France', JSON.stringify(r8));
const r9 = await S.lire('bazarr', 'manquants', {});
check('bazarr manquants', r9.films.liste[0].manque === 'French', JSON.stringify(r9));
await rejette('action inconnue : liste les actions', S.lire('radarr', 'voler', {}), /Lecture : chercher, calendrier, file/);
await rejette('écriture par lire() refusée', S.lire('jellyseerr', 'demander', { tmdb_id: 1 }), /carte/);
await rejette('argument requis', S.lire('paperless', 'chercher', {}), /recherche/);
await rejette('service sans clé : étapes pour l’utilisateur', S.lire('n8n', 'workflows', {}), /clé absente.*Settings › n8n API/);
await rejette('qBittorrent sans identifiants', S.lire('qbittorrent', 'torrents', {}), /identifiants absents/);
const S401 = createServicesNas({ root: ROOT, fetchImpl: async () => new Response('', { status: 401 }), cles: CLES });
await rejette('clé refusée : message clair', S401.lire('radarr', 'file', {}), /refuse la clé \(HTTP 401\)/);
const Sko = createServicesNas({ root: ROOT, fetchImpl: async () => { throw new TypeError('fetch failed'); }, cles: CLES });
await rejette('service injoignable', Sko.lire('sonarr', 'file', {}), /injoignable/);

// Écritures : proposition seulement (aucun POST), puis exécution.
appels.length = 0;
const p1 = await S.preparerEcriture('jellyseerr', 'demander', { tmdb_id: 550, type: 'film' });
check('jellyseerr demander : proposition nommée, aucun POST', /Fight Club/.test(p1.phrase) && p1.input.tmdb_id === 550 && !appels.some(a => a.methode === 'POST'), JSON.stringify(p1));
await rejette('jellyseerr demander : déjà disponible', S.preparerEcriture('jellyseerr', 'demander', { tmdb_id: 27205 }), /déjà disponible/);
const e1 = await S.ecrire(p1.input);
check('jellyseerr demander exécuté (POST mediaType movie)', e1.ok && appels.some(a => a.methode === 'POST' && a.url.endsWith('/api/v1/request') && JSON.parse(a.corps).mediaType === 'movie'), JSON.stringify(e1));
const p2 = await S.preparerEcriture('radarr', 'ajouter', { tmdb_id: 438631 });
check('radarr ajouter : proposition', /Dune/.test(p2.phrase), p2.phrase);
await rejette('qbittorrent pause : hash invalide', createServicesNas({ root: ROOT, fetchImpl: fauxFetch({}), cles: { qbittorrent: { utilisateur: 'a', mot_de_passe: 'b' } } }).preparerEcriture('qbittorrent', 'pause', { hash: 'zz' }), /hash/);
const et = S.etat();
check('état : jamais la clé, seulement présente / absente', et.services.length === 13 && !JSON.stringify(et).includes('rrrrrrrr') && et.services.find(x => x.service === 'n8n').cle.startsWith('ABSENTE'), JSON.stringify(et).slice(0, 300));
check('ErreurService a un code', new ErreurService('x', 'y').code === 'x');

// ---------- 3. Gardien Docker ----------
check('nom géré préfixé et nettoyé', nomGere('Mon Essai!') === 'jacquard-lab-mon-essai' && nomGere('jacquard-lab-x') === 'jacquard-lab-x');
// 06/12 : « protégé » = classe interdit ; jacquard, jacquard-bac-a-sable, caddy, crowdsec sont passés en infra (test-docker-controle).
for (const n of ['vaultwarden', 'forgejo', 'backup-scheduler', 'docker-proxy-backup', 'jacquard-journal', 'jacquard-docker-gardien', 'tailscale', 'jacquard-docker-proxy', 'jacquard-composeur'])
  check(`protégé : ${n}`, estProtege(n));
for (const n of ['jacquard-lab-whoami', 'immich_server', 'radarr', 'jellyfin']) check(`non protégé : ${n}`, !estProtege(n));
check('géré = préfixe ET étiquette', estGere({ nom: 'jacquard-lab-a', labels: { 'jacquard.managed': 'true' } }) && !estGere({ nom: 'jacquard-lab-a', labels: {} }) && !estGere({ nom: 'radarr', labels: { 'jacquard.managed': 'true' } }));
const sp = specLancement({ nom: 'whoami', image: 'traefik/whoami:v1.10', ports: [{ hote: 18080, conteneur: 80 }], volumes: [{ source: 'donnees', cible: '/data' }] });
check('spec : étiquette, pas privilégié, bridge, no-new-privileges', sp.corps.Labels['jacquard.managed'] === 'true' && sp.corps.HostConfig.Privileged === false && sp.corps.HostConfig.NetworkMode === 'bridge' && sp.corps.HostConfig.SecurityOpt.includes('no-new-privileges:true'));
check('spec : port sur l’IP Tailscale', sp.corps.HostConfig.PortBindings['80/tcp'][0].HostIp === '100.64.0.10' && sp.corps.HostConfig.PortBindings['80/tcp'][0].HostPort === '18080');
check('spec : montage dans le dossier du conteneur', sp.corps.HostConfig.Binds[0] === '/volume1/docker/apps/jacquard-lab/whoami/donnees:/data');
const refus = (n, d, re) => { try { specLancement(d); check(n, false, 'accepté'); } catch (e) { check(n, re.test(e.message), e.message); } };
refus('spec : sortie du dossier refusée', { nom: 'a', image: 'alpine:3', volumes: [{ source: '../../../', cible: '/x' }] }, /hors de/);
refus('spec : socket Docker refusé', { nom: 'a', image: 'alpine:3', volumes: [{ source: 'x', cible: '/var/run/docker.sock' }] }, /refusé/);
refus('spec : cible / refusée', { nom: 'a', image: 'alpine:3', volumes: [{ source: 'x', cible: '/' }] }, /refusé/);
refus('spec : .ssh refusé', { nom: 'a', image: 'alpine:3', volumes: [{ source: '.ssh', cible: '/k' }] }, /refusé/);
refus('spec : port hors plage', { nom: 'a', image: 'alpine:3', ports: [{ hote: 80, conteneur: 80 }] }, /refusé/);
refus('spec : image invalide', { nom: 'a', image: 'alpine; rm -rf /' }, /image invalide/);
refus('spec : variable invalide', { nom: 'a', image: 'alpine:3', env: { 'A B': 1 } }, /variable invalide/);
const mux = Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 0, 0, 3]), Buffer.from('abc'), Buffer.from([2, 0, 0, 0, 0, 0, 0, 2]), Buffer.from('de')]);
check('journaux démultiplexés', demultiplexer(mux) === 'abcde' && demultiplexer(Buffer.from('brut')) === 'brut');

// Faux Docker (API) pour le gardien.
const conteneurs = { radarr: { Id: 'r1', Name: '/radarr', Config: { Labels: {} }, State: { Status: 'running' } }, vaultwarden: { Id: 'v1', Name: '/vaultwarden', Config: { Labels: {} }, State: { Status: 'running' } } };
const faits = [];
const fauxDocker = async (m, p, corps) => {
  faits.push(`${m} ${p}`);
  const B = o => ({ status: 200, buf: Buffer.from(JSON.stringify(o)) });
  let x;
  if ((x = /^\/containers\/([^/?]+)\/json$/.exec(p))) { const c = conteneurs[decodeURIComponent(x[1])] || Object.values(conteneurs).find(c => c.Id === x[1]); return c ? B(c) : { status: 404, buf: Buffer.from('{"message":"No such container"}') }; }
  if (p.startsWith('/containers/json')) return B(Object.values(conteneurs).map(c => ({ Names: [c.Name], Image: 'img', State: c.State.Status, Labels: c.Config.Labels, Ports: [] })));
  if (p.startsWith('/images/create')) return { status: 200, buf: Buffer.from('{"status":"ok"}\n') };
  if ((x = /^\/containers\/create\?name=(.+)$/.exec(p))) { const n = decodeURIComponent(x[1]); conteneurs[n] = { Id: `id-${n}`, Name: `/${n}`, Config: { Labels: corps.Labels }, State: { Status: 'created' } }; return { status: 201, buf: Buffer.from(JSON.stringify({ Id: `id-${n}-0123456789` })) }; }
  if (/\/(start|stop|restart)/.test(p)) return { status: 204, buf: Buffer.alloc(0) };
  if (m === 'DELETE') return { status: 204, buf: Buffer.alloc(0) };
  if (/\/logs/.test(p)) return { status: 200, buf: mux };
  return { status: 404, buf: Buffer.from('{}') };
};
const G = createGardien({ docker: fauxDocker, labo: '/volume1/docker/apps/jacquard-lab', ipPorts: '100.64.0.10' });
const l = await G.lancer({ nom: 'whoami', image: 'traefik/whoami:v1.10', ports: [{ hote: 18080, conteneur: 80 }] });
check('gardien lancer : nom préfixé, image tirée, créé, démarré', l.nom === 'jacquard-lab-whoami' && faits.some(f => f.startsWith('POST /images/create?fromImage=traefik%2Fwhoami&tag=v1.10')) && faits.some(f => f.includes('/start')), JSON.stringify(l));
const j = await G.journaux({ nom: 'jacquard-lab-whoami' });
check('gardien journaux', j.journaux === 'abcde');
const s1 = await G.agir({ nom: 'jacquard-lab-whoami', action: 'arreter' });
check('gardien : arrêter le sien = libre', s1.ok);
// 06/12 : radarr est « ordinaire » : redémarrer sans carte (les cartes de l'infra sont dans test-docker-controle).
check('gardien : service ordinaire redémarré sans carte', (await G.agir({ nom: 'radarr', action: 'redemarrer' })).ok);
const s2 = await G.agir({ nom: 'radarr', action: 'redemarrer', accord: true });
check('gardien : autre conteneur avec accord', s2.ok);
try { await G.agir({ nom: 'radarr', action: 'supprimer' }); check('gardien : supprimer un autre conteneur sans accord refusé', false); } catch (e) { check('gardien : supprimer un service ordinaire → carte (06/12)', e.carte === true && e.code === 403, e.message); }
await rejette('gardien : Vaultwarden interdit même avec accord', G.agir({ nom: 'vaultwarden', action: 'arreter', accord: true }), /interdit/);
await rejette('gardien : nom invalide', G.agir({ nom: '../x', action: 'arreter' }), /invalide/);
await rejette('gardien : déjà existant', G.lancer({ nom: 'whoami', image: 'traefik/whoami:v1.10' }), /existe déjà/);
const s3 = await G.agir({ nom: 'jacquard-lab-whoami', action: 'supprimer' });
check('gardien : supprimer le sien', s3.ok && faits.some(f => f.startsWith('DELETE /containers/id-jacquard-lab-whoami')));
const ls = await G.lister({});
check('gardien lister : protégé et de_jacquard marqués', ls.conteneurs.find(c => c.nom === 'vaultwarden')?.protege === true, JSON.stringify(ls));
const ins = await G.inspecter({ nom: 'radarr' });
check('gardien inspecter : pas de variables d’environnement', !('env' in ins) && !JSON.stringify(ins).includes('Env'));

// Client Jacquard : carte pour un autre conteneur, refus pour un protégé.
const D = createDockerNas({ root: ROOT, jeton: 'x'.repeat(40), fetchImpl: async (url, o) => {
  const a = url.split('/').pop(), b = JSON.parse(o.body);
  if (a === 'agir' && b.nom === 'radarr' && !b.accord) return new Response(JSON.stringify({ error: 'pas à Jacquard', carte: true }), { status: 403 });
  return new Response(JSON.stringify({ ok: true, info: `${b.nom} fait` }), { status: 200 });
} });
const d1 = await D.agir('redemarrer', { nom: 'radarr' });
check('docker_nas : autre conteneur → carte', d1.carte?.input?.action === 'redemarrer' && /radarr/.test(d1.carte.phrase), JSON.stringify(d1));
await rejette('docker_nas : interdit refusé avant même le gardien', D.agir('arreter', { nom: 'vaultwarden' }), /interdit/);
await rejette('docker_nas : action inconnue', D.agir('exec', { nom: 'radarr' }), /action inconnue/);
const d2 = await D.executerAccord({ nom: 'radarr', action: 'redemarrer' });
check('docker_nas : exécution de la carte (accord: true)', d2.ok);

// ---------- 4. Guide des capacités ----------
const reg = outilsDuRegistre(ROOT);
check('registre : plus de 100 outils lus dans le code', reg.length > 100, reg.length);
for (const n of ['services_nas', 'docker_nas', 'mes_capacites', 'lancer_fil', 'convertir_document', 'chercher_outil', 'proposer_google', 'pdf_operation']) check(`registre contient ${n}`, reg.includes(n));
const manque = outilsSansDoc(ROOT);
check('docs/capacites.md cite CHAQUE outil réel', manque.length === 0, `manquent : ${manque.join(', ')}`);
const doc = readFileSync(join(ROOT, 'docs', 'capacites.md'), 'utf8');
for (const t of ['Conversation', 'Fichiers', 'Messagerie', 'Bourse', 'Images', 'PC', 'Cloud', 'Services du NAS', 'Docker', 'accord', 'interdit']) check(`doc : section ${t}`, sections(doc).some(s => s.titre.includes(t)));
const bc = blocCapacites(ROOT);
check('bloc de consigne : court et stable', bc.length > 200 && bc.length < 2000 && bc === blocCapacites(ROOT), bc.length);
check('bloc court (modèle local) : une ligne qui renvoie au guide', blocCapacites(ROOT, { court: true }).length < 200 && !blocCapacites(ROOT, { court: true }).includes('\n') && /capacites/.test(blocCapacites(ROOT, { court: true })), blocCapacites(ROOT, { court: true }));
check('mes_capacites domaine docker', /gardien Docker/.test(lireCapacites(ROOT, { domaine: 'docker' }).texte));
check('mes_capacites domaine inconnu : liste des sections', /Sections :/.test(lireCapacites(ROOT, { domaine: 'zzz' }).texte));

// ---------- 5. Outils MCP : proposés seulement si le garde les connaît ----------
const gardeSans = "const OUTILS_JACQUARD = new Set(('lire_fil chercher_archive').split(' '));";
const gardeAvec = "const OUTILS_JACQUARD = new Set(('lire_fil services_nas docker_nas mes_capacites').split(' '));";
const bSans = blocCapacites(ROOT, { gardeSource: gardeSans }), bAvec = blocCapacites(ROOT, { gardeSource: gardeAvec });
check('bloc sans le garde : guide par bibliotheque, outils « pas encore actifs »', /bibliotheque avec capacites: true/.test(bSans) && !/`mes_capacites`/.test(bSans) && /services_nas`, pas encore actif/.test(bSans), bSans);
check('bloc avec le garde : mes_capacites, rien « pas encore actif »', /détail : mes_capacites/.test(bAvec) && !/pas encore actif/.test(bAvec), bAvec);
check('MCP : rien sans le garde', outilsNas(() => {}, () => {}, { source: gardeSans }).length === 0);
const tl = outilsNas(() => {}, () => {}, { source: gardeAvec });
check('MCP : 3 outils avec le garde', tl.map(t => t.name).join(',') === 'services_nas,docker_nas,mes_capacites');
const enumS = tl[0].inputSchema.properties.service.enum, nN = Object.keys(ACTIONS).length;
const { declarationsDepuis } = await imp('services-cles.mjs');
const cles = Object.values(declarationsDepuis(ROOT).services).map(s => s.id).filter(id => !ACTIONS[id]);
check('MCP : enum des services = config (NAS), puis services par clé API déclarés (lot D)', JSON.stringify(enumS.slice(0, nN)) === JSON.stringify(Object.keys(ACTIONS)) && JSON.stringify(enumS.slice(nN)) === JSON.stringify(cles), JSON.stringify(enumS));

// Parcours de la route réelle, sans réseau, sans profil personnel.
{
  const { routeNas } = await imp('nas-routes.mjs');
  const { randomUUID } = await import('node:crypto');
  const photo = randomUUID(), album = randomUUID(), appels = [], cartes = [];
  let jours = 30, active = true;
  const cle = randomUUID();
  const clientNas = createServicesNas({ root: ROOT,
    cles: { paperless: { cle }, immich: { cle }, n8n: { cle }, audiobookshelf: { cle }, qbittorrent: { utilisateur: randomUUID(), mot_de_passe: cle } },
    fetchImpl: async (url, opts) => {
      const p = new URL(url).pathname;
      const body = opts.body instanceof FormData ? opts.body : opts.headers['content-type'] === 'application/json' ? JSON.parse(opts.body) : null;
      appels.push({ p, methode: opts.method, body });
      if (p === '/api/v2/auth/login') return new Response('Ok.', { headers: { 'set-cookie': 'SID=' + cle + '; HttpOnly' } });
      if (p === '/api/v2/torrents/info' && opts.headers.cookie === 'SID=' + cle) return Response.json([{ name: 'test' }]);
      if (p === '/api/libraries' && opts.headers.authorization === 'Bearer ' + cle) return Response.json({ libraries: [{ name: 'test' }] });
      if (p === '/api/v1/workflows' && opts.headers['x-n8n-api-key'] === cle) return Response.json({ data: [{ name: 'test' }] });
      if (p === '/api/documents/post_document/') return Response.json(randomUUID());
      if (p === '/api/documents/12/') return Response.json({ id: 12, tags: [1, 2], title: 'test' });
      if (p === '/api/server/config') return Response.json({ trashDays: jours });
      if (p === '/api/server/features') return Response.json({ trash: active });
      if (p === '/api/assets/' + photo || p === '/api/assets') return Response.json({ id: photo });
      if (p === '/api/albums/' + album + '/assets') return Response.json([{ id: photo, success: true }]);
      throw Error('requête inattendue');
    } });
  const ctx = { root: ROOT, clientNas, base: ROOT, agentQuota: () => false, accords: { deposer(c) { cartes.push(c); return { numero: cartes.length }; } } };
  const faire = (service, action, args = {}) => routeNas('services_nas', { service, action, ...args }, ctx);
  for (const [service, action, liste] of [['qbittorrent', 'torrents', 'torrents'], ['n8n', 'workflows', 'workflows'], ['audiobookshelf', 'bibliotheques', 'bibliotheques']]) {
    const [code, r] = await faire(service, action);
    check(service + ' lecture authentifiée', code === 200 && r[liste]?.[0].nom === 'test');
    await rejette(service + ' guide SSH', createServicesNas({ root: ROOT, cles: {} }).lire(service, action), /ajouter-cle.sh/);
  }
  async function libre(service, action, args, methode, attendu) {
    const [code, r] = await faire(service, action, args);
    const dernier = appels.at(-1);
    check(service + ' ' + action + ' libre', code === 200 && r.ok && !cartes.length && dernier.methode === methode &&
      (attendu ? JSON.stringify(dernier.body) === JSON.stringify(attendu) : dernier.body?.get('document').name === 'test.pdf'));
  }
  await libre('paperless', 'etiqueter', { id: '12', ajouter: [3], retirer: [2] }, 'PATCH', { tags: [1, 3] });
  await libre('paperless', 'modifier', { id: 12, titre: 'test', correspondant: 1, type_document: 2, date: '2026-12-13', owner: 9 }, 'PATCH', { title: 'test', correspondent: 1, document_type: 2, created_date: '2026-12-13' });
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const tmp = mkdtempSync(join((await import('node:os')).tmpdir(), 'nas-doc-'));
  try {
    ctx.base = tmp;
    writeFileSync(join(tmp, 'test.pdf'), '%PDF-test');
    await libre('paperless', 'deposer', { chemin: 'test.pdf' }, 'POST');
    check('dépôt hors projet refusé', (await faire('paperless', 'deposer', { chemin: '../test.pdf' }))[0] === 400);
  } finally { rmSync(tmp, { recursive: true }); }
  for (const valeur of [true, false]) await libre('immich', 'favori', { id: photo, valeur }, 'PUT', { isFavorite: valeur });
  await libre('immich', 'archiver', { id: photo }, 'PUT', { visibility: 'archive' });
  await libre('immich', 'desarchiver', { id: photo }, 'PUT', { visibility: 'timeline' });
  await libre('immich', 'decrire', { id: photo, description: 'test' }, 'PUT', { description: 'test' });
  for (const action of ['ajouter_album', 'retirer_album']) await libre('immich', action, { id: photo, album_id: album }, action === 'ajouter_album' ? 'PUT' : 'DELETE', { ids: [photo] });
  for (const [service, id] of [['paperless', 12], ['immich', photo]]) {
    const avant = appels.length;
    for (const action of ['vider_corbeille', 'utilisateurs', 'reglages', 'cles', 'supprimer']) check(service + ' refuse ' + action + ' forcé', (await faire(service, action, { id, force: true }))[0] === 400 && appels.length === avant);
    const [, r] = await faire(service, 'supprimer', { id, accord: true });
    const carte = cartes.at(-1);
    check(service + ' attend un clic', r.en_attente && carte.suppression && carte.outil === 'service_nas_ecrire' && carte.input.id === id && appels.slice(avant).every(x => x.methode === 'GET'));
    if (service === 'immich') {
      jours = 12;
      await rejette('délai court refusé', clientNas.ecrire(carte.input), /30 jours/);
      jours = 30; active = false;
      await rejette('corbeille désactivée refusée', clientNas.ecrire(carte.input), /30 jours/);
      active = true;
    }
    await clientNas.ecrire(carte.input);
    const d = appels.at(-1);
    check(service + ' corbeille seule', d.methode === 'DELETE' && (service === 'immich' ? d.body.force === false : d.p === '/api/documents/12/'));
  }
}

// ---------- 6. Compose : secrets et réseaux internes ----------
const comp = readFileSync(join(ROOT, 'deploy', 'nas', 'docker-compose.yml'), 'utf8').replace(/\r\n/g, '\n');
check('compose : socket monté seulement dans les deux proxys, en lecture seule', (comp.match(/docker\.sock/g) || []).length === 4 && (comp.match(/- \/var\/run\/docker\.sock:\/var\/run\/docker\.sock:ro/g) || []).length === 2);
check('compose : réseaux Docker internes', /dockerproxy:\n\s+internal: true/.test(comp) && /dockergarde:\n\s+internal: true/.test(comp));
check('compose : exec et build interdits au proxy', /- EXEC=0/.test(comp) && /- BUILD=0/.test(comp));
check('compose : clés en secret, pas en variable', /services_nas:\n\s+file: \$\{DOSSIER_JACQUARD\}\/secrets-services\/services-nas\.json/.test(comp) && !/JACQUARD_SERVICES_CLE=/.test(comp));
check('compose : code du composeur en lecture seule dans jacquard, rien pris dans node_modules ni scripts/', /code\/server\/docker-composeur\.mjs:\/app\/server\/docker-composeur\.mjs:ro/.test(comp) && !/node_modules\/yaml:\/srv/.test(comp) && !/scripts\/lourd\.sh:\/lourd/.test(comp));
check('compose : code du gardien en lecture seule dans jacquard', /code\/server\/docker-gardien\.mjs:\/app\/server\/docker-gardien\.mjs:ro/.test(comp));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
