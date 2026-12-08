// Point 21 Astrolab (07/12) : les tests d'un chantier passent toujours sans humain.
// Constat (fil 5e360191, chantier de jacquard-next) : « Contrôle automatique : tests non relancés (bwrap: Can't mount tmpfs on
// /newroot/app/data/jacquard-next/node_modules: No such file or directory) », puis le codeur demandait à l’utilisateur de lancer
// ses tests (Q257). data/jacquard-next/node_modules est un LIEN vers /app/node_modules : le contrôle le masquait en suivant le
// lien. Le lanceur de tests ne prend plus un lien comme point de montage (même règle qu'argsBwrap du bac), ni un chemin
// déjà caché par un masque plus haut ; les vrais dossiers et fichiers masqués le restent.
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { argsBwrapTests, lancerCommandeTests } from '../server/fin-fiable.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };

const B = mkdtempSync(join(tmpdir(), 'tests-chantier-bac-'));
const app = join(B, 'app'), nm = join(app, 'node_modules'), data = join(app, 'data');
const next = join(data, 'jacquard-next'), chantier = join(data, 'chantiers', 'abc12345'), secret = join(data, 'secrets'), base = join(data, 'jacquard.db');
for (const d of [join(nm, 'yaml'), next, chantier, join(secret, 'sous')]) mkdirSync(d, { recursive: true });
writeFileSync(join(nm, 'yaml', 'index.js'), 'module.exports = 1;\n'); writeFileSync(base, 'x');
const lienNm = join(next, 'node_modules');
let lienOk = true; try { symlinkSync(nm, lienNm, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) { lienOk = false; console.log(`  (lien impossible ici : ${e.code})`); }

const fs = { allowWrite: [chantier], denyRead: [lienNm, secret, join(secret, 'sous'), base, join(data, 'absent')] };
const a = argsBwrapTests(fs, { dir: chantier, commande: 'node scripts/test-x.mjs' });
const paires = o => { const r = []; for (let i = 0; i < a.length; i++) if (a[i] === o) r.push(a[i + 1]); return r; };
if (lienOk) vrai(!a.includes(lienNm), '21) le lien data/jacquard-next/node_modules n’est pas un point de montage (bwrap ne casse plus)', a.join(' '));
vrai(!paires('--tmpfs').includes(nm), '21) sa cible (node_modules du dépôt) reste visible en lecture');
vrai(paires('--tmpfs').includes(secret), '21) un vrai dossier masqué le reste (tmpfs)');
vrai(!paires('--tmpfs').includes(join(secret, 'sous')), '21) pas de masque sous un masque (bwrap « No such file » sinon)');
vrai(a.join('\u0000').includes(['--ro-bind', '/dev/null', base].join('\u0000')), '21) un fichier masqué le reste (/dev/null)');
vrai(!a.includes(join(data, 'absent')), '21) chemin absent ignoré');
vrai(a.join('\u0000').includes(['--bind', chantier, chantier].join('\u0000')), '21) le chantier reste en écriture');
vrai(a.includes('--unshare-net') && a.slice(-6).join(' ') === `--chdir ${chantier} -- sh -c node scripts/test-x.mjs`, '21) réseau coupé, commande lancée dans le chantier');
const F = readFileSync(new URL('../server/fin-fiable.mjs', import.meta.url), 'utf8');
vrai(/const a = argsBwrapTests\(sandbox\.filesystem \|\| \{\}, \{ dir, commande \}\);/.test(F) && !/statSync\(p\)\.isDirectory\(\)\) a\.push\('--tmpfs', p\); else/.test(F), '21) le contrôle automatique passe par argsBwrapTests (plus l’ancienne boucle)');

// Essai réel (Linux avec bubblewrap, comme le NAS) : le paquet se lit à travers le lien, le dossier masqué est vide.
let bwrap = false; if (process.platform === 'linux') { try { execFileSync('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', 'true'], { stdio: 'ignore' }); bwrap = true; } catch {} }
if (bwrap && lienOk) {
  writeFileSync(join(secret, 'cle'), 'secret');
  const r = await lancerCommandeTests({ commande: `node -e "require('${join(lienNm, 'yaml')}')" && ls ${secret} | wc -l && echo vu`, dir: chantier, sandbox: { filesystem: fs }, delai_s: 30 });
  vrai(!r.indisponible && r.vert && /^0\s*$/m.test(r.sortie) && /vu/.test(r.sortie), '21) réel : tests lancés, paquet lu par le lien, dossier masqué vide', JSON.stringify(r));
} else console.log('  (essai réel sauté : pas de bubblewrap ici, à faire sur le NAS)');

try { rmSync(B, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
