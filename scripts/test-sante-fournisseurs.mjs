// Santé par fournisseur (lot 1, 29/11) : états, mise à l'écart progressive 30 s → 60 s → 5 min, quota « hors service jusqu'à HH:MM »,
// ordre des chaînes automatiques, sonde de 3 s du modèle local (fenêtre de contexte réelle, aucun chargement), route API.
// Fournisseurs simulés + faux LM Studio ; aucun appel de modèle réel.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { createSante, heureTexte, PALIERS_DEFAUT } from '../server/sante-fournisseurs.mjs';
import { createOpenAILocal } from '../server/providers/openai-local.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Mise à l'écart progressive (horloge simulée) ----------
let T = Date.parse('2026-11-29T10:00:00Z');
const quotas = {}; const blocs = {};
const sante = createSante({ now: () => T, chargeQuota: (id) => quotas[id] || null, blocage: id => blocs[id] || null });
const claude = { id: 'claude', nom: 'Claude (abonnement)', type: 'claude-cli' };
const gem = { id: 'antigravity', nom: 'Gemini (Antigravity)', type: 'agy-cli' };
const lm = { id: 'lmstudio', nom: 'LM Studio', type: 'openai-local', local: true };
check('Paliers par défaut 30 s, 60 s, 5 min', PALIERS_DEFAUT.join() === [30e3, 60e3, 300e3].join());
check('Au départ : tout disponible', [claude, gem, lm].every(p => sante.etat(p).etat === 'disponible'));
sante.noterEchec(lm, 'serveur injoignable');
let e = sante.misALEcart(lm);
check('1er échec local : écart de 30 s', e && e.jusqua - T === 30e3 && e.echecs === 1, JSON.stringify(e));
check('État « injoignable » avec libellé en français', sante.etat(lm).etat === 'injoignable' && /ne répond pas.*PC.*éteint.*mis de côté jusqu'à/.test(sante.etat(lm).libelle), sante.etat(lm).libelle);
T += 31e3; check('Après 30 s : plus à l\'écart', !sante.misALEcart(lm) && sante.etat(lm).etat === 'disponible');
sante.noterEchec(lm, 'x'); check('2e échec : 60 s', sante.misALEcart(lm).jusqua - T === 60e3);
T += 61e3; sante.noterEchec(lm, 'x'); check('3e échec : 5 min', sante.misALEcart(lm).jusqua - T === 300e3);
T += 301e3; sante.noterEchec(lm, 'x'); check('4e échec : reste à 5 min (plafond)', sante.misALEcart(lm).jusqua - T === 300e3);
sante.noterSucces('lmstudio'); check('Un succès efface tout (retour au palier 30 s)', !sante.misALEcart(lm) && (sante.noterEchec(lm, 'x'), sante.misALEcart(lm).jusqua - T === 30e3));
sante.noterSucces('lmstudio');

// En ligne : seulement les pannes qui sont la faute du fournisseur
check('Claude : erreur de contenu → aucune mise à l\'écart', sante.noterEchec(claude, 'Le prompt est invalide') === null && !sante.misALEcart(claude));
const r1 = sante.noterEchec(claude, 'fetch failed ECONNRESET');
check('Claude : panne réseau → écart progressif', r1?.kind === 'injoignable' && sante.etat(claude).etat === 'injoignable', JSON.stringify(r1));
sante.noterSucces('claude');

// ---------- 2. Quota : « hors service jusqu'à HH:MM » ----------
const reset = new Date(T + 2 * 3600e3).toISOString();
quotas.claude = { pct: 100, fenetre: 'Session 5 h', resetsAt: reset };
let q = sante.etat(claude);
const hm = heureTexte(Date.parse(reset), T);
check('Quota 100 % : état « quota » avec heure de remise à zéro', q.etat === 'quota' && q.libelle.includes(`hors service jusqu'à ${hm}`) && /^\d\d:\d\d$/.test(hm) && q.jusqua === reset, q.libelle);
quotas.claude = { pct: 100, fenetre: 'Semaine', resetsAt: new Date(T + 3 * 86400e3).toISOString() };
check('Remise à zéro un autre jour : le jour est indiqué', /hors service jusqu'à \S+\.? \d\d:\d\d/.test(sante.etat(claude).libelle), sante.etat(claude).libelle);
quotas.claude = { pct: 100, fenetre: 'Semaine' };
check('Remise à zéro inconnue : dit « inconnue »', /remise à zéro inconnue/.test(sante.etat(claude).libelle) && sante.etat(claude).jusqua === null);
quotas.claude = { pct: 93, fenetre: 'Semaine' };
check('93 % : toujours disponible, avec une note', sante.etat(claude).etat === 'disponible' && /limite à 93 %/.test(sante.etat(claude).libelle));
delete quotas.claude;
// Erreur de quota renvoyée par le CLI → hors service jusqu'à la remise à zéro connue, sinon palier
quotas.antigravity = { pct: 40, fenetre: 'Semaine', resetsAt: new Date(T + 3600e3).toISOString() };
// 30/11 : un 429 « trop de requêtes » avec une fenêtre à 40 % est une limite PASSAGÈRE (30 s), pas le quota de la semaine.
const rl = sante.noterEchec(gem, 'Rate limit exceeded (429)');
check('429 en rafale (fenêtre à 40 %) : limite passagère de 30 s, pas « quota »', rl?.kind === 'limite' && rl.jusqua === T + 30e3 && sante.etat(gem).etat === 'limite' && /limite passagère/.test(sante.etat(gem).libelle), JSON.stringify(rl));
sante.noterSucces('antigravity');
const rq = sante.noterEchec(gem, 'Quota exceeded: usage limit reached');
check('Erreur de quota : état « quota » jusqu\'à la remise à zéro connue', rq?.kind === 'quota' && rq.jusqua === T + 3600e3 && sante.etat(gem).etat === 'quota', JSON.stringify(rq));
T += 3601e3; check('Heure passée : de nouveau disponible', sante.etat(gem).etat === 'disponible');
delete quotas.antigravity;
blocs.claude = { jusqua: T + 600e3, raison: 'dépassement payant' };
check('Blocage du runner (dépassement) : hors service avec la raison', sante.etat(claude).etat === 'quota' && /dépassement payant/.test(sante.etat(claude).libelle));
delete blocs.claude;

// ---------- 3. Lent ----------
sante.noterSucces('claude', 22000);
check('Première réponse en 22 s : « lent »', sante.etat(claude).etat === 'lent' && /lent \(première réponse en 22 s\)/.test(sante.etat(claude).libelle), sante.etat(claude).libelle);
T += 11 * 60e3; check('La lenteur est oubliée après 10 min', sante.etat(claude).etat === 'disponible');
sante.noterSucces('claude', 2000); check('Réponse rapide : disponible', sante.etat(claude).etat === 'disponible');

// ---------- 4. Chaînes automatiques ----------
const ch = (...ps) => ps.map(p => ({ provider: p, model: '' }));
let o = sante.ordonner(ch(claude, gem, lm));
check('Tous disponibles : ordre inchangé', o.chain.map(c => c.provider.id).join() === 'claude,antigravity,lmstudio' && !o.ecartes.length);
sante.noterSucces('claude', 25000);
o = sante.ordonner(ch(claude, gem, lm));
check('Claude lent : passe après les disponibles', o.chain.map(c => c.provider.id).join() === 'antigravity,lmstudio,claude', o.chain.map(c => c.provider.id).join());
sante.noterSucces('claude', 1000);
sante.noterEchec(lm, 'serveur injoignable');
o = sante.ordonner(ch(claude, gem, lm));
check('LM Studio éteint : passé en dernier (le premier disponible est choisi)', o.chain.map(c => c.provider.id).join() === 'claude,antigravity,lmstudio' && o.ecartes[0]?.provider.id === 'lmstudio', JSON.stringify(o.ecartes.map(x => x.provider.id)));
quotas.claude = { pct: 100, fenetre: 'Session 5 h', resetsAt: new Date(T + 3600e3).toISOString() };
o = sante.ordonner(ch(claude, gem, lm));
check('Claude épuisé + LM Studio éteint : Gemini en tête', o.chain[0].provider.id === 'antigravity' && o.ecartes.length === 2);
sante.noterEchec(gem, 'ECONNRESET');
o = sante.ordonner(ch(claude, gem, lm));
check('Rien de disponible : la chaîne est rendue intacte (le runner essaiera)', o.chain.length === 3 && !o.ecartes.length);
delete quotas.claude; sante.noterSucces('antigravity'); sante.noterSucces('lmstudio');
// Chaîne « local:auto » : le local éteint passe après l'autre
const lm2 = { id: 'ollama', nom: 'Ollama', local: true };
sante.noterEchec(lm, 'x');
o = sante.ordonner(ch(lm, lm2));
check('Locaux : celui qui est éteint passe après', o.chain.map(c => c.provider.id).join() === 'ollama,lmstudio');
sante.noterSucces('lmstudio');

// ---------- 5. Sonde de 3 s ----------
{
  const s2 = createSante({ sondeMs: 150 });
  const lent = { id: 'l', nom: 'Local lent', local: true, sonde: () => new Promise(() => {}) };
  const t0 = Date.now(); const r = await s2.sonder(lent);
  check('Sonde bloquée : abandonnée au délai (pas de blocage), local mis à l\'écart', !r.ok && Date.now() - t0 < 1000 && /pas de réponse/.test(r.detail) && s2.etat(lent).etat === 'injoignable', `${Date.now() - t0} ms ${r.detail}`);
  const vif = { id: 'v', nom: 'Local', local: true, sonde: async () => ({ ok: true, models: ['m1'], contexte: 16384, charge: ['m1'] }) };
  await s2.sonder(vif);
  const ev = s2.etat(vif);
  check('Sonde réussie : fenêtre de contexte réelle gardée', ev.etat === 'disponible' && ev.contexte === 16384 && /contexte 16 k chargé/.test(ev.libelle), ev.libelle);
  const ee = await s2.etatsComplets([vif, lent]);
  check('etatsComplets : renvoie un état par fournisseur', ee.length === 2 && ee[0].contexte === 16384);
}

// ---------- 6. Sonde réelle du fournisseur local (faux LM Studio) ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre(), nu: await portLibre() };
let allume = true, posts = 0, catalogueVide = false;
const chemins = [];
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  chemins.push(`${req.method} ${req.url}`);
  if (req.method === 'POST') posts++;
  if (!allume) { res.writeHead(503); return res.end('éteint'); }
  const js = x => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(x)); };
  if (req.url === '/api/v0/models') return js({ data: catalogueVide ? [] : [{ id: 'qwen-gros', type: 'llm', state: 'loaded', loaded_context_length: 32768, max_context_length: 131072 }, { id: 'autre', type: 'llm', state: 'not-loaded', max_context_length: 8192 }, { id: 'emb', type: 'embeddings', state: 'loaded' }] });
  if (req.url.endsWith('/models')) return js({ data: catalogueVide ? [] : [{ id: 'faux' }] });
  const j = JSON.parse(b || '{}');
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'pong local' } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
  js({ choices: [{ message: { role: 'assistant', content: 'pong local' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
}).listen(P.modele, '127.0.0.1');
// Serveur « nu » (sans API native) : Ollama ou LM Studio ancien
const nu = http.createServer((req, res) => { if (req.url.endsWith('/models') && !req.url.includes('/api/v0')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'llama' }] })); } res.writeHead(404); res.end(); }).listen(P.nu, '127.0.0.1');
{
  const loc = createOpenAILocal({ id: 'lmstudio', nom: 'LM Studio', url: `http://127.0.0.1:${P.modele}/v1`, local: true });
  const r = await loc.sonde({ timeout: 3000 });
  check('Sonde LM Studio : modèles et contexte du modèle CHARGÉ (embeddings ignorés)', r.ok && r.contexte === 32768 && r.charge.join() === 'qwen-gros' && r.models.join() === 'qwen-gros,autre', JSON.stringify(r));
  check('Sonde : uniquement des lectures (aucun POST, donc aucun modèle chargé)', posts === 0 && chemins.every(c => c.startsWith('GET ')), chemins.join(' | '));
  const rn = await createOpenAILocal({ id: 'ollama', nom: 'Ollama', url: `http://127.0.0.1:${P.nu}/v1`, local: true }).sonde();
  check('Sans API native : repli sur /v1/models, contexte inconnu', rn.ok && rn.contexte === null && rn.models.join() === 'llama', JSON.stringify(rn));
  catalogueVide = true;
  const vide = await loc.status();
  const sondeVide = await loc.sonde();
  check('Serveur joignable sans modèle de conversation', vide.joignable && !vide.ok && vide.models.length === 0 && sondeVide.joignable && !sondeVide.ok, JSON.stringify({ vide, sondeVide }));
  catalogueVide = false;
  allume = false;
  const t0 = Date.now(); const rk = await loc.sonde({ timeout: 3000 });
  check('Serveur en erreur : sonde ko, détaillée, rapide', !rk.ok && /erreur|injoignable/.test(rk.detail) && Date.now() - t0 < 1500, JSON.stringify(rk));
  const mort = await createOpenAILocal({ id: 'x', nom: 'X', url: `http://127.0.0.1:${await portLibre()}/v1`, local: true }).sonde({ timeout: 3000 });
  check('Serveur éteint (connexion refusée) : ko aussitôt', !mort.ok && /injoignable/.test(mort.detail), JSON.stringify(mort));
  allume = true;
}

