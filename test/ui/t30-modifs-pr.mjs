// Suite 30 (30/11) : trois idées reprises de T3 Code, dans un vrai navigateur (Chromium de l'image), sur une COPIE isolée
// de Jacquard (faux modèle local, fausse forge, dépôt git jetable).
// Vérifie : bouton « modifs » du fil avec compteur +/− ; vue diff fichier par fichier (ajouts et retraits colorés, gros
// fichier replié, fichier sensible masqué) ; « Valider » (message proposé par l'agent, modifiable) → commit local ;
// « Ouvrir la PR… » → carte « Vers l'extérieur » dans « En attente de toi », RIEN ne part avant le clic sur la carte, puis
// le clic ouvre la PR ; repère « ↔ passé à … » quand le modèle change ; demande d'un sous-fil (deux niveaux) montrée dans le
// fil parent, réponse depuis le parent, la carte disparaît ; aucune erreur JavaScript.
// Captures : test/resultats/modifs-pr/ (ou $UI_OUT).
// Usage : node test/ui/t30-modifs-pr.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.UI_OUT || join(RACINE, 'test', 'resultats', 'modifs-pr'); mkdirSync(OUT, { recursive: true });
const MOCK = 7985, PORT = 7986, FORGE = 7987, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-agent-t30';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-modifs-'));
const genv = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@t' };
const g = (args, cwd) => execFileSync('git', args, { cwd, env: genv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tg = (args, cwd) => { try { return g(args, cwd); } catch { return null; } };
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({
  fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } },
  pr: { forges: [{ url_contient: 'distant.git', type: 'forgejo', api: `http://127.0.0.1:${FORGE}/api/v1`, depot: 'proprio/banc', jeton: 'jeton-forge-t30', nom: 'forge de test' }] },
}));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_TEST_TOKEN: JETON }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION; delete env.FORGEJO_TOKEN;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
const forge = [];
const forgeSrv = http.createServer(async (req, r) => { let b = ''; for await (const c of req) b += c; forge.push({ url: req.url, corps: JSON.parse(b || '{}'), auth: req.headers.authorization }); r.writeHead(201, { 'content-type': 'application/json' }); r.end(JSON.stringify({ number: 3, html_url: 'http://forge.test/proprio/banc/pulls/3' })); });

