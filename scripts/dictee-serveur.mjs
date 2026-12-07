// Service de dictée du PC (Windows ou Linux) : whisper-server sur la carte graphique (Vulkan), modèle gardé en mémoire.
// Écoute sur l'adresse Tailscale du PC (pour Jacquard sur le NAS), sinon sur 127.0.0.1. Relancé tout seul s'il s'arrête.
// Usage : scripts\dictee-serveur.cmd   |   ./scripts/dictee-serveur.sh
// Options : --port N   --host ADRESSE (ex. 127.0.0.1)   --modele FICHIER.bin   --cpu (sans carte graphique)
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dicteeConfig, promptDictee, binaireWhisper, modeleWhisper, chaufferWhisper, ROOT } from '../server/dictee-config.mjs';

const arg = (nom, def) => { const i = process.argv.indexOf(`--${nom}`); return i > 0 ? process.argv[i + 1] : def; };
const conf = dicteeConfig();

function tailscaleIp() {
  const cands = process.platform === 'win32' ? [join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale'] : ['tailscale'];
  for (const exe of cands) {
    if (exe !== 'tailscale' && !existsSync(exe)) continue;
    try { return execFileSync(exe, ['ip', '-4'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim().split(/\s+/)[0] || null; } catch {}
  }
  return null;
}

const bin = binaireWhisper();
const modele = arg('modele') ? (existsSync(arg('modele')) ? arg('modele') : join(ROOT, 'tools', 'whisper', arg('modele'))) : modeleWhisper();
if (!bin) { console.error('whisper-server introuvable : lancer d\'abord scripts/dictee-installer (.cmd ou .sh).'); process.exit(1); }
if (!modele || !existsSync(modele)) { console.error('Modèle whisper introuvable dans tools/whisper : lancer scripts/dictee-installer.'); process.exit(1); }
const host = arg('host') || tailscaleIp() || '127.0.0.1';
const port = Number(arg('port') || conf.serveur.port || 8178);
const args = ['-m', modele, '--host', host, '--port', String(port), '-t', String(conf.serveur.threads || 4), '-l', 'fr', '--prompt', promptDictee()];
if (conf.serveur.flash_attn !== false) args.push('-fa');
if (process.argv.includes('--cpu')) args.push('-ng');

console.log(`Dictée : ${bin}\n  modèle ${modele}\n  http://${host}:${port}  (Ctrl+C pour arrêter)`);
let arret = false, proc = null;
function lancer() {
  const t0 = Date.now();
  proc = spawn(bin, args, { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  chaufferWhisper(`http://${host}:${port}`).then(ok => ok && console.log('Dictée prête (modèle chargé et chauffé).'));
  proc.on('exit', code => {
    proc = null;
    if (arret) return process.exit(0);
    // Plantage : on relance (attente plus longue s'il plante dès le démarrage, pour ne pas boucler).
    const attente = Date.now() - t0 < 10000 ? 15000 : 2000;
    console.error(`whisper-server arrêté (code ${code}), relance dans ${attente / 1000} s`);
    setTimeout(lancer, attente);
  });
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { arret = true; try { proc?.kill(); } catch {} if (!proc) process.exit(0); });
lancer();
