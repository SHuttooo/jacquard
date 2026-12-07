// Suite 21 (30/11) : « Répondre » à une question de « En attente de toi », sur une COPIE isolée de Jacquard, avec captures.
// Bug : dans la liste « À décider » (onglet « En attente de toi » du panneau droit), « Répondre… » ouvrait le panneau
// flottant, que l'écouteur « clic en dehors » refermait aussitôt : rien ne se passait. Maintenant la zone de réponse est
// toujours sur place (textarea + Répondre), dans la liste, le panneau flottant et le téléphone ; la réponse part dans le
// fil (action repondre de /api/attente/:id), la demande est close (statut faite, « répondu : … ») et le fil reprend. Le bouton « Confirmer… »
// (data-go-attente) n'est plus refermé non plus. Captures : test/resultats/repondre/.
// Usage : node test/ui/t21-repondre.mjs [dossier du code]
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
const OUT = join(RACINE, 'test', 'resultats', 'repondre'); mkdirSync(OUT, { recursive: true });
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t21';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const TITRE = 'Quelles dates et heures pour les cours déjà faits chez École Démo ?';

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-rep-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 200; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page, A;
const erreurs = [];
const cap = n => page.screenshot({ path: join(OUT, n + '.png') });
const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body, headers]);
const deposer = async titre => ((await api('/api/agent/demander_a_utilisateur', 'POST', { _project: 'jacquard', _thread: A, type: 'question', titre }, { 'x-jacquard-token': JETON })).j.demande ?? "").toString().replace(/^Q/i, "");
const listeDemandes = async () => { const j = (await api('/api/demandes')).j; return Array.isArray(j) ? j : (j.demandes || []); };
const demande = async n => (await listeDemandes()).find(d => String(d.id) === String(n));
const messages = async () => (await api(`/api/threads/${A}`)).j.messages || [];
const libre = async () => { let k = 0; for (let i = 0; i < 80 && k < 4; i++) { k = (await api(`/api/threads/${A}`)).j.occupe ? 0 : k + 1; await sleep(400); } };
const ouvrirFil = async () => { await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.reload(); await page.waitForSelector('#input'); await sleep(900); };

async function scenario(nom, ouvrirZone, zone) {
  const n = await deposer(`${TITRE} (${nom})`);
  check(`${nom} : question déposée par la route agent`, !!n, n);
  await ouvrirFil(); await ouvrirZone(); await sleep(900);
  const carte = `${zone} [data-att="${n}:repondre"]`;
  await page.waitForSelector(carte, { state: 'visible', timeout: 8000 }).catch(() => {});
  const vis = await page.evaluate(([z, n]) => { const b = document.querySelector(`${z} [data-att="${n}:repondre"]`); if (!b || !b.offsetParent) return null; const c = b.closest('.dq, .aq'), t = c.querySelector('.aq-rep'), r = t?.getBoundingClientRect(), br = b.getBoundingClientRect(); return { texte: !!t && !!t.offsetParent && r.width > 150 && r.height > 20, bouton: br.width > 0 && br.right <= innerWidth + 1 && br.left >= 0, defil: document.documentElement.scrollWidth <= innerWidth + 1, ancien: !!c.querySelector('[data-go-attente]') }; }, [zone, n]);
  await cap(`${nom}-1-avant`);
  check(`${nom} : zone de réponse (textarea + Répondre) visible sur place, sans bouton « Répondre… » trompeur`, vis?.texte && vis.bouton && !vis.ancien, JSON.stringify(vis));
  check(`${nom} : pas de défilement horizontal`, vis?.defil, JSON.stringify(vis));
  // Clic sur Répondre sans texte : message clair, rien de parti.
  await page.click(carte); await sleep(300);
  const toast = await page.evaluate(() => document.querySelector('#toasts')?.innerText || '');
  check(`${nom} : Répondre sans texte → « Écris ta réponse d’abord », la demande reste ouverte`, /Écris ta réponse/.test(toast) && (await demande(n))?.statut === 'ouverte', toast);
  // Texte puis envoi.
  const zt = `${zone} .dq:has([data-att="${n}:repondre"]) .aq-rep, ${zone} .aq:has([data-att="${n}:repondre"]) .aq-rep`;
  await page.fill(zt, 'Lundi 10 h et jeudi 14 h, deux séances de 2 h.');
  await cap(`${nom}-2-texte`);
  const avant = (await messages()).length;
  await page.click(carte);
  for (let i = 0; i < 20 && !['faite', 'repondue'].includes((await demande(n))?.statut); i++) await sleep(400);
  const d = await demande(n);
  check(`${nom} : la demande est close (statut faite, « répondu : … ») avec la réponse`, ['faite', 'repondue'].includes(d?.statut) && /Lundi 10 h/.test(d.reponse || ''), JSON.stringify(d).slice(0, 300));
  await sleep(1200); await libre();
  const ms = await messages();
  check(`${nom} : la réponse arrive dans le fil, qui reprend (réponse du modèle)`, ms.some(m => /Réponse de l’utilisateur à Q\d+/.test(m.content || '') && /Lundi 10 h/.test(m.content)) && ms.length > avant + 1 && ms.at(-1).role === 'assistant', JSON.stringify(ms.slice(-3).map(m => [m.role, String(m.content).slice(0, 80)])));
  await cap(`${nom}-3-apres`);
  const restant = await page.$(carte);
  check(`${nom} : la carte ne propose plus de réponse`, !restant || !(await restant.isVisible()));
}

