// Écarts Claude Code, 3e lot (1/12, docs/ecarts-claude-code-suite.md) — sans abonnement :
//  E8  — gros fichier lu par morceaux par la conversation principale (lecture_rapide : fin, motif, ligne / lignes) ;
//  E2b — chemin introuvable : chemins existants les plus proches (crochet après outil de Claude, jacquard-fichiers) ;
//  E9  — édition fiable pour Gemini / Qwen (jacquard-fichiers) : lecture avant écriture, fraîcheur, plusieurs
//        remplacements et plusieurs fichiers en un appel, tout ou rien.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageDeTexte, demandePage, noteTronque } from '../server/lecture-pages.mjs';
import { cheminsProches, noteCheminProche, racinesDepuisEnv } from '../server/chemins-proches.mjs';
import { MATCHER_ECHEC_OUTIL, MATCHER_APRES_OUTIL, CROCHETS_APRES_OUTIL } from '../server/runner.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const B0 = mkdtempSync(join(tmpdir(), 'jacquard-ecarts3-'));

// ---------- 1. E8 : pages d'un texte (pur) ----------
const journal = Array.from({ length: 900 }, (_, i) => i % 100 === 0 ? `## 2026-11-${String(1 + i / 100).padStart(2, '0')} — entrée ${i / 100}` : `- détail ${i} ${'x'.repeat(40)}`).join('\n') + '\n## 2026-11-30 — DERNIÈRE ENTRÉE\n- le pont est fini\n';
const N = journal.split('\n').length - 1;
let p = pageDeTexte(journal, { fin: true });
check('E8 : fin: true rend la fin (dernière entrée), lignes numérotées, sous 12 000 caractères', /DERNIÈRE ENTRÉE/.test(p.texte) && /le pont est fini$/.test(p.texte) && p.a === N && p.total_lignes === N && p.texte.length <= 12000 && /^\d+\t/.test(p.texte), JSON.stringify({ de: p.de, a: p.a, n: p.texte.length }));
check('E8 : la page de fin dit où commence la page et comment remonter', p.de > 1 && /ligne \d+/.test(p.debut || ''), p.debut);
p = pageDeTexte(journal, { ligne: -5 });
check('E8 : ligne -5 = les 5 dernières lignes', p.texte.split('\n').length === 5 && p.a === N, p.texte);
p = pageDeTexte(journal, { motif: 'dernière entrée' });
check('E8 : motif (sans casse, texte simple) rend le numéro de ligne', p.nb === 1 && p.trouvees[0].ligne === N - 1 && /DERNIÈRE/.test(p.trouvees[0].texte), JSON.stringify(p));
p = pageDeTexte(journal, { motif: '(a+)+$' });
check('E8 : un motif n\'est jamais une expression régulière (aucun motif explosif)', p.nb === 0);
p = pageDeTexte(journal, { ligne: 400, lignes: 10 });
check('E8 : ligne + lignes = une page précise, avec la suite', p.de === 400 && p.a === 409 && p.texte.startsWith('400\t') && p.suite === 'suite : ligne 410', JSON.stringify({ de: p.de, a: p.a, suite: p.suite }));
p = pageDeTexte('x'.repeat(30000), { ligne: 1 });
check('E8 : une seule ligne énorme est coupée, jamais plus de 12 000 caractères', p.texte.length <= 12100 && /ligne coupée/.test(p.texte));
check('E8 : sans ligne / fin / motif, c\'est la lecture d\'avant', !demandePage({ chemin: 'a' }) && demandePage({ fin: true }) && demandePage({ ligne: 0 }) && demandePage({ motif: 'x' }) && !demandePage({ motif: '  ' }));
check('E8 : la note de la lecture tronquée dit comment lire la suite sans déléguer', /tronqué/.test(noteTronque(journal)) && /fin: true/.test(noteTronque(journal)) && !/délègue/.test(noteTronque(journal)));

