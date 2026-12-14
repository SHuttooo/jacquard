// Jacquard (ex-Jacquard) — application de bureau (coquille Electron autour du serveur local)
const journalFlux = require('./journal-flux.cjs').installerJournalFlux();
const { app, BrowserWindow, WebContentsView, Tray, Menu, globalShortcut, session, shell, nativeImage, ipcMain, dialog, Notification, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
// Dossier des réglages « Jacquard » (07/12) : %APPDATA%\Jacquard. Au premier lancement, l'ancien %APPDATA%\Jacquard
// (cookie de session, état de fenêtre, jeton PC, réglages de mise à jour) y est DÉPLACÉ tel quel, puis un lien
// (jonction) Jacquard → Jacquard est laissé pour les anciens chemins. Si le déplacement échoue (fichier verrouillé),
// l'appli reste sur l'ancien dossier : rien n'est perdu, on réessaie au lancement suivant.
function dossierReglages() {
  const appData = app.getPath('appData'), neuf = path.join(appData, 'Jacquard'), ancien = path.join(appData, 'Jacquard');
  try {
    const ancienEstLien = fs.existsSync(ancien) && fs.lstatSync(ancien).isSymbolicLink();
    if (!fs.existsSync(neuf) && fs.existsSync(ancien) && !ancienEstLien) {
      fs.renameSync(ancien, neuf);
      try { fs.symlinkSync(neuf, ancien, 'junction'); } catch {}
    }
    if (fs.existsSync(neuf)) return neuf;
    if (fs.existsSync(ancien)) return ancien;
  } catch { if (fs.existsSync(ancien)) return ancien; }
  return neuf;
}
try { app.setPath('userData', dossierReglages()); } catch {}

// En développement : le dossier du projet. Dans l'appli installée : le dossier du code Jacquard sur ce PC
// (les données, la config et les versions y restent ; l'appli n'est que la fenêtre et le lanceur).
function racine() {
  if (!app.isPackaged) return path.resolve(__dirname, '..');
  const expand = s => String(s || '').replace(/%([^%]+)%/g, (_, k) => process.env[k] || '');
  const choix = [process.env.JACQUARD_ROOT, (() => { try { return fs.readFileSync(path.join(app.getPath('userData'), 'jacquard-root.txt'), 'utf8').trim(); } catch { return ''; } })(), expand(require('../package.json').jacquardRoot)];
  return choix.find(d => d && fs.existsSync(path.join(d, 'server', 'index.mjs'))) || choix.find(Boolean);
}
// Desktop-only mode: the installed app carries the server and installs it in ~/Jacquard (electron/bureau-seul.cjs).
const bureau = require('./bureau-seul.cjs');
const ROOT = bureau.installer(app, racine());
// Jacquard sur le NAS : l'appli n'est plus qu'une fenêtre vers l'adresse Tailscale (aucun serveur lancé sur le PC).
// Adresse (electron/adresse-serveur.cjs) : JACQUARD_URL, « url_bureau: » de config/local.yaml, urlBureau injecté à la
// construction privée, puis %APPDATA%\Jacquard\serveur.json. Sans adresse ni code local : fenêtre « Adresse du serveur ».
const ADRESSE = require('./adresse-serveur.cjs');
function distante() {
  let pkg = {}; try { pkg = require('../package.json'); } catch {}
  return ADRESSE.lireAdresse({ env: process.env, root: ROOT, userData: app.getPath('userData'), pkg }).url;
}
const DISTANT = distante();
const DEMANDER_ADRESSE = app.isPackaged && ADRESSE.fautDemander({ url: DISTANT, root: ROOT });
const ORIGIN = DISTANT ? new URL(DISTANT).origin : 'http://127.0.0.1:7777';
const ALLOWED_ORIGINS = new Set([ORIGIN, 'http://localhost:7777']);
const terminauxLocaux = require('./terminal-embedding.cjs').installerTerminalLocal({
  ipcMain, WebContentsView, origine: ORIGIN, dossierTravail: app.getPath('home'),
});

let win = null;
let tray = null;
let menuTray = () => null; // menu de l'icône (rebâti quand l'état de la mise à jour change)
let serverProc = null;
let quitting = false;
let finSession = false; // arrêt ou déconnexion de Windows : aucune installation lancée

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  app.whenReady().then(main).catch(err => { console.error('[jacquard] démarrage impossible :', err); app.quit(); });
}

