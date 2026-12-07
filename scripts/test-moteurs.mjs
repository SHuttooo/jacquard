// Main engine (server/moteurs.mjs): Jacquard works with whatever engine is installed, not only Claude Code.
import { adapterChaine, principalEffectif, etatMoteurs } from '../server/moteurs.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => { if (cond) { ok++; console.log(`OK    ${nom}`); } else { ko++; console.log(`ÉCHEC ${nom} ${detail}`); } };

const P = {
  claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'opus' },
  codex: { id: 'codex', nom: 'Codex', type: 'codex-cli', modele_defaut: '' },
  antigravity: { id: 'antigravity', nom: 'Antigravity', type: 'agy-cli', modele_defaut: '' },
  mistral: { id: 'mistral', nom: 'Mistral', type: 'mistral-vibe', modele_defaut: '' },
  lmstudio: { id: 'lmstudio', nom: 'LM Studio', type: 'openai-local', local: true, modele_defaut: 'qwen' },
};
const lien = (id, model = '') => ({ provider: P[id], model });
const ids = c => c.map(x => `${x.provider.id}:${x.model}`).join(' ');
const seuls = (...l) => p => p.local || l.includes(p.id);
const chat = [lien('claude', 'opus'), lien('claude', 'sonnet'), lien('lmstudio', 'qwen')];

// Everything installed, automatic choice: chain unchanged.
check('tout installé, Auto : chaîne inchangée', ids(adapterChaine(chat, { byId: P, choix: 'auto', estInstalle: () => true })) === ids(chat));
check('Auto = Claude Code quand il est installé', principalEffectif(P, 'auto', () => true).id === 'claude');

// No Claude Code, only Codex: Codex replaces Claude, the local model stays after.
let c = adapterChaine(chat, { byId: P, choix: 'auto', estInstalle: seuls('codex') });
check('sans Claude, Codex seul : Codex en tête, local gardé', ids(c) === 'codex: lmstudio:qwen', ids(c));
check('Auto = Codex quand Claude manque', principalEffectif(P, 'auto', seuls('codex')).id === 'codex');

// Only Antigravity.
c = adapterChaine([lien('claude', 'opus'), lien('claude', 'sonnet')], { byId: P, choix: 'auto', estInstalle: seuls('antigravity') });
check('coordination sans Claude : Antigravity', ids(c) === 'antigravity:', ids(c));

// Only Mistral Vibe (provider added by another branch: recognised by its type).
c = adapterChaine([lien('claude', 'opus')], { byId: P, choix: 'auto', estInstalle: seuls('mistral') });
check('Mistral Vibe seul : Mistral', ids(c) === 'mistral:', ids(c));

// Nothing but a local model.
c = adapterChaine([lien('claude', 'opus'), lien('lmstudio', 'qwen')], { byId: P, choix: 'auto', estInstalle: seuls() });
check('aucun abonnement : le modèle local seul', ids(c) === 'lmstudio:qwen', ids(c));
c = adapterChaine([lien('claude', 'opus')], { byId: P, choix: 'auto', estInstalle: seuls() });
check('aucun abonnement, chaîne sans local : le modèle local ajouté', ids(c) === 'lmstudio:qwen', ids(c));

// Main engine chosen explicitly.
c = adapterChaine(chat, { byId: P, choix: 'codex', estInstalle: () => true });
check('Codex choisi, Claude installé aussi : Codex en tête, Claude en secours', ids(c) === 'codex: claude:opus claude:sonnet lmstudio:qwen', ids(c));
c = adapterChaine([lien('claude', 'sonnet'), lien('codex'), lien('claude', 'opus')], { byId: P, choix: 'codex', estInstalle: () => true });
check('moteur choisi déjà dans la chaîne : remonté, pas doublé', ids(c) === 'codex: claude:sonnet claude:opus', ids(c));
c = adapterChaine(chat, { byId: P, choix: 'claude', estInstalle: () => true });
check('Claude choisi : chaîne inchangée', ids(c) === ids(chat));
c = adapterChaine(chat, { byId: P, choix: 'antigravity', estInstalle: seuls('claude') });
check('moteur choisi mais pas installé : ignoré, Claude garde la main', ids(c) === ids(chat), ids(c));

// Sensitive projects: the runner keeps only local links afterwards; the adapted chain still holds them.
c = adapterChaine([lien('lmstudio', 'qwen')], { byId: P, choix: 'codex', estInstalle: () => true });
check('rôle « sensible » : le local reste dans la chaîne (le filtre sensible passe après)', c.some(x => x.provider.local));

// State for Settings.
const e = etatMoteurs(P, 'auto', seuls('codex', 'mistral'));
check('Réglages : Claude non installé, Codex effectif', e.effectif === 'codex' && e.moteurs.find(x => x.id === 'claude').installe === false && e.moteurs[0].id === 'claude');

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
