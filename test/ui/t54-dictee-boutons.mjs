// Suite 54 : la dictée n'est jamais coupée ni effacée par un bouton de la barre de saisie.
//  1. Sans dictée : le rond d'usage ouvre sa fenêtre et n'envoie pas le texte tapé (il soumettait le formulaire).
//  2. Pendant la dictée : chaque bouton de la barre (modes, modèle, niveau, incognito, question à côté, usage, choix du
//     micro) laisse la dictée en cours ; aucun message n'est envoyé.
//  3. Pendant la dictée : Échap referme la fenêtre d'usage ouverte et la dictée continue ; Échap sans fenêtre l'annule.
//  4. Entrée et « Envoyer » envoient toujours.
// Usage : node test/ui/t54-dictee-boutons.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const portLibre = () => new Promise((ok, ko) => { const s = createServer(); s.once('error', ko); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const PORT = await portLibre(), B = `http://127.0.0.1:${PORT}`;
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };

let ok = 0, ko = 0;
const check = (nom, cond, detail = '') => {
  if (cond) { ok++; console.log('OK   ', nom); } else { ko++; console.log('ÉCHEC', nom, detail ? '— ' + String(detail).slice(0, 400) : ''); }
  return !!cond;
};
const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t54-'));
const DATA = join(run, 'data'); mkdirSync(DATA, { recursive: true });
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: 'jeton-de-test-t54', JACQUARD_ATTENTE_AUTO: '0' };
delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '', br;
const erreurs = [];
async function demarrer() {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(SRC, 'server', 'index.mjs')], { env, cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d);
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode !== null) throw new Error(log.slice(-1500));
    try { await fetch(B + '/api/login/etat'); if (proc.exitCode === null) return; } catch { await sleep(200); }
  }
  throw new Error(log.slice(-1500));
}

