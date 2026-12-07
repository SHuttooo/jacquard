// Tâches de fond pendant la limite hebdomadaire de Claude (06/12/2026, audit : 50 suggestions, 28 vérifications,
// 20 contextes projet en échec « You've hit your weekly limit », tâche #71 bloquée après 2 essais), sans aucun appel réel :
//   1. le message de Claude est reconnu comme un QUOTA (fiabilite, santé des fournisseurs) ;
//   2. chaineDeFond ajoute Gemini puis Codex, retire les moteurs à l'écart, met l'auteur en dernier ;
//   3. contrôle de preuve et contexte projet basculent sur un faux Gemini, bascule tracée, Claude mis à l'écart ;
//   4. delaiReprise : reprise à la remise à zéro, bornée.
// Usage : node --no-warnings scripts/test-fond-secours-quota.mjs
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-fond-secours-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const HEBDO = "You've hit your weekly limit · resets 1pm (Europe/Paris)";
const { classerErreur, natureLimite, RE_LIMITE } = await imp('fiabilite.mjs');
const { createSante } = await imp('sante-fournisseurs.mjs');
const { chaineDeFond, estQuota, texteBascule, delaiReprise, secoursPermis } = await imp('fond-secours.mjs');
const { createPreuve } = await imp('preuve.mjs');
const { createContexteProjet } = await imp('contexte-projet.mjs');

// ---------- 1. Reconnaissance du message ----------
check('RE_LIMITE reconnaît la limite hebdomadaire', RE_LIMITE.test(HEBDO));
check('classerErreur → quota', classerErreur(HEBDO) === 'quota', classerErreur(HEBDO));
check('natureLimite → quota (pas une rafale)', natureLimite(HEBDO)?.type === 'quota', JSON.stringify(natureLimite(HEBDO)));
check('estQuota : oui pour la limite hebdomadaire', !!estQuota(HEBDO));
check('estQuota : oui pour une Error', !!estQuota(new Error(`claude a quitté avec le code 1 : ${HEBDO}`)));
check('estQuota : non pour une erreur de contenu', !estQuota('réponse illisible') && !estQuota('Cannot read properties of undefined'));
check('estQuota : non pour une rafale 429 courte', !estQuota('429 too many requests, retry-after 5'));
for (const m of ["You've hit your daily limit", 'Claude AI usage limit reached|1797163200', "You've hit your session limit"]) check(`quota reconnu : « ${m} »`, !!estQuota(m));

const sante = createSante({ fichier: join(tmp, 'sante.json') });
const claude = { id: 'claude', type: 'claude-cli', nom: 'Claude' };
const r = sante.noterEchec(claude, HEBDO);
check('santé : la limite hebdomadaire met Claude à l\'écart pour quota', r?.kind === 'quota' && sante.misALEcart(claude)?.quota === true, JSON.stringify(r));

// ---------- 2. chaineDeFond ----------
const P = (id, type) => ({ id, type, nom: id, supportsHistory: false });
const pc = P('claude', 'claude-cli'), pa = P('antigravity', 'agy-cli'), px = P('codex', 'codex-cli');
const ch = [{ provider: pc, model: 'haiku' }, { provider: pc, model: 'sonnet' }];
const sec = [{ provider: pa, model: 'gemini-4-neon' }, { provider: px, model: '' }];
const ids = c => c.map(x => `${x.provider.id}:${x.model}`).join(',');
check('secours ajoutés après Claude, Gemini avant Codex', ids(chaineDeFond(ch, { secours: sec })) === 'claude:haiku,claude:sonnet,antigravity:gemini-4-neon,codex:', ids(chaineDeFond(ch, { secours: sec })));
check('Claude à l\'écart : secours seuls', ids(chaineDeFond(ch, { secours: sec, ecarte: p => p.id === 'claude' })) === 'antigravity:gemini-4-neon,codex:');
check('auteur (Claude) vérifie en dernier', ids(chaineDeFond(ch, { secours: sec, auteur: 'claude' })).startsWith('antigravity'), ids(chaineDeFond(ch, { secours: sec, auteur: 'claude' })));
check('auteur seul disponible : gardé (jamais de chaîne vide)', chaineDeFond(ch, { auteur: 'claude' }).length === 2);
check('tout à l\'écart : chaîne d\'origine gardée (échec tracé)', chaineDeFond(ch, { ecarte: () => true }).length === 2);
check('doublons retirés', chaineDeFond([...ch, ...ch], { secours: [...sec, ...sec] }).length === 4);
const tb = texteBascule({ tache: 'Vérification de la tâche #71', de: { provider: pc, model: 'sonnet' }, vers: { provider: pa, model: 'gemini-4-neon' }, raison: HEBDO, modeleExact: 'gemini-4-neon-high' });
check('texte de bascule : moteurs, modèle exact, raison', /claude sonnet indisponible/.test(tb) && /antigravity gemini-4-neon/.test(tb) && /gemini-4-neon-high/.test(tb) && /weekly limit/.test(tb), tb);

