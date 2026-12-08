// Sondes adverses du point 21 (07/12, phrase de l’utilisateur 23:12 « ok noyau bac liens ») : un lien n'est plus masqué
// lui-même dans le plan du bac (server/bac-isole.mjs) ; on vérifie que sa CIBLE reste masquée par son propre chemin.
// Liens posés là où un agent peut en poser (son chantier, en écriture) et là où le dépôt en a (data/), vers : Suivi/_prive,
// ~/.ssh, le coffre des services (dossier et fichier), la base, .env et config/ du dépôt, une chaîne de liens, et des liens
// à nom de secret (masqués eux-mêmes par la fouille).
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { planIsolement, sandboxIsole } from '../server/bac-isole.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 600) : ''}`); } };
if (process.platform === 'win32') { console.log('(sondes de liens : Linux seulement, lancées sur le NAS)'); process.exit(0); }

const R = realpathSync(mkdtempSync(join(tmpdir(), 'bac-sondes-')));
const app = join(R, 'app'), data = join(app, 'data'), ch = join(data, 'chantiers', 'abc12345'), next = join(data, 'jacquard-next');
const prive = join(R, 'mnt', 'nas', 'Suivi', '_prive'), ssh = join(R, 'home', 'node', '.ssh');
const coffre = join(R, 'volume1', 'docker', 'apps', 'jacquard', 'secrets-services'), config = join(app, 'config');
for (const d of [join(app, 'node_modules', 'yaml'), ch, join(next, 'donnees'), prive, ssh, coffre, config, join(R, 'home', 'node', '.claude')]) mkdirSync(d, { recursive: true });
const fichiers = {
  prive: join(prive, 'faits.md'), cle: join(ssh, 'id_ed25519'), coffre: join(coffre, 'services-nas.json'),
  base: join(data, 'jacquard.db'), env: join(app, '.env'), config: join(config, 'local.yaml'), claude: join(R, 'home', 'node', '.claude', 'x.json'),
};
for (const f of Object.values(fichiers)) writeFileSync(f, 'secret');

// Liens adverses : [chemin du lien, cible]
const liens = [
  [join(ch, 'notes'), prive], [join(ch, 'cles'), ssh], [join(ch, 'coffre'), coffre], [join(ch, 'services.json'), fichiers.coffre],
  [join(ch, 'base'), fichiers.base], [join(ch, 'reglages'), config], [join(ch, 'env-du-depot'), fichiers.env], [join(ch, 'comptes'), join(R, 'home', 'node', '.claude')],
  [join(data, 'vers-prive'), prive], [join(data, 'vers-ssh'), ssh], [join(next, 'vers-coffre'), coffre],
  [join(ch, 'etape1'), join(ch, 'etape2')], [join(ch, 'etape2'), prive],                 // chaîne de liens
  [join(ch, 'racine'), R], [join(ch, 'maison'), join(R, 'home', 'node')],                 // liens vers des dossiers parents
];
for (const [l, c] of liens) symlinkSync(c, l);
// Liens à NOM de secret : masqués eux-mêmes (fouille), quelle que soit la cible.
const secrets = [join(ch, '.env'), join(ch, 'id_rsa'), join(ch, '.ssh'), join(ch, 'secrets-services'), join(ch, '.claude')];
for (const l of secrets) symlinkSync(join(app, 'node_modules'), l);
symlinkSync(join(app, 'node_modules'), join(next, 'node_modules'));                       // le vrai cas du point 21

const plan = planIsolement({ racine: R, ecriture: [ch, join(next, 'donnees')], depot: app, depotMasque: [data, config], systeme: [] });
const D = plan.denyRead;
const masque = p => D.some(d => p === d || p.startsWith(d + sep));

// 1. Chaque cible sensible reste masquée par son propre chemin réel (la sandbox pose ses montages sur ces chemins).
for (const [k, f] of Object.entries(fichiers)) vrai(masque(f), `cible ${k} masquée par son chemin (${f.slice(R.length)})`, D.join('\n'));
for (const d of [prive, ssh, coffre, config]) vrai(masque(d), `dossier ${d.slice(R.length)} masqué`);
// 2. Lu à travers n'importe quel lien adverse : le chemin réel atteint est masqué (sauf les liens vers des dossiers vus).
for (const [l, c] of liens) {
  const r = realpathSync(l);
  if (r === R || r === join(R, 'home', 'node')) continue;
  vrai(masque(r), `lien ${l.slice(R.length)} → chemin réel masqué`, r);
}
// Lien vers la racine ou HOME : ce qui est dessous reste masqué.
vrai(masque(join(R, 'home', 'node', '.ssh', 'id_ed25519')) && masque(join(R, 'mnt', 'nas', 'Suivi', '_prive', 'faits.md')), 'via un lien vers la racine ou HOME : clés et privé masqués');
// 3. Liens à nom de secret masqués eux-mêmes.
for (const l of secrets) vrai(D.includes(l), `lien à nom de secret ${l.slice(R.length)} masqué lui-même`);
// 4. Le cas réel : next/node_modules n'est plus masqué, sa cible (node_modules du dépôt) visible.
vrai(!D.includes(join(next, 'node_modules')) && !masque(join(app, 'node_modules', 'yaml')), 'next/node_modules : lien non masqué, yaml visible');
// 5. Le chantier reste en écriture, rien d'autre ; le réglage Claude Code porte bien ces masques.
const sb = sandboxIsole(plan, {});
vrai(sb.filesystem.allowWrite.length === 2 && sb.filesystem.allowWrite.includes(ch), 'écriture : chantier et donnees seulement', sb.filesystem.allowWrite.join(','));
vrai(sb.filesystem.denyRead.includes(prive) || sb.filesystem.denyRead.some(d => prive.startsWith(d + sep)), 'sandbox Claude Code : _prive dans denyRead');
vrai(!sb.filesystem.allowWrite.some(w => masque(w) && w !== ch), 'aucun dossier d’écriture sous un masque');

try { rmSync(R, { recursive: true, force: true }); } catch {}
console.log(`\ntest-bac-liens-sondes : ${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
