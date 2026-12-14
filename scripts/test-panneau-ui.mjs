// Fiche 66e3ee079907 (L’utilisateur, 30/11 puis 03/12) : test d'INTERFACE du panneau de droite, dans un vrai navigateur.
// Le panneau ne montre que des fils et de vrais livrables (md, pdf, docx, xlsx, images) : jamais de commande shell, de
// processus en arrière-plan (« 2 processus et commandes en arrière-plan ») ni de script .py.
// Serveur isolé + Chromium de l'image ; l'instantané /api/en-cours est simulé (processus, commandes PC, travaux) pour
// ne pas dépendre de ce qui tourne sur la machine. Captures si CAPTURES=<dossier>.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-panneau-ui-'));
const PORT = 7920 + Math.floor(Math.random() * 60), B = `http://127.0.0.1:${PORT}`;
let ok = 0, ko = 0, srv = null, nav = null;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i)); } };
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
try {
  const TDIR = join(dir, 'srv'); mkdirSync(TDIR);
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-panneau-ui' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const x = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = x.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await x.json(); } catch {} return { status: x.status, j }; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Projet panneau', rediger: false } })).j.project;
  const dbs = openDb(join(TDIR, 'jacquard.db'));
  const th = dbs.createThread({ project_id: proj.id, title: 'Fil principal' });
  const sous = dbs.createThread({ project_id: proj.id, title: 'Rédiger le rapport' });
  dbs.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(th.id, sous.id);
  dbs.addMessage({ thread_id: th.id, role: 'user', author: 'proprio', content: 'Bonjour' });
  // Données du projet : de vrais livrables ET des fichiers techniques qui ne doivent jamais apparaître.
  const don = join(TDIR, 'projets', proj.id, 'donnees'); mkdirSync(don, { recursive: true });
  for (const n of ['rapport.pdf', 'notes.md', 'budget.xlsx', 'lettre.docx', 'schema.png', 'extrait_lignes.py', 'tmp_wake3.py', 'lancer.sh', 'etat.json', 'sortie.log']) writeFileSync(join(don, n), 'x');
  // Dates distinctes (06/12) : le panneau montre les 4 livrables les plus récents, le reste derrière « Voir tout ». Avec la
  // même date pour tous, les 4 montrés dépendaient de l'ordre du disque : schema.png est le plus ancien, il doit passer derrière.
  ['rapport.pdf', 'notes.md', 'budget.xlsx', 'lettre.docx', 'schema.png'].forEach((n, i) => { const t = new Date(Date.now() - (i + 1) * 3600e3); utimesSync(join(don, n), t, t); });

  const debutSousFil = new Date(Date.parse(sous.updated_at) + 1).toISOString();
  const instantane = {
    agents: [{ id: sous.id, titre: 'Rédiger le rapport', projet: 'Projet panneau', project_id: proj.id, etat: 'en_cours', parent: th.id, depuis: debutSousFil }],
    taches: [], finis: [], compte_finis: 0, attente: 0, orphelins: 1, processus_dispo: true,
    processus: [
      { pid: 4242, ports: [{ port: 5173, ecoute: 'localhost' }], commande: 'npm run dev', commande_complete: 'vite --port 5173', origine: 'fil', fil: sous.id, depuis: il(0.1), processus: 1 },
      { pid: 4243, ports: [], commande: 'for i in 1 2 3; do sleep 600; done', commande_complete: 'bash -c for i in 1 2 3; do sleep 600; done', origine: 'orphelin', fil: null, depuis: il(3), processus: 1 },
      { pid: 4244, ports: [], commande: 'python3 extrait_lignes.py', commande_complete: 'python3 extrait_lignes.py', origine: 'fil', fil: th.id, depuis: il(0.2), processus: 1 }],
    pc: [{ id: 5, thread_id: th.id, titre: 'ssh nas uptime', commande: 'ssh nas uptime', statut: 'en_cours', cree_le: il(0.05) }],
    travaux: [{ id: 'w1', fil: null, commande: 'node scripts/essai.mjs', debut: il(0.1), executeur: 'nas' }],
  };

  let chromium = null; try { ({ chromium } = await import('playwright')); } catch (e) { console.log('(playwright :', e.message, ')'); }
  const exe = process.env.CHROME || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
  if (!chromium) check('Interface : playwright disponible', false, 'playwright absent');
  else {
    nav = await chromium.launch({ executablePath: existsSync(chromium.executablePath?.() || '') ? undefined : exe });
    const ctx = await nav.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    await ctx.route(/\/api\/en-cours(\?|$)/, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(instantane) }));
    const page = await ctx.newPage(); const erreurs = [];
    page.on('pageerror', e => erreurs.push(e.message));
    await page.goto(`${B}/#/p/${encodeURIComponent(proj.id)}/t/${th.id}`);
    await page.evaluate(() => document.body.classList.add('right-open'));
    await page.waitForSelector('#right-body .pd', { timeout: 20000, state: 'attached' });
    await page.waitForFunction(() => /Rédiger le rapport/.test(document.querySelector('#right-body')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    await page.waitForFunction(() => /rapport\.pdf/.test(document.querySelector('#right-body')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    const C = process.env.CAPTURES; if (C) { mkdirSync(C, { recursive: true }); await page.screenshot({ path: join(C, 'panneau-droit.png') }); }
    const txt = await page.evaluate(() => document.querySelector('#right-body')?.textContent || '');
    const htm = await page.evaluate(() => document.querySelector('#right-body')?.innerHTML || '');
    check('Le sous-fil qui travaille est dans « En cours »', /En cours[\s\S]*Rédiger le rapport/.test(txt), txt.slice(0, 400));
    check('Aucun « processus et commandes en arrière-plan », aucun repli « en arrière-plan »', !/arrière-plan/i.test(txt) && !/data-pd-arb=/.test(htm), (txt.match(/.{0,60}arrière-plan.{0,40}/) || [''])[0]);
    check('Aucune commande shell ni processus (npm, for i in, ssh, python3, node, port 5173)', !/npm run dev|for i in|ssh nas|python3|node scripts|5173|vite/.test(txt), (txt.match(/.{0,40}(npm run dev|for i in|ssh nas|python3|node scripts|5173|vite).{0,40}/) || [''])[0]);
    check('Aucune ligne de processus, de commande PC ni de travail', !/data-pd-k="(p|pc|w):/.test(htm));
    const rangee = async () => page.evaluate(() => [...document.querySelectorAll('#right-body .pd-liv .tl-lr .tl-fn')].map(e => e.textContent));
    const pied = async () => page.evaluate(() => document.querySelector('#right-body .pd-liv-pied')?.textContent || '');
    const r1 = await rangee();
    check('Livrables : les vrais documents (pdf, md, xlsx, docx, png)', ['rapport.pdf', 'notes.md', 'budget.xlsx', 'lettre.docx'].every(n => txt.includes(n)), txt.slice(0, 400));
    check('Livrables : les 4 plus récents dans la rangée, le plus récent d’abord', r1.join(',') === 'rapport.pdf,notes.md,budget.xlsx,lettre.docx', r1.join(','));
    check('Livrables : le 5e (schema.png) derrière « Voir tout (1 de plus) »', !r1.includes('schema.png') && (await pied()).includes('Voir tout (1 de plus)'), await pied());
    await page.click('#right-body [data-liv-tout]');
    const r2 = await rangee();
    check('« Voir tout » : schema.png apparaît, puis « Seulement les récents »', r2.includes('schema.png') && r2.length === 5 && /Seulement les récents/.test(await pied()), r2.join(',') + ' | ' + await pied());
    await page.click('#right-body [data-liv-tout]');
    await page.click('#right-body [data-liv-retirer="rapport.pdf"]');
    const r3 = await rangee();
    check('Retirer : rapport.pdf quitte le panneau, « Remettre les retirés (1) »', !r3.includes('rapport.pdf') && (await pied()).includes('Remettre les retirés (1)'), r3.join(',') + ' | ' + await pied());
    await page.click('#right-body [data-liv-remettre]');
    const r4 = await rangee();
    check('Remettre : rapport.pdf revient en tête', r4[0] === 'rapport.pdf' && !/Remettre/.test(await pied()), r4.join(',') + ' | ' + await pied());
    check('Livrables : jamais .py, .sh, .json ni .log', !/extrait_lignes|tmp_wake3|lancer\.sh|etat\.json|sortie\.log/.test(txt));
    const finSousFil = new Date(Date.parse(debutSousFil) + 1).toISOString();
    dbs.raw.prepare('UPDATE threads SET resolu_le = ?, updated_at = ? WHERE id = ?').run(finSousFil, finSousFil, sous.id);
    await page.reload();
    await page.locator('#right-body [data-pd-sec="inactifs"]').waitFor({ state: 'attached', timeout: 5000 });
    check('Un ancien instantané actif ne réintègre pas un fil terminé', !await page.locator('#right-body [data-pd-sec="encours"]').count());
    check('Pas d’erreur JavaScript', !erreurs.length, erreurs.join(' | '));
  }
} catch (e) { check('déroulé du test', false, e.stack || e.message); }
finally { try { await nav?.close(); } catch {} try { srv?.kill(); } catch {} }
console.log(`\n[panneau-ui] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
