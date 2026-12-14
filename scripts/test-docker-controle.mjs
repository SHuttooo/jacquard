// Tests du contrôle des dockers du NAS (06/12/2026) : classes de conteneurs (gardien), outil docker_nas (cartes), composeur
// (validation des compose, masquage, copie, santé, retour arrière). Purs : faux Docker, faux compose, faux disque, fausse
// horloge. Usage : node --no-warnings scripts/test-docker-controle.mjs
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const rejette = async (n, p, re) => { try { await p; check(n, false, 'pas d’erreur'); } catch (e) { check(n, re.test(e.message), e.message); } };
const leve = (n, f, re) => { try { f(); check(n, false, 'accepté'); } catch (e) { check(n, re.test(e.message), e.message); } };

const { classer, classeConteneur, droit, CLASSES, createGardien, cheminImage } = await imp('docker-gardien.mjs');
const { createDockerNas, phraseCarte, descriptionOutilDocker, ACTIONS_DOCKER } = await imp('docker-nas.mjs');
const K = await imp('docker-composeur.mjs');
const { octets, masquer, appliquerRemplacements, nouveauTexte, validerCompose, cibleCompose, nomCopie, decouperImage, createComposeur, MASQUE } = K;

// ---------- 1. Classes ----------
for (const n of ['vaultwarden', 'forgejo', 'backup-scheduler', 'docker-proxy-backup', 'tailscale', 'jacquard-docker-proxy', 'jacquard-docker-gardien', 'jacquard-journal', 'jacquard-composeur', 'jacquard-composeur-proxy', 'jacquard-docker-gardien-essai', 'mon-vaultwarden-db', 'x-socket-proxy'])
  check(`interdit : ${n}`, classer(n) === 'interdit', classer(n));
for (const n of ['caddy', 'crowdsec', 'duckdns', 'netguard', 'port-sync', 'gluetun', 'jacquard', 'jacquard-bac-a-sable', 'relais', 'relais-deployeur', 'status-web', 'secdash', 'jacquard-next'])
  check(`infra : ${n}`, classer(n) === 'infra', classer(n));
for (const n of ['jellyfin', 'immich_server', 'immich_postgres', 'immich_redis', 'immich_machine_learning', 'paperless', 'paperless-webserver-1', 'paperless_db', 'n8n', 'gamevault', 'audiobookshelf', 'ghostfolio', 'wealthfolio'])
  check(`donnees : ${n}`, classer(n) === 'donnees', classer(n));
for (const n of ['jellyseerr', 'radarr', 'sonarr', 'prowlarr', 'bazarr', 'qbittorrent', 'homepage', 'flaresolverr', 'cross-seed', 'recyclarr', 'atelier-voix', 'banc-suite', 'happy_franklin'])
  check(`ordinaire : ${n}`, classer(n) === 'ordinaire', classer(n));
check('labo : jacquard-lab-x', classer('jacquard-lab-x') === 'labo');
check('labo sans étiquette de Jacquard → infra', classeConteneur({ nom: 'jacquard-lab-x', labels: {} }) === 'infra' && classeConteneur({ nom: 'jacquard-lab-x', labels: { 'jacquard.managed': 'true' } }) === 'labo');
check('nom avec « / » et majuscules', classer('/Vaultwarden') === 'interdit' && classer('/Radarr') === 'ordinaire');
check('droits : ordinaire redémarrer libre, supprimer carte', droit('ordinaire', 'redemarrer') === 'libre' && droit('ordinaire', 'supprimer') === 'carte' && droit('ordinaire', 'mettre_a_jour') === 'libre');
check('droits : infra redémarrer carte, lire_compose libre', droit('infra', 'redemarrer') === 'carte' && droit('infra', 'lire_compose') === 'libre');
check('droits : interdit rien ; labo pas de compose', droit('interdit', 'redemarrer') === null && droit('interdit', 'lire_compose') === null && droit('labo', 'mettre_a_jour') === null);
check('table : 5 classes, interdit en premier', CLASSES.map(c => c.classe).join(',') === 'interdit,labo,infra,donnees,ordinaire');
check('droits : donnees redémarrer libre ; compose, mise à jour, suppression sur carte', droit('donnees', 'redemarrer') === 'libre' && ['modifier_compose', 'mettre_a_jour', 'supprimer'].every(a => droit('donnees', a) === 'carte'));
check('donnees par les montages réels : un nom ordinaire qui monte /volume1/data ou /volume1/@home', classeConteneur({ nom: 'outil-x', brut: { Mounts: [{ Source: '/volume1/data/photos' }] } }) === 'donnees' && classeConteneur({ nom: 'outil-y', brut: { Mounts: [{ Source: '/volume1/@home/utilisateur/x' }] } }) === 'donnees' && classeConteneur({ nom: 'outil-z', brut: { Mounts: [{ Source: '/volume1/docker/apps/z' }] } }) === 'ordinaire');
check('donnees par montage : jamais au-dessus d’une classe plus stricte', classeConteneur({ nom: 'caddy', brut: { Mounts: [{ Source: '/volume1/data' }] } }) === 'infra');
check('chemin d’image : « / » gardés', cheminImage('lscr.io/linuxserver/radarr:latest') === 'lscr.io/linuxserver/radarr:latest' && cheminImage('a b') === 'a%20b');

