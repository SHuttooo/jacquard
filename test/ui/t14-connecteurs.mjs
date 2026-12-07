// Suite 14 : Réglages › Connecteurs en cartes (lot 5) : liste de cartes avec état, recherche, comptes Google libres
// (ajout, renommage, retrait), droits par service, accès par projet (« Tous les projets » = racine, sinon liste), section
// du projet ; bureau ET téléphone, avec captures. Copie isolée de Jacquard, faux modèle, faux serveur Google (jetons seulement).
// Usage : node test/ui/t14-connecteurs.mjs [dossier du code]   (captures : test/ui/captures-connecteurs/ ou $CAPTURES)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPTURES || join(RACINE, 'test', 'ui', 'captures-connecteurs'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, GPORT = 7993, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 300) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

// Faux Google : échange de code et profil, rien d'autre.
const codes = new Map();
const google = http.createServer((req, rep) => {
  let d = ''; req.on('data', c => d += c); req.on('end', () => {
    const r = (c, o) => { rep.writeHead(c, { 'content-type': 'application/json' }); rep.end(JSON.stringify(o)); };
    if (req.url.startsWith('/token')) { const p = new URLSearchParams(d); const c = codes.get(p.get('code')); return c ? r(200, { access_token: `acces-${c.compte}`, refresh_token: `R-${c.compte}`, expires_in: 3600, scope: c.scope }) : r(400, { error: 'invalid_grant' }); }
    if (req.url.endsWith('/profile')) return r(200, { emailAddress: `${(String(req.headers.authorization).match(/acces-([a-z0-9-]+)/) || [])[1]}@example.org` });
    r(404, { error: { message: 'inconnu' } });
  });
});
await new Promise(ok => google.listen(GPORT, '127.0.0.1', ok));
const FG = `http://127.0.0.1:${GPORT}`;

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-connecteurs-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: join(run, 'google'), JACQUARD_TEST_GOOGLE: FG }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 80; i++) { try { if ((await fetch(B + '/api/login/etat')).ok) return; } catch {} await sleep(250); } throw new Error('serveur non démarré : ' + log.slice(-400)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  const api = (chemin, { method = 'GET', body } = {}) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return { texte: t }; } }, [chemin, method, body]);
  await api('/api/login', { method: 'POST', body: LOGIN });
  const proj = async name => (await api('/api/projects', { method: 'POST', body: { name, rediger: false } })).project;
  const pCand = await proj('Candidatures'), pMaison = await proj('Maison');
  // Client Google (Application Web), puis deux comptes dont l'un avec le droit Drive.
  await api('/api/mail/client', { method: 'POST', body: { json: JSON.stringify({ web: { client_id: 'id', client_secret: 's', redirect_uris: [`${B}/oauth/google`] } }) } });
  const connecter = async (id, services = []) => { const c = await api(`/api/mail/${id}/connexion`, { method: 'POST', body: { services } }); const u = new URL(c.url); const code = `c${Math.random().toString(36).slice(2)}`; codes.set(code, { compte: id, scope: u.searchParams.get('scope') }); await api(`/oauth/google?code=${code}&state=${encodeURIComponent(u.searchParams.get('state'))}`); };
  for (const nom of ['Perso', 'Travail']) { const r = await api('/api/mail/comptes', { method: 'POST', body: { nom } }); await connecter(r.compte.id); }
  await connecter('perso', ['drive']);

  // ---- Bureau : liste de cartes ----
  await page.goto(`${B}/#/reglages/connecteurs`); await page.waitForSelector('.cx-card', { timeout: 15000 }); await sleep(500);
  const noms = await page.$$eval('.cx-card .cx-t b', l => l.map(x => x.textContent));
  check('Liste de cartes : « Comptes Google » en tête, puis les connecteurs du catalogue', noms[0] === 'Comptes Google' && noms.length >= 6 && noms.includes('Google Drive') && noms.includes('Slack'), noms.join(' | '));
  check('Chaque carte montre icône, nom, description, état et un bouton', await page.$$eval('.cx-card', l => l.every(c => c.querySelector('.cx-ic svg') && c.querySelector('.cx-t b') && c.querySelector('.cx-d')?.textContent.length > 10 && c.querySelector('.cx-etat') && c.querySelector('.btn'))));
  check('Plus de grille projets × connecteurs', !(await page.$('.conn-t')));
  check('État : Google connecté, Slack « via ton compte Claude »', /Connecté · 2 comptes/.test(await page.$eval('[data-cx=__google] .cx-etat', e => e.textContent)) && /compte Claude/.test(await page.$eval('[data-cx=slack] .cx-etat', e => e.textContent)));
  await page.screenshot({ path: join(OUT, 'bureau-1-liste.png') });
  await page.fill('#cx-q', 'agenda'); await sleep(300);
  check('Recherche : « agenda » ne garde que les cartes concernées', (await page.$$('.cx-card')).length >= 1 && (await page.$$('.cx-card')).length < noms.length && !!(await page.$('[data-cx=agenda]')) && !(await page.$('[data-cx=slack]')));
  await page.fill('#cx-q', 'zzzzz'); await sleep(300);
  check('Recherche sans résultat : message', /Aucun connecteur/.test(await page.$eval('#cx-grille', e => e.textContent)));
  await page.fill('#cx-q', ''); await sleep(300);

  // ---- Carte Comptes Google ----
  await page.click('[data-cx=__google]'); await page.waitForSelector('.cx-compte'); await sleep(300);
  const cpts = await page.$$eval('.cx-compte', l => l.map(c => c.textContent));
  check('Comptes : noms choisis, identifiants et adresses, plus de « perso / pro » figés', cpts.length === 2 && /Perso/.test(cpts[0]) && /Travail/.test(cpts[1]) && /perso@example\.org/.test(cpts[0]));
  check('Droits par service : Drive en lecture accordé sur « perso », pas sur « travail »', /Lecture/.test(await page.$eval('[data-cpt=perso] .cx-droits', e => e.textContent)) && !!(await page.$('[data-cpt=perso] [data-svc="perso|drive:ecriture"]')) && !!(await page.$('[data-cpt=travail] [data-svc="travail|drive"]')));
  await page.screenshot({ path: join(OUT, 'bureau-2-comptes.png'), fullPage: false });
  // Ajouter un compte : nom libre
  await page.fill('#cx-nom', 'Association du quartier');
  await page.route(`${FG}/auth*`, r => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>Google (faux)</p>' }));
  await page.click('#cx-creer'); await page.waitForURL(/7993\/auth/, { timeout: 8000 }); await page.goto(B + '/offline.html');
  const et = await api('/api/mail');
  check('Ajouter un compte : créé avec identifiant dérivé et nom choisi', et.comptes.some(c => c.compte === 'association-du-quartier' && c.nom === 'Association du quartier'), JSON.stringify(et.comptes.map(c => c.compte)));
  await page.goto(B + '/offline.html'); await page.goto(`${B}/#/reglages/connecteurs`); await page.waitForSelector('.cx-card'); await page.click('[data-cx=__google]'); await page.waitForSelector('.cx-compte'); await sleep(300);
  // Renommer
  await page.click('[data-cpt=association-du-quartier] [data-ren]'); await page.fill('#cx-ren-nom', 'Asso'); await page.click('#cx-ren-ok'); await sleep(700);
  check('Renommer un compte', (await api('/api/mail')).comptes.find(c => c.compte === 'association-du-quartier')?.nom === 'Asso');
  // Retirer (confirmation de l'interface)
  await page.click('[data-cpt=association-du-quartier] [data-ret]'); await sleep(300);
  await page.click('#boite [data-oui]'); await sleep(800);
  check('Retirer un compte : il disparaît (jeton compris)', !(await api('/api/mail')).comptes.some(c => c.compte === 'association-du-quartier') && (await api('/api/mail')).comptes.length === 2, JSON.stringify((await api('/api/mail')).comptes.map(c => c.compte)));
  check('Les comptes existants ne sont pas touchés (perso et travail connectés)', (await api('/api/mail')).comptes.every(c => c.connecte));

  // ---- Accès par projet (carte Google Drive) ----
  await page.goto(B + '/offline.html'); await page.goto(`${B}/#/reglages/connecteurs`); await page.waitForSelector('.cx-card'); await sleep(300);
  await page.click('[data-cx=drive]'); await page.waitForSelector('#cx-acces'); await sleep(400);
  check('Carte ouverte : accès par projet avec « Tous les projets » et la liste des projets', !!(await page.$('#cx-tous')) && (await page.$$('[data-cxp]')).length >= 2);
  await page.screenshot({ path: join(OUT, 'bureau-3-acces.png') });
  await page.click('label.switch:has([data-cxp="' + pCand.id + '"])'); await sleep(900);
  const lire = async id => JSON.parse((await api('/api/projects/' + encodeURIComponent(id))).project.connecteurs || '[]');
  check('Coché pour un projet : enregistré sur ce projet seulement (même donnée qu’avant)', (await lire(pCand.id)).includes('drive') && !(await lire(pMaison.id)).includes('drive') && !(await lire('jacquard')).includes('drive'), JSON.stringify([await lire(pCand.id), await lire('jacquard')]));
  await page.waitForSelector('#cx-tous', { state: 'attached' }); await page.click('label.switch:has(#cx-tous)'); await sleep(900);
  check('« Tous les projets » : enregistré sur la racine (héritage), les cases par projet deviennent héritées', (await lire('jacquard')).includes('drive') && (await page.$$eval('[data-cxp]', l => l.every(x => x.checked && x.disabled))));
  await page.screenshot({ path: join(OUT, 'bureau-4-tous.png') });
  await page.click('label.switch:has(#cx-tous)'); await sleep(900);
  check('Retour à la liste : la racine n’a plus le connecteur, le choix par projet est resté', !(await lire('jacquard')).includes('drive') && (await lire(pCand.id)).includes('drive'));
  await page.click('#cx-retour'); await sleep(500);
  check('Carte de liste : « 1 projet » actif pour Google Drive', /1 projet/.test(await page.$eval('[data-cx=drive] .cx-s', e => e.textContent)));

  // ---- Réglages du projet : connecteurs actifs avec interrupteurs ----
  await api(`/api/projects/${pMaison.id}`, { method: 'PATCH', body: { connecteurs: ['agenda'] } });
  await api('/api/projects/jacquard', { method: 'PATCH', body: { connecteurs: ['slack'] } });
  await page.goto(`${B}/#/p/${pMaison.id}`); await page.waitForSelector('#input'); await sleep(600);
  await page.click('[data-act=reglages-projet]'); await page.waitForSelector('[data-sec=connecteurs]'); await page.click('[data-sec=connecteurs]'); await page.waitForSelector('.rg-conn', { state: 'attached' }); await sleep(500);
  const rg = await page.$$eval('.rg-conn', l => l.map(x => ({ v: x.value, c: x.checked, d: x.disabled })));
  check('Section « Connecteurs » du projet : interrupteurs, agenda actif, Slack hérité de « tous les projets »', rg.length >= 5 && rg.find(x => x.v === 'agenda')?.c && rg.find(x => x.v === 'slack')?.c && rg.find(x => x.v === 'slack')?.d && !rg.find(x => x.v === 'drive')?.c, JSON.stringify(rg));
  if (rg.length) await page.screenshot({ path: join(OUT, 'bureau-5-projet.png') });

  // ---- Téléphone ----
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push(e.message));
  await p2.goto(B + '/offline.html');
  await p2.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await p2.goto(`${B}/#/reglages/connecteurs`); await p2.waitForSelector('.cx-card', { timeout: 15000 }); await sleep(700);
  const debord = async p => p.evaluate(() => { const d = document.querySelector('.cx-grid, .cx-compte, #cx-acces') || document.body; return { page: document.documentElement.scrollWidth - innerWidth, zone: Math.max(0, ...[...document.querySelectorAll('.cx-card, .cx-compte, .cx-bar, .cx-droit')].map(e => e.getBoundingClientRect().right - innerWidth)) }; });
  let db = await debord(p2);
  check('Téléphone : liste de cartes sur une colonne, sans défilement horizontal', db.page <= 1 && db.zone <= 1 && (await p2.$$eval('.cx-card', l => new Set(l.map(c => Math.round(c.getBoundingClientRect().left))).size)) === 1, JSON.stringify(db));
  await p2.screenshot({ path: join(OUT, 'telephone-1-liste.png') });
  await p2.click('[data-cx=__google]'); await p2.waitForSelector('.cx-compte'); await sleep(400);
  db = await debord(p2);
  check('Téléphone : comptes et droits lisibles, sans débordement', db.page <= 1 && db.zone <= 1, JSON.stringify(db));
  check('Téléphone : boutons tactiles d’au moins 36 px', await p2.$$eval('.cx-compte-b .btn, #cx-creer', l => l.every(b => b.getBoundingClientRect().height >= 36)));
  await p2.screenshot({ path: join(OUT, 'telephone-2-comptes.png') });
  await p2.click('#cx-retour'); await sleep(300); await p2.click('[data-cx=drive]'); await p2.waitForSelector('#cx-acces'); await sleep(400);
  db = await debord(p2);
  check('Téléphone : accès par projet sans débordement', db.page <= 1 && db.zone <= 1, JSON.stringify(db));
  await p2.screenshot({ path: join(OUT, 'telephone-3-acces.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.message + ' | erreurs JS : ' + erreurs.join(' | ')); try { await page?.screenshot({ path: join(OUT, 'echec.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close(); google.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[connecteurs] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
