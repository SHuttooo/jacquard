// Trois idées reprises de T3 Code (30/11) — sans aucun appel payant :
//   1. Modifs d'un fil : diff lisible (fichier par fichier, +/−, gros fichiers repliés, sensibles masqués), « Valider »
//      (commit local sur la branche du fil), « Ouvrir la PR » par la carte d'accord SEULEMENT (contenu figé ; jamais sans
//      clic : ni par la phrase « ok Qn », ni par un agent, ni si la branche a bougé ; jeton jamais montré).
//   2. Changement de modèle en plein fil : mesure de l'ancien comportement (JACQUARD_BASCULE_ANCIEN=1), puis le nouveau : le
//      second modèle (faux) cite un fait donné au tout début ; repère « ↔ passé à … » dans le fil.
//   3. Demandes d'un sous-fil remontées dans les fils parents (plusieurs niveaux), une seule décision, plus rien une fois
//      traitée.
// Copie isolée de Jacquard (dossier temporaire), faux modèle local (LM Studio), faux Codex (programme local), fausse forge.
// Usage : node --no-warnings scripts/test-idees-t3.mjs
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync, symlinkSync, existsSync, chmodSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import { attendreServeur } from './lib-test-serveur.mjs';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-idees-t3-'));
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@t' };
const g = (args, cwd) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tg = (args, cwd) => { try { return g(args, cwd); } catch { return null; } };
const MESURES = {};

// ======================= 1. Modules (sans serveur) =======================
const { lireDiff, messagePropose, forgeDe, sansIdentifiants, SENSIBLE, brancheFil } = await imp('modifs-fil.mjs');
const { remonteeDe, chaineParents } = await imp('remontee-accords.mjs');
const { resumerAccord } = await imp('resume-accord.mjs');
{
  const d = lireDiff(['diff --git a/a.txt b/a.txt', 'index 1..2 100644', '--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,3 @@ titre', ' un', '-deux', '+DEUX', ' trois',
    'diff --git a/n.md b/n.md', 'new file mode 100644', '--- /dev/null', '+++ b/n.md', '@@ -0,0 +1,2 @@', '+x', '+y',
    'diff --git a/v.txt b/w.txt', 'similarity index 90%', 'rename from v.txt', 'rename to w.txt', 'diff --git a/i.png b/i.png', 'Binary files a/i.png and b/i.png differ'].join('\n'));
  check('Diff : fichier par fichier, ajouts et retraits comptés', d.length === 4 && d[0].ajouts === 1 && d[0].retraits === 1 && d[0].blocs[0].lignes.length === 4);
  check('Diff : numéros de ligne avant/après', d[0].blocs[0].lignes[1].a === 2 && d[0].blocs[0].lignes[2].b === 2);
  check('Diff : nouveau fichier, renommage, binaire', d[1].cree && d[1].ajouts === 2 && d[2].renomme && d[2].rel === 'w.txt' && d[2].ancien === 'v.txt' && d[3].binaire);
  const gros = lireDiff(['diff --git a/g b/g', '--- a/g', '+++ b/g', '@@ -1,0 +1,400 @@', ...Array.from({ length: 400 }, (_, i) => `+l${i}`)].join('\n'));
  check('Diff : gros fichier replié par défaut (> 300 lignes changées)', gros[0].replie && gros[0].ajouts === 400);
  const enorme = lireDiff(['diff --git a/h b/h', '@@ -1,0 +1,3000 @@', ...Array.from({ length: 3000 }, (_, i) => `+l${i}`)].join('\n'));
  check('Diff : affichage tronqué au-delà de 1500 lignes, compteur exact', enorme[0].tronque && enorme[0].ajouts === 3000 && enorme[0].blocs[0].lignes.length === 1500);
  check('Message proposé : ligne « Commit proposé : » de l’agent', messagePropose([{ role: 'assistant', author: 'claude', content: 'Fait.\n\nCommit proposé : Ajoute la vue des modifs' }]).message === 'Ajoute la vue des modifs');
  check('Message proposé : sinon tiré de la dernière réponse', messagePropose([{ role: 'assistant', author: 'claude', content: '## Corrige le calcul du couple\nDétails…' }]).source === 'bilan');
  check('Message proposé : sinon Jacquard (titre + nombre de fichiers)', /2 fichiers modifiés/.test(messagePropose([], { titreFil: 'Essai', fichiers: [1, 2] }).message));
  check('Forge : GitHub reconnu (https et ssh), dépôt propriétaire/nom', forgeDe('https://github.com/moi/projet.git').type === 'github' && forgeDe('git@github.com:moi/projet.git').depot === 'moi/projet');
  const fj = forgeDe('http://100.64.0.10:3030/proprio/jacquard.git');
  check('Forge : Forgejo par défaut, API déduite de l’adresse', fj.type === 'forgejo' && fj.api === 'http://100.64.0.10:3030/api/v1' && fj.depot === 'proprio/jacquard');
  check('Forge : identifiants retirés de l’adresse montrée', sansIdentifiants('https://moi:SECRET@github.com/a/b.git') === 'https://github.com/a/b.git');
  check('Fichiers sensibles reconnus (.env, credentials, clés)', ['.env', 'config/.env.local', 'a/credentials.json', 'id_rsa', 'cle.pem'].every(f => SENSIBLE.test(f)) && !SENSIBLE.test('src/env.mjs'));
  check('Branche du fil : fil/<8 premiers caractères>', brancheFil('abcdef12-3456') === 'fil/abcdef12');
  const r = resumerAccord({ outil: 'ouvrir_pr', input: { branche: 'fil/x', commit: 'abcdef1234', hote: 'forge', titre: 'T', base: 'main', depot: 'a/b', forge: 'forgejo', commits: 2, stat: '1 file changed' } });
  check('Résumé de carte PR : faits tirés de l’action figée (réseau, commit, base)', r.categories.includes('reseau') && r.faits.some(f => /abcdef12/.test(f.texte)) && /PR vers main/.test(r.phrase));
  const fils = { a: { id: 'a', title: 'Haut' }, b: { id: 'b', title: 'Milieu', parent_thread_id: 'a' }, c: { id: 'c', title: 'Bas', parent_thread_id: 'b' }, x: { id: 'x', parent_thread_id: 'x' } };
  const fdb = { getThread: id => fils[id] || null, raw: { prepare: () => ({ get: () => null, all: () => [] }) } };
  check('Remontée : chaîne des parents jusqu’au premier niveau', JSON.stringify(chaineParents(fdb, 'c').map(x => x.id)) === '["b","a"]' && remonteeDe(fdb, 'c').sous_fil.niveau === 2);
  check('Remontée : rien pour un fil de premier niveau, pas de boucle infinie', remonteeDe(fdb, 'a') === null && chaineParents(fdb, 'x').length === 0);
}

