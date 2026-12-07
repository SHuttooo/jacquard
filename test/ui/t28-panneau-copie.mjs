// Suite 28 (01/12) : le panneau de droite sur une COPIE de la base en service (jamais la base elle-même), avec capture.
// Sert aux captures avant / après d'un changement du panneau (projet jacquard-next, Pilote ouvert, comme l’utilisateur le voit).
//   node test/ui/t28-panneau-copie.mjs <dossier du code> <base source> <capture.png> [projet] [fil]
// La base source est copiée par VACUUM INTO (lecture seule) ; la copie reçoit une phrase de test (sessions effacées).
// L'instance jetable tourne sans aucun modèle réel (fournisseurs coupés, HOME et secrets dans un dossier temporaire).
// Écrit aussi <capture>.txt : le texte du panneau, pour les vérifications.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { scryptSync, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import YAML from 'yaml';

const RACINE = resolve(import.meta.dirname, '..', '..');
const [SRC, BASE, CAPT, PROJET = 'jacquard-next', FIL = ''] = process.argv.slice(2);
if (!SRC || !BASE || !CAPT || !existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('usage : t28-panneau-copie.mjs <code> <base> <capture.png> [projet] [fil]'); process.exit(2); }
const PORT = Number(process.env.PORT_T28 || 7986), B = `http://127.0.0.1:${PORT}`, PHRASE = 'phrase de test du panneau ' + randomBytes(4).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const run = mkdtempSync(join(tmpdir(), 'jacquard-t28-'));
const data = join(run, 'data'), app = join(run, 'app'), home = join(run, 'home');
for (const d of [data, app, home]) mkdirSync(d, { recursive: true });
// Copie cohérente, lecture seule de la source.
new DatabaseSync(resolve(BASE), { readOnly: true }).exec(`VACUUM INTO '${join(data, 'jacquard.db').replace(/'/g, "''")}'`);
{ const db = new DatabaseSync(join(data, 'jacquard.db')); const sel = randomBytes(16);
  db.prepare(`UPDATE users SET hash = ? WHERE identifiant = 'proprio'`).run(`${sel.toString('hex')}:${scryptSync(PHRASE, sel, 64).toString('hex')}`);
  db.exec(`DELETE FROM sessions;`); try { db.exec(`DELETE FROM push_abonnements;`); } catch {} try { db.exec(`DELETE FROM passkeys;`); } catch {} db.close(); }
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
// Les rangements du démarrage lisent les branches git (chantier déjà dans next ?) : un clone local (liens durs) du dépôt du code
// donne à la copie les mêmes branches, sans toucher au dépôt d'origine.
try { execFileSync('git', ['clone', '--bare', '-q', resolve(SRC), join(app, '.git')], { stdio: 'ignore' }); execFileSync('git', ['-C', app, 'config', 'core.bare', 'false'], { stdio: 'ignore' }); } catch (e) { console.error('pas de dépôt git pour la copie :', e.message); }
symlinkSync(existsSync(join(SRC, 'node_modules')) ? resolve(SRC, 'node_modules') : join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: 'http://127.0.0.1:9/v1', demarrage: '', modele_defaut: 'aucun' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, HOME: home, JACQUARD_SECRETS_DIR: join(home, '.jacquard'), JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_CLAUDE: '/bin/false' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let log = '';
const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] });
proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
let br, code = 0;
try {
  for (let i = 0; ; i++) { try { await fetch(B + '/api/login/etat'); break; } catch { if (i > 300) throw new Error(log.slice(-800)); await sleep(200); } }
  await sleep(Number(process.env.ATTENTE_T28 || 8000)); // rangements du démarrage
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const page = await (await br.newContext({ viewport: { width: 1700, height: 1100 }, serviceWorkers: 'block' })).newPage();
  const erreurs = []; page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  const r = await page.evaluate(async ([p]) => { const x = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify({ identifiant: 'proprio', phrase: p }) }); return x.status; }, [PHRASE]);
  if (r !== 200) throw new Error('connexion refusée : ' + r);
  await page.goto(`${B}/#/p/${encodeURIComponent(PROJET)}${FIL ? '/t/' + FIL : ''}`); await page.waitForSelector('#input'); await sleep(6000);
  await page.mouse.move(5, 5); await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  mkdirSync(dirname(resolve(CAPT)), { recursive: true });
  await (await page.$('#right')).screenshot({ path: CAPT });
  const txt = await page.$eval('#right-body', b => b.innerText);
  writeFileSync(CAPT.replace(/\.png$/, '') + '.txt', txt + (erreurs.length ? '\n\n[erreurs JS] ' + erreurs.join(' | ') : ''));
  console.log(txt); if (erreurs.length) console.log('[erreurs JS]', erreurs.join(' | '));
  // Seconde capture, « Terminés » (ou l'ancien « 12 de plus ») déplié : ce qui est rangé, et comment c'est dit.
  const pli = await page.$('#right-body details[data-pd-sec="termines"] > summary, #right-body .pd-plus > summary');
  if (pli) { await pli.click(); await sleep(400); await page.mouse.move(5, 5); await (await page.$('#right')).screenshot({ path: CAPT.replace(/\.png$/, '') + '-deplie.png' });
    writeFileSync(CAPT.replace(/\.png$/, '') + '-deplie.txt', await page.$eval('#right-body', b => b.innerText)); }
} catch (e) { console.error('ÉCHEC', e.stack, log.slice(-1500)); code = 1; }
finally { await br?.close().catch(() => {}); proc.kill(); console.log('[journal du serveur, fin]\n' + log.split('\n').filter(l => /rattrapage|rang|zombie|résolu|Erreur|Error/i.test(l)).slice(-20).join('\n')); process.exit(code); }
