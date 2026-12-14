// Dictée qui ne reste jamais bloquée (14/12) : service de transcription muet, délais par morceau, arrêt borné, Échap,
// texte partiel gardé (web/dictee-delais.js) ; serveur borné (server/transcribe.mjs) ; retrait d'un chantier qui ne vide
// jamais la cible de sa jonction node_modules (server/retrait-chantier.mjs) ; message clair si les modules manquent.
// Aucun navigateur, aucun vrai whisper : des faux services qui ne répondent jamais.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, symlinkSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { borner, transcrireBorne, attendreFin, garderPartiels } from '../web/dictee-delais.js';

const D = { pc: 300, serveur: 400, partiel: 200, arret: 700 };
const jamais = () => new Promise(() => {});
const wav = { arrayBuffer: async () => new ArrayBuffer(8) };

test('borner : délai dépassé et abandon', async () => {
  await assert.rejects(borner(jamais(), 50), e => e.delai === true);
  const c = new AbortController(); setTimeout(() => c.abort(), 20);
  await assert.rejects(borner(jamais(), 5000, c.signal), e => e.abandon === true);
  assert.equal(await borner(Promise.resolve('ok'), 50), 'ok');
});

test('morceau : whisper du PC muet → erreur nette en ~20 s (ici 300 ms), sans repasser par le serveur', async () => {
  let serveurAppele = false;
  const t0 = Date.now();
  await assert.rejects(transcrireBorne({ bureau: jamais, serveur: async () => { serveurAppele = true; return 'x'; }, wav, delais: D }), e => e.delai);
  assert.ok(Date.now() - t0 < D.pc + 200, 'rendu dans le délai');
  assert.equal(serveurAppele, false);
});

test('morceau : dictée locale indisponible → dit clairement, puis le serveur', async () => {
  const avis = [];
  const t = await transcrireBorne({
    bureau: async () => { throw new Error("Error invoking remote method 'jacquard:transcrire': Error: dictée locale indisponible : réglages de la dictée illisibles (modules du code absents)"); },
    serveur: async () => ' bonjour ', wav, delais: D, avis: m => avis.push(m) });
  assert.equal(t, 'bonjour');
  assert.equal(avis.length, 1);
  assert.match(avis[0], /^dictée locale indisponible : réglages/);
});

test('morceau : serveur muet → erreur en ~35 s (ici 400 ms) et requête coupée', async () => {
  let signalServeur;
  const t0 = Date.now();
  await assert.rejects(transcrireBorne({ bureau: null, serveur: (w, c, p, s) => { signalServeur = s; return jamais(); }, wav, delais: D }), e => e.delai);
  assert.ok(Date.now() - t0 < D.serveur + 200);
  assert.equal(signalServeur.aborted, true, 'la requête au serveur est abandonnée');
});

// Simulation de la file de morceaux de web/app.js (couperMorceau / stopRec) avec un service qui ne répond jamais.
function dictee({ service }) {
  const REC = { textes: [], provisoires: [], faits: new Set(), file: Promise.resolve(), abort: new AbortController(), echec: false, messages: [] };
  const couper = provisoire => {
    const i = REC.textes.length; REC.textes.push(''); REC.provisoires[i] = provisoire;
    REC.file = REC.file.then(async () => {
      if (REC.abort.signal.aborted) return;
      try { const t = await transcrireBorne({ bureau: null, serveur: service, wav, signal: REC.abort.signal, delais: D }); if (REC.abort.signal.aborted) return; REC.textes[i] = t; REC.faits.add(i); }
      catch (e) { if (e.abandon) return; garderPartiels(REC.textes, REC.provisoires, REC.faits); REC.faits.add(i); if (!REC.echec) { REC.echec = true; REC.messages.push('le service de transcription ne répond pas, texte partiel gardé'); } }
    });
  };
  const arreter = async abandon => {
    const fin = await attendreFin(REC.file, D.arret, abandon);
    if (fin !== 'fini') { REC.abort.abort(); garderPartiels(REC.textes, REC.provisoires, REC.faits); REC.echec = true; }
    return { fin, texte: REC.textes.filter(Boolean).join(' ') };
  };
  return { REC, couper, arreter };
}

