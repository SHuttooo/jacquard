// « Auto » par fournisseur (27/11) : classement de difficulté sans appel de modèle, choix du modèle de Claude / Google /
// Local selon ce classement, mémorisation du choix « x:auto » et vrai modèle gardé sur chaque réponse.
// Faux binaires seulement (agy, claude, LM Studio) : aucun appel de modèle réel.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { classerDifficulte, famillesParNiveau, choisirAuto } from '../server/difficulte.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- 1. Classement ----------
const cas = [
  ['Salut', 'simple'], ['merci !', 'simple'], ['ok vas-y', 'simple'], ['Quelle heure est-il ?', 'simple'],
  ['Pourquoi le ciel est bleu ?', 'courant'],
  ['Écris un script Python qui trie mes fichiers', 'courant'],
  ["Salut, est-ce que tu sais du coup quel type de NAS j'ai ? Et j'hésite pour pouvoir faire des sauvegardes d'avoir un autre serveur sur un autre endroit, d'acheter un nouveau NAS. Est-ce que tu peux me conseiller un autre NAS ?", 'courant'],
  ['Fais un audit complet de la sécurité de Jacquard', 'difficile'],
  ['Explique étape par étape comment démontrer le théorème de Lyapunov pour ce système', 'difficile'],
  ['Conçois une architecture de sauvegarde pour mon NAS et compare trois solutions', 'difficile'],
];
for (const [t, n] of cas) { const c = classerDifficulte({ texte: t }); check(`« ${t.slice(0, 45)} » → ${n}`, c.niveau === n, `${c.niveau} ${c.raisons.join('; ')}`); }
check('Mots accentués reconnus (« sécurité », « Écris »)', /sécurité/.test(classerDifficulte({ texte: 'la sécurité' }).raisons.join()) && /écris/.test(classerDifficulte({ texte: 'Écris ça' }).raisons.join()));
check('« commentaire » ne compte pas comme « comment »', !/comment/.test(classerDifficulte({ texte: 'un commentaire' }).raisons.join()));
check('Code collé : plus difficile', classerDifficulte({ texte: 'Regarde ça :\n```js\nconst x = 1;\n```' }).score > classerDifficulte({ texte: 'Regarde ça' }).score);
check('Mode Tâche : plus difficile', classerDifficulte({ texte: 'Range le dossier', tache: true }).score > classerDifficulte({ texte: 'Range le dossier' }).score);

// ---------- 2. Familles Gemini (liste réelle d'« agy models » du 27/11) ----------
const fam = {
  'gemini-4-neon': { niveaux: ['high', 'xhigh', 'medium', 'low'] }, 'gemini-4-carbon': { niveaux: ['medium', 'high', 'low'] },
  'gemini-4-argon': { niveaux: ['medium', 'high', 'low'] }, 'gemini-4-hydrogen': { niveaux: ['high', 'xhigh', 'medium', 'low'] },
  'gemini-3.8-flash': { niveaux: ['high', 'medium', 'low'] },
};
const fp = famillesParNiveau(fam);
check('Gemini : léger = Flash, courant = Argon, difficile = Neon', fp.simple === 'gemini-3.8-flash' && fp.courant === 'gemini-4-argon' && fp.difficile === 'gemini-4-neon', JSON.stringify(fp));
check('Gemini : surcharge par la config (auto:)', famillesParNiveau(fam, { difficile: 'gemini-4-hydrogen' }).difficile === 'gemini-4-hydrogen');
check('Gemini : une seule famille → toujours elle', Object.values(famillesParNiveau({ 'gemini-x': { niveaux: ['high'] } })).every(v => v === 'gemini-x'));

// ---------- 3. Choix ----------
{
  let a = await choisirAuto('claude:auto', { texte: 'Salut' });
  check('Claude Auto, simple → Haiku, effort bas', a.sel === 'claude:haiku' && a.effort === 'low', JSON.stringify(a));
  a = await choisirAuto('claude:auto', { texte: 'Pourquoi le ciel est bleu ?' });
  check('Claude Auto, courant → Sonnet, effort moyen', a.sel === 'claude:sonnet' && a.effort === 'medium', JSON.stringify(a));
  a = await choisirAuto('claude:auto', { texte: 'Fais un audit complet de la sécurité de Jacquard', effort: 'max' });
  check('Claude Auto, difficile → Opus ; effort choisi par l’utilisateur gardé', a.sel === 'claude:opus' && a.effort === 'max', JSON.stringify(a));
  const g = { type: 'agy-cli', status: async () => ({ ok: true, familles: fam }) };
  a = await choisirAuto('antigravity:auto', { texte: 'Salut', providers: { antigravity: g } });
  check('Google Auto, simple → Flash, effort bas', a.sel === 'antigravity:gemini-3.8-flash' && a.effort === 'low', JSON.stringify(a));
  a = await choisirAuto('local:auto', { texte: 'Fais un audit complet' });
  check('Local Auto → la chaîne des modèles locaux', a.sel === 'local:auto', JSON.stringify(a));
}

