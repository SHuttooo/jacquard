// Suite 12 : projets épinglés et onglet « Archives » d'un projet, sur une COPIE isolée de Jacquard avec un Brut SYNTHÉTIQUE
// (paquet projet « Suivi test » au format du cloud, sessions Claude Code Astrolab/Projets/Downloads, mémoire copiée) et
// une config/projets-epingles.yaml de test. Vérifie : section « Épinglés » du menu (ordre, création), onglet Archives
// (conversations, mémoire avec privé masqué, fichiers en lecture), lien vers la vue Conversations filtrée, filtre
// projet (groupe « Accueil ») dans la vue Conversations, téléphone sans débordement.
// Usage : node test/ui/t12-projets-epingles.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'projets-epingles'); mkdirSync(OUT, { recursive: true });
const MOCK = 7971, PORT = 7972, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };
const url = p => p.replace(/\\/g, '/').replace(/^([A-Z]):/, 'file:///$1:');

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-epingles-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));

// Brut synthétique.
const BRUT = join(run, 'Brut');
// Dossier du projet sous la racine de la copie (lisible) ; un autre hors des racines lisibles (doit être refusé).
const NAS = join(app, 'data', 'nas', 'Astrolab'); mkdirSync(join(NAS, 'src'), { recursive: true });
const HORS = join(run, 'hors-racines'); mkdirSync(HORS, { recursive: true }); writeFileSync(join(HORS, 'secret.txt'), 'non');
writeFileSync(join(NAS, 'README.md'), '# Astrolab\n\nUn jeu de plateforme.'); writeFileSync(join(NAS, 'src', 'main.py'), 'print("Astrolab")');
writeFileSync(join(app, 'config', 'projets-epingles.yaml'), YAML.stringify({
  epingles: [
    { id: 'astrolab', nom: 'Astrolab', archives: [{ source: 'claude-code', projet: 'Astrolab' }], fichiers: [NAS, HORS] },
    { id: 'suivi-test', nom: 'Suivi test', archives: [{ source: 'claude-ai', projet: 'Suivi test' }] },
  ],
  rattachements: [{ id: 'jacquard', archives: [{ source: 'claude-code', projet: 'Projets' }] }],
  groupes: { Downloads: 'Accueil' },
}));
const { importer } = await import(url(join(app, 'server', 'importeurs', 'moteur.mjs')));
const { mettreAJourRecherche } = await import(url(join(app, 'server', 'recherche-conversations.mjs')));
const { deballerPaquet } = await import(url(join(app, 'server', 'projets-epingles.mjs')));
const PQ = join(run, 'paquet'); mkdirSync(join(PQ, 'fichiers'), { recursive: true }); mkdirSync(join(PQ, 'memoire'), { recursive: true });
writeFileSync(join(PQ, 'projet.json'), JSON.stringify({ format: 'jacquard-paquet-projet', version: 1, source: 'claude.ai', id: 'chan_T', project_uuid: 'pu', nom: 'Suivi test', description: '', instructions: '', exporte_le: '2026-11-26T18:00:00Z' }));
writeFileSync(join(PQ, 'conversations.json'), JSON.stringify([{ uuid: 'c1', name: 'Chat du projet (coordinateur)', created_at: '2026-11-25T10:00:00Z', updated_at: '2026-11-26T10:00:00Z', project_uuid: 'pu', chat_messages: [
  { uuid: 'm1', sender: 'human', text: 'Note mes progrès sur Astrolab', created_at: '2026-11-25T10:00:00Z' },
  { uuid: 'm2', sender: 'assistant', text: '{"carte":"état"}', created_at: '2026-11-25T10:00:01Z', kind: 'etat' },
  { uuid: 'm3', sender: 'assistant', text: 'Noté.', created_at: '2026-11-25T10:00:02Z' }] }]));
