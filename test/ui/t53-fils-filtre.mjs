// Suite 53 (fiche 962da9b1db09) : liste des fils, filtre Actifs / Finis / Tous dans le vrai navigateur.
//  « Tous » ne cache aucun fil (même vieux et inactif) ; « Finis » se replie derrière « Plus… » sans jamais cacher un fil à
//  rôle ; « Moins » n'apparaît que là où la liste se replie ; l'icône de rôle a sa couleur et reste dans la liste des fils.
// Usage : node test/ui/t53-fils-filtre.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const PORT = 7966, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t53';
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'fils-roles'); mkdirSync(OUT, { recursive: true });

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t53-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0', JACQUARD_ACCORDS_RELANCER: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '', br;
const erreurs = [];
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(SRC, 'server', 'index.mjs')], { env, cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 300; i++) { if (proc.exitCode !== null) throw new Error(log.slice(-1500)); try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } }
  throw new Error(log.slice(-1500));
}

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const api = async (chemin, method = 'GET', body) => {
    const r = await ctx.request.fetch(B + chemin, { method, headers: { 'x-jacquard-client': '1' }, data: body });
    return { status: r.status(), j: await r.json().catch(() => ({})) };
  };
  await api('/api/login', 'POST', LOGIN);
  const P = (await api('/api/projects', 'POST', { name: 'Projet fictif', but: 'Essai.', parent_id: 'jacquard' })).j.project.id;
  const ids = [];
  for (let i = 0; i < 9; i++) { const id = (await api('/api/threads', 'POST', { project_id: P })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: `Fil ${i}` }); ids.push(id); }
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(join(DATA, 'jacquard.db'));
  base.prepare(`CREATE TABLE IF NOT EXISTS roles_fils (thread_id TEXT PRIMARY KEY, role TEXT NOT NULL, cree_le TEXT NOT NULL)`).run();
  base.prepare(`INSERT INTO roles_fils(thread_id, role, cree_le) VALUES (?, 'testeur', ?)`).run(ids[0], new Date().toISOString());
  // Le fil à rôle et deux autres sont vieux (une semaine) : ils seraient derrière « Plus… » dans l'ancienne liste allégée.
  const vieux = new Date(Date.now() - 7 * 86400e3).toISOString();
  base.prepare(`UPDATE threads SET updated_at = ? WHERE id IN (?, ?, ?)`).run(vieux, ids[0], ids[1], ids[2]);
  base.close();
  await page.goto(`${B}/#/p/${P}`); await page.waitForSelector('#threads'); await sleep(800);
  await page.evaluate(() => { localStorage.setItem('jacquard.fils-lignes', '2'); });
  const vus = () => page.$$eval('#threads .item[data-thread]', l => l.map(x => x.dataset.thread));
  const bouton = () => page.$eval('#threads .fils-plus', b => b.textContent.trim()).catch(() => '');
  await page.click('[data-fils-filtre="tous"]'); await sleep(400);
  const tous = await vus();
  check('« Tous » : chaque fil est montré, même vieux et inactif (rien derrière « Plus… »)', ids.every(id => tous.includes(id)) && !/Plus/.test(await bouton()), JSON.stringify({ n: tous.length, b: await bouton() }));
  await page.click('[data-fils-filtre="finis"]'); await sleep(400);
  const finis = await vus();
  check('« Finis » : liste allégée, mais le vieux fil à rôle reste visible', /Plus/.test(await bouton()) && finis.includes(ids[0]) && !finis.includes(ids[1]), JSON.stringify({ finis, b: await bouton() }));
  await page.click('#threads .fils-plus'); await sleep(300);
  check('« Finis » déplié : « Moins » proposé', /Moins/.test(await bouton()));
  await page.click('[data-fils-filtre="actifs"]'); await sleep(400);
  check('« Actifs » : pas de bouton « Moins » orphelin', !/Moins|Plus/.test(await bouton()), await bouton());
  const ic = await page.evaluate(id => { const r = document.querySelector(`#threads [data-thread="${id}"] .role-ic`); return r && { h: r.style.getPropertyValue('--rc-h'), c: getComputedStyle(r).color }; }, ids[0]);
  await page.click('[data-fils-filtre="tous"]'); await sleep(300);
  const ic2 = await page.evaluate(id => { const r = document.querySelector(`#threads [data-thread="${id}"] .role-ic`); return r && { h: r.style.getPropertyValue('--rc-h'), c: getComputedStyle(r).color }; }, ids[0]);
  check('Icône de rôle teintée de SA couleur', !!ic2?.h && /rgb/.test(ic2.c), JSON.stringify({ ic, ic2 }));
  check('Pas d’icône de rôle dans le fil d’Ariane', await page.$$eval('#crumbs .role-ic', l => l.length) === 0);
  const side = await page.$('#side'); if (side) await side.screenshot({ path: join(OUT, 'fils-tous.png') });
  const parent = ids[3], enfant = ids[4], hashFil = `#/p/${P}/t/${enfant}`;
  const etatsBase = new DatabaseSync(join(DATA, 'jacquard.db'));
  etatsBase.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent, enfant);
  etatsBase.close();
  let etat = 'en_cours';
  await page.route(/\/api\/orchestration(?:\?|$)/, route => route.fulfill({ json: {
    noeuds: [{ id: enfant, parent_thread_id: parent, project_id: P, titre: 'Fil 4', etat }],
  } }));
  await page.evaluate(id => {
    localStorage.setItem('jacquard.fils-filtre', '"actifs"');
    localStorage.setItem('jacquard.fils-replies', JSON.stringify([id]));
  }, parent);
  await page.reload();
  await page.locator(`#threads [data-thread="${enfant}"]`).waitFor({ state: 'visible', timeout: 5000 });
  check('Le sous-fil actif reste visible sous un parent mémorisé replié', await page.locator(`#threads [data-thread="${parent}"] .fil-marque`).innerText() === 'Parent');
  await page.goto(B + hashFil);
  await page.locator(`#threads [data-thread="${enfant}"].active`).waitFor({ timeout: 5000 });
  etat = 'fini';
  await page.reload();
  await page.locator('#threads [data-fils-filtre="actifs"]').waitFor({ timeout: 5000 });
  check('Le fil terminé sort de la liste sans fermer sa conversation', !(await vus()).includes(enfant)
    && page.url().endsWith(hashFil) && (await page.locator('#threads [data-fils-filtre="actifs"] .ff-n').innerText()) === '0');
  check('Aucune erreur de page', erreurs.length === 0, erreurs.join(' | '));
} catch (e) { check('déroulé du test', false, e.stack + ' | ' + log.slice(-800)); }
finally { try { await br?.close(); } catch {} if (proc?.exitCode === null) proc.kill(); await sleep(300); try { rmSync(run, { recursive: true, force: true }); } catch {} }
console.log(`${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