// ---------- 4. Bout à bout (instance isolée) ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-autof-'));
const fauxAgy = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('9.9.9'); process.exit(0); }
if (a[0] === 'models') { console.log(${JSON.stringify(Object.keys(fam).flatMap(f => fam[f].niveaux.map(n => `${f}-${n}\t${f} (${n})`)).join('\n'))}); process.exit(0); }
let e = ''; process.stdin.on('data', d => e += d); process.stdin.on('end', () => {
  const m = a.includes('--model') ? a[a.indexOf('--model') + 1] : 'defaut';
  console.log(JSON.stringify({ event: 'result', result: { conversation_id: 'c-' + Date.now(), status: 'SUCCESS', response: 'gemini modele:' + m, usage: {} } }));
});
`;
const fa = join(dir, 'agy'); writeFileSync(fa, fauxAgy); chmodSync(fa, 0o755);
const bin = join(dir, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "pas de claude ici" >&2\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
  const j = JSON.parse(b || '{}');
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'pong local' } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong local' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
}).listen(P.modele, '127.0.0.1');
const B = `http://127.0.0.1:${P.srv}`;
const HOME = join(dir, 'home'); mkdirSync(HOME);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_AGY: fa, JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 150; i++) { m = ((await f(`/api/threads/${tid}`)).messages || []).filter(x => x.role === 'assistant'); if (m.length >= n) break; await pause(200); } return m; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Auto', rediger: false } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  for (const v of ['claude:auto', 'antigravity:auto', 'local:auto']) {
    const r = await f(`/api/threads/${t.id}`, { method: 'PATCH', body: { choix_modele: v } });
    check(`Choix « ${v} » accepté et mémorisé`, r.choix_modele === v, JSON.stringify(r));
  }
  // Google Auto : une question simple part sur Flash (niveau low), une difficile sur Neon (niveau high).
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Salut', sel: 'antigravity:auto' } });
  let m = await reponses(t.id, 1);
  check('Google Auto, « Salut » → gemini-3.8-flash-low', /modele:gemini-3\.8-flash-low/.test(m[0]?.content || ''), m[0]?.content || errSrv.slice(-500));
  check('Réponse étiquetée avec le vrai modèle (pas « auto »)', m[0]?.author === 'antigravity' && m[0]?.model === 'gemini-3.8-flash', `${m[0]?.author} ${m[0]?.model}`);
  let th = (await f(`/api/threads/${t.id}`)).thread;
  check('Fil : choix « antigravity:auto » gardé, dernier modèle = Flash (pour l’étiquette du bouton)', th.choix_modele === 'antigravity:auto' && th.provider === 'antigravity' && th.model === 'gemini-3.8-flash', JSON.stringify(th).slice(0, 300));
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Fais un audit complet de la sécurité de Jacquard et conçois une architecture plus robuste', sel: 'antigravity:auto' } });
  m = await reponses(t.id, 2);
  check('Google Auto, audit → gemini-4-neon-high', /modele:gemini-4-neon-high/.test(m[1]?.content || ''), m[1]?.content);
  // Effort choisi par l’utilisateur : il passe avant celui du classement.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Salut encore', sel: 'antigravity:auto', effort: 'high' } });
  m = await reponses(t.id, 3);
  check('Effort choisi gardé (Flash en high)', /modele:gemini-3\.8-flash-high/.test(m[2]?.content || ''), m[2]?.content);
  const act = JSON.stringify(await fetch(`${B}/api/activity?project=${pr.id}&thread=${t.id}`, { headers: { cookie } }).then(r => r.json()));
  check('Choix journalisé dans l’Activité (« Auto Google : demande simple → … »)', /Auto Google \/ Antigravity : demande simple → gemini-3\.8-flash/.test(act), act.slice(0, 300));
  // Local Auto : le modèle local configuré.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Bonjour', sel: 'local:auto' } });
  m = await reponses(t.id, 4);
  check('Local Auto → LM Studio', m[3]?.author === 'lmstudio' && /pong local/.test(m[3]?.content || ''), `${m[3]?.author} ${m[3]?.content}`);
  // Claude Auto sans Claude disponible : la bascule automatique (227f8f1) s'applique toujours.
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: 'Salut', sel: 'claude:auto' } });
  m = await reponses(t.id, 5);
  check('Claude Auto en panne → bascule avec la ligne ↪ (Haiku choisi d’abord)', /^↪ Claude/.test(m[4]?.content || '') && m[4]?.author !== 'claude', `${m[4]?.author} ${m[4]?.content}`);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, errSrv.slice(-600)); }
finally {
  srv.kill(); modele.close(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
