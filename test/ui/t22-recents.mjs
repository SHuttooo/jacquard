// Suite 22 (30/11) : « Récents » en haut de la barre de gauche, dans un vrai navigateur (Chromium de l'image), sur une
// COPIE isolée de Jacquard remplie d'une structure réaliste (une quinzaine de projets, une quarantaine de fils directs,
// des sous-fils lancés par les agents, des tâches de routine), sans aucun contenu personnel. Vérifie : groupes par état
// (Attend ta réponse en tête, En cours, En échec avec Relancer, Fini), seulement les fils où l’utilisateur a écrit (+ sous-fils
// d'agents qui attendent ou ont échoué, rattachés à leur parent), clic = ouvre le fil, repli mémorisé, mise à jour en
// direct (un fil qui démarre passe dans « En cours » sans recharger), « Tout voir » (recherche, filtres), « Fils directs
// de Jacquard » réduits aux 5 plus récents + « Plus… », rail étroit (icône + compteur), téléphone 390 px (compteur sur ☰,
// lignes compactes). 01/12 : la barre range les fils PAR DATE (Aujourd'hui, Hier…), plus par état ; le sélecteur par état
// (À toi, En cours, Échecs, Finis) reste dans « Tout voir ». Avant (30/11 soir) : 4 pastilles, une seule liste à la fois,
// une ligne par fil (projet et motif au survol), 6 lignes au plus, Relancer au survol ; « Tout voir » = même sélecteur
// en grand (#/recents) ; le détail du sélecteur (combinaison, mémoire, Épinglés) est dans t29.
// Captures : test/resultats/recents/.
// Usage : node test/ui/t22-recents.mjs [dossier du code]
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, cpSync, writeFileSync, mkdtempSync, symlinkSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import YAML from 'yaml';
import { fauxModele, sleep } from './lib.mjs';

const RACINE = resolve(import.meta.dirname, '..', '..');
const SRC = resolve(process.argv[2] || RACINE);
if (!existsSync(join(SRC, 'server', 'index.mjs'))) { console.error('donne le dossier du code'); process.exit(2); }
const OUT = join(RACINE, 'test', 'resultats', 'recents'); mkdirSync(OUT, { recursive: true });
const MOCK = 7981, PORT = 7982, B = `http://127.0.0.1:${PORT}`;
const res = [];
const check = (nom, ok, detail = '') => { res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-recents-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false }, claude: { actif: false } } }));
const data = join(run, 'data');
const env = { ...process.env, JACQUARD_TEST_DIR: data, JACQUARD_PORT: String(PORT), JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY; delete env.JACQUARD_SUGGESTION;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }

