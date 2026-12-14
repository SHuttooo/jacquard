// Suite 52 (fiche 9db84380d7ad) : gestes de « En attente de toi » dans le vrai navigateur.
//  1. « Plus tard » : la ligne passe aussitôt dans « À plus tard » (compteur), sans attendre un rechargement.
//  2. Échap referme le menu « Plus tard » ouvert à la souris, sans fermer le panneau ; le focus revient sur son bouton.
//  3. « Répondre en texte » sur une carte qui RESTE (tâche bloquée : le texte part dans son fil, elle reste) : après l'envoi,
//     sa zone de texte est vide et repliée.
//  6. Une échéance « Plus tard » qui passe pendant que le panneau est ouvert : la ligne revient seule (événement poussé).
//  4. Une demande sans fil propose aussi « Répondre en texte » : le texte part au Pilote de son projet (message exact).
//  5. Tâche bloquée : « Plus tard » et « Répondre en texte » présents.
// Usage : node test/ui/t52-attente-gestes.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t52';
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'attente-gestes'); mkdirSync(OUT, { recursive: true });

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t52-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_PLUS_TARD_MS: '500' };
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
  const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body, headers]);
  const agent = (action, body) => api(`/api/agent/${action}`, 'POST', { _project: 'jacquard', ...body }, { 'x-jacquard-token': JETON });

  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  const qn = r => Number(String(r.j?.demande || '').replace('Q', ''));
  const qGeste = qn(await agent('demander_a_utilisateur', { _thread: F, type: 'geste', titre: 'Installer le pilote de la carte son' }));
  const qRel = qn(await agent('demander_a_utilisateur', { _thread: F, type: 'relecture', titre: 'Relire le plan du chapitre 3', lien: 'https://example.org/plan.md' }));
  const qDat = qn(await agent('demander_a_utilisateur', { _thread: F, type: 'geste', titre: 'Exporter les mesures du banc' }));
  const qSansFil = qn(await agent('demander_a_utilisateur', { type: 'geste', titre: 'Brancher le disque de sauvegarde' }));
  const sansFil = (await api('/api/demandes')).j.find(d => d.id === qSansFil);
  check('Trois demandes déposées (dont une sans fil)', qGeste > 0 && qRel > 0 && qSansFil > 0 && sansFil && !sansFil.thread_id, JSON.stringify({ qGeste, qRel, qSansFil, th: sansFil?.thread_id }));
  // Tâche bloquée avec un fil.
  const tk = (await api('/api/tasks', 'POST', { project_id: 'jacquard', titre: 'Tâche de test bloquée' })).j;
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(join(DATA, 'jacquard.db'));
  base.prepare(`UPDATE tasks SET etat = 'bloque', thread_id = ?, verdict = 'échec de test', updated_at = ? WHERE id = ?`).run(F, new Date().toISOString(), tk.id);
  base.close();

  await page.goto(`${B}/#/p/jacquard/t/${F}`);
  await sleep(1500);
  await page.goto(`${B}/#/attente/${qGeste}`);
  await page.waitForSelector('#attente-pop:not([hidden]) .aq', { timeout: 15000 });
  await sleep(500);
  const carte = q => `#attente-pop [data-qid="${q}"], #attente-pop .aq:has([data-pt^="${q}:"])`;

  // 4. « Répondre en texte » aussi sans fil : le texte part au Pilote du projet (ici la conversation principale de jacquard).
  const txtSansFil = await page.$$eval(`#attente-pop [data-pt-texte="${qSansFil}"]`, l => l.length);
  const ptSansFil = await page.$$eval(`#attente-pop [data-pt^="${qSansFil}:"]`, l => l.length);
  check('Demande sans fil : « Plus tard » et « Répondre en texte » proposés', ptSansFil > 0 && txtSansFil > 0, JSON.stringify({ ptSansFil, txtSansFil }));
  const pilote = (await api('/api/projects/jacquard')).j.coordinateur?.id;
  const zoneSF = page.locator(`#attente-pop details.aq-txt:has([data-pt-texte="${qSansFil}"])`).first();
  await zoneSF.locator('summary').click();
  await zoneSF.locator('textarea').fill('Disque branché sur le port arrière.');
  await zoneSF.locator(`[data-pt-texte="${qSansFil}"]`).click();
  const attenduSF = `[Réponse de l’utilisateur à Q${qSansFil} « Brancher le disque de sauvegarde » (élément sans fil d’origine)]
Disque branché sur le port arrière.`;
  let recuSF = false;
  for (let i = 0; i < 20 && !recuSF; i++) { await sleep(150); recuSF = ((await api(`/api/threads/${pilote}`)).j.messages || []).some(m => m.role === 'user' && m.author === 'jacquard' && m.content === attenduSF); }
  check('Demande sans fil : la réponse arrive au Pilote, message exact adressé à l’agent', recuSF, pilote);
  check('Demande avec fil : « Répondre en texte » proposé', await page.$$eval(`#attente-pop [data-pt-texte="${qRel}"]`, l => l.length) > 0);

  // 5. Tâche bloquée.
  check('Tâche bloquée : « Plus tard » et « Répondre en texte » proposés', await page.$$eval(`#attente-pop [data-pt^="t${tk.id}:"]`, l => l.length) > 0 && await page.$$eval(`#attente-pop [data-pt-texte="t${tk.id}"]`, l => l.length) > 0);

  // 2. Échap referme le menu « Plus tard » ouvert à la souris.
  const menu = page.locator(`#attente-pop details.aq-plt:has([data-pt="${qGeste}:1h"])`).first();
  await menu.locator('summary').click();
  const ouvert = await menu.evaluate(d => d.open);
  await page.keyboard.press('Escape');
  const apres = await menu.evaluate(d => ({ open: d.open, focus: document.activeElement === d.querySelector('summary') }));
  const panneau = await page.$eval('#attente-pop', el => !el.hidden);
  check('Échap referme le menu « Plus tard » ouvert à la souris, focus rendu à son bouton, panneau toujours ouvert', ouvert && !apres.open && apres.focus && panneau, JSON.stringify({ ouvert, apres, panneau }));
  // Deux menus ouverts : Échap ne ferme QUE celui où l'on est (le dernier ouvert / qui a le focus), pas l'autre ni « le
  // dernier de la page ». Ouvert d'abord : « Plus tard » du geste ; puis « Répondre » de la relecture (placé avant dans la page ?
  // peu importe : c'est l'actif qui se ferme).
  const menuB = page.locator(`#attente-pop details.aq-txt:has([data-pt-texte="${qRel}"])`).first();
  await menu.locator('summary').click();
  await menuB.locator('summary').click();
  const deux = { a: await menu.evaluate(d => d.open), b: await menuB.evaluate(d => d.open) };
  await page.keyboard.press('Escape');
  const apresB = { a: await menu.evaluate(d => d.open), b: await menuB.evaluate(d => d.open) };
  await menu.locator('summary').focus();
  await page.keyboard.press('Escape');
  const apresA = { a: await menu.evaluate(d => d.open), b: await menuB.evaluate(d => d.open) };
  check('Deux menus ouverts : Échap ferme seulement l’actif, puis l’autre (celui qui a le focus)', deux.a && deux.b && !apresB.b && apresB.a && !apresA.a, JSON.stringify({ deux, apresB, apresA }));
  // Et dans l'autre sens : le menu de la PREMIÈRE carte ouvert en dernier se ferme seul (pas le dernier du DOM).
  await menuB.locator('summary').click();
  await menu.locator('summary').click();
  await page.keyboard.press('Escape');
  const inverse = { a: await menu.evaluate(d => d.open), b: await menuB.evaluate(d => d.open) };
  await menuB.evaluate(d => d.removeAttribute('open'));
  check('Ordre inverse : Échap ferme le menu actif, l’autre reste ouvert', !inverse.a && inverse.b, JSON.stringify(inverse));

  // 1. Plus tard → « À plus tard » rempli tout de suite.
  await menu.locator('summary').click();
  await page.locator(`#attente-pop [data-pt="${qGeste}:sans"]`).first().click();
  await page.waitForFunction(q => !!document.querySelector(`#attente-pop .pt-liste .pt-l[data-q="${q}"]`), qGeste, { timeout: 3000 }).catch(() => {});
  const liste = await page.evaluate(q => { const d = document.querySelector('#attente-pop .pt-liste'); return d ? { n: d.querySelector('.pt-n')?.textContent, ligne: !!d.querySelector(`.pt-l[data-q="${q}"]`) } : null; }, qGeste);
  check('« Plus tard » : la ligne est aussitôt dans « À plus tard » avec son compteur', liste && liste.ligne && liste.n === '1', JSON.stringify(liste));
  await page.screenshot({ path: join(OUT, 'a-plus-tard.png') });

  // 3. Répondre en texte sur une carte qui reste (tâche bloquée) : zone vidée et repliée.
  const cle = `t${tk.id}`;
  const zone = page.locator(`#attente-pop details.aq-txt:has([data-pt-texte="${cle}"])`).first();
  await zone.locator('summary').click();
  await zone.locator('textarea').fill('Essaie avec le port 8080.');
  await zone.locator(`[data-pt-texte="${cle}"]`).click();
  await sleep(1500);
  const etatZone = await page.evaluate(k => { const d = [...document.querySelectorAll('#attente-pop details.aq-txt')].find(x => x.querySelector(`[data-pt-texte="${k}"]`)); return d ? { open: d.open, valeur: d.querySelector('textarea')?.value } : null; }, cle);
  // Le message destiné à l'agent (rôle user, auteur jacquard, contenu exact), pas la simple ligne d'événement du fil.
  const attenduT = `[Réponse de l’utilisateur sur la tâche #${tk.id} « Tâche de test bloquée »]
Essaie avec le port 8080.`;
  const recu = ((await api(`/api/threads/${F}`)).j.messages || []).some(m => m.role === 'user' && m.author === 'jacquard' && m.content === attenduT);
  check('Répondre en texte (carte qui reste : tâche bloquée) : texte posté, carte présente, zone vidée et repliée', recu && etatZone && etatZone.open === false && etatZone.valeur === '', JSON.stringify({ recu, etatZone }));
  await page.screenshot({ path: join(OUT, 'apres-reponse.png') });

  // 6. Échéance pendant que le panneau est ouvert : retour sans rechargement.
  await api(`/api/demandes/${qDat}/plus-tard`, 'POST', { choix: 'date', date: new Date(Date.now() + 2500).toISOString() });
  await page.waitForFunction(q => !!document.querySelector(`#attente-pop .pt-liste .pt-l[data-q="${q}"]`), qDat, { timeout: 5000 }).catch(() => {});
  const avant6 = await page.evaluate(q => !!document.querySelector(`#attente-pop .pt-liste .pt-l[data-q="${q}"]`), qDat);
  await page.waitForFunction(q => !document.querySelector(`#attente-pop .pt-liste .pt-l[data-q="${q}"]`) && !!document.querySelector(`#attente-pop [data-pt^="${q}:"]`), qDat, { timeout: 8000 }).catch(() => {});
  const apres6 = await page.evaluate(q => ({ dansListe: !!document.querySelector(`#attente-pop .pt-liste .pt-l[data-q="${q}"]`), principale: !!document.querySelector(`#attente-pop [data-pt^="${q}:"]`) }), qDat);
  check('Échéance passée panneau ouvert : la ligne quitte « À plus tard » et revient seule', avant6 && !apres6.dansListe && apres6.principale, JSON.stringify({ avant6, apres6 }));
  check('Aucune erreur de page', erreurs.length === 0, erreurs.join(' | '));
} catch (e) { check('déroulé du test', false, e.stack + '\n' + log.slice(-800)); }
finally { try { await br?.close(); } catch {} if (proc?.exitCode === null) proc.kill(); await sleep(300); try { rmSync(run, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
