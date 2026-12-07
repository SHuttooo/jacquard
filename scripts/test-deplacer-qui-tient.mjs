// pc_deplacer en échec : dire quel programme tient le dossier (fiche d79c51e59a66, le 1/12 il a fallu deviner que
// l'appli Jacquard tenait le dossier jacquard du PC). qui() réunit deux sources en lecture seule : les programmes lancés
// depuis le dossier, et ceux qui ont un de ses fichiers ouvert (Gestionnaire de redémarrage de Windows).
//  1. lecture de la sortie (faux PowerShell) : noms sans « .exe » ni pid, sans doublon, 10 au plus, script encodé ;
//  2. sous Windows, essai réel léger : un processus Node garde un fichier ouvert dans un dossier temporaire → « node » cité,
//     pour le fichier comme pour le dossier ; rien de tenu → liste vide ;
//  3. le message d'échec de pc_deplacer cite les programmes à quitter.
// Usage : node --no-warnings scripts/test-deplacer-qui-tient.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const { qui } = require(join(ROOT, 'electron', 'executeur-pc.cjs'));

// ---------- 1. Lecture de la sortie ----------
let appel = null;
const faux = sortie => (bin, args, opts) => { appel = { bin, args, opts }; return { stdout: sortie, status: 0 }; };
const r1 = qui('C:\\Users\\M\\Jacquard', { executer: faux('Jacquard\r\nWINWORD.EXE (pid 4120)\r\nJacquard (pid 9001)\r\nnode (pid 77)\r\n\r\n') });
check('noms sans « .exe » ni pid, sans doublon', JSON.stringify(r1) === JSON.stringify(['Jacquard', 'WINWORD', 'node']), JSON.stringify(r1));
check('PowerShell sans profil, sans fenêtre, script encodé, chemin par variable d\'environnement', appel.bin === 'powershell.exe' && appel.args.includes('-EncodedCommand') && appel.args.includes('-NoProfile') && appel.opts.windowsHide === true && appel.opts.env.JACQUARD_DOSSIER === 'C:\\Users\\M\\Jacquard' && !appel.args.join(' ').includes('C:\\Users\\M\\Jacquard'));
const script = Buffer.from(appel.args[appel.args.indexOf('-EncodedCommand') + 1], 'base64').toString('utf16le');
check('script : exécutables dans le dossier ET fichiers ouverts (rstrtmgr)', /Path\.StartsWith\(\$c/.test(script) && /rstrtmgr\.dll/.test(script) && /RmGetList/.test(script) && /Select-Object -First 300/.test(script), script.slice(0, 300));
check('script : lecture seule (rien n\'est arrêté ni fermé)', !/RmShutdown|Stop-Process|Kill\(|taskkill/i.test(script));
check('10 noms au plus', qui('x', { executer: faux(Array.from({ length: 30 }, (_, i) => `p${i}`).join('\n')) }).length === 10);
check('sortie vide ou PowerShell absent → liste vide', qui('x', { executer: faux('') }).length === 0 && qui('x', { executer: () => null }).length === 0);
check('pid seul quand le nom manque', JSON.stringify(qui('x', { executer: faux(' (pid 12)\n') })) === JSON.stringify(['(pid 12)']));

// ---------- 2. Essai réel (Windows seulement : ailleurs pc_deplacer n'appelle pas qui) ----------
if (process.platform === 'win32') {
  const T = mkdtempSync(join(tmpdir(), 'jacquard-qui-tient-'));
  const d = join(T, 'a-deplacer'); mkdirSync(join(d, 'sous'), { recursive: true });
  const f = join(d, 'sous', 'ouvert.txt'); writeFileSync(f, 'x');
  writeFileSync(join(d, 'libre.txt'), 'y');
  const enfant = spawn(process.execPath, ['-e', `const fs=require('fs');const fd=fs.openSync(${JSON.stringify(f)},'r+');process.stdout.write('pret\\n');setTimeout(()=>{},60000);`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  await new Promise(r => enfant.stdout.once('data', r));
  try {
    const t0 = Date.now(), parFichier = qui(f), dureeF = Date.now() - t0;
    check('réel : le fichier ouvert par Node → Node cité (nom lisible donné par Windows)', parFichier.some(n => /node/i.test(n)), JSON.stringify(parFichier));
    const parDossier = qui(d);
    check('réel : le dossier qui le contient → Node cité', parDossier.some(n => /node/i.test(n)), JSON.stringify(parDossier));
    check('réel : réponse en moins de 30 s', dureeF < 30000, `${dureeF} ms`);
    console.log(`      (durée : ${dureeF} ms)`);
  } finally { enfant.kill(); await new Promise(r => enfant.once('exit', r)); }
  const libre = qui(join(d, 'libre.txt'));
  check('réel : fichier que personne ne tient → liste vide', libre.length === 0, JSON.stringify(libre));
  try { rmSync(T, { recursive: true, force: true }); } catch {}
} else console.log('      (essai réel : Windows seulement)');

// ---------- 3. Message d'échec de pc_deplacer ----------
const src = readFileSync(join(ROOT, 'electron', 'executeur-pc.cjs'), 'utf8');
const bloc = src.slice(src.indexOf("if (t.outil === 'deplacer')"), src.indexOf("if (t.outil === 'recuperer_dossier')"));
check('pc_deplacer : échec du renommage → qui(source) sous Windows', /const bloqueurs = plateforme === 'win32' \? qui\(vs\.chemin\) : \[\];/.test(bloc));
check('pc_deplacer : programmes à quitter dans le message et dans la réponse', /fichier ouvert par \$\{bloqueurs\.join\(', '\)\} ; à quitter d'abord/.test(bloc) && /, bloqueurs \}, 1\)/.test(bloc));
check('pc_deplacer : jamais d\'écrasement, journal gardé', /la destination existe déjà/.test(bloc) && /deplacements\.csv/.test(bloc));

console.log(`\n[deplacer-qui-tient] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