writeFileSync(join(PQ, 'fichiers', 'plan.md'), '# Plan\n\n- étape 1');
writeFileSync(join(PQ, 'memoire', 'profil.md'), '# Profil\n\nÉtudiant en robotique.\n\nRendez-vous chez le médecin mardi.\n\nAime le code propre.');
deballerPaquet(PQ, BRUT);
importer(PQ, { brut: BRUT });
const CC = join(run, 'cc');
const session = (d, cwd, id, t) => { mkdirSync(join(CC, d), { recursive: true }); writeFileSync(join(CC, d, `${id}.jsonl`), [{ type: 'user', sessionId: id, uuid: id + 'u', timestamp: '2026-11-20T10:00:00Z', cwd, message: { role: 'user', content: t } }, { type: 'assistant', sessionId: id, uuid: id + 'a', timestamp: '2026-11-20T10:00:05Z', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }].map(x => JSON.stringify(x)).join('\n') + '\n'); };
session('a', 'C:\\Users\\M\\Documents\\Projets\\Astrolab', '22222222-0000-0000-0000-000000000001', 'Astrolab : niveau 3');
session('b', 'C:\\Users\\M\\Documents\\Projets', '22222222-0000-0000-0000-000000000002', 'Jacquard : vue conversations');
session('c', 'C:\\Users\\M\\Downloads', '22222222-0000-0000-0000-000000000003', 'Trier les téléchargements');
importer(CC, { brut: BRUT, source: 'claude-code', machine: 'pc' });
mkdirSync(join(BRUT, 'projets', 'astrolab', 'memoire'), { recursive: true }); writeFileSync(join(BRUT, 'projets', 'astrolab', 'memoire', 'CLAUDE.md'), '# Astrolab\n\nRègles du projet.');
mettreAJourRecherche(BRUT, join(app, 'data', 'conversations-recherche.db'));

