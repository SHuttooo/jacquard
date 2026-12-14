// Banc Electron autonome : jamais electron/main.cjs, aucun serveur Jacquard ni compte personnel.
const { app, BrowserWindow, WebContentsView, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { installerTerminalLocal } = require('../electron/terminal-embedding.cjs');
const { creerGestionnaire } = require('../electron/shell-pty.cjs');
const dir = mkdtempSync(path.join(tmpdir(), 'jacquard-electron-terminal-'));
app.setPath('userData', path.join(dir, 'profil'));
app.disableHardwareAcceleration();
// Le banc est transparent : conserver les frames sans révéler de fenêtre à l'utilisateur.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const resultats = [], verifier = (nom, valeur) => { assert.ok(valeur, nom); resultats.push(nom); };
let win, integration, http, manager, controle;
const rapport = process.env.JACQUARD_TERMINAL_RAPPORT;
async function attendre(f, nom, delai = 20000) {
  const fin = Date.now() + delai;
  while (Date.now() < fin) { const r = await f(); if (r) return r; await new Promise(r => setTimeout(r, 80)); }
  throw new Error('Délai : ' + nom);
}
async function finir(code, erreur) {
  if (controle) return; controle = true;
  try { await integration?.fermerTous(); } catch {}
  try { win?.destroy(); } catch {}
  http?.close();
  const rapportFinal = { ok: !code, electron: process.versions.electron, controles: resultats, ...(erreur ? { erreur: String(erreur.stack || erreur) } : {}) };
  if (rapport) writeFileSync(rapport, JSON.stringify(rapportFinal, null, 2));
  console.log(JSON.stringify(rapportFinal));
  // Chromium peut garder ses fichiers de profil ouverts jusqu'à la sortie : suppression au mieux.
  try { if (path.dirname(path.resolve(dir)) !== path.resolve(tmpdir()) || !path.basename(dir).startsWith('jacquard-electron-terminal-')) throw new Error('Dossier du banc invalide'); rmSync(dir, { recursive: true, force: true }); } catch {}
  app.exit(code);
}
app.whenReady().then(async () => {
  const garde = setTimeout(() => { void finir(1, new Error('Délai global du banc')); }, 60000); garde.unref();
  http = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><meta charset="utf-8"><title>Banc renderer distant</title><p>Banc synthétique</p>'); });
  http.listen(0, '127.0.0.1'); await once(http, 'listening');
  const origine = 'http://127.0.0.1:' + http.address().port;
  integration = installerTerminalLocal({ ipcMain, WebContentsView: function VueBanc(options) { return new WebContentsView({ ...options, webPreferences: { ...options.webPreferences, backgroundThrottling: false } }); }, origine,
    dossierTravail: dir, creerGestionnaire: options => (manager = creerGestionnaire(options)) });
  // Fenêtre transparente, sans icône ni focus : le banc valide quand même une vue native visible.
  win = new BrowserWindow({ show: false, opacity: 0, skipTaskbar: true, focusable: false, width: 1100, height: 800,
    webPreferences: { preload: path.join(__dirname, '../electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const state = integration.attacher(win);
  await win.loadURL(origine); win.showInactive();
  const distant = script => win.webContents.executeJavaScript(script);
  const zone = { fil: 'banc-fil-a', x: 100, y: 80, width: 850, height: 600 };
  await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify(zone) + ')');
  await attendre(() => state.pret, 'renderer local prêt');
  const local = script => state.vue.webContents.executeJavaScript(script);
  verifier('distant ne peut pas accéder au pont privé ni à require', await distant('typeof window.terminalPrive === "undefined" && typeof require === "undefined" && Object.keys(window.jacquardDesktop.terminalLocal).sort().join(",") === "afficher,masquer"'));
  verifier('afficher ne crée aucun PTY', !manager);
  verifier('vrai xterm et bouton local chargés', await local('typeof Terminal === "function" && !!document.getElementById("shell-onglets") && !!document.getElementById("shell-ouvrir")'));
  verifier('profil du child distinct de celui du parent', state.vue.webContents.session !== win.webContents.session);
  const profils = await local('window.terminalPrive.profils()');
  verifier('profils locaux détectés sans chemin libre', profils.some(p => p.id === 'git-bash') && profils.every(p => Object.keys(p).sort().join(',') === 'id,nom'));
  await attendre(() => local('!!document.querySelector("#shell-profils option[value=git-bash]") && !document.getElementById("shell-ouvrir").disabled'), 'menu profils prêt');
  await local('document.getElementById("shell-profils").value="git-bash";document.getElementById("shell-ouvrir").click()');
  const session = await attendre(() => manager?.restaurer('banc-fil-a'), 'premier shell par bouton +');
  await attendre(() => local('document.getElementById("shell-arreter").disabled === false'), 'adoption du PTY dans xterm');
  verifier('PTY Git Bash explicite créé depuis le renderer packagé', session.actif && session.profil === 'git-bash');
  await local('window.terminalPrive.saisir(' + JSON.stringify({ id: session.id, texte: "printf '\\033[32mJACQUARD_PTY_OK\\033[0m\\n'\r" }) + ')');
  await attendre(() => manager.restaurer('banc-fil-a').replay.includes('\x1b[32mJACQUARD_PTY_OK'), 'sortie ANSI du vrai PTY');
  for (const theme of ['clair','graphite']) {
    await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify({...zone,theme}) + ')');
    await attendre(() => local('document.documentElement.dataset.theme === ' + JSON.stringify(theme)), 'palette locale ' + theme);
  }
  verifier('changement de palette à chaud conserve le PTY', manager.restaurer('banc-fil-a').id === session.id);
  verifier('sortie ANSI et replay réels', true);
  await attendre(() => local(`(() => {
    const e = document.querySelector('.xterm-screen');
    const canvas = e.querySelector('canvas');
    if (!canvas) return e.textContent.includes('JACQUARD_PTY_OK');
    const c = canvas.getContext('2d'); if (!c || !canvas.width || !canvas.height) return false;
    const d = c.getImageData(0,0,canvas.width,canvas.height).data;
    for (let i=4;i<d.length;i+=4) if (d[i]!==d[0] || d[i+1]!==d[1] || d[i+2]!==d[2]) return true;
    return false;
  })()`), 'rendu xterm réel').catch(async e => { const diagnostic = await local(`JSON.stringify({visible:document.visibilityState,etat:document.getElementById('shell-etat').textContent,canvas:[...document.querySelectorAll('canvas')].map(e=>[e.width,e.height]),ecran:document.querySelector('.xterm-screen').getBoundingClientRect().toJSON()})`); throw new Error(e.message + ' ' + diagnostic); });
  verifier('xterm rend la sortie du PTY', true);
  await local('document.getElementById("shell-ouvrir").click()');
  await attendre(() => manager.lister('banc-fil-a').length === 2, 'second shell par bouton +');
  const deuxieme = manager.restaurer('banc-fil-a');
  verifier('deux vrais onglets par le bouton + dans le même fil', deuxieme.id !== session.id && (await local('window.terminalPrive.lister()')).length === 2);
  await attendre(() => local('document.getElementById("shell-arreter").disabled === false'), 'adoption du second PTY');
  await local('window.terminalPrive.saisir(' + JSON.stringify({id:deuxieme.id,texte:"printf 'ONGLET_DEUX_OK\\n'\r"}) + ')');
  await attendre(async () => (await local('window.terminalPrive.restaurer()')).replay.includes('ONGLET_DEUX_OK'), 'sortie second PTY');
  await local('window.terminalPrive.saisir(' + JSON.stringify({id:session.id,texte:"printf 'ARRIERE_PLAN_UN_OK\\n'\r"}) + ')');
  await local('document.querySelector(' + JSON.stringify('[data-shell-id="' + session.id + '"]') + ').click()');
  await attendre(() => manager.restaurer('banc-fil-a').id === session.id, 'choisir premier par bouton onglet');
  await attendre(() => manager.restaurer('banc-fil-a').replay.includes('ARRIERE_PLAN_UN_OK'), 'sortie arrière-plan premier PTY');
  const premier = await local('window.terminalPrive.restaurer()');
  verifier('choisir restaure le premier sans mélange de sorties', premier.replay.includes('ARRIERE_PLAN_UN_OK') && !premier.replay.includes('ONGLET_DEUX_OK'));
  await local('document.querySelector(' + JSON.stringify('[data-shell-id="' + session.id + '"]') + ').dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await local('document.querySelector(".shell-nom").value="Build local";document.querySelector(".shell-nom").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true}))');
  await attendre(() => local('document.querySelector(' + JSON.stringify('[data-shell-id="' + session.id + '"]') + ').textContent === "Build local"'), 'renommer onglet local');
  verifier('renommage inline local du terminal', true);
  await local('document.querySelector(' + JSON.stringify('[data-shell-id="' + deuxieme.id + '"]') + ').click()');
  await attendre(() => manager.restaurer('banc-fil-a').id === deuxieme.id, 'sélection second avant arrêt');
  await attendre(() => local('document.getElementById("shell-arreter").disabled === false'), 'arrêt disponible');
  await local('document.getElementById("shell-arreter").click()');
  await attendre(() => !manager.restaurer('banc-fil-a').actif, 'arrêt second par carré');
  verifier('arrêt carré conserve scrollback et premier actif', (await local('window.terminalPrive.restaurer()')).replay.includes('ONGLET_DEUX_OK') && manager.lister('banc-fil-a').find(t=>t.id===session.id).actif);
  await attendre(() => local('document.getElementById("shell-ouvrir").disabled === false'), 'fin opération arrêt');
  await local('document.querySelector(' + JSON.stringify('[data-shell-id="' + session.id + '"]') + ').click()');
  await attendre(() => manager.restaurer('banc-fil-a').id === session.id, 'retour premier après arrêt');
  await attendre(() => local('document.getElementById("shell-ouvrir").disabled === false'), 'fin opération choisir avant fermeture');

  await local('document.querySelector(' + JSON.stringify('[data-shell-fermer="' + deuxieme.id + '"]') + ').click()');
  await attendre(() => manager.lister('banc-fil-a').length === 1, 'fermeture par bouton de l’onglet');
  const restant = await local('window.terminalPrive.restaurer()');
  verifier('fermer le second par son bouton préserve le premier actif', restant.id === session.id && restant.actif && (await local('window.terminalPrive.lister()')).length === 1);
  for (const zoom of [1,1.25,1.5,1.75,2,0.8]) {
    win.webContents.setZoomFactor(zoom);
    const afficher = rect => distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify({...zone,...rect}) + ')');
    const [w,h] = win.getContentSize();
    const petit = await afficher({width:0});
    verifier('ouverture à largeur nulle ' + zoom, petit.raison === 'trop-petit' && !state.vue.getVisible());
    for (let d=1; d<=20; d++) {
      await afficher({x:0,y:40,width:w/zoom+d,height:h/zoom-40+d});
      const r = state.vue.getBounds();
      verifier('vue bornée ' + zoom + ' +' + d, state.vue.getVisible() && r.x >= 0 && r.y >= 48 && r.x+r.width <= w && r.y+r.height <= h);
    }
    await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify({fil:'banc-fil-a',x:100/zoom,y:80/zoom,width:850/zoom,height:600/zoom}) + ')');
    const b = state.vue.getBounds();
    verifier('placement CSS vers DIP au zoom ' + zoom, b.x === 100 && b.y === 80 && b.width === 850 && b.height === 600);
  }
  win.webContents.setZoomFactor(1);
  await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify(zone) + ')');

  await distant('window.postMessage({type:"stdin",id:' + JSON.stringify(session.id) + ',texte:"printf DISTANT_INTERDIT\\r"},"*")');
  await new Promise(r => setTimeout(r, 120));
  verifier('postMessage distant n’écrit pas dans le PTY', !manager.restaurer('banc-fil-a').replay.includes('DISTANT_INTERDIT'));
  await distant('window.jacquardDesktop.terminalLocal.masquer()');
  verifier('masquer conserve la session', manager.restaurer('banc-fil-a').actif);
  await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify({ ...zone, fil: 'banc-fil-b' }) + ')');
  const horsFil = await local('window.terminalPrive.saisir(' + JSON.stringify({ id: session.id, texte: 'INTERDIT\r' }) + ').then(()=>false,()=>true)');
  verifier('fil différent refuse l’ancienne session', horsFil);
  await distant('window.jacquardDesktop.terminalLocal.afficher(' + JSON.stringify(zone) + ')');
  verifier('restauration du fil conserve l’identité PTY', (await local('window.terminalPrive.restaurer()')).id === session.id);
  await win.loadURL(origine + '/nouveau-document');
  await attendre(() => !manager.restaurer('banc-fil-a'), 'arrêt PTY après navigation');
  verifier('navigation document ferme le PTY', true);
  await finir(0);
}).catch(e => finir(1, e));
