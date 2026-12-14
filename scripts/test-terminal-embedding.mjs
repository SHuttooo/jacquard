import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const { installerTerminalLocal } = require('../electron/terminal-embedding.cjs');
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'electron');
const localeURL = pathToFileURL(join(root, 'terminal-local.html')).href;
let compteur = 0;
class Contenu extends EventEmitter {
  constructor(url) {
    super(); this.id = ++compteur; this.url = url; this.mainFrame = { url, detached: false }; this.detruit = false; this.envois = [];
    this.session = new EventEmitter();
    this.session.setPermissionRequestHandler = f => { this.permission = f; };
    this.session.setPermissionCheckHandler = f => { this.permissionCheck = f; };
    this.session.webRequest = { onBeforeRequest: f => { this.filtrer = f; } };
  }
  isDestroyed() { return this.detruit; }
  getURL() { return this.url; }
  getZoomFactor() { return this.zoom ?? 1; }
  setWindowOpenHandler(f) { this.popup = f; }
  loadFile(f) { this.url = pathToFileURL(f).href; this.mainFrame.url = this.url; return Promise.resolve(); }
  send(...args) { this.envois.push(args); }
  close() { this.detruit = true; this.emit('destroyed'); }
}
const vues = [];
class Vue {
  constructor(options) { this.options = options; this.webContents = new Contenu(''); vues.push(this); }
  setBounds(b) { this.bounds = b; }
  setVisible(v) { this.visible = v; }
}
class Fenetre extends EventEmitter {
  constructor() { super(); this.webContents = new Contenu('https://jacquard.test/'); this.visible = true; this.minimisee = false;
    this.contentView = { addChildView() {}, removeChildView() {} }; }
  isDestroyed() { return false; }
  isVisible() { return this.visible; }
  isMinimized() { return this.minimisee; }
  getContentSize() { return [1000, 800]; }
}
const handlers = new Map(), managers = [];
const ipcMain = { handle: (nom, cb) => handlers.set(nom, cb) };
function manager(options) {
  const sessions = new Map(), selections = new Map(); let numero = 0;
  const snapshot = fil => sessions.get(selections.get(fil)) || null;
  const verifier = (fil,id) => { if (!sessions.has(id) || sessions.get(id).fil !== fil) throw new Error('hors fil'); return sessions.get(id); };
  const m = { options, ferme: 0, saisies: [],
    creer: o => { if (!o.nouveau && snapshot(o.fil)) return snapshot(o.fil); const s = { ...o, id: 'pty-' + managers.length + '-' + ++numero, actif: true, replay: 'prompt' }; sessions.set(s.id, s); selections.set(o.fil,s.id); return s; },
    restaurer: snapshot,
    lister: fil => [...sessions.values()].filter(s=>s.fil===fil).map(({replay,...s})=>({...s,selectionne:selections.get(fil)===s.id})),
    choisir: (fil,id) => { const s=verifier(fil,id); selections.set(fil,id); return s; },
    fermerSession: async (fil,id) => { verifier(fil,id); sessions.delete(id); if(selections.get(fil)===id) { const prochain=[...sessions.values()].find(s=>s.fil===fil); selections.set(fil,prochain?.id); } return snapshot(fil); },
    saisir: (id, texte) => m.saisies.push({ id, texte }),
    redimensionner: (id, cols, rows) => { m.taille = { id, cols, rows }; },
    arreter: async id => { for (const s of sessions.values()) if (s.id === id) s.actif = false; },
    fermer: async () => { m.ferme++; },
  }; managers.push(m); return m;
}
const integration = installerTerminalLocal({ ipcMain, WebContentsView: Vue, origine: 'https://jacquard.test', dossierLocal: root, dossierTravail: 'LOCAL_FIXE', creerGestionnaire: manager, listerProfils: () => [{ id: 'powershell', nom: 'PowerShell', chemin: 'NE_PAS_EXPOSER' }, { id: 'git-bash', nom: 'Git Bash' }] });
const win = new Fenetre(); integration.attacher(win);
const evt = wc => ({ sender: wc, senderFrame: wc.mainFrame });
const appelle = async (c, e, o) => handlers.get('jacquard:terminal-' + c)(e, o);
const publicEvent = evt(win.webContents);
const zone = { fil: 'fil-A', x: 100, y: 80, width: 800, height: 600 };
const refus = (canal, event, args) => assert.rejects(() => appelle(canal, event, args));
await refus('local:afficher', { ...publicEvent, senderFrame: { url: 'https://jacquard.test/' } }, zone);
const autre = new Contenu('https://jacquard.test/');
await refus('local:afficher', evt(autre), zone);
win.webContents.mainFrame.url = 'https://intrus.test/';
await refus('local:afficher', publicEvent, zone); win.webContents.mainFrame.url = win.webContents.url;
await refus('local:afficher', publicEvent, { ...zone, commande: 'injection' });
for (const k of ['x','y','width','height']) for (const valeur of [...(k === 'width' || k === 'height' ? [-1] : []), NaN, Infinity, '0'])
  await refus('local:afficher', publicEvent, { ...zone, [k]: valeur });
