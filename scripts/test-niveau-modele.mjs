// Défaut #3 (30/11) : niveau d'accès du projet visible, et « sans outils » à côté du sélecteur de modèle.
// 1) Module pur web/niveau-modele.js ; 2) interface réelle (serveur isolé + Chromium de l'image) : projet en Lecture →
// « Niveau : Lecture » sur le bouton et pastille « Lecture » à côté du nom du projet ; fil sur ChatGPT (Codex) →
// « ⚠ sans outils » à côté du sélecteur ; fil sur Claude → rien.
// Usage : node --no-warnings scripts/test-niveau-modele.mjs   (captures si CAPTURES=<dossier>)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb } from '../server/db.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0, srv = null, nav = null;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 400) : JSON.stringify(i).slice(0, 400)); } };

// ---------- 1. Module pur ----------
const { niveauEffectif, libelleNiveau, outilsDuModele, cibleDuChoix } = await import(pathToFileURL(join(ROOT, 'web', 'niveau-modele.js')).href);
const m2 = { id: 'etudes-m2', name: 'Études M2', niveau: 'lecture' };
let L = libelleNiveau({ project: m2 });
check('Projet en Lecture : « Niveau : Lecture », source projet, nom du projet dans l\'info-bulle', L.texte === 'Niveau : Lecture' && L.source === 'projet' && /Études M2/.test(L.titre) && L.classe === 'niv-lecture', L);
L = libelleNiveau({ project: { ...m2, niveau: 'edition' }, thread: { niveau: 'lecture', parent_thread_id: 'p' } });
check('Fil lancé par un autre fil, plus restreint que le projet : « hérité du fil qui a lancé celui-ci »', L.texte === 'Niveau : Lecture' && L.source === 'parent' && /hérité/i.test(L.titre), L);
check('Fil choisi en Exécution dans un projet en Édition : source fil', niveauEffectif({ project: { niveau: 'edition' }, thread: { niveau: 'execution' } }).source === 'fil');
check('Harnais du projet : niveau plafonné et dit', libelleNiveau({ project: { ...m2, niveau: 'execution' }, niveauMax: 'edition' }).texte === 'Niveau : Édition' && /plafonné par le harnais/i.test(libelleNiveau({ project: { ...m2, niveau: 'execution' }, niveauMax: 'edition' }).titre));
const PROV = [{ id: 'claude', nom: 'Claude (abonnement)', type: 'claude-cli' }, { id: 'codex', nom: 'ChatGPT / Codex (abonnement)', type: 'codex-cli' }, { id: 'antigravity', nom: 'Google / Antigravity (abonnement)', type: 'agy-cli' }, { id: 'lmstudio', nom: 'LM Studio (local)', type: 'openai-local', local: true }];
check('Claude : pas de pastille', outilsDuModele('claude:opus', { providers: PROV }) === null);
check('Gemini par Antigravity (outils de Jacquard) : pas de pastille', outilsDuModele('antigravity:gemini-4-argon', { providers: PROV }) === null);
// 04/12 : Codex reçoit les outils de Jacquard (MCP) ; la pastille « sans outils » restait affichée à tort (capture de l’utilisateur, 15h01).
check('ChatGPT (Codex) avec les outils de Jacquard : pas de pastille', outilsDuModele('codex:', { providers: PROV, niveau: 'edition' }) === null);
const o = outilsDuModele('codex:', { providers: PROV.map(p => p.id === 'codex' ? { ...p, outils_jacquard: false } : p), niveau: 'edition' });
check('ChatGPT (Codex) réglé « outils_jacquard: false » : « sans outils », lecture seule hors Exécution', o?.court === 'sans outils' && /lecture seule/.test(o.titre) && /ChatGPT/.test(o.titre), o);
check('Fournisseur marqué sans_outils dans la config (ex. Gemini) : « sans outils »', outilsDuModele('antigravity:x', { providers: PROV.map(p => p.id === 'antigravity' ? { ...p, sans_outils: true } : p) })?.court === 'sans outils');
check('Auto : la pastille suit le premier maillon de la chaîne (codex sans outils → pastille ; codex, claude → rien)', outilsDuModele('auto', { providers: PROV.map(p => p.id === 'codex' ? { ...p, outils_jacquard: false } : p), chaineAuto: ['codex:'] })?.court === 'sans outils' && outilsDuModele('auto', { providers: PROV, chaineAuto: ['codex:'] }) === null && outilsDuModele('auto', { providers: PROV, chaineAuto: ['claude:opus', 'claude:sonnet'] }) === null && cibleDuChoix('auto', { chaineAuto: [{ antigravity: null }] }).id === 'antigravity');