// ---------- 2. Gardien (faux Docker) ----------
const mk = (nom, labels = {}, extra = {}) => ({ Id: `id-${nom}`, Name: `/${nom}`, Image: `sha256:${nom}`, Config: { Labels: labels, Image: `img/${nom}` }, State: { Status: 'running' }, ...extra });
const conteneurs = Object.fromEntries(['radarr', 'bazarr', 'caddy', 'vaultwarden', 'jacquard'].map(n => [n, mk(n, { 'com.docker.compose.project': 'p', 'com.docker.compose.project.working_dir': '/volume1/docker/media-stack', 'com.docker.compose.service': n })]));
conteneurs['jacquard-lab-a'] = mk('jacquard-lab-a', { 'jacquard.managed': 'true' });
const images = { 'img/libre:1': { Id: 'sha256:libre', Size: 50 * 1048576 }, 'img/radarr': { Id: 'sha256:radarr', Size: 1 } };
const faits = [];
const fauxDocker = async (m, p) => {
  faits.push(`${m} ${p}`);
  const B = o => ({ status: 200, buf: Buffer.from(JSON.stringify(o)) });
  let x;
  if ((x = /^\/containers\/([^/?]+)\/json$/.exec(p))) { const c = conteneurs[decodeURIComponent(x[1])]; return c ? B(c) : { status: 404, buf: Buffer.from('{"message":"No such container"}') }; }
  if (p.startsWith('/containers/json')) return B(Object.values(conteneurs).map(c => ({ Names: [c.Name], Image: c.Config.Image, ImageID: c.Image, State: c.State.Status, Labels: c.Config.Labels, Ports: [] })));
  if ((x = /^\/images\/(.+)\/json$/.exec(p))) { const i = images[x[1]]; return i ? B(i) : { status: 404, buf: Buffer.from('{"message":"No such image"}') }; }
  if (/\/(start|stop|restart)/.test(p) || m === 'DELETE') return { status: 204, buf: Buffer.alloc(0) };
  if (/\/logs/.test(p)) return { status: 200, buf: Buffer.from('ligne') };
  return { status: 404, buf: Buffer.from('{}') };
};
const appelsC = [];
const fauxComposeur = async (action, corps) => { appelsC.push(action); if (action === 'verifier_compose') return { ok: true, resume: 'service radarr : mem_limit modifié' }; return { ok: true, info: `${action} fait` }; };
const G = createGardien({ docker: fauxDocker, labo: '/l', ipPorts: '1.2.3.4', composeur: fauxComposeur });
const G0 = createGardien({ docker: fauxDocker, labo: '/l', ipPorts: '1.2.3.4' });
const carteDe = async p => { try { await p; return null; } catch (e) { return e; } };

