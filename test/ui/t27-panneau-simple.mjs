// Suite 27 (30/11, reprise le 01/12 : groupes T'attend / En cours / Inactifs, Terminés repliés, statuts simples, Relancer)
// : panneau de droite épuré (web/panneau-droit.js), sur une COPIE isolée de Jacquard, avec captures.
// Jeu de données : un fil avec 15 sous-fils (actifs, finis récents, échecs, « à relire », arrêtés, et 6 anciens de 30 h à
// 3 jours), un processus orphelin, des tours finis, deux sous-projets, une question réelle (route agent) et un accord
// différé simulé ; puis le même fil sans rien (cas vides). Vérifie : plus d'onglets, sections masquées quand elles sont
// vides, une ligne par carte, le détail (modèle, preuve, fichier) au survol ou sur « i » et jamais d'emblée, le rangement
// des anciens dans « Plus ancien » replié, l'échec rouge sur une ligne, les cartes d'accord et « Répondre » cliquables,
// les sous-projets en lignes compactes, le menu « ⋯ », le téléphone.
// Usage : node test/ui/t27-panneau-simple.mjs [dossier du code]
//   AVANT=1 : captures seulement (pour l'ancien panneau), sans vérifications. CAPT=<dossier> : où écrire les captures.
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
const AVANT = process.env.AVANT === '1';
const OUT = process.env.CAPT || join(RACINE, 'test', 'resultats', 'panneau-simple'); mkdirSync(OUT, { recursive: true });
const MOCK = 7991, PORT = 7992, B = `http://127.0.0.1:${PORT}`, JETON = 'jeton-de-test-t27';
const res = [];
const check = (nom, ok, detail = '') => { if (AVANT) return true; res.push({ nom, ok: !!ok, detail: String(detail ?? '').slice(0, 800) }); console.log(`${ok ? 'OK   ' : 'ÉCHEC'} ${nom}${!ok && detail ? ' — ' + String(detail).slice(0, 400) : ''}`); return !!ok; };
const LOGIN = { identifiant: 'proprio', nom: 'L’utilisateur (test)', phrase: 'phrase de test longue' };

const run = mkdtempSync(join(tmpdir(), 'jacquard-banc-t27-'));
const app = join(run, 'app'); mkdirSync(app, { recursive: true });
for (const d of ['server', 'web', 'prompts', 'plugin', 'scripts', 'config']) if (existsSync(join(SRC, d))) cpSync(join(SRC, d), join(app, d), { recursive: true, filter: s => !s.endsWith('local.yaml') });
cpSync(join(SRC, 'package.json'), join(app, 'package.json'));
symlinkSync(join(RACINE, 'node_modules'), join(app, 'node_modules'), 'junction');
writeFileSync(join(app, 'config', 'local.yaml'), YAML.stringify({ fournisseurs: { lmstudio: { url: `http://127.0.0.1:${MOCK}/v1`, demarrage: '', modele_defaut: 'faux-modele' }, ollama: { actif: false }, codex: { actif: false }, antigravity: { actif: false } } }));
const env = { ...process.env, JACQUARD_TEST_DIR: join(run, 'data'), JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: JETON, JACQUARD_ATTENTE_AUTO: '0' }; delete env.OPENAI_API_KEY; delete env.ANTHROPIC_API_KEY;
let proc, log = '';
async function demarrer() { proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(app, 'server', 'index.mjs')], { env, cwd: app, stdio: ['ignore', 'pipe', 'pipe'] }); proc.stdout.on('data', d => log += d); proc.stderr.on('data', d => log += d); for (let i = 0; i < 300; i++) { try { await fetch(B + '/api/login/etat'); return; } catch { await sleep(200); } } throw new Error(log.slice(-500)); }
async function arreter() { if (proc?.exitCode === null) { proc.kill(); await new Promise(r => proc.once('exit', r)); } }

const mock = await fauxModele(MOCK);
let br, page, A;
const erreurs = [];
const api = (chemin, method = 'GET', body, headers = {}) => page.evaluate(async ([c, m, b, h]) => { const r = await fetch(c, { method: m, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...h }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, j: await r.json().catch(() => ({})) }; }, [chemin, method, body, headers]);