// ---------- Structure réaliste, sans contenu personnel ----------
const ids = {};
async function remplir() {
  const { openDb } = await import(join(app, 'server', 'db.mjs'));
  const db = openDb(join(data, 'jacquard.db'));
  const R = db.raw;
  const NOW = Date.now(), il_y_a = min => new Date(NOW - min * 60e3).toISOString();
  R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const proj = (name, o = {}) => { const p = db.createProject({ name, parent_id: o.parent || 'jacquard', sensible: !!o.sensible }); R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = ?`).run(p.id); return p; };
  const msg = (t, role, author, content, min, meta = null) => { const m = db.addMessage({ thread_id: t.id, role, author, content, meta }); R.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(il_y_a(min), m.id); R.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(il_y_a(min), t.id); return m; };
  const conv = (pid, titre, min, { rep = 'C’est fait.', parent = null, auteur = 'proprio', meta = null, kind = 'fil' } = {}) => {
    const t = db.createThread({ project_id: pid, title: titre, kind }); if (parent) R.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, t.id);
    msg(t, 'user', auteur, 'Consigne de test.', min + 1); msg(t, 'assistant', 'jacquard', rep, min, meta); return t;
  };
  const projets = ['Cours robotique', 'Partie basse humanoïde', 'Bras articulé', 'Veille', 'Domotique', 'Relais', 'Bot de test', 'Études', 'Administratif', 'Site web', 'Photos', 'Musique', 'Jeux', 'Lectures']
    .map(n => proj(n));
  const sante = proj('Santé', { sensible: true });
  const sousProj = proj('Moteurs', { parent: projets[2].id });
  const coord = db.coordinatorThread('jacquard');
  msg(coord, 'user', 'proprio', 'Bonjour', 30); msg(coord, 'assistant', 'jacquard', 'Bonjour, je lance les fils.', 29);
  const sujets = ['Comparer deux bibliothèques de graphes', 'Guide de style des documents', 'Préparer la fiche du cours', 'Tri des téléchargements', 'Mails non répondus', 'Plan de la semaine', 'Script de sauvegarde', 'Résumé d’article', 'Comparatif de cartes moteur', 'Corriger le lien cassé', 'Notes de réunion', 'Liste de courses de composants', 'Calcul de couple', 'Schéma électrique', 'Mise à jour du site', 'Exporter les photos', 'Retoucher le logo', 'Vérifier les factures', 'Brouillon de réponse', 'Analyse du journal'];
  // ~40 fils directs de Jacquard, de 1 h à 20 jours.
  const directs = [];
  for (let i = 0; i < 40; i++) directs.push(conv('jacquard', `${sujets[i % sujets.length]}${i >= sujets.length ? ' (suite)' : ''}`, 60 + i * 700));
  ids.directs = directs.map(t => t.id);
  // Fils de projets où l’utilisateur parle, dont certains récents.
  ids.question = conv(projets[2].id, 'Choisir le réducteur', 3, { rep: 'Deux options possibles.\n\nTu préfères le réducteur planétaire ou cycloïdal ?' }).id;
  ids.echec = conv(projets[0].id, 'Compiler le firmware', 8, { rep: '⚠️ Aucun modèle n’a pu répondre.', meta: { echec: true } }).id;
  ids.fini = conv(projets[1].id, 'Dimensionner la hanche', 12, { rep: 'Les calculs sont faits : couple de 45 N·m.' }).id;
  ids.lent = conv(projets[3].id, 'Veille longue', 20).id;
  ids.sensible = conv(sante.id, 'Prise de rendez-vous', 25, { rep: 'Je peux réserver. Tu confirmes mardi 9 h ?' }).id;
  for (let i = 0; i < 25; i++) conv(projets[i % projets.length].id, `Fil de projet ${i + 1}`, 200 + i * 300);
  // Sous-fils lancés par les agents : beaucoup de finis (cachés), un qui attend une réponse, un en échec.
  const parentQ = db.getThread(ids.question);
  for (let i = 0; i < 30; i++) conv('jacquard', `Sous-agent ${i + 1} : recherche`, 2 + i * 40, { parent: i % 2 ? coord : directs[i % 5], auteur: 'fil:' + coord.id });
  const sa = conv(projets[2].id, 'Sous-fil : chercher des fournisseurs', 6, { parent: parentQ, auteur: 'fil:' + parentQ.id, rep: 'Je prépare la liste.' });
  ids.sousAttend = sa.id;
  ids.sousEchec = conv(sousProj.id, 'Sous-fil : mesure de courant', 15, { parent: parentQ, auteur: 'fil:' + parentQ.id, rep: '⚠️ Erreur (lmstudio)', meta: { echec: true } }).id;
  // Tâches de routine (L’utilisateur n'y écrit pas) : cachées.
  for (let i = 0; i < 6; i++) conv('jacquard', `#${20 + i} Résumé de la journée`, 100 + i * 1440, { kind: 'tache', auteur: 'jacquard' });
  R.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  R.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, titre, cree_le) VALUES (?, 'choix', 'proprio', ?, ?, ?, ?)`).run('choix:test-' + sa.id, sa.project_id, sa.id, 'Quel fournisseur retenir ?', il_y_a(5));
  ids.coord = coord.id; ids.p3 = projets[3].id; ids.p2 = projets[2].id;
  db.raw.close?.();
}

let br, page;
const erreurs = [];
const cap = (n, p = page) => p.screenshot({ path: join(OUT, n + '.png') });
const api = (p, chemin, { method = 'GET', body } = {}) => p.evaluate(async ([c, m, b]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body]);
const texte = (sel, p = page) => p.$eval(sel, e => e.innerText).catch(() => '');
const groupe = (k, p = page) => p.$$eval(`#recents .rc-l.e-${k}`, l => l.map(x => x.querySelector('.rc-t').innerText.trim())).catch(() => []);
const pastille = async (k, p = page, opt = {}) => { await p.click(`#recents [data-rc-pil="${k}"]`, opt); await sleep(200); };
let mock;
try {
  mock = await fauxModele(MOCK);
  await demarrer();
  br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/icon.svg'); // pas offline.html : elle se recharge toutes les 10 s et coupe la navigation suivante si le remplissage est long
  await api(page, '/api/login', { method: 'POST', body: LOGIN });
  await remplir();

  // (1) Bureau : la section en haut, par DATE (01/12 : plus par état ; le tri par état est à droite et dans « Tout voir »).
  await page.goto(B + '/');
  await page.waitForSelector('#recents .rc-l', { timeout: 20000 });
  await sleep(500);
  check('Récents en haut de la barre, avant Épinglés et les projets', await page.evaluate(() => { const s = document.querySelector('.side-scroll'); return s.firstElementChild?.id === 'sec-recents'; }));
  const barre = await page.evaluate(() => ({ pil: document.querySelectorAll('#recents [data-rc-pil]').length, jours: [...document.querySelectorAll('#recents .rc-jour')].map(j => j.textContent), ids: [...document.querySelectorAll('#recents .rc-l')].map(l => l.dataset.rcOuvrir.split(':')[1]) }));
  check('Barre : plus de pastilles À toi / En cours / Échecs / Finis ; groupes de dates, « Aujourd’hui » en tête', barre.pil === 0 && barre.jours[0] === 'Aujourd’hui', JSON.stringify(barre));
  const api15 = (await api(page, '/api/recents?limite=15')).j.fils;
  const act = new Map(api15.map(f => [f.id, String(f.activite)]));
  const dates = barre.ids.map(id => act.get(id) || '');
  check('Barre : ordre chronologique, le plus récent en haut, tous états mêlés', dates.every((d, i) => !i || dates[i - 1] >= d) && new Set(api15.filter(f => barre.ids.includes(f.id)).map(f => f.etat)).size >= 2, JSON.stringify(dates));
  check('Chaque ligne : sa pastille de couleur d’état ; l’état écrit au survol', await page.evaluate(() => [...document.querySelectorAll('#recents .rc-l')].every(l => /\be-(attend|en_cours|echec|fini)\b/.test(l.className) && / — (Attend ta réponse|En cours|En échec|Fini)/.test(l.title))));
  const tous = await page.$$eval('#recents .rc-l .rc-t', l => l.map(x => x.innerText.trim()));
  check('Aucun sous-agent fini ni tâche de routine (seulement les fils où l’utilisateur écrit)', !tous.some(t => /^Sous-agent|Résumé de la journée/.test(t)), tous);
  check('Barre : 12 lignes au plus, puis « + N »', tous.length <= 12 && (tous.length < 12 || /^\+ \d+$/.test((await texte('#recents .rc-plus')).trim())), `${tous.length} ${await texte('#recents .rc-plus')}`);
  check('Compteur « attend ta réponse » dans l’en-tête', (await texte('#rc-attn')) === '3', await texte('#rc-attn'));
  check('Chaque ligne porte la couleur de son projet (web/couleurs.js), filet à gauche', await page.evaluate(() => { const l = [...document.querySelectorAll('#recents .rc-l')].filter(x => !/^jacquard(-next)?:/.test(x.dataset.rcOuvrir)); return l.length > 0 && l.every(x => !!x.dataset.pc && getComputedStyle(x).boxShadow !== 'none'); }));
  // Fils directs de Jacquard : 5 + « Plus… » dans le filtre « Finis » (« Actifs », par défaut, ne montre que ceux qui travaillent ou attendent ; « Tous » ne cache rien)
  await page.click('[data-fils-filtre="finis"]').catch(() => {}); await sleep(300);
  const nDirects = await page.$$eval('#threads [data-thread]', l => l.length);
  const plus = await texte('#threads .fils-plus');
  check('« Fils directs de Jacquard » : le Pilote + les 5 plus récents, le reste derrière « Plus… »', nDirects <= 7 && /Plus… \(\d+\)/.test(plus), `${nDirects} ${plus}`);
  await cap('1-bureau-recents');
  await page.$eval('#lbl-threads', e => e.scrollIntoView({ block: 'center' })); await sleep(200);
  await cap('1b-barre-fils-directs');
  await page.click('#threads .fils-plus'); await sleep(300);
  check('« Plus… » déplie tous les fils (et « Moins » les replie)', (await page.$$eval('#threads [data-thread]', l => l.length)) > 30 && /Moins/.test(await texte('#threads .fils-plus')));
  await page.click('#threads .fils-plus'); await sleep(200);

  // (2) Clic = ouvre le fil (même dans un autre projet).
  const cible = barre.ids.find(id => api15.find(f => f.id === id)?.project_id !== 'jacquard') || barre.ids[0];
  await page.click(`#recents [data-rc-ouvrir$="${cible}"]`);
  await page.waitForFunction(id => location.hash.includes(id), cible, { timeout: 8000 }).catch(() => {});
  await sleep(800);
  check('Clic sur une ligne : le fil s’ouvre (même dans un autre projet)', page.url().includes(cible));
  check('… et la ligne est marquée active', !!(await page.$(`#recents .rc-l.actif[data-rc-ouvrir$="${cible}"]`)));
  await cap('2-fil-ouvert-depuis-recents');

  // (3) En direct : un fil qui démarre remonte en tête, « En cours », sans recharger.
  await api(page, `/api/threads/${ids.lent}/messages`, { method: 'POST', body: { text: 'LENT : continue', sel: 'auto' } });
  await page.waitForFunction(id => !!document.querySelector(`#recents .rc-l.e-en_cours[data-rc-ouvrir$="${id}"]`), ids.lent, { timeout: 12000 }).catch(() => {});
  check('Mise à jour en direct : le fil qui travaille remonte en tête, en « En cours »', (await page.$eval('#recents .rc-l', l => l.dataset.rcOuvrir)).endsWith(ids.lent) && !!(await page.$(`#recents .rc-l.e-en_cours[data-rc-ouvrir$="${ids.lent}"]`)), await page.$$eval('#recents .rc-l .rc-t', l => l.map(x => x.innerText)));
  await cap('3-en-cours-en-direct');
  await api(page, `/api/threads/${ids.lent}/stop`, { method: 'POST' });
  // Relancer un fil en échec (bouton au survol), depuis « Tout voir › Échecs » : il repart et sort de « Échecs ».
  await page.goto(B + '/#/recents'); await page.waitForSelector('#rcp-sel [data-rc-pil]', { timeout: 10000 });
  await page.click('#rcp-sel [data-rc-pil="echec"]'); await sleep(400);
  const ech = await page.$$eval('#rcp-liste .rc-l .rc-t', l => l.map(x => x.innerText.trim()));
  check('« Tout voir › Échecs » : le fil et le sous-fil d’agent en échec, avec Relancer', ech.includes('Compiler le firmware') && ech.includes('Sous-fil : mesure de courant') && !!(await page.$(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"] .rc-relancer`)), ech);
  check('« Relancer » caché tant qu’on ne survole pas la ligne', !(await page.isVisible(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"] .rc-relancer`)));
  await page.hover(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"]`); await sleep(100);
  check('… et visible au survol', await page.isVisible(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"] .rc-relancer`));
  await page.click(`#rcp-liste [data-rc-ouvrir$="${ids.echec}"] .rc-relancer`);
  await page.waitForFunction(id => !document.querySelector(`#rcp-liste .rc-l.e-echec[data-rc-ouvrir$="${id}"]`), ids.echec, { timeout: 15000 }).catch(() => {});
  check('« Relancer » : le fil repart et quitte « Échecs »', !(await page.$(`#rcp-liste .rc-l.e-echec[data-rc-ouvrir$="${ids.echec}"]`)));
  check('… sans ouvrir le fil (le clic sur Relancer ne navigue pas)', !page.url().includes(ids.echec));
  await page.goto(B + '/'); await page.waitForSelector('#sec-recents', { timeout: 10000 }); await sleep(600);

  // (4) Repli mémorisé.
  await page.click('#sec-recents [data-rc-pli]'); await sleep(200);
  check('Replier la section cache la liste', !(await page.isVisible('#recents')));
  await page.reload(); await page.waitForSelector('#sec-recents', { timeout: 10000 }); await sleep(800);
  check('… et le repli est gardé après rechargement', !(await page.isVisible('#recents')) && (await page.getAttribute('#sec-recents [data-rc-pli]', 'aria-expanded')) === 'false');
  await page.click('#sec-recents [data-rc-pli]'); await sleep(300);
  check('Déplier la remet', await page.isVisible('#recents'));

  // (5) Tout voir : le même sélecteur, en grand, sans limite de lignes.
  await page.click('#sec-recents .rc-tout');
  await page.waitForSelector('#rcp-sel [data-rc-pil]', { timeout: 10000 });
  await page.click('#rcp-sel [data-rc-pil="fini"]'); await sleep(400);
  const nTout = await page.$$eval('#rcp-liste .rc-l', l => l.length);
  check('« Tout voir » : même sélecteur, sans limite de lignes (Finis : bien plus de 6)', nTout > 40, nTout);
  check('… en plus grand (lignes ≥ 40 px)', (await page.$eval('#rcp-liste .rc-l', l => l.getBoundingClientRect().height)) >= 40);
  await cap('4-tout-voir');
  await page.click('#rcp-sel [data-rc-pil="echec"]', { modifiers: ['Control'] }); await sleep(300);
  await page.fill('#rcp-q', 'firmware'); await sleep(900);
  check('Recherche dans « Tout voir » (Finis + Échecs combinés)', (await page.$$eval('#rcp-liste .rc-l', l => l.length)) === 1 && /Compiler le firmware/.test(await texte('#rcp-liste')));
  await page.fill('#rcp-q', ''); await sleep(700);
  await page.click('#rcp-sel [data-rc-pil="attend"]'); await sleep(400);
  const nAtt = await page.$$eval('#rcp-liste .rc-l', l => l.length);
  check('Pastille « À toi » dans « Tout voir »', nAtt === 3, nAtt);
  await page.click('#rcp-sel [data-rc-pil="fini"]'); await sleep(300);
  await page.check('#rcp-agents'); await sleep(900);
  check('Case « fils lancés par les agents » : les sous-agents apparaissent', /Sous-agent 1/.test(await texte('#rcp-liste')));
  await cap('5-tout-voir-agents');

  // (6) Rail étroit (1000 px) : icône + compteur, pas la liste.
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto(B + '/'); await sleep(1500);
  const railIc = await page.isVisible('.side-nav [data-nav="recents"]');
  check('Rail : une icône « Récents » avec le compteur', railIc && (await texte('#nav-recents-n')) === '3' && await page.isVisible('#nav-recents-n'));
  check('Rail : la liste complète n’est pas dans le rail', !(await page.isVisible('#recents')));
  await cap('6-rail');
  await page.click('.side-nav [data-nav="recents"]'); await sleep(900);
  check('Rail : l’icône ouvre la page Récents',/#\/recents/.test(page.url()) && !!(await page.$('#rcp')));
  await page.setViewportSize({ width: 1440, height: 900 });

  // (7) Téléphone 390 px.
  const tctx = await br.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const tel = await tctx.newPage(); tel.on('pageerror', e => erreurs.push('téléphone : ' + e.message));
  await tel.goto(B + '/offline.html'); await api(tel, '/api/login', { method: 'POST', body: LOGIN });
  await tel.goto(B + '/'); await tel.waitForSelector('#rc-menu-n', { state: 'attached', timeout: 15000 }); await sleep(1500);
  check('Téléphone : compteur « attend ta réponse » sur le bouton ☰', await tel.isVisible('#rc-menu-n') && /^\d+$/.test(await texte('#rc-menu-n', tel)), await texte('#rc-menu-n', tel));
  await cap('7-telephone-barre', tel);
  await tel.click('[data-act="toggle-side"].mobile-only'); await sleep(600);
  check('Téléphone : le tiroir montre Récents en tête', await tel.isVisible('#recents .rc-l'));
  const debord = await tel.evaluate(() => { const s = document.querySelector('#side'); return [...s.querySelectorAll('.rc-l')].some(l => l.getBoundingClientRect().right > s.getBoundingClientRect().right + 1); });
  check('Téléphone : aucune ligne ne déborde du tiroir', !debord);
  const hauteur = await tel.$eval('#recents .rc-l', l => l.getBoundingClientRect().height);
  check('Téléphone : lignes assez hautes pour le doigt (≥ 44 px)', hauteur >= 44, hauteur);
  await cap('8-telephone-tiroir', tel);
  const premier = (await tel.$eval('#recents .rc-l', l => l.dataset.rcOuvrir)).split(':')[1];
  await tel.click(`#recents [data-rc-ouvrir$="${premier}"]`); await sleep(1200);
  check('Téléphone : toucher une ligne ouvre le fil et ferme le tiroir', tel.url().includes(premier) && !(await tel.evaluate(() => document.body.classList.contains('side-open'))));
  await tel.goto(B + '/#/recents'); await tel.waitForSelector('#rcp-liste .rc-l', { timeout: 10000 }).catch(() => {});
  const debordP = await tel.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('Téléphone : page « Tout voir » sans défilement horizontal', !debordP);
  await cap('9-telephone-tout-voir', tel);

  // (8) La route seule : un autre compte ne voit rien de l’utilisateur.
  const r = await api(page, '/api/recents?limite=15');
  check('Route /api/recents : réponse bien formée', r.status === 200 && Array.isArray(r.j.fils) && r.j.compteurs && typeof r.j.compteurs.attend === 'number');
  const anon = await fetch(B + '/api/recents');
  check('Route /api/recents : refusée sans session', anon.status === 401 || anon.status === 403, anon.status);

  check('Aucune erreur JavaScript dans la page', !erreurs.length, erreurs.join(' | '));
} catch (e) { check('Banc sans exception', false, e.stack || e.message); }
finally {
  await br?.close().catch(() => {}); if (proc?.exitCode === null) proc.kill(); mock?.close();
  writeFileSync(join(OUT, 'resultats.json'), JSON.stringify(res, null, 1));
  try { rmSync(run, { recursive: true, force: true }); } catch {}
}
const nko = res.filter(r => !r.ok).length;
console.log(`\nt22-recents : ${res.length - nko} OK, ${nko} échec(s) — captures dans ${OUT}`);
process.exit(nko ? 1 : 0);