// ======================= 2. Copie isolée + faux modèles + fausse forge =======================
const PORTS = { mock: 7861, forge: 7862, ancien: 7863, nouveau: 7864 };
const FAIT = 'CASIER-4721-ZEBRE', FAIT2 = 'PORTAIL-9034-HIBOU';
const FENETRE_LOCALE = 32000; // tokens : le faux LM Studio refuse au-delà (≈ 3,5 caractères par token)
const recus = [];
const chercherFait = txt => (/QUEL CODE/.test(txt) ? (txt.match(/CASIER-\d{4}-[A-Z]+/) || [])[0] : /QUEL PORTAIL/.test(txt) ? (txt.match(/PORTAIL-\d{4}-[A-Z]+/) || [])[0] : null);
const mock = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux-a' }, { id: 'faux-b' }] })); }
  const j = JSON.parse(body || '{}'); recus.push(j);
  const tout = (j.messages || []).map(m => String(m.content || '')).join('\n');
  if ((j.messages || []).length && tout.length / 3.5 > FENETRE_LOCALE) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { message: `context length exceeded (${Math.round(tout.length / 3.5)} > ${FENETRE_LOCALE} tokens)` } })); }
  const dernier = String((j.messages || []).filter(m => m.role === 'user').at(-1)?.content || '');
  let texte = 'Noté.';
  if (/QUEL (CODE|PORTAIL)/.test(dernier)) { const f = chercherFait(dernier.split('<etat_actuel>')[0] + '\n' + tout); texte = f ? `Le code est ${f}.` : 'Je ne le trouve pas dans ce fil.'; }
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texte } }] })}\n\ndata: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: texte } }], usage: { prompt_tokens: 100, completion_tokens: 2 } }));
});
await new Promise(r => mock.listen(PORTS.mock, '127.0.0.1', r));
// Fausse forge (Forgejo) : note chaque demande de PR (en-têtes compris).
const forge = [];
const forgeSrv = http.createServer(async (req, res) => { let body = ''; for await (const c of req) body += c; forge.push({ url: req.url, methode: req.method, auth: req.headers.authorization || '', corps: (() => { try { return JSON.parse(body); } catch { return body; } })() }); res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ number: 7, html_url: 'http://forge.test/proprio/essai/pulls/7' })); });
await new Promise(r => forgeSrv.listen(PORTS.forge, '127.0.0.1', r));
// Faux Codex : « codex exec --json » (programme local), réponse tirée de ce qu'il reçoit ; garde chaque entrée.
const fauxCodex = join(tmp, 'faux-codex.mjs'), entreesCodex = join(tmp, 'codex-entrees.jsonl');
writeFileSync(fauxCodex, `#!/usr/bin/env node
const fs = require('node:fs');
const a = process.argv.slice(2);
if (a[0] === 'login') { console.error('Logged in using ChatGPT'); process.exit(0); }
let input = ''; process.stdin.on('data', d => input += d); process.stdin.on('end', () => {
  const reprise = a[1] === 'resume' ? a[2] : null;
  fs.appendFileSync(${JSON.stringify(entreesCodex)}, JSON.stringify({ reprise, taille: input.length, input }) + '\\n');
  const i = input.lastIndexOf('<nouveau_message>'), question = i >= 0 ? input.slice(i) : input;
  const q = /QUEL CODE/.test(question) ? (input.match(/CASIER-\\d{4}-[A-Z]+/) || [])[0] : /QUEL PORTAIL/.test(question) ? (input.match(/PORTAIL-\\d{4}-[A-Z]+/) || [])[0] : 'x';
  const texte = q === 'x' ? 'Noté.' : q ? 'Le code est ' + q + '.' : 'Je ne le trouve pas dans ce fil.';
  console.log(JSON.stringify({ type: 'thread.started', thread_id: reprise || 'session-codex-1' }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: texte } }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: Math.round(input.length / 3.5), output_tokens: 5 } }));
});
`.replace("const fs = require('node:fs');", "import fs from 'node:fs';"));
chmodSync(fauxCodex, 0o755);

