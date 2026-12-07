// Test des réserves de quota par niveau de tâche (server/seuils-quota.mjs) : node scripts/test-seuils-quota.mjs
import assert from 'node:assert/strict';
import { fusionnerSeuils, validerSeuils, reserve, seuilUtilise, reordonnerParQuota, niveauPourQuota, phraseBascule } from '../server/seuils-quota.mjs';
let n = 0; const t = (nom, f) => { f(); n++; console.log('ok', nom); };
const claude = { id: 'claude', nom: 'Claude', type: 'claude-cli' }, agy = { id: 'antigravity', nom: 'Antigravity', type: 'agy-cli' }, codex = { id: 'codex', nom: 'Codex', type: 'codex-cli' }, local = { id: 'local', nom: 'Qwen', local: true };
const pcts = { claude: 91, antigravity: 20, codex: 30 };
const charge = c => (c.provider.local ? null : { pct: pcts[c.provider.id] ?? 0, fenetre: 'semaine' });
const opus = { provider: claude, model: 'opus' };

t('défauts 10/40/60', () => { const s = fusionnerSeuils(); assert.equal(s.difficile, 10); assert.equal(s.courant, 40); assert.equal(s.simple, 60); });
t('fusion et par moteur', () => { const s = fusionnerSeuils({ courant: 30 }, { par_moteur: { codex: { simple: 20 } } }); assert.equal(s.courant, 30); assert.equal(reserve(s, 'simple', 'codex'), 20); assert.equal(reserve(s, 'simple', 'claude'), 60); assert.equal(seuilUtilise(s, 'difficile', 'claude'), 90); });
t('validation', () => { assert.equal(validerSeuils({ courant: 'abc' }).ok, false); assert.deepEqual(validerSeuils({ courant: 35 }).seuils, { courant: 35 }); assert.equal(validerSeuils({ simple: 150 }).seuils.simple, 100); });
t('9 % restant : tâche difficile (réserve 10) bascule', () => { const r = reordonnerParQuota([opus], { niveau: 'difficile', charge, secours: [agy, codex] }); assert.equal(r.bascule.vers.provider.id, 'antigravity'); assert.equal(r.chain.at(-1), opus); });
t('15 % restant : difficile reste sur Opus, moyenne bascule', () => { pcts.claude = 85; assert.equal(reordonnerParQuota([opus], { niveau: 'difficile', charge, secours: [agy] }).bascule, null); assert.equal(reordonnerParQuota([opus], { niveau: 'courant', charge, secours: [agy] }).bascule.vers.provider.id, 'antigravity'); });
t('ordre des secours respecté, moteur sous réserve sauté', () => { pcts.antigravity = 95; const r = reordonnerParQuota([opus], { niveau: 'courant', charge, secours: [agy, codex] }); assert.equal(r.bascule.vers.provider.id, 'codex'); pcts.antigravity = 20; });
t('modèle plus léger déjà dans la chaîne passe devant', () => { const sonnet = { provider: { ...claude, id: 'claude-s' }, model: 'sonnet' }; const r = reordonnerParQuota([opus, sonnet], { niveau: 'courant', charge, secours: [] }); assert.equal(r.bascule.vers, sonnet); });
t('aucun secours : chaîne inchangée mais signalée', () => { const r = reordonnerParQuota([opus, { provider: local }], { niveau: 'courant', charge, secours: [] }); assert.equal(r.bascule.sans_secours, true); assert.match(phraseBascule(r.bascule), /Aucun autre moteur/); });
t('fournisseur exclu ou sensible', () => { assert.equal(reordonnerParQuota([opus], { niveau: 'courant', charge, secours: [agy], exclu: p => p.id === 'antigravity' }).bascule.sans_secours, true); assert.equal(reordonnerParQuota([opus], { niveau: 'courant', charge, secours: [agy], sensible: true }).bascule, null); });
t('coordination jamais « simple »', () => { assert.equal(niveauPourQuota({ niveau: 'simple' }, { coordinateur: true }), 'courant'); assert.equal(niveauPourQuota({ niveau: 'simple' }, {}), 'simple'); });
t('phrase lisible', () => { pcts.claude = 91; const r = reordonnerParQuota([opus], { niveau: 'difficile', charge, secours: [agy] }); assert.match(phraseBascule(r.bascule), /Claude opus : 9 % restant \(semaine\), réserve 10 % pour une tâche très complexe → Antigravity/); });
console.log(`${n}/${n} tests seuils-quota OK`);
