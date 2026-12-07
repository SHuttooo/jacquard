// Suite 32 (lot G, 30/11) : vu à l'écran, sur une COPIE isolée de Jacquard, avec captures.
//  #107 : l'échéance d'un jeton Google (client en mode Test) apparaît dans « En attente de toi » (geste, pas un accord),
//         notifiée une seule fois par jeton, même après un redémarrage et après « Effacer » ;
//  #96  : « Agents en cours » montre le coût en euros de chaque agent (session en cours, tout le fil) et le total des
//         sessions en cours.
// Usage : node test/ui/t32-lot-g.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes, createCipheriv } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'lot-g'); mkdirSync(OUT, { recursive: true });
const MOCK = 7983, PORT = 7984, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-lotg-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const data = join(run, 'data');
// Faux compte Google « pro » connecté il y a 6 j 12 h (jeton chiffré comme server/gmail.mjs le fait) : échéance dans 12 h.
const gdir = join(run, 'google'); mkdirSync(gdir, { recursive: true });
const cle = randomBytes(32); writeFileSync(join(gdir, 'cle'), cle.toString('base64'));
const connecte_le = new Date(Date.now() - (6 * 24 + 12) * 36e5).toISOString();
{ const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', cle, iv); const d = Buffer.concat([c.update(JSON.stringify({ refresh_token: 'faux', access_token: null, expire: 0, portees: 'https://www.googleapis.com/auth/gmail.readonly', connecte_le, adresse: 'pro@example.org' }), 'utf8'), c.final()]);
  writeFileSync(join(gdir, 'pro.chiffre'), JSON.stringify({ v: 1, algo: 'aes-256-gcm', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: d.toString('base64') })); }
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_GMAIL_DIR: gdir, JACQUARD_ACCORDS_RELANCER: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
const base = () => new DatabaseSync(join(data, 'jacquard.db'));
const notifsGoogle = () => { const d = base(); try { return d.prepare(`SELECT COUNT(*) n FROM push_journal WHERE corps LIKE '%Reconnecter le compte Google « pro »%'`).get().n; } finally { d.close(); } };
const cartesGoogle = async () => (await f('/api/demandes')).filter?.(d => /^Reconnecter le compte Google « pro » avant /.test(d.titre)) || [];

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  await sleep(4500); // contrôle des échéances : 3 s après le démarrage en instance de test
  let cg = await cartesGoogle();
  check('#107 API : une entrée « Reconnecter le compte Google « pro » avant … » (geste)', cg.length === 1 && cg[0].type === 'geste' && cg[0].statut === 'ouverte', JSON.stringify(cg.map(d => [d.titre, d.type, d.statut])));
  check('#107 : une notification envoyée', notifsGoogle() === 1, String(notifsGoogle()));

  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { localStorage.setItem('jacquard.sel', JSON.stringify('lmstudio:faux-modele')); await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(B + '/#/jacquard'); await page.waitForSelector('#input'); await sleep(800);
  await page.goto(B + `/#/attente/${cg[0]?.id || ''}`); await sleep(1500);
  const txtAtt = await page.evaluate(() => document.body.innerText);
  await cap('attente-echeance-google');
  check('#107 à l’écran : « En attente de toi » montre l’échéance du compte pro (hors page Connecteurs)', /Reconnecter le compte Google « pro » avant/.test(txtAtt), txtAtt.slice(0, 600));

  // Redémarrage : pas de seconde entrée ni de seconde notification.
  await arreter(); await demarrer(); await sleep(4500); cookie = ''; await f('/api/login', { method: 'POST', body: LOGIN });
  cg = await cartesGoogle();
  check('#107 après redémarrage : toujours une seule entrée, toujours une seule notification', cg.filter(d => d.statut === 'ouverte').length === 1 && notifsGoogle() === 1, JSON.stringify({ n: cg.length, notifs: notifsGoogle() }));
  // Effacée par l’utilisateur : ne revient pas au contrôle suivant (redémarrage = contrôle immédiat).
  const ef = await f('/api/attente/effacer', { method: 'POST', body: { ids: [String(cg[0].id)] } });
  await arreter(); await demarrer(); await sleep(4500); cookie = ''; await f('/api/login', { method: 'POST', body: LOGIN });
  cg = await cartesGoogle();
  check('#107 effacée : ne revient pas, pas de nouvelle notification', !cg.some(d => d.statut === 'ouverte') && notifsGoogle() === 1, JSON.stringify({ effacer: [ef?._code, ef?.effacees], cartes: cg.map(d => d.statut), notifs: notifsGoogle() }));

  // #96 : un agent qui travaille (faux modèle lent), avec des tours déjà coûtés (session s2 en cours, s1 plus ancienne).
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'TP4 robotique', rediger: false } })).project;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: proj.id } });
  await f(`/api/threads/${fil.id}`, { method: 'PATCH', body: { title: 'Rapport du TP4' } });
  { const d = base(); const ins = d.prepare(`INSERT INTO runs(thread_id, project_id, kind, provider, model, cost_equiv_usd, session_id, ok, started_at) VALUES (?, ?, 'chat', 'claude', 'opus', ?, ?, 1, ?)`);
    const t = new Date(Date.now() - 600e3).toISOString(); ins.run(fil.id, proj.id, 2.0, 's1', t); ins.run(fil.id, proj.id, 1.0, 's2', t); ins.run(fil.id, proj.id, 0.5, 's2', t); d.close(); }
  await f(`/api/threads/${fil.id}/messages`, { method: 'POST', body: { text: 'LENT', sel: 'lmstudio:faux-modele' } });
  let o = null; for (let i = 0; i < 40; i++) { o = await f('/api/orchestration'); if ((o.noeuds || []).some(n => n.id === fil.id && n.etat === 'en_cours')) break; await sleep(250); }
  const n = (o?.noeuds || []).find(x => x.id === fil.id);
  check('#96 API : l’agent porte son coût (session 1,29 €, fil 3,01 €) et le total des sessions en cours', n && Math.abs(n.cout_session_eur - 1.29) < 0.01 && Math.abs(n.cout_fil_eur - 3.01) < 0.01 && Math.abs((o.cout_sessions_eur ?? 0) - 1.29) < 0.01, JSON.stringify({ n: n && { etat: n.etat, s: n.cout_session_eur, f: n.cout_fil_eur }, tot: o?.cout_sessions_eur }));
  cookie = '';
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(B + '/#/agents'); await page.waitForSelector('.manager', { timeout: 10000 }); await sleep(1200);
  const ag = await page.evaluate(() => { const l = [...document.querySelectorAll('.ag-l')].find(x => /Rapport du TP4/.test(x.innerText)); const tot = document.querySelector('.ag-cout-tot'); return { ligne: l?.innerText || '', cout: l?.querySelector('.ag-cout')?.innerText || '', visible: !!l?.querySelector('.ag-cout')?.getBoundingClientRect().width, tot: tot?.innerText || '' }; });
  await cap('agents-en-cours-cout');
  check('#96 à l’écran : la carte de l’agent montre « 1,29 € cette session · 3,01 € en tout »', ag.visible && /1,29\s€ cette session/.test(ag.cout) && /3,01\s€ en tout/.test(ag.cout), JSON.stringify(ag));
  check('#96 à l’écran : total « Sessions en cours : 1,29 € » en tête', /Sessions en cours : 1,29\s€/.test(ag.tot), JSON.stringify(ag));
  await page.setViewportSize({ width: 390, height: 800 }); await sleep(500);
  const tel = await page.evaluate(() => ({ defil: document.documentElement.scrollWidth <= innerWidth + 1, cout: !!document.querySelector('.ag-cout')?.getBoundingClientRect().width }));
  await cap('agents-en-cours-cout-telephone');
  check('#96 téléphone : coût visible, pas de défilement horizontal', tel.defil && tel.cout, JSON.stringify(tel));
  await f(`/api/threads/${fil.id}/stop`, { method: 'POST' });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t32-lot-g.json'), JSON.stringify({ suite: 'lot-g', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[lot-g-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
