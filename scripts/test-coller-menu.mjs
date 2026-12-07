// « Coller » du menu contextuel (30/11) : preuve de la cause et non-régression.
// Cause : l'ancien code ne faisait que navigator.clipboard.readText() puis execCommand('paste') (refusés dans l'appli de
// bureau et sur http) → message « Le navigateur refuse de coller… » ; et jamais d'image ni de fichier.
// Lancer : node --no-warnings scripts/test-coller-menu.mjs
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 300)); } };

// Environnement navigateur minimal.
globalThis.File = class { constructor(p, nom, o = {}) { this.parts = p; this.name = nom; this.type = o.type || ''; } };
globalThis.DataTransfer = class { constructor() { this.d = {}; this.items = { add: f => { (this.files ||= []).push(f); } }; this.files = []; } setData(t, v) { this.d[t] = v; } getData(t) { return this.d[t] || ''; } };
globalThis.ClipboardEvent = class { constructor(t, o) { this.type = t; this.clipboardData = o.clipboardData; this.defaultPrevented = false; } preventDefault() { this.defaultPrevented = true; } };
const { collerDans, lireContenu } = await import('../web/coller.js');
const champ = (prise) => ({ focus() {}, evts: [], dispatchEvent(e) { this.evts.push(e); prise?.(e); return true; } });
const blob = (txt) => ({ text: async () => txt });
const nav = (o) => ({ clipboard: o });

// A. Texte seul, sans permission read() mais readText() : inséré dans le champ.
let c = champ(), ins = [];
let r = await collerDans(c, { nav: nav({ readText: async () => 'bonjour' }), bureau: undefined, inserer: (_, t) => ins.push(t) });
check('Navigateur : texte collé et inséré', r === true && ins[0] === 'bonjour' && c.evts[0].type === 'paste' && c.evts[0].clipboardData.getData('text/plain') === 'bonjour');

// B. Image dans le presse-papiers : évènement paste avec le fichier (même chemin que Ctrl+V, ajouterPJ de app.js).
c = champ(e => e.preventDefault()); ins = [];
r = await collerDans(c, { nav: nav({ read: async () => [{ types: ['image/png'], getType: async () => blob('') }] }), inserer: (_, t) => ins.push(t) });
check('Navigateur : image collée comme fichier', r === true && c.evts[0].clipboardData.files.length === 1 && c.evts[0].clipboardData.files[0].name === 'collage.png');
check('Image prise par l’écouteur : rien n’est inséré en texte', ins.length === 0);

// C. Texte non pris en charge par l'écouteur : inséré ; pris (preventDefault) : pas de doublon.
c = champ(e => e.preventDefault()); ins = [];
await collerDans(c, { nav: nav({ read: async () => [{ types: ['text/plain'], getType: async () => blob('abc') }] }), inserer: (_, t) => ins.push(t) });
check('Texte déjà pris par la page : pas inséré deux fois', ins.length === 0);

// D. Permission refusée / rien : renvoie false (le menu affiche son message).
c = champ();
r = await collerDans(c, { nav: nav({ readText: async () => { throw new Error('refusé'); }, read: async () => { throw new Error('refusé'); } }), inserer: () => {} });
check('Lecture refusée : false, aucun évènement', r === false && c.evts.length === 0);
r = await collerDans(champ(), { nav: {}, inserer: () => {} });
check('Pas de navigator.clipboard (http) : false sans exception', r === false);

// E. Appli de bureau : le collage natif passe d'abord, la page n'est pas sollicitée.
c = champ(); let appele = 0;
r = await collerDans(c, { nav: {}, bureau: { coller: async () => { appele++; return true; } }, inserer: () => {} });
check('Appli de bureau : collage natif (webContents.paste), sans évènement fabriqué', r === true && appele === 1 && c.evts.length === 0);
r = await collerDans(champ(), { nav: nav({ readText: async () => 'x' }), bureau: { coller: async () => { throw new Error('indisponible'); } }, inserer: () => {} });
check('Collage natif en échec : retombe sur la lecture du presse-papiers', r === true);

// F. Câblage Electron et menu.
const main = readFileSync(resolve(ROOT, 'electron/main.cjs'), 'utf8'), pre = readFileSync(resolve(ROOT, 'electron/preload.cjs'), 'utf8'), menu = readFileSync(resolve(ROOT, 'web/menu-contextuel.js'), 'utf8');
check('Electron : permission clipboard-read accordée à Jacquard seul', /PERMISSIONS = new Set\(\[[^\]]*'clipboard-read'/.test(main) && /PERMISSIONS\.has\(permission\) && ALLOWED_ORIGINS\.has\(origin\)/.test(main));
check('Electron : jacquard:coller appelle webContents.paste() après contrôle de l’émetteur', /ipcMain\.handle\('jacquard:coller'[\s\S]{0,120}depuisJacquard[\s\S]{0,80}e\.sender\.paste\(\)/.test(main));
check('Preload : jacquardDesktop.coller exposé', /coller: \(\) => ipcRenderer\.invoke\('jacquard:coller'\)/.test(pre));
check('Menu : « Coller » passe par collerDans', /import \{ collerDans \} from '\/coller\.js'/.test(menu) && /await collerDans\(champ/.test(menu) && !/navigator\.clipboard\.readText/.test(menu));
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