let br, page, mock;
const erreurs = [];
const cap = (n, p = page) => p.screenshot({ path: join(OUT, n + '.png') });
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const agent = async (action, body, th, projet) => (await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': JETON }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) })).json();
const attendreFin = async (tid, n) => { for (let i = 0; i < 120; i++) { const d = (await api(page, `/api/threads/${tid}`)).j; if (!d.occupe && (d.messages || []).filter(m => m.role === 'assistant').length >= n) return d; await sleep(250); } };

try {
  mock = await fauxModele(MOCK);
  await new Promise(r => forgeSrv.listen(FORGE, '127.0.0.1', r));
  // Dépôt git jetable + distant nu.
  const depot = join(run, 'depot'), distant = join(run, 'distant.git'); mkdirSync(depot);
  g(['init', '-q', '-b', 'main'], depot);
  writeFileSync(join(depot, 'moteur.py'), 'def couple(r, f):\n    return r * f\n\nVITESSE = 10\n');
  writeFileSync(join(depot, 'donnees.csv'), Array.from({ length: 600 }, (_, i) => `${i};${i * 2}`).join('\n') + '\n');
  g(['add', '-A'], depot); g(['commit', '-qm', 'base'], depot);
  g(['init', '-q', '--bare', distant], run); g(['remote', 'add', 'origin', distant], depot);
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg');
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  const pr = (await api(page, '/api/projects', { method: 'POST', body: { name: 'Bras articulé', rediger: false, niveau: 'edition' } })).j.project;
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(data, 'jacquard.db'));
  db.raw.prepare(`UPDATE projects SET dossier = ? WHERE id = ?`).run(depot, pr.id);
  const T = (await api(page, '/api/threads', { method: 'POST', body: { project_id: pr.id } })).j;
  db.raw.prepare(`UPDATE threads SET title = 'Corriger le calcul du couple' WHERE id = ?`).run(T.id);

  // (2) Repère de bascule : un vrai tour avec un modèle, puis un autre.
  await api(page, `/api/threads/${T.id}/messages`, { method: 'POST', body: { text: 'Le couple doit tenir compte du rendement 0,9.', sel: 'lmstudio:faux-modele' } });
  await attendreFin(T.id, 1);
  await api(page, `/api/threads/${T.id}/messages`, { method: 'POST', body: { text: 'Continue avec l’autre modèle.', sel: 'lmstudio:faux-modele-2' } });
  await attendreFin(T.id, 2);
  // L'« agent » a modifié le dépôt et propose son message.
  writeFileSync(join(depot, 'moteur.py'), 'RENDEMENT = 0.9\n\ndef couple(r, f):\n    return r * f * RENDEMENT\n\nVITESSE = 10\n');
  writeFileSync(join(depot, 'donnees.csv'), Array.from({ length: 600 }, (_, i) => `${i};${i * 3}`).join('\n') + '\n');
  writeFileSync(join(depot, 'test_moteur.py'), 'from moteur import couple\n\ndef test_couple():\n    assert abs(couple(2, 5) - 9) < 1e-9\n');
  writeFileSync(join(depot, '.env'), 'CLE=ne-pas-montrer\n');
  db.addMessage({ thread_id: T.id, role: 'assistant', author: 'lmstudio', model: 'faux-modele-2', content: 'Rendement ajouté, test écrit.\n\nCommit proposé : Ajoute le rendement au calcul du couple' });
  // (3) Sous-fils : Enfant (sous T) et Petit-enfant (sous Enfant) attendent l’utilisateur.
  const C = db.createThread({ project_id: pr.id, title: 'Mesurer les frottements', kind: 'fil' });
  const G = db.createThread({ project_id: pr.id, title: 'Choisir le capteur', kind: 'fil' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(T.id, C.id);
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(C.id, G.id);
  const qG = await agent('demander_a_utilisateur', { type: 'question', titre: 'Capteur de couple : HBM ou Futek ?' }, G.id, pr.id);
  const idG = Number(String(qG.numero || '').replace(/^Q/, '')) || qG.id;
  const accC = Number(db.raw.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, cree_le, vivante) VALUES ('accord:t30', 'permission', 'proprio', ?, ?, 'normale', 'Installer numpy dans le projet', ?, ?, 0)`).run(pr.id, C.id, JSON.stringify({ differee: 1, outil: 'natif:Bash', input: { command: 'pip install numpy' }, raisons: ['installation'], cible: 'pip install numpy', empreinte: 'x', expire_le: new Date(Date.now() + 3600e3).toISOString() }), new Date().toISOString()).lastInsertRowid);
  db.raw.close?.();

  await page.goto(`${B}/#/p/${pr.id}/t/${T.id}`);
  await page.waitForSelector('.conv', { timeout: 20000 }); await sleep(1500);
  // --- Repère de bascule ---
  const rep = await page.$$eval('.m-ev.mf-bascule', l => l.map(x => x.innerText));
  check('Repère « ↔ passé à … » affiché dans le fil au changement de modèle', rep.length === 1 && /↔ passé à faux-modele-2/.test(rep[0]), JSON.stringify(rep));
  // --- Remontée ---
  await page.waitForSelector('.mf-remontees', { timeout: 8000 }).catch(() => {});
  const rem = await page.$eval('.mf-remontees', e => e.innerText).catch(() => '');
  check('Remontée : les demandes des sous-fils apparaissent dans le fil parent (2 niveaux)', /Choisir le capteur/.test(rem) && /Mesurer les frottements/.test(rem) && /HBM ou Futek/.test(rem) && /numpy/.test(rem), rem.slice(0, 300));
  check('Remontée : lien vers le sous-fil sur chaque carte', (await page.$$('.mf-remontees [data-goto-thread]')).length >= 2);
  await page.$eval('.mf-remontees', e => e.scrollIntoView({ block: 'center' })); await sleep(200);
  await cap('1-remontee-dans-le-parent');
  await page.click(`.mf-remontees [data-dq-rep="${accC}:non"]`); await sleep(1200);
  const st = (await api(page, '/api/demandes')).j.find(d => d.id === accC);
  const rem2 = await page.$eval('.mf-remontees', e => e.innerText).catch(() => '');
  check('Réponse depuis le parent : décision enregistrée (refusée) et la carte disparaît du parent', st?.statut === 'refusee' && !/numpy/.test(rem2) && /HBM ou Futek/.test(rem2), `${st?.statut} | ${rem2.slice(0, 200)}`);
  const encore = await api(page, `/api/demandes/${accC}`, { method: 'POST', body: { decision: 'oui' } });
  check('Une seule décision : répondre à nouveau (depuis le sous-fil) est refusé', encore.status === 409);
  // --- Modifs : bouton et vue diff ---
  await page.waitForSelector('#modifs-btn:not([hidden])', { timeout: 8000 }).catch(() => {});
  const bt = await page.$eval('#modifs-btn', e => ({ t: e.innerText, h: e.hidden })).catch(() => ({ h: true }));
  check('Bouton « modifs » visible dans le fil, compteur +/−', !bt.h && /\+\d+/.test(bt.t) && /−\d+/.test(bt.t), JSON.stringify(bt));
  await page.click('#modifs-btn'); await page.waitForSelector('.mf-dlg .l4-diff-b', { timeout: 10000 }); await sleep(400);
  const vue = await page.evaluate(() => {
    const f = [...document.querySelectorAll('.mf-dlg details.mf-f')].map(d => ({ nom: d.querySelector('.l4-f-nom')?.innerText, open: d.open, pm: d.querySelector('.l4-pm')?.innerText, aj: d.querySelectorAll('tr.l4-l.aj').length, re: d.querySelectorAll('tr.l4-l.re').length }));
    const c = document.querySelector('.mf-dlg tr.l4-l.aj td.l4-code'); const coul = c ? getComputedStyle(c).color : null;
    return { f, tot: document.querySelector('.mf-tot')?.innerText, msg: document.getElementById('mf-message')?.value, coul, texte: document.querySelector('.mf-dlg').innerText };
  });
  const fm = vue.f.find(x => x.nom === 'moteur.py'), fd = vue.f.find(x => x.nom === 'donnees.csv'), fe = vue.f.find(x => x.nom === '.env');
  check('Vue diff : fichier par fichier (modifié, gros, nouveau, sensible)', vue.f.length === 4 && fm && fd && fe && vue.f.some(x => x.nom === 'test_moteur.py'), JSON.stringify(vue.f));
  check('Vue diff : ajouts et retraits colorés, compteur par fichier', fm?.aj >= 3 && fm?.re >= 1 && /\+\d+\s+−\d+/.test(fm.pm) && !!vue.coul, JSON.stringify({ fm, c: vue.coul }));
  check('Vue diff : gros fichier replié, petit fichier ouvert', fd && !fd.open && fm.open);
  check('Vue diff : fichier sensible sans contenu', !/ne-pas-montrer/.test(vue.texte));
  check('Message de commit proposé par l’agent, modifiable', vue.msg === 'Ajoute le rendement au calcul du couple', vue.msg);
  await cap('2-vue-diff');
  // Valider : refus tant que le .env est là ; puis commit.
  await page.click('#mf-valider'); await sleep(800);
  const toastSens = await page.$eval('#toasts', e => e.innerText).catch(() => '');
  check('Valider : refusé (fichier sensible), rien commité', /sensible/.test(toastSens) && g(['rev-list', '--count', 'HEAD'], depot) === '1', toastSens);
  rmSync(join(depot, '.env'));
  await page.click('[data-mf-fermer]'); await sleep(200); await page.click('#modifs-btn'); await page.waitForSelector('#mf-message'); await sleep(300);
  await page.fill('#mf-message', 'Ajoute le rendement (0,9) au calcul du couple');
  await page.click('#mf-valider'); await page.waitForSelector('.mf-commits', { timeout: 10000 }).catch(() => {}); await sleep(500);
  check('Valider : commit local sur la branche du fil, message modifié', /^fil\//.test(g(['rev-parse', '--abbrev-ref', 'HEAD'], depot)) && g(['log', '-1', '--format=%s'], depot) === 'Ajoute le rendement (0,9) au calcul du couple');
  check('Valider : rien n’est parti vers l’extérieur', !forge.length && !tg(['branch', '-a', '--list'], distant));
  await cap('3-apres-valider');
  // Ouvrir la PR : carte d'accord, rien ne part.
  await page.fill('#mf-pr-titre', 'Rendement dans le calcul du couple');
  await page.click('#mf-pr'); await sleep(1200);
  await page.waitForSelector('#attente-pop:not([hidden]) .aq-pr', { timeout: 10000 }).catch(() => {});
  const carte = await page.$eval('#attente-pop .aq-pr', e => e.closest('.aq').innerText).catch(() => '');
  check('Ouvrir la PR : carte « Vers l’extérieur » dans « En attente de toi », titre, branche et commit montrés', /Vers l’extérieur/.test(carte) && /Rendement dans le calcul du couple/.test(carte) && /fil\//.test(carte) && /main/.test(carte), carte.slice(0, 400));
  check('Carte PR : aucun jeton affiché', !/jeton-forge-t30/.test(carte));
  check('Avant le clic sur la carte : rien n’est parti (forge vide, branche absente du distant)', !forge.length && !tg(['rev-parse', '--verify', 'refs/heads/' + g(['rev-parse', '--abbrev-ref', 'HEAD'], depot)], distant));
  await cap('4-carte-pr');
  const q = await page.$eval('#attente-pop .aq-pr', e => e.closest('.aq').dataset.q);
  await page.click(`#attente-pop [data-dq-rep="${q}:oui"]`);
  for (let i = 0; i < 40 && !forge.length; i++) await sleep(200);
  await sleep(800);
  check('Clic sur la carte : PR ouverte sur la forge (titre, tête, base figés), jeton côté serveur', forge.length === 1 && forge[0].corps.title === 'Rendement dans le calcul du couple' && forge[0].corps.base === 'main' && /^fil\//.test(forge[0].corps.head) && forge[0].auth === 'token jeton-forge-t30', JSON.stringify(forge));
  await cap('5-pr-ouverte');
  await page.keyboard.press('Escape'); await sleep(300);
  await page.goto(`${B}/#/p/${pr.id}/t/${T.id}`); await sleep(1500);
  const lignes = await page.$$eval('.m-ev', l => l.map(x => x.innerText).join(' | '));
  check('Fil : lignes « Validé : commit … » et résultat de la PR', /Validé : commit/.test(lignes) && /Fait : .*Ouvrir une PR/.test(lignes), lignes.slice(-500));
  await cap('6-fil-apres');
  // Téléphone : bouton et vue diff utilisables.
  const tel = await (await br.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block', storageState: await ctx.storageState() })).newPage();
  tel.on('pageerror', e => erreurs.push(e.message));
  await tel.goto(`${B}/#/p/${pr.id}/t/${T.id}`); await tel.waitForSelector('.conv', { timeout: 20000 }); await sleep(1500);
  const tb = await tel.$('#modifs-btn:not([hidden])');
  if (tb) { await tb.click(); await tel.waitForSelector('.mf-dlg', { timeout: 8000 }).catch(() => {}); await sleep(400); }
  check('Téléphone : vue des modifs sans défilement horizontal de la page', !!tb && !(await tel.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  await cap('7-telephone-modifs', tel);
  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, (e.stack || e.message) + '\n' + log.slice(-800)); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock?.close(); forgeSrv.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt30-modifs-pr : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