// ---------- 2. E8 : route lecture_rapide (serveur réel, sans modèle) ----------
const sdir = join(B0, 'srv'); mkdirSync(sdir);
const TOKEN = 'jeton-test-ecarts3', PORT = '7794', B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
let cookie = '';
const f = async (pth, { method = 'GET', body } = {}) => { const r = await fetch(B + pth, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Essai journal', rediger: false } })).j.project;
  const pdir = join(sdir, 'projets', pr.id);
  writeFileSync(join(pdir, 'journal.md'), journal);
  writeFileSync(join(pdir, 'enorme.log'), 'ligne\n'.repeat(500000)); // 3 Mo
  const a = b => agent('lecture_rapide', { _project: 'jacquard', _thread: null, projet: pr.id, ...b });
  let r = await a({ chemin: 'journal.md' });
  check('E8 route : lecture d\'avant inchangée (12 000 premiers caractères) + note « suite / fin / motif »', r.status === 200 && r.j.texte.length === 12000 && /fin: true/.test(r.j.note), JSON.stringify(r).slice(0, 300));
  r = await a({ chemin: 'journal.md', fin: true });
  check('E8 route : fin: true donne la dernière entrée du journal en UNE lecture', r.status === 200 && /DERNIÈRE ENTRÉE/.test(r.j.texte) && r.j.a === N, JSON.stringify(r).slice(0, 300));
  r = await a({ chemin: 'journal.md', motif: 'entrée 4' });
  check('E8 route : motif rend la ligne du passage', r.status === 200 && r.j.trouvees?.[0]?.ligne === 401, JSON.stringify(r.j).slice(0, 300));
  r = await a({ chemin: 'enorme.log' });
  check('E8 route : plus de 2 Mo sans page → refus qui dit comment lire par pages', r.status === 413 && /par pages/.test(r.j.error), JSON.stringify(r));
  r = await a({ chemin: 'enorme.log', fin: true, lignes: 3 });
  check('E8 route : plus de 2 Mo lu par pages (fin, 3 lignes)', r.status === 200 && r.j.texte.split('\n').length === 3 && r.j.total_lignes === 500000, JSON.stringify(r.j).slice(0, 200));
  for (const c of ['../../jacquard.db', '.env', '.git/config', 'donnees/_prive/a.md']) {
    r = await a({ chemin: c, fin: true });
    check(`E8 route : page refusée comme avant « ${c} »`, r.status === 403 || r.status === 404, JSON.stringify(r));
  }
  // Description de l'outil et consigne du coordinateur.
  const mcp = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8'), ctx = readFileSync(join(ROOT, 'server', 'contexte.mjs'), 'utf8');
  check('E8 : lecture_rapide décrit fin, motif, ligne et lignes (schéma)', /fin: \{ type: 'boolean'/.test(mcp) && /motif: \{ type: 'string', description: 'texte cherché/.test(mcp) && /lignes: \{ type: 'number'/.test(mcp));
  check('E8 : consigne du coordinateur : gros fichier par morceaux sans déléguer', /gros fichier se lit par morceaux sans déléguer/.test(ctx));
} finally { srv.kill(); }

// ---------- 3. E2b : chemins proches (pur) ----------
const R = join(B0, 'racine'), H = join(B0, 'hors');
for (const d of ['projet/docs/notes', 'projet/server/providers', 'projet/.git', 'projet/_prive', 'projet/interdit', 'projet/node_modules/x']) mkdirSync(join(R, d), { recursive: true });
mkdirSync(H, { recursive: true });
writeFileSync(join(R, 'projet', 'server', 'providers', 'claude-cli.mjs'), 'x');
writeFileSync(join(R, 'projet', 'docs', 'notes', 'rapport-final.md'), 'x');
writeFileSync(join(R, 'projet', '_prive', 'claude-cli.mjs'), 'secret');
writeFileSync(join(R, 'projet', 'interdit', 'claude-cli.mjs'), 'x');
writeFileSync(join(R, 'projet', '.env'), 'CLE=1');
writeFileSync(join(H, 'claude-cli.mjs'), 'x');
let c = cheminsProches(join(R, 'projet', 'server', 'claude-cli.mjs'), { racines: [R], interdits: [join(R, 'projet', 'interdit')] });
check('E2b : même nom trouvé ailleurs dans les dossiers lisibles', c.proches[0] === join(R, 'projet', 'server', 'providers', 'claude-cli.mjs'), JSON.stringify(c));
check('E2b : jamais dans _prive, .git, un dossier interdit, ni hors des racines', !c.proches.some(x => /_prive|interdit|hors/.test(x)), JSON.stringify(c.proches));
check('E2b : contenu du dossier existant le plus proche (sans secret)', c.dossier?.chemin === join(R, 'projet', 'server') && c.dossier.entrees.includes('providers/') , JSON.stringify(c.dossier));
c = cheminsProches(join(R, 'projet', 'docs', 'rapport-finale.md'), { racines: [R] });
check('E2b : faute de frappe et mauvais dossier → bon fichier', c.proches[0] === join(R, 'projet', 'docs', 'notes', 'rapport-final.md'), JSON.stringify(c));
c = cheminsProches(join(R, 'projet', 'cle.env'), { racines: [R] });
check('E2b : jamais un fichier secret (.env) proposé ni listé', !c.proches.some(x => /\.env/.test(x)) && !(c.dossier?.entrees || []).some(x => /\.env/.test(x)), JSON.stringify(c));
c = cheminsProches(join(H, 'autre.md'), { racines: [R] });
check('E2b : chemin hors des dossiers lisibles → aucun contenu de dossier montré', c.dossier === null, JSON.stringify(c));
check('E2b : jamais « / » comme racine (parcours de tout le disque)', cheminsProches('/nexiste/pas.txt', { racines: ['/'] }).proches.length === 0);
const t0 = Date.now(); cheminsProches(join(R, 'x', 'y.md'), { racines: [R], maxMs: 50 });
check('E2b : parcours borné dans le temps', Date.now() - t0 < 1000);
check('E2b : racines lues dans l\'environnement du garde', racinesDepuisEnv({ JACQUARD_DIRS: 'a;b', JACQUARD_READ_DIRS: 'c', JACQUARD_PROJET_DIR: 'd' }).join(',') === 'a,b,c,d');
const note = noteCheminProche(join(R, 'projet', 'server', 'claude-cli.mjs'), { racines: [R] });
check('E2b : la note dit le bon chemin et de ne pas relancer le même', note.includes(join(R, 'projet', 'server', 'providers', 'claude-cli.mjs')) && /sans relancer/.test(note), note);

// ---------- 4. E2b : crochet après outil de Claude (apres-outil.mjs) ----------
const crochet = (e, env = {}) => spawnSync(process.execPath, [join(ROOT, 'server', 'apres-outil.mjs')], { input: JSON.stringify(e), encoding: 'utf8', env: { ...process.env, JACQUARD_DIRS: join(R, 'projet'), JACQUARD_READ_DIRS: '', JACQUARD_CENTRAL: '', JACQUARD_PROJET_DIR: '', JACQUARD_READ_DENY: join(R, 'projet', 'interdit'), ...env }, timeout: 8000 });
let h = crochet({ hook_event_name: 'PostToolUseFailure', tool_name: 'Read', tool_input: { file_path: join(R, 'projet', 'server', 'claude-cli.mjs') }, error: 'File does not exist. Note: your current working directory is /x.', cwd: R });
let j = null; try { j = JSON.parse(h.stdout); } catch {}
check('E2b crochet : Read introuvable → additionalContext avec le bon chemin', h.status === 0 && j?.hookSpecificOutput?.hookEventName === 'PostToolUseFailure' && j.hookSpecificOutput.additionalContext.includes(join(R, 'projet', 'server', 'providers', 'claude-cli.mjs')), h.stdout + h.stderr);
h = crochet({ hook_event_name: 'PostToolUseFailure', tool_name: 'Glob', tool_input: { pattern: '*.md', path: join(R, 'projet', 'doc') }, error: 'Directory does not exist: ' + join(R, 'projet', 'doc'), cwd: R });
check('E2b crochet : Glob sur un dossier introuvable → dossier proche (docs/)', /docs/.test(h.stdout), h.stdout);
h = crochet({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: join(R, 'projet', 'server', 'providers', 'claude-cli.mjs') }, tool_response: { type: 'text', file: { content: 'No such file or directory' } }, cwd: R });
check('E2b crochet : lecture réussie (même si le texte dit « No such file ») → rien', h.status === 0 && h.stdout === '', h.stdout);
h = crochet({ hook_event_name: 'PostToolUseFailure', tool_name: 'Edit', tool_input: { file_path: join(R, 'projet', 'a.md') }, error: 'String to replace not found in file.', cwd: R });
check('E2b crochet : autre erreur d\'Edit (passage introuvable) → rien', h.status === 0 && h.stdout === '', h.stdout);
h = crochet({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'touch /x' }, error: 'touch: /x: Read-only file system' }, { JACQUARD_BAC_ECRITURE: join(R, 'projet') });
check('E2b crochet : Bash garde sa note E2 (bac en lecture seule)', /bac à sable/.test(h.stdout), h.stdout);
const run = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('E2b runner : échecs des outils de fichiers branchés ; succès sur Bash et les écritures seulement (garde-fou mémoire, 02/12), jamais les lectures', /Read\|Glob\|Grep\|Edit/.test(MATCHER_ECHEC_OUTIL) && MATCHER_APRES_OUTIL === 'Bash|Edit|MultiEdit|Write' && /matcher: ev === 'PostToolUseFailure' \? MATCHER_ECHEC_OUTIL : MATCHER_APRES_OUTIL/.test(run) && CROCHETS_APRES_OUTIL.length === 2);

// ---------- 5. E9 (+ E2b) : jacquard-fichiers (Gemini, Qwen) ----------
function clientMcp(env, cwd) {
  const pr = spawn(process.execPath, ['--no-warnings', join(ROOT, 'server', 'mcp-fichiers.mjs')], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let buf = ''; const att = new Map(); let n = 0;
  pr.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const m = JSON.parse(l); att.get(m.id)?.(m); } catch {} } });
  const rpc = (method, params) => new Promise((ok2, ko2) => { const id = ++n; const t = setTimeout(() => ko2(new Error(`pas de réponse : ${method}`)), 30000); att.set(id, m => { clearTimeout(t); ok2(m); }); pr.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, a) => { const r = (await rpc('tools/call', { name, arguments: a })).result; return { err: !!r?.isError, t: (r?.content || []).map(x => x.text || '').join('\n') }; };
  return { rpc, call, fermer: () => pr.kill() };
}
const w = join(B0, 'w'); mkdirSync(join(w, 'src'), { recursive: true });
const tmp = join(B0, 'tmp'); mkdirSync(tmp);
writeFileSync(join(w, 'a.md'), 'titre: A\nversion: 1\nfin\n');
writeFileSync(join(w, 'src', 'b.md'), 'version: 1\nauteur: X\n');
const envF = { JACQUARD_DIRS: w, JACQUARD_READ_DIRS: '', JACQUARD_TMP_DIR: tmp, JACQUARD_FIL: 'fil-e9', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_OUTILS: 'Read,Write,Edit,Glob,Grep', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '', JACQUARD_CLIENT: '', JACQUARD_SORTIE_MAX_OCTETS: '', JACQUARD_FICHIERS_LECTURE_EXTERNE: '' };
const m = clientMcp(envF, w);
try {
  await m.rpc('initialize', {});
  const outils = (await m.rpc('tools/list', {})).result.tools;
  const mod = outils.find(t => t.name === 'modifier_fichier');
  check('E9 : modifier_fichier accepte « modifications » (liste) et le dit', mod?.inputSchema?.properties?.modifications?.type === 'array' && /UN appel avec modifications/.test(mod.description), JSON.stringify(mod?.inputSchema));
  let r = await m.call('modifier_fichier', { chemin: 'a.md', ancien: 'version: 1', nouveau: 'version: 2' });
  check('E9 : modifier sans avoir lu → refusé, fichier intact', r.err && /lis d'abord/.test(r.t) && readFileSync(join(w, 'a.md'), 'utf8').includes('version: 1'), r.t);
  r = await m.call('ecrire_fichier', { chemin: 'a.md', contenu: 'écrasé' });
  check('E9 : écraser un fichier existant sans l\'avoir lu → refusé', r.err && /lis d'abord/.test(r.t) && !readFileSync(join(w, 'a.md'), 'utf8').includes('écrasé'), r.t);
  r = await m.call('ecrire_fichier', { chemin: 'nouveau.md', contenu: 'neuf' });
  check('E9 : créer un fichier neuf → permis sans lecture', !r.err && readFileSync(join(w, 'nouveau.md'), 'utf8') === 'neuf', r.t);
  await m.call('lire_fichier', { chemin: 'a.md' }); await m.call('lire_fichier', { chemin: 'src/b.md' });
  r = await m.call('modifier_fichier', { chemin: 'a.md', modifications: [{ ancien: 'titre: A', nouveau: 'titre: B' }, { ancien: 'version: 1', nouveau: 'version: 2' }, { chemin: 'src/b.md', ancien: 'auteur: X', nouveau: 'auteur: Y' }] });
  check('E9 : 3 remplacements dans 2 fichiers en UN appel', !r.err && readFileSync(join(w, 'a.md'), 'utf8') === 'titre: B\nversion: 2\nfin\n' && readFileSync(join(w, 'src', 'b.md'), 'utf8') === 'version: 1\nauteur: Y\n' && /2 remplacements/.test(r.t), r.t);
  r = await m.call('modifier_fichier', { chemin: 'a.md', modifications: [{ ancien: 'titre: B', nouveau: 'titre: C' }, { chemin: 'src/b.md', ancien: 'INTROUVABLE', nouveau: 'z' }] });
  check('E9 : tout ou rien : une modification fausse → aucun fichier touché, laquelle est dite', r.err && /src[\\/]b\.md : passage introuvable/.test(r.t) && /aucun fichier modifié/.test(r.t) && readFileSync(join(w, 'a.md'), 'utf8').startsWith('titre: B'), r.t);
  r = await m.call('modifier_fichier', { chemin: 'a.md', modifications: [{ ancien: 'titre: B', nouveau: 'titre: C' }, { ancien: 'titre: B', nouveau: 'titre: D' }] });
  check('E9 : remplacements appliqués dans l\'ordre (le 2e voit le texte du 1er)', r.err && /modification 2 : passage introuvable/.test(r.t) && /déjà modifié/.test(r.t), r.t);
  // l’utilisateur modifie le fichier entre la lecture et la modification.
  await m.call('lire_fichier', { chemin: 'a.md' });
  writeFileSync(join(w, 'a.md'), 'titre: B\nversion: 2\nfin\najout de l’utilisateur\n'); utimesSync(join(w, 'a.md'), new Date(), new Date(Date.now() + 5000));
  r = await m.call('modifier_fichier', { chemin: 'a.md', ancien: 'fin', nouveau: 'FIN' });
  check('E9 : fichier changé depuis la lecture → refusé, l\'ajout de l’utilisateur est gardé', r.err && /a changé depuis ta lecture/.test(r.t) && readFileSync(join(w, 'a.md'), 'utf8').includes('ajout de l’utilisateur') && !readFileSync(join(w, 'a.md'), 'utf8').includes('FIN'), r.t);
  await m.call('lire_fichier', { chemin: 'a.md' });
  r = await m.call('modifier_fichier', { chemin: 'a.md', ancien: 'fin', nouveau: 'FIN' });
  check('E9 : après relecture → permis', !r.err && readFileSync(join(w, 'a.md'), 'utf8').includes('FIN\najout de l’utilisateur'), r.t);
  r = await m.call('modifier_fichier', { chemin: 'a.md', ancien: 'FIN', nouveau: 'Fin' });
  check('E9 : sa propre modification ne compte pas comme un changement extérieur', !r.err, r.t);
  r = await m.call('modifier_fichier', { chemin: 'a.md' });
  check('E9 : rien à modifier → erreur claire', r.err && /rien à modifier/.test(r.t), r.t);
  // E2b dans jacquard-fichiers.
  r = await m.call('lire_fichier', { chemin: 'b.md' });
  check('E2b jacquard-fichiers : lire un fichier introuvable → chemin proche donné', r.err && /introuvable/.test(r.t) && r.t.includes(join(w, 'src', 'b.md')), r.t);
  r = await m.call('lister_fichiers', { motif: '*.md', dossier: 'sources' });
  check('E2b jacquard-fichiers : dossier introuvable → contenu du dossier proche', r.err && /dossier introuvable/.test(r.t) && /src\//.test(r.t), r.t);
} finally { m.fermer(); }
// Modèles locaux : lire_fichier est ailleurs (outils-locaux) → pas de contrôle « lis d'abord » ici.
const ml = clientMcp({ ...envF, JACQUARD_FICHIERS_LECTURE_EXTERNE: '1' }, w);
try {
  await ml.rpc('initialize', {});
  const r = await ml.call('modifier_fichier', { chemin: 'src/b.md', modifications: [{ ancien: 'auteur: Y', nouveau: 'auteur: Z' }, { ancien: 'version: 1', nouveau: 'version: 3' }] });
  check('E9 Qwen : plusieurs remplacements sans le contrôle de lecture (lecture servie ailleurs)', !r.err && readFileSync(join(w, 'src', 'b.md'), 'utf8') === 'version: 3\nauteur: Z\n', r.t);
} finally { ml.fermer(); }
check('E9 : le pont des modèles locaux déclare sa lecture externe', /JACQUARD_FICHIERS_LECTURE_EXTERNE: '1'/.test(readFileSync(join(ROOT, 'server', 'outils-fichiers-local.mjs'), 'utf8')));

try { rmSync(B0, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
