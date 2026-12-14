// La page distante place une vue ; seule la page locale empaquetée possède les commandes du PTY.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const PREFIXE = 'jacquard:terminal-';
const REFUS = () => { throw new Error('Émetteur terminal refusé'); };
const objet = v => v && typeof v === 'object' && !Array.isArray(v);
function cles(v, attendues) { if (!objet(v) || Object.keys(v).some(k => !attendues.includes(k))) throw new Error('Paramètres terminal refusés'); }
function dimensions(v) {
  cles(v, ['cols', 'rows']);
  if (!Number.isInteger(v.cols) || v.cols < 2 || v.cols > 500 || !Number.isInteger(v.rows) || v.rows < 1 || v.rows > 300) throw new Error('Dimensions terminal invalides');
  return { cols: v.cols, rows: v.rows };
}
function installerTerminalLocal({ ipcMain, WebContentsView, origine, dossierLocal = __dirname,
  dossierTravail, listerProfils = () => require('./shell-pty.cjs').profilsDisponibles(), creerGestionnaire = o => require('./shell-pty.cjs').creerGestionnaire(o) }) {
  const fenetres = new Set();
  const profils = () => listerProfils().filter(p => p && typeof p.id === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(p.id))
    .map(p => ({ id: p.id, nom: String(p.nom || p.id).slice(0, 80) }));
  const page = path.join(dossierLocal, 'terminal-local.html');
  const urlLocale = pathToFileURL(page).href;
  const autorisees = new Set(['terminal-local.html', 'terminal-local.js', 'terminal-local.css',
    '../node_modules/@xterm/xterm/lib/xterm.js', '../node_modules/@xterm/xterm/css/xterm.css',
    '../node_modules/@xterm/addon-fit/lib/addon-fit.js'].map(f => pathToFileURL(path.join(dossierLocal, f)).href));
  function principale(e, wc) { return e.sender === wc && !wc.isDestroyed() && e.senderFrame === wc.mainFrame && !e.senderFrame.detached; }
  function distante(e) {
    const s = [...fenetres].find(s => principale(e, s.win.webContents));
    if (!s || s.win.isDestroyed()) return REFUS();
    try { if (new URL(e.senderFrame.url).origin !== origine) return REFUS(); } catch { return REFUS(); }
    return s;
  }
  function locale(e) {
    const s = [...fenetres].find(s => s.vue && principale(e, s.vue.webContents));
    if (!s || !s.visible || !s.fil || s.win.isDestroyed() || !s.win.isVisible() || s.win.isMinimized() || e.senderFrame.url !== urlLocale) return REFUS();
    // La page principale doit elle aussi être toujours à l'origine attendue.
    try { if (new URL(s.win.webContents.getURL()).origin !== origine) return REFUS(); } catch { return REFUS(); }
    return s;
  }
  function envoyer(s, nom, corps) {
    if (s.vue && !s.vue.webContents.isDestroyed() && s.pret && (s.visible || nom === 'sortie' || nom === 'fin')) s.vue.webContents.send(PREFIXE + 'prive:' + nom, corps);
  }
  function masquer(s) { s.visible = false; if (s.vue) s.vue.setVisible(false); }
  function reinitialiser(s) {
    masquer(s); s.fil = null; s.pret = false;
    const vue = s.vue, gestionnaire = s.gestionnaire;
    s.vue = null; s.gestionnaire = null;
    if (vue) { try { s.win.contentView.removeChildView(vue); } catch {} try { if (!vue.webContents.isDestroyed()) vue.webContents.close({ waitForBeforeUnload: false }); } catch {} }
    const precedente = s.fermeture;
    s.fermeture = Promise.all([precedente, Promise.resolve().then(() => gestionnaire?.fermer())]).then(() => undefined);
    // Les événements de fermeture ne doivent pas produire de rejet non traité. ouvrir() conserve le refus si l'arrêt échoue.
    s.fermeture.catch(() => {});
    return s.fermeture;
  }
  function gestion(s) {
    if (!s.gestionnaire) s.gestionnaire = creerGestionnaire({ dossier: dossierTravail,
      onSortie(id, texte, sequence) { if (s.gestionnaire?.lister(s.fil).some(t => t.id === id)) envoyer(s, 'sortie', { id, texte, sequence }); },
      onFin(id, fin) { if (s.gestionnaire?.lister(s.fil).some(t => t.id === id)) envoyer(s, 'fin', { ...fin, id }); } });
    return s.gestionnaire;
  }
  function sessionDe(s, id) {
    if (typeof id !== 'string' || !s.gestionnaire || !s.gestionnaire.lister(s.fil).some(t => t.id === id)) throw new Error('Session hors du fil courant');
    return s.gestionnaire;
  }
  function creerVue(s) {
    const vue = s.vue = new WebContentsView({ webPreferences: {
      preload: path.join(dossierLocal, 'terminal-preload.cjs'), partition: 'terminal-local-' + randomUUID(),
      sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false,
      webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, plugins: false,
      spellcheck: false, devTools: false, safeDialogs: true,
    } });
    vue.setVisible(false);
    const wc = vue.webContents;
    const pressePapiersLocal = (source, permission, details = {}) => source === wc && wc.getURL() === urlLocale
      && s.visible && s.win.isVisible() && !s.win.isMinimized() && details.isMainFrame !== false
      && ['clipboard-read', 'clipboard-sanitized-write'].includes(permission);
    wc.session.setPermissionRequestHandler((source, permission, cb, details) => cb(pressePapiersLocal(source, permission, details)));
    wc.session.setPermissionCheckHandler((source, permission, _origin, details) => pressePapiersLocal(source, permission, details));
    wc.session.on('will-download', e => e.preventDefault());
    wc.session.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !autorisees.has(details.url) }));
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const navigationInterdite = e => { e.preventDefault(); void reinitialiser(s); };
    wc.on('will-navigate', navigationInterdite);
    wc.on('will-frame-navigate', navigationInterdite);
    wc.on('will-redirect', navigationInterdite);
    wc.on('will-attach-webview', navigationInterdite);
    wc.on('render-process-gone', () => { if (s.vue === vue) void reinitialiser(s); });
    wc.on('destroyed', () => { if (s.vue === vue) void reinitialiser(s); });
    wc.on('did-finish-load', () => {
      if (s.vue !== vue || wc.getURL() !== urlLocale) { void reinitialiser(s); return; }
      s.pret = true; envoyer(s, 'contexte', { fil: s.fil });
    });
    // Même une navigation programmée (qui ne déclenche pas will-navigate) perd ses droits.
    wc.on('did-start-navigation', (details, url, inPlace) => {
      if ((details.url ?? url) !== urlLocale || (details.isSameDocument ?? inPlace)) void reinitialiser(s);
    });
    s.win.contentView.addChildView(vue);
    wc.loadFile(page).catch(() => { if (s.vue === vue) void reinitialiser(s); });
    return vue;
  }
  ipcMain.handle(PREFIXE + 'local:afficher', (e, o) => {
    const s = distante(e);
    cles(o, ['fil', 'x', 'y', 'width', 'height', 'theme']);
    const theme = o.theme ?? 'graphite';
    if (!['graphite', 'clair'].includes(theme)) throw new Error('Palette terminal inconnue');
    if (typeof o.fil !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(o.fil)) throw new Error('Fil terminal invalide');
    const [largeur, hauteur] = s.win.getContentSize();
    // getBoundingClientRect donne des CSS px ; la vue native attend des DIP. Convertir les deux
    // coins évite d'additionner deux arrondis incompatibles quand le zoom n'est pas 100 %.
    const zoom = s.win.webContents.getZoomFactor();
    if (!Number.isFinite(zoom) || zoom <= 0 || !['x','y','width','height'].every(k => Number.isFinite(o[k])) || o.width < 0 || o.height < 0) throw new Error('Placement terminal invalide');
    const coins = { gauche: o.x * zoom, haut: o.y * zoom, droite: (o.x + o.width) * zoom, bas: (o.y + o.height) * zoom };
    // Intersection en DIP entières, hors des 48 DIP réservées aux contrôles système.
    const x = Math.max(0, Math.round(coins.gauche)), y = Math.max(48, Math.round(coins.haut));
    const width = Math.min(largeur, Math.round(coins.droite)) - x;
    const height = Math.min(hauteur, Math.round(coins.bas)) - y;
    if (width < 240 || height < 120) {
      masquer(s);
      return { ok: false, raison: 'trop-petit' };
    }
    const change = s.fil !== o.fil;
    s.fil = o.fil;
    const vue = s.vue || creerVue(s);
    vue.setBounds({ x, y, width, height });
    s.visible = true; vue.setVisible(true);
    if (s.theme !== theme) { s.theme = theme; envoyer(s, 'theme', theme); }
    if (change) envoyer(s, 'contexte', { fil: s.fil });
    return { ok: true, fil: s.fil };
  });
  ipcMain.handle(PREFIXE + 'local:masquer', e => { masquer(distante(e)); return { ok: true }; });
  ipcMain.handle(PREFIXE + 'prive:theme', e => locale(e).theme ?? 'graphite');
  ipcMain.handle(PREFIXE + 'prive:restaurer', e => { const s = locale(e); return s.gestionnaire?.restaurer(s.fil) || null; });
  ipcMain.handle(PREFIXE + 'prive:ouvrir', async (e, o) => {
    const s = locale(e), fil = s.fil;
    cles(o, ['cols', 'rows', 'nouveau', 'profil']);
    if (o.nouveau !== undefined && typeof o.nouveau !== 'boolean') throw new Error('nouveau doit être un booléen');
    if (o.profil !== undefined && (typeof o.profil !== 'string' || !profils().some(p => p.id === o.profil))) throw new Error('Profil terminal indisponible');
    const taille = dimensions({ cols: o.cols, rows: o.rows });
    await s.fermeture;
    if (locale(e) !== s || s.fil !== fil) return REFUS();
    return gestion(s).creer({ fil, ...taille, nouveau: o.nouveau === true, ...(o.profil === undefined ? {} : { profil: o.profil }) });
  });
  ipcMain.handle(PREFIXE + 'prive:profils', e => { locale(e); return profils(); });
  ipcMain.handle(PREFIXE + 'prive:lister', e => { const s = locale(e); return s.gestionnaire?.lister(s.fil) || []; });
  ipcMain.handle(PREFIXE + 'prive:choisir', (e, o) => {
    const s = locale(e); cles(o, ['id']); return sessionDe(s, o.id).choisir(s.fil, o.id);
  });
  ipcMain.handle(PREFIXE + 'prive:fermer-session', async (e, o) => {
    const s = locale(e), fil = s.fil; cles(o, ['id']);
    const resultat = await sessionDe(s, o.id).fermerSession(fil, o.id);
    if (locale(e) !== s || s.fil !== fil) return REFUS();
    return resultat;
  });
  ipcMain.handle(PREFIXE + 'prive:saisir', (e, o) => {
    const s = locale(e); cles(o, ['id', 'texte']);
    if (typeof o.texte !== 'string' || o.texte.length > 65536) throw new Error('Saisie terminal invalide');
    sessionDe(s, o.id).saisir(o.id, o.texte); return { ok: true };
  });
  ipcMain.handle(PREFIXE + 'prive:redimensionner', (e, o) => {
    const s = locale(e); cles(o, ['id', 'cols', 'rows']);
    const taille = dimensions({ cols: o.cols, rows: o.rows });
    sessionDe(s, o.id).redimensionner(o.id, taille.cols, taille.rows); return { ok: true };
  });
  ipcMain.handle(PREFIXE + 'prive:arreter', async (e, o) => {
    const s = locale(e), fil = s.fil; cles(o, ['id']);
    const gestionnaire = sessionDe(s, o.id);
    await gestionnaire.arreter(o.id);
    if (locale(e) !== s || s.fil !== fil) return REFUS();
    return gestionnaire.restaurer(fil);
  });
  function attacher(win) {
    const s = { win, vue: null, fil: null, visible: false, pret: false, gestionnaire: null, fermeture: Promise.resolve() };
    fenetres.add(s);
    win.on('close', () => { void reinitialiser(s); });
    win.on('closed', () => { fenetres.delete(s); void reinitialiser(s); });
    win.on('resize', () => masquer(s));
    win.on('hide', () => masquer(s));
    win.webContents.on('will-navigate', () => { void reinitialiser(s); });
    win.webContents.on('will-redirect', () => { void reinitialiser(s); });
    win.webContents.on('did-start-navigation', (details, _url, inPlace, main) => { if ((details.isMainFrame ?? main) !== false && !(details.isSameDocument ?? inPlace)) void reinitialiser(s); });
    win.webContents.on('render-process-gone', () => { void reinitialiser(s); });
    win.webContents.on('destroyed', () => { void reinitialiser(s); });
    return s;
  }
  return { attacher, fermerTous: () => Promise.all([...fenetres].map(reinitialiser)) };
}
module.exports = { installerTerminalLocal };
