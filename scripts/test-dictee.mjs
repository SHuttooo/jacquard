// Test de la dictée de bout en bout, côté serveur Jacquard : transcribe() -> whisper-server du PC (JACQUARD_WHISPER_URL).
// Usage : set JACQUARD_WHISPER_URL=http://127.0.0.1:8179 && node scripts/test-dictee.mjs [dossier de WAV 16 kHz mono]
// Sans dossier : un extrait généré par la voix française de Windows.
import { readFile, readdir, mkdtemp } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { transcribe, transcribeStatus } from '../server/transcribe.mjs';
import { corrigerDictee, promptDictee, champsInference } from '../server/dictee-config.mjs';

// Réglages et corrections (sans serveur)
assert.equal(corrigerDictee('dans MuJo Co puis  SO101.'), 'dans MuJoCo puis SO-101.');
assert.equal(corrigerDictee('ESO101 reste'), 'ESO101 reste'); // mots entiers seulement
assert.match(promptDictee('fin du texte'), /^Jacquard, .*\. fin du texte$/);
assert.equal(champsInference().beam_size, '-1');
console.log('réglages : ok —', transcribeStatus());

if (!process.env.JACQUARD_WHISPER_URL) { console.log('JACQUARD_WHISPER_URL absent : test du serveur sauté'); process.exit(0); }
let fichiers = [];
const dossier = process.argv[2];
if (dossier) fichiers = (await readdir(dossier)).filter(f => f.endsWith('.wav')).sort().map(f => join(dossier, f));
else {
  const dir = await mkdtemp(join(tmpdir(), 'jacquard-dictee-'));
  const wav = join(dir, 'tts.wav');
  const ps = `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $fr=$s.GetInstalledVoices()|?{$_.VoiceInfo.Culture.Name -like 'fr*'}|select -First 1; if($fr){$s.SelectVoice($fr.VoiceInfo.Name)}; $f=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono); $s.SetOutputToWaveFile('${wav}',$f); $s.Speak('Jacquard, pousse la branche sur Forgejo et vérifie le NAS.'); $s.Dispose()`;
  spawnSync('powershell', ['-NoProfile', '-Command', ps]);
  fichiers = [wav];
}
for (const f of fichiers) {
  const buf = await readFile(f);
  const p = await transcribe(buf, { mime: 'audio/wav', partiel: true });
  const r = await transcribe(buf, { mime: 'audio/wav' });
  console.log(`${f.split(/[\\/]/).pop()} : partiel ${p.ms} ms, final ${r.ms} ms — ${r.text}`);
  assert.ok(r.text.length > 0);
}
// Partiel : jamais de repli lent (CLI, secours du NAS) ; un serveur injoignable doit échouer vite.
console.log('ok');
