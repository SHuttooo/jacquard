// Vraies frappes dans Git Bash/ConPTY (ou Bash POSIX), sans Electron ni NAS.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { createServer } from 'node:net';
import shellPty from '../electron/shell-pty.cjs';

const dir = mkdtempSync(join(tmpdir(), 'jacquard-vrai-pty-'));
// Détection injectée uniquement : aucun shell POSIX n'est lancé sur Windows.
const simule = (plateforme, chemins, env = {}) => shellPty.profilsDisponibles({ plateforme, env, existe: p => chemins.includes(p) });
assert.deepEqual(simule('linux', ['/bin/bash', '/bin/sh']).map(p => p.id), ['bash', 'sh']);
assert.deepEqual(simule('darwin', ['/bin/bash', '/bin/zsh', '/bin/sh']).map(p => p.id), ['zsh', 'bash', 'sh']);
assert.deepEqual(simule('darwin', ['/bin/sh']), [{ id: 'sh', nom: 'sh' }]);
assert.equal(simule('freebsd', ['/bin/bash', '/bin/zsh', '/bin/sh'], { SHELL: '/bin/zsh' })[0].id, 'zsh');
assert.equal(simule('freebsd', ['/bin/sh'], { SHELL: '/arbitraire/non-permis' })[0].id, 'sh');
assert.deepEqual(simule('win32', [], { SystemRoot: 'C:\\Windows' }), [], 'Aucun profil Windows sans exécutable existant');
assert.deepEqual(simule('win32', ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']), [{ id: 'powershell', nom: 'PowerShell' }]);
assert(shellPty.profilsDisponibles().every(p => Object.keys(p).sort().join(',') === 'id,nom'));
console.log('OK simulations de détection : Ubuntu/Bash, macOS/zsh, fallback sh et shell POSIX connu.');
const sous = join(dir, 'sous dossier'); mkdirSync(sous);
const quote = s => "'" + s.replace(/'/g, "'\\''") + "'";
const cheminBash = s => s.replace(/\\/g, '/');
const sorties = new Map(), fins = new Map();
const sequences = new Map();
let g;
g = shellPty.creerGestionnaire({ dossier: dir, maxReplay: 8192,
  onSortie(id, texte, sequence) {
    assert.equal(sequence, (sequences.get(id) || 0) + 1); sequences.set(id, sequence);
    sorties.set(id, (sorties.get(id) || '') + texte);
    // Réponse normale d'un émulateur xterm à la demande Device Attributes.
    // Dans Electron, xterm.onData fournit cette réponse lui-même.
    if (texte.includes('\x1b[c')) g.saisir(id, '\x1b[?1;2c');
  }, onFin(id, fin) { fins.set(id, fin); } });
const creerBash = options => g.creer({ ...options, ...(process.platform === 'win32' ? { profil: 'git-bash' } : {}) });
const brut = id => sorties.get(id) || '';
const lisible = s => s.replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '');
async function attendre(id, texte, depuis = 0, ms = 10000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (lisible(brut(id).slice(depuis)).includes(texte)) return;
    if (fins.has(id)) throw new Error('Shell terminé : ' + JSON.stringify(fins.get(id)) + '\n' + lisible(brut(id).slice(-2000)));
    await pause(25);
  }
  throw new Error('Sortie PTY absente : ' + texte + '\n' + lisible(brut(id).slice(-2000)));
}
async function commande(id, cmd, repere) { const debut = brut(id).length; g.saisir(id, cmd + '\r'); await attendre(id, repere, debut); }
let s;
try {
  s = creerBash({ fil: 'fil-local-a', cols: 100, rows: 30 });
  assert.equal(g.creer({ fil: 'fil-local-a' }).id, s.id, 'Une session stable par fil');
  if (process.platform === 'win32') assert.equal(s.shell, 'Git Bash', 'Vrai Git Bash requis sur ce PC');
  await attendre(s.id, '$ ');
  await commande(s.id, `if test -t 0 && test -t 1; then printf '__TTY:%s__\\n' oui; fi`, '__TTY:oui__');
  await commande(s.id, `pwd; printf '__%s__\\n' PWD_OK`, '__PWD_OK__');
  await commande(s.id, `cd ${quote(cheminBash(sous))}; printf '__CWD:%s__\\n' "$(basename "$PWD")"`, '__CWD:sous dossier__');
  g.redimensionner(s.id, 123, 41);
  await commande(s.id, `printf '__SIZE:%s__\\n' "$(stty size)"`, '__SIZE:41 123__');
  const avantLecture = brut(s.id).length;
  g.saisir(s.id, `read -r -p '__ENTREE__' reponse; printf '__LU:%s__\\n' "$reponse"\r`);
  await attendre(s.id, '__ENTREE__', avantLecture); await pause(100); g.saisir(s.id, 'bonjour clavier\r');
  await attendre(s.id, '__LU:bonjour clavier__', avantLecture);
  const avantEdition = brut(s.id).length;
  g.saisir(s.id, "printf '__%s__\\n' CLAVIER_FAX");
  g.saisir(s.id, '\x7fIT\r');
  await attendre(s.id, '__CLAVIER_FAIT__', avantEdition);
  const lectureNode = join(dir, 'lecture.cjs');
  writeFileSync(lectureNode, `const r=require('node:readline').createInterface({input:process.stdin,output:process.stdout});console.log('__NODE_TTY:'+process.stdin.isTTY+':'+process.stdout.isTTY+'__');r.question('Votre nom : ',x=>{console.log('__NODE_LU:'+x+'__');r.close();});`);
  await commande(s.id, `node ${quote(cheminBash(lectureNode))}`, '__NODE_TTY:true:true__');
  const avantNode = brut(s.id).length; g.saisir(s.id, 'Camille\r');
  await attendre(s.id, '__NODE_LU:Camille__', avantNode);
  console.log('OK : vrai TTY, clavier pwd/cd persistant, resize 123×41, readline interactif.');

  const pidfile = join(dir, 'long.pid');
  const long = join(dir, 'long.cjs');
  writeFileSync(long, `require('node:fs').writeFileSync(${JSON.stringify(pidfile)},String(process.pid));console.log('__'+'LONG_PRET__');setInterval(()=>{},1000);`);
  await commande(s.id, `node ${quote(cheminBash(long))}`, '__LONG_PRET__');
  g.saisir(s.id, '\x03'); await pause(300);
  await commande(s.id, `printf '__%s__\\n' APRES_CTRL_C`, '__APRES_CTRL_C__');
  const longPid = Number(readFileSync(pidfile, 'utf8')); assert.throws(() => process.kill(longPid, 0), 'Ctrl+C tue le programme, pas le shell');
  console.log('OK : Ctrl+C arrête le programme long et le shell reste utilisable.');

  await commande(s.id, `printf '\\033[31m__%s__\\033[0m\\n' ROUGE`, '__ROUGE__');
  assert(brut(s.id).includes('\x1b['), 'Flux ANSI préservé');
  const autre = creerBash({ fil: 'fil-local-b' }); await attendre(autre.id, '$ ');
  await commande(autre.id, `printf '__%s__\\n' FIL_B`, '__FIL_B__');
  assert.equal(g.restaurer('fil-local-a').id, s.id);
  assert(!g.restaurer('fil-local-a').replay.includes('__FIL_B__'), 'Écrans par fil séparés');
  const onglet = g.ouvrir({ fil: 'fil-local-a', nouveau: true, ...(process.platform === 'win32' ? { profil: 'git-bash' } : {}) });
  await attendre(onglet.id, '$ ');
  assert.notEqual(onglet.id, s.id); assert.equal(g.lister('fil-local-a').length, 2);
  assert(g.lister('fil-local-a').every(p => !Object.hasOwn(p, 'replay')), 'Liste légère sans scrollback');
  await commande(onglet.id, `printf '__%s__\\n' AUTRE_ONGLET`, '__AUTRE_ONGLET__');
  assert.equal(g.restaurer('fil-local-a').id, onglet.id);
  assert.equal(g.choisir('fil-local-a', s.id).id, s.id);
  assert(!g.restaurer('fil-local-a').replay.includes('__AUTRE_ONGLET__'), 'Replay indépendant par onglet');
  assert.equal(g.restaurer('fil-local-b').id, autre.id, 'Autre fil conserve sa sélection');
  assert.throws(() => g.choisir('fil-local-b', s.id), /hors de ce fil/);
  await assert.rejects(() => g.fermerSession('fil-local-b', s.id), /hors de ce fil/);
  assert.throws(() => g.ouvrir({ fil: 'fil-local-a', profil: 'C:/chemin/libre.exe' }), /Profil/);
  if (process.platform === 'win32') {
    assert.equal(g.profils()[0].id, 'powershell');
    const ps = g.ouvrir({ fil: 'fil-local-a', nouveau: true });
    assert.equal(ps.profil, 'powershell'); assert.equal(ps.shell, 'PowerShell');
    await commande(ps.id, "Write-Output ('__'+'PS_NATIF__')", '__PS_NATIF__');
    await commande(ps.id, `Set-Location -LiteralPath ${"'" + sous.replace(/'/g, "''") + "'"}; Write-Output ('__PS_CWD:' + (Split-Path -Leaf (Get-Location).Path) + '__')`, '__PS_CWD:sous dossier__');
    assert.equal((await g.fermerSession('fil-local-a', ps.id)).id, onglet.id);
    console.log('OK : vrai PowerShell Windows par défaut, clavier et cd ; Git Bash choisi explicitement.');
  }
  await g.arreter(onglet.id);
  assert(g.lister('fil-local-a').some(p => p.id === onglet.id && !p.actif), 'Arrêter conserve onglet et scrollback');
  assert(g.choisir('fil-local-a', onglet.id).replay.includes('__AUTRE_ONGLET__'));
  assert.equal((await g.fermerSession('fil-local-a', onglet.id)).id, s.id);
  assert.equal(g.lister('fil-local-a').length, 1);
  assert.equal(g.lister('fil-local-b').length, 1);
  await commande(s.id, `printf '__%s__\\n' APRES_FERMETURE_ONGLET`, '__APRES_FERMETURE_ONGLET__');
  console.log('OK : plusieurs onglets par fil, sélection/restauration, fermeture isolée et scrollback après arrêt.');
  await commande(s.id, `node -e ${quote("process.stdout.write('x'.repeat(20000)+'\\n__'+'FIN_REPLAY__\\n')")}`, '__FIN_REPLAY__');
  const replay = g.restaurer('fil-local-a');
  assert.equal(replay.sequence, sequences.get(s.id), 'Snapshot et flux portent le même repère monotone');
  assert(replay.replay.length <= 8192); assert.equal(replay.tronque, true); assert(replay.replay.includes('__FIN_REPLAY__'));
  assert.throws(() => g.saisir(s.id, 'x'.repeat(65537)));
  assert.throws(() => g.redimensionner(s.id, 0, 20));
  console.log('OK : ANSI, changement de fil, replay glissant borné, saisie/tailles bornées.');

  const info = join(dir, 'http.json'), serveur = join(dir, 'http.cjs'), lanceur = join(dir, 'lanceur.cjs');
  writeFileSync(serveur, `const s=require('node:http').createServer((q,r)=>r.end('PTY-local'));s.listen(0,'127.0.0.1',()=>require('node:fs').writeFileSync(${JSON.stringify(info)},JSON.stringify({pid:process.pid,port:s.address().port})));`);
  writeFileSync(lanceur, `require('node:child_process').spawn(process.execPath,[${JSON.stringify(serveur)}],{detached:true,stdio:'ignore'}).unref();console.log('__'+'SERVEUR_LANCE__');`);
  await commande(s.id, `node ${quote(cheminBash(lanceur))}`, '__SERVEUR_LANCE__');
  for (let i=0; i<100 && !existsSync(info); i++) await pause(50);
  assert(existsSync(info)); const http = JSON.parse(readFileSync(info, 'utf8'));
  assert.equal(await (await fetch(`http://127.0.0.1:${http.port}`, { signal: AbortSignal.timeout(2000) })).text(), 'PTY-local');
  await g.arreter(s.id); assert.equal(g.restaurer('fil-local-a').actif, false);
  for (let i=0; i<100; i++) { try { process.kill(http.pid, 0); await pause(25); } catch { break; } }
  assert.throws(() => process.kill(http.pid, 0), 'Arrêter tue le serveur détaché même après sortie du lanceur');
  const socket = createServer(); await new Promise((ok, ko) => { socket.once('error', ko); socket.listen(http.port, '127.0.0.1', ok); }); await new Promise(ok => socket.close(ok));
  assert.throws(() => g.saisir(s.id, 'pwd\r'));
  console.log(`OK : arrêt descendant détaché PID ${http.pid}, port localhost ${http.port} réutilisable.`);
  await g.arreter(autre.id); await g.arreter(autre.id);
  const imediat = creerBash({ fil: 'arret-au-demarrage' });
  await Promise.race([g.arreter(imediat.id), pause(5000, undefined, { ref: false }).then(() => { throw new Error('Arrêt immédiat bloqué'); })]);
  const naturel = creerBash({ fil: 'sortie-naturelle' }); await attendre(naturel.id, '$ ');
  g.saisir(naturel.id, 'exit 7\r');
  for (let i=0; i<200 && !fins.has(naturel.id); i++) await pause(25);
  assert.equal(fins.get(naturel.id)?.code, 7, 'Code de sortie naturelle conservé');
  const nouveau = creerBash({ fil: 'sortie-naturelle' }); assert.notEqual(nouveau.id, naturel.id);
  await g.arreter(nouveau.id);
  await g.fermer(); assert.equal(g.restaurer('fil-local-a'), null); assert.throws(() => g.creer({ fil: 'ferme' }));
  const limite = shellPty.creerGestionnaire({ dossier: dir, maxSessions: 2 });
  try {
    const a = limite.ouvrir({ fil: 'cap' }), b = limite.ouvrir({ fil: 'cap', nouveau: true });
    assert.throws(() => limite.ouvrir({ fil: 'cap', nouveau: true }), /Trop de terminaux/);
    await limite.arreter(a.id);
    const c = limite.ouvrir({ fil: 'cap', nouveau: true });
    assert.deepEqual(limite.lister('cap').map(t => t.id), [b.id, c.id], 'Cap global conservé, plus ancien sorti évincé');
    assert.equal((await limite.fermerSession('cap', b.id)).id, c.id, 'Fermer un onglet non sélectionné conserve la sélection');
    assert.equal(await limite.fermerSession('cap', c.id), null); assert.deepEqual(limite.lister('cap'), []);
  } finally { await limite.fermer(); }
  console.log('OK : fin idempotente et nettoyage complet sans Electron.');
} finally { await g.fermer(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
