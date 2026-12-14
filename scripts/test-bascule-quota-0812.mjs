// Bascule d'un modèle choisi au quota épuisé + refus de quota périmé (08/12 soir, « il faut corriger » de l’utilisateur).
//   node scripts/test-bascule-quota-0812.mjs
import { readFileSync } from 'node:fs';
import { chaineSecoursQuota, raisonQuotaEpuise } from '../server/bascule-explicite.mjs';
import { raisonChangement, ligneChangementMoteur } from '../server/changement-moteur.mjs';
import { notePlanEvent, refusClaude, refusPerime, oublierRefusClaude, REFUS_A_REVERIFIER_MS } from '../server/quota.mjs';

let ok = 0, ko = 0;
const t = (nom, v, detail = '') => { if (v) ok++; else { ko++; console.log(`ÉCHEC ${nom}${detail ? ` : ${detail}` : ''}`); } };

// 1. Quota Claude à 100 % + claude:opus choisi → chaîne de secours Codex puis Gemini, jamais local, jamais un abonnement plein.
const P = (id, type, extra = {}) => ({ provider: { id, nom: id, type, ...extra }, model: '' });
const codex = P('codex', 'codex-cli'), agy = P('antigravity', 'agy-cli'), local = P('lmstudio', 'openai-local', { local: true }), claude = P('claude', 'claude-cli');
const q = { codex: 35, antigravity: 16, lmstudio: 0, claude: 100 };
const ch = chaineSecoursQuota({ secours: [agy, local, codex, claude], charge: c => ({ pct: q[c.provider.id] }), seuil: 90, epuise: 'claude' });
t('secours : Codex d\'abord', ch[0]?.provider.id === 'codex', ch.map(c => c.provider.id).join(','));
t('secours : puis Gemini', ch[1]?.provider.id === 'antigravity');
t('secours : jamais le local ni Claude épuisé', ch.length === 2);
const ch2 = chaineSecoursQuota({ secours: [codex, agy], charge: c => ({ pct: c.provider.id === 'codex' ? 95 : 16 }), seuil: 90, epuise: 'claude' });
t('secours : Codex presque plein écarté → Gemini', ch2.length === 1 && ch2[0].provider.id === 'antigravity');
t('secours : rien de disponible → chaîne vide (refus gardé)', chaineSecoursQuota({ secours: [local], charge: () => null, epuise: 'claude' }).length === 0);

// 2. Ligne d'annonce dans le fil.
const raison = raisonQuotaEpuise({ nom: 'Claude (abonnement)', fenetre: '5 heures', resetsAt: '2026-12-08T23:40:00Z' });
t('raison : épuisé, fenêtre, heure de retour', /^Claude épuisé \(5 heures\) jusqu'à 00:40 ; le modèle choisi revient/.test(raison), raison);
const r = raisonChangement({ basculeQuota: { epuise: true, raison }, choixMaintenant: 'claude:opus' });
t('raisonChangement : la bascule de quota passe avant le choix du fil', r === raison, r);
t('ligne ↔ Moteur', ligneChangementMoteur({ avant: 'Opus', apres: 'Codex gpt-6.2-sol', raison: r }).startsWith('↔ Moteur : Opus → Codex gpt-6.2-sol (Claude épuisé'));

// 3. Le runner tente la bascule au lieu de refuser, sauf pour un codeur d'Évolution.
const run = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
t('runner : resolveChain rattrapé sur quotaEpuise', /try \{ chain = resolveChain\(sel, \{ role, project \}\); \} catch \(e\) \{\s*\n\s*const q = e\?\.quotaEpuise;/.test(run));
t('runner : codeur d\'Évolution exclu', /codeurEvo = !!\(task_id && db\.raw\.prepare\(`SELECT 1 FROM evolution_lots WHERE task_id = \?`\)/.test(run) && /const sec = q && !codeurEvo \?/.test(run));
t('runner : secours du projet (règles sensibles) et quotas', /chaineSecoursQuota\(\{ secours: secoursPour\(project\), charge: c => chargeQuota\(c\.provider\.id, c\.model\)/.test(run));
t('runner : annonce par la ligne ↔ Moteur', /basculeQuota = \{ epuise: true, de: \{ provider: pde \}/.test(run));

// 4. Refus de quota Claude : effacé par un appel accepté, et périmé après 20 min.
oublierRefusClaude();
notePlanEvent('claude', { rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: Math.floor(Date.parse('2026-12-08T23:40:00Z') / 1000) } });
t('refus noté', !!refusClaude().five_hour);
notePlanEvent('claude', { rate_limit_info: { status: 'allowed', rateLimitType: 'five_hour' } });
t('appel accepté : refus effacé', !refusClaude().five_hour);
t('refus récent : tenu', !refusPerime({ status: 'rejected', observedAt: new Date(Date.now() - 60e3).toISOString() }));
t('refus vieux : à revérifier', refusPerime({ status: 'rejected', observedAt: new Date(Date.now() - REFUS_A_REVERIFIER_MS - 1000).toISOString() }));
t('pas un refus : jamais périmé', !refusPerime({ status: 'allowed', observedAt: '2020-01-01T00:00:00Z' }));

console.log(`test-bascule-quota-0812 : ${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