const r1 = await G.agir({ nom: 'bazarr', action: 'redemarrer' });
check('ordinaire : redémarrer sans carte', r1.ok && r1.classe === 'ordinaire' && faits.includes('POST /containers/id-bazarr/restart?t=20'), JSON.stringify(r1));
check('ordinaire : arrêter puis démarrer sans carte', (await G.agir({ nom: 'radarr', action: 'arreter' })).ok && (await G.agir({ nom: 'radarr', action: 'demarrer' })).ok);
let e = await carteDe(G.agir({ nom: 'caddy', action: 'redemarrer' }));
check('infra : redémarrer → carte', e?.carte === true && e.code === 403 && e.classe === 'infra', e?.message);
check('infra : redémarrer avec accord', (await G.agir({ nom: 'caddy', action: 'redemarrer', accord: true })).ok);
e = await carteDe(G.agir({ nom: 'jacquard', action: 'arreter' }));
check('infra : arrêter Jacquard lui-même → carte', e?.carte === true, e?.message);
await rejette('interdit : refusé même avec accord', G.agir({ nom: 'vaultwarden', action: 'redemarrer', accord: true }), /interdit/);
await rejette('interdit : pas de compose même avec accord', G.mettre_a_jour({ nom: 'vaultwarden', accord: true }), /interdit/);
e = await carteDe(G.agir({ nom: 'radarr', action: 'supprimer' }));
check('ordinaire : supprimer → carte', e?.carte === true, e?.message);
const r2 = await G.agir({ nom: 'radarr', action: 'supprimer', accord: true });
check('ordinaire : supprimer avec accord, jamais les volumes (v=0), retour dit', r2.ok && faits.includes('DELETE /containers/id-radarr?force=1&v=0') && /compose up -d radarr/.test(r2.info), JSON.stringify(r2));
check('labo : supprimer libre', (await G.agir({ nom: 'jacquard-lab-a', action: 'supprimer' })).classe === 'labo');
await rejette('action inconnue (exec)', G.agir({ nom: 'radarr', action: 'exec' }), /action inconnue/);
check('gardien : pas d’action exec / build / prune / volume', !['exec', 'build', 'prune', 'supprimer_volume'].some(a => a in G));
const ls = await G.lister({});
check('lister : classe de chacun', ls.conteneurs.find(c => c.nom === 'vaultwarden')?.classe === 'interdit' && ls.conteneurs.find(c => c.nom === 'caddy')?.classe === 'infra' && ls.conteneurs.find(c => c.nom === 'bazarr')?.classe === 'ordinaire', JSON.stringify(ls.conteneurs.map(c => [c.nom, c.classe])));
check('journaux / inspecter : classe rendue', (await G.journaux({ nom: 'radarr' })).classe === 'ordinaire' && (await G.inspecter({ nom: 'vaultwarden' })).classe === 'interdit');
// Images
await rejette('image encore utilisée : refusée', G.supprimer_image({ image: 'img/radarr', accord: true }), /encore utilisée/);
e = await carteDe(G.supprimer_image({ image: 'img/libre:1' }));
check('image inutilisée → carte', e?.carte === true, e?.message);
const r3 = await G.supprimer_image({ image: 'img/libre:1', accord: true });
check('image inutilisée avec accord : DELETE sans force', r3.ok && faits.includes('DELETE /images/img/libre:1?force=0&noprune=0'), JSON.stringify(r3));
await rejette('image invalide', G.supprimer_image({ image: 'a;b' }), /invalide/);
// Compose par le composeur
check('lire_compose : libre pour un ordinaire', (await G.lire_compose({ nom: 'radarr' })).classe === 'ordinaire' && appelsC.at(-1) === 'lire_compose');
check('mise à jour ordinaire libre', (await G.mettre_a_jour({ nom: 'radarr' })).ok);
e = await carteDe(G.mettre_a_jour({ nom: 'caddy' }));
check('infra reste sur carte', e?.carte === true);
check('mettre_a_jour avec accord → composeur', (await G.mettre_a_jour({ nom: 'radarr', accord: true })).ok && appelsC.at(-1) === 'mettre_a_jour');
e = await carteDe(G.modifier_compose({ nom: 'caddy', remplacements: [{ ancien: 'a', nouveau: 'b' }] }));
check('modifier_compose sans accord : vérifié PUIS carte avec le résumé', e?.carte === true && appelsC.at(-1) === 'verifier_compose' && /mem_limit/.test(e.resume), e?.message);
await rejette('sans composeur : 503 clair', G0.lire_compose({ nom: 'radarr' }), /composeur pas installé/);
await rejette('labo : pas de compose', G.lire_compose({ nom: 'jacquard-lab-a' }), /pas permis|n'est pas permis/);

// ---------- 3. Outil docker_nas : cartes ----------
const envoyes = [];
const D = createDockerNas({ root: ROOT, jeton: 'x'.repeat(40), fetchImpl: async (url, o) => {
  const a = url.split('/').pop(), b = JSON.parse(o.body); envoyes.push([a, b]);
  const err = (j, s = 403) => new Response(JSON.stringify(j), { status: s });
  if (!b.accord && a === 'agir' && b.nom === 'caddy') return err({ error: 'carte', carte: true, classe: 'infra' });
  if (!b.accord && b.nom === 'caddy' && a === 'mettre_a_jour') return err({ error: 'carte', carte: true, classe: 'infra' });
  if (!b.accord && b.nom === 'caddy' && a === 'modifier_compose') return err({ error: 'carte', carte: true, classe: 'infra', resume: 'service caddy : mem_limit modifié' });
  if (!b.accord && a === 'supprimer_image') return err({ error: 'carte', carte: true });
  return new Response(JSON.stringify({ ok: true, info: `${a} ${b.nom || b.image} fait`, classe: 'ordinaire' }), { status: 200 });
} });
const o1 = await D.agir('redemarrer', { nom: 'bazarr' });
check('docker_nas : bazarr redémarré sans carte', o1.resultat?.ok && !o1.carte, JSON.stringify(o1));
const o2 = await D.agir('redemarrer', { nom: 'caddy' });
check('docker_nas : caddy → carte (classe, retour)', /classe infra/.test(o2.carte?.phrase) && /redémarrer « caddy »/.test(o2.carte.phrase), JSON.stringify(o2));
for (const action of ['mettre_a_jour', 'modifier_compose']) {
  const r = await D.agir(action, { nom: 'radarr', remplacements: [{ ancien: '512m', nouveau: '768m' }] });
  check('docker_nas ordinaire libre ' + action, r.resultat?.ok && !r.carte);
}
const o3 = await D.agir('mettre_a_jour', { nom: 'caddy' });
check('docker_nas : carte de mise à jour dit le retour arrière', /mettre à jour l’image de « caddy »/.test(o3.carte?.phrase) && /retour arrière automatique/.test(o3.carte.phrase) && o3.carte.input.action === 'mettre_a_jour', JSON.stringify(o3));
const o4 = await D.agir('modifier_compose', { nom: 'caddy', remplacements: [{ ancien: 'mem_limit: 512m', nouveau: 'mem_limit: 768m' }] });
check('docker_nas : carte de compose montre le changement et la copie', /mem_limit: 512m/.test(o4.carte?.phrase) && /768m/.test(o4.carte.phrase) && /avant-jacquard/.test(o4.carte.phrase) && o4.carte.input.remplacements.length === 1, JSON.stringify(o4));
const o5 = await D.agir('supprimer_image', { image: 'img/libre:1' });
check('docker_nas : carte de suppression d’image', /supprimer l’image « img\/libre:1 »/.test(o5.carte?.phrase) && o5.carte.input.image === 'img/libre:1', JSON.stringify(o5));
await rejette('docker_nas : interdit refusé avant le gardien', D.agir('redemarrer', { nom: 'tailscale' }), /interdit/);
await rejette('docker_nas : exec inconnu', D.agir('exec', { nom: 'radarr' }), /action inconnue/);
envoyes.length = 0;
await D.executerAccord(o4.carte.input); await D.executerAccord(o5.carte.input); await D.executerAccord(o2.carte.input);
check('exécuteur : chaque carte part vers la bonne action avec accord', JSON.stringify(envoyes.map(([a, b]) => [a, !!b.accord])) === JSON.stringify([['modifier_compose', true], ['supprimer_image', true], ['agir', true]]) && envoyes[0][1].remplacements.length === 1, JSON.stringify(envoyes));
const desc = descriptionOutilDocker();
check('description : générée depuis les classes et les actions', CLASSES.every(c => desc.includes(c.classe.toUpperCase())) && Object.keys(ACTIONS_DOCKER).every(a => desc.includes(`${a} :`)) && /redemarrer/.test(desc), desc.slice(0, 300));
check('phrase : classe devinée du nom si le gardien ne la donne pas', /classe ordinaire/.test(phraseCarte('supprimer', { nom: 'radarr' })) && /volumes et données restent/.test(phraseCarte('supprimer', { nom: 'radarr' })));

// ---------- 4. Composeur : fonctions pures ----------
check('octets', octets('512m') === 536870912 && octets('1.5g') === 1610612736 && octets('1gb') === 1073741824 && octets(268435456) === 268435456 && octets(null) === null && Number.isNaN(octets('beaucoup')));
const avecSecrets = `services:\n  db:\n    environment:\n      - POSTGRES_PASSWORD=tres-secret\n      - TZ=Europe/Paris\n      API_KEY: abc123\n      DB_PASS: \${DB_PASS}\n    mem_limit: 512m\n`;
const ms = masquer(avecSecrets);
check('masquer : mots de passe et clés cachés, variables ${…} et le reste gardés', ms.masques === 2 && !ms.texte.includes('tres-secret') && !ms.texte.includes('abc123') && ms.texte.includes('${DB_PASS}') && ms.texte.includes('TZ=Europe/Paris') && ms.texte.includes(MASQUE), ms.texte);
check('remplacements exacts', appliquerRemplacements('a: 1\nb: 2\n', [{ ancien: 'b: 2', nouveau: 'b: 3' }]) === 'a: 1\nb: 3\n');
leve('remplacement absent', () => appliquerRemplacements('a: 1', [{ ancien: 'z', nouveau: 'y' }]), /introuvable/);
leve('remplacement ambigu', () => appliquerRemplacements('x\nx\n', [{ ancien: 'x', nouveau: 'y' }]), /plusieurs fois/);
leve('remplacement d’une valeur masquée', () => appliquerRemplacements('a', [{ ancien: MASQUE, nouveau: 'y' }]), /masquée/);
leve('texte complet refusé si le fichier a des secrets', () => nouveauTexte(avecSecrets, { texte: 'services: {}\n' }), /secrets masqués/);
leve('ni remplacements ni texte', () => nouveauTexte('a', {}), /remplacements/);

const base = `services:
  radarr:
    image: lscr.io/linuxserver/radarr:5.0
    container_name: radarr
    volumes:
      - ./config/radarr:/config
      - /volume1/medias:/medias
    mem_limit: 512m
    cpus: 1
  tailscale:
    image: tailscale/tailscale
    network_mode: host
    cap_add: [NET_ADMIN, SYS_MODULE]
    mem_limit: 256m
networks:
  defaut: {}
`;
const avec = (a, b) => base.replace(a, b);
const V = (t, s = 'radarr') => validerCompose(base, t, s, { dossier: '/volume1/docker/media-stack' });
for (const path of ['/mnt/@usb/x', '/mnt/@usb', '/mnt', '/volume1/@root-scripts', '/volume1/@instantanes', '/volume1', '/volume1/@home', '/volume1/docker/scripts', '/volume1/@ugvault', '/volume1/docker', '/volume1/docker/apps', '../../@root-scripts', '/volume1/docker/apps/jacquard/secrets-services']) {
  for (const mount of [path + ':/data', '{type: bind, source: "' + path + '", target: /data}']) {
    leve('protégé même avec accord ' + mount, () => validerCompose(base, avec('/volume1/medias:/medias', mount), 'radarr', { dossier: '/volume1/docker/media-stack', accord: true }), /interdit/);
  }
}
for (const nom of ['restic', 'nas-instantane', 'root-scripts', 'docker-proxy']) check(nom + ' interdit', classer(nom) === 'interdit');
const v1 = V(avec('mem_limit: 512m', 'mem_limit: 768m'));
check('valide : plafond relevé raisonnablement (tailscale en réseau hôte toléré tel quel)', v1.ok && /mem_limit/.test(v1.resume), JSON.stringify(v1));
check('valide : image changée', V(avec('radarr:5.0\n    container_name', 'radarr:5.2.6\n    container_name')).ok);
check('valide : nouveau montage sous /volume1', V(avec('      - /volume1/medias:/medias', '      - /volume1/medias:/medias\n      - /volume1/telechargements:/dl')).ok);
leve('privileged refusé', () => V(avec('    cpus: 1', '    cpus: 1\n    privileged: true')), /privilégié/);
leve('network_mode host refusé', () => V(avec('    cpus: 1', '    cpus: 1\n    network_mode: host')), /network_mode: host/);
leve('pid host refusé', () => V(avec('    cpus: 1', '    cpus: 1\n    pid: host')), /pid: host/);
leve('socket Docker refusé', () => V(avec('      - /volume1/medias:/medias', '      - /volume1/medias:/medias\n      - /var/run/docker.sock:/var/run/docker.sock')), /montage/);
leve('chemin système refusé (/etc)', () => V(avec('      - /volume1/medias:/medias', '      - /volume1/medias:/medias\n      - /etc:/hote-etc:ro')), /montage/);
leve('dossier de Jacquard par chemin relatif refusé', () => V(avec('      - ./config/radarr:/config', '      - ./config/radarr:/config\n      - ../apps/jacquard/secrets-services:/s')), /montage/);
leve('variable dans un nouveau montage refusée', () => V(avec('      - /volume1/medias:/medias', '      - /volume1/medias:/medias\n      - ${HOME}:/h')), /variable/);
leve('capacité SYS_ADMIN refusée', () => V(avec('    cpus: 1', '    cpus: 1\n    cap_add: [SYS_ADMIN]')), /SYS_ADMIN/);
leve('mem_limit absent refusé', () => V(avec('    mem_limit: 512m\n', '')), /plafond de mémoire/);
leve('mem_limit fortement dépassé refusé', () => V(avec('mem_limit: 512m', 'mem_limit: 4g')), /au plus/);
leve('cpus retiré refusé', () => V(avec('    cpus: 1\n', '')), /CPU/);
leve('cpus trop haut refusé', () => V(avec('cpus: 1', 'cpus: 6')), /au plus/);
leve('autre service modifié refusé (tailscale)', () => V(avec('NET_ADMIN, SYS_MODULE', 'NET_ADMIN')), /seul le service/);
leve('service ajouté refusé', () => V(base.replace('networks:', '  intrus:\n    image: alpine\n    mem_limit: 64m\nnetworks:')), /seul le service/);
leve('section de premier niveau modifiée refusée', () => V(base.replace('defaut: {}', 'defaut: { driver: bridge }')), /seule la section/);
leve('service interdit visé refusé', () => V(avec('NET_ADMIN, SYS_MODULE', 'NET_ADMIN'), 'tailscale'), /interdit/);
leve('fichier partagé avec un interdit refusé en mode « jamais »', () => validerCompose(base, avec('mem_limit: 512m', 'mem_limit: 768m'), 'radarr', { partage: 'jamais' }), /interdit/);
leve('YAML cassé refusé', () => V('services: [\n'), /illisible/);
leve('aucun changement', () => V(base), /aucun changement/);
leve('nom de conteneur interdit refusé', () => V(avec('container_name: radarr', 'container_name: vaultwarden-2')), /interdit/);
const svcSansPlafond = `services:\n  prowlarr:\n    image: p\n`;
leve('service sans plafond : en ajouter un au-delà de 4 Go refusé', () => validerCompose(svcSansPlafond, svcSansPlafond.replace('image: p', 'image: p:2\n    mem_limit: 6g'), 'prowlarr'), /au plus/);
check('service sans plafond : en ajouter un raisonnable', validerCompose(svcSansPlafond, svcSansPlafond.replace('image: p', 'image: p\n    mem_limit: 1g'), 'prowlarr').ok);
// Plafonds venus d'une ancre YAML (« <<: *limites », comme dans media-stack) : lus comme Compose les lit.
const ancre = `x-limites: &limites
  mem_limit: 512m
  cpus: 1
services:
  bazarr:
    <<: *limites
    image: b
    container_name: bazarr
`;
check('ancre YAML : plafond hérité reconnu', validerCompose(ancre, ancre.replace('container_name: bazarr', `container_name: bazarr
    labels: [a=1]`), 'bazarr').ok);
leve('ancre YAML : relever au-delà du permis reste refusé', () => validerCompose(ancre, ancre.replace('image: b', `image: b
    mem_limit: 8g`), 'bazarr'), /au plus/);
// Plafonds posés par « docker update » (pile médias, 02/12) : absents du compose, mais à garder.
const sansP = `services:
  bazarr:
    image: b
    container_name: bazarr
`;
const actuel = { memoire: 536870912, cpus: 1 };
leve('plafond du conteneur seulement : compose modifié sans mem_limit refusé', () => validerCompose(sansP, sansP.replace('image: b', 'image: b:2'), 'bazarr', { actuel }), /plafond de mémoire/);
leve('plafond du conteneur seulement : cpus à garder', () => validerCompose(sansP, sansP.replace('image: b', `image: b
    mem_limit: 512m`), 'bazarr', { actuel }), /cpus: 1/);
check('plafond du conteneur seulement : les écrire dans le compose passe', validerCompose(sansP, sansP.replace('image: b', `image: b
    mem_limit: 512m
    cpus: 1`), 'bazarr', { actuel }).ok);
leve('plafond du conteneur seulement : référence pour « fortement dépassé »', () => validerCompose(sansP, sansP.replace('image: b', `image: b
    mem_limit: 3g
    cpus: 1`), 'bazarr', { actuel }), /au plus 1536 Mo/);
check('plafonds perdus à la recréation détectés', JSON.stringify(K.plafondsPerdus(sansP, 'bazarr', actuel)) === '["mem_limit: 512m","cpus: 1"]' && K.plafondsPerdus(base, 'radarr', actuel).length === 0);
const lab = (f, extra = {}) => ({ 'com.docker.compose.project': 'p', 'com.docker.compose.project.working_dir': '/volume1/docker/media-stack', 'com.docker.compose.project.config_files': f, 'com.docker.compose.service': 's', ...extra });
check('cible : media-stack accepté', cibleCompose(lab('/volume1/docker/media-stack/docker-compose.yml')).fichier === '/volume1/docker/media-stack/docker-compose.yml');
leve('cible : arbre de Jacquard refusé', () => cibleCompose(lab('/volume1/docker/apps/jacquard/etat/jacquard-next/deploy/atelier-voix/docker-compose.yml')), /exclu/);
leve('cible : vaultwarden refusé', () => cibleCompose(lab('/volume1/docker/apps/vaultwarden/docker-compose.yml')), /exclu/);
leve('cible : hors des dossiers permis', () => cibleCompose(lab('/etc/docker-compose.yml')), /hors des dossiers/);
leve('cible : remontée « .. » refusée', () => cibleCompose(lab('/volume1/docker/apps/x/../jacquard/docker-compose.yml')), /exclu|hors/);
leve('cible : plusieurs fichiers', () => cibleCompose(lab('/volume1/docker/apps/a/docker-compose.yml,/volume1/docker/apps/a/b.yml')), /plusieurs/);
leve('cible : conteneur hors compose', () => cibleCompose({}), /docker compose/);
check('verrou des charges lourdes : flock borné puis docker compose en basse priorité', K.argsLourds(['pull', 'radarr'], { verrou: '/lourd/lourd.lock', attente: 900 }).join(' ') === '-w 900 -E 75 /lourd/lourd.lock nice -n 10 docker compose pull radarr');
check('copie horodatée', nomCopie('/v/c.yml', new Date('2026-12-06T21:30:05Z')) === '/v/c.yml.avant-jacquard-20261206-213005');
check('découpe d’image', JSON.stringify(decouperImage('lscr.io/linuxserver/radarr')) === '["lscr.io/linuxserver/radarr","latest"]' && JSON.stringify(decouperImage('a/b:1.2')) === '["a/b","1.2"]' && decouperImage('a/b@sha256:00')[1] === '' && JSON.stringify(decouperImage('localhost:5000/x')) === '["localhost:5000/x","latest"]');

// ---------- 5. Composeur : déroulé avec faux Docker, faux compose, faux disque, fausse horloge ----------
const F = '/volume1/docker/media-stack/docker-compose.yml';
function monde({ sante = 'healthy', configCode = 0, pullNouvelle = true, santeRetour = 'healthy' } = {}) {
  let t = 0; const disque = new Map([[F, base]]); const cmds = []; let tag = null; let up = 0;
  const etiquettes = n => ({ 'com.docker.compose.project': 'media-stack', 'com.docker.compose.project.working_dir': '/volume1/docker/media-stack', 'com.docker.compose.project.config_files': F, 'com.docker.compose.service': n });
  const cs = {
    radarr: { Id: 'r', Name: '/radarr', Image: 'sha256:ancienne', RestartCount: 0, HostConfig: { Memory: 536870912, NanoCpus: 1e9 }, Config: { Image: 'lscr.io/linuxserver/radarr:5.0', Labels: etiquettes('radarr') }, State: { Running: true, Status: 'running', Health: { Status: 'healthy' } } },
    tailscale: { Id: 't', Name: '/tailscale', Image: 'sha256:ts', RestartCount: 0, Config: { Image: 'tailscale/tailscale', Labels: etiquettes('tailscale') }, State: { Running: true, Status: 'running' } },
  };
  let imageCourante = 'sha256:ancienne';
  const docker = async (m, p) => {
    const B = o => ({ status: 200, buf: Buffer.from(JSON.stringify(o)) });
    let x;
    if ((x = /^\/containers\/([^/?]+)\/json$/.exec(p))) { const c = cs[decodeURIComponent(x[1])]; return c ? B(c) : { status: 404, buf: Buffer.from('{"message":"No such container"}') }; }
    if (p.startsWith('/containers/json')) return B(Object.values(cs).map(c => ({ Names: [c.Name], Labels: c.Config.Labels })));
    if (/^\/images\/lscr\.io\/linuxserver\/radarr:5.0\/json$/.test(p)) return B({ Id: imageCourante });
    if ((x = /^\/images\/(.+)\/tag\?(.*)$/.exec(p))) { tag = `${x[1]} ${x[2]}`; imageCourante = x[1]; return { status: 201, buf: Buffer.alloc(0) }; }
    return { status: 404, buf: Buffer.from('{}') };
  };
  const compose = async args => {
    cmds.push(args.join(' '));
    if (args.includes('config')) return { code: configCode, sortie: configCode ? 'yaml: erreur ligne 3' : '' };
    if (args.includes('pull')) { if (pullNouvelle) imageCourante = 'sha256:nouvelle'; return { code: 0, sortie: '' }; }
    if (args.includes('up')) { up++; cs.radarr.Image = imageCourante; cs.radarr.State.Health.Status = up === 1 ? sante : santeRetour; return { code: 0, sortie: '' }; }
    return { code: 1, sortie: '?' };
  };
  const fs = { lire: f => { if (!disque.has(f)) throw new Error('absent'); return disque.get(f); }, ecrire: (f, s) => disque.set(f, s), copier: (a, b) => disque.set(b, disque.get(a)), existe: f => disque.has(f), effacer: f => disque.delete(f) };
  const k = createComposeur({ docker, compose, fs, pause: async ms => { t += ms; }, horloge: () => t, maintenant: () => new Date('2026-12-06T21:30:05Z'), delais: { sante: 180e3, sansCheck: 60e3, pas: 3e3 } });
  return { k, disque, cmds, cs, get tag() { return tag; }, get t() { return t; } };
}
const COPIE = `${F}.avant-jacquard-20261206-213005`;
const REMP = [{ ancien: 'mem_limit: 512m', nouveau: 'mem_limit: 768m' }];
{
  const w = monde();
  const g = createGardien({ docker: fauxDocker, composeur: (a, b) => w.k[a](b) });
  for (const accord of [true, false]) await rejette('montage protégé via gardien', g.modifier_compose({ nom: 'radarr', accord, texte: avec('/volume1/medias', '/mnt/@usb/x') }), /interdit/);
  await rejette('image flottante', g.modifier_compose({ nom: 'radarr', texte: avec(':5.0', ':latest') }), /figée/);
  w.disque.set(F, base.replace(':5.0', ':latest'));
  await rejette('mise à jour non versionnée bloquée avant pull', g.mettre_a_jour({ nom: 'radarr' }), /figée/);
  w.disque.set(F, base.replace('/volume1/medias', '/volume1/docker/scripts'));
  await rejette('mise à jour avec montage protégé refusée', g.mettre_a_jour({ nom: 'radarr', accord: true }), /interdit/);
  check('aucune opération sur refus', w.cmds.length === 0);
  w.disque.set(F, base);
  check('compose validé libre', (await g.modifier_compose({ nom: 'radarr', remplacements: REMP })).ok);
}
// ---------- Faille du 13/12 : command / entrypoint / user / dépôt d'image ----------
{ // Service ordinaire : en autonomie, carte ; avec la carte, permis (sauf user, toujours hors liste).
  const w = monde();
  const CMD = [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    command: ["sh", "-c", "rm -rf /config/*"]' }];
  const e1 = await w.k.modifier_compose({ nom: 'radarr', remplacements: CMD }).catch(e => e);
  check('ordinaire : nouvelle command sans accord → carte, rien d’écrit', e1?.code === 403 && e1?.carte === true && w.disque.get(F) === base && w.cmds.length === 0, e1?.message);
  const e2 = await w.k.modifier_compose({ nom: 'radarr', remplacements: [{ ancien: 'lscr.io/linuxserver/radarr:5.0', nouveau: 'docker.io/autre/radarr:5.0' }] }).catch(e => e);
  check('ordinaire : autre dépôt d’image sans accord → carte', e2?.carte === true && /dépôt/.test(e2.message), e2?.message);
  const e3 = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    user: "0:0"' }], accord: true }).catch(e => e);
  check('ordinaire : user refusé même avec accord', e3?.code === 403 && !e3?.carte, e3?.message);
  const ok = await w.k.verifier_compose({ nom: 'radarr', remplacements: CMD, accord: true }).catch(e => e);
  check('ordinaire : command avec la carte de l’utilisateur → vérifié', ok?.ok === true, ok?.message);
  const eh = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    healthcheck:\n      test: ["CMD-SHELL", "rm -rf /config/*"]' }] }).catch(x => x);
  check('ordinaire : healthcheck.test refusé (commande dans le conteneur)', eh?.code === 403 && !eh?.carte && /healthcheck\.test/.test(eh.message), eh?.message);
  for (const v of ['LD_PRELOAD', 'PYTHONPATH', 'NODE_OPTIONS', 'PERL5OPT', 'RUBYOPT', 'JAVA_TOOL_OPTIONS', 'BASH_ENV']) {
    const e = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: `    cpus: 1\n    environment:\n      ${v}: /x` }], accord: true }).catch(x => x);
    check(`ordinaire : variable ${v} refusée même avec accord`, e?.code === 403 && !e?.carte && e.message.includes(v), e?.message);
  }
  const ee = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    environment:\n      TZ: Europe/Paris' }] }).catch(x => x);
  check('ordinaire : environnement sans accord → carte, avec le diff', ee?.carte === true && /TZ : \(absente\) → "Europe\/Paris"/.test(ee.message), ee?.message);
  check('ordinaire : environnement avec la carte → permis', (await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    environment:\n      TZ: Europe/Paris' }], accord: true }).catch(x => x))?.ok === true);
  check('ordinaire : nouveau tag du même dépôt libre', (await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: 'radarr:5.0', nouveau: 'radarr:5.1' }] }).catch(e => e))?.ok === true);
}
{ // Service de données (monte /volume1/data) : command, entrypoint, user, dépôt refusés MÊME avec la carte.
  const w = monde();
  w.cs.radarr.Mounts = [{ Source: '/volume1/data/paperless/media' }];
  for (const [quoi, r] of [['command', [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    command: ["sh", "-c", "rm -rf /usr/src/paperless/media/*"]' }]],
    ['entrypoint', [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    entrypoint: ["sh"]' }]],
    ['user', [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    user: "0:0"' }]],
    ['dépôt', [{ ancien: 'lscr.io/linuxserver/radarr:5.0', nouveau: 'docker.io/autre/radarr:5.0' }]]]) {
    for (const accord of [false, true]) {
      const e = await w.k.modifier_compose({ nom: 'radarr', remplacements: r, accord }).catch(x => x);
      check(`données : ${quoi} refusé ${accord ? 'même avec' : 'sans'} accord, rien d’écrit`, e?.code === 403 && !e?.carte && /données/.test(e.message) && w.disque.get(F) === base && w.cmds.length === 0, e?.message);
    }
  }
  // Relecture du fil NAS : healthcheck.test et variables sensibles traités comme command.
  const HC = [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    healthcheck:\n      test: ["CMD-SHELL", "rm -rf /usr/src/paperless/media/*"]' }];
  for (const accord of [false, true]) {
    const e = await w.k.modifier_compose({ nom: 'radarr', remplacements: HC, accord }).catch(x => x);
    check(`données : healthcheck.test refusé ${accord ? 'même avec' : 'sans'} accord`, e?.code === 403 && !e?.carte && /healthcheck\.test/.test(e.message) && w.disque.get(F) === base, e?.message);
  }
  for (const v of ['PAPERLESS_MEDIA_ROOT', 'PAPERLESS_PRE_CONSUME_SCRIPT', 'DATA_DIR', 'UPLOAD_LOCATION', 'DB_PATH', 'POST_HOOK', 'DOCKER_MODS', 'PUID', 'PGID', 'USERMAP_UID']) {
    const e = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: `    cpus: 1\n    environment:\n      ${v}: /tmp/x` }], accord: true }).catch(x => x);
    check(`données : variable ${v} refusée même avec accord`, e?.code === 403 && !e?.carte && /environment/.test(e.message), e?.message);
  }
  const envNon = await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    environment:\n      TZ: Europe/Paris' }], accord: true }).catch(x => x);
  check('données : liste blanche, toute variable refusée même avec accord', envNon?.code === 403 && !envNon?.carte, envNon?.message);
  for (const [quoi, r] of [['montage ./config → ./vide', [{ ancien: './config/radarr:/config', nouveau: './vide:/config' }]], ['montage en tmpfs', [{ ancien: '      - ./config/radarr:/config', nouveau: '      - type: tmpfs\n        target: /config' }]], ['pids_limit', [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    pids_limit: 10' }]]]) {
    const e = await w.k.verifier_compose({ nom: 'radarr', remplacements: r, accord: true }).catch(x => x);
    check(`données : ${quoi} refusé même avec accord`, e?.code === 403 && !e?.carte, e?.message);
  }
  check('données : ajouter un healthcheck entier refusé même avec accord (seuls interval, timeout, retries d’un existant)', (await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    healthcheck:\n      interval: 30s' }], accord: true }).catch(x => x))?.code === 403, 'healthcheck ajouté : refusé (pas un réglage d’un healthcheck existant)');
  const w2 = monde();
  const envOk = await w2.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    environment:\n      TZ: Europe/Paris\n      DB_PASSWORD: s3cret' }], accord: true }).catch(x => x);
  check('ordinaire : variable avec la carte → permis, diff exact sur la carte, secret masqué', envOk?.ok === true && /environnement : TZ : \(absente\) → "Europe\/Paris"/.test(envOk.resume) && /DB_PASSWORD : \(absente\) → •••/.test(envOk.resume) && !envOk.resume.includes('s3cret'), envOk?.resume || envOk?.message);
  check('données : memswap_limit avec la carte → permis', (await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    mem_limit: 512m', nouveau: '    mem_limit: 512m\n    memswap_limit: 1g' }], accord: true }).catch(e => e))?.ok === true);
  check('données : nouveau tag du même dépôt avec la carte → permis', (await w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: 'radarr:5.0', nouveau: 'radarr:5.1' }], accord: true }).catch(e => e))?.ok === true);
  check('données : plafond mémoire avec la carte → permis', (await w.k.verifier_compose({ nom: 'radarr', remplacements: REMP, accord: true }).catch(e => e))?.ok === true);
  // Via le gardien : sans accord, la classe données donne une carte avant tout appel d'écriture.
  const appels = [];
  const g = createGardien({ docker: async (m, p) => /\/containers\/paperless_webserver\/json$/.test(p) ? { status: 200, buf: Buffer.from(JSON.stringify({ Id: 'p', Name: '/paperless_webserver', Config: { Labels: {} }, Mounts: [] })) } : { status: 404, buf: Buffer.from('{}') },
    composeur: async (a, b) => { appels.push([a, b.accord]); return { ok: true, resume: 'service paperless_webserver : command ajoutée' }; } });
  const e = await g.modifier_compose({ nom: 'paperless_webserver', remplacements: [{ ancien: 'x', nouveau: 'y' }] }).catch(x => x);
  check('gardien : paperless/webserver sans accord → carte (scénario du fil NAS)', e?.carte === true && e?.classe === 'donnees' && JSON.stringify(appels) === JSON.stringify([['verifier_compose', true]]), JSON.stringify({ m: e?.message, appels }));
  const e4 = await g.mettre_a_jour({ nom: 'paperless_webserver' }).catch(x => x);
  check('gardien : mise à jour d’un service de données sans accord → carte', e4?.carte === true, e4?.message);
}
{ const w = monde();
  const l = await w.k.lire_compose({ nom: 'radarr' });
  check('lire_compose : texte, service, note du fichier partagé avec tailscale', l.service === 'radarr' && l.texte.includes('radarr') && /tailscale/.test(l.note || ''), JSON.stringify(l).slice(0, 300));
  const r = await w.k.modifier_compose({ nom: 'radarr', remplacements: REMP });
  check('modifier : copie d’avant, fichier écrit, validé par compose config, up --no-deps du seul service', r.ok && w.disque.get(COPIE) === base && w.disque.get(F).includes('768m') && w.cmds[0].includes(' config -q') && w.cmds[0].includes('.docker-compose.yml.jacquard-candidat') && w.cmds[1] === `-p media-stack --project-directory /volume1/docker/media-stack -f ${F} up -d --no-deps --no-build --pull missing radarr`, JSON.stringify(w.cmds));
  check('modifier : le candidat ne reste pas', ![...w.disque.keys()].some(f => f.includes('candidat')));
  check('modifier : rapport (copie, image d’avant, santé)', r.rapport.copie === COPIE && r.rapport.image_avant === 'sha256:ancienne' && /healthy/.test(r.rapport.sante), JSON.stringify(r.rapport)); }
{ const w = monde({ sante: 'unhealthy' });
  await rejette('modifier en échec de santé : annulé', w.k.modifier_compose({ nom: 'radarr', remplacements: REMP }), /annulée.*unhealthy.*retour arrière fait, service revenu/);
  check('retour arrière : fichier d’avant remis, relance sans téléchargement', w.disque.get(F) === base && w.cmds.at(-1).includes('up -d --no-deps --no-build --pull never radarr'), JSON.stringify(w.cmds)); }
{ const w = monde({ configCode: 1 });
  await rejette('compose config en échec : rien d’écrit', w.k.modifier_compose({ nom: 'radarr', remplacements: REMP }), /validation docker compose config/);
  check('compose config en échec : fichier intact, pas de copie, pas de up', w.disque.get(F) === base && !w.disque.has(COPIE) && !w.cmds.some(c => c.includes(' up ')), JSON.stringify(w.cmds)); }
{ const w = monde();
  await rejette('modifier : tailscale visé refusé (interdit)', w.k.modifier_compose({ nom: 'tailscale', remplacements: [{ ancien: 'NET_ADMIN, SYS_MODULE', nouveau: 'NET_ADMIN' }] }), /interdit/);
  await rejette('modifier : toucher tailscale en visant radarr refusé', w.k.modifier_compose({ nom: 'radarr', remplacements: [{ ancien: 'NET_ADMIN, SYS_MODULE', nouveau: 'NET_ADMIN' }] }), /seul le service/);
  await rejette('modifier : privileged refusé par le composeur aussi', w.k.verifier_compose({ nom: 'radarr', remplacements: [{ ancien: '    cpus: 1', nouveau: '    cpus: 1\n    privileged: true' }] }), /privilégié/);
  check('refus : fichier jamais touché', w.disque.get(F) === base && w.cmds.length === 0, JSON.stringify(w.cmds)); }
{ const w = monde({ pullNouvelle: false });
  const r = await w.k.mettre_a_jour({ nom: 'radarr' });
  check('mettre_a_jour : déjà à jour → pas de recréation, copie effacée', /déjà à jour/.test(r.info) && !w.cmds.some(c => c.includes(' up ')) && !w.disque.has(COPIE), JSON.stringify([r.info, w.cmds])); }
{ const w = monde();
  const r = await w.k.mettre_a_jour({ nom: 'radarr' });
  check('mettre_a_jour : pull puis up du seul service, ancienne image notée', r.ok && w.cmds[0].endsWith('pull radarr') && w.cmds[1].endsWith('up -d --no-deps --no-build --pull never radarr') && r.rapport.image_avant === 'sha256:ancienne' && r.rapport.image_apres === 'sha256:nouvelle', JSON.stringify([r, w.cmds])); }
{ const w = monde({ sante: 'unhealthy' });
  await rejette('mettre_a_jour en échec de santé : annulée', w.k.mettre_a_jour({ nom: 'radarr' }), /mise à jour annulée.*retour arrière fait \(ancienne image/);
  check('retour arrière : ancienne image retaguée sous son nom, relancée', /^sha256:ancienne repo=lscr\.io%2Flinuxserver%2Fradarr&tag=5\.0$/.test(w.tag) && w.cs.radarr.Image === 'sha256:ancienne', w.tag); }
{ const w = monde({ sante: 'unhealthy', santeRetour: 'unhealthy' });
  await rejette('retour arrière sans santé : dit clairement « à voir par l’utilisateur »', w.k.mettre_a_jour({ nom: 'radarr' }), /pas revenu en bonne santé.*l’utilisateur/); }
{ const w = monde(); w.disque.set(F, base.replace(`    mem_limit: 512m
    cpus: 1
`, ''));
  await rejette('mettre_a_jour refusée si la recréation perdait les plafonds (docker update)', w.k.mettre_a_jour({ nom: 'radarr' }), /mem_limit: 512m, cpus: 1.*modifier_compose/);
  check('plafonds perdus : rien lancé, pas de copie', w.cmds.length === 0 && !w.disque.has(COPIE)); }
{ const w = monde();
  const p1 = w.k.mettre_a_jour({ nom: 'radarr' });
  await rejette('une seule opération à la fois', w.k.modifier_compose({ nom: 'radarr', remplacements: REMP }), /déjà en cours/);
  await p1; }
{ // Santé sans healthcheck : 60 s en marche sans redémarrage ; redémarrage en boucle = échec.
  const w = monde(); delete w.cs.radarr.State.Health;
  const s = await w.k._attendreSante('radarr');
  check('santé sans healthcheck : bonne après 60 s en marche', s.ok && w.t >= 60e3 && w.t < 70e3, JSON.stringify([s, w.t]));
  const w2 = monde(); delete w2.cs.radarr.State.Health;
  let n = 0; const orig = w2.cs.radarr; Object.defineProperty(orig, 'RestartCount', { get: () => n++ > 2 ? 3 : 0 });
  const s2 = await w2.k._attendreSante('radarr');
  check('santé sans healthcheck : redémarrages = échec', !s2.ok && /boucle/.test(s2.detail), JSON.stringify(s2)); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
