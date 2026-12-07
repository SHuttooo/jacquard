// Test : synthèse vocale Windows -> WAV -> webm/opus -> transcribe()
import { spawnSync } from 'node:child_process';
import { readFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { transcribe, transcribeStatus } from '../server/transcribe.mjs';

const PHRASE = 'Bonjour Jacquard, crée un projet pour mon stage de robotique';
console.log('Statut :', transcribeStatus());
const dir = await mkdtemp(join(tmpdir(), 'jacquard-test-'));
const wav = join(dir, 'tts.wav'), webm = join(dir, 'tts.webm');
const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;
$fr = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like 'fr*' } | Select-Object -First 1;
if ($fr) { $s.SelectVoice($fr.VoiceInfo.Name); Write-Host ('Voix : ' + $fr.VoiceInfo.Name) } else { Write-Host 'Aucune voix française, voix par défaut' }
$s.SetOutputToWaveFile('${wav}'); $s.Speak('${PHRASE}'); $s.Dispose()`;
const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
console.log(r.stdout.trim(), r.stderr.trim());
const f = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libopus', webm], { encoding: 'utf8' });
if (f.status !== 0) { console.error(f.stderr); process.exit(1); }
const buf = await readFile(webm);
console.log(`webm : ${buf.length} octets`);
for (let i = 1; i <= 2; i++) {
  const { text, ms } = await transcribe(buf, { mime: 'audio/webm;codecs=opus', lang: 'fr' });
  console.log(`Essai ${i} : « ${text} » en ${ms} ms`);
}