try {
  await demarrer();
  br = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await br.newContext({ viewport: { width: 1700, height: 900 }, serviceWorkers: 'block', permissions: ['microphone'] });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Cours École Démo' });

  // Bureau : liste « À décider » (onglet « En attente de toi » du panneau droit).
  await scenario('bureau-liste', async () => {}, '#right-body'); // panneau de droite : « À toi » en tête du flux (plus d'onglets, 30/11)
  // Bureau : panneau flottant (cloche).
  await scenario('bureau-panneau', async () => { await page.click('.attente-btn:visible'); await page.waitForSelector('#attente-pop:not([hidden])'); }, '#attente-pop');
  await page.keyboard.press('Escape');
  // Le panneau ne se referme pas sur un bouton data-go-attente (Confirmer…) cliqué depuis la page.
  await ouvrirFil();
  await page.evaluate(() => { const b = document.createElement('button'); b.id = 'essai-go'; b.dataset.goAttente = ''; b.textContent = 'Confirmer…'; b.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:99'; document.body.append(b); });
  await page.click('#essai-go'); await sleep(400);
  check('« Confirmer… » (data-go-attente) ouvre le panneau et il reste ouvert', await page.evaluate(() => !document.querySelector('#attente-pop').hidden));
  await page.keyboard.press('Escape');


  // Dictée : la pastille « Tab : insérer » ne se superpose pas à l'aide « Entrée : insérer · Envoyer : envoyer · Échap : annuler ».
  await page.setViewportSize({ width: 1700, height: 900 });
  await page.route('**/api/threads/*/suggestion', r => r.fulfill({ json: { suggestion: 'Lance les tests et dis-moi ce qui échoue.', raison: null, cache: false } }));
  await ouvrirFil(); await sleep(1200);
  const hint = () => page.evaluate(() => { const h = document.querySelector('#sugg-hint'), r = document.querySelector('#rec'); return { hint: !!h && !h.hidden && h.offsetParent !== null, rec: !!r && !r.hidden }; });
  let h0 = await hint(); await cap('dictee-0-suggestion');
  check('avant la dictée : la pastille de suggestion est affichée', h0.hint && !h0.rec, JSON.stringify(h0));
  await page.keyboard.press('Control+Space'); await sleep(1500);
  let h1 = await hint(); await cap('dictee-1-en-cours');
  check('dictée active (aide « Entrée : insérer… » affichée) : la pastille de suggestion est masquée', h1.rec && !h1.hint, JSON.stringify(h1));
  await page.keyboard.press('Escape'); await sleep(1200);
  let h2 = await hint(); await cap('dictee-2-apres');
  check('dictée annulée : la suggestion revient', !h2.rec && h2.hint, JSON.stringify(h2));
  await page.unroute('**/api/threads/*/suggestion');

  // Téléphone 390 px : tiroir droit.
  await page.setViewportSize({ width: 390, height: 800 });
  await scenario('telephone', async () => { await page.click('[data-act="toggle-right"]'); await sleep(300); }, '#right-body');
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t21-repondre.json'), JSON.stringify({ suite: 'repondre', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[repondre-ui] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
