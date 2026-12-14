import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { Console } from 'node:console';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { installerJournalFlux } = require('../electron/journal-flux.cjs');

if (process.argv[2] === '--enfant') {
  const [mode, canal, origine] = process.argv.slice(3);
  const cible = new Console({ stdout: process.stdout, stderr: process.stderr, ignoreErrors: false });
  const journal = mode === 'protege' ? installerJournalFlux({ consoleCible: cible }) : null;
  process.on('uncaughtExceptionMonitor', e => {
    process.send?.({ erreur: e.code, syscall: e.syscall });
  });
  process.once('message', () => {
    const ecrire = () => {
      if (origine === 'relais') journal.ecrire(canal, 'journal synthétique du serveur\n');
      else cible[canal === 'stderr' ? 'error' : 'log']('journal synthétique du main');
    };
    ecrire();
    setTimeout(() => {
      for (let i=0;i<5;i++) ecrire();
      cible[canal === 'stderr' ? 'log' : 'error']('CANAL_INTACT');
      process.send?.({ vivant: true, etat: journal?.etat() });
      process.disconnect();
    }, 40);
  });
  process.send({ pret: true });
} else {
  const erreur = (code, syscall = 'write') => Object.assign(new Error(code), { code, syscall });
  const flux = () => Object.assign(new EventEmitter(), { write: () => true });
  {
    const stdout = flux(), stderr = flux(); let appels = 0;
    const cible = { error() { appels++; throw erreur('EPIPE'); }, log() { appels++; return 7; } };
    const j = installerJournalFlux({ stdout, stderr, consoleCible: cible });
    assert.equal(installerJournalFlux({ stdout, stderr, consoleCible: cible }), j);
    assert.equal(stderr.listenerCount('error'), 1);
    assert.doesNotThrow(() => cible.error('fermé'));
    assert.equal(j.etat().stderrFerme, true);
    cible.error('déjà fermé'); assert.equal(appels, 1);
    assert.equal(cible.log('intact'), 7);
    assert.equal(j.etat().stdoutFerme, false);
  }
  {
    const stdout = flux(), stderr = flux(); let appels = 0;
    stderr.write = () => { appels++; throw erreur('EPIPE'); };
    const j = installerJournalFlux({ stdout, stderr, consoleCible: {} });
    assert.equal(j.ecrire('stderr', 'fermé'), false);
    assert.equal(j.ecrire('stderr', 'encore'), false);
    assert.equal(appels, 1);
    assert.equal(j.ecrire('stdout', 'intact'), true);
    assert.throws(() => j.ecrire('inconnu', 'test'), TypeError);
  }
  for (const e of [erreur('EIO'), erreur('EPIPE', 'read'), new Error('erreur applicative'), Object.assign(new Error('inspect'), { code:'EPIPE' })]) {
    const stdout = flux(), stderr = flux();
    stderr.write = () => { throw e; };
    const cible = { error() { throw e; } };
    const j = installerJournalFlux({ stdout, stderr, consoleCible: cible });
    assert.throws(() => cible.error('test'), x => x === e);
    assert.throws(() => j.ecrire('stderr', 'test'), x => x === e);
    assert.throws(() => stderr.emit('error', e), x => x === e);
    assert.equal(j.etat().stderrFerme, false);
  }
  async function enfant(mode, canal, origine = 'console') {
    const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--enfant', mode, canal, origine], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const messages = []; let stdout = '', stderr = '';
    p.stdout.on('data', b => { stdout += b; });
    p.stderr.on('data', b => { stderr += b; });
    const fin = once(p, 'exit');
    const limite = setTimeout(() => p.kill(), 8000);
    p.on('message', m => messages.push(m));
    try {
      await new Promise((ok, ko) => {
        p.on('message', m => { if (m.pret) ok(); });
        p.once('error', ko);
        p.once('exit', code => ko(new Error('enfant sorti avant prêt : ' + code)));
      });
      const fermeture = once(p[canal], 'close');
      p[canal].destroy(); await fermeture;
      p.send({ lecteurFerme: true });
      const [code, signal] = await fin;
      return { mode, canal, origine, code, signal, messages, stdout, stderr };
    } finally { clearTimeout(limite); }
  }
  const temoin = await enfant('temoin', 'stderr');
  assert.notEqual(temoin.code, 0, 'le témoin doit reproduire la panne');
  assert.ok(temoin.messages.some(m => m.erreur === 'EPIPE' && m.syscall === 'write'), JSON.stringify(temoin.messages));
  const preuves = [];
  for (const canal of ['stderr', 'stdout']) for (const origine of ['console', 'relais']) {
    const r = await enfant('protege', canal, origine);
    assert.equal(r.code, 0, JSON.stringify(r)); assert.equal(r.signal, null);
    const fini = r.messages.find(m => m.vivant);
    assert.ok(fini, 'le travail doit continuer après la rupture du journal');
    assert.deepEqual(fini.etat, { stdoutFerme: canal === 'stdout', stderrFerme: canal === 'stderr' });
    assert.match(canal === 'stderr' ? r.stdout : r.stderr, /CANAL_INTACT/);
    assert.ok(!r.messages.some(m => m.erreur));
    preuves.push({ canal, origine, code: r.code, etat: fini.etat });
  }
  console.log(JSON.stringify({ ok: true, temoin: { code: temoin.code, erreur: 'EPIPE', syscall:'write' }, preuves, erreursNonEPIPE: 'propagées sans modification' }, null, 2));
}
