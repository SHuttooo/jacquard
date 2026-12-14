// Suite 49 (07/12/2026) : cartes de question tout en bas du fil, Oui / Non par point, réponse qui relance l'agent ;
// fils à rôle marqués et en tête de « Fils du projet ». Sur une COPIE isolée, données fictives.
// Usage : node test/ui/t49-cartes-question.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const AVANT = process.env.AVANT === '1';
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'cartes-question'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t49';
const res = [];
const check = (nom, ok, detail = '') => { if (AVANT) return true; res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'camille', nom: 'Camille (fictif)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t49-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
// Données fictives : projets épinglés d'exemple (jamais les vrais projets).
writeFileSync(join(app, 'config', 'projets-epingles.yaml'), YAML.stringify({ epingles: [{ id: 'carnet-voyage', nom: 'Carnet de voyage' }, { id: 'potager', nom: 'Potager' }, { id: 'appli-meteo', nom: 'Appli météo' }], rattachements: [], groupes: [] }));
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body, headers]);
const visibleJacquard = () => page.evaluate(() => {
  const t = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { const n = w.currentNode, e = n.parentElement; if (/Jacquard/.test(n.textContent) && e?.checkVisibility?.()) t.push(n.textContent.trim().slice(0, 80)); }
  for (const e of document.querySelectorAll('[title],[placeholder],[aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) { const v = e.getAttribute(a); if (v && /Jacquard/.test(v) && e.checkVisibility?.()) t.push(`${e.outerHTML.slice(0, 160)} ${a}=${v.slice(0, 80)}`); }
  return t;
});

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', deviceScaleFactor: 1 });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  // Projet avec un fil à rôle, un fil simple ancien et un fil simple récent.
  const P = (await api('/api/projects', 'POST', { name: 'Jeu vidéo', but: 'Exemple fictif.', parent_id: 'jacquard' })).j.project.id;
  const fil = async t => { const id = (await api('/api/threads', 'POST', { project_id: P })).j.id; await api(`/api/threads/${id}`, 'PATCH', { title: t }); return id; };
  const R = await fil('Directeur de jeu'), V = await fil('Fil simple ancien'), N = await fil('Fil simple récent');
  const { DatabaseSync } = await import('node:sqlite');
  const base = new DatabaseSync(join(run, 'data', 'jacquard.db'));
  base.prepare(`CREATE TABLE IF NOT EXISTS roles_fils (thread_id TEXT PRIMARY KEY, role TEXT NOT NULL, cree_le TEXT NOT NULL)`).run();
  base.prepare(`INSERT INTO roles_fils(thread_id, role, cree_le) VALUES (?, 'directeur-jeu', ?)`).run(R, new Date().toISOString());
  const vieux = new Date(Date.now() - 3 * 3600e3).toISOString();
  base.prepare(`UPDATE threads SET updated_at = ? WHERE id IN (?, ?)`).run(vieux, R, V);
  base.close();
  const proj = (await api(`/api/projects/${P}`)).j;
  const fr = proj.fils.find(t => t.id === R);
  check('Serveur : le fil à rôle porte son rôle', fr?.role === 'directeur-jeu' && !!fr.role_nom, JSON.stringify(fr && { role: fr.role, nom: fr.role_nom }));
  await page.goto(`${B}/#/p/${P}`); await page.waitForSelector('#input'); await sleep(2000);
  // Filtre de la liste des fils (08/12) : « Actifs » par défaut ; ces fils sont inactifs, on montre « Tous ».
  await page.click('[data-fils-filtre="tous"]').catch(() => {}); await sleep(300);
  const ordre = await page.$$eval('#threads .item[data-thread]', l => l.map(x => ({ t: x.querySelector('.lbl')?.textContent.trim(), role: x.classList.contains('fil-a-role'), ic: x.querySelector('i[data-i]')?.dataset.i, titre: x.title })));
  const iR = ordre.findIndex(x => x.t === 'Directeur de jeu'), iV = ordre.findIndex(x => x.t === 'Fil simple ancien'), iN = ordre.findIndex(x => x.t === 'Fil simple récent');
  // « directeur-jeu » a son icône propre (objectifs) ; l'étoile par défaut serait le signe d'un rôle non reconnu (fiche 962da9b1db09).
  check('Barre de gauche : fil à rôle marqué de l’icône de SON rôle (pas l’étoile par défaut), info-bulle', ordre[iR]?.role && ordre[iR]?.ic === 'objectifs' && /rôle/.test(ordre[iR]?.titre), JSON.stringify(ordre));
  check('Barre de gauche : fil à rôle AVANT un fil simple ancien', iR >= 0 && iV > iR, JSON.stringify(ordre.map(x => x.t)));
  check('Barre de gauche : un fil simple tout récent peut passer devant', iN >= 0 && iN < iR, JSON.stringify(ordre.map(x => x.t)));
  const side = await page.$('#side'); if (side) await side.screenshot({ path: join(OUT, 'fils-roles.png') });

  // Carte de question à plusieurs points, posée PENDANT le tour ; la réponse de l'agent arrive après.
  const A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Organisation du jeu' });
  const texte = 'Réponds par exemple « 1 oui, 2 oui, 3 oui ».\n1. Accord durable pour un script fixe sur ton PC.\n2. Un chantier pour que les agents lancent ce script.\n3. Une courte vidéo si les captures ne marchent pas.\nDétail : architecture/ARCHITECTURE.md';
  await api('/api/agent/demander_a_utilisateur', 'POST', { _project: 'jacquard', _thread: A, type: 'question', titre: '3 oui/non pour la nouvelle organisation', detail: texte }, { 'x-jacquard-token': JETON });
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(1500);
  await page.fill('#input', 'Et ensuite ?'); await page.keyboard.press('Enter'); await sleep(5000);
  const pos = await page.evaluate(() => {
    const conv = document.querySelector('#view .conv'); const kids = [...conv.children];
    const iCarte = kids.findIndex(c => c.querySelector?.('.acc-carte.aq') || c.matches?.('.acc-carte.aq'));
    const iDernierMsg = kids.map((c, i) => c.querySelector?.('.m-bot, .m-user-wrap') || c.matches?.('.m-bot, .m-user-wrap') ? i : -1).filter(i => i >= 0).at(-1);
    const carte = document.querySelector('#view .acc-carte.aq');
    return { iCarte, iDernierMsg, n: kids.length, points: carte ? [...carte.querySelectorAll('.aq-pt')].map(p => p.querySelector('.aq-pt-t').textContent) : [], intro: carte?.querySelector('.aq-texte')?.textContent || '', boutons: carte ? [...carte.querySelectorAll('.acc-carte-b button')].map(b => b.textContent.trim()) : [] };
  });
  check('Carte de question : tout en bas, après la réponse de l’agent', pos.iCarte > pos.iDernierMsg && pos.iDernierMsg >= 0, JSON.stringify(pos));
  check('Carte : un Oui / Non par point (3 points), intro sans la liste', pos.points.length === 3 && !/1\./.test(pos.intro) && /Détail/.test(pos.intro), JSON.stringify(pos));
  check('Carte : « Valider tout » et « Tout refuser »', pos.boutons.includes('Valider tout') && pos.boutons.includes('Tout refuser'), JSON.stringify(pos.boutons));
  const pts = await page.$$('#view .acc-carte.aq .aq-pt');
  await (await pts[0].$('[data-aq-choix="oui"]')).click(); await (await pts[1].$('[data-aq-choix="non"]')).click(); await (await pts[2].$('[data-aq-choix="oui"]')).click();
  const rep = await page.$eval('#view .acc-carte.aq .aq-rep', t => t.value);
  check('Carte : les choix s’écrivent dans la réponse (« 1 oui, 2 non, 3 oui »)', rep === '1 oui, 2 non, 3 oui', rep);
  await page.screenshot({ path: join(OUT, 'carte-bas.png') });
  const carte = await page.$('#view .acc-carte.aq'); if (carte) await carte.screenshot({ path: join(OUT, 'carte-points.png') });
  await page.click('#view .acc-carte.aq [data-att$=":repondre"]'); await sleep(3000);
  const msgs = (await api(`/api/threads/${A}`)).j.messages || [];
  check('Réponse : l’agent est relancé tout seul avec « 1 oui, 2 non, 3 oui »', msgs.some(m => /Réponse de l’utilisateur à Q\d+/.test(m.content) && /1 oui, 2 non, 3 oui/.test(m.content)) && msgs.at(-1)?.role === 'assistant', msgs.map(m => m.role + ':' + String(m.content).slice(0, 60)).join(' | '));
  check('Après réponse : plus de carte ouverte en bas', !(await page.$('#view .acc-carte.aq.ouverte')));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { console.error(e); res.push({ nom: 'exception', ok: false }); }
finally { await br?.close(); await arreter(); mock.close(); }
const ko = res.filter(r => !r.ok);
console.log(`\n[cartes-question] ${res.length - ko.length}/${res.length} OK → ${OUT}`);
process.exit(ko.length ? 1 : 0);
