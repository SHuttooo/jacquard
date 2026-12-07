// Suite 31 (30/11) : glisser un fichier AFFICHÉ dans Jacquard (pastille, image jointe, lien de fichier) vers la zone de
// saisie doit toujours donner une PIÈCE JOINTE (pastille « PDF document.pdf »), jamais l'adresse
// /api/projects/<id>/telecharger?chemin=… collée en texte. Bug vu par l’utilisateur : un .md passait (glisser natif de
// l'appli, fichier déjà préparé), un PDF non (repli sur le glisser du navigateur : seule l'adresse voyage, et le champ
// de saisie la colle telle quelle). Tous les types : pdf, png, docx, xlsx, md, zip ; souris (vrai glisser Chromium),
// lien seul (text/uri-list, cas d'Android) et collage de l'adresse.
// Usage : node test/ui/t31-glisser-vers-saisie.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const MOCK = 7987, PORT = 7988, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const FICHIERS = ['document.pdf', 'rapport.docx', 'tableau.xlsx', 'note.md', 'archive.zip'];
const DOSSIER = 'donnees/pieces-jointes/essai';

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-saisie-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: { dossier_central: null, archive_nas: null, profil: [] }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT) }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br;
const erreurs = [];
try {
  await demarrer();
  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B });
  const page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  const api = (p, method = 'GET', body) => page.evaluate(async ([p, method, body]) => { const r = await fetch(p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [p, method, body]);
  const dossierProjet = join(run, 'data', 'projets', 'jacquard');
  mkdirSync(join(dossierProjet, DOSSIER), { recursive: true });
  for (const f of FICHIERS) writeFileSync(join(dossierProjet, DOSSIER, f), 'contenu de ' + f);
  writeFileSync(join(dossierProjet, DOSSIER, 'photo.png'), PNG);
  const fil = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await page.goto(`${B}/#/p/jacquard/t/${fil}`); await page.waitForSelector('#input'); await sleep(800);
  const chemins = [...FICHIERS, 'photo.png'].map(f => `${DOSSIER}/${f}`);
  await page.fill('#input', `Voici\n\n[Pièces jointes, dans le dossier du projet : ${chemins.join(', ')}. Lis-les avec Read si besoin.]`); await page.press('#input', 'Enter');
  await page.waitForSelector('#view .m-bot .m-body', { timeout: 20000 }); await sleep(500);

  const etat = () => page.evaluate(() => ({ texte: document.querySelector('#input').value, pj: [...document.querySelectorAll('#pj .pj')].map(p => ({ ext: p.querySelector('.pj-ext')?.textContent || (p.querySelector('img') ? 'IMG' : ''), nom: p.querySelector('.pj-n')?.textContent, cls: p.className })) }));
  const vider = () => page.evaluate(() => { document.querySelectorAll('#pj [data-pj-x]').forEach(b => b.click()); document.querySelector('#input').value = ''; });
  const attendre = async nom => { for (let i = 0; i < 30; i++) { const e = await etat(); if (e.pj.some(p => p.nom === nom && /\bok\b/.test(p.cls))) return e; await sleep(100); } return etat(); };

  console.log('— 1. Vrai glisser à la souris (navigateur, ou appli dont le fichier n’est pas encore prêt)');
  // Trace du dépôt (après les gestionnaires de Jacquard) : sans fichier dans le transfert, un dépôt NON intercepté sur le
  // champ y colle l'adresse en texte (comportement par défaut du navigateur) : c'était le bug.
  await page.evaluate(() => window.addEventListener('drop', e => { window.__depot = { types: [...e.dataTransfer.types], fichiers: e.dataTransfer.files.length, intercepte: e.defaultPrevented }; }));
  for (const f of [...FICHIERS, 'photo.png']) {
    await vider(); await page.evaluate(() => { window.__depot = null; });
    const src = f === 'photo.png' ? page.locator('#view .m-pj .m-pj-img').first() : page.locator('#view .m-pj .fcard', { hasText: f }).first();
    await src.hover(); await sleep(100);
    await src.dragTo(page.locator('#input'));
    const e = await attendre(f), d = await page.evaluate(() => window.__depot);
    check(`${f} glissé dans la saisie → dépôt intercepté, pastille de pièce jointe, aucune adresse en texte`, d?.intercepte && e.pj.length === 1 && e.pj[0].nom === f && /\bok\b/.test(e.pj[0].cls) && !/telecharger|\/api\//.test(e.texte), JSON.stringify({ d, e }));
  }

  console.log('— 2. Lien seul (text/uri-list, glisser d’un lien sur Android)');
  await vider();
  const url = `${B}/api/projects/jacquard/telecharger?chemin=${encodeURIComponent(DOSSIER + '/document.pdf')}`;
  const annule = await page.evaluate(u => { const d = new DataTransfer(); d.setData('text/uri-list', u); d.setData('text/plain', u); const i = document.querySelector('#input'); i.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: d })); const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d }); i.dispatchEvent(ev); return ev.defaultPrevented; }, url);
  let e = await attendre('document.pdf');
  check('Adresse interne seule déposée → pièce jointe (dépôt intercepté)', annule && e.pj.length === 1 && e.pj[0].nom === 'document.pdf', JSON.stringify({ annule, e }));

  console.log('— 3. Collage de l’adresse');
  await vider();
  await page.evaluate(u => { const d = new DataTransfer(); d.setData('text/plain', u); const i = document.querySelector('#input'); i.focus(); i.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); }, url.replace(B, ''));
  e = await attendre('document.pdf');
  check('Adresse interne collée → pièce jointe, rien en texte', e.pj.length === 1 && e.pj[0].nom === 'document.pdf' && e.texte === '', JSON.stringify(e));

  console.log('— 4. Ce qui ne doit pas changer');
  await vider();
  const ext = await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/uri-list', 'https://exemple.org/a.pdf'); d.setData('text/plain', 'https://exemple.org/a.pdf'); const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d }); document.querySelector('#input').dispatchEvent(ev); return ev.defaultPrevented; });
  check('Une adresse externe déposée reste du texte (dépôt non intercepté)', !ext && (await etat()).pj.length === 0);
  await page.evaluate(() => { const d = new DataTransfer(); d.setData('text/plain', 'voir /api/projects/jacquard/telecharger?chemin=donnees%2Fa.pdf stp'); const i = document.querySelector('#input'); i.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); });
  check('Une phrase collée qui contient une adresse reste du texte', (await etat()).pj.length === 0);
  await vider(); await page.locator('#view .m-pj .fcard', { hasText: 'document.pdf' }).first().dragTo(page.locator('#input')); await attendre('document.pdf');
  await page.fill('#input', 'avec la pièce'); await page.press('#input', 'Enter'); await sleep(1500);
  const msgs = (await api(`/api/threads/${fil}`)).j.messages || [];
  const dernier = [...msgs].reverse().find(m => m.role === 'user')?.content || '';
  check('Envoi : le message porte la pièce jointe par son chemin d’origine (sans copie)', dernier.includes(`[Pièces jointes, dans le dossier du projet : ${DOSSIER}/document.pdf.`), dernier.slice(-300));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, 'erreurs JS : ' + erreurs.join(' | ') + ' | ' + String(e.stack || e.message).split('\n').slice(0, 3).join(' / ')); }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[glisser-vers-saisie] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