const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_TEST_BRUT: BRUT }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 150; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return Object.assign(j ?? {}, { _status: r.status }); };

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
try {
  await demarrer();
  await f('/api/login', { method: 'POST', body: LOGIN });
  const projs = await f('/api/projects');
  const ep = projs.filter(p => p.epingle > 0).sort((a, b) => a.epingle - b.epingle).map(p => p.id);
  check('API : projets épinglés créés, dans l\'ordre de la config', JSON.stringify(ep) === '["astrolab","suivi-test"]', JSON.stringify(ep));
  const a = await f('/api/projects/suivi-test/archives');
  check('API : archives du projet Suivi (conversation, mémoire, racines)', a._status === 200 && a.conversations?.total === 1 && a.memoire.length === 1, JSON.stringify({ s: a._status, t: a.conversations?.total, m: a.memoire?.length, e: a.error }));
  const mem = await f('/api/projects/suivi-test/archives/lire?racine=memoire&chemin=profil.md');
  check('API : mémoire lue avec le passage privé (N3) masqué', mem.prives_masques === 1 && !mem.texte.includes('médecin') && mem.texte.includes('code propre'), JSON.stringify(mem).slice(0, 300));
  const ev = await f('/api/projects/astrolab/archives/lire?racine=d0&chemin=../../Brut/projets/suivi-test/projet.json');
  check('API : « .. » refusé dans les fichiers', ev._status === 400, ev._status);
  const hors = await f('/api/projects/astrolab/archives/lire?racine=d1&chemin=secret.txt');
  check('API : dossier hors des racines lisibles de Jacquard refusé', hors._status === 403, hors._status);
  const sans = await f('/api/projects/jacquard/archives/liste?racine=d0');
  check('API : racine inconnue refusée', sans._status === 400, sans._status);
  check('API : POST refusé (lecture seule)', (await f('/api/projects/astrolab/archives', { method: 'POST', body: {} }))._status === 405);

  br = await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await page.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await page.goto(`${B}/#/`); await page.waitForSelector('#input'); await sleep(500);
  const side = await page.evaluate(() => ({ vis: !document.querySelector('#sec-epingles').hidden, noms: [...document.querySelectorAll('#epingles .item .lbl')].map(x => x.textContent) }));
  check('Menu : section « Épinglés » avec Astrolab puis Suivi test', side.vis && JSON.stringify(side.noms) === '["Astrolab","Suivi test"]', JSON.stringify(side));
  // Archives est rangé dans le menu « … » de la barre du haut (fiche 570fe13d763f) : présent, ouvert depuis le menu.
  await page.click('#epingles [data-go="suivi-test"]'); await page.waitForSelector('#tabs [data-tab="archives"]', { state: 'attached' });
  check('Projet épinglé : onglet « Archives » présent', true);
  await page.click('#tabs [data-onglets-plus]'); await page.click('#tabs .op-menu [data-tab="archives"]'); await page.waitForSelector('.ap-page .ac-ligne');
  check('Archives › Conversations : la conversation du paquet', (await page.locator('.ap-page .ac-ligne').count()) === 1);
  await page.screenshot({ path: join(OUT, 'archives-conversations.png') });
  await page.click('[data-sous="memoire"]'); await page.click('[data-lire="memoire"]'); await page.waitForSelector('.ap-apercu .m-body');
  const t = await page.locator('.ap-apercu').textContent();
  check('Archives › Mémoire : profil.md rendu, privé masqué', t.includes('code propre') && !t.includes('médecin') && t.includes('masqué'), t.slice(0, 200));
  await page.click('[data-prive]'); await page.click('#boite [data-oui]'); await sleep(400);
  await page.click('[data-lire="memoire"]'); await sleep(600);
  check('Archives › Mémoire : privé visible après confirmation', (await page.locator('.ap-apercu').textContent()).includes('médecin'));
  await page.screenshot({ path: join(OUT, 'archives-memoire.png') });
  // Astrolab : fichiers du dossier en lecture
  await page.click('#epingles [data-go="astrolab"]'); await page.waitForSelector('#tabs [data-tab="archives"]', { state: 'attached' });
  await page.click('#tabs [data-onglets-plus]'); await page.click('#tabs .op-menu [data-tab="archives"]'); await page.waitForSelector('.ap-seg');
  await page.click('[data-sous="fichiers"]'); await page.waitForSelector('.ex-roots');
  await page.click('.ex-roots [data-racine="d0"]'); await page.waitForSelector('[data-dos="src"]');
  await page.click('[data-dos="src"]'); await page.waitForSelector('[data-chemin="src/main.py"]');
  await page.click('[data-chemin="src/main.py"]'); await page.waitForSelector('.ap-pre');
  check('Archives › Fichiers : navigation et lecture de src/main.py', (await page.locator('.ap-pre').textContent()).includes('print("Astrolab")'));
  await page.screenshot({ path: join(OUT, 'archives-fichiers.png') });
  // Un projet sans archives n'a pas l'onglet
  const sp = await f('/api/projects', { method: 'POST', body: { name: 'Sans archives', rediger: false } });
  await page.goto(`${B}/#/p/${sp.project?.id || sp.id}`); await page.waitForSelector('#tabs [data-tab="conv"]'); await sleep(300);
  check('Projet sans archives : pas d\'onglet Archives', (await page.locator('#tabs [data-tab="archives"]').count()) === 0);
  // Vue Conversations : filtre projet (groupe Accueil)
  await page.goto(`${B}/#/conversations`); await page.waitForSelector('.ac-ligne');
  const opts = await page.$$eval('#ac-projet option', o => o.map(x => x.textContent));
  check('Conversations : filtre projet avec « Accueil » (Downloads) et « Suivi test »', opts.some(o => o.startsWith('Accueil')) && opts.some(o => o.startsWith('Suivi test')), opts.join(' | '));
  await page.selectOption('#ac-projet', 'Accueil'); await sleep(600);
  const tit = await page.$$eval('.ac-ligne .ac-titre', e => e.map(x => x.textContent));
  check('Conversations : filtre « Accueil » → la session Downloads seule', tit.length === 1 && tit[0].includes('téléchargements'), tit.join(' | '));
  check('Aucune erreur JavaScript (bureau)', !erreurs.length, erreurs.join(' | '));
  // Téléphone
  const tel = await br.newContext({ viewport: { width: 375, height: 760 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push(e.message));
  await p2.goto(B + '/offline.html');
  await p2.evaluate(async l => { await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: JSON.stringify(l) }); }, LOGIN);
  await p2.goto(`${B}/#/p/suivi-test/v/archives`); await p2.waitForSelector('.ap-page .ac-ligne');
  await p2.click('[data-sous="memoire"]'); await p2.click('[data-lire="memoire"]'); await p2.waitForSelector('.ap-apercu .m-body');
  check('Téléphone : Archives sans débordement horizontal', await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await p2.screenshot({ path: join(OUT, 'tel-archives.png') });
  check('Aucune erreur JavaScript', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Déroulé sans exception', false, e.stack); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  writeFileSync(join(OUT, 'resultats-t12-projets-epingles.json'), JSON.stringify({ suite: 'projets-epingles', at: new Date().toISOString(), code: SRC, ok, total: res.length, res }, null, 1));
  console.log(`\n[projets-epingles] ${ok} / ${res.length} réussis`);
  process.exit(ok === res.length ? 0 : 1);
}
