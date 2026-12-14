import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as pause } from 'node:timers/promises';
import YAML from 'yaml';

const { values } = parseArgs({ options: { instantane: { type: 'string' } } });
assert.ok(values.instantane, 'Désigne le snapshot avec --instantane.');
const source = realpathSync(values.instantane);
const origine = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', windowsHide: true }).trim();
assert.equal(origine('status', '--porcelain', '--untracked-files=no'), '');
const instantane = origine('rev-parse', 'HEAD');
const tmp = realpathSync(tmpdir());
const bac = mkdtempSync(join(tmp, 'jacquard-config-chaud-'));
const depot = join(bac, 'application'), data = join(depot, 'data'), compte = join(bac, 'compte');
const env = { PATH: process.env.PATH, HOME: compte, USERPROFILE: compte, APPDATA: compte, LOCALAPPDATA: compte, TMPDIR: bac, TEMP: bac, TMP: bac,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(bac, 'gitconfig-vide'), GIT_TERMINAL_PROMPT: '0',
  JACQUARD_JOURNAL_JETON_FICHIER: join(compte, 'journal-jeton-inexistant'),
  JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0' };
for (const cle of ['SystemRoot', 'ComSpec', 'PATHEXT', 'WINDIR', 'USERDOMAIN', 'USERNAME']) {
  if (process.env[cle]) env[cle] = process.env[cle];
}
let serveur, sortie;
try {
  for (const dir of [depot, data, compte]) mkdirSync(dir, { recursive: true });
  const archive = join(bac, 'application.tar');
  origine('archive', '--format=tar', '-o', archive, instantane, '--', 'server', 'web', 'config', 'package.json',
    ':(exclude)config/local.yaml');
  execFileSync('tar', ['-xf', archive, '-C', depot], { cwd: bac, env, windowsHide: true });
  const modules = realpathSync(resolve('node_modules'));
  symlinkSync(modules, join(depot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const portLibre = async () => {
    const s = net.createServer();
    await new Promise((ok, ko) => { s.once('error', ko); s.listen(0, '127.0.0.1', ok); });
    const port = s.address().port;
    await new Promise(ok => s.close(ok));
    return port;
  };
  const port = await portLibre(), prochainPort = await portLibre();
  assert.notEqual(port, prochainPort);
  const chemin = join(depot, 'config', 'jacquard.yaml');
  const config = { port, hote: '127.0.0.1', dossier_projets: join(data, 'projets'), archive_locale: join(data, 'archive'),
    racines: [], profil: [], chien_de_garde: { actif: false }, feedback_erreurs: { actif: false },
    modele_fond: { actif: true, modele: 'sonnet' } };
  const ecrire = () => writeFileSync(chemin, YAML.stringify(config));
  ecrire();
  writeFileSync(join(data, 'instance.json'), JSON.stringify({ id: randomUUID(), fonctions: { routines: false, messagerie: false } }));
  writeFileSync(join(depot, 'config', 'fournisseurs.yaml'), 'fournisseurs: []\n');
  // Sonde locale au processus, sans port de débogage ni route HTTP. Les sources de l’instantané restent intactes.
  const sourceRunner = readFileSync(join(depot, 'server', 'runner.mjs'), 'utf8').split('\n');
  const ligneRunner = sourceRunner.findIndex(l => /return \{ estArrete,/.test(l));
  const sourceIndex = readFileSync(join(depot, 'server', 'index.mjs'), 'utf8').split('\n');
  const debut = sourceIndex.findIndex(l => l.startsWith('function rechargerConfig('));
  const ligneIndex = sourceIndex.findIndex((l, i) => i > debut && /return.+a_redemarrer/.test(l));
  assert.ok(ligneRunner >= 0 && debut >= 0 && ligneIndex > debut, 'Points d’observation introuvables dans cet instantané.');
  const preload = join(bac, 'sonde.cjs');
  writeFileSync(preload, `
    const net = require('node:net');
    const connect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      const a = Array.isArray(args[0]) ? args[0][0] : args[0];
      if ((typeof a === 'object' && a?.port != null) || typeof a === 'number') throw Error('TCP sortant interdit');
      return connect.apply(this, args);
    };
    const inspector = require('node:inspector');
    const s = new inspector.Session();
    s.connect();
    s.post('Debugger.enable');
    for (const [urlRegex, lineNumber] of [['/server/runner\\\\.mjs$', ${ligneRunner}], ['/server/index\\\\.mjs$', ${ligneIndex}]]) {
      s.post('Debugger.setBreakpointByUrl', { urlRegex, lineNumber });
    }
    const exprRunner = ` + JSON.stringify(`globalThis.__observationsConfig = () => ({
      preuve: preuve.reglages().delai_s,
      compaction: filCtx.ciblesFil({ kind: 'coordinateur', provider: 'claude' }).cibleApresTokens,
      fin: finR().code.relances_max,
      relances_auto: relancesAuto.reglage().max,
      modele_fond: chaineFond([{ provider: { type: 'claude-cli' }, model: 'opus' }], {
        author: 'jacquard', texte: 'Liste les fichiers.', reglage: (reglages() || {}).modele_fond || {}
      })?.vers ?? null,
      quota_seuils: seuilsQuota().courant
    })`) + `;
    const exprIndex = ` + JSON.stringify(`globalThis.__ecouteConfig ??= runner.bus.on('ev', ev => {
      if (ev.type === 'version' && ev.partie === 'config' && ev.fichier === 'jacquard.yaml') {
        console.log('SONDE_CONFIG ' + JSON.stringify({
          ...globalThis.__observationsConfig(), a_redemarrer: ev.a_redemarrer, port: conf.port, pid: process.pid
        }));
      }
    })`) + `;
    s.on('Debugger.paused', ({ params }) => {
      const frame = params.callFrames[0];
      const index = frame.functionName === 'rechargerConfig';
      s.post('Debugger.evaluateOnCallFrame', {
        callFrameId: frame.callFrameId, expression: index ? exprIndex : exprRunner
      }, (err, result) => {
        if (err || result?.exceptionDetails) console.error('Sonde :', err || result.exceptionDetails);
        s.post('Debugger.resume');
      });
    });
  `);
  serveur = spawn(process.execPath, ['--require', preload, '--no-warnings', 'server/index.mjs'], {
    cwd: depot, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  sortie = once(serveur, 'exit');
  let traces = '';
  serveur.stderr.on('data', d => { traces = (traces + d).slice(-6000); });
  const mesures = [];
  let buffer = '';
  serveur.stdout.on('data', d => {
    buffer += d;
    const lignes = buffer.split('\n');
    buffer = lignes.pop();
    for (const ligne of lignes) if (ligne.startsWith('SONDE_CONFIG ')) mesures.push(JSON.parse(ligne.slice(13)));
  });
  const attendre = async (fn, erreur) => {
    for (let i = 0; i < 80; i++) {
      if (serveur.exitCode !== null) throw new Error('Serveur arrêté. ' + traces);
      const r = await fn();
      if (r) return r;
      await pause(125);
    }
    throw new Error(erreur + ' ' + traces);
  };
  const sante = () => fetch('http://127.0.0.1:' + port + '/api/sante', {
    headers: { 'x-jacquard-client': '1' }, signal: AbortSignal.timeout(2000)
  }).then(r => r.ok && r.json()).then(r => r?.ok).catch(() => false);
  await attendre(sante, 'Santé initiale absente.');
  const observer = async () => {
    const avant = mesures.length;
    ecrire();
    const m = await attendre(() => mesures[avant], 'Événement config introuvable.');
    assert.equal(m.pid, serveur.pid);
    assert.ok(await sante());
    return m;
  };
  const base = await observer();
  assert.deepEqual(base, { preuve: 120, compaction: 40000, fin: 5, relances_auto: 3, modele_fond: 'sonnet',
    quota_seuils: 40, a_redemarrer: [], port, pid: serveur.pid });
  const cas = [
    ['preuve', { delai_s: 73 }, 73],
    ['compaction', { cible_coordinateur_tokens: 47000 }, 47000],
    ['fin', { code: { relances_max: 7 } }, 7],
    ['relances_auto', { max: 6 }, 6],
    ['modele_fond', { modele: 'haiku' }, 'haiku'],
    ['quota_seuils', { courant: 47 }, 47],
  ];
  const attendu = { ...base };
  const observations = [];
  for (const [cle, valeur, effet] of cas) {
    config[cle] = valeur;
    const avant = attendu[cle], mesure = await observer();
    assert.notEqual(avant, effet);
    attendu[cle] = effet;
    observations.push({ cle, avant, apres: mesure[cle], a_redemarrer: mesure.a_redemarrer });
    assert.deepEqual(mesure, attendu, cle);
  }
  delete config.preuve;
  const suppression = await observer();
  attendu.preuve = base.preuve;
  assert.deepEqual(suppression, attendu, 'Suppression de preuve');
  config.port = prochainPort;
  const froide = await observer();
  assert.deepEqual(froide, { ...attendu, a_redemarrer: ['port'] });
  console.log(JSON.stringify({ instantane, pid: serveur.pid, observations,
    suppression: { cle: 'preuve', avant: 73, apres: suppression.preuve, a_redemarrer: suppression.a_redemarrer },
    froide: { cle: 'port', avant: port, demande: prochainPort, apres: froide.port, a_redemarrer: froide.a_redemarrer } }));
} finally {
  try {
    if (serveur && serveur.exitCode === null && serveur.signalCode === null) { serveur.kill(); await sortie; }
  } finally {
    assert.equal(dirname(bac), tmp);
    rmSync(bac, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
