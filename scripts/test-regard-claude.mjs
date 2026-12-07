// Contrôle visuel par Claude pour un agent qui ne voit pas les images (01/12 nuit, essai de 00h31 : Gemini n'ouvrait pas la
// planche, « NON VÉRIFIÉ : planche PNG jamais regardée »). Usage : node scripts/test-regard-claude.mjs
import { regarderPourAgent, agentVoitImages, CONSIGNE_REGARD } from '../server/images-jointes.mjs';
import { collecterPreuves } from '../server/preuve.mjs';
let ok = 0, ko = 0;
const check = (n, c, d = '') => { if (c) { ok++; console.log('OK    ' + n); } else { ko++; console.log('ÉCHEC ' + n + (d ? ' — ' + d : '')); } };

check('Claude voit les images, Gemini et le local non', agentVoitImages('claude-cli') && !agentVoitImages('agy-cli') && !agentVoitImages('openai-local') && !agentVoitImages(null));
let vu = null;
const claude = { type: 'claude-cli', nom: 'Claude', async *chat(a) { vu = a; yield { type: 'text', text: 'RENDU À CORRIGER : texte gris illisible en thème clair' }; } };
const gemini = { type: 'agy-cli', nom: 'Gemini', async *chat() { throw new Error('ne doit pas être appelé'); } };
const r = await regarderPourAgent('/tmp/x/dca.page.html-planche.png', { providers: [gemini, claude], consigne: 'Simulateur DCA' });
check('Seul Claude regarde (jamais Gemini), avec l’outil Read sur le dossier de l’image', r.par === 'Claude' && vu?.agent?.tools?.includes('Read') && vu.agent.addDirs?.[0] === '/tmp/x', JSON.stringify(r));
check('La consigne de contrôle du rendu et la demande partent à Claude', vu.prompt.startsWith(CONSIGNE_REGARD.slice(0, 40)) && /Simulateur DCA/.test(vu.prompt) && /dca\.page\.html-planche\.png/.test(vu.prompt));
check('L’avis revient à l’agent', /RENDU À CORRIGER/.test(r.texte));
const sans = await regarderPourAgent('/tmp/x/a.png', { providers: [gemini] });
check('Sans abonnement Claude : erreur claire, pas de faux avis', sans.erreur && !sans.texte, JSON.stringify(sans));
const casse = await regarderPourAgent('/tmp/x/a.png', { providers: [{ type: 'claude-cli', nom: 'Claude', async *chat() { throw new Error('quota'); } }] });
check('Claude en panne : erreur rendue', /quota/.test(casse.erreur || ''), JSON.stringify(casse));

const res = JSON.stringify({ ok: true, fichier: 'pages/dca.page.html', verification: { planche: '.apercus/dca.page.html-planche.png', regard_claude: { image: '.apercus/dca.page.html-planche.png', par: 'Claude', avis: 'RENDU OK\n1. Titre, 4 cartes, courbe.' } } });
const p = collecterPreuves({ texte: 'Page prête.', outils: [{ name: 'mcp__jacquard__convertir_document', input: { source: 'pages/dca.page.html', vers: 'png' }, result: res }] });
check('Preuves : la planche regardée par Claude compte comme vérification visuelle', /Rendus regardés par Claude/.test(p) && /RENDU OK/.test(p), p.slice(0, 600));
const p2 = collecterPreuves({ texte: 'x', outils: [{ name: 'mcp__jacquard__convertir_document', input: {}, result: JSON.stringify({ verification: { regard_claude: { erreur: 'quota' } } }) }] });
check('Preuves : un regard en erreur ne compte pas', !/Rendus regardés par Claude/.test(p2));
console.log(`\n[regard-claude] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
