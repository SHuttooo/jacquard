// Transcription vocale locale : webm/opus -> WAV 16 kHz mono (ffmpeg) -> whisper.cpp (whisper-server gardé en mémoire)
// Réglages (vocabulaire, remplacements, modèle, partiels) : config/dictee.yaml, via server/dictee-config.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir, cpus } from 'node:os';
import { join, dirname } from 'node:path';
import { dicteeConfig, promptDictee, corrigerDictee, binaireWhisper, modeleWhisper, champsInference, chaufferWhisper } from './dictee-config.mjs';
// Lexique personnel (Suivi/lexique-dictee.yaml) : le serveur donne le dossier Suivi au démarrage.
export { definirDossierLexique, lexiqueEdition, modifierLexique, corrigerDictee } from './dictee-config.mjs';

const EXE = process.platform === 'win32' ? '.exe' : '';

// Carte graphique : peu de fils suffisent. Ancienne version sur processeur : les cœurs physiques (4..8).
function threads() {
  const conf = Number(dicteeConfig().serveur.threads) || 4;
  if (/whisper-vulkan/.test(binaireWhisper() || '')) return conf;
  return Math.max(conf, Math.min(8, Math.round((cpus()?.length || 16) / 2)));
}

function run(cmd, args, { timeoutMs = 120000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { shell: false, windowsHide: true });
    } catch (e) { return reject(e); }
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${cmd} : délai dépassé (${timeoutMs / 1000} s)`)); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); e.code === 'ENOENT' ? reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' })) : reject(e); });
    child.on('close', code => {
      clearTimeout(timer);
      code === 0 ? resolvePromise({ out, err }) : reject(new Error(`${cmd} a échoué (code ${code}) : ${err.trim().split('\n').slice(-3).join(' | ')}`));
    });
  });
}

// Sur le NAS : la transcription est faite par le PC (scripts/dictee-serveur.cmd ou .sh), joint via Tailscale.
const DISTANT = process.env.JACQUARD_WHISPER_URL || null;
const SERVER_PORT = Number(process.env.JACQUARD_WHISPER_PORT || 8178);
let serveur = null, pret = null;

// Lance whisper-server une seule fois (127.0.0.1 seulement), puis le réutilise.
// Secours local (NAS) : whisper-server et un petit modèle présents dans l'image (JACQUARD_WHISPER_BIN / _MODEL).
const SECOURS = !!process.env.JACQUARD_WHISPER_BIN && existsSync(process.env.JACQUARD_WHISPER_BIN);
function demarrerServeur(secours = false) {
  if (DISTANT && !secours) return Promise.resolve();
  if (pret) return pret;
  pret = new Promise((resolveP, reject) => {
    const bin = binaireWhisper(), modele = modeleWhisper();
    if (!bin) return reject(new Error('whisper-server introuvable'));
    if (!modele) return reject(new Error('modèle whisper introuvable'));
    // Un ancien serveur whisper (d'avant un redémarrage de Jacquard) peut encore occuper le port : on l'arrête.
    if (process.platform === 'win32') try { spawnSync('taskkill', ['/IM', 'whisper-server.exe', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
    const args = ['-m', modele, '--host', '127.0.0.1', '--port', String(SERVER_PORT), '-t', String(threads()), '-l', 'fr', '--prompt', promptDictee()];
    if (dicteeConfig().serveur.flash_attn !== false) args.push('-fa');
    serveur = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const onData = d => { log += d; if (/listening|http:\/\/127\.0\.0\.1/i.test(log)) { resolveP(); if (!chauffe) chauffe = chaufferWhisper(`http://127.0.0.1:${SERVER_PORT}`, 5); } };
    let chauffe = null;
    serveur.stdout.on('data', onData); serveur.stderr.on('data', onData);
    serveur.on('exit', code => { serveur = null; pret = null; reject(new Error(`whisper-server arrêté (code ${code}) : ${log.slice(-300)}`)); });
    setTimeout(() => resolveP(), 30000); // au pire, on tente quand même
  });
  pret.catch(() => { pret = null; });
  return pret;
}
process.on('exit', () => { try { serveur?.kill(); } catch {} });
// Préchargement au démarrage de Jacquard, pour que la première dictée soit rapide.
if (!process.env.JACQUARD_TEST_DIR && !DISTANT) setTimeout(() => demarrerServeur().catch(() => {}), 3000);

