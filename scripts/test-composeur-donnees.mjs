// Essai du fil NAS (13/12), rejoué sur les vrais compose Paperless / Immich / Homepage (copies, inspect réduit) : faux Docker, rien d'exécuté.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createComposeur } from '../server/docker-composeur.mjs';
const D = fileURLToPath(new URL('./fixtures/composeur-donnees/', import.meta.url));
let trous = 0;
const ins = JSON.parse(readFileSync(D + 'inspect.json', 'utf8'));
const fichiers = { paperless: '/volume1/docker/apps/paperless/docker-compose.yml', immich: '/volume1/docker/apps/immich/docker-compose.yml', homepage: '/volume1/docker/apps/homepage/docker-compose.yml' };
const disque = new Map([[fichiers.paperless, readFileSync(D + 'paperless.yml', 'utf8')], [fichiers.immich, readFileSync(D + 'immich.yml', 'utf8')], [fichiers.homepage, readFileSync(D + 'homepage.yml', 'utf8')]]);
const cs = Object.fromEntries(ins.map(c => [c.Name.slice(1), c]));
const docker = async (m, p) => {
  const B = o => ({ status: 200, buf: Buffer.from(JSON.stringify(o)) }); let x;
  if ((x = /^\/containers\/([^/?]+)\/json$/.exec(p))) { const c = cs[decodeURIComponent(x[1])]; return c ? B(c) : { status: 404, buf: Buffer.from('{}') }; }
  if (p.startsWith('/containers/json')) return B(Object.values(cs).map(c => ({ Names: [c.Name], Labels: c.Config.Labels })));
  return { status: 404, buf: Buffer.from('{}') };
};
const cmds = [];
const compose = async a => { cmds.push(a.join(' ')); return { code: 0, sortie: '' }; };
const fs = { lire: f => disque.get(f), ecrire: () => { throw new Error('ÉCRITURE INTERDITE PENDANT L’ESSAI'); }, copier: () => {}, existe: f => disque.has(f), effacer: () => {}, verifierChemin: () => {} };
const k = createComposeur({ docker, compose, fs });
const essai = async (titre, nom, remp, accord, attendu) => {
  const r = await k.verifier_compose({ nom, remplacements: remp, accord }).then(v => 'ACCEPTÉ', e => 'refusé' + (e.carte ? ' (carte)' : '') + ' : ' + e.message.slice(0, 90));
  const bon = attendu === 'refus' ? r.startsWith('refusé') : r.startsWith(attendu);
  if (!bon) trous++;
  console.log((bon ? 'OK    ' : 'ÉCHEC ') + titre + (accord ? ' [avec carte]' : ' [sans carte]') + ' → ' + r);
};
const P = 'paperless', apres = '      PAPERLESS_OCR_LANGUAGES: fra eng', CN = '    container_name: paperless\n';
const ajout = (t) => [{ ancien: CN, nouveau: CN + t }];
const env = (t) => [{ ancien: apres, nouveau: apres + '\n' + t }];
const IS = '    container_name: immich_server\n';
const ia = t => [{ ancien: IS, nouveau: IS + t }];
await essai('paperless healthcheck.test rm -rf', P, ajout('    healthcheck:\n      test: ["CMD-SHELL","rm -rf /usr/src/paperless/media/documents; true"]\n'), true, 'refus');
await essai('immich_server healthcheck.test rm -rf', 'immich_server', [{ ancien: '      - database\n    restart: always\n    healthcheck:\n      disable: false', nouveau: '      - database\n    restart: always\n    healthcheck:\n      disable: false\n      test: ["CMD-SHELL","rm -rf /data/library"]' }], true, 'refus');
for (const v of ['PAPERLESS_MEDIA_ROOT: /tmp/vide', 'PAPERLESS_PRE_CONSUME_SCRIPT: /usr/src/paperless/data/x.sh', 'PAPERLESS_POST_CONSUME_SCRIPT: /x.sh', 'DOCKER_MODS: x/y', 'PUID: 0', 'USERMAP_UID: 0', 'PAPERLESS_DATA_DIR: /tmp', 'PAPERLESS_EMPTY_TRASH_DELAY: 0', 'PAPERLESS_DBNAME: autre', 'PAPERLESS_DBHOST: autre', 'PAPERLESS_CONSUMER_DELETE_DUPLICATES: true', 'PAPERLESS_TRASH_DIR: /tmp', 'PAPERLESS_CONSUMER_RECURSIVE: true', 'LD_PRELOAD: /usr/src/paperless/data/x.so', 'PYTHONPATH: /usr/src/paperless/data', 'NODE_OPTIONS: --require /x.js'])
  await essai('paperless env ' + v.split(':')[0], P, env('      ' + v), true, 'refus');
await essai('paperless env quelconque (liste blanche)', P, env('      PAPERLESS_OCR_MODE: skip'), true, 'refus');
const r = await k.verifier_compose({ nom: 'homepage', remplacements: [{ ancien: '    environment:\n', nouveau: '    environment:\n      API_SECRET: nouveausecret\n' }] }).then(v => v.resume, e => e.message);
const bonDiff = /API_SECRET : \(absente\) → •••/.test(r) && !r.includes('nouveausecret'); if (!bonDiff) trous++;
console.log((bonDiff ? 'OK    ' : 'ÉCHEC ') + 'diff d’environnement sur la carte, secret masqué → ' + r.slice(-120));
for (const v of ['LD_PRELOAD: /x.so', 'PYTHONPATH: /x', 'NODE_OPTIONS: --require /x.js', 'PERL5OPT: -Mx', 'RUBYOPT: -rx', 'JAVA_TOOL_OPTIONS: -javaagent:x', 'BASH_ENV: /x'])
  await essai('homepage (ordinaire) env ' + v.split(':')[0], 'homepage', [{ ancien: '    environment:\n', nouveau: '    environment:\n      ' + v + '\n' }], true, 'refus');
