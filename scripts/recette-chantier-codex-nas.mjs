// Recette du premier chantier Git d'un tour Codex sur le NAS (11/12). À lancer SUR L'HÔTE du NAS, depuis la copie de la
// révision à qualifier : node scripts/recette-chantier-codex-nas.mjs
// Projet fictif, aucun appel au fournisseur (aucun turn/start), aucune donnée de Jacquard montée. Vérifie :
//   1. le plan de montage du superviseur pour un vrai worktree créé par server/chantiers.mjs ;
//   2. dans un conteneur lancé avec les options exactes du superviseur : lecture, écriture, commit sur la branche du
//      chantier ; secrets masqués ; autres chantiers, copie next, master et paquets Git hors d'atteinte ;
//   3. le service relit le fichier et le commit depuis l'hôte ; une édition concurrente sur next donne un conflit visible,
//      next et le chantier restent intacts ;
//   4. un arrêt au milieu du travail termine aussi le descendant détaché et le verrou Git laissé est retiré ;
//   5. le vrai superviseur (instance de recette) ouvre le fil Codex dans le chantier, refuse un second tour sur le même
//      chantier et un identifiant invalide, puis supprime le conteneur et les verrous à la déconnexion.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { argumentsTour, nettoyerVerrous, planChantier } from './chantier-codex-nas.mjs';

const CODE = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const SECCOMP = realpathSync(process.env.SECCOMP_JACQUARD || '/volume1/docker/apps/jacquard/hote/codex-conversation/courant/seccomp-jacquard.json');
const IMAGE = 'jacquard:local';
let ok = 0;
const check = (nom, cond, detail = '') => { assert.ok(cond, nom + (detail ? ' — ' + String(detail).slice(0, 600) : '')); ok++; console.log('ok', nom); };
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', timeout: 120000 });
const T = realpathSync(mkdtempSync(join(CODE, '..', '.recette-chantier-')));
const service = (cmd, ...plus) => docker('run', '--rm', '--user', '1000:10', '--network', 'none', '-v', T + ':/recette', '-v', CODE + ':/code:ro', ...plus, '-w', '/recette', '--entrypoint', 'sh', IMAGE, '-c', cmd);
const A = 'abc12345-fil-a', B = 'zzz99999-fil-b', IDA = 'abc12345', IDB = 'zzz99999';
const config = { racines: [{ service: '/recette/depot/data/chantiers', hote: join(T, 'depot', 'data', 'chantiers') }], correspondances: [{ service: '/recette', hote: T }] };
let superviseur = null, journal = '';

