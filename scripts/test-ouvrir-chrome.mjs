// « Ouvrir dans Chrome » côté appli de bureau (electron/ouvrir-chrome.cjs), sans Electron : lancement et ouverture
// par défaut simulés, rien n'est ouvert sur le PC. Vérifie aussi le branchement dans main.cjs et preload.cjs.
// Lancer : node --no-warnings scripts/test-ouvrir-chrome.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const require = createRequire(import.meta.url);
const { cheminsChrome, ouvrirDansChrome } = require('../electron/ouvrir-chrome.cjs');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const throws = async (f, re) => { try { await f(); return false; } catch (e) { return re.test(e.message); } };

const env = { PROGRAMFILES: 'C:/Program Files', 'PROGRAMFILES(X86)': 'C:/Program Files (x86)', LOCALAPPDATA: 'C:/Users/u/AppData/Local' };
const c = cheminsChrome(env);
check('Emplacements de Chrome : pour tous, 32 bits, utilisateur', c.length === 3 && c[0] === win32.join('C:/Program Files/Google/Chrome/Application/chrome.exe') && c[2] === win32.join('C:/Users/u/AppData/Local/Google/Chrome/Application/chrome.exe'), c.join(' | '));
check('Variables absentes : ignorées', cheminsChrome({}).length === 0);

const dossier = resolve('/tmp/jacquard-fichiers'), fichier = join(dossier, 'jacquard', 'guide.pdf');
const journal = [];
const deps = (presents, { lance = true, defaut = '' } = {}) => ({
  dossier, env,
  existe: p => presents.includes(p),
  lancer: async (exe, args) => { journal.push(['lancer', exe, args]); return lance; },
  ouvrirParDefaut: async p => { journal.push(['defaut', p]); return defaut; },
});

journal.length = 0;
let r = await ouvrirDansChrome(fichier, deps([fichier, c[2]]));
check('Chrome installé : lancé avec le seul chemin du fichier', r.avec === 'chrome' && journal.length === 1 && journal[0][1] === c[2] && JSON.stringify(journal[0][2]) === JSON.stringify([fichier]), JSON.stringify(journal));
journal.length = 0;
r = await ouvrirDansChrome(fichier, deps([fichier]));
check('Sans Chrome : application par défaut', r.avec === 'defaut' && journal.length === 1 && journal[0][0] === 'defaut' && journal[0][1] === fichier, JSON.stringify(journal));
journal.length = 0;
r = await ouvrirDansChrome(fichier, deps([fichier, c[0]], { lance: false }));
check('Chrome qui ne démarre pas : application par défaut', r.avec === 'defaut' && journal.map(j => j[0]).join() === 'lancer,defaut', JSON.stringify(journal));
check('Échec de l’application par défaut : erreur dite', await throws(() => ouvrirDansChrome(fichier, deps([fichier], { defaut: 'aucune application' })), /ouverture impossible : aucune application/));
journal.length = 0;
check('Fichier hors du dossier de l’appli : refusé, rien lancé', await throws(() => ouvrirDansChrome(resolve('/tmp/autre/x.pdf'), deps([resolve('/tmp/autre/x.pdf'), c[0]])), /hors du dossier/) && journal.length === 0);
check('Remontée « ../ » : refusée', await throws(() => ouvrirDansChrome(join(dossier, '..', 'x.pdf'), deps([c[0]])), /hors du dossier/));
check('Dossier de l’appli lui-même : refusé', await throws(() => ouvrirDansChrome(dossier, deps([dossier, c[0]])), /hors du dossier/));
check('Fichier absent : refusé', await throws(() => ouvrirDansChrome(fichier, deps([c[0]])), /fichier absent/));

for (const nom of ['outil.bat', 'prog.exe', 'raccourci.lnk', 'page.html', 'guide.PDF.cmd']) {
  const f = join(dossier, 'jacquard', nom); journal.length = 0; let refus = '';
  try { await ouvrirDansChrome(f, deps([f, c[0]])); } catch (e) { refus = e.message; }
  check('Pas un PDF (' + nom + ') : refusé, rien de lancé ni ouvert', /PDF/.test(refus) && journal.length === 0, refus + JSON.stringify(journal));
}
const main = readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8'), pre = readFileSync(join(ROOT, 'electron', 'preload.cjs'), 'utf8');
const bloc = main.slice(main.indexOf("ipcMain.handle('jacquard:fichier-ouvrir-chrome'"), main.indexOf("ipcMain.handle('jacquard:coller'"));
check('main.cjs : fenêtre appelante vérifiée, fichier du glisseur, dossier temporaire de l’appli', /depuisJacquard\(e\)/.test(bloc) && /g\.preparer\(pid, rel\)/.test(bloc) && /'jacquard-fichiers'/.test(bloc) && /shell\.openPath/.test(bloc), bloc.slice(0, 200));
check('main.cjs : lancement sans shell', /shell: false/.test(bloc) && !/exec\(|execSync|shell: true/.test(bloc));
check('preload.cjs : (projet, chemin relatif) seulement', /ouvrirDansChrome: \(pid, rel\) => ipcRenderer\.invoke\('jacquard:fichier-ouvrir-chrome', String\(pid \|\| ''\), String\(rel \|\| ''\)\)/.test(pre));
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