try {
  await demarrer();
  br = await chromium.launch({ ...(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {}), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  const envois = [];
  // Envoi = message dans le fil ou tâche créée (mode Tâche).
  page.on('request', r => { if (r.method() === 'POST' && /^\/api\/(threads\/[^/]+\/messages|tasks)$/.test(new URL(r.url()).pathname)) envois.push(r.postData() || ''); });
  const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => {
    const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  }, [chemin, method, body]);

  await page.goto(B + '/offline.html');
  // Identité AVANT toute écriture : notre processus vit, il a créé sa propre instance et la base qui répond est vierge ;
  // un autre serveur resté sur ce port ne passe pas.
  const etat0 = (await api('/api/login/etat')).j;
  if (proc.exitCode !== null || /EADDRINUSE/.test(log) || !existsSync(join(DATA, 'instance.json')) || etat0?.comptes !== 0 || etat0?.connecte) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(etat0)}`);
  await api('/api/login', 'POST', LOGIN);
  const inst = (await api('/api/instance')).j, attendu = JSON.parse(readFileSync(join(DATA, 'instance.json'), 'utf8'));
  if (!inst?.id || inst.id !== attendu.id || proc.exitCode !== null) throw new Error(`serveur inattendu sur ${B} : ${JSON.stringify(inst)} ≠ ${attendu.id}`);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  check('Fil de test créé', !!F);
  await page.goto(`${B}/#/p/jacquard/t/${F}`);
  await page.waitForSelector('#input:not([hidden])', { timeout: 20000 });
  await sleep(800);
  const enDictee = () => page.evaluate(() => document.querySelector('#mic')?.classList.contains('rec') && document.querySelector('#rec')?.hidden === false);
  const popOuvert = () => page.evaluate(() => document.querySelector('#popover')?.hidden === false);

  // 1. Sans dictée : le rond d'usage n'envoie pas le texte tapé.
  await page.fill('#input', 'brouillon à garder');
  await page.click('#quota-rond');
  await sleep(700);
  check('Usage (sans dictée) : sa fenêtre s’ouvre', await popOuvert());
  check('Usage (sans dictée) : rien n’est envoyé', envois.length === 0, JSON.stringify(envois));
  check('Usage (sans dictée) : le texte tapé reste', (await page.inputValue('#input')) === 'brouillon à garder', await page.inputValue('#input'));
  await page.keyboard.press('Escape'); await sleep(200);
  check('Tous les boutons de la barre ont type="button" (sauf Envoyer)', await page.evaluate(() => [...document.querySelectorAll('#composer button')].every(b => b.id === 'send' || b.getAttribute('type') === 'button')),
    await page.evaluate(() => [...document.querySelectorAll('#composer button')].filter(b => b.id !== 'send' && b.getAttribute('type') !== 'button').map(b => b.id || b.className).join(', ')));

  // 2. Pendant la dictée : chaque bouton de la barre laisse la dictée en cours.
  await page.click('#mic');
  await page.waitForFunction(() => document.querySelector('#rec')?.hidden === false, null, { timeout: 10000 });
  check('Dictée démarrée (micro simulé)', await enDictee());
  const boutons = await page.evaluate(() => [...document.querySelectorAll('#composer .comp-bar button')]
    .filter(b => !['mic', 'send', 'stop', 'joindre'].includes(b.id) && b.offsetParent)
    .map((b, i) => { b.dataset.t54 = String(i); return { i, nom: b.id || b.dataset.mode || b.className }; }));
  check('Boutons de la barre trouvés (dont le rond d’usage)', boutons.length >= 6 && boutons.some(b => b.nom === 'quota-rond'), JSON.stringify(boutons));
  for (const b of boutons) {
    await page.click(`[data-t54="${b.i}"]`);
    await sleep(350);
    check(`Dictée : « ${b.nom} » ne coupe pas la dictée`, await enDictee());
    // Referme ce qui s'est ouvert, sans toucher à la dictée (clic ailleurs dans le fil).
    await page.evaluate(() => { const p = document.querySelector('#popover'); if (p && !p.hidden) { p.hidden = true; } });
    await page.evaluate(() => document.querySelector('.l4-cote-fermer, [data-l4-cote-fermer]')?.click());
  }
  check('Dictée : aucun bouton n’a envoyé de message', envois.length === 0, JSON.stringify(envois));

  // 3. Échap referme la fenêtre d'usage, la dictée continue ; Échap sans fenêtre annule la dictée.
  await page.click('#quota-rond'); await sleep(700);
  check('Dictée : la fenêtre d’usage s’ouvre', await popOuvert());
  await page.keyboard.press('Escape'); await sleep(300);
  check('Dictée : Échap referme la fenêtre d’usage', !(await popOuvert()));
  check('Dictée : après Échap sur la fenêtre, la dictée continue', await enDictee());
  await page.keyboard.press('Escape'); await sleep(500);
  check('Dictée : Échap sans fenêtre annule la dictée', !(await enDictee()));
  check('Le texte tapé avant la dictée est toujours là', (await page.inputValue('#input')) === 'brouillon à garder', await page.inputValue('#input'));
  check('Toujours aucun envoi', envois.length === 0, JSON.stringify(envois));

  // 4. Entrée et « Envoyer » envoient toujours.
  await page.click('#mode [data-mode="msg"]'); // les clics ci-dessus ont laissé le mode Tâche
  await page.focus('#input'); await page.keyboard.press('Enter');
  await sleep(800);
  check('Entrée envoie le texte', envois.length === 1 && envois[0].includes('brouillon à garder'), JSON.stringify(envois));
  await page.fill('#input', 'deuxième message');
  await page.click('#send'); await sleep(800);
  check('« Envoyer » envoie le texte', envois.length === 2 && envois[1].includes('deuxième message'), JSON.stringify(envois));
  check('Aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack, log.slice(-800));
} finally {
  try { await br?.close(); } catch {}
  try { proc?.kill('SIGTERM'); } catch {}
  await sleep(300);
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