// ---------- 7. Route API et bout à bout (serveur isolé) ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-sante-'));
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "claude en panne" >&2\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const fa = join(dir, 'agy'); writeFileSync(fa, '#!/bin/sh\necho "agy en panne" >&2\nexit 1\n'); chmodSync(fa, 0o755);
const HOME = join(dir, 'home'); mkdirSync(HOME);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_AGY: fa, JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_TEST_PALIERS_KO_MS: '6000,12000', JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
const B = `http://127.0.0.1:${P.srv}`;
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
try {
  await attendreServeur(B + '/api/login/etat');
  const sans = await fetch(B + '/api/sante/fournisseurs');
  check('Route protégée : refusée sans connexion', sans.status === 401 || sans.status === 403, sans.status);
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  let r = await f('/api/sante/fournisseurs');
  const lmE = r.fournisseurs?.find(x => x.id === 'lmstudio');
  check('API : un état par fournisseur, avec libellé', r.status === 200 && r.fournisseurs?.length >= 3 && r.fournisseurs.every(x => x.etat && x.libelle && x.nom), JSON.stringify(r).slice(0, 300));
  check('API : LM Studio disponible, contexte réel 32768 lu', lmE?.etat === 'disponible' && lmE.contexte === 32768, JSON.stringify(lmE));
  allume = false;
  r = await f('/api/sante/fournisseurs?sonde=1');
  const lmK = r.fournisseurs.find(x => x.id === 'lmstudio');
  check('API : LM Studio éteint → « injoignable » avec heure de nouvelle tentative', lmK?.etat === 'injoignable' && lmK.jusqua && /ne répond pas/.test(lmK.libelle), JSON.stringify(lmK));
  // Auto : Claude et Gemini en panne (faux binaires), LM Studio éteint → la chaîne le sait, rien ne le re-sonde pendant l'écart.
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Santé', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const avant = chemins.length;
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'auto' } });
  let msgs = []; for (let i = 0; i < 120; i++) { const th = await f(`/api/threads/${t.id}`); msgs = (th.messages || []).filter(m => m.role === 'assistant'); if (msgs.length && !th.occupe) break; await pause(250); }
  check('Auto avec LM Studio mis à l\'écart : aucune nouvelle sonde envoyée au PC éteint', chemins.slice(avant).length === 0, chemins.slice(avant).join(' | '));
  allume = true;
  await pause(6500);
  r = await f('/api/sante/fournisseurs?sonde=1');
  check('LM Studio rallumé : de nouveau disponible', r.fournisseurs.find(x => x.id === 'lmstudio')?.etat === 'disponible');
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); modele.close(); modele.closeAllConnections?.(); nu.close();
  await pause(800);
  if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