const app = join(tmp, 'app');
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(ROOT, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(ROOT, 'package.json'), join(app, 'package.json'));
const nm = [join(ROOT, 'node_modules'), join(ROOT, '..', '..', 'node_modules'), join(ROOT, '..', '..', '..', 'node_modules')].find(existsSync);
symlinkSync(nm, join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({
  jacquard: { dossier_central: null, archive_nas: null, profil: [] },
  fournisseurs: { lmstudio: { url: `http://127.0.0.1:${PORTS.mock}/v1`, demarrage: '', modele_defaut: 'faux-a', fenetre: FENETRE_LOCALE, prompt: 'court' }, ollama: { actif: false }, codex: { commande: fauxCodex, modeles: ['faux-c'], modele_defaut: 'faux-c' }, antigravity: { actif: false }, claude: { actif: false } },
  pr: { forges: [{ url_contient: 'distant.git', type: 'forgejo', api: `http://127.0.0.1:${PORTS.forge}/api/v1`, depot: 'proprio/essai', jeton: 'jeton-forge-secret-42', nom: 'forge de test' }] },
}));
{
  const R = YAML.parse(readFileSync(join(app, 'config', 'regles.yaml'), 'utf8'));
  for (const k of Object.keys(R.roles)) R.roles[k] = ['lmstudio:faux-a'];
  R.contexte_projet = { actif: false };
  writeFileSync(join(app, 'config', 'regles.yaml'), YAML.stringify(R));
}

function serveur(port, data, extra = {}) {
  const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(port), JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: 'jeton-agent-test', ...extra };
  delete env.ANTHROPIC_API_KEY; delete env.OPENAI_API_KEY; delete env.FORGEJO_TOKEN; delete env.GITHUB_TOKEN; delete env.JACQUARD_SUGGESTION;
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'], cwd: app });
  let log = ''; p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
  const B = `http://127.0.0.1:${port}`; let cookie = '';
  const f = async (chemin, { method = 'GET', body, sansCookie = false, jetonAgent = false } = {}) => {
    const r = await fetch(B + chemin, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie && !sansCookie ? { cookie } : {}), ...(jetonAgent ? { 'x-jacquard-token': 'jeton-agent-test' } : {}) }, body: body && JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc && !sansCookie) cookie = sc.split(';')[0];
    const brut = await r.text(); let j; try { j = JSON.parse(brut); } catch { j = {}; }
    return Object.assign(Array.isArray(j) ? { liste: j } : j, { _status: r.status, _brut: brut });
  };
  const ecrire = async fn => { const { DatabaseSync } = await import('node:sqlite'); const d = new DatabaseSync(join(data, 'jacquard.db')); try { return fn(d); } finally { d.close(); } };
  return { p, f, ecrire, B, log: () => log, arreter: async () => { p.kill(); await sleep(800); } };
}
const attendreFin = async (S, tid, n) => { let d; for (let i = 0; i < 160; i++) { d = await S.f(`/api/threads/${tid}`); if (!d.occupe && (d.messages || []).filter(m => m.role === 'assistant').length >= n) return d; await sleep(250); } return d; };
const envoyer = async (S, tid, text, sel, n) => { await S.f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text, sel } }); return attendreFin(S, tid, n); };
const derniere = d => (d.messages || []).filter(m => m.role === 'assistant').at(-1)?.content || '';
const longTexte = i => `Message de travail n° ${i} : ` + 'discussion détaillée du projet, hypothèses, essais et résultats intermédiaires. '.repeat(40);

