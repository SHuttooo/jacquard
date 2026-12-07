// Tableaux larges dans le fil (06/12, fiche c119f6522cb3 : tableau de 7 colonnes serré dans la colonne de 820 px).
// Sans navigateur (la mise en page réelle est vérifiée à l'œil sur Jacquard) :
//  1. placement : un tableau qui tient ne bouge pas ; plus large → sort de la colonne, centré, dans la vue, 1400 px max ;
//     téléphone (vue à peine plus large que la colonne) → rien ; colonne décalée → le tableau reste à l'écran ;
//  2. elargirTableaux sur un faux DOM : styles posés une fois (idempotent), retirés quand la vue rétrécit, mesure une
//     seule fois par tableau ;
//  3. câblage : rendu complet, réponse en direct, changement de taille ; module dans la coquille hors ligne.
// Usage : node --no-warnings scripts/test-tableaux-larges.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const { placement, elargirTableaux } = await import(pathToFileURL(join(ROOT, 'web', 'tableaux-larges.js')).href);
const J = x => JSON.stringify(x);

// ---------- 1. Placement ----------
// Écran de bureau : vue 1600, colonne 772 (conv 820 - 2×24) centrée → bord gauche 414.
const bureau = { col: 772, gauche: 414, vue: 1600 };
check('tableau qui tient dans la colonne : inchangé', J(placement({ ...bureau, maxc: 600 })) === J({ large: false, largeur: null, decalage: 0 }));
check('tableau juste à la largeur de la colonne : inchangé', placement({ ...bureau, maxc: 772 }).large === false);
const p7 = placement({ ...bureau, maxc: 1180 });
check('7 colonnes (1180 px) : sa largeur entière, centré sur la colonne', p7.large && p7.largeur === 1180 && p7.decalage === -204, J(p7));
check('centré : même débord à gauche et à droite', 414 + p7.decalage - 0 === 1600 - (414 + p7.decalage + p7.largeur), J(p7));
const pg = placement({ ...bureau, maxc: 3000 });
check('très large : limité à 1400 px (défilement horizontal au-delà)', pg.largeur === 1400 && pg.decalage === (772 - 1400) / 2, J(pg));
const pv = placement({ col: 772, gauche: 164, vue: 1100, maxc: 3000 });
check('vue moyenne : jamais plus large que la vue moins les marges', pv.largeur === 1100 - 48 && 164 + pv.decalage === 24, J(pv));
check('téléphone : vue presque égale à la colonne → rien', placement({ col: 343, gauche: 16, vue: 375, maxc: 900 }).large === false);
check('gain trop faible (< 40 px) → rien', placement({ col: 772, gauche: 24, vue: 850, maxc: 900 }).large === false);
const pd = placement({ col: 600, gauche: 40, vue: 1400, maxc: 1000 });
check('colonne décalée à gauche : le tableau ne sort pas de l\'écran', 40 + pd.decalage >= 24 && 40 + pd.decalage + pd.largeur <= 1400 - 24, J(pd));
check('largeur naturelle inconnue (tableau replié, 0) → rien', placement({ ...bureau, maxc: 0 }).large === false);

// ---------- 2. Faux DOM ----------
let mesures = 0;
const faux = (maxc, col) => {
  const style = {};
  const table = { style: {}, get offsetWidth() { mesures++; return this.style.width === 'max-content' && this.style.maxWidth === 'none' ? maxc : Math.min(maxc, col); } };
  const classes = new Set();
  const boite = { style, classList: { toggle: (c, on) => on ? classes.add(c) : classes.delete(c), has: c => classes.has(c) }, querySelector: () => table };
  const corps = { clientWidth: col, getBoundingClientRect: () => ({ left: vueEtat.gauche }) };
  boite.parentElement = corps;
  return { boite, table, classes };
};
const vueEtat = { largeur: 1600, gauche: 414 };
const tabs = [faux(1180, 772), faux(500, 772)];
const v = { get clientWidth() { return vueEtat.largeur; }, getBoundingClientRect: () => ({ left: 0 }), querySelectorAll: s => s === '.m-body .md-tab' ? tabs.map(t => t.boite) : [] };
const n1 = elargirTableaux(v);
check('faux DOM : le tableau large sort de la colonne, l\'autre non', n1 === 1 && tabs[0].boite.style.width === '1180px' && tabs[0].boite.style.marginLeft === '-204px' && tabs[0].boite.style.maxWidth === 'none' && tabs[0].classes.has('large') && !tabs[1].classes.has('large') && !tabs[1].boite.style.width, J(tabs.map(t => t.boite.style)));
check('mesure : largeur et max-width remises comme avant', tabs.every(t => !t.table.style.width && !t.table.style.maxWidth), J(tabs.map(t => t.table.style)));
const m1 = mesures;
let ecritures = 0;
const espion = t => new Proxy(t.boite.style, { set(o, k, val) { ecritures++; o[k] = val; return true; } });
for (const t of tabs) t.boite.style = espion(t);
elargirTableaux(v);
check('2e passage sans changement : aucune réécriture de style, aucune nouvelle mesure', ecritures === 0 && mesures === m1, `${ecritures} écritures, ${mesures - m1} mesures`);
vueEtat.largeur = 800; vueEtat.gauche = 14;
elargirTableaux(v);
check('vue rétrécie : styles retirés (retour au défilement dans la colonne)', tabs[0].boite.style.width === '' && tabs[0].boite.style.marginLeft === '' && tabs[0].boite.style.maxWidth === '' && !tabs[0].classes.has('large'), J(tabs[0].boite.style));
check('elargirTableaux sans vue : rien, pas d\'erreur', elargirTableaux(null) === 0);

// ---------- 3. Câblage ----------
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
check('import du module', /import \{ elargirTableaux \} from '\/tableaux-larges\.js'/.test(app));
check('rendu complet : avant de placer la lecture', /surveillerVue\(v\);\n  elargirTableaux\(v\);\n  placer\(v, ancre\);/.test(app));
check('réponse en direct : après le nouveau HTML', /decorerCommandes\(el\); elargirTableaux\(v\); \}/.test(app));
check('changement de taille de la vue (ResizeObserver)', /new ResizeObserver\(\(\) => \{ if \(convActive\(v\)\) \{ elargirTableaux\(v\); placer\(v\);/.test(app));
check('coquille hors ligne : module listé dans sw.js', /'\/tableaux-larges\.js'/.test(readFileSync(join(ROOT, 'web', 'sw.js'), 'utf8')));
check('tableau large : plus borné à la colonne (max-width: none)', /.m-body .md-tab.large > table { max-width: none; }/.test(readFileSync(join(ROOT, 'web', 'style.css'), 'utf8')));
check('boîte du tableau toujours défilante (overflow-x: auto)', /\.m-body \.md-tab \{[^}]*overflow-x: auto/.test(readFileSync(join(ROOT, 'web', 'style.css'), 'utf8')));

console.log(`\n[tableaux-larges] ${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
