// Suite 36 (01/12/2026, retours de l’utilisateur « l'interface doit être pareille que Claude ») sur une COPIE isolée, captures :
//  1. aperçu ouvert : l'aperçu ET le chat sont deux panneaux encadrés aux coins arrondis, côte à côte, avec un espace ;
//  2. Récents : poignée ⇕ pour voir plus ou moins de conversations (glisser), réglage gardé après rechargement.
// Usage : node test/ui/t36-comme-claude.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'comme-claude'); mkdirSync(OUT, { recursive: true });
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
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: 'jeton-t36', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1600, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage(); page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html'); await api('/api/login', 'POST', LOGIN);
  // 20 fils où l’utilisateur a écrit (pour la poignée des Récents).
  const ids = [];
  for (let i = 0; i < 20; i++) { const id = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: `Fil d’essai ${i + 1}` }); ids.push(id); }
  { const db = new DatabaseSync(join(DATA, 'jacquard.db')); let u = 0; for (const [i, id] of ids.entries()) { db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'user', 'proprio', 'Bonjour', ?)`).run('t36-' + ++u, id, il(i * 0.2)); db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'assistant', 'claude', ?, ?)`).run('t36-' + ++u, id, i === 0 ? 'Voici le document : [note.md](donnees/note.md)' : 'Fait.', il(i * 0.2 - 0.01)); } db.close(); }
  // Un sous-fil lancé par la réponse du premier fil (carte de sous-fils sous cette réponse).
  const sf = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${sf}`, 'PATCH', { title: 'Oral anglais v6 : pptx (designer)' });
  { const db = new DatabaseSync(join(DATA, 'jacquard.db')); const m = db.prepare(`SELECT id FROM messages WHERE thread_id = ? AND role = 'assistant'`).get(ids[0]); db.prepare(`UPDATE threads SET parent_thread_id = ?, parent_message_id = ? WHERE id = ?`).run(ids[0], m.id, sf); db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('t36-sf', ?, 'assistant', 'claude', 'Je refais la diapo 3 avec la photo du robot. Fichier : donnees/oral-anglais-stage/v7/oral-v7.pptx', ?)`).run(sf, il(0.05)); db.close(); }
  const sf2 = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${sf2}`, 'PATCH', { title: 'Relecture des diapos' });
  { const db = new DatabaseSync(join(DATA, 'jacquard.db')); const m = db.prepare(`SELECT id FROM messages WHERE thread_id = ? AND role = 'assistant'`).get(ids[0]); db.prepare(`UPDATE threads SET parent_thread_id = ?, parent_message_id = ? WHERE id = ?`).run(ids[0], m.id, sf2); db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('t36-sf2', ?, 'assistant', 'claude', 'Relu. Corrections dans donnees/oral-anglais-stage/v7/relecture.md', ?)`).run(sf2, il(0.04)); db.close(); }
  await page.evaluate(async t => { await fetch('/api/agent/demander_a_utilisateur', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': 'jeton-t36' }, body: JSON.stringify({ _project: 'jacquard', _thread: t, type: 'question', titre: 'Garder la photo du robot ou un schéma pour la diapo 3 ?' }) }); }, sf);
  await page.goto(`${B}/#/p/jacquard/t/${ids[0]}`); await page.reload(); await page.waitForSelector('#input'); await sleep(1500);

  // ---------- Récents : poignée ⇕ ----------
  const nb = () => page.$$eval('#recents .rc-1', l => l.length);
  const n0 = await nb();
  const p = await page.$('#sec-recents [data-sep="recents"]');
  const vis0 = await page.$eval('#sec-recents [data-sep="recents"] .sp-ic', e => getComputedStyle(e).opacity);
  await page.hover('#sec-recents [data-sep="recents"]'); await sleep(250);
  const vis1 = await page.$eval('#sec-recents [data-sep="recents"] .sp-ic', e => getComputedStyle(e).opacity);
  await page.$('#side').then(s => s?.screenshot({ path: join(OUT, 'recents-ligne-survol.png') }));
  check('Récents : la ligne de séparation est la poignée ; ⇕ seulement au survol', !!p && Number(vis0) < 0.1 && Number(vis1) > 0.9, `${vis0} → ${vis1}`);
  const bb = await p.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await page.mouse.move(bb.x + bb.width / 2, bb.y + 28 * 4 + 8, { steps: 6 }); await page.mouse.up(); await sleep(300);
  const n1 = await nb();
  check('Glisser vers le bas : plus de conversations', n1 >= n0 + 3, `${n0} → ${n1}`);
  const b2 = await (await page.$('#sec-recents [data-sep="recents"]')).boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2); await page.mouse.down(); await page.mouse.move(b2.x + b2.width / 2, b2.y - 28 * 8 - 8, { steps: 6 }); await page.mouse.up(); await sleep(300);
  const n2 = await nb();
  check('Glisser vers le haut : moins de conversations', n2 <= n1 - 6, `${n1} → ${n2}`);
  await page.$('#side').then(s => s?.screenshot({ path: join(OUT, 'recents-poignee.png') }));
  await page.reload(); await page.waitForSelector('#recents .rc-1'); await sleep(800);
  check('Réglage gardé après rechargement', (await nb()) === n2, `${n2} / ${await nb()}`);

  // ---------- Épinglés : même ligne-poignée au-dessus de Jacquard ----------
  const ne0 = await page.$$eval('#epingles > .item', l => l.length);
  const pe = await page.$('#sec-epingles [data-sep="epingles"]');
  const be = pe && await pe.boundingBox();
  if (be) { await page.mouse.move(be.x + be.width / 2, be.y + be.height / 2); await page.mouse.down(); await page.mouse.move(be.x + be.width / 2, be.y - 34 * 3 - 6, { steps: 6 }); await page.mouse.up(); await sleep(400); }
  const ne1 = await page.$$eval('#epingles > .item', l => l.length);
  const plusEp = await page.$eval('#epingles', e => e.querySelector('[data-ep-tout]')?.innerText || '');
  await page.$('#side').then(s => s?.screenshot({ path: join(OUT, 'epingles-poignee.png') }));
  check('Épinglés : glisser la ligne vers le haut en montre moins, le reste derrière « + N »', !!pe && ne0 >= 4 && ne1 <= ne0 - 3 && /^\+ \d+$/.test(plusEp), `${ne0} → ${ne1} ${plusEp}`);

  // ---------- Sous-fil ouvert à droite ----------
  await page.goto(`${B}/#/p/jacquard/t/${ids[0]}`); await page.waitForSelector('#view .fl-bloc [data-thread-go]', { timeout: 15000 });
  await page.click('#view .fl-bloc [data-thread-go]'); await sleep(2500);
  const sfp = await page.evaluate(() => { const p = document.querySelector('#sous-fil'); if (!p) return null; const b = p.getBoundingClientRect(), c = getComputedStyle(p); return { w: Math.round(b.width), rad: c.borderTopLeftRadius, ariane: p.querySelector('.sf-ariane')?.innerText.replace(/\s+/g, ' '), droite: document.querySelector('#right')?.checkVisibility?.(), hash: location.hash }; });
  const cadre = page.frame({ url: /integre=1/ });
  const dedans = cadre ? await cadre.evaluate(() => ({ integre: document.body.classList.contains('integre'), barre: document.querySelector('#side')?.checkVisibility?.(), ph: document.querySelector('#input')?.placeholder, texte: document.querySelector('#view')?.innerText.slice(0, 300) })).catch(e => ({ err: e.message })) : null;
  await page.screenshot({ path: join(OUT, 'sous-fil-a-droite.png') });
  check('Clic sur la carte du sous-fil : il s’ouvre dans un panneau encadré à droite, « Fils › nom », le fil parent reste ouvert', !!sfp && parseFloat(sfp.rad) >= 10 && /Fils › Oral anglais v6/.test(sfp.ariane) && !sfp.droite && sfp.hash.includes(ids[0]), JSON.stringify(sfp));
  check('Dans le panneau : le sous-fil seul (sans barres), ses messages, la saisie « Orienter ce sous-fil… »', !!dedans && dedans.integre && !dedans.barre && dedans.ph === 'Orienter ce sous-fil…' && /diapo 3/.test(dedans.texte || ''), JSON.stringify(dedans));
  await page.click('#sous-fil [data-sf="liste"]'); await sleep(800);
  // Les fils finis sont dans « Terminés » (replié) : on le déplie, comme l’utilisateur, pour voir leurs livrables.
  await page.evaluate(() => document.querySelector('#right-body details[data-pd-sec="termines"]')?.setAttribute('open', '')); await sleep(300);
  const fils = await page.evaluate(() => ({ txt: document.querySelector('#right-body')?.innerText.replace(/\s+/g, ' ') || '', livr: [...document.querySelectorAll('#right-body .pd-fl-f')].map(x => x.innerText.replace(/\s+/g, ' ')), proj: document.querySelectorAll('#right-body .pd-proj').length }));
  check('Panneau « Fils » : pourquoi le sous-fil t’attend, en une phrase', /Garder la photo du robot/.test(fils.txt), fils.txt.slice(0, 400));
  check('Panneau « Fils » : les livrables d’un sous-fil juste sous lui ; plus de sous-projets', fils.livr.some(x => /relecture\.md/.test(x)) && fils.proj === 0, JSON.stringify({ livr: fils.livr, proj: fils.proj }));
  const liste = await page.evaluate(() => ({ panneau: !!document.querySelector('#sous-fil'), titre: document.querySelector('#right .right-titre')?.textContent, droite: document.querySelector('#right')?.checkVisibility?.(), sections: [...document.querySelectorAll('#right [data-pd-sec]')].map(s => s.dataset.pdSec), texte: document.querySelector('#right-body')?.textContent || '' }));
  await page.screenshot({ path: join(OUT, 'fils-liste.png') });
  check('« Fils » : retour à la liste des sous-fils (N-1) du fil, rangés par état', !liste.panneau && liste.titre === 'Fils' && liste.droite && /Oral anglais v6/.test(liste.texte), JSON.stringify({ ...liste, texte: liste.texte.slice(0, 200) }));
  await page.click(`#right [data-thread-go$="${sf2}"]`); await sleep(2500);
  await page.click('#sous-fil [data-sf="large"]'); await sleep(400);
  const w2 = await page.$eval('#sous-fil', e => Math.round(e.getBoundingClientRect().width));
  check('« Élargir » : le panneau s’élargit', w2 > sfp.w + 100, `${sfp.w} → ${w2}`);
  await page.click('#sous-fil [data-sf="plein"]'); await sleep(1200);
  check('« Ouvrir en plein » : le sous-fil s’ouvre à la place, le panneau se ferme', page.url().includes(sf2) && !(await page.$('#sous-fil')), page.url());
  await page.evaluate(() => document.body.classList.remove('sf-large'));

  // ---------- Aperçu : deux panneaux encadrés, comme Claude ----------
  await page.goto(`${B}/#/p/jacquard/t/${ids[0]}`); await page.waitForSelector('#input'); await sleep(1000);
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.preview = 'donnees/note.md'; b.id = 'essai-apercu'; document.querySelector('#view .conv')?.append(b); });
  await page.evaluate(() => document.getElementById('essai-apercu')?.click()); await sleep(1500);
  const g = await page.evaluate(() => { const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(), c = getComputedStyle(e); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), rad: c.borderTopLeftRadius, bord: c.borderTopWidth }; }; return { ap: r('#apercu'), chat: r('#main'), on: document.body.classList.contains('ap-on'), w: innerWidth, h: innerHeight }; });
  await page.screenshot({ path: join(OUT, 'apercu-deux-panneaux.png') });
  check('Aperçu ouvert : le chat est un panneau encadré aux coins arrondis, comme l’aperçu', g.on && g.chat && g.ap && parseFloat(g.chat.rad) >= 10 && parseFloat(g.chat.bord) >= 1 && parseFloat(g.ap.rad) >= 10, JSON.stringify(g));
  check('… côte à côte, avec un espace entre eux et une marge autour', g.chat && g.ap && g.chat.l - g.ap.r >= 8 && g.w - g.chat.r >= 16 && g.chat.t >= 16 && g.h - g.chat.b >= 16, JSON.stringify(g));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack + ' | ' + log.slice(-300)); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  console.log(`\n[comme-claude-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
