// #33 : vieilles branches sous « Avancé » (Réglages › Versions) : archivage proposé par un bouton (renommage en
// archive/…, jamais de suppression), branches fusionnées depuis plus de 7 jours repliées par défaut.
// Partie 1 : fonctions pures. Partie 2 : vrai dépôt git d'essai (dates fixées). Partie 3 : écran et routes (lecture du
// code, instance isolée : refus seulement, aucune branche réelle renommée).
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { attendreServeur } from './lib-test-serveur.mjs';
import { classerAnciennes, nomArchivable, listerBranches, archiverBranche } from '../server/branches-anciennes.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const JOUR = 864e5, maintenant = Date.parse('2026-12-01T12:00:00Z');
const il = j => new Date(maintenant - j * JOUR).toISOString();

// ---------- 1. Fonctions pures ----------
{
  const l = classerAnciennes([
    { nom: 'fus-vieille', date: il(20), fusionnee: true, fusionnee_le: il(10) },
    { nom: 'fus-recente', date: il(20), fusionnee: true, fusionnee_le: il(3) },
    { nom: 'abandonnee', date: il(30), fusionnee: false },
    { nom: 'en-cours', date: il(1), fusionnee: false },
  ], { maintenant });
  const x = n => l.find(b => b.nom === n);
  check('fusionnée il y a 10 j : repliée et archivable', x('fus-vieille').repliee && x('fus-vieille').archivable && x('fus-vieille').depuis_fusion_jours === 10);
  check('fusionnée il y a 3 j : visible (pas repliée), archivable', !x('fus-recente').repliee && x('fus-recente').archivable);
  check('non fusionnée sans commit depuis 30 j : archivage proposé', x('abandonnee').archivable && !x('abandonnee').repliee);
  check('branche active (1 j) : pas d\'archivage proposé', !x('en-cours').archivable);
  check('noms : archive/…, options et chemins bizarres refusés', !nomArchivable('archive/x') && !nomArchivable('--force') && !nomArchivable('a..b') && !nomArchivable('a b') && !nomArchivable('') && nomArchivable('fix/cc-lot-a') && nomArchivable('bundle/x'));
}

