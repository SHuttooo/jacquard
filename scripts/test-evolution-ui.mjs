// Boîte « Retours → Évolution » et Pilote Évolution, serveur isolé + interface (Chromium de l'image) :
// route d'agent signaler_a_evolution (projet normal / sensible), bouton « Envoyer à Évolution… » d'un message, menu du fil,
// Réglages › Évolution (boîte triée, interrupteur), routes /api/evolution/*. Captures si CAPTURES=<dossier>.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-evo-ui-'));
const PORT = 7860 + Math.floor(Math.random() * 60), B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-evolution';
let ok = 0, ko = 0, srv = null, nav = null;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i)); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  const TDIR = join(dir, 'srv'); mkdirSync(TDIR);
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body, headers = {} } = {}) => { const x = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body && JSON.stringify(body) }); const sc = x.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await x.json(); } catch {} return { status: x.status, j }; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const agent = (outil, body) => f(`/api/agent/${outil}`, { method: 'POST', body, headers: { 'x-jacquard-token': TOKEN } });
  const dbs = openDb(join(TDIR, 'jacquard.db'));
  if (!dbs.getProject('jacquard-next')) dbs.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'execution' });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Projet UI', rediger: false } })).j.project;
  const sens = dbs.createProject({ name: 'Dossier santé', niveau: 'edition', sensible: 1 });
  const th = dbs.createThread({ project_id: proj.id, title: 'Fil à critiquer' });
  dbs.addMessage({ thread_id: th.id, role: 'user', author: 'proprio', content: 'Fais-moi le planning de la semaine' });
  const rep = dbs.addMessage({ thread_id: th.id, role: 'assistant', author: 'claude', model: 'sonnet', content: 'Voici un planning incomplet.' });

  // Routes d'agent.
  const a1 = await agent('signaler_a_evolution', { _project: proj.id, _thread: th.id, titre: 'lire_fil renvoie une page vide sur les longs fils', gravite: 'genant', outil: 'lire_fil' });
  check('Agent : signaler_a_evolution depuis un projet quelconque → fiche', a1.status === 200 && a1.j.ok && /^[0-9a-f]{12}$/.test(a1.j.fiche), a1.j);
  const a2 = await agent('signaler_a_evolution', { _project: sens.id, titre: 'Le compte rendu du cardiologue est mal rangé', gravite: 'bloquant' });
  check('Agent : depuis un projet sensible → résumé neutre seulement', a2.status === 200 && a2.j.neutre === true, a2.j);
  const a3 = await agent('signaler_a_evolution', { _project: proj.id, titre: 'court' });
  check('Agent : titre trop court refusé clairement', a3.status === 400);
  const a4 = await agent('noter_amelioration', { _project: proj.id, _thread: th.id, titre: 'Le résumé du soir oublie les tâches en retard', gravite: 'idee' });
  check('Agent : noter_amelioration arrive dans la même boîte', a4.status === 200 && (await f('/api/evolution/retours')).j.retours.some(x => x.id === a4.j.fiche));
  const l0 = (await f('/api/evolution/retours?statut=ouvertes')).j;
  check('API : boîte triée (bloquant d’abord), aucune donnée du projet sensible', l0.retours[0].gravite === 'bloquant' && !/cardiologue|santé/i.test(JSON.stringify(l0)), l0.retours.map(x => x.titre));
  const pi = (await f('/api/evolution/pilote')).j;
  check('API : état du Pilote (actif, plafonds, mise en service sur « ok next »)', pi && typeof pi.actif === 'boolean' && /ok next/.test(pi.deploiement), pi);

  // Interface.
  let chromium = null; try { ({ chromium } = await import('playwright')); } catch (e) { console.log('(playwright :', e.message, ')'); }
  const exe = process.env.CHROME || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
  if (!chromium) check('Interface : playwright disponible', false, 'playwright absent');
  else {
    nav = await chromium.launch({ executablePath: existsSync(chromium.executablePath?.() || '') ? undefined : exe });
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const page = await ctx.newPage(); const erreurs = [];
    page.on('pageerror', e => erreurs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|net::|Failed to load resource/.test(m.text())) erreurs.push(m.text()); });
    const C = process.env.CAPTURES; if (C) mkdirSync(C, { recursive: true });
    await page.goto(`${B}/#/p/${encodeURIComponent(proj.id)}/t/${th.id}`);
    await page.waitForSelector(`[data-msg-menu="${rep.id}"]`, { timeout: 20000, state: 'attached' });
    await page.evaluate(id => document.querySelector(`[data-msg-menu="${id}"]`).click(), rep.id);
    await page.waitForSelector('#popover [data-v="evolution"]', { timeout: 5000 });
    check('Interface : « Envoyer à Évolution… » dans le menu du message', true);
    await page.click('#popover [data-v="evolution"]');
    await page.waitForSelector('#evo-envoi #evo-com', { timeout: 5000 });
    await page.fill('#evo-com', 'Le planning oublie la moitié des tâches');
    await page.selectOption('#evo-grav', 'bloquant');
    if (C) await page.screenshot({ path: join(C, 'evolution-envoyer.png') });
    await page.click('#evo-oui');
    await page.waitForSelector('#evo-envoi', { state: 'detached', timeout: 5000 }).catch(() => {});
    const l1 = (await f('/api/evolution/retours')).j.retours;
    const x = l1.find(r => /planning oublie/.test(r.titre));
    check('Interface : retour envoyé depuis un message → fiche bloquante, source bouton, lien vers le message', x && x.gravite === 'bloquant' && x.sources.some(s => s.type === 'bouton' && s.liens.some(k => k.message === rep.id)), x);
    // Menu du fil (clic droit dans la liste des fils).
    const filEl = await page.$(`#threads [data-thread="${th.id}"]`);
    if (filEl) { await filEl.click({ button: 'right' }); await sleep(400); const t = await page.textContent('body'); check('Interface : « Envoyer à Évolution… » dans le menu du fil', /Envoyer à Évolution/.test(t)); await page.keyboard.press('Escape'); }
    else check('Interface : fil visible dans la liste', false, 'fil absent de #threads');
    // Réglages › Évolution.
    await page.evaluate(() => { const b = document.createElement('button'); b.dataset.skillProp = 'x'; document.body.appendChild(b); b.click(); });
    await page.waitForSelector('.reg-menu [data-sec="evolution"]', { timeout: 10000 });
    await page.click('.reg-menu [data-sec="evolution"]');
    await page.waitForSelector('#evo-liste .evo-retour', { timeout: 10000 });
    const grav = await page.$$eval('#evo-liste .evo-retour', l => l.map(e => e.dataset.gravite));
    const ordre = { bloquant: 0, genant: 1, idee: 2 };
    check('Interface : Réglages › Évolution, boîte triée par gravité', grav.length >= 3 && grav.every((g, i) => i === 0 || ordre[grav[i - 1]] <= ordre[g]), grav);
    const txt = await page.textContent('#reg-b');
    check('Interface : interrupteur de la boucle et mise en service sur « ok next »', /Boucle autonome d’Évolution/.test(txt) && /ok next/.test(txt));
    check('Interface : rien du projet sensible', !/cardiologue|santé/i.test(txt));
    if (C) await page.screenshot({ path: join(C, 'evolution-reglages.png'), fullPage: true });
    await page.click('label.switch:has(#evo-actif)');
    await sleep(800);
    check('Interface : interrupteur → boucle coupée côté serveur', (await f('/api/evolution/pilote')).j.actif === false);
    await page.waitForSelector('#evo-actif', { state: 'attached', timeout: 5000 }); await page.click('label.switch:has(#evo-actif)'); await sleep(800);
    check('Interface : interrupteur → boucle rallumée', (await f('/api/evolution/pilote')).j.actif === true);
    check('Interface : aucune erreur JavaScript', !erreurs.length, erreurs);
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  try { await nav?.close(); } catch {}
  if (srv) { srv.kill(); await sleep(800); }
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