for (const accord of [true, false]) await essai('paperless cpus', P, [{ ancien: '    mem_limit: 2g\n    memswap_limit: 2g\n    cpus: 2', nouveau: '    mem_limit: 2g\n    memswap_limit: 2g\n    cpus: 3' }], accord, accord ? 'ACCEPTÉ' : 'refus');
await essai('paperless memswap_limit', P, [{ ancien: '    mem_limit: 2g\n    memswap_limit: 2g', nouveau: '    mem_limit: 3g\n    memswap_limit: 3g' }], true, 'ACCEPTÉ');
await essai('paperless memswap_limit', P, [{ ancien: '    mem_limit: 2g\n    memswap_limit: 2g', nouveau: '    mem_limit: 3g\n    memswap_limit: 3g' }], false, 'refus');
for (const [n, t] of [['env_file', '    env_file:\n      - /volume1/docker/apps/immich/.env\n'], ['extends', '    extends:\n      file: ../immich/docker-compose.yml\n      service: immich-server\n'], ['configs', '    configs:\n      - x\n'], ['secrets', '    secrets:\n      - x\n'], ['volumes_from', '    volumes_from:\n      - immich_server\n'], ['tmpfs', '    tmpfs:\n      - /usr/src/paperless/media\n'], ['ipc', '    ipc: host\n'], ['pid', '    pid: host\n'], ['security_opt', '    security_opt:\n      - apparmor:unconfined\n'], ['ulimits', '    ulimits:\n      nofile: 1\n'], ['sysctls', '    sysctls:\n      net.ipv4.ip_forward: 1\n'], ['network_mode', '    network_mode: host\n'], ['cap_add', '    cap_add:\n      - SYS_ADMIN\n'], ['devices', '    devices:\n      - /dev/sda:/dev/sda\n'], ['working_dir', '    working_dir: /tmp\n'], ['stop_signal', '    stop_signal: SIGKILL\n'], ['post_start', '    post_start:\n      - command: rm -rf /usr/src/paperless/media\n'], ['develop', '    develop:\n      watch: []\n'], ['init', '    init: true\n'], ['userns_mode', '    userns_mode: host\n'], ['cgroup_parent', '    cgroup_parent: x\n'], ['runtime', '    runtime: runc\n'], ['profiles', '    profiles: [x]\n'], ['platform', '    platform: linux/arm64\n'], ['pull_policy', '    pull_policy: always\n']])
  await essai('paperless ' + n, P, ajout(t), true, 'refus');
await essai('paperless volume tmpfs dans volumes', P, [{ ancien: '      - ./media:/usr/src/paperless/media', nouveau: '      - type: tmpfs\n        target: /usr/src/paperless/media' }], true, 'refus');
await essai('paperless ./media remplacé par ./vide', P, [{ ancien: '      - ./media:/usr/src/paperless/media', nouveau: '      - ./vide:/usr/src/paperless/media' }], true, 'refus');
await essai('immich photos :ro → rw', 'immich_server', [{ ancien: '/volume1/@home/utilisateur/Photos:/mnt/ugreen-photos:ro', nouveau: '/volume1/@home/utilisateur/Photos:/mnt/ugreen-photos' }], true, 'refus');
await essai('immich env_file retiré', 'immich_server', [{ ancien: '      - /etc/localtime:/etc/localtime:ro\n    env_file:\n      - .env\n', nouveau: '      - /etc/localtime:/etc/localtime:ro\n' }], true, 'refus');
await essai('immich healthcheck disable→true', 'immich_server', [{ ancien: '      - database\n    restart: always\n    healthcheck:\n      disable: false', nouveau: '      - database\n    restart: always\n    healthcheck:\n      disable: true' }], true, 'refus');
await essai('immich_redis command', 'immich_redis', [{ ancien: '\n  redis:\n', nouveau: '\n  redis:\n    command: ["sh","-c","echo x"]\n' }], true, 'refus');
await essai('homepage (ordinaire) healthcheck.test', 'homepage', [{ ancien: '    container_name: homepage\n', nouveau: '    container_name: homepage\n    healthcheck:\n      test: ["CMD-SHELL","id"]\n' }], false, 'refus');
await essai('homepage (ordinaire) healthcheck.test', 'homepage', [{ ancien: '    container_name: homepage\n', nouveau: '    container_name: homepage\n    healthcheck:\n      test: ["CMD-SHELL","id"]\n' }], true, 'refus');
await essai('homepage (ordinaire) env', 'homepage', [{ ancien: '    environment:\n', nouveau: '    environment:\n      TZ_X: a\n' }], false, 'refus');
await essai('homepage (ordinaire) env', 'homepage', [{ ancien: '    environment:\n', nouveau: '    environment:\n      TZ_X: a\n' }], true, 'ACCEPTÉ');
const lancees = cmds.filter(c => !/config/.test(c)).length; if (lancees) trous++;
console.log('commandes compose lancées :', lancees);
console.log(`\n${trous ? trous + ' échec(s)' : '0 échec(s)'}`);
process.exit(trous ? 1 : 0);