// Un panneau qui déborde à gauche ou en haut (défilement) est borné, pas refusé.
for (const k of ['x','y']) {
  const r = await appelle('local:afficher', publicEvent, { ...zone, [k]: -5 });
  assert.equal(typeof r.ok, 'boolean');
}
for (const zoom of [0, -1, NaN, Infinity]) {
  win.webContents.zoom = zoom;
  await refus('local:afficher', publicEvent, zone);
}
const placer = o => appelle('local:afficher', publicEvent, { ...zone, ...o });
for (const zoom of [1, 1.25, 1.5, 1.75, 2]) {
  win.webContents.zoom = zoom;
  for (let d = 1; d <= 20; d++) {
    assert.ok((await placer({ x: 0, y: 40, width: 1000/zoom + d, height: 800/zoom - 40 + d })).ok);
    const y = Math.max(48, 40 * zoom);
    assert.deepEqual(vues.at(-1).bounds, {x: 0, y, width: 1000, height: 800-y}, 'Intersection sûre au zoom ' + zoom + ', débordement ' + d);
  }
  for (const petit of [{ width: 0 }, { height: 0 }, { x: 900/zoom }, { y: 850/zoom }]) {
    assert.deepEqual(await placer(petit), { ok: false, raison: 'trop-petit' }, 'Ouverture ou intersection trop petite');
    assert.equal(vues.at(-1).visible, false);
    assert.ok((await placer({})).ok && vues.at(-1).visible, 'Retour à la taille normale');
  }
}
win.webContents.zoom = 1;
await placer({y: 0, width: 1001});
assert.deepEqual(vues.at(-1).bounds, {x:100,y:48,width:900,height:552});
await appelle('local:afficher', publicEvent, zone);
assert.equal(managers.length, 0, 'placer ne lance aucun shell');
win.webContents.zoom = 1.25;
await appelle('local:afficher', publicEvent, { fil:'fil-A',x:10.4,y:40,width:600.4,height:400.4 });
assert.deepEqual(vues.at(-1).bounds,{x:13,y:50,width:751,height:501});
await placer({x:0,y:37.5,width:600,height:400});
assert.equal(vues.at(-1).bounds.y,48);
win.webContents.zoom = 0.8;
await appelle('local:afficher', publicEvent, { fil:'fil-A',x:10.5,y:62.5,width:1000.4,height:600.4 });
assert.deepEqual(vues.at(-1).bounds,{x:8,y:50,width:801,height:480});
await placer({x:0,y:50,width:1000,height:400});
assert.equal(vues.at(-1).bounds.y,48);
await appelle('local:afficher',publicEvent,{fil:'fil-A',x:0,y:62.5,width:1250.4,height:937.5});
assert.deepEqual(vues.at(-1).bounds,{x:0,y:50,width:1000,height:750});
await placer({x:0,y:62.5,width:1251,height:937.5});
assert.deepEqual(vues.at(-1).bounds,{x:0,y:50,width:1000,height:750});
win.webContents.zoom = 1;
await appelle('local:afficher',publicEvent,zone);

