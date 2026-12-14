// « Auto » par fournisseur (27/11) : classement de difficulté sans appel de modèle, choix du modèle de Claude / Google /
// Local selon ce classement, mémorisation du choix « x:auto » et vrai modèle gardé sur chaque réponse.
// Faux binaires seulement (agy, claude, LM Studio) : aucun appel de modèle réel.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, writeFileSync, chmodSync, mkdirSync, readdirSync, readFileSync, cpSync, symlinkSync, existsSync } from 'node:fs';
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

// Dans le banc habituel, le runner ne reçoit qu'un fournisseur synthétique.
// Aucune fabrique de CLI de la machine, aucun compte ni réglage local ne sont utilisés.
if (!process.argv.includes('--http-posix')) {
  const d = mkdtempSync(join(tmpdir(), 'jacquard-auto-local-'));
  process.env.JACQUARD_TEST_DIR = d;
  const { openDb } = await import('../server/db.mjs');
  const { createRunner } = await import('../server/runner.mjs');
  const { createContexte } = await import('../server/contexte.mjs');
  const { createArchive } = await import('../server/archive.mjs');
  const YAML = (await import('yaml')).default;
  const appels = [];
  let enPanne = false;
  const local = { id: 'local-fictif', type: 'fixture', local: true, nom: 'Local de test',
    modele_defaut: 'local-test', supportsHistory: true, status: async () => ({ ok: true }),
    async *chat({ model }) {
      appels.push(model);
      if (enPanne) throw new Error('panne de la fixture locale');
      yield { type: 'text', text: 'pong local' };
      yield { type: 'done', usage: { modele_exact: model } };
    } };
  const db = openDb(join(d, 'test.db'));
  try {
    const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
    regles.roles = { chat: ['local-fictif:local-test'], sensible: ['local-fictif:local-test'] };
    const getRegles = () => regles;
    const contexte = createContexte({ root: ROOT, projetsDir: join(d, 'projets'), db, getRegles });
    const runner = createRunner({ db, root: ROOT, token: 'test-synthetique', port: 1, contexte, getRegles,
      archive: createArchive({ localDir: join(d,'archive') }),
      getProviders: () => ({ byId: { [local.id]: local }, list: [local] }),
      reglages: () => ({ preuve: { actif: false }, fin: { actif: false } }) });
    const projet = db.createProject({ name: 'Projet du compte de test' });
    const fil = db.createThread({ project_id: projet.id, title: 'Fil synthétique' });
    db.updateThread(fil.id, { choix_modele: 'local:auto' });
    await runner.runTurn({ thread: db.getThread(fil.id), sel: 'local:auto', text: 'Bonjour', author: 'test-synthetique' });
    const msg = db.listMessages(fil.id).find(x => x.role === 'assistant');
    check('Le seul fournisseur du banc a répondu', appels.join() === 'local-test' && msg?.author === local.id, msg?.author);
    check('Réponse et modèle de la fixture conservés', msg?.content === 'pong local' && msg?.model === 'local-test');
    check('Choix Auto conservé sur le fil', db.getThread(fil.id).choix_modele === 'local:auto');
    check('Une demande Codex ne dispose d’aucun fournisseur dans ce banc', (() => {
      try { runner.resolveChain('codex:auto', { role:'chat', project:projet }); return false; }
      catch (e) { return /aucun fournisseur/i.test(e.message); }
    })());
    enPanne = true;
    const second = db.createThread({ project_id: projet.id, title: 'Panne synthétique' });
    await runner.runTurn({ thread: second, sel: 'local:auto', text: 'Bonjour', author: 'test-synthetique' });
    const traces = db.raw.prepare('SELECT DISTINCT provider FROM runs WHERE thread_id = ?').all(second.id);
    check('Après la panne, chaque tentative vise la seule fixture', appels.length > 1 && traces.length === 1 && traces[0].provider === local.id, traces);
    check('Aucune autre réponse de moteur après la panne', !db.listMessages(second.id).some(m => m.role === 'assistant' && m.content === 'pong local'));
  } finally { db.raw.close(); rmSync(d, { recursive:true, force:true }); }
  console.log('Le parcours HTTP multi-fournisseur se lance séparément avec --http-posix en conteneur Linux sans réseau.');
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}

