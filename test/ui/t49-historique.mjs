// Suite 49 (07/12) — Historique Git de chaque projet. Vrai serveur sur une COPIE isolée, faux modèle local : un agent
// a travaillé dans le dossier du projet → une version apparaît seule après son tour ; un second tour la modifie
// → deuxième version ; onglet « Historique » : versions, fichiers, changements, téléchargement, « Revenir à cette
// version » (l'état d'avant reste dans l'historique). Aucun .git dans le dossier du projet. Pas de Forgejo (url vide).
// Usage : node test/ui/t49-historique.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, readFileSync, mkdtempSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'historique'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t49';
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t49-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } },
  historique_projets: { forgejo: { url: '' } } }));
const DATA = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0', JACQUARD_HISTORIQUE_DELAI_MS: '300' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.FORGEJO_TOKEN;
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
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  const P = (await api('/api/projects', 'POST', { name: 'Lettre de motivation', parent_id: 'jacquard', rediger: false })).j;
  const pid = P.id || P.project?.id;
  const dossier = (await api(`/api/projects/${pid}`)).j.dossier;
  const F = (await api('/api/threads', 'POST', { project_id: pid })).j.id;
  await api(`/api/threads/${F}`, 'PATCH', { title: 'Rédiger la lettre Novarobo' });
  const tour = async texte => {
    await api(`/api/threads/${F}/messages`, 'POST', { text: texte, sel: 'lmstudio:faux-modele' });
    for (let i = 0, k = 0; i < 120 && k < 4; i++) { k = (await api(`/api/threads/${F}`)).j?.occupe ? 0 : k + 1; await sleep(300); }
    await sleep(1500);
  };
  const versions = async () => (await api(`/api/projects/${pid}/historique`)).j;

  check('Avant tout tour : historique vide, pas d’erreur', (await versions())?.versions?.length === 0);
  // Les fichiers sont écrits dans le dossier du projet (par l'agent ou à la main) ; c'est la FIN DU TOUR qui enregistre.
  const ecrire = (rel, t) => { mkdirSync(join(dossier, 'donnees'), { recursive: true }); writeFileSync(join(dossier, rel), t); };
  ecrire('donnees/lettre.md', 'Madame, Monsieur,\nVersion 1 de la lettre.\n');
  await tour('Écris la lettre');
  let H = await versions();
  check('Après le tour de l’agent : une version enregistrée toute seule', H?.versions?.length === 1, JSON.stringify(H));
  check('Titre de la version = titre du fil', /Rédiger la lettre Novarobo/.test(H?.versions?.[0]?.titre || ''), H?.versions?.[0]?.titre);
  check('Aucun .git dans le dossier du projet', !existsSync(join(dossier, '.git')));
  // La lettre est retouchée et une note ajoutée : le tour suivant enregistre les deux.
  writeFileSync(join(dossier, 'donnees', 'lettre.md'), 'Madame, Monsieur,\nVersion 2, plus courte.\n');
  ecrire('donnees/notes.md', 'Relancer vendredi.\n');
  await tour('Ajoute une note de relance');
  H = await versions();
  check('Deuxième tour : deuxième version', H?.versions?.length === 2, JSON.stringify(H?.versions?.map(v => v.titre)));
  check('Sans jeton ni adresse Forgejo : pas de lien, rien de cassé', H?.forgejo === null);

  // Onglet Historique.
  await page.goto(`${B}/#/p/${pid}/v/historique`); await page.waitForSelector('.hx-page .hx-v', { timeout: 15000 }); await sleep(500);
  check('Onglet « Historique » présent dans la barre des onglets', await page.$('#tabs [data-tab="historique"]') !== null);
  check('Les deux versions sont listées, la plus récente marquée « version actuelle »', (await page.$$('.hx-v')).length === 2 && /version actuelle/.test(await page.$eval('.hx-v', e => e.innerText)));
  await page.screenshot({ path: join(OUT, 'historique-liste.png') });
  await (await page.$$('.hx-v .hx-tete'))[0].click(); await page.waitForSelector('.hx-fichiers li'); await sleep(300);
  check('Ouvrir une version : fichiers changés (lettre modifiée, note ajoutée)', await page.$eval('.hx-fichiers', e => /donnees\/lettre\.md/.test(e.innerText) && /donnees\/notes\.md/.test(e.innerText) && /ajouté/.test(e.innerText)));
  await page.click('[data-hx-diff$="lettre.md"]'); await page.waitForSelector('.hx-diff .hx-plus'); await sleep(200);
  check('Changements : ligne retirée et ligne ajoutée', await page.$eval('.hx-diff', e => /Version 1/.test(e.innerText) && /Version 2/.test(e.innerText)));
  await page.screenshot({ path: join(OUT, 'historique-changements.png') });

  // Revenir à la première version (la plus ancienne = dernière de la liste).
  const anciennes = await page.$$('.hx-v .hx-tete'); await anciennes[anciennes.length - 1].click(); await page.waitForSelector('[data-hx-revenir]'); await sleep(200);
  await page.click('[data-hx-revenir]'); await sleep(300);
  const bouton = await page.$('dialog [data-oui]');
  if (bouton) await bouton.click(); else await page.keyboard.press('Enter');
  for (let i = 0; i < 40 && !/Version 1/.test(readFileSync(join(dossier, 'donnees', 'lettre.md'), 'utf8')); i++) await sleep(250);
  check('« Revenir à cette version » : le projet est remis comme avant', /Version 1/.test(readFileSync(join(dossier, 'donnees', 'lettre.md'), 'utf8')) && !existsSync(join(dossier, 'donnees', 'notes.md')));
  H = await versions();
  check('Retour = nouvelle version, l’ancienne reste dans l’historique', H?.versions?.length >= 3 && /^Retour du projet/.test(H.versions[0].titre) && H.versions.some(v => /Rédiger la lettre/.test(v.titre)), JSON.stringify(H?.versions?.map(v => v.titre)));
  await page.waitForSelector('.hx-v'); await sleep(500);
  await page.screenshot({ path: join(OUT, 'historique-apres-retour.png') });
  const fich = await page.evaluate(async ([pid, sha]) => (await fetch(`/api/projects/${pid}/historique/${sha}/fichier?chemin=donnees/lettre.md`)).text(), [pid, H.versions.find(v => /Rédiger/.test(v.titre)).sha]);
  check('Télécharger un fichier d’une ancienne version', /Version 2/.test(fich), fich);
  check('Chemin avec .. refusé', (await api(`/api/projects/${pid}/historique/${H.versions[0].sha}/diff?chemin=../../x`)).status === 400);
  check('Projet d’un autre compte / inconnu : 404', (await api('/api/projects/inconnu-xyz/historique')).status === 404);
  await page.setViewportSize({ width: 390, height: 800 }); await sleep(400);
  check('Téléphone : pas de défilement horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: join(OUT, 'historique-telephone.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Déroulé sans exception', false, e.stack + ' | ' + log.slice(-600));
} finally {
  await br?.close(); await arreter(); mock.close();
}
const ko = res.filter(r => !r.ok).length;
console.log(`\n[historique-ui] ${res.length - ko} / ${res.length} réussis`);
process.exit(ko ? 1 : 0);