// Budget total d'un morceau (14/12) : l'interface attend au plus ~45 s à l'arrêt ; au-delà, on rend une erreur nette au
// lieu de laisser la dictée sur « transcription… » (PC 30 s, puis secours du NAS seulement dans le temps qui reste).
const BUDGET_MS = () => Number(process.env.JACQUARD_DICTEE_BUDGET_MS) || 40000;
const MIN_SECOURS_MS = 8000;
const avant = (p, ms, quoi) => new Promise((ok, ko) => { const t = setTimeout(() => ko(new Error(`${quoi} : délai dépassé`)), ms); p.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); ko(e); }); });
async function viaServeur(wav, lang, contexte = '', partiel = false) {
  const fin = Date.now() + BUDGET_MS();
  // NAS : d'abord le PC (carte graphique, gros modèle) ; s'il est éteint, le petit modèle du NAS
  // (sauf pour les textes partiels : trop lents sur le processeur du NAS, on s'en passe).
  if (DISTANT) {
    try { return await envoyer(DISTANT, wav, lang, contexte, partiel, fin); }
    catch (e) {
      if (!SECOURS || partiel) throw e;
      if (fin - Date.now() < MIN_SECOURS_MS) throw new Error(`whisper du PC muet (${e.message}), plus le temps du secours du NAS`);
      console.error('whisper du PC injoignable, secours sur le NAS :', e.message);
    }
  }
  await avant(demarrerServeur(true), Math.max(1000, fin - Date.now() - 2000), 'démarrage du whisper de secours');
  return envoyer(`http://127.0.0.1:${SERVER_PORT}`, wav, lang, contexte, partiel, fin);
}
async function envoyer(base, wav, lang, contexte, partiel, fin = Date.now() + BUDGET_MS()) {
  const fd = new FormData();
  fd.append('file', new Blob([await readFile(wav)], { type: 'audio/wav' }), 'audio.wav');
  for (const [k, v] of Object.entries(champsInference(lang, contexte))) fd.append(k, v);
  const delai = Math.max(1000, Math.min(partiel ? 8000 : base === DISTANT ? 30000 : 120000, fin - Date.now()));
  const r = await fetch(`${base}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(delai) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return corrigerDictee(j.text);
}

export function transcribeStatus() {
  const partiels_ms = Number(dicteeConfig().partiels_ms) || 0;
  if (DISTANT) return { ok: true, detail: `whisper sur le PC (${DISTANT})`, partiels_ms };
  const missing = [];
  const bin = binaireWhisper(), modele = modeleWhisper();
  if (!bin) missing.push('whisper-server introuvable (tools/whisper-vulkan ou tools/whisper/bin/Release)');
  if (!modele) missing.push('modèle introuvable dans tools/whisper');
  const gpu = bin && /whisper-vulkan/.test(bin) ? 'carte graphique' : 'processeur';
  return missing.length ? { ok: false, detail: missing.join(' ; ') } : { ok: true, detail: `whisper prêt (${modele.split(/[\\/]/).pop()}, ${gpu})`, partiels_ms };
}

export async function transcribe(audioBuffer, { mime, lang = 'fr', contexte = '', partiel = false } = {}) {
  const st = transcribeStatus();
  if (!st.ok) throw new Error(`Transcription indisponible : ${st.detail}`);
  if (!audioBuffer?.length) throw new Error('Transcription : audio vide.');
  const t0 = Date.now();
  const dir = await mkdtemp(join(tmpdir(), 'jacquard-stt-'));
  const ext = /ogg/i.test(mime || '') ? 'ogg' : /mp4|m4a/i.test(mime || '') ? 'm4a' : /wav/i.test(mime || '') ? 'wav' : 'webm';
  const src = join(dir, `in.${ext}`);
  const wav = join(dir, 'out.wav');
  try {
    await writeFile(src, audioBuffer);
    // Morceau de dictée déjà en WAV 16 kHz mono (envoyé par l'interface) : pas besoin de conversion.
    const dejaWav = /wav/i.test(mime || '') && audioBuffer.length > 44 && audioBuffer.readUInt32LE(24) === 16000 && audioBuffer.readUInt16LE(22) === 1;
    if (dejaWav) {
      try { const text = await viaServeur(src, lang, contexte, partiel); return { text, ms: Date.now() - t0, mode: 'serveur', partiel }; }
      catch (e) { if (partiel) throw new Error(`partiel indisponible : ${e.message}`); console.error('whisper-server :', e.message); if (DISTANT) throw new Error(`dictée indisponible : ${e.message}`); }
    }
    if (partiel) throw new Error('partiel : audio WAV 16 kHz mono attendu');
    try {
      await run('ffmpeg', ['-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', /wav/.test(mime || '') ? 'wav' : /ogg/.test(mime || '') ? 'ogg' : /mp4|m4a/.test(mime || '') ? 'mov' : 'matroska', '-i', src, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error("ffmpeg est introuvable sur le PATH : installez-le (winget install Gyan.FFmpeg).");
      throw new Error(`Conversion audio impossible : ${e.message}`);
    }
    // Rapide : le serveur whisper garde le modèle en mémoire (évite de recharger le modèle à chaque dictée).
    try {
      const text = await viaServeur(wav, lang, contexte);
      return { text, ms: Date.now() - t0, mode: 'serveur' };
    } catch (e) {
      console.error('whisper-server indisponible, repli sur whisper-cli :', e.message);
    }
    const bin = binaireWhisper(), modele = modeleWhisper();
    const cli = bin && join(dirname(bin), `whisper-cli${EXE}`);
    if (!cli || !existsSync(cli) || !modele) throw new Error('Whisper indisponible (ni serveur ni whisper-cli).');
    let res;
    try {
      res = await run(cli, ['-m', modele, '-l', lang, '-nt', '-np', '-t', String(threads()), '--prompt', promptDictee(contexte), '-f', wav]);
    } catch (e) {
      throw new Error(`Whisper a échoué : ${e.message}`);
    }
    const text = corrigerDictee(res.out.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' '));
    return { text, ms: Date.now() - t0, mode: 'cli' };
  } finally {
    rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