// ---------- 2. Vrai dépôt d'essai ----------
const dep = mkdtempSync(join(tmpdir(), 'jacquard-branches-'));
const wt = mkdtempSync(join(tmpdir(), 'jacquard-branches-wt-'));
const ID = ['-c', 'user.name=Essai', '-c', 'user.email=essai@localhost', '-c', 'commit.gpgsign=false'];
const git = (args, env = {}) => execFileSync('git', [...ID, ...args], { cwd: dep, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }).trim();
const tryGit = args => { try { return git(args); } catch { return ''; } };
const vrai = Date.now();
const date = j => { const d = new Date(vrai - j * JOUR).toISOString(); return { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d }; };
const commit = (fichier, j) => { writeFileSync(join(dep, fichier), fichier + Math.random()); git(['add', '-A']); git(['commit', '-q', '-m', `ajout ${fichier}`], date(j)); };
try {
  git(['init', '-q', '-b', 'master']); commit('a.txt', 40);
  git(['branch', 'next']);
  git(['checkout', '-q', '-b', 'fix/vieille-fusionnee']); commit('b.txt', 20);
  git(['checkout', '-q', '-b', 'fix/recente-fusionnee', 'next']); commit('c.txt', 4);
  git(['checkout', '-q', '-b', 'essai/abandonne', 'next']); commit('d.txt', 30);
  git(['checkout', '-q', '-b', 'chantier/en-cours', 'next']); commit('e.txt', 1);
  git(['checkout', '-q', 'next']);
  git(['merge', '-q', '--no-ff', '-m', 'fusion vieille', 'fix/vieille-fusionnee'], date(10));
  git(['merge', '-q', '--no-ff', '-m', 'fusion récente', 'fix/recente-fusionnee'], date(2));
  git(['checkout', '-q', 'master']);
  git(['worktree', 'add', '-q', join(wt, 'copie'), 'chantier/en-cours']);
  git(['update-ref', 'refs/remotes/bundle/depot-pc', git(['rev-parse', 'essai/abandonne'])]);
  const l = listerBranches({ git, tryGit, base: 'next' });
  const x = n => l.find(b => b.nom === n);
  check('liste : ni next, ni master, ni archive', !x('next') && !x('master') && l.every(b => !b.nom.startsWith('archive/')), l.map(b => b.nom).join(', '));
  check('fusionnée il y a 10 j dans next : repliée (date de fusion lue dans git)', x('fix/vieille-fusionnee')?.fusionnee && x('fix/vieille-fusionnee').repliee && x('fix/vieille-fusionnee').depuis_fusion_jours === 10, JSON.stringify(x('fix/vieille-fusionnee')));
  check('fusionnée il y a 2 j : visible', x('fix/recente-fusionnee')?.fusionnee && !x('fix/recente-fusionnee').repliee, JSON.stringify(x('fix/recente-fusionnee')));
  check('non fusionnée de 30 j : archivable', x('essai/abandonne')?.archivable && !x('essai/abandonne').fusionnee);
  check('chantier extrait dans une copie de travail : marqué en service', x('chantier/en-cours')?.en_service === true);
  check('branche arrivée par un bundle : listée', x('bundle/depot-pc')?.bundle === true);
  // Archivage : renommage, jamais de suppression.
  const sha = git(['rev-parse', 'fix/vieille-fusionnee']);
  const r = archiverBranche({ git, tryGit, nom: 'fix/vieille-fusionnee', base: 'next' });
  check('archiver : renommée en archive/…, même commit', r.vers === 'archive/fix/vieille-fusionnee' && git(['rev-parse', 'archive/fix/vieille-fusionnee']) === sha && !tryGit(['rev-parse', '--verify', '--quiet', 'refs/heads/fix/vieille-fusionnee']), JSON.stringify(r));
  check('archivée : plus dans la liste', !listerBranches({ git, tryGit, base: 'next' }).some(b => b.nom === 'fix/vieille-fusionnee'));
  // Même nom déjà archivé : suffixe daté, rien d'écrasé.
  git(['branch', 'fix/vieille-fusionnee', sha]);
  const r2 = archiverBranche({ git, tryGit, nom: 'fix/vieille-fusionnee', base: 'next' });
  check('nom déjà archivé : suffixe daté, l\'ancienne archive intacte', /^archive\/fix\/vieille-fusionnee-\d{4}-\d{2}-\d{2}$/.test(r2.vers) && git(['rev-parse', 'archive/fix/vieille-fusionnee']) === sha, JSON.stringify(r2));
  const shaB = git(['rev-parse', 'refs/remotes/bundle/depot-pc']);
  const r3 = archiverBranche({ git, tryGit, nom: 'bundle/depot-pc', base: 'next' });
  check('bundle : archive/bundle/… créée, commit conservé', r3.vers === 'archive/bundle/depot-pc' && git(['rev-parse', 'archive/bundle/depot-pc']) === shaB && !tryGit(['rev-parse', '--verify', '--quiet', 'refs/remotes/bundle/depot-pc']), JSON.stringify(r3));
  const refus = (nom, code) => { try { archiverBranche({ git, tryGit, nom, base: 'next' }); return false; } catch (e) { return e.code === code; } };
  check('refus : next, master, branche extraite, archive, inconnue', refus('next', 409) && refus('master', 409) && refus('chantier/en-cours', 409) && refus('archive/fix/vieille-fusionnee', 400) && refus('pas-la', 404) && refus('-D', 400));
  check('rien n\'a été supprimé : tous les commits restent atteignables', ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'].every(f => tryGit(['log', '--all', '--format=%s']).includes(`ajout ${f}`)));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { git(['worktree', 'remove', '--force', join(wt, 'copie')]); } catch {} for (const d of [dep, wt]) try { rmSync(d, { recursive: true, force: true }); } catch {} }

// ---------- 3. Écran et routes ----------
{
  const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  check('écran : carte « Vieilles branches » dans Avancé', /branchesHtml\}\$\{autoHtml\}/.test(app) && /Vieilles branches \(\$\{anc\.length\}\)/.test(app));
  check('écran : fusionnées depuis plus de 7 jours repliées par défaut (details sans open)', /<details class="maj-fusionnees"><summary/.test(app) && !/<details class="maj-fusionnees" open/.test(app));
  check('écran : bouton Archiver → route d\'archivage', /data-archiver=/.test(app) && /\/api\/mises-a-jour\/branches\/archiver/.test(app));
  const rt = readFileSync(join(ROOT, 'server', 'routes-mises-a-jour.mjs'), 'utf8');
  check('route : archivage audité, jamais de suppression (pas de branch -D ni update-ref -d d\'une branche locale)', /branche archivée/.test(rt) && !/branch', '-D'/.test(readFileSync(join(ROOT, 'server', 'branches-anciennes.mjs'), 'utf8')));
}
const dir = mkdtempSync(join(tmpdir(), 'jacquard-branches-srv-'));
const PORT = await new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_GMAIL_DIR: join(dir, 'gmail') }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body, sans = false } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie && !sans ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
try {
  await attendreServeur(B + '/api/login/etat');
  const sansSession = await f('/api/mises-a-jour/branches/archiver', { method: 'POST', body: { nom: 'x' } });
  check('archiver sans session : refusé', [401, 403].includes(sansSession.status), JSON.stringify(sansSession));
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const l = await f('/api/mises-a-jour/branches/anciennes');
  check('liste des vieilles branches lisible (tableau)', l.status === 200 && Array.isArray(l.j), JSON.stringify(l).slice(0, 300));
  const n = await f('/api/mises-a-jour/branches/archiver', { method: 'POST', body: { nom: 'next' } });
  const o = await f('/api/mises-a-jour/branches/archiver', { method: 'POST', body: { nom: '--force' } });
  check('archiver next ou une option : refusé, rien renommé', n.status === 409 && o.status === 400, JSON.stringify({ n, o }));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 600)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
