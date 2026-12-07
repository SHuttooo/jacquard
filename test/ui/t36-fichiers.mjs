// Suite 36 (01/12/2026) : explorateur « Fichiers » (NAS + PC), chemins cliquables dans les réponses, menu de gauche en
// liste avec libellés et « Plus ». Sur une COPIE isolée de Jacquard, avec un faux NAS sous /mnt/nas (à lancer dans un
// conteneur jetable : `docker run --rm --network none … jacquard:local`) et un faux PC LINUX : le vrai exécuteur de l'appli
// (electron/executeur-pc.cjs) tourne ici avec plateforme Linux, un dossier Projets à lui et un « ouvrir » simulé.
// Usage : node test/ui/t36-fichiers.mjs [dossier du code]   (PPTX=<un .pptx réel> pour l'aperçu de présentation)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, readdirSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'fichiers'); mkdirSync(OUT, { recursive: true });
const MOCK = 7985, PORT = 7986, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

// ---------- Faux NAS (/mnt/nas, comme dans le conteneur de Jacquard) ----------
const NAS = '/mnt/nas';
if (!existsSync('/.dockerenv') && !process.env.T36_HORS_CONTENEUR) { console.error('à lancer dans un conteneur jetable (il écrit sous /mnt/nas)'); process.exit(2); }
const V6 = join(NAS, 'Projets/jacquard/projets/jacquard/donnees/oral-anglais-stage/v6');
for (const d of [V6, join(NAS, 'Projets/.git'), join(NAS, 'Suivi/_prive'), join(NAS, 'Suivi/journal'), join(NAS, 'Administratif/Pro'), join(NAS, 'Travail'), join(NAS, 'Cours'), join(NAS, 'Etudes'), join(NAS, 'Brut/conversations')]) mkdirSync(d, { recursive: true });
if (process.env.PPTX && existsSync(process.env.PPTX)) copyFileSync(process.env.PPTX, join(V6, 'oral (9).pptx')); else writeFileSync(join(V6, 'oral (9).pptx'), 'pas un vrai pptx');
writeFileSync(join(V6, 'notes-orateur.md'), '# Notes\n\n- Bonjour\n- Merci\n');
writeFileSync(join(V6, 'oral (8).pptx'), 'ancienne');
writeFileSync(join(NAS, 'Projets/.git/config'), 'secret');
writeFileSync(join(NAS, 'Suivi/_prive/faits.md'), 'privé');
writeFileSync(join(NAS, 'Suivi/journal/2026-12.md'), '# Décembre');
writeFileSync(join(NAS, 'Administratif/Pro/facture.pdf'), '%PDF-1.4 faux');
writeFileSync(join(NAS, 'Brut/conversations/c.jsonl'), '{}');
writeFileSync(join(NAS, 'Projets/token-forgejo.txt'), 'x');

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t36-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config', 'electron']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
const DATA = join(run, 'data'), SECRETS = join(run, 'secrets'); mkdirSync(SECRETS, { recursive: true });
// JACQUARD_TEST_REEL=1 : la copie garde les racines de ce local.yaml (le faux NAS) ; base, archive et journaux restent dans DATA.
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ jacquard: {
  dossier_projets: join(NAS, 'Projets/jacquard/projets'), archive_locale: join(DATA, 'archive'), brut: null, journaux_garde: DATA, profil: [], suivi: null,
  racines: [
    { nom: 'Projets', chemin: join(NAS, 'Projets'), droit: 'lecture' }, { nom: 'Projets Jacquard', chemin: join(NAS, 'Projets/jacquard'), droit: 'ecriture' },
    { nom: 'Suivi', chemin: join(NAS, 'Suivi'), droit: 'ecriture' }, { nom: 'Brut', chemin: join(NAS, 'Brut'), droit: 'lecture' },
    { nom: 'Administratif', chemin: join(NAS, 'Administratif'), droit: 'sur_accord' },
  ], },
  fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } },
}));
const JETON = 'jeton-pc-t36';
writeFileSync(join(SECRETS, 'pc-jeton.sha256'), createHash('sha256').update(JETON).digest('hex'));
const env = { ...process.env, JACQUARD_TEST_DIR: DATA, JACQUARD_TEST_REEL: '1', JACQUARD_SECRETS_DIR: SECRETS, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0', JACQUARD_TEST_TOKEN: 'jeton-t36', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }
const trouverBase = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { const r = trouverBase(p); if (r) return r; } else if (e.name === 'jacquard.db') return p; } return null; };

