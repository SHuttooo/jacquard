// Parcours 7 : le vrai serveur de l'instantané, une base neuve et un dépôt Git local jetable.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';
import YAML from 'yaml';

const { values } = parseArgs({ options: { instantane: { type: 'string' } } });
if (!values.instantane) throw new Error('Désigne le checkout figé avec --instantane.');
const source = realpathSync(values.instantane);
const origine = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', windowsHide: true }).trim();
assert.equal(origine('rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
assert.equal(origine('status', '--porcelain', '--untracked-files=no'), '');
const instantane = origine('rev-parse', 'HEAD');
const tmp = realpathSync(tmpdir());
const bac = mkdtempSync(join(tmp, 'jacquard-parcours-7-'));
const depot = join(bac, 'application'), data = join(bac, 'donnees'), home = join(bac, 'compte');
const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, TMPDIR: bac, TEMP: bac, TMP: bac,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(bac, 'gitconfig-vide'), GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid', JACQUARD_TEST_DIR: data, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0' };
for (const cle of ['SystemRoot', 'ComSpec', 'PATHEXT']) if (process.env[cle]) env[cle] = process.env[cle];
const git = (...args) => execFileSync('git', args, { cwd: depot, env, encoding: 'utf8', windowsHide: true }).trim();
let serveur, sortie;
try {
  for (const dir of [depot, data, home]) mkdirSync(dir);
  const archive = join(bac, 'application.tar');
  // Les sources versionnées sont les seules entrées. Pas de données, profil, worktree partagé ou remote du dépôt d'origine.
  origine('archive', '--format=tar', '-o', archive, instantane, '--', 'server', 'web', 'config', 'package.json',
    ':(exclude)config/local.yaml');
  execFileSync('tar', ['-xf', archive, '-C', depot], { cwd: bac, env, windowsHide: true });
  const marqueur = 'parcours-7.txt';
  writeFileSync(join(depot, 'config', 'jacquard.yaml'), YAML.stringify({ hote: '127.0.0.1',
    mises_a_jour: { base: 'next', notes: false, tests_appliquer: ['node --check server/index.mjs', 'node verifier-marqueur.cjs'] } }));
  writeFileSync(join(depot, 'config', 'fournisseurs.yaml'), 'fournisseurs: []\n');
  writeFileSync(join(depot, 'verifier-marqueur.cjs'),
    "require('node:assert/strict').equal(require('node:fs').readFileSync('web/parcours-7.txt','utf8'),'CANDIDAT');\n");
  writeFileSync(join(depot, '.gitignore'), 'node_modules/\ndata/\n');
  writeFileSync(join(depot, 'web', marqueur), 'INITIAL');
  git('init', '-q', '-b', 'master');
  git('config', 'core.autocrlf', 'false');
  git('add', '.'); git('commit', '-qm', 'Version initiale de test');
  const initial = git('rev-parse', 'HEAD');
  git('switch', '-qc', 'next');
  writeFileSync(join(depot, 'web', marqueur), 'CANDIDAT');
  git('add', '--', 'web/' + marqueur); git('commit', '-qm', 'Modifie le marqueur web');
  const candidat = git('rev-parse', 'HEAD');
  git('switch', '-q', 'master');
  assert.equal(git('remote'), '');
  assert.equal(git('diff', '--name-only', initial, candidat), 'web/' + marqueur);
  const modules = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'node_modules'));
  symlinkSync(modules, join(depot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const sonde = net.createServer();
  await new Promise((ok, ko) => { sonde.once('error', ko); sonde.listen(0, '127.0.0.1', ok); });
  const port = sonde.address().port;
  await new Promise(ok => sonde.close(ok));
  const url = 'http://127.0.0.1:' + port;
  const gardeReseau = join(bac, 'reseau-local.cjs');
  writeFileSync(gardeReseau, `const net = require('node:net');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const a = Array.isArray(args[0]) ? args[0][0] : args[0];
  if ((typeof a === 'object' && a?.port != null) || typeof a === 'number') throw Error('Connexion TCP sortante interdite dans le serveur du banc');
  return connect.apply(this, args);
};`);
  serveur = spawn(process.execPath, ['--require', gardeReseau, '--no-warnings', 'server/index.mjs'], {
    cwd: depot, env: { ...env, JACQUARD_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let erreur = '';
  serveur.stderr.on('data', d => { erreur = (erreur + d).slice(-1800); });
  sortie = once(serveur, 'exit');
  let cookie;
  const requete = async (path, body) => {
    const r = await fetch(url + path, { method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(6000),
      headers: { 'x-jacquard-client': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body && JSON.stringify(body) });
    const session = r.headers.get('set-cookie'); if (session) cookie = session.split(';')[0];
    if (!r.ok) throw new Error(path + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 400));
    return r;
  };
  const api = async (p, b) => (await requete(p, b)).json();
  let pret = false;
  for (let i = 0; i < 80; i++) {
    if (serveur.exitCode !== null) throw new Error('Le serveur du bac s’est arrêté : ' + erreur);
    try { if ((await api('/api/sante')).ok) { pret = true; break; } } catch {}
    await pause(250);
  }
  assert.ok(pret, 'Santé initiale absente : ' + erreur);
  const phrase = randomUUID() + randomUUID();
  await api('/api/login', { identifiant: 'fixture', nom: 'Compte de test', phrase });
  await api('/api/login/confirmer', { phrase });
  const observer = async (commit, attendu) => {
    const version = await api('/api/version-en-service'), sante = await api('/api/sante');
    const texte = await (await requete('/' + marqueur)).text();
    assert.equal(version.commit, commit); assert.equal(texte, attendu); assert.equal(sante.ok, true);
    assert.equal(git('rev-parse', 'HEAD'), commit);
    return { commit, marqueur: texte, sante_http: 200 };
  };
  const depart = await observer(initial, 'INITIAL');
  const debut = performance.now();
  const t = await api('/api/versions/appliquer', { confirmation: 'oui', note: 'Marqueur du bac jetable' });
  assert.ok(t.id);
  let etat;
  for (let i = 0; i < 200; i++) {
    etat = await api('/api/versions/tache'); assert.equal(etat.id, t.id);
    if (etat.statut !== 'en_cours') break;
    await pause(200);
  }
  assert.equal(etat.statut, 'reussi', etat.erreur); assert.equal(etat.resultat.decision, 'chaud');
  const applique = await observer(candidat, 'CANDIDAT');
  await api('/api/mises-a-jour/revenir', { confirmation: 'oui' });
  const retour = await observer(initial, 'INITIAL');
  const duree_ms = Math.round(performance.now() - debut);
  const historique = (await api('/api/mises-a-jour')).historique;
  assert.equal(historique[0].type, 'retour'); assert.equal(historique[0].decision, 'chaud');
  assert.equal(historique[0].annule, etat.resultat.deploiement);
  assert.equal(git('remote'), '');
  console.log(JSON.stringify({ instantane, decision: 'chaud', depart, applique, retour, duree_ms, redemarrage_hote_teste: false }));
  assert.ok(duree_ms < 600000, 'Application et retour en dix minutes ou plus');
} finally {
  try { if (serveur && serveur.exitCode === null && serveur.signalCode === null) { serveur.kill(); await sortie; } }
  finally {
    assert.equal(dirname(bac), tmp);
    rmSync(bac, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
