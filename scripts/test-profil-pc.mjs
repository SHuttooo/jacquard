// Garde-fou du profil de l'appli de bureau (07/12, electron/profil-pc.cjs) : profil isolé par Windows (appli lancée
// depuis une appli MSIX) détecté, jeton PC recopié depuis une copie isolée sans rien écraser, alerte « PC non relié ».
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const PP = require('../electron/profil-pc.cjs');
let ko = 0; const check = (n, ok, d = '') => { console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${n}${!ok && d ? ' — ' + d : ''}`); if (!ok) ko++; };

const t = mkdtempSync(join(tmpdir(), 'profil-pc-'));
const roaming = join(t, 'Roaming'), lad = join(t, 'Local'), ud = join(roaming, 'Jacquard');
const isole = join(lad, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Jacquard');
mkdirSync(join(lad, 'Packages', 'Autre_123', 'LocalCache'), { recursive: true });
mkdirSync(isole, { recursive: true }); mkdirSync(join(isole, 'Network'), { recursive: true });
writeFileSync(join(isole, 'pc-jeton.txt'), 'jeton-isole'); writeFileSync(join(isole, 'jacquard-root.txt'), 'C:\\code');
writeFileSync(join(isole, 'Local State'), '{}'); writeFileSync(join(isole, 'lockfile'), ''); writeFileSync(join(isole, 'Network', 'Cookies'), 'x');
mkdirSync(ud, { recursive: true }); writeFileSync(join(ud, 'jacquard-root.txt'), 'D:\\vrai');

check('Profil normal : pas de paquet isolant', PP.paquetIsolant({ userData: ud, localAppData: lad }) === null);
check('La sonde ne laisse rien', !readdirSync(ud).some(f => f.startsWith('.sonde')));
const r = PP.recupererProfil({ userData: ud, localAppData: lad });
check('Jeton absent → recopié depuis la copie isolée', r.recupere && readFileSync(join(ud, 'pc-jeton.txt'), 'utf8') === 'jeton-isole', JSON.stringify(r));
check('Rien d’écrasé (jacquard-root.txt du vrai profil gardé)', readFileSync(join(ud, 'jacquard-root.txt'), 'utf8') === 'D:\\vrai');
check('Ni fichiers internes de Chromium, ni verrous, ni sous-dossiers', !existsSync(join(ud, 'Local State')) && !existsSync(join(ud, 'lockfile')) && !existsSync(join(ud, 'Network')));
check('Copie isolée laissée intacte', existsSync(join(isole, 'pc-jeton.txt')) && existsSync(join(isole, 'Local State')));
check('Jeton présent → rien à faire', PP.recupererProfil({ userData: ud, localAppData: lad }).recupere === false);
// Ancien nom Jacquard
const ud2 = join(roaming, 'Jacquard2'), isoleJ = join(lad, 'Packages', 'Claude_x', 'LocalCache', 'Roaming', 'Jacquard');
mkdirSync(isoleJ, { recursive: true }); writeFileSync(join(isoleJ, 'pc-jeton.txt'), 'jeton-jacquard');
const lad2 = join(t, 'Local2'); mkdirSync(join(lad2, 'Packages'), { recursive: true });
check('Aucune copie isolée → rien, sans erreur', PP.recupererProfil({ userData: ud2, localAppData: lad2 }).recupere === false && !existsSync(join(ud2, 'pc-jeton.txt')));
const r2 = PP.recupererProfil({ userData: ud2, localAppData: lad });
check('Copie isolée de l’ancien « Jacquard » aussi reprise', r2.recupere, JSON.stringify(r2));
check('LOCALAPPDATA absent → rien, sans erreur', PP.recupererProfil({ userData: join(t, 'x'), localAppData: undefined }).recupere === false && PP.paquetIsolant({ userData: join(t, 'y'), localAppData: undefined }) === null);
// Profil isolé : le profil vu par l'appli EST la copie du paquet (simulation : userData = dossier du LocalCache).
check('Appli lancée depuis un paquet MSIX → paquet détecté', PP.paquetIsolant({ userData: isole, localAppData: lad }) === 'Claude_pzs8sxrjxfjjc');
// Câblage dans l'appli
const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
check('main.cjs : garde-fou appelé AVANT le démarrage de l’exécuteur', /paquetIsolant[\s\S]*recupererProfil[\s\S]*demarrerExecuteur\(\);\s*surveillerPCNonRelie\(\)/.test(main));
check('main.cjs : profil isolé → avertissement avec « Quitter » par défaut', /profil-isole[\s\S]*buttons: \['Quitter', 'Continuer quand même'\], defaultId: 0/.test(main));
check('main.cjs : « PC non relié » annoncé (notification + info-bulle), sauf association refusée ou jeu', /PC non relié/.test(main) && /!fs\.existsSync\(PC_REFUS\(\)\)/.test(main) && /prevenu \|\| jeuEnCours\(\)/.test(main));
console.log(ko ? `\n[profil-pc] ${ko} échec(s)` : '\n[profil-pc] tout est vert');
process.exit(ko ? 1 : 0);
