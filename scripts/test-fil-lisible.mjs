// Fiche 16 (07/12) : fil lisible. Preuve, badge « Non vérifié » et bilans techniques repliés en une ligne grise ;
// texte utile et blocs de code intacts ; consigne « question courte, réponse courte » dans le prompt.
import { readFileSync } from 'node:fs';
import { segmenterTechnique, aDesBlocsTechniques, blocTechniqueHtml } from '../web/replis-techniques.js';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, JSON.stringify(i).slice(0, 400)); } };
const tech = s => s.filter(x => x.type === 'technique');
const vis = s => s.filter(x => x.type === 'texte').map(x => x.texte).join('\n');

const a = 'Voici le résultat : 42.\n\n(Vérification de preuve : Jacquard a contrôlé ta dernière réponse avec les preuves qu\'il peut lire lui-même.)\nCe qui manque : un test.\n\nSuite normale.';
let s = segmenterTechnique(a);
check('preuve : un bloc replié, texte utile gardé', tech(s).length === 1 && tech(s)[0].genre === 'preuve' && /Vérification de preuve/.test(tech(s)[0].resume) && /Ce qui manque/.test(tech(s)[0].texte) && /Voici le résultat/.test(vis(s)) && /Suite normale/.test(vis(s)) && !/Vérification de preuve/.test(vis(s)), s);

s = segmenterTechnique('Fait.\n\n> ⚠ Non vérifié par Jacquard : aucun test lancé.\n> (détail)');
check('badge « > ⚠ Non vérifié » replié', tech(s).length === 1 && tech(s)[0].genre === 'badge' && /Non vérifié/.test(tech(s)[0].resume) && vis(s).trim() === 'Fait.', s);

s = segmenterTechnique('Le résultat d\'abord.\n\n**Bilan** : tests lancés\n- node --check : code 0\n- test-x : 12/12\n\nDernière phrase.');
check('section « Bilan : » repliée avec ses puces', tech(s).length === 1 && tech(s)[0].genre === 'bilan' && /12\/12/.test(tech(s)[0].texte) && /Dernière phrase/.test(vis(s)) && !/12\/12/.test(vis(s)), s);

s = segmenterTechnique('## Bilan\n\nrien de plus');
check('un titre « Bilan » seul, sans contenu collé, reste du texte', !aDesBlocsTechniques('## Bilan\n\nrien de plus'), s);

const code = 'Exemple :\n```\nBilan : ceci est du code\n(Vérification de preuve : exemple)\n```\nFin.';
check('bloc de code jamais touché', !aDesBlocsTechniques(code));
check('réponse courte ordinaire : un seul segment de texte', segmenterTechnique('Oui, c\'est fait.').length === 1 && !aDesBlocsTechniques('Oui, c\'est fait.'));

const html = blocTechniqueHtml(tech(segmenterTechnique(a))[0], { md: t => `<p>${t}</p>`, esc: t => t, cle: 't1-1', ouv: k => `data-k="${k}"` });
check('HTML : details fermé par défaut (pas d\'attribut open), une ligne résumé', /^<details class="m-technique m-technique-preuve" data-k="t1-1"><summary>/.test(html) && !/ open/.test(html.split('>')[0]), html);

const tours = readFileSync(new URL('../web/tours.js', import.meta.url), 'utf8');
check('corpsReponse utilise segmenterTechnique', /segmenterTechnique\(texte\)/.test(tours) && /blocTechniqueHtml/.test(tours));
const css = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
check('CSS : couleurs par variables existantes', /\.m-technique \{[^}]*var\(--o-muted/.test(css) && !/\.m-technique[^{]*\{[^}]*#[0-9a-f]{3,6}/i.test(css));
const prompt = readFileSync(new URL('../prompts/jacquard.md', import.meta.url), 'utf8');
check('prompt : question courte, réponse courte, résultat d\'abord', /commence par le résultat/.test(prompt) && /question courte, réponse courte/.test(prompt));
console.log(`\n${ok} OK / ${ko} échec`); process.exit(ko ? 1 : 0);