// ---------- Idée 2 : changement de modèle (mesure de l'ancien, puis le nouveau) ----------
async function scenarioBascule(mode) {
  const data = join(tmp, `data-${mode}`); mkdirSync(data, { recursive: true });
  try { rmSync(entreesCodex, { force: true }); } catch {}
  const S = serveur(mode === 'ancien' ? PORTS.ancien : PORTS.nouveau, data, mode === 'ancien' ? { JACQUARD_BASCULE_ANCIEN: '1' } : {});
  const out = {};
  try {
    await attendreServeur(S.B + '/api/login/etat');
    await S.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' } });
    const pr = (await S.f('/api/projects', { method: 'POST', body: { name: `Bascule ${mode}`, rediger: false } })).project;
    const t = await S.f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
    await S.f(`/api/threads/${t.id}`, { method: 'PATCH', body: { title: 'Fil de bascule' } });
    // a) Le fil commence sous le modèle local A ; le fait est donné au tout début, au milieu d'un long message.
    await envoyer(S, t.id, `${'Contexte du projet. '.repeat(30)}Retiens bien : le code du casier est ${FAIT}. ${'Suite des explications. '.repeat(30)}`, 'lmstudio:faux-a', 1);
    // b) Le fil s'allonge (≈ 60 messages, ≈ 50 k tokens) sous le même modèle.
    await S.ecrire(d => { const now = new Date().toISOString(); for (let i = 0; i < 60; i++) d.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(`r${mode}${i}`, t.id, i % 2 ? 'assistant' : 'user', i % 2 ? 'lmstudio' : 'proprio', i % 2 ? 'faux-a' : null, longTexte(i), now); });
    // c) Bascule vers Codex (faux) : session neuve.
    let d = await envoyer(S, t.id, 'QUEL CODE du casier ?', 'codex:faux-c', 2);
    out.codex_neuf = derniere(d);
    out.repere = (d.messages || []).filter(m => m.role === 'evenement').map(m => m.content).filter(c => /↔/.test(c));
    // d) Retour au modèle local B (fenêtre de 32 k tokens) : tout l'historique ne tient plus.
    d = await envoyer(S, t.id, 'QUEL CODE du casier ? (modèle local)', 'lmstudio:faux-b', 3);
    out.local = derniere(d);
    out.local_taille = (() => { const r = recus.filter(x => x.model === 'faux-b').at(-1); return r ? Math.round((r.messages || []).map(m => String(m.content || '')).join('').length / 3.5) : null; })();
    // e) Sous le local, l’utilisateur donne un 2e fait dans un long message, puis le fil continue ; retour à Codex (session reprise).
    await envoyer(S, t.id, `${'Nouvelles précisions. '.repeat(30)}Autre chose à retenir : le code du portail est ${FAIT2}. ${'Et encore des détails. '.repeat(30)}`, 'lmstudio:faux-b', 4);
    await S.ecrire(d2 => { const now = new Date().toISOString(); for (let i = 0; i < 10; i++) d2.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(`s${mode}${i}`, t.id, i % 2 ? 'assistant' : 'user', i % 2 ? 'lmstudio' : 'proprio', i % 2 ? 'faux-b' : null, `Échange court n° ${i}, rien d'important ici. `.repeat(20), now); });
    d = await envoyer(S, t.id, 'QUEL PORTAIL ?', 'codex:faux-c', 6);
    out.codex_reprise = derniere(d);
    const ent = existsSync(entreesCodex) ? readFileSync(entreesCodex, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
    out.codex_entrees = ent.map(e => ({ reprise: !!e.reprise, tokens: Math.round(e.taille / 3.5) }));
    out.repere = (d.messages || []).filter(m => m.role === 'evenement').map(m => m.content).filter(c => /↔/.test(c));
  } catch (e) { out.erreur = e.message; console.log(S.log().slice(-1500)); }
  finally { await S.arreter(); }
  return out;
}

const avant = await scenarioBascule('ancien');
MESURES.ancien = avant;
console.log('MESURE (ancien comportement) :', JSON.stringify({ ...avant, codex_entrees: avant.codex_entrees }, null, 0));
const apres = await scenarioBascule('nouveau');
MESURES.nouveau = apres;
console.log('MESURE (nouveau) :', JSON.stringify(apres, null, 0));
check('Bascule local → Codex (session neuve) : le second modèle cite le fait du début', new RegExp(FAIT).test(apres.codex_neuf || ''), apres.codex_neuf);
check('Bascule Codex → local (fenêtre 32 k) : le modèle local cite le fait du début', new RegExp(FAIT).test(apres.local || ''), apres.local);
check('Bascule vers le local : la requête tient dans sa fenêtre', apres.local_taille && apres.local_taille < FENETRE_LOCALE, apres.local_taille);
check('Retour à Codex (session reprise) : il cite le fait donné sous l’autre modèle', new RegExp(FAIT2).test(apres.codex_reprise || ''), apres.codex_reprise);
check('Repère « ↔ Moteur : avant → après (raison) » dans le fil à chaque changement (3 changements)', (apres.repere || []).length === 3 && apres.repere.every(c => /^↔ Moteur : .+ → .+ \(.+\)$/.test(c)), JSON.stringify(apres.repere));
check('Mesure : l’ancien comportement perdait quelque chose (au moins un des trois cas)', !new RegExp(FAIT).test(avant.local || '') || !new RegExp(FAIT2).test(avant.codex_reprise || '') || !new RegExp(FAIT).test(avant.codex_neuf || ''), JSON.stringify(avant));

// ---------- Idées 1 et 3 : modifs, valider, PR par la carte ; remontée des demandes ----------
const data = join(tmp, 'data-modifs'); mkdirSync(data, { recursive: true });
const S = serveur(PORTS.nouveau, data);
const depot = join(tmp, 'depot'), distant = join(tmp, 'distant.git');
try {
  mkdirSync(depot, { recursive: true });
  g(['init', '-q', '-b', 'main'], depot);
  writeFileSync(join(depot, 'a.txt'), 'un\ndeux\ntrois\n'); writeFileSync(join(depot, 'gros.txt'), Array.from({ length: 500 }, (_, i) => `ligne ${i}`).join('\n') + '\n');
  g(['add', '-A'], depot); g(['commit', '-qm', 'base'], depot);
  g(['init', '-q', '--bare', distant], tmp); g(['remote', 'add', 'origin', distant], depot); g(['push', '-q', 'origin', 'main'], depot);
  await attendreServeur(S.B + '/api/login/etat');
  await S.f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' } });
  const pr = (await S.f('/api/projects', { method: 'POST', body: { name: 'Projet git', rediger: false, niveau: 'edition' } })).project;
  await S.ecrire(d => d.prepare(`UPDATE projects SET dossier = ? WHERE id = ?`).run(depot, pr.id));
  const t = await S.f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await S.f(`/api/threads/${t.id}`, { method: 'PATCH', body: { title: 'Fil de code' } });
  // L'« agent » a modifié le dépôt (on écrit directement), et propose son message.
  writeFileSync(join(depot, 'a.txt'), 'un\nDEUX\ntrois\nquatre\n');
  writeFileSync(join(depot, 'gros.txt'), Array.from({ length: 500 }, (_, i) => `LIGNE ${i}`).join('\n') + '\n');
  writeFileSync(join(depot, 'nouveau.md'), '# Nouveau\ncontenu\n');
  writeFileSync(join(depot, '.env'), 'MOT_DE_PASSE=chut\n');
  await S.ecrire(d => d.prepare(`INSERT INTO messages(uid, thread_id, role, author, model, content, created_at) VALUES ('m1', ?, 'assistant', 'lmstudio', 'faux-a', ?, ?)`).run(t.id, 'Fait : a.txt corrigé.\n\nCommit proposé : Corrige a.txt et ajoute nouveau.md', new Date().toISOString()));

  let m = await S.f(`/api/threads/${t.id}/modifs`);
  const fa = (m.fichiers || []).find(x => x.rel === 'a.txt'), fg = (m.fichiers || []).find(x => x.rel === 'gros.txt'), fn = (m.fichiers || []).find(x => x.rel === 'nouveau.md'), fe = (m.fichiers || []).find(x => x.rel === '.env');
  check('Voir les modifs : dépôt du projet reconnu, fichier par fichier', m._status === 200 && m.depot?.type === 'projet' && fa && fn && fg, JSON.stringify(m).slice(0, 300));
  check('Voir les modifs : compteur +/− par fichier et total', fa?.ajouts === 2 && fa?.retraits === 1 && m.ajouts >= 503 && m.retraits >= 501, JSON.stringify({ a: fa, t: [m.ajouts, m.retraits] }).slice(0, 300));
  check('Voir les modifs : lignes colorables (+ / −) avec numéros', fa?.blocs?.[0]?.lignes.some(l => l.t === '+' && l.l === 'DEUX') && fa.blocs[0].lignes.some(l => l.t === '-' && l.l === 'deux'));
  check('Voir les modifs : gros fichier replié, petit fichier ouvert', fg?.replie === true && fa?.replie === false);
  check('Voir les modifs : nouveau fichier non suivi montré en entier', fn?.cree && fn.ajouts === 2);
  check('Voir les modifs : fichier sensible listé sans son contenu', fe?.sensible && !(fe.blocs || []).length && !/chut/.test(m._brut));
  check('Message proposé par l’agent, repris tel quel', m.message_propose?.message === 'Corrige a.txt et ajoute nouveau.md' && m.message_propose.source === 'agent', JSON.stringify(m.message_propose));
  const res = await S.f(`/api/threads/${t.id}/modifs?resume=1`);
  check('Résumé pour le bouton (compteurs seulement)', res.nb_fichiers === 4 && !res.fichiers, JSON.stringify(res).slice(0, 200));

  let v = await S.f(`/api/threads/${t.id}/modifs/valider`, { method: 'POST', body: { message: 'Corrige a.txt' } });
  check('Valider : refusé tant qu’un fichier sensible est dans les modifs (rien commité)', v._status === 400 && /sensible/.test(v.error) && g(['rev-list', '--count', 'HEAD'], depot) === '1', JSON.stringify(v));
  rmSync(join(depot, '.env'));
  v = await S.f(`/api/threads/${t.id}/modifs/valider`, { method: 'POST', body: { message: 'Corrige a.txt et ajoute nouveau.md (modifié par l’utilisateur)' } });
  check('Valider : commit local sur la branche du fil fil/<id>, créée au premier commit', v.ok && v.branche === brancheFil(t.id) && g(['rev-parse', '--abbrev-ref', 'HEAD'], depot) === brancheFil(t.id), JSON.stringify(v));
  check('Valider : message modifié par l’utilisateur, trace « Validé-par »', /modifié par l’utilisateur/.test(g(['log', '-1', '--format=%B'], depot)) && /Validé-par: l’utilisateur/.test(g(['log', '-1', '--format=%B'], depot)));
  check('Valider : main inchangée, rien poussé', g(['rev-list', '--count', 'main'], depot) === '1' && !tg(['rev-parse', '--verify', `refs/heads/${brancheFil(t.id)}`], distant));
  m = await S.f(`/api/threads/${t.id}/modifs`);
  check('Après Valider : plus rien à valider, 1 commit du fil au-dessus de main (le diff montre la branche entière)', m.non_commite === 0 && m.nb_fichiers === 3 && m.commits?.length === 1 && m.depot.base === 'main', JSON.stringify(m).slice(0, 300));
  const ev = (await S.f(`/api/threads/${t.id}`)).messages.find(x => x.role === 'evenement' && /^Validé : commit/.test(x.content));
  check('Valider : ligne dans le fil', !!ev);

  // --- PR : carte d'accord seulement ---
  let p = await S.f(`/api/threads/${t.id}/modifs/pr`, { method: 'POST', body: { titre: 'Corrige a.txt', corps: 'Texte de la PR' } });
  const q = p.demande;
  check('Ouvrir la PR : une carte « En attente de toi » est créée, rien d’autre', p.ok && q && forge.length === 0 && !tg(['rev-parse', '--verify', `refs/heads/${brancheFil(t.id)}`], distant), JSON.stringify(p));
  let liste = (await S.f('/api/demandes')).liste || [];
  let carte = liste.find(x => x.id === q);
  check('Carte PR : « Vers l’extérieur », commit, titre et texte figés montrés', carte && /^Vers l’extérieur/.test(carte.titre) && carte.pr?.commit === g(['rev-parse', 'HEAD'], depot) && carte.pr.titre === 'Corrige a.txt' && carte.pr.corps === 'Texte de la PR' && carte.pr.base === 'main', JSON.stringify(carte).slice(0, 400));
  check('Carte PR : jamais groupable (« Tout valider » ne la prend pas), jamais « toujours »', carte && !carte.groupable && !carte.toujours);
  check('Le jeton de la forge n’apparaît nulle part dans la carte ni dans la liste', !/jeton-forge-secret-42/.test(JSON.stringify(liste)));
  // Pas de départ sans clic : phrase « ok Qn » (même tapée par l’utilisateur), agent, autre session.
  await S.f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: `ok Q${q}`, sel: 'lmstudio:faux-a' } });
  await attendreFin(S, t.id, 2);
  carte = ((await S.f('/api/demandes')).liste || []).find(x => x.id === q);
  check('Sans clic : la phrase « ok Qn » ne fait PAS partir la PR', carte?.statut === 'ouverte' && forge.length === 0 && !tg(['rev-parse', '--verify', `refs/heads/${brancheFil(t.id)}`], distant), carte?.statut);
  const msgs = (await S.f(`/api/threads/${t.id}`)).messages;
  check('Sans clic : le fil dit que seule la carte ouvre la PR', msgs.some(x => x.role === 'evenement' && /seulement d'un clic sur sa carte/.test(x.content)));
  const ag = await S.f(`/api/demandes/${q}`, { method: 'POST', body: { decision: 'oui' }, sansCookie: true, jetonAgent: true });
  const ag2 = await S.f(`/api/agent/repondre_demande`, { method: 'POST', body: { id: q, decision: 'oui' }, sansCookie: true, jetonAgent: true });
  check('Sans clic : un agent (jeton d’agent, sans session) ne peut pas valider la carte', ag._status >= 400 && ag2._status >= 400 && forge.length === 0, `${ag._status} ${ag2._status}`);
  // Contenu figé : la branche bouge après la carte → rien ne part au clic.
  writeFileSync(join(depot, 'a.txt'), 'changé après la carte\n'); g(['commit', '-qam', 'après la carte'], depot);
  let rep = await S.f(`/api/demandes/${q}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 40; i++) { carte = ((await S.f('/api/demandes')).liste || []).find(x => x.id === q); if (carte?.statut !== 'en_cours' && carte?.statut !== 'ouverte') break; await sleep(150); }
  check('Contenu figé : branche changée depuis la carte → clic refusé à l’exécution, rien ne part', rep.ok && carte?.statut === 'echec' && /a changé/.test(carte.reponse || '') && forge.length === 0 && !tg(['rev-parse', '--verify', `refs/heads/${brancheFil(t.id)}`], distant), JSON.stringify({ rep, s: carte?.statut, r: carte?.reponse }));
  // Nouvelle carte (sur le nouveau commit), clic → la PR part, une fois.
  p = await S.f(`/api/threads/${t.id}/modifs/pr`, { method: 'POST', body: { titre: 'Corrige a.txt (v2)', corps: 'Deux commits' } });
  const q2 = p.demande, sha = g(['rev-parse', 'HEAD'], depot);
  check('Avant le clic : toujours rien vers l’extérieur', forge.length === 0);
  rep = await S.f(`/api/demandes/${q2}`, { method: 'POST', body: { decision: 'oui' } });
  for (let i = 0; i < 40 && !forge.length; i++) await sleep(150);
  for (let i = 0; i < 40; i++) { carte = ((await S.f('/api/demandes')).liste || []).find(x => x.id === q2); if (carte?.statut === 'executee' || carte?.statut === 'echec') break; await sleep(150); }
  check('Clic sur la carte : branche poussée au commit figé', tg(['rev-parse', `refs/heads/${brancheFil(t.id)}`], distant) === sha);
  check('Clic sur la carte : PR ouverte sur la forge avec le titre, le texte, la tête et la base figés', forge.length === 1 && forge[0].url === '/api/v1/repos/proprio/essai/pulls' && forge[0].corps.title === 'Corrige a.txt (v2)' && forge[0].corps.body === 'Deux commits' && forge[0].corps.head === brancheFil(t.id) && forge[0].corps.base === 'main', JSON.stringify(forge));
  check('Jeton lu par le serveur au moment d’agir (en-tête de la forge), jamais dans la carte', forge[0]?.auth === 'token jeton-forge-secret-42' && !/jeton-forge-secret-42/.test(JSON.stringify((await S.f('/api/demandes')).liste)));
  check('Carte exécutée, lien de la PR dans le résultat', carte?.statut === 'executee' && /pulls\/7/.test(carte.reponse || ''), JSON.stringify(carte).slice(0, 300));
  const rep2 = await S.f(`/api/demandes/${q2}`, { method: 'POST', body: { decision: 'oui' } });
  check('Un deuxième clic ne refait rien (une seule PR)', rep2._status === 409 && forge.length === 1);
  const dj = (await S.f(`/api/threads/${t.id}`)).messages.map(x => x.content).join('\n');
  check('Aucun jeton dans le fil', !/jeton-forge-secret-42/.test(dj));
  // Code de Jacquard : jamais par ce chemin.
  const tj = await S.f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  const mj = await S.f(`/api/threads/${tj.id}/modifs`);
  check('Code de Jacquard en service : pas de « Valider » par ce chemin', !mj.depot, JSON.stringify(mj).slice(0, 200));

  // --- Idée 3 : remontée des demandes des sous-fils ---
  const P = await S.f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const C = await S.f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const G = await S.f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await S.ecrire(d => { d.prepare(`UPDATE threads SET title = 'Parent', parent_thread_id = NULL WHERE id = ?`).run(P.id); d.prepare(`UPDATE threads SET title = 'Enfant', parent_thread_id = ? WHERE id = ?`).run(P.id, C.id); d.prepare(`UPDATE threads SET title = 'Petit-enfant', parent_thread_id = ? WHERE id = ?`).run(C.id, G.id); });
  const agent = async (action, body, th) => { const r = await fetch(`${S.B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': 'jeton-agent-test' }, body: JSON.stringify({ ...body, _project: pr.id, _thread: th }) }); return r.json().catch(() => ({})); };
  const qr = await agent('demander_a_utilisateur', { type: 'question', titre: 'Quelle base de données prendre pour le banc ?' }, G.id);
  const qid = Number(String(qr.demande || qr.numero || '').replace(/^Q/, '')) || qr.id;
  liste = (await S.f('/api/demandes')).liste || [];
  let dq = liste.find(x => x.id === qid);
  check('Remontée : la question du petit-enfant porte la chaîne des parents (Enfant, Parent)', dq && JSON.stringify(dq.chaine_fils) === JSON.stringify([C.id, P.id]), JSON.stringify(dq || qr).slice(0, 300));
  check('Remontée : nom du sous-fil, rôle et niveau sur la carte', dq?.sous_fil?.titre === 'Petit-enfant' && dq.sous_fil.role && dq.sous_fil.niveau === 2, JSON.stringify(dq?.sous_fil));
  const r1 = await S.f(`/api/attente/${qid}`, { method: 'POST', body: { action: 'repondre', texte: 'SQLite' } });
  const r2 = await S.f(`/api/attente/${qid}`, { method: 'POST', body: { action: 'repondre', texte: 'Postgres' } });
  check('Réponse depuis le parent : même route, enregistrée une seule fois (le 2e clic : déjà traité)', r1.ok && r2._status === 409, `${r1._status} ${r2._status}`);
  dq = ((await S.f('/api/demandes')).liste || []).find(x => x.id === qid);
  check('Après la réponse : la demande n’est plus ouverte (la carte disparaît du parent), réponse gardée', dq?.statut === 'faite' && /SQLite/.test(dq.reponse || '') && !/Postgres/.test(dq.reponse || ''), JSON.stringify(dq).slice(0, 200));
  const dg = (await S.f(`/api/threads/${G.id}`)).messages;
  check('Le sous-fil reçoit la réponse (dans SON fil)', dg.some(x => /SQLite/.test(x.content)));
  // Accord du garde (différé) dans l'enfant : remonte aussi, une décision.
  const accordC = await S.ecrire(d => {
    const r = d.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, vivante) VALUES (?, 'permission', 'proprio', ?, ?, 'normale', ?, ?, ?, 0)`).run('accord:test-remontee', pr.id, C.id, 'Écrire dans le dossier partagé', JSON.stringify({ differee: 1, outil: 'projet', input: { projet: 'inexistant', action: 'archiver' }, raisons: ['essai'], cible: 'essai', empreinte: 'e', expire_le: new Date(Date.now() + 3600e3).toISOString() }), new Date().toISOString());
    return Number(r.lastInsertRowid);
  });
  dq = ((await S.f('/api/demandes')).liste || []).find(x => x.id === accordC);
  check('Remontée : accord du garde d’un enfant, chaîne = [Parent]', dq && JSON.stringify(dq.chaine_fils) === JSON.stringify([P.id]) && dq.sous_fil?.titre === 'Enfant');
  const a1 = await S.f(`/api/demandes/${accordC}`, { method: 'POST', body: { decision: 'non' } });
  const a2 = await S.f(`/api/demandes/${accordC}`, { method: 'POST', body: { decision: 'oui' } });
  check('Accord refusé depuis le parent : une seule décision (le « oui » suivant est refusé)', a1.ok && a2._status === 409);
} catch (e) { check('Scénario modifs / PR / remontée sans exception', false, e.stack); console.log(S.log().slice(-2000)); }
finally { await S.arreter(); mock.close(); forgeSrv.close(); }

if (process.argv.includes('--mesures')) writeFileSync(process.argv[process.argv.indexOf('--mesures') + 1], JSON.stringify(MESURES, null, 1));
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