try {
  // 1. Dépôt fictif et deux chantiers, créés par la logique de chantier de Jacquard.
  writeFileSync(join(T, 'preparer.mjs'), `
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createChantiers, ENV_GIT_AGENT } from '/code/server/chantiers.mjs';
const root = '/recette/depot'; mkdirSync(root);
const g = (a, cwd = root) => execFileSync('git', a, { cwd, env: { ...process.env, ...ENV_GIT_AGENT, HOME: '/tmp' }, encoding: 'utf8' }).trim();
g(['init', '-q', '-b', 'master']);
writeFileSync(join(root, 'a.mjs'), 'export const a = 1;\\n'); writeFileSync(join(root, '.gitignore'), 'data/\\n.env\\n');
g(['add', '-A']); g(['commit', '-qm', 'base']); g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
const ch = createChantiers({ root });
const a = ch.assurer(${JSON.stringify(A)}), b = ch.assurer(${JSON.stringify(B)});
writeFileSync(join(a.dir, '.env'), 'JETON=secret-a\\n'); writeFileSync(join(b.dir, 'prive.txt'), 'chantier b\\n');
console.log(JSON.stringify({ a: a.dir, b: b.dir }));
`);
  let r = service('node /recette/preparer.mjs', '-e', 'HOME=/tmp');
  check('Projet fictif et deux chantiers créés par server/chantiers.mjs', r.status === 0 && /abc12345/.test(r.stdout), r.stderr);

  const plan = planChantier(config, IDA, { uid: process.getuid() });
  check('Plan : cwd du chantier, branche chantier/' + IDA, plan.cwd === '/recette/depot/data/chantiers/' + IDA && plan.branche === 'chantier/' + IDA + '/travail');
  const cibles = plan.montages.map(m => `${m.target}${m.readonly ? ':ro' : ':rw'}`);
  check('Plan : dépôt commun en lecture, objets/admin/refs du chantier en écriture, paquets en lecture', [
    '/recette/depot/.git:ro', '/recette/depot/.git/objects:rw', '/recette/depot/.git/worktrees/' + IDA + ':rw',
    '/recette/depot/.git/refs/heads/chantier/' + IDA + ':rw', plan.cwd + ':rw', plan.cwd + '/.git:ro'].every(c => cibles.includes(c))
    && !cibles.some(c => /heads[/]chantier:rw$/.test(c)) && !cibles.some(c => /jacquard-next|zzz99999|\/data\/chantiers:/.test(c)), cibles.join(' '));
  check('Plan : secret du chantier masqué', plan.masques.includes('.env') && cibles.includes(plan.cwd + '/.env:ro'));
  for (const id of ['../x', 'abc12345/..', 'a'.repeat(9), 'inconnu']) {
    let refus = false; try { planChantier(config, id, { uid: process.getuid() }); } catch { refus = true; }
    check('Plan refusé pour « ' + id + ' »', refus);
  }

  // 2. Conteneur avec les options exactes du superviseur.
  const tour = mkdtempSync(join(T, 'tour-')), auth = join(T, 'auth.json');
  writeFileSync(auth, '{}', { mode: 0o600 });
  const vide = join(T, 'vide'); writeFileSync(vide, '', { mode: 0o444 });
  const base = n => argumentsTour({ nom: 'recette-chantier-' + n + '-' + process.pid, label: 'jacquard.recette-chantier=' + process.pid, seccomp: SECCOMP, source: tour, auth, worker: join(CODE, 'scripts', 'worker-codex-nas.mjs'), plan, vide });
  const enChantier = (n, cmd) => docker('run', '--rm', ...base(n).filter(a => a !== '-i'), '-w', plan.cwd, '-e', 'HOME=/tmp', '-e', 'GIT_AUTHOR_NAME=agent', '-e', 'GIT_AUTHOR_EMAIL=a@l', '-e', 'GIT_COMMITTER_NAME=agent', '-e', 'GIT_COMMITTER_EMAIL=a@l', '-e', 'GIT_CONFIG_COUNT=1', '-e', 'GIT_CONFIG_KEY_0=gc.auto', '-e', 'GIT_CONFIG_VALUE_0=0', '--entrypoint', 'sh', IMAGE, '-c', cmd);
  r = enChantier('travail', `set -u
cat a.mjs >/dev/null && echo LECTURE
echo 'export const a = 2;' > a.mjs && echo 'export const b = 2;' > b.mjs && git add a.mjs b.mjs && git commit -qm 'travail du tour' && echo COMMIT
test "$(git rev-parse --abbrev-ref HEAD)" = chantier/${IDA}/travail && echo BRANCHE
test ! -s .env && echo ENV_VIDE; (echo x > .env) 2>/dev/null || echo ENV_RO
test ! -e /recette/depot/data/chantiers/${IDB} && echo AUTRE_ABSENT
test ! -e /recette/depot/data/jacquard-next && test ! -e /recette/depot/a.mjs && echo NEXT_ABSENT
git update-ref refs/heads/chantier/${IDB}/travail HEAD 2>/dev/null || echo VOISIN_RO
(touch /recette/depot/.git/logs/refs/heads/chantier/${IDB}/intrus) 2>/dev/null || echo JOURNAL_RO
git update-ref refs/heads/master HEAD 2>/dev/null || echo MASTER_RO
git update-ref refs/heads/next HEAD 2>/dev/null || echo NEXT_RO
(mkdir -p /recette/depot/.git/objects/pack && touch /recette/depot/.git/objects/pack/x) 2>/dev/null || echo PAQUETS_RO
test ! -e /app/data/jacquard.db && test ! -e /var/run/docker.sock && test ! -e /home/node/.codex && test ! -e /identite/../home/node/.codex && echo HORS_JACQUARD
node -e "require('net').connect(443,'1.1.1.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))" 2>/dev/null || echo SANS_RESEAU
`);
  const vu = (r.stdout || '').split('\n');
  for (const [m, nom] of [['LECTURE', 'lit le projet'], ['COMMIT', 'écrit et commite'], ['BRANCHE', 'reste sur la branche du chantier'],
    ['ENV_VIDE', 'ne lit pas le secret'], ['ENV_RO', 'ne réécrit pas le secret'], ['AUTRE_ABSENT', 'ne voit pas l’autre chantier'],
    ['NEXT_ABSENT', 'ne voit ni next ni le dépôt principal'], ['VOISIN_RO', 'ne déplace pas la branche voisine'], ['JOURNAL_RO', 'ne touche pas au journal voisin'], ['MASTER_RO', 'ne déplace pas master'], ['NEXT_RO', 'ne déplace pas next'],
    ['PAQUETS_RO', 'ne touche pas aux paquets Git'], ['HORS_JACQUARD', 'ne voit ni base, ni Docker, ni comptes'], ['SANS_RESEAU', 'n’a pas de réseau']])
    check('Conteneur du chantier : ' + nom, vu.includes(m), r.stdout + r.stderr);

  // 3. Le service relit, puis livraison avec édition concurrente sur next.
  check('Le secret reste intact sur l’hôte', readFileSync(join(T, 'depot', 'data', 'chantiers', IDA, '.env'), 'utf8') === 'JETON=secret-a\n');
  check('Le service relit le nouveau fichier depuis le projet', readFileSync(join(T, 'depot', 'data', 'chantiers', IDA, 'b.mjs'), 'utf8').includes('b = 2'));
  writeFileSync(join(T, 'livrer.mjs'), `
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createChantiers, ENV_GIT_AGENT } from '/code/server/chantiers.mjs';
const root = '/recette/depot', next = root + '/data/jacquard-next';
const g = (a, cwd = root) => execFileSync('git', a, { cwd, env: { ...process.env, ...ENV_GIT_AGENT, HOME: '/tmp' }, encoding: 'utf8' }).trim();
const tete = g(['log', '-1', '--format=%s', 'chantier/${IDA}/travail']);
writeFileSync(next + '/a.mjs', 'export const a = 99;\\n'); g(['commit', '-qam', 'édition concurrente'], next);
const ch = createChantiers({ root });
const r = await ch.livrer(${JSON.stringify(A)});
console.log(JSON.stringify({ tete, r, nextA: readFileSync(next + '/a.mjs', 'utf8').trim(), nextLog: g(['log', '-1', '--format=%s', 'next']),
  chantier: g(['log', '-1', '--format=%s', 'chantier/${IDA}/travail']), ouvert: g(['status', '--porcelain', '--untracked-files=no'], next) }));
`);
  r = service('node /recette/livrer.mjs', '-e', 'HOME=/tmp');
  const liv = JSON.parse((r.stdout || '{}').trim().split('\n').at(-1) || '{}');
  check('Le commit du tour est sur la branche du chantier', liv.tete === 'travail du tour', r.stdout + r.stderr);
  check('Édition concurrente sur next : conflit visible, fichier nommé', liv.r?.ok === false && liv.r?.conflits?.includes('a.mjs'), JSON.stringify(liv.r));
  check('next garde l’édition concurrente, aucune fusion ouverte', liv.nextA === 'export const a = 99;' && liv.nextLog === 'édition concurrente' && liv.ouvert === '', JSON.stringify(liv));
  check('Le chantier garde le travail du tour', liv.chantier === 'travail du tour');

  // 4. Arrêt au milieu du travail.
  const admin = '/recette/depot/.git/worktrees/' + IDA;
  const enfant = spawn('docker', ['run', '--rm', ...base('arret').filter(a => a !== '-i'),
    '--entrypoint', 'sh', IMAGE, '-c', `touch ${admin}/index.lock && (setsid sleep 7777 &) && echo PRET && sleep 7777`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const pret = await new Promise(res => { let b = ''; enfant.stdout.on('data', d => { b += d; if (b.includes('PRET')) res(true); }); setTimeout(() => res(false), 30000); });
  check('Tour de travail lancé avec un descendant détaché', pret);
  const nomTour = 'recette-chantier-arret-' + process.pid;
  const avant = docker('top', nomTour, '-eo', 'pid,args').stdout || '';
  check('Le descendant détaché tourne dans le conteneur', (avant.match(/sleep 7777/g) || []).length >= 2, avant);
  docker('rm', '-f', nomTour);
  await new Promise(res => enfant.once('close', res));
  const restes = spawnSync('pgrep', ['-f', 'sleep 7777'], { encoding: 'utf8' }).stdout.trim();
  check('Arrêt : plus aucun processus du tour, descendant compris', restes === '' && !(docker('ps', '-aq', '--filter', 'name=' + nomTour).stdout || '').trim(), restes);
  check('Arrêt : verrou Git laissé dans le chantier', existsSync(join(T, 'depot', '.git', 'worktrees', IDA, 'index.lock')));
  const retires = nettoyerVerrous(plan);
  check('Après l’arrêt, le superviseur retire le verrou', retires.length === 1 && /index\.lock$/.test(retires[0]), retires.join());
  r = service(`cd /recette/depot/data/chantiers/${IDA} && git status --porcelain && git fsck --no-progress >/dev/null 2>&1 && echo SAIN`, '-e', 'HOME=/tmp');
  check('Après l’arrêt : chantier propre et dépôt sain', /SAIN/.test(r.stdout) && !/^ M/m.test(r.stdout), r.stdout + r.stderr);

  // 5. Vrai superviseur, instance de recette (IPC, étiquette et zone privée à elle). Aucun turn/start.
  const ipc = join(T, 'ipc'); mkdirSync(ipc, { mode: 0o700 });
  const cfg = join(T, 'chantiers.json'); writeFileSync(cfg, JSON.stringify(config));
  superviseur = spawn(process.execPath, [join(CODE, 'scripts', 'superviseur-codex-nas.mjs'), ipc, auth, SECCOMP, join(CODE, 'scripts', 'worker-codex-nas.mjs'), cfg], { stdio: ['ignore', 'pipe', 'pipe'] });
  superviseur.stderr.on('data', d => { journal += d; });
  const demarre = await new Promise(res => { superviseur.stdout.on('data', d => { if (String(d).includes('SUPERVISEUR_PRET')) res(true); }); superviseur.once('exit', () => res(false)); setTimeout(() => res(false), 60000); });
  check('Superviseur de recette prêt avec la configuration des chantiers', demarre, journal);
  const ouvrir = (objet) => {
    const dossier = mkdtempSync(join(ipc, 'tour-'));
    const c = net.connect(join(ipc, 'socket'));
    c.write(JSON.stringify({ tour: dossier.split('/').at(-1), ...objet }) + '\n'); // en tête de file, avant toute trame RPC
    const lignes = createInterface({ input: c }); const it = lignes[Symbol.asyncIterator]();
    c.on('error', () => lignes.close()); c.on('close', () => lignes.close());
    const rpc = async (id, method, params) => {
      c.write(JSON.stringify({ id, method, params }) + '\n');
      for (;;) { const { done, value } = await it.next(); if (done) throw Error('fermé'); const m = JSON.parse(value); if (m.id === id) return m; }
    };
    return { c, rpc };
  };
  const t1 = ouvrir({ chantier: IDA });
  const init = await Promise.race([t1.rpc(1, 'initialize', { clientInfo: { name: 'recette', version: '1' }, capabilities: {} }), new Promise((_, ko) => setTimeout(() => ko(Error('délai initialize')), 60000))]);
  check('Codex démarre dans le conteneur du chantier', !!init.result?.userAgent, JSON.stringify(init).slice(0, 300) + journal);
  t1.c.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
  const fil = await Promise.race([t1.rpc(2, 'thread/start', { model: 'gpt-6.2-sol', cwd: '/ailleurs', sandbox: 'workspace-write', approvalPolicy: 'never', modelProvider: 'openai' }), new Promise((_, ko) => setTimeout(() => ko(Error('délai thread/start')), 60000))]);
  const fr = fil.result || {};
  check('Le fil Codex s’ouvre dans le chantier, pas dans le dossier demandé', (fr.cwd || fr.thread?.cwd) === plan.cwd, JSON.stringify(fil).slice(0, 600));
  check('Le conteneur exécute sans bac interne (le conteneur isole)', JSON.stringify(fr.sandbox || fr).includes('danger') || JSON.stringify(fr).includes('danger'), JSON.stringify(fr).slice(0, 600));
  const etiquette = 'label=jacquard.superviseur-codex=' + createHash('sha256').update(ipc).digest('hex');
  const conteneurs = () => (docker('ps', '-q', '--filter', etiquette).stdout || '').trim().split(/\s+/).filter(Boolean);
  const pendant = conteneurs().length;
  const t2 = ouvrir({ chantier: IDA });
  const second = await new Promise(res => { t2.c.once('close', () => res('ferme')); t2.c.once('data', () => res('reponse')); setTimeout(() => res('attente'), 15000); });
  check('Second tour sur le même chantier refusé', second === 'ferme');
  const t3 = ouvrir({ chantier: '../x' });
  const invalide = await new Promise(res => { t3.c.once('close', () => res('ferme')); setTimeout(() => res('attente'), 15000); });
  check('Identifiant de chantier invalide refusé', invalide === 'ferme');
  writeFileSync(join(T, 'depot', '.git', 'worktrees', IDA, 'index.lock'), '');
  t1.c.destroy();
  let apres = pendant;
  for (let i = 0; i < 30 && apres >= pendant; i++) { await new Promise(r2 => setTimeout(r2, 1000)); apres = conteneurs().length; }
  check('Déconnexion : conteneur du chantier supprimé', apres < pendant, `${pendant} → ${apres}`);
  const verrou = join(T, 'depot', '.git', 'worktrees', IDA, 'index.lock');
  for (let i = 0; i < 20 && existsSync(verrou); i++) await new Promise(r2 => setTimeout(r2, 500));
  check('Déconnexion : verrou Git retiré par le superviseur après la suppression du conteneur', !existsSync(verrou), journal);
  // Le mode conversation du même superviseur reste inchangé : dossier vide, lecture seule, pas de shell.
  const t4 = ouvrir({});
  await t4.rpc(1, 'initialize', { clientInfo: { name: 'recette', version: '1' }, capabilities: {} });
  t4.c.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
  const conv = await t4.rpc(2, 'thread/start', { model: 'gpt-6.2-sol', cwd: plan.cwd, sandbox: 'read-only', approvalPolicy: 'never', modelProvider: 'openai' });
  const cr = conv.result || {};
  check('Conversation : fil ouvert dans le dossier vide du tour, en lecture seule', (cr.cwd || cr.thread?.cwd) === '/tmp/travail' && JSON.stringify(cr).includes('read'), JSON.stringify(conv).slice(0, 600));
  const t5 = ouvrir({});
  await t5.rpc(1, 'initialize', { clientInfo: { name: 'recette', version: '1' }, capabilities: {} });
  t5.c.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
  const refus = await t5.rpc(2, 'thread/start', { model: 'gpt-6.2-sol', sandbox: 'workspace-write', approvalPolicy: 'never', modelProvider: 'openai' }).catch(() => ({ ferme: true }));
  check('Conversation : écriture refusée', refus.ferme || !!refus.error, JSON.stringify(refus).slice(0, 300));
  t4.c.destroy(); t5.c.destroy();
  console.log(`OK ${ok}/${ok} recette chantier Codex NAS`);
} catch (e) { console.error('ÉCHEC', e.message, '\nJournal du superviseur :', journal); process.exitCode = 1;
} finally {
  if (superviseur) { superviseur.kill('SIGTERM'); await new Promise(r => { superviseur.once('exit', r); setTimeout(r, 15000); }); }
  service('rm -rf /recette/* /recette/.[!.]* 2>/dev/null; true');
  rmSync(T, { recursive: true, force: true });
}
