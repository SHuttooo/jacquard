// Appli de bureau : adresse du serveur (08/12, portable de l’utilisateur). Un PC sans code local et sans adresse ne doit plus
// quitter en silence : l'appli ouvre la fenêtre « Adresse du serveur Jacquard », qui écrit serveur.json.
// Module pur electron/adresse-serveur.cjs + vérifications statiques de main.cjs et publier-appli.mjs (sans Electron).
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const A = createRequire(import.meta.url)(join(ROOT, 'electron', 'adresse-serveur.cjs'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

const B = mkdtempSync(join(tmpdir(), 'appli-adresse-'));
try {
  const ud = join(B, 'Jacquard'), vide = join(B, 'pas-de-code'), code = join(B, 'code');
  mkdirSync(join(code, 'server'), { recursive: true }); writeFileSync(join(code, 'server', 'index.mjs'), '');

  // 1. Portable : ni code local, ni adresse → rien trouvé, fenêtre demandée (et pas de sortie silencieuse).
  const r0 = A.lireAdresse({ env: {}, root: vide, userData: ud, pkg: {} });
  check('PC sans code ni adresse : aucune adresse', r0.url === null && r0.source === null, JSON.stringify(r0));
  check('PC sans code ni adresse : fenêtre « Adresse du serveur » demandée', A.fautDemander({ url: r0.url, root: vide }) === true);
  check('PC avec code local : pas de fenêtre (serveur lancé sur le PC)', A.fautDemander({ url: null, root: code }) === false);
  check('Adresse connue : pas de fenêtre', A.fautDemander({ url: 'https://nas.exemple:8444', root: vide }) === false);

  // 2. La fenêtre écrit serveur.json ; au relancement l'adresse est lue.
  check('Adresse invalide refusée', (() => { try { A.ecrireAdresse(ud, 'pas une adresse'); return false; } catch { return true; } })());
  check('Rien écrit pour une adresse invalide', !existsSync(join(ud, A.FICHIER)));
  A.ecrireAdresse(ud, 'https://nas.exemple:8444/');
  const r1 = A.lireAdresse({ env: {}, root: vide, userData: ud, pkg: {} });
  check('serveur.json relu au lancement suivant', r1.url === 'https://nas.exemple:8444' && r1.source === 'serveur.json', JSON.stringify(r1));
  check('Plus de fenêtre une fois l’adresse enregistrée', A.fautDemander({ url: r1.url, root: vide }) === false);

  // 3. Ordre : JACQUARD_URL > local.yaml > construction (urlBureau) > serveur.json.
  const r2 = A.lireAdresse({ env: {}, root: vide, userData: ud, pkg: { urlBureau: 'https://construit.exemple:8444' } });
  check('urlBureau injecté à la construction passe avant serveur.json', r2.url === 'https://construit.exemple:8444' && r2.source === 'construction', JSON.stringify(r2));
  mkdirSync(join(code, 'config'), { recursive: true }); writeFileSync(join(code, 'config', 'local.yaml'), 'machine: pc\nurl_bureau: https://local.exemple:8444\n');
  const r3 = A.lireAdresse({ env: {}, root: code, userData: ud, pkg: { urlBureau: 'https://construit.exemple:8444' } });
  check('local.yaml du code local passe avant urlBureau', r3.url === 'https://local.exemple:8444' && r3.source === 'local.yaml', JSON.stringify(r3));
  const r4 = A.lireAdresse({ env: { JACQUARD_URL: 'https://env.exemple' }, root: code, userData: ud, pkg: {} });
  check('JACQUARD_URL passe avant tout', r4.url === 'https://env.exemple' && r4.source === 'JACQUARD_URL', JSON.stringify(r4));
  check('Page de la fenêtre : titre et champ d’adresse', /Adresse du serveur Jacquard/.test(A.pageAdresse()) && /type="url"/.test(A.pageAdresse()) && /jacquard-adresse:/.test(A.pageAdresse()));
  check('Page de la fenêtre : erreur échappée', !/<b>/.test(A.pageAdresse('<b>x</b>')));

  // 4. main.cjs : la fenêtre est ouverte AVANT tout lancement de serveur ; l'adresse passe par le module.
  const main = readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8');
  check('main.cjs lit l’adresse par adresse-serveur.cjs', /require\('\.\/adresse-serveur\.cjs'\)/.test(main) && /lireAdresse\(/.test(main));
  check('main.cjs : sans adresse ni code, fenêtre au début de main() (pas de sortie)', /async function main\(\) \{\s*\n\s*if \(DEMANDER_ADRESSE\) \{ demanderAdresse\(\); return; \}/.test(main));
  check('main.cjs : la fenêtre écrit serveur.json puis relance', /ecrireAdresse\(app\.getPath\('userData'\)/.test(main) && /app\.relaunch\(\)/.test(main));
  check('main.cjs : la fenêtre reste sans Node (sandbox, isolation)', /title: 'Adresse du serveur Jacquard'[\s\S]{0,200}sandbox: true/.test(main));
  // 5. Le package.json du dépôt n'a aucune adresse ; publier-appli l'injecte seulement le temps de la construction.
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  check('package.json du dépôt sans adresse perso (urlBureau absent)', !('urlBureau' in pkg));
  check('adresse-serveur.cjs embarqué dans l’appli (build.files electron/**)', (pkg.build?.files || []).includes('electron/**'));
  const pub = readFileSync(join(ROOT, 'scripts', 'publier-appli.mjs'), 'utf8');
  check('publier-appli : --url-bureau injecté puis retiré après la construction', /a\['url-bureau'\]/.test(pub) && /if \(urlBureau\) writeFileSync\(fPkg, avecVersion\)/.test(pub));
} finally { rmSync(B, { recursive: true, force: true }); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
