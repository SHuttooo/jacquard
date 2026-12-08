// Point 21 Astrolab (07/12), partie NOYAU (server/bac-isole.mjs) : un lien n'est jamais masqué lui-même dans le plan du bac.
// La sandbox de Claude Code suivait le lien data/jacquard-next/node_modules → /app/node_modules et vidait le node_modules du
// dépôt dans le bac des chantiers (« Cannot find package 'yaml' », tests demandés à l’utilisateur). La cible garde ses règles.
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { planIsolement } from '../server/bac-isole.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };
const lien = (cible, p) => symlinkSync(cible, p, process.platform === 'win32' ? 'junction' : 'dir');

const R = mkdtempSync(join(tmpdir(), 'bac-liens-'));
const app = join(R, 'app'), nm = join(app, 'node_modules'), data = join(app, 'data'), next = join(data, 'jacquard-next');
const ch = join(data, 'chantiers', 'abc12345'), autre = join(data, 'chantiers', 'autre'), prive = join(R, 'mnt', 'nas', 'Suivi', '_prive');
for (const d of [join(nm, 'yaml'), join(next, 'donnees'), ch, autre, prive, join(R, 'home', 'node', '.claude')]) mkdirSync(d, { recursive: true });
writeFileSync(join(data, 'jacquard.db'), 'x'); writeFileSync(join(nm, 'yaml', 'index.js'), '1');
let liens = true;
try {
  lien(nm, join(next, 'node_modules'));                 // le vrai cas : next/node_modules → node_modules du dépôt
  lien(prive, join(data, 'vers-prive'));                // un lien sous data/ vers un dossier jamais visible
  lien(join(R, 'home', 'node', '.claude'), join(ch, '.claude-lien'));   // un lien à nom ordinaire dans le chantier
} catch (e) { liens = false; console.log(`  (liens impossibles ici : ${e.code})`); }

const plan = planIsolement({ racine: R, ecriture: [ch, join(next, 'donnees')], depot: app, depotMasque: [data, join(app, 'config')], systeme: [] });
const D = new Set(plan.denyRead);
const masque = p => [...D].some(d => p === d || p.startsWith(d + sep));
if (liens) {
  vrai(!D.has(join(next, 'node_modules')), '21) le lien next/node_modules n’est plus masqué lui-même (sa cible n’est plus vidée)', plan.denyRead.join('\n'));
  vrai(!D.has(nm), '21) node_modules du dépôt visible en lecture (tests du chantier : yaml trouvé)');
  vrai(!D.has(join(data, 'vers-prive')) && masque(prive),'21) un lien vers un dossier privé : sa cible reste masquée par son propre chemin', plan.denyRead.join('\n'));
}
vrai(D.has(join(data, 'jacquard.db')) && D.has(autre), '21) le reste de data/ reste masqué (base, autres chantiers)');
vrai(!D.has(ch) && plan.allowWrite.includes(ch), '21) le chantier reste en écriture');
vrai(masque(join(R, 'home', 'node', '.claude')), '21) HOME (comptes) reste masqué');
try { rmSync(R, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