// Le parcours HTTP historique conserve les trois profils synthétiques. Sa copie
// du serveur démarre uniquement dans un conteneur jetable à réseau loopback.
// Sur les noyaux dotés du bonding, sysfs expose aussi le fichier de contrôle bonding_masters.
if (process.platform !== 'linux' || !existsSync('/.dockerenv') || readdirSync('/sys/class/net', { withFileTypes: true })
  .some(entry => entry.name !== 'lo' && !(entry.name === 'bonding_masters' && entry.isFile()))) {
  throw new Error('Le banc HTTP requiert un conteneur Docker Linux en --network none.');
}
// ---------- 4. Bout à bout (instance isolée) ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-test-autof-'));
const fauxAgy = `#!${process.execPath}
const a = process.argv.slice(2);
if (a[0] === '--version') { console.log('9.9.9'); process.exit(0); }
if (a[0] === 'models') { console.log(${JSON.stringify(Object.keys(fam).flatMap(f => fam[f].niveaux.map(n => `${f}-${n}\t${f} (${n})`)).join('\n'))}); process.exit(0); }
let e = ''; process.stdin.on('data', d => e += d); process.stdin.on('end', () => {
  if (a[0] === 'acp') {
    const req = JSON.parse(e);
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: 1, agentInfo: { version: '9.9.9' } } }));
    return;
  }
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
const racineTest = join(dir, 'application');
mkdirSync(join(racineTest, 'config'), { recursive: true });
cpSync(join(ROOT,'server'), join(racineTest,'server'), { recursive: true });
for (const fichier of readdirSync(join(ROOT,'config'))) {
  if (fichier !== 'local.yaml' && /^[\w-]+\.yaml$/.test(fichier)) cpSync(join(ROOT,'config',fichier), join(racineTest,'config',fichier));
}
symlinkSync(join(ROOT, 'node_modules'), join(racineTest, 'node_modules'), 'dir');
symlinkSync(join(ROOT, 'web'), join(racineTest, 'web'), 'dir');
const YAML = (await import('yaml')).default;
const cheminRegles = join(racineTest, 'config', 'regles.yaml');
const regles = YAML.parse(readFileSync(cheminRegles, 'utf8'));
regles.roles.chat = ['claude:haiku', 'antigravity:gemini-3.8-flash', 'lmstudio:faux'];
writeFileSync(cheminRegles, YAML.stringify(regles));
const catalogue = YAML.parse(readFileSync(join(racineTest, 'config','fournisseurs.yaml'),'utf8'));
catalogue.fournisseurs = catalogue.fournisseurs.filter(p => ['lmstudio','antigravity','claude'].includes(p.id));
for (const p of catalogue.fournisseurs) {
  p.actif = true;
  if (p.id === 'claude') p.commande = join(bin,'claude');
  if (p.id === 'antigravity') p.commande = fa;
  if (p.id === 'lmstudio') { p.url = `http://127.0.0.1:${P.modele}/v1`; p.demarrage = ''; }
}
writeFileSync(join(racineTest,'config','fournisseurs.yaml'), YAML.stringify(catalogue));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(racineTest, 'server', 'index.mjs')], {
  env: { HOME, USERPROFILE: HOME, CODEX_HOME: join(HOME,'.codex'), LANG:'C.UTF-8', PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_AGY: fa, JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${method} ${p} : HTTP ${r.status} ${JSON.stringify(j)}`); return { status: r.status, ...j }; };
const reponses = async (tid, n) => {
  const fin = Date.now() + 30e3; let vue, m = [];
  do {
    vue = await f(`/api/threads/${tid}`);
    m = (vue.messages || []).filter(x => x.role === 'assistant');
    // Une réponse peut être publiée avant la fin du tour : ne pas mettre la suivante en file par accident.
    if (m.length >= n && !vue.occupe) return m;
    await pause(200);
  } while (Date.now() < fin);
  throw new Error(`Réponse ${n} absente ou tour non terminé : ${JSON.stringify({ recues: m.length, occupe: vue?.occupe, dernier: m.at(-1)?.content })}`);
};
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const ids = (await f('/api/providers')).fournisseurs.map(p => p.id).sort();
  if (ids.join(',') !== 'antigravity,claude,lmstudio') throw new Error('Catalogue du banc inattendu');
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Auto', rediger: false } })).project;
  // Ce banc mesure le choix du fournisseur du fil, pas sa supervision : chaque compte rendu au
  // Pilote consommerait aussi un appel Agy et remplirait la protection par minute après deux tours.
  // Garder la protection réelle ; isoler uniquement ce fil synthétique des réveils du Pilote.
  const t = await f('/api/threads', { method: 'POST', body: { project_id: pr.id, hors_pilote: true } });
  if (!t.hors_pilote) throw new Error('Le fil de choix fournisseur doit rester hors Pilote.');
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
  check('Claude Auto en panne → bascule avec la ligne ↪ (Haiku choisi d’abord)', /^↪ Claude/.test(m[4]?.content || '') && ['antigravity', 'lmstudio'].includes(m[4]?.author) && /gemini modele:|pong local/.test(m[4]?.content || ''), `${m[4]?.author} ${m[4]?.content}`);
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, errSrv.slice(-600)); }
finally {
  srv.kill(); modele.close(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