// ---------- 2. Interface réelle ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-niveau-ui-'));
const PORT = 7930 + Math.floor(Math.random() * 50), B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-niveau';
try {
  const TDIR = join(dir, 'srv'); mkdirSync(TDIR);
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const x = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = x.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; let j = null; try { j = await x.json(); } catch {} return { status: x.status, j }; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const prov = (await f('/api/providers')).j?.fournisseurs || [];
  check('/api/providers : type de chaque fournisseur (codex-cli pour ChatGPT)', prov.some(p => p.id === 'codex' && p.type === 'codex-cli'), prov.map(p => `${p.id}:${p.type}`));
  const dbs = openDb(join(TDIR, 'jacquard.db'));
  const proj = (await f('/api/projects', { method: 'POST', body: { name: 'Études M2', niveau: 'lecture', rediger: false } })).j.project;
  if (proj.niveau !== 'lecture') dbs.raw.prepare(`UPDATE projects SET niveau = 'lecture' WHERE id = ?`).run(proj.id);
  const thClaude = dbs.createThread({ project_id: proj.id, title: 'Fil Claude' });
  dbs.raw.prepare(`UPDATE threads SET choix_modele = 'claude:opus' WHERE id = ?`).run(thClaude.id);
  const thCodex = dbs.createThread({ project_id: proj.id, title: 'Fil ChatGPT' });
  dbs.raw.prepare(`UPDATE threads SET choix_modele = 'codex:' WHERE id = ?`).run(thCodex.id);
  for (const t of [thClaude, thCodex]) dbs.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: 'Bonjour' });

  let chromium = null; try { ({ chromium } = await import('playwright')); } catch (e) { console.log('(playwright :', e.message, ')'); }
  const exe = process.env.CHROME || ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
  if (!chromium) check('Interface : playwright disponible', false, 'playwright absent');
  else {
    nav = await chromium.launch({ executablePath: existsSync(chromium.executablePath?.() || '') ? undefined : exe });
    const ctx = await nav.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.request.post(B + '/api/login', { headers: { 'x-jacquard-client': '1' }, data: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const page = await ctx.newPage(); const erreurs = [];
    page.on('pageerror', e => erreurs.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|net::|Failed to load resource/.test(m.text())) erreurs.push(m.text()); });
    const C = process.env.CAPTURES; if (C) mkdirSync(C, { recursive: true });
    const ouvrir = async t => {
      await page.goto(`${B}/#/p/${encodeURIComponent(proj.id)}/t/${t.id}`);
      await page.waitForFunction(() => /Niveau/.test(document.querySelector('#pick-level span')?.textContent || ''), null, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500); // fournisseurs chargés en arrière-plan
    };
    await ouvrir(thCodex);
    const niv = await page.textContent('#pick-level span');
    const titre = await page.getAttribute('#pick-level', 'title');
    check('Bouton du niveau : « Niveau : Lecture »', niv === 'Niveau : Lecture', niv);
    check('Info-bulle du niveau : ce que fait Lecture et que c\'est le niveau du projet', /lit et cherche/.test(titre || '') && /Études M2/.test(titre || ''), titre);
    const badge = await page.$('#niv-projet');
    check('Pastille « Lecture » à côté du nom du projet (en haut)', !!badge && (await badge.textContent()) === 'Lecture' && (await badge.isVisible()), badge ? await badge.textContent() : 'absente');
    // 04/12 : ChatGPT / Codex a les outils de Jacquard → plus de « ⚠ sans outils » (elle s'affichait à tort).
    const sansPastille = await page.evaluate(() => { const b = document.querySelector('#model-outils'); return !b || b.hidden || !/sans outils/.test(b.textContent || ''); });
    check('Fil sur ChatGPT (outils de Jacquard) : pas de pastille « sans outils »', sansPastille);
    if (C) await page.screenshot({ path: join(C, 'niveau-codex.png') });
    await ouvrir(thClaude);
    const cache = await page.evaluate(() => { const b = document.querySelector('#model-outils'); return !b || b.hidden; });
    check('Fil sur Claude : pas de pastille « sans outils »', cache);
    if (C) await page.screenshot({ path: join(C, 'niveau-claude.png') });
    await page.goto(`${B}/#/p/jacquard`); await page.waitForTimeout(1500);
    const pat = await page.textContent('#pick-level span');
    check('Jacquard (patron) : mode et niveau réel (« Auto · Exécution »)', /^Auto · Exécution$/.test(pat || ''), pat);
    check('Aucune erreur dans la page', !erreurs.length, erreurs.join(' | '));
  }
} catch (e) { check('Déroulé du test', false, e.stack); }
finally { try { await nav?.close(); } catch {} try { srv?.kill(); } catch {} try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
