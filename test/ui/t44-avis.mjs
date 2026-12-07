// Suite 44 (02/12) — note sur 5 (étoiles) sous chaque réponse (demande de l’utilisateur : « il faut pouvoir mettre ça aussi dans Jacquard,
// et il faudrait souvent demander à l'utilisateur s'il a aimé le travail … et/ou en déduire de ses prochaines réponses »,
// « une note sur 5 plutôt que pouce en haut ou en bas »).
// Déroulé réel sur une COPIE isolée, faux modèle, fil ouvert dans le navigateur : « Note ce travail » après un travail, 2 étoiles avec
// un commentaire → fiche pour Jacquard Évolution et avis donné à l'agent au tour suivant, 👍 retiré par un second clic, avis
// déduit d'un « merci » et d'une critique, bilan.
// Usage : node test/ui/t44-avis.mjs [dossier du code]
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
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'avis'); mkdirSync(OUT, { recursive: true });
const MOCK = 7951, PORT = 7952, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t44';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t44-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fin: { bilan_explicite: false }, fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, claude: { actif: false }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => null) }; }, [chemin, method, body]);
try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1400, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => { if (!/serviceWorker.*sandboxed/.test(e.message)) erreurs.push(e.message); });
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const F = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id; await api(`/api/threads/${F}`, 'PATCH', { title: 'Note de synthèse' });
  const libre = async () => { for (let i = 0; i < 80; i++) { await sleep(250); const d = (await api(`/api/threads/${F}`)).j; if (!d.occupe) return d; } };
  const dire = async t => { await api(`/api/threads/${F}/messages`, 'POST', { text: t, sel: 'lmstudio:faux-modele' }); await sleep(400); return libre(); };
  const messages = async () => (await api(`/api/threads/${F}`)).j.messages || [];
  const metaDe = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') : (m.meta || {}); } catch { return {}; } };
  await page.goto(`${B}/#/p/jacquard/t/${F}`); await page.waitForSelector('#input', { timeout: 15000 }); await sleep(800);

  // 1. Un vrai travail (fichier écrit) → « Note ce travail » sous la dernière réponse, avec 5 étoiles.
  await dire('OUTIL:ecrire_fichier:' + JSON.stringify({ chemin: 'notes/synthese.md', contenu: '# Synthèse\n\nTrois points.\n' }));
  await sleep(1200);
  const r1 = await page.evaluate(() => { const d = [...document.querySelectorAll('#view .m-avis')]; const l = d.at(-1); return { n: d.length, demande: l?.classList.contains('demande'), q: l?.querySelector('.m-avis-q')?.textContent || '', boutons: l?.querySelectorAll('.et').length || 0 }; });
  check('5 étoiles sous la réponse de Jacquard', r1.n >= 1 && r1.boutons === 5, JSON.stringify(r1));
  check('Après un vrai travail, Jacquard demande « Note ce travail »', r1.demande && /Note ce travail/.test(r1.q), JSON.stringify(r1));
  await page.screenshot({ path: join(OUT, 'avis-demande.png') });

  // 2. 2 étoiles → ligne « Qu'est-ce qui n'allait pas ? », commentaire envoyé.
  await page.locator('#view .m-avis').last().locator('.et[data-etoiles="2"]').click(); await sleep(900);
  check('2 étoiles ouvrent « Qu’est-ce qui n’allait pas ? »', await page.isVisible('#view [data-avis-f] input'));
  await page.fill('#view [data-avis-f] input', 'trop long, je voulais trois lignes'); await page.press('#view [data-avis-f] input', 'Enter'); await sleep(1200);
  let ms = await messages(); let rep = ms.filter(m => m.role === 'assistant').at(-1); let av = metaDe(rep).avis;
  check('La note 2/5 et son commentaire sont enregistrés sur la réponse', av?.etoiles === 2 && av?.note === -1 && av?.source === 'bouton' && /trois lignes/.test(av?.commentaire || ''), JSON.stringify(av));
  const ui2 = await page.evaluate(() => { const l = [...document.querySelectorAll('#view .m-avis')].at(-1); return { on: l?.querySelectorAll('.et.on').length, q: l?.querySelector('.m-avis-q')?.textContent || '' }; });
  check('2 étoiles restent allumées et Jacquard dit que c’est transmis', ui2.on === 2 && /Évolution/.test(ui2.q), JSON.stringify(ui2));
  await page.screenshot({ path: join(OUT, 'avis-2-etoiles.png') });
  const fiches = (await api('/api/evolution/retours')).j;
  const liste = Array.isArray(fiches) ? fiches : (fiches?.retours || []);
  check('Une fiche part dans les retours de Jacquard Évolution (avec le commentaire)', liste.length === 1 && liste[0].occurrences === 1 && /notée 2\/5/.test(liste[0].titre) && /trois lignes/.test(liste[0].constat), JSON.stringify(fiches).slice(0, 400));

  // 3. Tour suivant : l'agent reçoit l'avis.
  const avant = mock.stats.appels;
  await dire('Refais plus court');
  const req = mock.stats.derniers.at(-1); const dernierUser = String((req?.messages || []).filter(m => m.role === 'user').at(-1)?.content || '');
  check('Au tour suivant, l’agent lit la note 2/5 et le commentaire', mock.stats.appels > avant && /Avis de l’utilisateur sur ta réponse précédente : 2\/5/.test(dernierUser) && /trois lignes/.test(dernierUser), dernierUser.slice(-300));
  ms = await messages(); const premiere = ms.filter(m => m.role === 'assistant')[0];
  check('Une critique ne remplace pas l’avis donné au bouton', metaDe(premiere).avis?.source === 'bouton');

  // 4. Avis déduit : « merci, parfait » après la réponse suivante → 👍 déduit.
  await dire('Merci, parfait');
  ms = await messages(); const deuxieme = ms.filter(m => m.role === 'assistant').at(-2);
  check('« Merci, parfait » → 👍 déduit sur la réponse d’avant', metaDe(deuxieme).avis?.note === 1 && metaDe(deuxieme).avis?.source === 'deduit', JSON.stringify(metaDe(deuxieme).avis));
  await dire('ce n\'est pas ça du tout');
  ms = await messages(); const troisieme = ms.filter(m => m.role === 'assistant').at(-2);
  check('Une critique → 👎 déduit sur la réponse d’avant', metaDe(troisieme).avis?.note === -1 && metaDe(troisieme).avis?.source === 'deduit', JSON.stringify(metaDe(troisieme).avis));

  // 5. 5 étoiles, puis second clic sur la même = retirée.
  await page.reload(); await page.waitForSelector('#view .m-avis', { timeout: 15000 }); await sleep(800);
  await page.locator('#view .m-avis').last().locator('.et[data-etoiles="5"]').click(); await sleep(900);
  ms = await messages(); let der = ms.filter(m => m.role === 'assistant').at(-1);
  check('5/5 enregistré, sans ligne de commentaire', metaDe(der).avis?.etoiles === 5 && metaDe(der).avis?.note === 1 && !(await page.isVisible('#view [data-avis-f]')));
  await page.mouse.move(700, 120); await sleep(200); await page.screenshot({ path: join(OUT, 'avis-5-etoiles.png') });
  await page.locator('#view .m-avis').last().locator('.et[data-etoiles="5"]').click(); await sleep(900);
  ms = await messages(); der = ms.filter(m => m.role === 'assistant').at(-1);
  check('Second clic sur la même étoile : note retirée', !metaDe(der).avis, JSON.stringify(metaDe(der).avis));

  // 6. Bilan pour Évolution.
  const b = (await api('/api/avis/bilan')).j;
  check('Bilan des avis : étoiles (2/5), 👍 et 👎 déduits, pourquoi', b?.etoiles?.[2] === 1 && b?.etoiles?.moyenne === 2 && b?.deduit?.positif >= 1 && b?.deduit?.negatif >= 1 && b.negatifs.some(x => /trois lignes/.test(x.pourquoi)), JSON.stringify(b));
  // Téléphone : les pouces restent cliquables.
  await page.setViewportSize({ width: 390, height: 844 }); await sleep(700);
  const tel = await page.evaluate(() => { const x = [...document.querySelectorAll('#view .m-avis .et')].at(-1)?.getBoundingClientRect(); return x ? { w: x.width, h: x.height, droite: x.right } : null; });
  check('Téléphone : étoiles visibles et assez grandes', tel && tel.w >= 28 && tel.h >= 28 && tel.droite <= 390, JSON.stringify(tel));
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[avis] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
