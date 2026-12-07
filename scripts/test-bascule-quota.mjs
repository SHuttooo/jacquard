// Défaut #43 (30/11) : « Gemini jamais proposé même quand le quota Claude est à 92 % ». En Auto, au-delà de
// quota_evite_pct (config/regles.yaml, lu, jamais changé), Antigravity (Gemini) passe en tête, planchers de l’utilisateur
// respectés (coordination ≥ Argon, code ≥ Argon). Aucun appel de modèle : faux fournisseurs.
// Usage : node --no-warnings scripts/test-bascule-quota.mjs
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-bascule-'));
process.env.JACQUARD_TEST_DIR = tmp;
const YAML = (await import('yaml')).default;
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const SEUIL = regles.moteur?.quota_evite_pct ?? 90;

// ---------- 1. Fonction pure, sur les chaînes réelles de regles.yaml ----------
const { placerBasculeQuota, conseilSauteParQuota } = await imp('bascule-quota.mjs');
const P = { claude: { id: 'claude', type: 'claude-cli' }, codex: { id: 'codex', type: 'codex-cli' }, antigravity: { id: 'antigravity', type: 'agy-cli' }, lmstudio: { id: 'lmstudio', type: 'openai-local', local: true } };
const parse = s => { if (s && typeof s === 'object') { const [id, m] = Object.entries(s)[0]; return { provider: P[id], model: m ?? '' }; } const [id, ...m] = String(s).split(':'); return { provider: P[id], model: m.join(':') }; };
const chaine = r => (regles.roles[r] || []).map(parse).filter(c => c.provider);
const chargeDe = pcts => c => pcts[c.provider.id] == null ? null : { pct: pcts[c.provider.id], fenetre: 'Semaine, tous modèles' };
const ids = ch => ch.map(c => `${c.provider.id}:${c.model}`).join(' > ');
check(`Seuil lu dans regles.yaml (quota_evite_pct = ${SEUIL})`, typeof SEUIL === 'number' && SEUIL > 0 && SEUIL <= 100);
{
  const r = placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 92 }), agy: P.antigravity });
  check('Coordination (opus, sonnet) à 92 % : Gemini en tête, Claude derrière (secours)', r.bascule && r.chain[0].provider.id === 'antigravity' && r.chain[0].autoQuota && ids(r.chain.slice(1)) === ids(chaine('coordination')), ids(r.chain));
}
{
  const r = placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 50 }), agy: P.antigravity });
  check('Coordination à 50 % : rien ne change', !r.bascule && ids(r.chain) === ids(chaine('coordination')));
}
{
  // chat : le routeur a déjà mis Claude en dernier → [local, opus, sonnet] ; Gemini passe avant le modèle local.
  const avant = [chaine('chat')[2], chaine('chat')[0], chaine('chat')[1]].filter(Boolean);
  const r = placerBasculeQuota(avant, { seuil: SEUIL, charge: chargeDe({ claude: 92 }), agy: P.antigravity });
  check('Chat à 92 % (déjà réordonné : local, opus, sonnet) : Gemini avant le modèle local', r.chain[0].provider.id === 'antigravity' && r.chain[1].provider.local, ids(r.chain));
}
{
  // code : [opus, codex] → routeur : [codex, opus] ; codex (abonnement sous le seuil, dans la chaîne de l’utilisateur) reste premier,
  // Gemini vient juste après lui, avant Opus (si Codex n'est pas connecté, Gemini répond avant Claude).
  // 01/12 « ok noyau sonnet » : code = [sonnet, opus, codex] → routeur : [codex, sonnet, opus].
  const c = chaine('code'), cx = c.find(e => e.provider.id === 'codex');
  const r = placerBasculeQuota([cx, ...c.filter(e => e !== cx)], { seuil: SEUIL, charge: chargeDe({ claude: 92 }), agy: P.antigravity });
  check('Code à 92 % : codex, puis Gemini, puis Sonnet et Opus', ids(r.chain) === 'codex: > antigravity: > claude:sonnet > claude:opus', ids(r.chain));
}
{
  // recherche : [sonnet, gemini-4-neon, opus] → routeur : [neon, sonnet, opus] : Gemini déjà en tête, rien à ajouter.
  const ch = chaine('recherche'); const re = [ch[1], ch[0], ch[2]];
  const r = placerBasculeQuota(re, { seuil: SEUIL, charge: chargeDe({ claude: 92 }), agy: P.antigravity });
  check('Recherche : Gemini déjà en tête après le routeur, rien ajouté', !r.bascule && ids(r.chain) === ids(re), ids(r.chain));
}
{
  const ch = chaine('redaction'); // opus, sonnet, gemini-4-carbon
  const r = placerBasculeQuota(ch, { seuil: SEUIL, charge: chargeDe({ claude: 95 }), agy: P.antigravity });
  check('Rédaction (tout Claude au-delà, Gemini déjà dans la chaîne) : son Gemini (carbon) remonte en tête, gardé tel quel', r.chain[0].provider.id === 'antigravity' && r.chain[0].model === 'gemini-4-carbon' && r.chain.length === ch.length, ids(r.chain));
}
check('Projet sensible : jamais de bascule', !placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 99 }), agy: P.antigravity, sensible: true }).bascule);
check('Autre personne que l’utilisateur : jamais de bascule', !placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 99 }), agy: P.antigravity, personne: 'autre' }).bascule);
check('Gemini lui-même au-delà du seuil : pas de bascule', !placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 99, antigravity: 95 }), agy: P.antigravity }).bascule);
check('Antigravity hors service (santé, blocage) : pas de bascule', !placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 99 }), agy: P.antigravity, exclu: () => true }).bascule);
check('Pas d\'Antigravity configuré : rien ne change', !placerBasculeQuota(chaine('coordination'), { seuil: SEUIL, charge: chargeDe({ claude: 99 }), agy: null }).bascule);
const cq = (pct) => () => ({ pct });
check('Rôle (lancer_fil) : un Claude conseillé à 92 % est sauté si Gemini est dispo', conseilSauteParQuota('claude:sonnet', { seuil: SEUIL, chargeDe: cq(92), agyDispo: true }) && !conseilSauteParQuota('claude:sonnet', { seuil: SEUIL, chargeDe: cq(50), agyDispo: true }) && !conseilSauteParQuota('claude:sonnet', { seuil: SEUIL, chargeDe: cq(92), agyDispo: false }) && !conseilSauteParQuota('antigravity:auto', { seuil: SEUIL, chargeDe: cq(92), agyDispo: true }));
{
  const { choisirModele } = await imp('roles.mjs');
  const d = { modele: { conseille: ['claude:sonnet', 'antigravity:auto', 'codex:'] } };
  const saute = s => { if (conseilSauteParQuota(s, { seuil: SEUIL, chargeDe: cq(92), agyDispo: true })) throw new Error('quota'); };
  check('Rôle codeur à 92 % : choisirModele passe à antigravity:auto', choisirModele(d, { essayer: saute }).sel === 'antigravity:auto');
  const dm = { modele: { conseille: ['claude:sonnet', 'claude:opus'] } };
  check('Rôle mails (Claude seulement) à 92 % : Auto (le routeur fait alors la bascule)', choisirModele(dm, { essayer: saute }).sel === 'auto');
}

