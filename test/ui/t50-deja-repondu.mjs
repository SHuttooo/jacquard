// Suite 50 (07/12, fiche 11 + affichage « déjà répondu ») :
//  1. Carte de choix déjà répondue (clic sur bouton encore affiché / état périmé) → toast « Tu as déjà répondu : <option>, <heure> » + carte grisée immédiatement.
//  2. Sur mobile (390×844) : carte déjà répondue affichée grisée, boutons désactivés, toucher la carte affiche « Tu as déjà répondu : <option>, <heure> ».
//  3. Contrôle Mode absent dans la barre du haut : ouverture du menu, activation « Pendant 1 h », puis « Je suis de retour ».
// Usage : node test/ui/t50-deja-repondu.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const PORT = 7962, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t50';
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); }
  else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t50-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;

let proc, log = '', br;
const erreurs = [];
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(SRC, 'server', 'index.mjs')], { env, cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error(log.slice(-1500));
    try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); }
  }
  throw new Error(log.slice(-1500));
}
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});

  // -------- 1. Desktop : clic sur bouton d'une carte déjà répondue ailleurs --------
  const ctxDesk = await br.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const page = await ctxDesk.newPage();
  page.on('pageerror', e => erreurs.push(`desk: ${e.message}`));
  const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body, headers]);

  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;

  // Carte de choix irrémédiable (pour qu'une vraie carte soit créée)
  const cree = await api('/api/agent/choix', 'POST', {
    _project: 'jacquard', _thread: F,
    question: 'Envoyer la version v3 ou comparer avant envoi ?',
    options: [{ titre: "Comparer d'abord" }, { titre: 'Envoyer v3 maintenant' }],
    recommande: 1, attendre: true,
  }, { 'x-jacquard-token': JETON });
  check('Carte de choix irrémédiable créée', cree.status === 200 && cree.j.en_attente === true, JSON.stringify(cree));

  await page.goto(`${B}/#/p/jacquard/t/${F}`);
  await page.waitForSelector('.choix [data-choix]', { timeout: 15000 });
  const msgId = await page.$eval('.choix', el => el.dataset.choixCard);

  // Simuler une réponse déjà donnée depuis un autre appareil (sans recharger la page ouverte)
  const rAutre = await api(`/api/messages/${msgId}/choix`, 'POST', { option: 1 });
  check('Réponse enregistrée depuis un autre appareil', rAutre.status === 200, JSON.stringify(rAutre));

  // Empêcher le SSE éventuel de griser avant notre test : si déjà grisée par SSE, le clic sur la carte doit quand même afficher le toast ;
  // ici on retire la classe pour simuler un téléphone hors ligne / état périmé qui envoie le 2e clic au serveur !
  await page.evaluate(() => {
    const c = document.querySelector('.choix');
    if (c) { c.classList.remove('repondue'); c.querySelectorAll('button').forEach(b => b.disabled = false); }
  });

  // L'utilisateur touche le bouton 2 sur une carte déjà répondue
  await page.click('.choix [data-choix$="|2"]');
  await page.waitForSelector('#toasts .toast', { timeout: 5000 });
  await sleep(300);

  const etatDesk = await page.evaluate(() => {
    const toasts = [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent.trim());
    const c = document.querySelector('.choix');
    const style = c ? getComputedStyle(c) : null;
    const boutonsDesactives = c ? [...c.querySelectorAll('[data-choix]')].every(b => b.disabled) : false;
    const rep = c?.querySelector('.choix-rep')?.textContent?.trim() || '';
    return { toasts, repondue: !!c?.classList.contains('repondue'), opacite: style ? Number(style.opacity) : 1, boutonsDesactives, rep };
  });

  const reMsg = /Tu as déjà répondu : Comparer d'abord, \d{2}h\d{2}/;
  check('Desktop (409 périmé) : toast affiche « Tu as déjà répondu : Comparer d\'abord, HHhMM »',
    etatDesk.toasts.some(t => reMsg.test(t)), JSON.stringify(etatDesk));
  check('Desktop (409 périmé) : carte immédiatement grisée et boutons désactivés',
    etatDesk.repondue && etatDesk.opacite < 0.85 && etatDesk.boutonsDesactives && reMsg.test(etatDesk.rep),
    JSON.stringify(etatDesk));

  // -------- 2. Mobile (390×844) : carte grisée dès l'affichage + tap affiche le message --------
  const ctxMob = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
  const pageMob = await ctxMob.newPage();
  pageMob.on('pageerror', e => erreurs.push(`mob: ${e.message}`));
  await pageMob.goto(B + '/offline.html');
  await pageMob.evaluate(async L => {
    await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(L) });
  }, LOGIN);
  await pageMob.goto(`${B}/#/p/jacquard/t/${F}`);
  await pageMob.waitForSelector('.choix.repondue', { timeout: 15000 });
  await sleep(300);

  const etatMobAvant = await pageMob.evaluate(() => {
    const c = document.querySelector('.choix.repondue');
    const style = c ? getComputedStyle(c) : null;
    return {
      repondue: !!c,
      opacite: style ? Number(style.opacity) : 1,
      boutonsDesactives: c ? [...c.querySelectorAll('[data-choix]')].every(b => b.disabled) : false,
      option1Choisie: !!c?.querySelector('[data-choix$="|1"].choisi'),
      rep: c?.querySelector('.choix-rep')?.textContent?.trim() || '',
    };
  });
  check('Mobile : carte déjà répondue affichée grisée avec option choisie et heure',
    etatMobAvant.repondue && etatMobAvant.opacite < 0.85 && etatMobAvant.boutonsDesactives && etatMobAvant.option1Choisie && reMsg.test(etatMobAvant.rep),
    JSON.stringify(etatMobAvant));

  // Tap sur la carte déjà répondue (sur mobile) → toast explicatif
  await pageMob.tap('.choix.repondue');
  await pageMob.waitForSelector('#toasts .toast', { timeout: 5000 });
  const toastMob = await pageMob.$$eval('#toasts .toast', ls => ls.map(x => x.textContent.trim()));
  check('Mobile : toucher la carte déjà répondue affiche le toast explicatif',
    toastMob.some(t => reMsg.test(t)), JSON.stringify(toastMob));

  // -------- 3. Contrôle Mode absent dans la barre du haut --------
  await page.click('#abs-haut [data-abs-ouvrir]');
  await page.waitForSelector('.abs-menu [data-abs-mode="1h"]', { timeout: 5000 });
  await page.click('.abs-menu [data-abs-mode="1h"]');
  await page.waitForSelector('#abs-haut .abs-btn.on', { timeout: 5000 });
  const absActif = await page.$eval('#abs-haut .abs-btn.on', el => el.textContent.trim());
  check('UI Mode absent : activé via le menu (« Pendant 1 h »)', /Absent/.test(absActif), absActif);

  await page.click('#abs-haut [data-abs-ouvrir]');
  await page.waitForSelector('.abs-menu [data-abs-retour]', { timeout: 5000 });
  await page.click('.abs-menu [data-abs-retour]');
  await page.waitForSelector('#abs-haut .abs-btn:not(.on)', { timeout: 5000 });
  check('UI Mode absent : désactivé via « Je suis de retour »', true);

  check('Aucune erreur JS sur desktop ni mobile', erreurs.length === 0, JSON.stringify(erreurs));
} catch (e) {
  ko++; console.log('ERREUR', e.stack);
} finally {
  try { await br?.close(); } catch {}
  try { await arreter(); } catch {}
  try { rmSync(run, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