// --- état de la fenêtre -----------------------------------------------------
const statePath = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath(), 'utf8')); } catch { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(statePath(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch {}
}

// --- serveur ----------------------------------------------------------------
function nodeAbsolu() {
  const cands = [process.env.JACQUARD_NODE, path.join(process.env.ProgramFiles || 'C:/Program Files', 'nodejs', 'node.exe'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe')].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  try { return require('node:child_process').execFileSync('where.exe', ['node'], { encoding: 'utf8' }).split(/\r?\n/).find(l => /node\.exe$/i.test(l)) || 'node'; } catch { return 'node'; }
}
async function serverUp() {
  try {
    const r = await fetch(`${ORIGIN}/api/providers`, { signal: AbortSignal.timeout(1500) });
    return r.status < 500;
  } catch { return false; }
}

async function ensureServer() {
  if (DISTANT) { console.log('[jacquard] serveur distant :', ORIGIN); return; }
  if (await serverUp()) { console.log('[jacquard] serveur déjà actif'); return; }
  console.log('[jacquard] lancement du serveur…');
  // node par chemin absolu (pas celui que le PATH donnerait), sans rechargement automatique (audit M8) ;
  // s'il s'arrête (mise à jour appliquée, plantage), l'appli le relance.
  const lance = bureau.lanceur(app, nodeAbsolu);
  serverProc = spawn(lance.cmd, ['--disable-warning=ExperimentalWarning', 'server/index.mjs'], {
    cwd: ROOT, env: lance.env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', d => journalFlux.ecrire('stdout', `[serveur] ${d}`));
  serverProc.stderr.on('data', d => journalFlux.ecrire('stderr', `[serveur] ${d}`));
  serverProc.on('error', e => { console.error('[jacquard] impossible de lancer node :', e.message); serverProc = null; });
  serverProc.on('exit', code => {
    console.log('[jacquard] serveur arrêté, code', code); serverProc = null;
    if (!quitting) setTimeout(() => ensureServer().then(() => win?.webContents.reload()).catch(e => console.error('[jacquard] relance impossible :', e.message)), 1500);
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) {
    if (!serverProc) break;
    if (await serverUp()) return;
    await new Promise(r => setTimeout(r, 400));
  }
  throw new Error('The Jacquard server did not answer within 60 s.');
}

function stopServer() {
  if (!serverProc) return;
  const pid = serverProc.pid;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else serverProc.kill();
  } catch {}
  serverProc = null;
}

// --- fenêtre ----------------------------------------------------------------
function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: st.width || 1400, height: st.height || 900,
    x: st.x, y: st.y,
    minWidth: 900, minHeight: 600,
    backgroundColor: '#0f1216',
    autoHideMenuBar: true,
    title: 'Jacquard',
    // Barre de titre dessinée par la page (web/barre-appli.js), façon onglet Chrome ; les boutons du système restent
    // (Window Controls Overlay, Windows et Linux). Hauteur = --ba-h de web/style.css.
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#212226', symbolColor: '#e8e9ec', height: 36 },
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  terminauxLocaux.attacher(win);
  if (st.maximized) win.maximize();
  win.on('resize', saveState);
  win.on('move', saveState);
  // Arrêt ou déconnexion de Windows : écrire le cookie avant que le processus ne soit tué.
  win.on('session-end', () => { finSession = true; saveState(); ecrireCookies(); });
  win.on('close', e => {
    saveState();
    if (!quitting) { e.preventDefault(); win.hide(); }
  });
  // Onglets de la barre du haut (web/barre-appli.js) : Ctrl+W ferme l'ONGLET, pas la fenêtre (raccourci du menu par défaut).
  win.webContents.on('before-input-event', (e, inp) => {
    if (inp.type === 'keyDown' && (inp.control || inp.meta) && !inp.shift && !inp.alt && String(inp.key).toLowerCase() === 'w') {
      e.preventDefault();
      win.webContents.executeJavaScript('window.jacquardOnglets && window.jacquardOnglets.fermer(window.jacquardOnglets.actif())').catch(() => {});
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch {}
    if (!ALLOWED_ORIGINS.has(origin)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL(ORIGIN);
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function toggleWindow() {
  if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

// Cookie de session : Chromium ne l'écrit sur le disque que de temps en temps (jusqu'à ~30 s après la connexion).
// Une appli fermée brutalement juste après (arrêt de Windows, fin de tâche, réinstallation) le perdait : il fallait
// se reconnecter. On l'écrit tout de suite après chaque changement, et avant de quitter.
let flushT = null;
const ecrireCookies = () => session.defaultSession.cookies.flushStore().catch(() => {});
async function quit() {
  if (quitting) return; // double « Quitter » : une seule fermeture (et un seul installeur)
  quitting = true;
  // Serveurs et exécuteurs arrêtés AVANT de lancer l'installeur (il attend en plus la fin de ce processus, par son PID).
  await terminauxLocaux.fermerTous();
  arreterExecuteur();
  stopServer();
  arreterWhisper();
  // Mise à jour de l'appli prête : latest.yml + signature relus sur le NAS, puis installée en silence, sans relancer
  // l'appli (electron/maj-appli.cjs).
  try { if (majAppli) await majAppli.appliquer({ moment: 'fermeture', relancer: false, finSession }); } catch (e) { console.warn('[jacquard] mise à jour de l’appli :', e.message); }
  ecrireCookies().finally(() => app.quit());
}

// --- mise à jour automatique de l'appli (03/12, electron/maj-appli.cjs) ---------------------------------------------
// Fichiers servis par Jacquard sur le NAS (/api/appli/maj/…, session de l'appli) ; vérification au démarrage puis toutes
// les 6 h ; latest.yml signé (Ed25519, clé publique embarquée : electron/maj-cle-publique.cjs, sans elle rien ne se met
// à jour) ; téléchargement silencieux vérifié (sha512) ; installation à la fermeture ou au démarrage suivant ; rien en
// mode jeu ; coupable dans le menu de l'icône. Journal : <logs>/maj-appli.log.
let majAppli = null;
function demarrerMajAppli() {
  if (majAppli || !DISTANT || !app.isPackaged) return majAppli;
  let m = null;
  try { m = require(path.join(__dirname, 'maj-appli.cjs')); } catch (e) { console.error('[jacquard] mise à jour de l’appli illisible :', e.message); return null; }
  majAppli = m.creerMajAppli({
    version: app.getVersion(), plateforme: process.platform, origin: ORIGIN,
    recuperer: (u, opt = {}) => session.defaultSession.fetch(u, { credentials: 'include', cache: 'no-store', ...(opt.signal ? { signal: opt.signal } : {}) }),
    pid: process.pid, // l'installeur attend la fin de ce processus avant de se lancer
    dossier: path.join(app.getPath('userData'), 'maj-appli'), reglageFichier: path.join(app.getPath('userData'), 'maj-appli.json'),
    journalFichier: path.join(app.getPath('logs'), 'maj-appli.log'), jeuEnCours, appimage: process.env.APPIMAGE || null, executable: process.execPath,
    notifier: e => {
      try { if (win && !win.isDestroyed()) win.webContents.send('jacquard:maj-appli', e); } catch {}
      try { if (tray) tray.setContextMenu(menuTray()); } catch {}
    },
  });
  return majAppli;
}
ipcMain.handle('jacquard:maj-appli', () => (majAppli ? majAppli.etat() : { statut: 'inactif', version: app.getVersion() }));

// --- dictée locale ------------------------------------------------------------
// L'appli lance whisper-server (carte graphique via Vulkan si tools/whisper-vulkan existe, modèle gardé en mémoire)
// sur ce PC. La fenêtre lui envoie chaque morceau de dictée, et le morceau en cours pour le texte partiel,
// directement (sans passer par le NAS). Il écoute sur l'adresse Tailscale du PC, pour que Jacquard sur le NAS
// puisse aussi lui envoyer la dictée du téléphone ; sinon sur 127.0.0.1.
// Réglages (vocabulaire, remplacements, modèle) : config/dictee.yaml, lus par server/dictee-config.mjs.
let whisperProc = null, whisperHote = null, whisperPort = 8178;
let dicteeMod = null;
const dictee = async () => dicteeMod || (dicteeMod = await import(require('node:url').pathToFileURL(path.join(ROOT, 'server', 'dictee-config.mjs')).href));
function tailscaleIp() {
  const exe = [path.join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale'].find(p => p === 'tailscale' || fs.existsSync(p));
  try { return require('node:child_process').execFileSync(exe, ['ip', '-4'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim().split(/\s+/)[0] || null; } catch { return null; }
}
// Dictée locale indisponible : la raison est gardée et renvoyée tout de suite à la fenêtre, qui l'affiche (14/12 : un
// node_modules vidé rendait les réglages illisibles, whisper ne démarrait jamais et tout partait en silence vers le
// secours lent du NAS → « transcription… » sans fin).
let whisperRaison = null, whisperRelance = 0;
async function demarrerWhisper() {
  let d;
  try { d = await dictee(); } catch (e) {
    let mm = null; try { mm = require(path.join(ROOT, 'server', 'modules-manquants.cjs')).messageModulesManquants(e, ROOT); } catch {}
    whisperRaison = `réglages de la dictée illisibles (${mm || e.message})`; whisperHote = null;
    console.warn('[jacquard]', whisperRaison); return;
  }
  const bin = d.binaireWhisper(), model = d.modeleWhisper();
  if (!bin || !model) { whisperRaison = 'whisper absent de ce PC (tools/whisper-vulkan ou tools/whisper)'; whisperHote = null; console.warn('[jacquard] whisper absent, dictée indisponible'); return; }
  const conf = d.dicteeConfig();
  try { require('node:child_process').spawnSync('taskkill', ['/IM', 'whisper-server.exe', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
  whisperHote = tailscaleIp() || '127.0.0.1'; // recalculée à chaque démarrage (l'adresse Tailscale peut changer)
  whisperPort = Number(conf.serveur.port) || 8178;
  whisperRaison = null;
  const gpu = /whisper-vulkan/.test(bin);
  const threads = gpu ? Number(conf.serveur.threads) || 4 : Math.max(4, Math.min(8, Math.round((require('node:os').cpus()?.length || 16) / 2)));
  const args = ['-m', model, '--host', whisperHote, '--port', String(whisperPort), '-t', String(threads), '-l', 'fr', '--prompt', d.promptDictee()];
  if (conf.serveur.flash_attn !== false) args.push('-fa');
  const proc = whisperProc = spawn(bin, args, { windowsHide: true, stdio: 'ignore' });
  proc.on('error', e => { whisperRaison = `whisper-server ne démarre pas (${e.message})`; });
  proc.on('exit', () => { if (whisperProc === proc) { whisperProc = null; if (!quitting) setTimeout(demarrerWhisper, 5000); } });
  d.chaufferWhisper(`http://${whisperHote}:${whisperPort}`).catch(() => {});
  console.log('[jacquard] dictée locale sur', `${whisperHote}:${whisperPort}`, gpu ? '(carte graphique)' : '(processeur)');
}
function arreterWhisper() { const p = whisperProc; whisperProc = null; try { p?.kill(); } catch {} }
// whisper injoignable (processus mort, adresse Tailscale changée) : relancé, au plus une fois par 20 s.
function relancerWhisper() {
  if (quitting || Date.now() - whisperRelance < 20000) return false;
  whisperRelance = Date.now();
  arreterWhisper(); dicteeMod = null; // réglages relus (un node_modules réparé entre-temps est pris en compte)
  demarrerWhisper().catch(() => {});
  return true;
}
ipcMain.handle('jacquard:dictee-etat', () => ({ ok: !!whisperHote && !whisperRaison, raison: whisperRaison, adresse: whisperHote ? `${whisperHote}:${whisperPort}` : null }));
ipcMain.handle('jacquard:transcrire', async (_e, wav, contexte = '', partiel = false) => {
  if (!whisperHote) { relancerWhisper(); throw new Error(`dictée locale indisponible : ${whisperRaison || 'whisper pas encore démarré'}`); }
  const d = await dictee();
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from(wav)], { type: 'audio/wav' }), 'audio.wav');
  // Vocabulaire + début de la dictée comme contexte du morceau suivant (phrases et noms cohérents).
  for (const [k, v] of Object.entries(d.champsInference('fr', contexte))) fd.append(k, v);
  let r;
  // 20 s au plus par morceau (8 s pour un partiel) : la fenêtre ne reste jamais suspendue à un whisper muet.
  try { r = await fetch(`http://${whisperHote}:${whisperPort}/inference`, { method: 'POST', body: fd, signal: AbortSignal.timeout(partiel ? 8000 : 20000) }); }
  catch (e) {
    const muet = /timeout|aborted/i.test(String(e?.name) + String(e?.message));
    if (!partiel && relancerWhisper()) console.warn('[jacquard] whisper injoignable, relancé :', e.message);
    throw new Error(muet ? 'le service de transcription du PC ne répond pas (relancé)' : `whisper injoignable (${e.cause?.code || e.message}), relancé`);
  }
  if (!r.ok) throw new Error(`whisper HTTP ${r.status}`);
  return d.corrigerDictee((await r.json()).text);
});

// --- exécuteur PC -----------------------------------------------------------
// Jacquard tourne sur le NAS ; l'appli du PC vient chercher le travail (connexion sortante vers le NAS, aucun port ouvert
// ici) : avis du garde pour le bouton « Exécuter » des blocs de commande, puis exécution confirmée par l’utilisateur, ou
// commande d'un agent autorisée sur une carte. Toujours sans fenêtre, dans Documents\Projets, jamais ailleurs.
// Le code vit dans electron/executeur-pc.cjs, lu de préférence dans le dossier du code Jacquard du PC (mis à jour avec
// lui, sans réinstaller l'appli) ; sinon la copie livrée avec l'appli.
const PC_JETON = () => path.join(app.getPath('userData'), 'pc-jeton.txt');
const PC_RACINE = path.join(require('node:os').homedir(), 'Documents', 'Projets');
// Pastille « En attente de toi » : nombre sur l'icône (macOS/Linux), petit point sur l'icône de la barre des tâches
// (Windows) et info-bulle de la zone de notification. Envoyée par la page à chaque changement de la liste.
// V1 Jacquard (06/12) : l'ancien point rouge remplissait toute la case de 16 px et mangeait l'icône (« beaucoup trop
// gros ») → point de 7 px dans le coin haut-droit de la case, cerclé de la couleur de la barre pour se détacher sans crier.
// Dessiné en 32 px (scaleFactor 2) pour rester net sur les écrans à 125-200 %.
let pastille = null;
function pointRouge() {
  if (pastille) return pastille;
  const n = 32, cx = 23, cy = 9, r = 7, bord = 2, buf = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x + .5 - cx, y + .5 - cy), i = (y * n + x) * 4;
    const aExt = Math.max(0, Math.min(1, r + bord + .5 - d)), aInt = Math.max(0, Math.min(1, r + .5 - d));
    // anneau sombre (#1c1c1c) puis point orange « t'attend » (#f0a24a), en BGRA
    const R = Math.round(0x1c * (1 - aInt) + 0xf0 * aInt), G = Math.round(0x1c * (1 - aInt) + 0xa2 * aInt), Bl = Math.round(0x1c * (1 - aInt) + 0x4a * aInt);
    buf[i] = Bl; buf[i + 1] = G; buf[i + 2] = R; buf[i + 3] = Math.round(255 * aExt);
  }
  return (pastille = nativeImage.createFromBitmap(buf, { width: n, height: n, scaleFactor: 2 }));
}
// Couleurs des boutons réduire / agrandir / fermer accordées au thème de la page (07/12).
const couleurSure = c => /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(String(c || '').trim()) ? String(c).trim() : null;
ipcMain.on('jacquard:barre-titre', (e, c) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
  const couleur = couleurSure(c?.couleur), symboles = couleurSure(c?.symboles);
  try { if (couleur && typeof win.setTitleBarOverlay === 'function') win.setTitleBarOverlay({ color: couleur, symbolColor: symboles || '#e8e9ec', height: 36 }); } catch {}
});
ipcMain.on('jacquard:badge', (_e, n) => {
  n = Math.max(0, Number(n) || 0);
  try { app.setBadgeCount?.(n); } catch {}
  try { if (process.platform === 'win32' && win && !win.isDestroyed()) win.setOverlayIcon(n ? pointRouge() : null, n ? `${n} en attente` : ''); } catch {}
  try { tray?.setToolTip((n ? `Jacquard · ${n} en attente de toi` : 'Jacquard') + (pcNonRelie ? ' · PC non relié' : '')); } catch {}
});
function moduleExecuteur() {
  for (const f of [path.join(__dirname, 'executeur-pc.cjs'), path.join(ROOT, 'electron', 'executeur-pc.cjs')]) { // livré d'abord (1/12 : la copie du code sur le PC peut être ancienne)
    try { if (fs.existsSync(f)) return require(f); } catch (e) { console.error('[jacquard] exécuteur PC illisible :', f, e.message); }
  }
  return null;
}
let executeur = null;
// Mode jeu (#121) : electron/mode-jeu.cjs (lu comme l'exécuteur, de préférence dans le code Jacquard du PC). Détecté tout
// seul (un autre programme en plein écran) ou réglé dans le menu de l'icône ; l'exécuteur retient alors les travaux
// lourds et ceux qui ouvriraient une fenêtre, et aucune question de l'appli ne surgit.
let modeJeu = null;
function moduleModeJeu() {
  for (const f of [path.join(__dirname, 'mode-jeu.cjs'), path.join(ROOT, 'electron', 'mode-jeu.cjs')]) { // livré d'abord (1/12 : la copie du code sur le PC peut être ancienne)
    try { if (fs.existsSync(f)) return require(f); } catch (e) { console.error('[jacquard] mode jeu illisible :', f, e.message); }
  }
  return null;
}
function demarrerModeJeu() {
  if (modeJeu) return modeJeu;
  const m = moduleModeJeu(); if (!m) return null;
  modeJeu = m.creerModeJeu({ sonder: process.platform === 'win32' ? () => m.sonderWindows() : null, fichier: path.join(app.getPath('userData'), 'mode-jeu.json'),
    propreFenetre: () => !!(win && !win.isDestroyed() && win.isFullScreen() && win.isFocused()) });
  modeJeu.surChangement(a => { console.log(`[jacquard] mode jeu ${a ? 'actif' : 'fini'}`); try { tray?.setToolTip(a ? 'Jacquard · mode jeu (travaux lourds en attente)' : 'Jacquard'); } catch {} });
  modeJeu.demarrer();
  return modeJeu;
}
const jeuEnCours = () => { try { return !!modeJeu?.actif(); } catch { return false; } };
ipcMain.handle('jacquard:mode-jeu', (_e, r) => { const mj = demarrerModeJeu(); if (!mj) return null; if (r) mj.regler(String(r)); return mj.etat(); });
ipcMain.handle('jacquard:pc-associer', (_e, jeton) => { if (!/^[\w-]{30,}$/.test(jeton)) throw new Error('jeton invalide'); fs.writeFileSync(PC_JETON(), jeton, { mode: 0o600 }); demarrerExecuteur(); return true; });
ipcMain.handle('jacquard:pc-etat', () => ({ actif: false, dernier: null, erreur: executeur ? null : 'exécuteur absent', ...(executeur?.etat() || {}), associe: fs.existsSync(PC_JETON()), racine: PC_RACINE, capacites: executeur?.capacites || [] }));
function demarrerExecuteur() {
  if (executeur || !DISTANT || !fs.existsSync(PC_JETON())) return;
  const m = moduleExecuteur(); if (!m) return;
  executeur = m.creerExecuteur({ modeJeu: demarrerModeJeu(), origin: ORIGIN, jetonFichier: PC_JETON(), racine: PC_RACINE, telechargements: app.getPath('downloads'), root: ROOT, node: nodeAbsolu(),journal: path.join(app.getPath('userData'), 'commandes-pc.jsonl') });
  executeur.demarrer();
  console.log('[jacquard] exécuteur PC actif');
}
function noterPC(l) { try { fs.appendFileSync(path.join(app.getPath('userData'), 'commandes-pc.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...l }) + '\n'); } catch {} }
// « PC non relié » (07/12) : plus jamais de PC injoignable en silence. Jeton absent (et association pas refusée exprès)
// 90 s après le démarrage → notification claire + info-bulle de l'icône ; revérifié toutes les 10 min, jamais pendant un jeu.
let pcNonRelie = false;
function surveillerPCNonRelie() {
  if (!DISTANT) return;
  let prevenu = false;
  const verifier = () => {
    const manque = !fs.existsSync(PC_JETON()) && !fs.existsSync(PC_REFUS());
    if (manque !== pcNonRelie) { pcNonRelie = manque; try { tray?.setToolTip(manque ? 'Jacquard · PC non relié' : 'Jacquard'); } catch {} }
    if (!manque) { prevenu = false; return; }
    if (prevenu || jeuEnCours()) return;
    prevenu = true; noterPC({ evenement: 'pc-non-relie' });
    try { if (Notification.isSupported()) { const n = new Notification({ title: 'Jacquard · PC non relié', body: 'Jacquard ne peut pas lancer de commandes sur ce PC (jeton absent). Clique pour le relier (Réglages › PC).', icon: path.join(__dirname, 'icon.png') }); n.on('click', () => { showWindow(); lancerAssociation(); }); n.show(); } } catch {}
  };
  setTimeout(verifier, 90e3).unref?.(); setInterval(verifier, 600e3).unref?.();
}
function arreterExecuteur() { try { executeur?.arreter(); } catch {} }

// Association automatique (30/11) : l'appli déjà connectée s'associe toute seule après UN « Oui » sur ce PC, sans phrase.
// Le jeton est fabriqué ici et ne quitte pas le PC (seule son empreinte part). Code : electron/association-pc.cjs (lu dans
// le dossier du code Jacquard du PC si présent, comme l'exécuteur ; sinon la copie livrée avec l'appli).
const PC_REFUS = () => path.join(app.getPath('userData'), 'pc-association-refusee');
let association = null, associationPosee = false, associationT = null;
function associationPC() {
  if (association || !DISTANT) return association;
  for (const f of [path.join(__dirname, 'association-pc.cjs'), path.join(ROOT, 'electron', 'association-pc.cjs')]) { // livré d'abord (1/12 : la copie du code sur le PC peut être ancienne)
    try { if (fs.existsSync(f)) { association = require(f).creerAssociation({
      origin: ORIGIN, jetonFichier: PC_JETON(), refusFichier: PC_REFUS(), userAgent: session.defaultSession.getUserAgent(),
      cookie: async () => { const c = await session.defaultSession.cookies.get({ url: ORIGIN, name: 'jacquard_session' }).catch(() => []); return c[0] ? `jacquard_session=${c[0].value}` : null; },
      confirmer: confirmerAssociation, apres: demarrerExecuteur,
      journal: l => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'commandes-pc.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...l }) + '\n'); } catch {} },
    }); break; } } catch (e) { console.error('[jacquard] association PC illisible :', f, e.message); }
  }
  return association;
}
// La question, posée sur CE PC. Fenêtre cachée (lancée avec Windows, l’utilisateur joue peut-être) : rien ne surgit, juste
// une notification ; la question vient quand il ouvre Jacquard (clic sur la notification, l'icône ou Ctrl+Alt+J).
async function confirmerAssociation() {
  // Mode jeu : ni notification ni question tant qu'il joue.
  while (jeuEnCours()) await new Promise(ok => setTimeout(ok, 15000));
  if (!win || win.isDestroyed() || !win.isVisible()) {
    try { if (Notification.isSupported()) { const n = new Notification({ title: 'Jacquard', body: 'Allow Jacquard to run commands on this computer? Click to answer (you will be asked for each command).', icon: path.join(__dirname, 'icon.png') }); n.on('click', showWindow); n.show(); } } catch {}
    await new Promise(ok => { const t = setInterval(() => { if (win && !win.isDestroyed() && win.isVisible()) { clearInterval(t); ok(); } }, 1000); });
  }
  const r = await dialog.showMessageBox(win, { type: 'question', title: 'Jacquard', buttons: ['Yes', 'Later', 'No, don’t ask again'], defaultId: 0, cancelId: 1, noLink: true,
    message: 'Allow Jacquard to run commands on this computer?',
    detail: 'You will be asked for each command: you see the exact command and click to allow it. Only in Documents/Projets, with no window. You can unlink this computer in Settings › PC.' });
  return ['oui', 'plus-tard', 'non'][r.response] || 'plus-tard';
}
// Au démarrage, puis à chaque connexion (cookie de session posé) : une seule question par lancement de l'appli.
function lancerAssociation() {
  clearTimeout(associationT);
  associationT = setTimeout(async () => {
    if (associationPosee || !associationPC()) return;
    const r = await association.tenter();
    if (!['non-connecte', 'erreur'].includes(r.etat)) associationPosee = true;
    if (r.etat === 'associe') console.log('[jacquard] PC associé');
    else if (r.etat === 'erreur') console.warn('[jacquard] association du PC :', r.detail);
  }, 4000);
}
ipcMain.handle('jacquard:pc-associer-auto', async (_e, o) => { const a = associationPC(); if (!a) return { etat: 'impossible', detail: 'association indisponible (Jacquard local ?)' }; return a.tenter({ demande: !!o?.demande }); });

// --- fichiers de la conversation = vrais fichiers (30/11) ----------------------------------------------------------
// Glisser une pastille de fichier vers le bureau / l'Explorateur / WhatsApp / Discord (glisser natif) et « Copier le
// fichier » (le fichier lui-même dans le presse-papiers Windows). Le fichier est téléchargé avec la session de l'appli
// (route de lecture seule /api/projects/<id>/telecharger) dans le dossier temporaire du PC (jacquard-fichiers) ; la page ne fournit jamais un
// chemin du PC, seulement (projet, chemin relatif), revalidé par electron/fichier-glisser.cjs. Seule la fenêtre
// principale de Jacquard (son adresse) peut appeler ces commandes.
let glisseur = null, glisseurMod = null;
function fichiersGlisser() {
  if (glisseur) return glisseur;
  for (const f of [path.join(__dirname, 'fichier-glisser.cjs'), path.join(ROOT, 'electron', 'fichier-glisser.cjs')]) { // livré d'abord (1/12 : la copie du code sur le PC peut être ancienne)
    try { if (fs.existsSync(f)) { glisseurMod = require(f); break; } } catch (e) { console.error('[jacquard] fichier-glisser illisible :', f, e.message); }
  }
  if (!glisseurMod) return null;
  glisseur = glisseurMod.creerGlisseur({ dossier: path.join(app.getPath('temp'), 'jacquard-fichiers'), origin: ORIGIN, recuperer: u => session.defaultSession.fetch(u, { credentials: 'include' }) });
  glisseur.purger();
  return glisseur;
}
const depuisJacquard = e => { try { return !!win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && ALLOWED_ORIGINS.has(new URL(e.senderFrame.url).origin); } catch { return false; } };
ipcMain.handle('jacquard:fichier-preparer', async (e, pid, rel) => {
  const g = fichiersGlisser(); if (!g || !depuisJacquard(e)) throw new Error('indisponible');
  await g.preparer(pid, rel); return true;
});
ipcMain.on('jacquard:fichier-glisser', (e, pid, rel) => {
  const g = fichiersGlisser(); if (!g || !depuisJacquard(e)) return;
  const fichier = g.pret(pid, rel); if (!fichier) return; // pas encore téléchargé : la page retombe sur le glisser du navigateur
  try { e.sender.startDrag({ file: fichier, icon: nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 48, height: 48 }) }); } catch (err) { console.warn('[jacquard] glisser impossible :', err.message); }
});
ipcMain.handle('jacquard:fichier-copier', async (e, pid, rel) => {
  const g = fichiersGlisser(); if (!g || !depuisJacquard(e)) throw new Error('indisponible');
  const fichier = await g.preparer(pid, rel);
  const lancer = (exe, args, o) => new Promise(ok => {
    let p; try { p = spawn(exe, args, { ...o, stdio: 'ignore' }); } catch { return ok(-1); }
    const t = setTimeout(() => { try { p.kill(); } catch {} ok(-1); }, 15000);
    p.on('error', () => { clearTimeout(t); ok(-1); }); p.on('exit', c => { clearTimeout(t); ok(c ?? -1); });
  });
  return glisseurMod.copierFichier(fichier, path.join(app.getPath('temp'), 'jacquard-fichiers'), { lancer, secours: f => clipboard.writeBuffer('FileNameW', glisseurMod.bufferFileNameW(f)) });
});

// « Ouvrir dans Chrome » (aperçu PDF) : même fichier temporaire que le glisser, puis Chrome (sinon l'appli par défaut).
let ouvrirChromeMod = null;
function ouvrirChrome() {
  if (ouvrirChromeMod) return ouvrirChromeMod;
  for (const f of [path.join(__dirname, 'ouvrir-chrome.cjs'), path.join(ROOT, 'electron', 'ouvrir-chrome.cjs')]) {
    try { if (fs.existsSync(f)) { ouvrirChromeMod = require(f); break; } } catch (e) { console.error('[jacquard] ouvrir-chrome illisible :', f, e.message); }
  }
  return ouvrirChromeMod;
}
ipcMain.handle('jacquard:fichier-ouvrir-chrome', async (e, pid, rel) => {
  const g = fichiersGlisser(), o = ouvrirChrome(); if (!g || !o || !depuisJacquard(e)) throw new Error('indisponible');
  const fichier = await g.preparer(pid, rel);
  const lancer = (exe, args) => new Promise(ok => {
    let p; try { p = spawn(exe, args, { detached: true, stdio: 'ignore', shell: false }); } catch { return ok(false); }
    p.once('spawn', () => { p.unref(); ok(true); }); p.once('error', () => ok(false));
  });
  return o.ouvrirDansChrome(fichier, { dossier: path.join(app.getPath('temp'), 'jacquard-fichiers'), existe: fs.existsSync, lancer, ouvrirParDefaut: f => shell.openPath(f) });
});

ipcMain.handle('jacquard:coller', e => {
  if (!depuisJacquard(e)) throw new Error('indisponible');
  e.sender.paste(); return true;
});

// Permissions accordées à Jacquard seul : micro, et presse-papiers (lecture pour « Coller », écriture pour « Copier »).
const PERMISSIONS = new Set(['media', 'clipboard-read', 'clipboard-sanitized-write']);

// --- démarrage --------------------------------------------------------------
// PC sans code local et sans adresse connue (08/12) : petite fenêtre qui demande l'adresse du serveur, l'écrit dans
// serveur.json puis relance l'appli (au lieu de quitter sans rien montrer).
function demanderAdresse(erreur = '') {
  const page = e => 'data:text/html;charset=utf-8,' + encodeURIComponent(ADRESSE.pageAdresse(e));
  const w = new BrowserWindow({ width: 540, height: 320, resizable: false, title: 'Adresse du serveur Jacquard', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (!String(url).startsWith('jacquard-adresse:')) return;
    const u = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('u');
    try { ADRESSE.ecrireAdresse(app.getPath('userData'), u); quitting = true; app.relaunch(); app.exit(0); }
    catch (err) { w.loadURL(page(err.message)); }
  });
  w.on('closed', () => { if (!quitting) { quitting = true; app.quit(); } });
  w.loadURL(page(erreur));
  return w;
}

async function main() {
  if (DEMANDER_ADRESSE) { demanderAdresse(); return; }
  demarrerModeJeu();
  // Mise à jour téléchargée mais pas installée (appli coupée sans « Quitter ») : installée maintenant, en silence, puis
  // l'appli relancée comme elle l'était (cachée si lancée avec Windows). Jamais pendant un jeu.
  if (demarrerMajAppli()?.pret()) {
    try { await modeJeu?.sonder(); } catch {}
    const r = await majAppli.appliquer({ moment: 'demarrage', relancer: true, cachee: process.argv.includes('--cache') }).catch(() => ({ ok: false }));
    if (r.ok) { quitting = true; app.quit(); return; }
  }
  // Garde-fou du profil (07/12, electron/profil-pc.cjs) : appli lancée depuis une autre appli (Claude, MSIX) = réglages
  // isolés par Windows → on prévient et on propose de quitter ; jeton PC perdu dans une copie isolée → recopié.
  if (process.platform === 'win32' && app.isPackaged) {
    try {
      const PP = require('./profil-pc.cjs'), lad = process.env.LOCALAPPDATA, ud = app.getPath('userData');
      const paquet = PP.paquetIsolant({ userData: ud, localAppData: lad });
      if (paquet) {
        noterPC({ evenement: 'profil-isole', paquet });
        const r = await dialog.showMessageBox({ type: 'warning', title: 'Jacquard', buttons: ['Quitter', 'Continuer quand même'], defaultId: 0, cancelId: 0, noLink: true,
          message: 'Jacquard a été lancé depuis une autre application',
          detail: `Windows range alors ses réglages à part (dans le dossier de « ${paquet.split('_')[0]} »). Ce PC ne serait plus relié à Jacquard au prochain lancement normal.\n\nFerme Jacquard et relance-le depuis le menu Démarrer ou l'icône du bureau.` });
        if (r.response === 0) { quitting = true; app.quit(); return; }
      } else {
        const r = PP.recupererProfil({ userData: ud, localAppData: lad });
        if (r.recupere) noterPC({ evenement: 'profil-recupere', depuis: r.depuis, fichiers: r.fichiers });
      }
    } catch (e) { console.error('[jacquard] garde-fou du profil :', e.message); }
  }
  demarrerWhisper();
  demarrerExecuteur();
  surveillerPCNonRelie();
  // Démarrage avec Windows activé par défaut (une seule fois ; ensuite, la case du menu décide).
  const marque = path.join(app.getPath('userData'), 'demarrage-auto-propose');
  if (app.isPackaged && !fs.existsSync(marque)) { app.setLoginItemSettings({ openAtLogin: true, args: ['--cache'] }); try { fs.writeFileSync(marque, new Date().toISOString()); } catch {} }
  // Renommage Jacquard → Jacquard (07/12) : l'entrée « Lancer au démarrage » porte le nom de l'appli. Si l'ancienne entrée
  // « Jacquard » était active, on la remplace par celle de Jacquard (même réglage), une seule fois.
  if (app.isPackaged && process.platform === 'win32') try {
    const ancien = app.getLoginItemSettings({ name: 'Jacquard', args: ['--cache'] });
    if (ancien.openAtLogin) { app.setLoginItemSettings({ openAtLogin: true, args: ['--cache'] }); app.setLoginItemSettings({ name: 'Jacquard', openAtLogin: false, args: ['--cache'] }); }
  } catch {}
  // Session par défaut = persistante (dossier de l'appli) : le cookie de Jacquard survit aux redémarrages du PC.
  session.defaultSession.cookies.on('changed', (_e, c, _cause, retire) => { clearTimeout(flushT); flushT = setTimeout(ecrireCookies, 300); if (c?.name === 'jacquard_session' && !retire) lancerAssociation(); });
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    let origin = '';
    try { origin = new URL(details?.requestingUrl || wc.getURL()).origin; } catch {}
    cb(PERMISSIONS.has(permission) && ALLOWED_ORIGINS.has(origin));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) =>
    PERMISSIONS.has(permission) && ALLOWED_ORIGINS.has(origin));

  try {
    await ensureServer();
  } catch (e) {
    console.error('[jacquard]', e.message);
    dialog.showErrorBox('Jacquard could not start', `${e.message}\n\nJacquard folder: ${ROOT}\nSee docs/installation.md (Troubleshooting).`);
    stopServer();
    app.quit();
    return;
  }

  // Lancé avec Windows : reste discret dans la zone de notification.
  if (!process.argv.includes('--cache')) createWindow();

  const icon = nativeImage.createFromPath(path.join(__dirname, 'tray.png')).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('Jacquard');
  const menu = menuTray = () => Menu.buildFromTemplate([
    { label: 'Open Jacquard', click: showWindow },
    { label: 'Restart the server (after an update)', click: () => { if (serverProc) stopServer(); else ensureServer().then(() => win?.webContents.reload()).catch(() => {}); } },
    { type: 'separator' },
    { label: 'Start when I sign in', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: it => { app.setLoginItemSettings({ openAtLogin: it.checked, args: ['--cache'] }); tray.setContextMenu(menu()); } },
    ...(majAppli ? [{ label: 'Mettre à jour l’appli toute seule', type: 'checkbox', checked: majAppli.actif(), click: it => { majAppli.regler(it.checked); tray.setContextMenu(menu()); } },
      ...(majAppli.etat().statut === 'prete' ? [{ label: `Mise à jour ${majAppli.etat().version_dispo} prête (à la prochaine ouverture)`, enabled: false }] : []),
      ...(majAppli.signatureConfiguree() ? [] : [{ label: 'Mise à jour inactive : clé de signature non configurée', enabled: false }])] : []),
    ...(modeJeu ? [{ label: 'Game mode (nothing heavy or visible)', submenu: [['auto', 'Automatic (full-screen game)'], ['toujours', 'Always (I am playing)'], ['jamais', 'Never']].map(([v, l]) => ({ label: l, type: 'radio', checked: modeJeu.reglage() === v, click: () => { modeJeu.regler(v); tray.setContextMenu(menu()); } })) }] : []),
    { type: 'separator' },
    { label: 'Quit', click: quit },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', showWindow);

  majAppli?.demarrer(); // première vérification une minute après le démarrage, puis toutes les 6 h
  lancerAssociation(); // PC pas encore associé : un seul « Oui » (electron/association-pc.cjs)

  if (!globalShortcut.register('Control+Alt+J', toggleWindow)) console.warn('[jacquard] raccourci Ctrl+Alt+J indisponible');
  if (!globalShortcut.register('Control+Alt+D', () => {
    showWindow();
    const send = () => win.webContents.send('jacquard:dictee');
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
  })) console.warn('[jacquard] raccourci Ctrl+Alt+D indisponible');
}

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { void terminauxLocaux.fermerTous(); try { glisseur?.purger(); } catch {} globalShortcut.unregisterAll(); arreterExecuteur(); stopServer(); arreterWhisper(); });
// Reste actif dans la zone de notification quand toutes les fenêtres sont fermées
app.on('window-all-closed', () => {});