// ---------- Faux PC sous Linux : le vrai exécuteur de l'appli ----------
const PCD = join(run, 'pc'), PROJ_PC = join(PCD, 'Documents', 'Projets'), DL = join(PCD, 'Downloads');
mkdirSync(join(PROJ_PC, 'robot', 'rapport'), { recursive: true }); mkdirSync(DL, { recursive: true });
writeFileSync(join(PROJ_PC, 'robot', 'rapport', 'rapport final.md'), '# Rapport\n\nTexte du rapport.');
writeFileSync(join(PROJ_PC, 'robot', '.secret'), 'x');
writeFileSync(join(DL, 'facture.pdf'), '%PDF faux');
const ouverts = [];
let executeur = null;

const mock = await fauxModele(MOCK);
let br, page;
const erreurs = [];
const api = (chemin, method = 'GET', body) => page.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);

try {
  await demarrer();
  const require = createRequire(import.meta.url);
  const EX = require(join(app, 'electron', 'executeur-pc.cjs'));
  executeur = EX.creerExecuteur({ origin: B, jetonFichier: join(SECRETS, 'jeton-brut'), racine: PROJ_PC, telechargements: DL, root: app, node: process.execPath, journal: join(run, 'pc-journal.jsonl'), plateforme: 'linux', shell: { openPath: async p => { ouverts.push(p); return ''; } } });
  writeFileSync(join(SECRETS, 'jeton-brut'), JETON);
  executeur.demarrer();

  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1500, height: 950 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  await sleep(1500); // l'appli du PC se signale

  // ---------- 1. Serveur : emplacements, garde, résolution des chemins ----------
  let r = await api('/api/fichiers/lieux');
  const L = r.j;
  check('Lieux : NAS (Projets, Suivi, Brut, Administratif) + raccourci Projets Jacquard', ['Projets', 'Suivi', 'Brut', 'Administratif'].every(n => L.nas?.some(l => l.nom === n)) && L.raccourcis?.some(x => x.nom === 'Projets Jacquard' && x.chemin === 'jacquard'), JSON.stringify(L).slice(0, 600));
  check('Lieux : PC Linux connecté, seulement ses dossiers permis (Projets ; Téléchargements hors du réglage « Projets »)', L.pc?.en_ligne && L.pc?.capable && L.pc?.os === 'linux' && L.pc.lieux?.some(l => l.chemin === PROJ_PC) && !L.pc.lieux?.some(l => l.chemin === DL), JSON.stringify(L.pc));
  r = await api('/api/fichiers/liste?lieu=nas-suivi&chemin=');
  check('Garde : Suivi/_prive absent de la liste', r.status === 200 && r.j.items.some(i => i.nom === 'journal') && !r.j.items.some(i => i.nom === '_prive'), JSON.stringify(r.j.items));
  r = await api('/api/fichiers/liste?lieu=nas-projets&chemin=');
  check('Garde : .git et fichiers « token » absents', r.status === 200 && !r.j.items.some(i => /^\.git$|token/.test(i.nom)), JSON.stringify(r.j.items));
  check('Garde : Suivi/_prive refusé même en adresse directe', (await api('/api/fichiers/brut?lieu=nas-suivi&chemin=_prive/faits.md')).status === 403 && (await api('/api/fichiers/liste?lieu=nas-suivi&chemin=_prive')).status === 403);
  check('Garde : pas de remontée hors du lieu (../)', [403, 404].includes((await api('/api/fichiers/brut?lieu=nas-suivi&chemin=../Administratif/Pro/facture.pdf')).status));
  check('Garde : Brut/conversations refusé', (await api('/api/fichiers/liste?lieu=nas-brut&chemin=conversations')).status === 403);
  r = await api('/api/fichiers/liste?lieu=nas-administratif&chemin=Pro');
  check('Administratif : noms seulement (liste oui, contenu non)', r.status === 200 && r.j.noms_seulement && r.j.items.some(i => i.nom === 'facture.pdf') && (await api('/api/fichiers/brut?lieu=nas-administratif&chemin=Pro/facture.pdf')).status === 403);
  const rel = 'jacquard/projets/jacquard/donnees/oral-anglais-stage/v6';
  const res1 = async c => (await api(`/api/fichiers/resoudre?chemin=${encodeURIComponent(c)}&pid=jacquard`)).j;
  let x = await res1('\\\\nas\\Projets\\jacquard\\projets\\jacquard\\donnees\\oral-anglais-stage\\v6\\');
  check('Chemin Windows sans donnees (\\\\nas\\Projets\\…\\v6\\) → dossier v6 du NAS', x.lieu === 'nas-projets' && x.chemin === rel && x.dossier === true, JSON.stringify(x));
  x = await res1('\\\\nas\\donnees\\Projets\\jacquard\\projets\\jacquard\\donnees\\oral-anglais-stage\\v6\\oral (9).pptx');
  check('Chemin Windows complet → fichier', x.lieu === 'nas-projets' && x.chemin === rel + '/oral (9).pptx' && x.dossier === false, JSON.stringify(x));
  x = await res1('donnees/oral-anglais-stage/v6/oral (9).pptx');
  check('Chemin relatif au projet (donnees/…/oral (9).pptx) → fichier', x.lieu === 'nas-projets' && x.chemin === rel + '/oral (9).pptx', JSON.stringify(x));
  x = await res1('/volume1/@home/utilisateur/Projets/jacquard/projets/jacquard/donnees/oral-anglais-stage/v6');
  check('Chemin de l’hôte du NAS (/volume1/@home/…) → dossier', x.lieu === 'nas-projets' && x.chemin === rel, JSON.stringify(x));
  x = await res1('~/Projets/jacquard/projets/jacquard/donnees/oral-anglais-stage/v6/notes-orateur.md');
  check('Chemin ~/Projets/… → fichier', x.lieu === 'nas-projets' && x.chemin === rel + '/notes-orateur.md', JSON.stringify(x));
  x = await res1('/mnt/nas/Suivi/journal/2026-12.md');
  check('Chemin Linux /mnt/nas/… → Suivi', x.lieu === 'nas-suivi' && x.chemin === 'journal/2026-12.md', JSON.stringify(x));
  x = await res1('/mnt/nas/Suivi/_prive/faits.md');
  check('Chemin vers _prive → refusé', !!x.erreur, JSON.stringify(x));
  x = await res1('C:\\Users\\Camille\\Documents\\Projets\\robot');
  check('Chemin du PC Windows (C:\\…) → lieu PC', x.lieu === 'pc', JSON.stringify(x));
  r = await api(`/api/fichiers/info?lieu=nas-projets&chemin=${encodeURIComponent(rel + '/oral (9).pptx')}`);
  check('Chemin pour le PC : Windows \\\\nas\\donnees\\… et Linux /mnt/nas/…', /^\\\\nas\\donnees\\Projets\\jacquard\\.*\\oral \(9\)\.pptx$/.test(r.j.chemins_pc?.windows || '') && r.j.chemins_pc?.linux === `/mnt/nas/Projets/${rel}/oral (9).pptx`, JSON.stringify(r.j));
  r = await api(`/api/fichiers/chercher?lieu=nas-projets&chemin=&q=${encodeURIComponent('oral 9')}`);
  check('Recherche NAS « oral 9 » trouve oral (9).pptx (mots dans le désordre, sous-dossiers)', r.j.resultats?.some(f => f.chemin === rel + '/oral (9).pptx') && !r.j.resultats.some(f => /oral \(8\)/.test(f.nom)), JSON.stringify(r.j));
  r = await api(`/api/fichiers/chercher?lieu=nas-suivi&chemin=&q=faits`);
  check('Recherche : rien sous _prive', !(r.j.resultats || []).length, JSON.stringify(r.j));

  // ---------- 2. PC (Linux) par l'appli ----------
  r = await api(`/api/fichiers/liste?lieu=pc&chemin=${encodeURIComponent(join(PROJ_PC, 'robot'))}`);
  check('PC : liste d’un dossier permis (fichier caché absent)', r.status === 200 && r.j.items.some(i => i.nom === 'rapport') && !r.j.items.some(i => i.nom === '.secret') && r.j.parent === PROJ_PC, JSON.stringify(r.j));
  r = await api(`/api/fichiers/liste?lieu=pc&chemin=${encodeURIComponent('/etc')}`);
  check('PC : dossier hors des accès refusé (/etc)', r.status >= 400, JSON.stringify(r.j));
  r = await api(`/api/fichiers/chercher?lieu=pc&chemin=${encodeURIComponent(PROJ_PC)}&q=rapport%20final`);
  check('PC : recherche par nom', r.j.resultats?.some(f => f.chemin === join(PROJ_PC, 'robot', 'rapport', 'rapport final.md')), JSON.stringify(r.j));
  const t0 = await page.evaluate(async u => { const r = await fetch(u); return { s: r.status, t: await r.text() }; }, `/api/fichiers/brut?lieu=pc&chemin=${encodeURIComponent(join(PROJ_PC, 'robot', 'rapport', 'rapport final.md'))}`);
  check('PC : aperçu d’un fichier (copie envoyée par l’appli)', t0.s === 200 && /Texte du rapport/.test(t0.t), JSON.stringify(t0).slice(0, 200));
  r = await api('/api/fichiers/ouvrir-pc', 'POST', { lieu: 'nas-projets', chemin: rel + '/oral (9).pptx' });
  check('Ouvrir sur le PC (Linux) un fichier du NAS : ouvert par /mnt/nas/…', r.status === 200 && ouverts.at(-1) === `/mnt/nas/Projets/${rel}/oral (9).pptx`, JSON.stringify(r.j) + ' ' + JSON.stringify(ouverts));
  writeFileSync(join(PROJ_PC, 'robot', 'lancer.sh'), 'echo');
  r = await api('/api/fichiers/ouvrir-pc', 'POST', { lieu: 'pc', chemin: join(PROJ_PC, 'robot', 'lancer.sh') });
  check('Ouvrir sur le PC : un script n’est jamais lancé', r.status === 403 && !ouverts.some(o => /lancer\.sh/.test(o)), JSON.stringify(r.j));
  // Les travaux de l'explorateur ne polluent pas « Agents en cours ».
  const ec = (await api('/api/en-cours')).j;
  check('Agents en cours : aucun travail de l’explorateur', !(ec.finis || []).some(f => f.type === 'pc') && !(ec.pc || []).length, JSON.stringify(ec.finis || []).slice(0, 300));

  // ---------- 3. Interface : chemin cliqué dans une réponse → explorateur, fichier choisi, aperçu ----------
  const A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Oral anglais' });
  const db = new DatabaseSync(trouverBase(DATA));
  db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'assistant', 'claude', ?, ?)`).run('t36-1', A,
    'J’ai rangé la version 6 ici : \\\\nas\\Projets\\jacquard\\projets\\jacquard\\donnees\\oral-anglais-stage\\v6\\\n\nLa présentation finale est `donnees/oral-anglais-stage/v6/oral (9).pptx`, les notes sont dans `/mnt/nas/Projets/jacquard/projets/jacquard/donnees/oral-anglais-stage/v6/notes-orateur.md`.', new Date().toISOString());
  db.close();
  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(1500);
  const liens = await page.$$eval('#view [data-chemin-x]', l => l.map(a => a.dataset.cheminX));
  check('Réponse : les trois chemins sont des liens (Windows en clair, relatif avec espaces, Linux)', liens.length === 3 && liens.some(c => c.startsWith('\\\\nas')) && liens.includes('donnees/oral-anglais-stage/v6/oral (9).pptx'), JSON.stringify(liens));
  await page.screenshot({ path: join(OUT, 'bureau-reponse.png') });
  await page.click('#view [data-chemin-x*="oral (9)"]');
  await page.waitForSelector('.fx-ligne.on', { timeout: 15000 }).catch(() => {});
  await sleep(2500);
  const etat = await page.evaluate(() => ({ hash: location.hash, sel: document.querySelector('.fx-ligne.on')?.innerText, chemin: document.querySelector('#fx-chemin')?.innerText.replace(/\s+/g, ' '), ap: document.querySelector('#fx-ap-b')?.innerText.slice(0, 200), bt: !!document.querySelector('#fx-ap-b .bt-apercu, #fx-ap-b .bt-diapos, #fx-ap-b img, #fx-ap-b .card') }));
  await page.screenshot({ path: join(OUT, 'bureau-explorateur-fichier.png') });
  check('Clic sur « oral (9).pptx » : explorateur ouvert sur v6, fichier sélectionné', /^#\/fichiers\/nas-projets\//.test(etat.hash) && /oral \(9\)\.pptx/.test(etat.sel || '') && /v6$/.test(etat.chemin || ''), JSON.stringify(etat));
  check('Aperçu montré à droite (aperçu habituel de Jacquard)', etat.bt && !/Chargement/.test(etat.ap || ''), JSON.stringify(etat));
  await page.goBack(); await page.waitForSelector('#view [data-chemin-x]'); await sleep(800);
  await page.click('#view [data-chemin-x^="\\\\"]');
  await page.waitForSelector('#fx-liste .fx-ligne', { timeout: 15000 }).catch(() => {}); await sleep(800);
  const e2 = await page.evaluate(() => ({ hash: location.hash, chemin: document.querySelector('#fx-chemin')?.innerText.replace(/\s+/g, ' '), n: document.querySelectorAll('#fx-liste .fx-ligne:not(.fx-haut)').length, sel: !!document.querySelector('.fx-ligne.on') }));
  check('Clic sur le chemin Windows d’un dossier : explorateur ouvert dans ce dossier', /v6$/.test(e2.chemin || '') && e2.n === 3 && !e2.sel, JSON.stringify(e2));
  // Recherche dans l'interface
  await page.fill('#fx-q', 'notes'); await sleep(1500);
  const rech = await page.$$eval('#fx-liste .fx-ligne', l => l.map(b => b.innerText.replace(/\s+/g, ' ')));
  check('Recherche dans l’interface : « notes » trouve notes-orateur.md', rech.some(t => /notes-orateur\.md/.test(t)), JSON.stringify(rech));
  await page.fill('#fx-q', ''); await sleep(500);
  // Emplacements du PC dans la colonne de gauche, et navigation dedans
  await page.click(`[data-fx-aller="pc|${PROJ_PC}"]`); await sleep(2500);
  const e3 = await page.evaluate(() => ({ lignes: [...document.querySelectorAll('#fx-liste .fx-ligne')].map(b => b.innerText.replace(/\s+/g, ' ')), chemin: document.querySelector('#fx-chemin')?.innerText.replace(/\s+/g, ' ') }));
  await page.screenshot({ path: join(OUT, 'bureau-explorateur-pc.png') });
  check('PC dans l’explorateur : Projets du PC listé (robot)', e3.lignes.some(t => /robot/.test(t)) && /^PC/.test(e3.chemin || ''), JSON.stringify(e3));
  // Retours de l’utilisateur (01/12 soir) : un seul emplacement surligné, emplacements déplaçables (glisser), ordre gardé.
  const surlignes = () => page.$$eval('#fx-lieux .fx-lieu.on', l => l.map(b => b.innerText.trim()));
  check('PC : seul l’emplacement ouvert est surligné', JSON.stringify(await surlignes()) === '["Projets"]', JSON.stringify(await surlignes()));
  await page.click('[data-fx-aller="nas-projets|jacquard"]'); await sleep(1500);
  check('NAS : « Projets Jacquard » surligné seul (pas aussi « Projets » qui le contient)', JSON.stringify(await surlignes()) === '["Projets Jacquard"]', JSON.stringify(await surlignes()));
  const nasOrdre = () => page.$$eval('#fx-lieux [data-fx-g="nas"]', l => l.map(b => b.innerText.trim()));
  const avantG = await nasOrdre();
  const src = await page.$('#fx-lieux [data-fx-cle="nas-administratif|"]'), dst = await page.$('#fx-lieux [data-fx-g="nas"]');
  const rs = await src.boundingBox(), rd = await dst.boundingBox();
  await page.mouse.move(rs.x + 20, rs.y + rs.height / 2); await page.mouse.down();
  for (let i = 1; i <= 12; i++) { await page.mouse.move(rs.x + 20, rs.y + rs.height / 2 + (rd.y + 2 - (rs.y + rs.height / 2)) * i / 12); await sleep(25); }
  await page.mouse.up(); await sleep(500);
  const apresG = await nasOrdre();
  check('Glisser « Administratif » en haut de la liste NAS : il change de place', /^Administratif/.test(apresG[0]) && !/^Administratif/.test(avantG[0]), JSON.stringify({ avantG, apresG }));
  check('Lâcher après un glisser n’ouvre pas l’emplacement', JSON.stringify(await surlignes()) === '["Projets Jacquard"]', JSON.stringify(await surlignes()));
  await page.reload(); await page.waitForSelector('#fx-lieux .fx-lieu'); await sleep(1500);
  check('Ordre gardé après rechargement, avec « Ordre par défaut »', /^Administratif/.test((await nasOrdre())[0]) && !!(await page.$('[data-fx-ordre0]')), JSON.stringify(await nasOrdre()));
  await page.click('[data-fx-ordre0]'); await sleep(400);
  check('« Ordre par défaut » remet l’ordre d’origine', JSON.stringify(await nasOrdre()) === JSON.stringify(avantG), JSON.stringify(await nasOrdre()));
  await page.$('#fx-lieux').then(x => x.screenshot({ path: join(OUT, 'bureau-lieux.png') }));
  // Déplacer de VRAIS fichiers (01/12 soir) : glisser une ligne sur un dossier, comme dans Windows, puis « Annuler ».
  mkdirSync(join(NAS, 'Suivi/journal/vieux'), { recursive: true }); writeFileSync(join(NAS, 'Suivi/journal/a-ranger.md'), 'à ranger');
  await page.goto(`${B}/#/fichiers/nas-suivi/journal`); await page.waitForSelector('#fx-liste [data-fx-ligne="journal/a-ranger.md"]', { timeout: 15000 }); await sleep(800);
  const glisser = async (de, vers) => {
    const a = await (await page.$(de)).boundingBox(), c = await (await page.$(vers)).boundingBox();
    await page.mouse.move(a.x + 30, a.y + a.height / 2); await page.mouse.down();
    for (let i = 1; i <= 15; i++) { await page.mouse.move(a.x + 30 + (c.x + 30 - a.x - 30) * i / 15, a.y + a.height / 2 + (c.y + c.height / 2 - a.y - a.height / 2) * i / 15); await sleep(25); }
    await sleep(150); await page.mouse.up(); await sleep(1500);
  };
  await glisser('#fx-liste [data-fx-ligne="journal/a-ranger.md"]', '#fx-liste [data-fx-ligne="journal/vieux"]');
  const barre = await page.$eval('.fx-annuler', x => x.innerText).catch(() => '');
  check('Glisser un fichier sur un dossier : il y est vraiment déplacé (sur le disque)', existsSync(join(NAS, 'Suivi/journal/vieux/a-ranger.md')) && !existsSync(join(NAS, 'Suivi/journal/a-ranger.md')), barre);
  check('Barre « … déplacé dans vieux » avec « Annuler »', /a-ranger\.md.*déplacé dans vieux/.test(barre) && /Annuler/.test(barre), barre);
  check('La liste suit (le fichier n’y est plus) et l’aperçu ne s’est pas ouvert', !(await page.$('#fx-liste [data-fx-ligne="journal/a-ranger.md"]')) && !(await page.$('.fx-voit')));
  await page.screenshot({ path: join(OUT, 'bureau-deplace.png') });
  await page.click('.fx-annuler button'); await sleep(1500);
  check('« Annuler » le remet à sa place', existsSync(join(NAS, 'Suivi/journal/a-ranger.md')) && !existsSync(join(NAS, 'Suivi/journal/vieux/a-ranger.md')));
  await glisser('#fx-liste [data-fx-ligne="journal/a-ranger.md"]', '#fx-liste .fx-haut');
  check('Glisser sur « Dossier parent » : remonté d’un cran', existsSync(join(NAS, 'Suivi/a-ranger.md')));
  const dep = b => api('/api/fichiers/deplacer', 'POST', b);
  writeFileSync(join(NAS, 'Suivi/journal/a-ranger.md'), 'autre');
  x = await dep({ lieu: 'nas-suivi', chemin: 'journal/a-ranger.md', vers: '' });
  check('Jamais d’écrasement (même nom déjà là → refus, rien ne bouge)', x.status === 409 && readFileSync(join(NAS, 'Suivi/a-ranger.md'), 'utf8') === 'à ranger', JSON.stringify(x));
  x = await dep({ lieu: 'nas-suivi', chemin: 'a-ranger.md', vers_lieu: 'nas-projets', vers: 'jacquard' });
  check('Rien ne sort de Suivi', x.status === 403 && existsSync(join(NAS, 'Suivi/a-ranger.md')), JSON.stringify(x));
  x = await dep({ lieu: 'nas-suivi', chemin: 'a-ranger.md', vers: '_prive' });
  check('Vers une zone protégée (_prive) : refusé', x.status >= 400 && existsSync(join(NAS, 'Suivi/a-ranger.md')), JSON.stringify(x));
  x = await dep({ lieu: 'nas-brut', chemin: 'conversations/c.jsonl', vers: '' });
  check('Brut : refusé', x.status >= 400 && existsSync(join(NAS, 'Brut/conversations/c.jsonl')), JSON.stringify(x));
  x = await dep({ lieu: 'nas-suivi', chemin: 'journal', vers: 'journal/vieux' });
  check('Un dossier dans lui-même : refusé', x.status === 400 && existsSync(join(NAS, 'Suivi/journal/vieux')), JSON.stringify(x));
  x = await dep({ lieu: 'nas-suivi', chemin: 'a-ranger.md', vers_lieu: 'pc', vers: PROJ_PC });
  check('Du NAS vers le PC : refusé avec une explication', x.status === 400 && /télécharge/.test(x.j.error || ''), JSON.stringify(x));
  mkdirSync(join(PROJ_PC, 'classe'), { recursive: true });
  x = await dep({ lieu: 'pc', chemin: join(PROJ_PC, 'robot', 'rapport', 'rapport final.md'), vers_lieu: 'pc', vers: join(PROJ_PC, 'classe') });
  check('PC : déplacé par l’appli du PC (dossiers permis)', x.status === 200 && existsSync(join(PROJ_PC, 'classe', 'rapport final.md')), JSON.stringify(x));
  x = await dep(x.j.retour || {});
  check('PC : le geste inverse le remet à sa place', x.status === 200 && existsSync(join(PROJ_PC, 'robot', 'rapport', 'rapport final.md')), JSON.stringify(x));
  x = await dep({ lieu: 'pc', chemin: join(PROJ_PC, 'robot'), vers_lieu: 'pc', vers: '/etc' });
  check('PC : vers un dossier non permis, refusé', x.status >= 400 && existsSync(join(PROJ_PC, 'robot')), JSON.stringify(x));
  for (const f of ['Suivi/a-ranger.md', 'Suivi/journal/a-ranger.md']) rmSync(join(NAS, f), { force: true });

  // ---------- 4. Menu de gauche : liste avec libellés, « Plus » ----------
  const menu = () => page.evaluate(() => [...document.querySelectorAll('.side-nav > .item')].filter(b => getComputedStyle(b).display !== 'none').map(b => ({ t: b.querySelector('.lbl')?.innerText || '', vis: b.querySelector('.lbl') ? getComputedStyle(b.querySelector('.lbl')).display !== 'none' : false, nav: b.dataset.nav || b.dataset.act || (b.classList.contains('nav-plus') ? 'plus' : '') })));
  let m = await menu();
  check('Menu : Nouveau fil, Rechercher, 4 modules épinglés avec leur nom, puis « Plus »', m.length === 7 && m.every(x => x.vis && x.t) && m[0].nav === 'new-thread' && m[1].nav === 'palette' && m.at(-1).nav === 'plus' && ['manager', 'fichiers', 'messagerie', 'livrables'].every(id => m.some(x => x.nav === id)), JSON.stringify(m));
  await page.$('#side').then(s => s.screenshot({ path: join(OUT, 'bureau-menu.png') }));
  await page.click('.side-nav .nav-plus'); await sleep(400);
  const pop = await page.evaluate(() => ({ g: [...document.querySelectorAll('.npp-g')].map(g => g.innerText), n: document.querySelectorAll('.npp-r').length, epingles: document.querySelectorAll('.npp-pin.on').length }));
  await page.screenshot({ path: join(OUT, 'bureau-plus.png') });
  check('« Plus » : tous les modules par groupe, 4 épinglés', pop.g.length >= 3 && pop.n >= 11 && pop.epingles === 4, JSON.stringify(pop));
  await page.click('[data-npp-pin="bourse"]'); await sleep(300);
  await page.keyboard.press('Escape'); await sleep(300);
  m = await menu();
  check('Épingler « Bourse » depuis « Plus » : elle apparaît dans le menu', m.some(x => x.nav === 'bourse'), JSON.stringify(m));
  const ordre = (await api('/api/moi/ordre')).j;
  check('Choix gardé sur le serveur (même menu partout)', ordre.ordre?.menu === 3 && !(ordre.ordre?.nav_masques || []).includes('bourse') && (ordre.ordre?.nav_masques || []).includes('carte'), JSON.stringify(ordre).slice(0, 300));

  // ---------- 5. Téléphone ----------
  const tel = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block', storageState: await ctx.storageState() });
  const p2 = await tel.newPage(); p2.on('pageerror', e => erreurs.push('tel: ' + e.message));
  await p2.goto(`${B}/#/fichiers/nas-projets/${encodeURIComponent(rel)}`); await p2.waitForSelector('#fx-liste .fx-ligne', { timeout: 15000 }).catch(() => {}); await sleep(1500);
  await p2.screenshot({ path: join(OUT, 'tel-liste.png') });
  const d1 = await p2.evaluate(() => ({ larg: document.documentElement.scrollWidth <= innerWidth + 1, apVisible: getComputedStyle(document.querySelector('.fx-apercu')).display !== 'none', lignes: document.querySelectorAll('#fx-liste .fx-ligne').length }));
  check('Téléphone : la liste prend l’écran, pas de défilement de côté', d1.larg && !d1.apVisible && d1.lignes >= 3, JSON.stringify(d1));
  await p2.tap('.fx-ligne[data-fx-ligne$="oral (9).pptx"]'); await sleep(3000);
  await p2.screenshot({ path: join(OUT, 'tel-apercu.png') });
  const d2 = await p2.evaluate(() => ({ larg: document.documentElement.scrollWidth <= innerWidth + 1, ap: getComputedStyle(document.querySelector('.fx-apercu')).display, retour: getComputedStyle(document.querySelector('.fx-retour')).display, btn: [...document.querySelectorAll('.fx-actions .btn')].map(b => b.innerText.trim()) }));
  check('Téléphone : l’aperçu passe par-dessus avec « ‹ » et les actions', d2.larg && d2.ap !== 'none' && d2.retour !== 'none' && d2.btn.some(t => /Ouvrir sur le PC/.test(t)) && d2.btn.some(t => /Télécharger/.test(t)), JSON.stringify(d2));
  await p2.tap('.fx-retour'); await sleep(400);
  check('Téléphone : « ‹ » revient à la liste', await p2.evaluate(() => getComputedStyle(document.querySelector('.fx-apercu')).display === 'none'));
  // Menu au téléphone (tiroir)
  await p2.goto(`${B}/#/p/jacquard`); await sleep(1200);
  await p2.tap('[data-act="toggle-side"]').catch(() => {}); await sleep(600);
  await p2.screenshot({ path: join(OUT, 'tel-menu.png') });
  const d3 = await p2.evaluate(() => [...document.querySelectorAll('.side-nav > .item')].filter(b => getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().width > 0).map(b => b.querySelector('.lbl')?.innerText || ''));
  check('Téléphone : menu en liste avec noms', d3.length >= 6 && d3.every(Boolean), JSON.stringify(d3));
  await tel.close();

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) {
  check('Banc sans plantage', false, e.stack || e.message);
} finally {
  try { executeur?.arreter(); } catch {}
  try { await br?.close(); } catch {}
  await arreter(); mock.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 2));
  const ko = res.filter(r => !r.ok).length;
  console.log(`\n${res.length - ko}/${res.length} vérifications OK ; captures dans ${OUT}`);
  if (ko) console.log(log.split('\n').filter(l => /rror|ERR/.test(l)).slice(-15).join('\n'));
  process.exit(ko ? 1 : 0);
}
