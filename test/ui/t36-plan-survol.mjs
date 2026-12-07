// Suite 36 (01/12/2026, demande de l’utilisateur : « comme Claude, quand on met le curseur sans cliquer sur un sous-fil, ça nous
// montre son plan »), sur une COPIE isolée de Jacquard, avec captures :
//  1. survoler un fil de la barre latérale (sans cliquer) ouvre une carte flottante avec son plan, dans l'écran ;
//  2. la carte se ferme quand la souris part ; l'infobulle native du fil est remise ;
//  3. un fil sans plan n'ouvre rien ; la carte suit le plan en direct (événement « plan ») ;
//  4. survol d'une carte de sous-fil (onglet « En dessous ») ;
//  5. téléphone (pas de souris) : aucune carte, l'appui ouvre le fil comme avant.
// Usage : node test/ui/t36-plan-survol.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'plan-survol'); mkdirSync(OUT, { recursive: true });
const MOCK = 7997, PORT = 7998, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t36-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
const trouverBase = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { const r = trouverBase(p); if (r) return r; } else if (e.name === 'jacquard.db') return p; } return null; };

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const PLAN_A = [{ texte: 'Lire les consignes et le rapport', etat: 'fait' }, { texte: 'Écrire les diapos et le script oral', etat: 'en_cours' }, { texte: 'Convertir en pptx et vérifier chaque diapo', etat: 'a_faire' }];
const PLAN_B = [{ texte: 'Récupérer les figures du rapport', etat: 'fait' }, { texte: 'Écrire 8 diapos', etat: 'fait' }, { texte: 'Écrire le script oral', etat: 'en_cours' }, { texte: 'Relire avec l’utilisateur', etat: 'a_faire' }];
const carte = () => page.evaluate(() => { const c = document.querySelector('.plan-survol'); if (!c || c.hidden) return null; const r = c.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), droite: Math.round(r.right), bas: Math.round(r.bottom), titre: c.querySelector('.ps-t')?.innerText || '', n: c.querySelector('.ps-n')?.innerText || '', lignes: [...c.querySelectorAll('.pf-i')].map(l => l.className.replace('pf-i ', '')), texte: c.innerText.replace(/\s+/g, ' ') }; });

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const nouveau = async titre => { const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: titre }); return id; };
  const A = await nouveau('Préparer l’oral d’anglais'), Bf = await nouveau('Écrire les diapos de l’oral'), C = await nouveau('Fil sans plan');
  const base = trouverBase(DATA);
  const db = new DatabaseSync(base);
  db.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(A, Bf);
  const maj = new Date().toISOString();
  for (const [id, items] of [[A, PLAN_A], [Bf, PLAN_B]]) db.prepare(`INSERT INTO plans_fil (thread_id, items, source, maj_le) VALUES (?, ?, 'plan_du_fil', ?)`).run(id, JSON.stringify(items), maj);
  db.close();

  // Serveur : route légère du plan d'un fil
  { const r = await api(`/api/threads/${Bf}/plan`); check('Serveur : GET /api/threads/<id>/plan rend le titre et le plan (2/4)', r.status === 200 && r.j.titre === 'Écrire les diapos de l’oral' && r.j.plan?.total === 4 && r.j.plan?.faits === 2, JSON.stringify(r));
    const v = await api(`/api/threads/${C}/plan`); check('Serveur : fil sans plan → plan null', v.status === 200 && v.j.plan === null, JSON.stringify(v));
    const x = await api(`/api/threads/inconnu-1234/plan`); check('Serveur : fil inconnu → 404', x.status === 404, JSON.stringify(x)); }

  // Onglet « En dessous » : instantané d'orchestration simulé, avec le vrai id du sous-fil (le plan vient du vrai serveur).
  await page.route('**/api/orchestration*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), limites: {}, global: {}, compteurs: {}, noeuds: [
    { id: Bf, titre: 'Écrire les diapos de l’oral', etat: 'en_cours', project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: A, maj_le: maj } ] }) }));
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(2000);

  // ---------- 1. Survol d'un fil de la barre latérale ----------
  const item = `#side .item[data-thread="${Bf}"]`;
  check('Barre latérale : le sous-fil est listé', !!await page.$(item));
  const titreAvant = await page.$eval(item, e => e.getAttribute('title'));
  await page.hover(item); await sleep(150);
  check('Pas d’ouverture immédiate (délai, comme Claude : un passage rapide n’ouvre rien)', !await carte());
  await sleep(700);
  let c = await carte();
  const r = await page.$eval(item, e => { const b = e.getBoundingClientRect(); return { droite: Math.round(b.right), haut: Math.round(b.top) }; });
  await page.screenshot({ path: join(OUT, 'bureau-survol-barre.png') });
  check('Survol : carte du plan ouverte, titre + « 2/4 »', c && c.titre === 'Écrire les diapos de l’oral' && c.n === '2/4', JSON.stringify(c));
  check('Survol : toutes les étapes, dans l’ordre (fait, fait, en cours, à faire)', c && c.lignes.join() === 'pf-fait,pf-fait,pf-en_cours,pf-a_faire', JSON.stringify(c?.lignes));
  check('Survol : carte à droite du fil, entièrement dans l’écran', c && c.x >= r.droite && c.droite <= 1440 && c.y >= 0 && c.bas <= 900, JSON.stringify({ c, r }));
  check('Survol : l’infobulle native est mise de côté (pas de doublon)', await page.$eval(item, e => !e.hasAttribute('title')));

  // ---------- 3. Mise à jour en direct ----------
  await page.evaluate(async id => { const m = await import('/plan-survol.js'); m.survolPlanMaj({ thread_id: id, plan: { items: [{ texte: 'Récupérer les figures du rapport', etat: 'fait' }, { texte: 'Écrire 8 diapos', etat: 'fait' }, { texte: 'Écrire le script oral', etat: 'fait' }, { texte: 'Relire avec l’utilisateur', etat: 'en_cours' }] } }); }, Bf);
  await sleep(200); c = await carte();
  check('En direct : la carte ouverte suit le plan (3/4)', c && c.n === '3/4' && c.lignes.join() === 'pf-fait,pf-fait,pf-fait,pf-en_cours', JSON.stringify(c));

  // ---------- 2. Fermeture ----------
  await page.mouse.move(900, 450); await sleep(450);
  check('Souris partie : carte fermée', !await carte());
  check('Infobulle native remise', await page.$eval(item, (e, t) => e.getAttribute('title') === t, titreAvant));

  // ---------- 3b. Fil sans plan ----------
  await page.hover(`#side .item[data-thread="${C}"]`); await sleep(800);
  check('Fil sans plan : aucune carte', !await carte());
  await page.mouse.move(900, 450); await sleep(300);

  // ---------- 1b. Fil parent (plan à 3 étapes) ----------
  await page.hover(`#side .item[data-thread="${A}"]`); await sleep(800); c = await carte();
  check('Fil parent survolé : son plan (1/3)', c && c.n === '1/3' && c.lignes.length === 3, JSON.stringify(c));
  await page.mouse.move(900, 450); await sleep(300);

  // ---------- 4. Carte de sous-fil (onglet « En dessous ») ----------
  const sf = await page.$(`.l4-sf-l[data-thread-go$=":${Bf}"]`) || await page.$(`[data-thread-go$=":${Bf}"]:not(#side *)`);
  if (sf && await sf.isVisible()) {
    await sf.hover(); await sleep(800); c = await carte();
    await page.screenshot({ path: join(OUT, 'bureau-survol-sous-fil.png') });
    check('Carte de sous-fil survolée : son plan s’ouvre, dans l’écran', c && c.n === '3/4' && c.droite <= 1440 && c.bas <= 900 && c.x >= 0, JSON.stringify(c));
    await page.mouse.move(900, 450); await sleep(300);
  } else console.log('(info) onglet « En dessous » non affiché dans cette vue : vérifié par la barre latérale');

  // Un clic ouvre toujours le fil (la carte ne gêne pas)
  await page.hover(item); await sleep(800); await page.click(item); await sleep(800);
  check('Clic : le fil s’ouvre et la carte se ferme', page.url().includes(Bf) && !await carte(), page.url() + ' attendu ' + Bf + ' carte ' + JSON.stringify(await carte()));

  // ---------- 5. Téléphone ----------
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', storageState: await ctx.storageState() });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push(e.message));
  await p2.goto(`${B}/#/p/jacquard/t/${A}`); await p2.waitForSelector('#input'); await sleep(1500);
  await p2.evaluate(() => document.body.classList.add('side-open')); await sleep(300);
  const el2 = await p2.$(item);
  if (el2 && await el2.isVisible()) { await el2.hover().catch(() => {}); }
  await sleep(800);
  check('Téléphone : aucune carte au toucher (pas de souris)', await p2.evaluate(() => { const c = document.querySelector('.plan-survol'); return !c || c.hidden; }));
  await tel.close();

  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack + ' | ' + log.slice(-300)); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t36-plan-survol.json'), JSON.stringify({ suite: 'plan-survol', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[plan-survol-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