const vue = vues.at(-1), wc = vue.webContents, localEvent = evt(wc);
await appelle('local:afficher', publicEvent, {...zone,theme:'clair'});
assert.equal(await appelle('prive:theme', localEvent),'clair');
await refus('local:afficher', publicEvent, {...zone,theme:'palette-inconnue'});
await appelle('local:afficher', publicEvent, zone);
assert.equal(await appelle('prive:theme', localEvent),'graphite');

wc.emit('did-finish-load');
const preferences = vue.options.webPreferences;
assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true); assert.equal(preferences.nodeIntegration, false);
assert.equal(preferences.preload, join(root, 'terminal-preload.cjs'));
assert.equal(wc.popup({ url: 'https://intrus.test' }).action, 'deny');
let permis; wc.permission(null, 'media', v => { permis = v; }); assert.equal(permis, false); assert.equal(wc.permissionCheck(), false);
const requete = url => { let r; wc.filtrer({ url }, v => { r = v; }); return r; };
assert.equal(requete(localeURL).cancel, false);
assert.equal(requete(pathToFileURL(join(root, '../node_modules/@xterm/xterm/lib/xterm.js')).href).cancel, false);
assert.equal(requete('https://jacquard.test/terminal-local.js').cancel, true);
assert.equal(requete(pathToFileURL(join(root, 'main.cjs')).href).cancel, true);
assert.equal(wc.permissionCheck(wc, 'clipboard-read', null, { isMainFrame: true }), true);
assert.equal(wc.permissionCheck(wc, 'clipboard-read', null, { isMainFrame: false }), false);
assert.equal(wc.permissionCheck(autre, 'clipboard-read'), false);
for (const canal of ['ouvrir', 'restaurer', 'saisir', 'redimensionner', 'arreter', 'lister', 'choisir', 'fermer-session', 'profils']) await refus('prive:' + canal, publicEvent, { cols: 80, rows: 24 });
await refus('prive:ouvrir', { ...localEvent, senderFrame: { url: localeURL } }, { cols: 80, rows: 24 });
await refus('prive:ouvrir', localEvent, { cols: 80, rows: 24, dossier: 'DISTANT' });
const s = await appelle('prive:ouvrir', localEvent, { cols: 80, rows: 24 });
assert.equal(s.fil, 'fil-A'); assert.equal(managers[0].options.dossier, 'LOCAL_FIXE');
await appelle('prive:saisir', localEvent, { id: s.id, texte: 'entrée locale\r' });
assert.deepEqual(managers[0].saisies, [{ id: s.id, texte: 'entrée locale\r' }]);
await refus('prive:saisir', localEvent, { id: s.id, texte: 'x'.repeat(65537) });
await appelle('prive:redimensionner', localEvent, { id: s.id, cols: 100, rows: 30 });
assert.equal(managers[0].taille.cols, 100);
assert.deepEqual(await appelle('prive:profils', localEvent), [{ id:'powershell',nom:'PowerShell' },{ id:'git-bash',nom:'Git Bash' }]);
await refus('prive:ouvrir', localEvent, { cols:80,rows:24, profil:'C:/arbitraire.exe' });
await refus('prive:ouvrir', localEvent, { cols:80,rows:24, nouveau:'oui' });
const onglet2 = await appelle('prive:ouvrir', localEvent, { cols:80,rows:24,nouveau:true,profil:'git-bash' });
assert.notEqual(onglet2.id,s.id); assert.equal(onglet2.profil,'git-bash');
assert.equal((await appelle('prive:ouvrir',localEvent,{cols:80,rows:24})).id,onglet2.id);
assert.equal((await appelle('prive:lister',localEvent)).length,2);
assert.ok((await appelle('prive:lister',localEvent)).every(t=>!('replay' in t)));
managers[0].options.onSortie(s.id,'onglet non sélectionné',10);
assert.equal(wc.envois.at(-1)[1].id,s.id);
assert.equal((await appelle('prive:choisir',localEvent,{id:s.id})).id,s.id);
await appelle('prive:saisir',localEvent,{id:onglet2.id,texte:'saisie second onglet'});
assert.equal(managers[0].saisies.at(-1).id,onglet2.id);
await appelle('prive:arreter',localEvent,{id:onglet2.id});
assert.equal((await appelle('prive:lister',localEvent)).find(t=>t.id===onglet2.id).actif,false);
assert.equal((await appelle('prive:fermer-session',localEvent,{id:onglet2.id})).id,s.id);
assert.equal((await appelle('prive:lister',localEvent)).length,1);
assert.equal(managers[0].restaurer('fil-A').actif,true);

