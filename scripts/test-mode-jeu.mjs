// #121 (lot G, 30/11) : « mode jeu » de l'appli du PC, sans lancer Electron ni rien de visible.
//  - classement des travaux (lourd, fenêtre, léger) ;
//  - détection (sonde Windows simulée), plein écran de Jacquard lui-même ignoré, réglage manuel gardé ;
//  - exécuteur PC : un travail lourd attend la fin du jeu (sortie partielle qui le dit), un travail léger passe, Arrêter
//    marche pendant l'attente, et au bout du délai la commande n'est pas lancée (message clair) ;
//  - branchement dans electron/main.cjs (menu de l'icône, exécuteur, pas de question pendant le jeu).
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
const MJ = require(join(ROOT, 'electron', 'mode-jeu.cjs'));
const EX = require(join(ROOT, 'electron', 'executeur-pc.cjs'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------- classement
const lourds = ['blender -b scene.blend -a', 'ffmpeg -i a.mp4 b.webm', 'npm install', 'npm run dist', 'pip install torch', 'python train.py --epochs 10', 'ollama pull qwen3', 'winget install Blender.Blender', 'git clone https://github.com/x/y', 'Compress-Archive -Path a -DestinationPath b.zip', 'cargo build --release'];
for (const c of lourds) { const k = MJ.classer({ commande: c }); check(`lourd : « ${c} »`, k.lourd && !!k.raison, JSON.stringify(k)); }
const fenetres = ['Start-Process notepad.exe', 'start "" https://example.com', 'explorer .', 'Invoke-Item rapport.pdf', 'blender scene.blend', 'code .', 'Get-Process | Out-GridView'];
for (const c of fenetres) { const k = MJ.classer({ commande: c }); check(`fenêtre : « ${c} »`, k.fenetre, JSON.stringify(k)); }
const legers = ['Get-ChildItem C:\\Users\\Camille\\Documents\\Projets', 'git status', 'nvidia-smi', 'Start-Process -WindowStyle Hidden node -ArgumentList x.js', 'Write-Output "exit code 0"', 'Invoke-WebRequest https://example.com -OutFile a.html', 'node --version'];
for (const c of legers) { const k = MJ.classer({ commande: c }); check(`léger : « ${c} »`, !k.lourd && !k.fenetre, JSON.stringify(k)); }
check('avis du garde et téléchargement : jamais retenus', !MJ.classer({ mode: 'analyse', commande: 'blender' }).lourd && !MJ.classer({ action: 'telechargement' }).lourd);

// ---------------------------------------------------------------- détection et réglage
const dir = mkdtempSync(join(tmpdir(), 'jacquard-modejeu-'));
let etatSonde = 1, nous = false;
const mj = MJ.creerModeJeu({ sonder: async () => etatSonde, propreFenetre: () => nous, fichier: join(dir, 'mode-jeu.json') });
const vus = []; mj.surChangement(a => vus.push(a));
check('au départ : réglage automatique, pas de jeu', mj.reglage() === 'auto' && !mj.actif());
etatSonde = 3; await mj.sonder();
check('jeu Direct3D en plein écran détecté → actif (cause lisible)', mj.actif() && /jeu en plein écran/.test(mj.etat().cause), JSON.stringify(mj.etat()));
etatSonde = 2; nous = true; await mj.sonder();
check('Jacquard lui-même en plein écran : pas un jeu', !mj.actif());
nous = false; etatSonde = 4; await mj.sonder();
check('mode présentation : actif', mj.actif());
etatSonde = 5; await mj.sonder();
check('fin du plein écran : inactif, changements notifiés', !mj.actif() && JSON.stringify(vus) === '[true,false,true,false]', JSON.stringify(vus));
mj.regler('toujours');
check('réglage manuel « toujours » : actif sans plein écran, gardé dans mode-jeu.json', mj.actif() && JSON.parse(readFileSync(join(dir, 'mode-jeu.json'), 'utf8')).reglage === 'toujours');
const mj2 = MJ.creerModeJeu({ sonder: async () => 3, fichier: join(dir, 'mode-jeu.json') });
check('réglage relu au redémarrage de l’appli', mj2.reglage() === 'toujours' && mj2.actif());
mj2.regler('jamais'); await mj2.sonder();
check('« jamais » : inactif même en plein écran', !mj2.actif());
let err = null; try { mj2.regler('parfois'); } catch (e) { err = e; }
check('réglage inconnu refusé', !!err);
// Sonde Windows : simulée (pas de PowerShell ici), un seul processus caché.
const faux = (sortie) => (exe, args, opts) => { const p = new EventEmitter(); p.stdout = new EventEmitter(); p.kill = () => {}; setTimeout(() => { p.stdout.emit('data', sortie); p.emit('close', 0); }, 5); faux.appel = { exe, args, opts }; return p; };
const n3 = await MJ.sonderWindows({ lancer: faux('3\r\n') });
check('sonde Windows : PowerShell caché, SHQueryUserNotificationState, état lu', n3 === 3 && faux.appel.opts.windowsHide === true && /SHQueryUserNotificationState/.test(faux.appel.args.join(' ')), JSON.stringify(faux.appel?.args));
check('sonde Windows : sortie illisible → null', (await MJ.sonderWindows({ lancer: faux('rien') })) === null);

// ---------------------------------------------------------------- exécuteur PC
// Faux garde (toujours d'accord) dans un faux dossier de code ; faux NAS (fetch) qui distribue des travaux.
const code = join(dir, 'code'); mkdirSync(join(code, 'server'), { recursive: true });
writeFileSync(join(code, 'server', 'garde.mjs'), "process.stdin.resume(); process.stdin.on('end', () => console.log(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'allow' } })));");
const racine = join(dir, 'Projets'); mkdirSync(racine, { recursive: true });
writeFileSync(join(dir, 'jeton'), 'jeton-de-test-mode-jeu-0123456789abcdef');
let jeu = true;
const modeJeu = { actif: () => jeu, etat: () => ({ actif: jeu }) };
function fauxNAS() {
  const file = [], posts = new Map(), arreter = new Set();
  const fetchF = async (url, o = {}) => {
    const u = new URL(url);
    if (o.method === 'POST') { const id = Number(u.pathname.split('/').pop()); const b = JSON.parse(o.body); (posts.get(id) || posts.set(id, []).get(id)).push(b); return { json: async () => (b.partiel && arreter.has(id) ? { arreter: true } : {}) }; }
    await sleep(30); const t = file.shift();
    return { status: 200, json: async () => t || {} };
  };
  return { file, posts, arreter, fetchF };
}
const nas = fauxNAS();
const ex = EX.creerExecuteur({ origin: 'http://nas.test', jetonFichier: join(dir, 'jeton'), racine, root: code, node: process.execPath, journal: join(dir, 'commandes.jsonl'), plateforme: process.platform, fetch: nas.fetchF, modeJeu, pasJeu: 100, attenteJeuMax: 60000 });
const travail = (id, commande) => ({ id, mode: 'executer', langage: process.platform === 'win32' ? 'powershell' : 'bash', origine: 'agent', commande });
const fin = id => (nas.posts.get(id) || []).find(b => !b.partiel);
const attendreFin = async (id, s = 15) => { for (let i = 0; i < s * 20 && !fin(id); i++) await sleep(50); return fin(id); };
ex.demarrer();
try {
  nas.file.push(travail(1, 'echo rendu-fini # ffmpeg -i a.mp4 b.webm'));
  nas.file.push(travail(2, 'echo petit-fini'));
  const f2 = await attendreFin(2);
  check('pendant le jeu, un travail léger passe tout de suite', f2 && /petit-fini/.test(f2.sortie || '') && !fin(1), JSON.stringify(f2));
  await sleep(400);
  const partiels = (nas.posts.get(1) || []).filter(b => b.partiel);
  check('pendant le jeu, le travail lourd attend : sortie partielle « En attente : l’utilisateur joue (mode jeu) »', !fin(1) && partiels.length >= 2 && /utilisateur joue \(mode jeu\) — encodage vidéo/.test(partiels[0].sortie), JSON.stringify(partiels[0]));
  check('état de l’exécuteur : un travail en attente du jeu, mode jeu exposé', ex.etat().en_attente_jeu === 1 && ex.etat().mode_jeu?.actif === true, JSON.stringify(ex.etat()));
  jeu = false;
  const f1 = await attendreFin(1);
  check('fin du jeu : le travail lourd part tout seul et finit', f1 && /rendu-fini/.test(f1.sortie || '') && f1.code === 0, JSON.stringify(f1));
  // Arrêter pendant l'attente.
  jeu = true; nas.arreter.add(3); nas.file.push(travail(3, 'Start-Process notepad.exe'));
  const f3 = await attendreFin(3);
  check('Arrêter pendant le mode jeu : rien n’est lancé, message clair', f3 && /arrêtée à ta demande pendant le mode jeu/.test(f3.sortie || ''), JSON.stringify(f3));
  ex.arreter();
  // Délai dépassé : pas lancée.
  const nas2 = fauxNAS();
  const ex2 = EX.creerExecuteur({ origin: 'http://nas.test', jetonFichier: join(dir, 'jeton'), racine, root: code, node: process.execPath, journal: join(dir, 'commandes.jsonl'), plateforme: process.platform, fetch: nas2.fetchF, modeJeu, pasJeu: 50, attenteJeuMax: 300 });
  ex2.demarrer(); nas2.file.push(travail(4, 'echo ne-doit-pas-tourner # blender -b x.blend'));
  let f4 = null; for (let i = 0; i < 200 && !f4; i++) { await sleep(50); f4 = (nas2.posts.get(4) || []).find(b => !b.partiel); }
  check('toujours en jeu au bout du délai : pas lancée, « Relance-la plus tard »', f4 && /Pas lancée : l’utilisateur joue encore \(mode jeu, rendu Blender\)/.test(f4.sortie || '') && !/ne-doit-pas-tourner\n/.test(f4.sortie || ''), JSON.stringify(f4));
  ex2.arreter();
  const j = readFileSync(join(dir, 'commandes.jsonl'), 'utf8');
  check('journal du PC : l’attente du mode jeu est notée', /"etape":"mode_jeu"/.test(j));
} catch (e) { check('déroulé sans exception', false, e.stack); }
finally { ex.arreter(); }
check('capacité « modejeu » annoncée au NAS (format accepté par le serveur)', EX.CAPACITES.includes('modejeu') && EX.CAPACITES.every(c => /^[a-z][a-z0-9_]{1,19}$/.test(c)));

// ---------------------------------------------------------------- branchement dans l'appli (sans la lancer)
const main = readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8').replace(/\r\n/g, '\n');
check('appli : exécuteur créé avec le mode jeu', /creerExecuteur\(\{ modeJeu: demarrerModeJeu\(\)/.test(main));
check('appli : menu de l’icône « Mode jeu » (automatique, toujours, jamais)', /label: 'Game mode \(nothing heavy or visible\)'/.test(main) && /\['auto', 'Automatic/.test(main) && /\['jamais', 'Never'\]/.test(main));
check('appli : aucune question ni notification d’association pendant le jeu', /async function confirmerAssociation\(\) \{\n  \/\/ Mode jeu[^\n]*\n  while \(jeuEnCours\(\)\)/.test(main));
check('appli : sonde Windows seulement sous Windows, plein écran de Jacquard exclu', /process\.platform === 'win32' \? \(\) => m\.sonderWindows\(\) : null/.test(main) && /win\.isFullScreen\(\) && win\.isFocused\(\)/.test(main));

rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