test('dictée entière, service muet : l’arrêt rend la main avant 45 s (ici 700 ms) avec le texte partiel', async () => {
  const { REC, couper, arreter } = dictee({ service: jamais });
  couper('bonjour Jacquard'); couper('ouvre le projet'); couper('');
  const t0 = Date.now();
  const r = await arreter();
  const duree = Date.now() - t0;
  assert.ok(duree <= D.arret + 150, `arrêt en ${duree} ms`);
  assert.equal(r.texte, 'bonjour Jacquard ouvre le projet');
  assert.equal(REC.echec, true);
  assert.deepEqual(REC.messages, ['le service de transcription ne répond pas, texte partiel gardé']);
});

test('dictée : un morceau rapide reste définitif, le muet garde son partiel', async () => {
  let n = 0;
  const { couper, arreter } = dictee({ service: () => (n++ === 0 ? Promise.resolve('Bonjour Jacquard.') : jamais()) });
  couper('bonjour jacquard'); couper('la suite');
  const r = await arreter();
  assert.equal(r.texte, 'Bonjour Jacquard. la suite');
});

test('Échap pendant « transcription… » : la main revient tout de suite', async () => {
  const { couper, arreter } = dictee({ service: jamais });
  couper('texte déjà affiché');
  const t0 = Date.now();
  const r = await arreter(new Promise(ok => setTimeout(ok, 30)));
  assert.equal(r.fin, 'abandon');
  assert.ok(Date.now() - t0 < 200);
  assert.equal(r.texte, 'texte déjà affiché');
});

test('serveur : whisper du PC muet → /api/transcribe rend une erreur dans son budget', async () => {
  const muet = createServer(() => {}); // accepte et ne répond jamais
  await new Promise(ok => muet.listen(0, '127.0.0.1', ok));
  process.env.JACQUARD_WHISPER_URL = `http://127.0.0.1:${muet.address().port}`;
  process.env.JACQUARD_DICTEE_BUDGET_MS = '1500';
  process.env.JACQUARD_TEST_DIR = process.env.JACQUARD_TEST_DIR || tmpdir();
  delete process.env.JACQUARD_WHISPER_BIN; // pas de secours NAS ici
  try {
    const { transcribe } = await import('../server/transcribe.mjs');
    const h = Buffer.alloc(44 + 3200); h.write('RIFF', 0); h.write('WAVE', 8); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24);
    const t0 = Date.now();
    await assert.rejects(transcribe(h, { mime: 'audio/wav' }), /dictée indisponible/);
    assert.ok(Date.now() - t0 < 1500 + 1500, `rendu en ${Date.now() - t0} ms`);
  } finally { muet.closeAllConnections?.(); muet.close(); }
});

test('retrait d’un chantier (vrai git, vraie jonction) : le lien est défait, sa cible n’est jamais vidée', async () => {
  const { retirerChantier } = await import('../server/retrait-chantier.mjs');
  const R = mkdtempSync(join(tmpdir(), 'jq-retrait-'));
  try {
    const depot = join(R, 'depot'), cible = join(R, 'node_modules-du-depot'), wt = join(R, 'chantier');
    mkdirSync(join(cible, 'yaml'), { recursive: true }); writeFileSync(join(cible, 'yaml', 'index.js'), 'module.exports = 1;');
    const g = (...a) => execFileSync('git', a, { cwd: depot, stdio: 'pipe' });
    mkdirSync(depot); g('init', '-q'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i');
    g('worktree', 'add', '-q', '--detach', wt);
    symlinkSync(cible, join(wt, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.ok(existsSync(join(wt, 'node_modules', 'yaml', 'index.js')));
    const r = retirerChantier({ depot, dir: wt });
    assert.equal(r.ok, true);
    assert.equal(existsSync(wt), false, 'chantier retiré');
    assert.deepEqual(readdirSync(join(cible, 'yaml')), ['index.js'], 'la cible de la jonction est intacte');
    assert.doesNotMatch(String(g('worktree', 'list')), /chantier/, 'git ne connaît plus le chantier');
  } finally { rmSync(R, { recursive: true, force: true }); }
});

test('modules manquants : une ligne qui dit quoi faire', () => {
  const { messageModulesManquants } = createRequire(import.meta.url)('../server/modules-manquants.cjs');
  const e = Object.assign(new Error("Cannot find package 'yaml' imported from C:\\code\\server\\dictee-config.mjs"), { code: 'ERR_MODULE_NOT_FOUND' });
  const m = messageModulesManquants(e, 'C:\\code');
  assert.match(m, /modules du code absents \(« yaml » introuvable\)/);
  assert.match(m, /npm ci/);
  assert.equal(messageModulesManquants(new Error('autre chose'), 'C:\\code'), null);
});