managers[0].options.onSortie(s.id, 'ANSI', 1); assert.deepEqual(wc.envois.at(-1), ['jacquard:terminal-prive:sortie', { id: s.id, texte: 'ANSI', sequence: 1 }]);
const contextes = wc.envois.filter(([c]) => c.endsWith(':contexte')).length;
await appelle('local:afficher', publicEvent, { ...zone, width: 790 });
assert.equal(wc.envois.filter(([c]) => c.endsWith(':contexte')).length, contextes);
await appelle('local:masquer', publicEvent); assert.equal(managers[0].ferme, 0);
assert.equal(wc.permissionCheck(wc, 'clipboard-read'), false);
managers[0].options.onSortie(s.id, 'sortie pendant masque', 2);
assert.deepEqual(wc.envois.at(-1), ['jacquard:terminal-prive:sortie', { id: s.id, texte: 'sortie pendant masque', sequence: 2 }]);
await refus('prive:saisir', localEvent, { id: s.id, texte: 'invisible' });
await appelle('local:afficher', publicEvent, { ...zone, fil: 'fil-B' });
await refus('prive:saisir', localEvent, { id: s.id, texte: 'autre fil' });
for (const canal of ['choisir','fermer-session']) await refus('prive:'+canal,localEvent,{id:s.id});
const avantSortie = wc.envois.length; managers[0].options.onSortie(s.id,'hors fil',99); assert.equal(wc.envois.length,avantSortie);
assert.equal(await appelle('prive:restaurer', localEvent), null);
const second = new Fenetre(); integration.attacher(second); await appelle('local:afficher', evt(second.webContents), zone);
const secondWc = vues.at(-1).webContents; secondWc.emit('did-finish-load');
await refus('prive:saisir', evt(secondWc), { id: s.id, texte: 'autre fenêtre' });
await appelle('local:afficher', publicEvent, zone);
assert.equal((await appelle('prive:restaurer', localEvent)).id, s.id);
await appelle('prive:arreter', localEvent, { id: s.id }); assert.equal((await appelle('prive:restaurer', localEvent)).actif, false);
let bloque = false; wc.emit('will-navigate', { preventDefault() { bloque = true; } }, 'https://intrus.test/');
await Promise.resolve(); await Promise.resolve(); assert.equal(bloque, true); assert.equal(wc.isDestroyed(), true); assert.equal(managers[0].ferme, 1);
await refus('prive:restaurer', localEvent);
await appelle('local:afficher', evt(second.webContents), { ...zone, fil: 'fermeture' });
const s2 = await appelle('prive:ouvrir', evt(secondWc), { cols: 80, rows: 24 }); assert.ok(s2);
second.webContents.emit('did-start-navigation', { url: 'https://intrus.test', isSameDocument: false, isMainFrame: true });
await Promise.resolve(); await Promise.resolve(); assert.equal(managers[1].ferme, 1);
await integration.fermerTous();
// Les ponts publics ne publient aucun accès PTY et le preload privé ne donne aucun ipcRenderer brut.
function pont(fichier) {
  const exposes = {};
  vm.runInNewContext(readFileSync(join(root, fichier), 'utf8'), { require: () => ({ contextBridge: { exposeInMainWorld: (k,v) => { exposes[k] = v; } }, ipcRenderer: { invoke() {}, on() {}, removeListener() {} } }), process: { versions: { electron: 'test' } } });
  return exposes;
}
assert.deepEqual(Object.keys(pont('preload.cjs').jacquardDesktop.terminalLocal).sort(), ['afficher', 'masquer']);
assert.equal(pont('preload.cjs').terminalPrive, undefined);
assert.equal(pont('terminal-preload.cjs').terminalPrive.ipcRenderer, undefined);
console.log('Embedding terminal isolé : émetteurs, frames, origine, fenêtres, fils, ponts, ressources, placement, navigation et fermeture vérifiés sans Electron.');
