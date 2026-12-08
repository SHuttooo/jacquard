// 07/12 : le sous-fil ouvert à droite ne vole plus le focus ; jauge (infobulle, légende, Mistral non installé, libellé Antigravity).
import fs from 'node:fs';
import { fenetresDepuisAgyUsage } from '../server/quota.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, d); } };
const app = fs.readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

// 1) Garde de focus : on rejoue le bloc tel qu'écrit dans app.js sur un faux document.
const bloc = app.match(/if \(document\.body\.classList\.contains\('integre'\)\) \{[\s\S]*?\n\}/)?.[0];
check('Garde de focus présente dans app.js', !!bloc);
const essai = aLeFocus => {
  let appels = 0;
  const HTMLElement = function () {}; HTMLElement.prototype.focus = () => { appels++; };
  const document = { body: { classList: { contains: c => c === 'integre' } }, hasFocus: () => aLeFocus };
  new Function('document', 'HTMLElement', bloc)(document, HTMLElement);
  new HTMLElement().focus();
  return appels;
};
check('Cadre intégré sans focus : focus() de code ignoré', essai(false) === 0);
check('Cadre intégré déjà focalisé (clic dedans) : focus() passe', essai(true) === 1);
check('Le panneau sous-fil n’appelle pas focus()', !/\.focus\(/.test(fs.readFileSync(new URL('../web/sous-fil-panneau.js', import.meta.url), 'utf8')));

// 2) Jauge : infobulle et légende.
check('Infobulle du rond : « Contexte du fil et quotas »', /id="quota-rond" title="Contexte du fil et quotas"/.test(html) && app.includes('b.title = `Contexte du fil et quotas\\n'));
check('Légende de l’arc et du point dans la fenêtre', /up-legende[^<]*arc[\s\S]{0,200}point jaune/.test(app));

// 3) Antigravity : le groupe Claude/GPT ne se confond plus avec le forfait Claude.
const fen = fenetresDepuisAgyUsage({ status: 'SUCCESS', command: { data: { groups: [{ name: 'claude-gpt', buckets: [{ id: 'w', window: 'weekly', remaining_fraction: 1 }] }] } } });
check('Libellé « Claude et GPT via Antigravity »', fen[0].nom === 'Semaine, Claude et GPT via Antigravity', fen[0].nom);

// 4) Fournisseur non installé : « non installé », pas « disponible ».
const def = app.match(/const nonInstalle = [^\n]+/)?.[0];
const nonInstalle = new Function('provDe', `${def}; return nonInstalle;`)(id => ({ mistral: { ok: false, detail: 'non installé' }, claude: { ok: true }, lm: { ok: false, local: true } })[id]);
check('Mistral ok:false + santé « disponible » → non installé', nonInstalle({ id: 'mistral', etat: 'disponible' }));
check('Claude installé → pas touché', !nonInstalle({ id: 'claude', etat: 'disponible' }));
check('Local éteint → reste « éteint »', !nonInstalle({ id: 'lm', etat: 'injoignable' }));
check('Libellé « non installé »', /absent: 'non installé'/.test(app));

console.log(`${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