// ---------- 2. Runner réel, faux Claude et faux Gemini ----------
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const r2 = JSON.parse(JSON.stringify(regles));
const db = openDb(join(tmp, 'j.db'));
const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => r2 });
const appels = [];
const faux = (id, type, extra = {}) => ({ id, nom: id === 'claude' ? 'Claude (abonnement)' : 'Google / Antigravity (abonnement)', type, local: false, modele_defaut: '', supportsHistory: false, ...extra,
  status: async () => ({ ok: true, familles: { 'gemini-4-pro': { nom: 'Pro', niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-argon': { nom: 'Argon', niveaux: ['low', 'high'] }, 'gemini-4-flash': { nom: 'Flash', niveaux: ['low'] } } }),
  async *chat({ model }) { appels.push(`${id}:${model || ''}`); yield { type: 'session', id: `S-${id}-${appels.length}` }; yield { type: 'text', text: `réponse de ${id}` }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 2 } }; } });
const byId = { claude: faux('claude', 'faux-claude'), antigravity: faux('antigravity', 'agy-cli') };
// Le faux Claude porte le type « claude-cli » seulement pour le routeur : son exécution passe par le chemin générique.
const getProviders = () => ({ list: Object.values(byId), byId });
const runner = createRunner({ db, archive: createArchive({ localDir: join(tmp, 'archive') }), contexte, getRegles: () => r2, getProviders, root: ROOT, token: 'x', port: 1 });
// Faux Claude : type réel claude-cli pour le routeur, sans lancer de CLI (agentConfig ignoré par le faux chat).
byId.claude.type = 'claude-cli';
const fenetre = pct => [{ provider: 'claude', fenetres: [{ id: 'seven_day', nom: 'Semaine, tous modèles', usedPct: pct, resetsAt: new Date(Date.now() + 864e5).toISOString() }] }];
const proj = db.raw.prepare(`SELECT * FROM projects WHERE id = 'jacquard'`).get();
const thC = db.createThread({ project_id: 'jacquard', title: 'Principal', kind: 'coordinateur' });
db.raw.prepare(`UPDATE threads SET kind = 'coordinateur' WHERE id = ?`).run(thC.id);
const tour = async (th, sel = 'auto', text = 'Salut, ça va ?') => { const n = appels.length; try { await runner.runTurn({ thread: db.getThread(th.id), sel, text, author: 'proprio' }); } catch (e) { return `ERREUR ${e.message}`; } return appels.slice(n).join(','); };
runner.majQuotas(fenetre(92));
let a = await tour(thC);
check(`Conversation principale en Auto, Claude à 92 % : réponse par Gemini Argon (plancher coordination) — projet ${proj?.kind || '?'}`, a === 'antigravity:gemini-4-argon', a);
const act = db.raw.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE 'Quota :%'`).all(thC.id).map(x => x.texte);
check('Activité : « Quota : Claude … 8 % restant … → Antigravity (gemini-4-argon) »', act.some(t => /^Quota : Claude.*8 % restant.*→ .*Antigravity \(gemini-4-argon\)/.test(t)), JSON.stringify(act));
runner.majQuotas(fenetre(40));
a = await tour(thC);
check('Claude à 40 % : Claude (Opus) comme avant', a === 'claude:opus', a);
runner.majQuotas(fenetre(92));
a = await tour(thC, 'claude:opus');
check('Choix explicite de l’utilisateur (claude:opus) à 92 % : jamais modifié', a === 'claude:opus', a);
const thF = db.createThread({ project_id: 'jacquard', title: 'Fil' });
a = await tour(thF, 'auto', 'Fais un audit complet de l\'architecture et compare les options, étape par étape, avec une analyse détaillée');
check('Fil en Auto, demande difficile à 92 % : Gemini le plus fort (pro)', a === 'antigravity:gemini-4-pro', a);

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