// ---------- 3. Bascule réelle (faux fournisseurs) ----------
// Auteur de la réponse contrôlée : Codex (il passe en dernier). Avec Claude comme auteur, Claude serait mis en dernier et
// Gemini conclurait sans que Claude soit essayé : cas vérifié à part plus bas.
let auteurFaux = 'codex';
const runs = [], journal = [];
const fauxDb = {
  getProject: id => ({ id, name: 'Essai', sensible: false }),
  addRun: x => { runs.push(x); return x; },
  raw: { prepare: () => ({ get: () => ({ provider: auteurFaux }), all: () => [], run: () => ({}) }) },
};
let appelsClaude = 0;
const pClaude = { ...pc, status: async () => ({ ok: true }), async *chat() { appelsClaude++; throw new Error(`claude a quitté avec le code 1 : ${HEBDO}`); } };
const pGemini = { ...pa, status: async () => ({ ok: true }), async *chat() { yield { type: 'text', text: '{"verifie": true, "manque": ""}' }; yield { type: 'done', usage: { modele_exact: 'gemini-4-neon-high' } }; } };
const ecartes = new Set();
const preuve = createPreuve({ db: fauxDb, getProviders: () => ({ byId: { claude: pClaude, antigravity: pGemini } }), resolveChain: s => [{ provider: s.startsWith('claude') ? pClaude : pGemini, model: s.split(':')[1] || '' }],
  disponible: async p => ({ ok: !ecartes.has(p.id) }), reglages: () => ({ modeles: ['claude:haiku'] }),
  secours: () => [{ provider: pGemini, model: 'gemini-4-neon' }], ecarte: p => ecartes.has(p.id) ? { quota: true } : null,
  noterEchec: (p, m) => { if (estQuota(m)) ecartes.add(p.id); }, logActivity: a => journal.push(a.texte) });
const v = await preuve.verifier({ thread: { id: 'f1', project_id: 'p1', incognito: 0 }, consigne: 'x', reponse: 'Tests verts.', preuves: '(rien)' });
check('contrôle de preuve : conclu par Gemini malgré le quota Claude', v?.verifie === true && /antigravity/.test(v.modele || ''), JSON.stringify(v));
check('contrôle de preuve : bascule tracée', journal.some(t => /Contrôle de preuve : claude .*indisponible .* → bascule sur antigravity/.test(t)), journal.join(' | '));
check('contrôle de preuve : Claude mis à l\'écart après le quota', ecartes.has('claude'));
check('contrôle de preuve : échec Claude noté en base (run ok=false)', runs.some(x => x.provider === 'claude' && x.ok === false && /weekly limit/.test(x.erreur)));
// Réponse écrite par Claude : Gemini vérifie d'abord, Claude n'est pas appelé (jamais vérifié par son propre moteur).
ecartes.clear(); journal.length = 0; runs.length = 0; appelsClaude = 0; auteurFaux = 'claude';
const v2 = await preuve.verifier({ thread: { id: 'f2', project_id: 'p1', incognito: 0 }, consigne: 'x', reponse: 'Tests verts.', preuves: '(rien)' });
check('contrôle de preuve : auteur Claude → Gemini conclut, Claude jamais appelé', v2?.verifie === true && /antigravity/.test(v2.modele || '') && appelsClaude === 0 && !runs.some(x => x.provider === 'claude'), JSON.stringify({ v2, appelsClaude, runs: runs.map(x => x.provider) }));
auteurFaux = 'codex';
// Panne ORDINAIRE de Claude (pas un quota) : les secours ne sont pas réveillés (test-controle-fils, 06/12 : sondes
// « agy models » jusqu'à 30 s à chaque tâche de fond), l'échec est dit.
{ let appelsGemini = 0;
  const pPanne = { ...pc, status: async () => ({ ok: true }), async *chat() { throw new Error('claude a quitté avec le code 1 : pas de claude ici'); } };
  const pGem2 = { ...pa, status: async () => { appelsGemini++; return { ok: true }; }, async *chat() { appelsGemini++; yield { type: 'text', text: '{"verifie": true, "manque": ""}' }; yield { type: 'done' }; } };
  const pr = createPreuve({ db: fauxDb, getProviders: () => ({ byId: { claude: pPanne, antigravity: pGem2 } }), resolveChain: s => [{ provider: s.startsWith('claude') ? pPanne : pGem2, model: s.split(':')[1] || '' }],
    disponible: async p => p.status(), reglages: () => ({ modeles: ['claude:haiku'] }), secours: () => [{ provider: pGem2, model: 'gemini-4-neon' }] });
  const v3 = await pr.verifier({ thread: { id: 'f3', project_id: 'p1', incognito: 0 }, consigne: 'x', reponse: 'Tests verts.', preuves: '(rien)' });
  check('panne ordinaire de Claude : Gemini ni sondé ni appelé, échec dit', appelsGemini === 0 && v3?.indisponible?.length === 1, JSON.stringify({ v3, appelsGemini })); }
{ const c0 = chaineDeFond(ch, { secours: sec });
  check('secoursPermis : chaîne du rôle oui, secours non sans quota', secoursPermis(c0, 0) && !secoursPermis(c0, 2), JSON.stringify(c0.map(x => !!x.secours)));
  check('secoursPermis : secours oui après un quota vu', secoursPermis(c0, 2, { quotaVu: true }));
  check('secoursPermis : secours oui si la chaîne avait un moteur à l\'écart pour quota', secoursPermis(chaineDeFond([...ch, { provider: P('x', 'claude-cli'), model: '' }], { secours: sec, ecarte: p => p.id === 'x' ? { quota: true } : null }), 2));
  const c1 = chaineDeFond(ch, { secours: sec, auteur: 'claude' });
  check('secoursPermis : secours oui pour ne pas laisser l\'auteur se vérifier', secoursPermis(c1, 0, { auteur: 'claude' }));
  check('secoursPermis : pas pour l\'auteur si ce secours n\'a jamais répondu (sonde lente évitée)', !secoursPermis(c1, 0, { auteur: 'claude', connuOk: () => false }) && secoursPermis(c1, 0, { auteur: 'claude', quotaVu: true, connuOk: () => false }));
  const s2 = createSante({ fichier: join(tmp, 'sante2.json') });
  check('santé : okRecent faux avant toute réussite, vrai après', !s2.okRecent('antigravity') && (s2.noterSucces('antigravity'), s2.okRecent('antigravity'))); }