// ---------- Jeu de données ----------
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
const PREUVE = 'Preuve vérifiée (antigravity gemini-3.8-flash)';
let SCENE = 'plein';
const noeuds = () => SCENE === 'vide' ? [] : [
  { id: 'sf-01', titre: 'Écrire les tests du parseur', etat: 'en_cours', provider: 'claude', model: 'sonnet', derniere: { texte: 'Modifie test/parseur.test.mjs', at: il(0.05) }, maj_le: il(0.05), en_cours_depuis: il(0.3) },
  { id: 'sf-02', titre: 'Mettre à jour la doc de l’API', etat: 'file', position: 1, provider: 'claude', model: 'haiku', maj_le: il(0.1) },
  { id: 'sf-03', titre: 'Pousser la branche vers la forge', etat: 'attend', provider: 'claude', model: 'sonnet', derniere: { texte: 'Demande d’accord Q12', at: il(0.2) }, maj_le: il(0.2) },
  { id: 'sf-04', titre: 'Corriger le défilement du fil', etat: 'fini', provider: 'antigravity', model: 'gemini-3.8-flash', derniere: { texte: PREUVE, at: il(2) }, maj_le: il(2) },
  { id: 'sf-05', titre: 'Relire le module de la bourse', etat: 'a_relire', provider: 'claude', model: 'sonnet', derniere: { texte: 'web/bourse.js modifié', at: il(5) }, maj_le: il(5) },
  { id: 'sf-06', titre: 'Compiler l’appli Electron', etat: 'echec', provider: 'codex', model: 'gpt-5.5', derniere: { texte: 'Claude (abonnement) a échoué, passage au suivant', at: il(3) }, maj_le: il(3) },
  { id: 'sf-16', titre: 'Construire l’installeur', etat: 'echec', provider: 'codex', model: 'gpt-5.5', derniere: { texte: 'Échec : electron-builder introuvable', at: il(0.3) }, maj_le: il(0.3) },
  { id: 'sf-07', titre: 'Essai de la dictée', etat: 'arrete', provider: 'lmstudio', model: 'qwen3', maj_le: il(0.5) },
  { id: 'sf-08', titre: 'Audit des connecteurs', etat: 'echec', provider: 'claude', model: 'opus', derniere: { texte: 'Échec : délai dépassé', at: il(30) }, maj_le: il(30) },
  { id: 'sf-09', titre: 'Relire la page Usage', etat: 'a_relire', provider: 'claude', model: 'sonnet', derniere: { texte: PREUVE, at: il(30) }, maj_le: il(30) },
  // Anciens : fini > 24 h, « à relire » ou échec > 48 h, arrêté > 24 h.
  { id: 'sf-10', titre: 'Ranger les captures', etat: 'fini', provider: 'claude', model: 'haiku', derniere: { texte: PREUVE, at: il(30) }, maj_le: il(30) },
  { id: 'sf-11', titre: 'Nettoyer les vieux worktrees', etat: 'fini', provider: 'claude', model: 'sonnet', derniere: { texte: 'scripts/menage.sh modifié', at: il(40) }, maj_le: il(40) },
  { id: 'sf-12', titre: 'Relire la refonte du Suivi', etat: 'a_relire', provider: 'antigravity', model: 'gemini-3.8-flash', derniere: { texte: PREUVE, at: il(60) }, maj_le: il(60) },
  { id: 'sf-13', titre: 'Brancher LM Studio', etat: 'echec', provider: 'lmstudio', model: 'qwen3', derniere: { texte: 'Échec : connexion refusée', at: il(72) }, maj_le: il(72) },
  { id: 'sf-14', titre: 'Essai du mode Plan', etat: 'arrete', provider: 'claude', model: 'sonnet', maj_le: il(50) },
  { id: 'sf-15', titre: 'Sous-fil du parseur', etat: 'fini', provider: 'claude', model: 'haiku', parent: 'sf-01', derniere: { texte: PREUVE, at: il(26) }, maj_le: il(26) },
].map(n => ({ project_id: 'jacquard', projet: 'Jacquard', kind: 'fil', parent_thread_id: n.parent || A, ...n }));
// Terminés (repliés) : fini, échec ou arrêt de plus d'1 h, à relire > 48 h. sf-04 (fini) reste « En cours » : il a
// laissé un processus orphelin. sf-15 est un N-2 (sous sf-01) : pas montré dans ce fil (règle N-1).
const ANCIENS = ['sf-06', 'sf-08', 'sf-10', 'sf-11', 'sf-12', 'sf-13', 'sf-14'];
const enCours = () => SCENE === 'vide' ? { a: new Date().toISOString(), machine: 'nas', processus_dispo: true, agents: [], taches: [], processus: [], pc: [], travaux: [], finis: [], compte_finis: 0, compte_echecs: 0, attente: 0, portee: { fil: A }, total: 0, orphelins: 0 } : {
  a: new Date().toISOString(), machine: 'nas', processus_dispo: true,
  agents: [{ id: 'sf-01', titre: 'Écrire les tests du parseur', projet: 'Jacquard', project_id: 'jacquard', etat: 'en_cours', moteur: 'sonnet', depuis: il(0.3), parent: A }],
  taches: [], pc: [], travaux: [],
  processus: [{ pid: 4242, ports: [{ port: 5173, ecoute: 'localhost' }], commande: 'npm run dev', commande_complete: 'node node_modules/.bin/vite --port 5173', dossier: '/projets/site', origine: 'orphelin', fil: 'sf-04', projet: 'jacquard', titre_fil: 'Corriger le défilement du fil', depuis: il(1.5), processus: 2 }],
  finis: [
    { type: 'tour', id: 901, titre: 'Fil de veille matinale', fil: 'veille-1', project_id: 'jacquard', ok: true, duree_ms: 42000, fini_le: il(4), moteur: 'haiku' },
    { type: 'tour', id: 902, titre: 'Fil de veille matinale', fil: 'veille-1', project_id: 'jacquard', ok: true, duree_ms: 30000, fini_le: il(6), moteur: 'haiku' },
    { type: 'pc', id: 77, titre: 'npm test', fil: 'sf-04', ok: false, statut: 'erreur', duree_ms: 9000, fini_le: il(2.5) },
  ],
  compte_finis: 3, compte_echecs: 1, attente: 2, portee: { fil: A }, total: 2, orphelins: 1,
};
const ACCORD = () => ({ id: 999, type: 'accord', statut: 'ouverte', priorite: 'bloquante', differee: true, titre: 'Pousser ui/panneau-droit-simple vers la forge', project_id: 'jacquard', thread_id: 'sf-03', cree_le: il(0.2), detail: {} });
const decisions = [];