// Contexte projet : même bascule.
ecartes.clear(); journal.length = 0;
const ctxDir = join(tmp, 'projets', 'p1'); mkdirSync(ctxDir, { recursive: true });
const fauxContexte = { projectDir: () => ctxDir, dossiersProjet: () => [], journal: () => {} };
const dbCtx = { ...fauxDb, getProject: id => ({ id, name: 'Essai' }), raw: { prepare: () => ({ get: () => null, all: () => [], run: () => ({}) }), exec: () => {} } };
let ctx = null, erreurCtx = null;
try {
  ctx = createContexteProjet({ db: dbCtx, contexte: fauxContexte, resolveChain: () => [{ provider: pClaude, model: 'haiku' }], logActivity: a => journal.push(a.texte),
    secours: () => [{ provider: pGemini, model: 'gemini-4-neon' }], ecarte: p => ecartes.has(p.id) ? { quota: true } : null, noterEchec: (p, m) => { if (estQuota(m)) ecartes.add(p.id); } });
} catch (e) { erreurCtx = e; }
if (ctx?.mettreAJour) {
  let res = null; try { res = await ctx.mettreAJour('p1', { force: true, raison: 'essai' }); } catch (e) { erreurCtx = e; }
  check('contexte projet : mis à jour par Gemini malgré le quota Claude', !erreurCtx && journal.some(t => /Contexte projet : claude haiku indisponible .* → bascule sur antigravity/.test(t)), `${erreurCtx?.message || ''} ${JSON.stringify(res)?.slice(0, 200)} ${journal.join(' | ')}`);
} else {
  check('contexte projet : module chargé avec les secours', !!ctx, erreurCtx?.message);
}

// ---------- 4. Reprise d'une tâche ----------
const t0 = Date.parse('2026-12-06T06:41:00Z');
check('reprise à la remise à zéro (+2 min)', delaiReprise(t0 + 6 * 3600e3, { maintenant: t0 }) === 6 * 3600e3 + 2 * 60e3);
check('reprise : au moins 10 min', delaiReprise(t0 + 1000, { maintenant: t0 }) === 10 * 60e3);
check('reprise : au plus 12 h', delaiReprise(t0 + 7 * 86400e3, { maintenant: t0 }) === 12 * 3600e3);
check('reprise : 1 h sans remise à zéro connue', delaiReprise(null, { maintenant: t0 }) === 3600e3);

// ---------- 5. Le vérificateur des tâches est câblé (lecture du code, pas d'appel) ----------
const { readFileSync } = await import('node:fs');
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('runner : vérificateur complété par chaineDeFond (secours + auteur)', /chaineDeFond\(resolveChain\('auto', \{ role: 'verification', project \}\), \{ secours: secoursPour\(project\)/.test(runner)); // filtrés pour le projet : scripts/test-secours-confidentialite.mjs
check('runner : quota du vérificateur → pas d\'essai compté, reprise programmée', /verdict\._indisponible && verdict\._quota/.test(runner) && /delaiReprise\(verdict\._quota_jusqua\)/.test(runner));
check('runner : secoursHorsClaude et noterEchecFond exportés (suggestion, rétrospective)', /return \{ estArrete, secoursHorsClaude, secoursPour, noterEchecFond/.test(runner)); // estArrete en tête : test-arret-reel

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