const lignes = () => page.$$eval('#right-body .pd-l', l => l.map(x => { const r = x.getBoundingClientRect(), o = x.querySelector('.pd-o').getBoundingClientRect(); return { k: x.dataset.pdK, h: Math.round(o.height), w: Math.round(r.width), txt: x.querySelector('.pd-o').innerText.replace(/\s+/g, ' ').trim(), vis: x.checkVisibility(), sec: x.closest('[data-pd-sec]')?.dataset.pdSec || '', cls: x.className }; }));
const sections = () => page.$$eval('#right-body [data-pd-sec]', l => l.map(s => s.dataset.pdSec));
const capPanneau = async nom => {
  // Bureau : la colonne de droite seule, sur toute sa hauteur utile.
  const r = await page.$('#right');
  await r.screenshot({ path: join(OUT, nom + '.png') });
};

try {
  await demarrer();
  br = await chromium.launch(process.env.JACQUARD_CHROMIUM ? { executablePath: process.env.JACQUARD_CHROMIUM } : {});
  const ctx = await br.newContext({ viewport: { width: 1700, height: 1100 }, serviceWorkers: 'block' });
  page = await ctx.newPage();
  page.on('pageerror', e => erreurs.push(e.message));
  await page.goto(B + '/offline.html');
  await api('/api/login', 'POST', LOGIN);
  A = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
  await api(`/api/threads/${A}`, 'PATCH', { title: 'Refonte du panneau de droite' });
  for (const [name, but] of [['Bourse', 'Suivi du portefeuille, convictions, radar et conseils IA, avec Ghostfolio en service et l’import des positions.'], ['Site perso', 'Le site example.org : pages, blog, déploiement.']]) await api('/api/projects', 'POST', { name, but, parent_id: 'jacquard' });
  // Question réelle déposée par la route agent.
  const q = (await api('/api/agent/demander_a_utilisateur', 'POST', { _project: 'jacquard', _thread: A, type: 'question', titre: 'Quel nom pour la nouvelle section ?' }, { 'x-jacquard-token': JETON })).j.demande;
  check('Question déposée par la route agent', !!q, JSON.stringify(q));

  // Instantanés simulés (orchestration, en cours) ; accord différé ajouté à la vraie liste des demandes.
  await page.route('**/api/orchestration*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), limites: { simultanes_max: 4, profondeur_max: 3 }, global: { agents: 1, agents_max: 4, file: 1 }, compteurs: {}, noeuds: noeuds() }) }));
  await page.route('**/api/en-cours*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(enCours()) }));
  await page.route('**/api/demandes', async r => { if (r.request().method() !== 'GET') return r.continue(); const rep = await r.fetch(); let l = await rep.json().catch(() => []); if (SCENE === 'vide') l = l.filter(d => d.statut !== 'ouverte'); else l = [ACCORD(), ...l]; return r.fulfill({ response: rep, body: JSON.stringify(l) }); });
  await page.route('**/api/demandes/999', r => { decisions.push(r.request().postDataJSON()); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ statut: 'refusee' }) }); });
  await page.route('**/api/attente', async r => { if (SCENE !== 'vide') return r.continue(); return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ taches: [] }) }); });

  await page.goto(`${B}/#/p/jacquard/t/${A}`); await page.waitForSelector('#input'); await sleep(2500);

  if (AVANT) {
    await page.evaluate(() => document.querySelector('[data-rt="dessous"]')?.click()); await sleep(800);
    await capPanneau('bureau');
    for (const t of ['activite', 'attente']) { await page.evaluate(t => document.querySelector(`[data-rt="${t}"]`)?.click(), t); await sleep(800); await capPanneau('bureau-' + t); }
    await page.evaluate(() => document.querySelector('[data-rt="dessous"]')?.click());
  } else {
    // ---------- Structure ----------
    check('Plus d’onglets dans le panneau de droite', !(await page.$('#right-tabs')) && !(await page.$('#right [data-rt]')));
    const secs = await sections();
    check('Groupes présents : T’attend, En cours, Inactifs (plus de « Terminés » caché, 01/12 soir), dans cet ordre', JSON.stringify(secs) === JSON.stringify(['attention', 'encours', 'inactifs']), JSON.stringify(secs));
    check('Titre « T’attend » en haut', /T’attend/.test(await page.$eval('#right-body [data-pd-sec="attention"] .pd-h', h => h.textContent)));
    const L = await lignes();
    const visibles = L.filter(l => l.vis);
    check('Une ligne par carte (titre sur une ligne, au plus un statut d’une ligne : hauteur ≤ 52 px)', visibles.length >= 5 && visibles.every(l => l.h <= 52), JSON.stringify(visibles.filter(l => l.h > 52)));
    const tout = await page.$eval('#right-body', b => b.innerText);
    check('Aucun nom de modèle ni d’outil affiché d’emblée (statuts en français simple)', !/sonnet|haiku|opus|gemini-|antigravity|gpt|qwen|abonnement/i.test(tout), tout.slice(0, 600));
    check('Pas de « Rien n’attend », ni de « Déjà traitées » dans le panneau', !/Rien n’attend|Déjà traitées \(/.test(tout));
    check('« Agents en cours · Architecture » : plus de liens en clair', !/Agents en cours · Architecture/.test(tout));

    // ---------- Rangement ----------
    // 01/12 soir (L’utilisateur : « comme Claude Code », Idle) : tous les fils au repos dans Inactifs, rien de caché, le plus récent en haut.
    const anciens = L.filter(l => l.sec === 'inactifs' && ANCIENS.includes(l.k.replace('f:', ''))).map(l => l.k.replace('f:', '')).sort();
    check('Inactifs : aussi les anciens (fini, échec ou arrêt de plus d’1 h, « à relire » > 48 h : 7 fils), visibles', JSON.stringify(anciens) === JSON.stringify(ANCIENS) && !(await page.$('#right-body details[data-pd-sec="termines"]')), JSON.stringify(anciens));
    check('N-1 : le sous-fil sf-15 (N-2) n’est pas montré dans ce fil', !L.some(l => l.k === 'f:sf-15'));
    check('En cours : agent, en file, fil avec processus orphelin replié dessous ; le fil qui attend n’y est pas (sa carte est dans T’attend)',
      ['f:sf-01', 'f:sf-02', 'f:sf-04', 'p:4242'].every(k => L.find(l => l.k === k)?.sec === 'encours') && !L.some(l => l.k === 'f:sf-03' && l.sec !== 'attention') && !L.find(l => l.k === 'p:4242')?.vis, JSON.stringify(L.filter(l => l.sec === 'encours').map(l => l.k)));
    check('Les tours d’autres fils et la commande PC d’un sous-fil ne sont plus des lignes', !L.some(l => /^r:/.test(l.k)), JSON.stringify(L.filter(l => /^r:/.test(l.k)).map(l => l.k)));
    const recent = L.filter(l => l.sec === 'inactifs');
    check('Inactifs : 11 fils (4 récents + 7 anciens), tous en vue', recent.length === 11 && recent.every(l => l.vis), JSON.stringify(recent.map(l => l.k)));
    check('Inactifs : le compteur compte tout', (await page.$eval('#right-body [data-pd-sec="inactifs"] > .pd-h .pd-n', n => n.textContent)) === '11');
    const ordre = recent.map(l => l.k.replace('f:', ''));
    const at = Object.fromEntries(noeuds().map(n => [n.id, Date.parse(n.maj_le)]));
    check('Inactifs : le plus récent en haut', ordre.every((k, i) => !i || at[ordre[i - 1]] >= at[k]), JSON.stringify(ordre));
    const txt = k => L.find(l => l.k === k)?.txt || '';
    check('Statuts simples : « Vérifié » (preuve), « À relire » (fichier technique), « Échoué : outil ou fichier introuvable »', /Vérifié/.test(txt('f:sf-09')) && /À relire/.test(txt('f:sf-05')) && !/bourse\.js/.test(txt('f:sf-05')) && /Échoué : outil ou fichier introuvable/.test(txt('f:sf-16')), JSON.stringify([txt('f:sf-09'), txt('f:sf-05'), txt('f:sf-16')]));
    check('Échec récent : bouton « Relancer » visible sur la ligne', await page.$eval('#right-body .pd-l[data-pd-k="f:sf-16"] [data-ag-relancer="sf-16"]', b => b.checkVisibility() && /Relancer/.test(b.innerText)).catch(() => false));
    const echec = await page.$eval('#right-body .pd-l[data-pd-k="f:sf-16"]', l => { const t = l.querySelector('.pd-t'), p = l.querySelector('.pd-pt'); const c = getComputedStyle(t).color, pc = getComputedStyle(p).backgroundColor; const bad = getComputedStyle(document.documentElement).getPropertyValue('--o-bad').trim(); const tmp = document.createElement('i'); tmp.style.color = bad; document.body.append(tmp); const badRgb = getComputedStyle(tmp).color; tmp.remove(); return { c, pc, badRgb, h: Math.round(l.querySelector('.pd-o').getBoundingClientRect().height) }; });
    check('Échec récent : visible, rouge (couleur d’état du thème), sur une ligne', echec.c === echec.badRgb && echec.pc === echec.badRgb && echec.h <= 52, JSON.stringify(echec));
    const range = await page.$eval('#right-body .pd-l[data-pd-k="f:sf-06"]', l => ({ cls: l.className, txt: l.textContent, relancer: !!l.querySelector('[data-ag-relancer]'), rouge: getComputedStyle(l.querySelector('.pd-t')).color === getComputedStyle(l.closest('#right-body')).getPropertyValue('--o-bad') }));
    check('Échec de plus d’1 h : discret, « Échoué : Claude indisponible », sans rouge ni Relancer', /e-echec-range/.test(range.cls) && /Échoué : Claude indisponible/.test(range.txt) && !range.relancer, JSON.stringify(range));

    // ---------- Détail au survol et sur « i » ----------
    const det = k => page.$eval(`#right-body .pd-l[data-pd-k="${k}"] .pd-det`, d => ({ vis: getComputedStyle(d).visibility === 'visible' && +getComputedStyle(d).opacity > 0.5, txt: d.innerText }));
    check('Détail caché tant qu’on ne survole pas', !(await det('f:sf-09')).vis);
    await page.hover('#right-body .pd-l[data-pd-k="f:sf-09"] .pd-t'); await sleep(700);
    const d1 = await det('f:sf-09');
    check('Survol : le détail technique (modèle, preuve) seulement au survol', d1.vis && /sonnet/.test(d1.txt) && /Preuve vérifiée/.test(d1.txt), JSON.stringify(d1));
    await capPanneau('apres-survol');
    await page.mouse.move(5, 5); await sleep(400);
    check('Hors survol : le détail se cache', !(await det('f:sf-09')).vis);
    await page.hover('#right-body .pd-l[data-pd-k="f:sf-05"]'); await page.click('#right-body .pd-l[data-pd-k="f:sf-05"] .pd-i'); await page.mouse.move(5, 5); await sleep(300);
    const d2 = await det('f:sf-05');
    check('Clic sur « i » : le détail reste ouvert (fichier modifié, modèle)', d2.vis && /web\/bourse\.js/.test(d2.txt) && /sonnet/.test(d2.txt), JSON.stringify(d2));
    await page.keyboard.press('Escape'); await sleep(200);
    check('Échap referme le détail', !(await det('f:sf-05')).vis);

    // ---------- À toi : cartes d'action inchangées ----------
    const atoi = await page.$eval('#right-body [data-pd-sec="attention"]', s => ({ n: s.querySelector('.pd-n')?.textContent, accord: !!s.querySelector('[data-dq-rep="999:oui"]') && !!s.querySelector('[data-dq-rep="999:non"]'), rep: !!s.querySelector('.aq-rep') && !!s.querySelector('[data-att$=":repondre"]') }));
    check('T’attend : accord (Valider / Refuser) et question (zone Répondre) en un clic, compteur', atoi.accord && atoi.rep && Number(atoi.n) >= 2, JSON.stringify(atoi));
    await page.fill('#right-body .aq-rep', 'Section « À toi »');
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(16000); // un rafraîchissement « en cours » passe (15 s)
    check('Ce qu’on tape dans « Répondre » survit au rafraîchissement d’« En cours »', (await page.$eval('#right-body .aq-rep', t => t.value)) === 'Section « À toi »');
    await page.fill('#right-body .aq-rep', '');
    await page.click('#right-body [data-dq-rep="999:non"]'); await sleep(600);
    check('Carte d’accord cliquable : « Refuser » envoie la décision', decisions.some(d => d?.decision === 'non'), JSON.stringify(decisions));
    await page.click('#right-body [data-att$=":repondre"]'); await sleep(300);
    check('« Répondre » sans texte : message clair', /Écris ta réponse/.test(await page.evaluate(() => document.querySelector('#toasts')?.innerText || '')));

    // ---------- Bas du panneau ----------
    const bas = await page.$$eval('#right-body .pd-proj', l => l.map(b => ({ txt: b.innerText.replace(/\s+/g, ' ').trim(), h: Math.round(b.getBoundingClientRect().height), title: b.title, pc: b.dataset.pc || '' })));
    check('Panneau « Fils » : plus de sous-projets à droite (01/12, ils restent dans la barre de gauche)', bas.length === 0, JSON.stringify(bas));
    await page.click('#right-body .pd-menu > summary'); await sleep(150);
    const menu = await page.$$eval('#right-body .pd-menu-l button', l => l.map(b => b.innerText));
    check('Menu « ⋯ » : Agents en cours, Architecture, Journal, Déjà traitées, Nouveau sous-projet', ['Agents en cours', 'Architecture', 'Journal du projet', 'Déjà traitées', 'Nouveau sous-projet'].every(x => menu.includes(x)), JSON.stringify(menu));
    await capPanneau('apres-menu');
    await page.click('#right-body .pd-menu-l [data-nav="manager"]'); await sleep(600);
    check('« Agents en cours » ouvre la vue', /#\/agents/.test(page.url()), page.url());
    await page.goto(`${B}/#/p/jacquard/t/${A}`); await sleep(1500);

    // ---------- Ouvrir un sous-fil ----------
    await page.click('#right-body .pd-l[data-pd-k="f:sf-07"] .pd-o'); await sleep(600);
    // 01/12 (L’utilisateur) : un clic sur un sous-fil l'ouvre à droite (panneau « Fils › nom »), le fil parent reste ouvert.
    check('Clic sur un sous-fil : il s’ouvre dans le panneau de droite, le fil parent reste ouvert', !!(await page.$('#sous-fil')) && page.url().includes(`/t/${A}`), page.url());
    await page.evaluate(() => document.querySelector('#sous-fil [data-sf="fermer"]')?.click()); await sleep(300);
    await page.goto(`${B}/#/p/jacquard/t/${A}`); await sleep(1500);
  }
  await page.mouse.move(5, 5); await sleep(500); await page.evaluate(() => document.querySelectorAll('#toasts > *').forEach(t => t.remove()));
  await capPanneau('bureau');

  // ---------- Téléphone (390 px) : tiroir droit, même flux ----------
  await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await page.waitForSelector('#input'); await sleep(2000);
  await page.click('[data-act="toggle-right"]'); await sleep(600);
  if (AVANT) await page.evaluate(() => document.querySelector('[data-rt="dessous"]')?.click());
  await sleep(500);
  await page.screenshot({ path: join(OUT, 'telephone.png') });
  if (!AVANT) {
    const tel = await page.evaluate(() => ({ defil: document.documentElement.scrollWidth <= innerWidth + 1, secs: [...document.querySelectorAll('#right-body [data-pd-sec]')].map(s => s.dataset.pdSec), r: document.querySelector('#right').getBoundingClientRect().width }));
    check('Téléphone : tiroir ouvert, mêmes groupes, pas de défilement horizontal', tel.defil && tel.secs.join() === 'attention,encours,inactifs' && tel.r > 300, JSON.stringify(tel));
    const Lt = (await lignes()).filter(l => l.vis);
    check('Téléphone : une ligne par carte (titre + statut d’une ligne : ≤ 52 px)', Lt.length >= 5 && Lt.every(l => l.h <= 52), JSON.stringify(Lt.filter(l => l.h > 52)));
    await page.click('#right-body .pd-l[data-pd-k="f:sf-16"] .pd-i'); await sleep(300);
    const dt = await page.$eval('#right-body .pd-l[data-pd-k="f:sf-16"] .pd-det', d => ({ cls: d.parentElement.className, ae: document.activeElement?.className, body: document.body.className, vis: getComputedStyle(d).visibility === 'visible', txt: d.innerText, r: d.getBoundingClientRect().right }));
    check('Téléphone : « i » montre le détail de l’échec, dans l’écran', dt.vis && /electron-builder/.test(dt.txt) && dt.r <= 391, JSON.stringify(dt));
    await page.screenshot({ path: join(OUT, 'telephone-detail.png') });
  }

  // ---------- Cas vides ----------
  if (!AVANT) {
    SCENE = 'vide';
    await page.setViewportSize({ width: 1700, height: 1100 });
    const V = (await api('/api/threads', 'POST', { project_id: 'jacquard' })).j.id;
    // La question réelle est close pour que « À toi » soit vide.
    await api(`/api/attente/${q?.toString().replace(/^Q/i, '')}`, 'POST', { action: 'fait' });
    await page.goto(`${B}/#/p/jacquard/t/${V}`); await page.reload(); await page.waitForSelector('#input'); await sleep(2500);
    const sv = await sections();
    const txt = await page.$eval('#right-body', b => b.innerText.trim());
    check('Tout vide : aucune section, une seule ligne discrète', !sv.length && (await page.$$('#right-body .pd-vide')).length === 1 && /Rien en cours, rien ne t’attend/.test(txt), JSON.stringify({ sv, txt }));
    check('Tout vide : pas d’onglet vide, pas de « Rien ne tourne » ni « Aucune activité »', !/Rien ne tourne|Aucune activité|Rien n’attend|EN COURS/.test(txt), txt);
    await capPanneau('apres-vide');
  }
  // sf-07 n'existe que dans l'instantané factice du banc : ouvert à droite (cadre intégré), il répond « fil introuvable ».
  const vraies = erreurs.filter(e => !/fil introuvable/i.test(e));
  check('Aucune erreur JavaScript', !vraies.length, vraies.join(' | '));
} catch (er) { check('Déroulé sans exception', false, er.stack + ' | ' + log.slice(-300)); try { await page?.screenshot({ path: join(OUT, 'zz-erreur.png') }); } catch {} }
finally {
  await br?.close().catch(() => {}); await arreter(); mock.close();
  const ok = res.filter(r => r.ok).length;
  if (!AVANT) writeFileSync(join(OUT, 'resultats-t27-panneau-simple.json'), JSON.stringify({ suite: 'panneau-simple', at: new Date().toISOString(), ok, total: res.length, res }, null, 1));
  console.log(`\n[panneau-simple-ui] ${AVANT ? 'captures (avant)' : `${ok} / ${res.length} réussis`}`);
  process.exit(AVANT || ok === res.length ? 0 : 1);
}
