// Fin de tour fiable (lot 1, 29/11) — sans aucun appel réel (faux fournisseurs, base et dépôts git temporaires) :
//  1. fonctions pures : réglages, avis 80 %, progrès mesurable, bilan, commandes de tests sûres, avis croisé ;
//  2. fils de code : tests relancés par Jacquard, rouge → relance avec la sortie (jusqu'au vert, 5 au plus), avis d'un AUTRE
//     modèle que celui qui a codé, arrêt après 3 suites sans progrès, statut honnête « pas fini » ;
//  3. bilan explicite : tour de travail sans bilan → UNE demande de bilan dans un tour SANS outils ; conversation simple
//     inchangée ;
//  4. délai : avis à 80 % donné à l'agent en cours de travail, reprises sans progrès → bilan SANS outils.
// Usage : node --no-warnings scripts/test-fin-fiable.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const attendre = async (cond, s = 20) => { for (let i = 0; i < s * 20; i++) { const v = cond(); if (v) return v; await pause(50); } return cond(); };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-fin-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const F = await imp('fin-fiable.mjs');
const { statutFinTour } = await imp('statut-tour.mjs');
const { BADGE_OK, BADGE_KO } = await imp('preuve.mjs');
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const YAML = (await import(pathToFileURL(join(ROOT, '..', '..', 'node_modules', 'yaml', 'dist', 'index.js')).href).catch(() => import('yaml'))).default;

try {
  // ======================= 1. Fonctions pures =======================
  const R = F.reglagesFin({});
  check('Réglages par défaut : avis 80 %, 3 sans progrès, 5 relances tests, bilan explicite', R.actif && R.avis_pct === 80 && R.sans_progres_max === 3 && R.code.relances_max === 5 && R.bilan_explicite && R.code.actif);
  check('Avis 80 % : « il te reste ~4 min », terminer ou faire le point, bilan', /il te reste ~4 min/.test(F.texteAvis(240e3)) && /fais le point/.test(F.texteAvis(240e3)) && /Statut : TERMINÉ ou PAS FINI/.test(F.texteAvis(240e3)), F.texteAvis(240e3));
  check('Avis 80 % : délai court en secondes', /~30 s/.test(F.texteAvis(30e3)), F.texteAvis(30e3));

  const Wr = { name: 'Write', input: { file_path: 'a.txt' } }, Rd = { name: 'Read', input: { file_path: 'a.txt' } };
  const Ts = { name: 'Bash', input: { command: 'node --no-warnings scripts/test-a.mjs' } }, Cm = { name: 'Bash', input: { command: 'git commit -m x' } };
  check('Outil utile : écriture, tests, commit (réussis) ; pas une lecture ni un outil en erreur', F.outilUtile(Wr) && F.outilUtile(Ts) && F.outilUtile(Cm) && !F.outilUtile(Rd) && !F.outilUtile({ ...Wr, error: true }) && F.outilUtile({ name: 'mcp__jacquard-fichiers__ecrire_fichier', input: {} }));
  check('Outil à effet : écriture ou commande ; pas une lecture ni « git status »', F.outilAEffet(Wr) && F.outilAEffet({ name: 'Bash', input: { command: 'npm install' } }) && !F.outilAEffet(Rd) && !F.outilAEffet({ name: 'Bash', input: { command: 'git status' } }));
  check('Action seulement déposée comme demande d’accord (Q…) : ni effet ni progrès, pas de bilan demandé', !F.outilAEffet({ name: 'ecrire_fichier', input: {}, result: 'Demande Q13 déposée dans « En attente de toi » : « Remplacer notes.md »' }) && !F.outilUtile({ name: 'Write', input: {}, result: 'Demande Q2 déposée dans « En attente de toi »' }) && F.outilAEffet({ name: 'ecrire_fichier', input: {}, result: 'écrit' }));

  // Progrès mesuré dans un vrai dépôt git
  const depot = join(tmp, 'depot'); mkdirSync(depot);
  const envGit = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const g = (...a) => execFileSync('git', a, { cwd: depot, env: envGit, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let gitOk = true;
  try { g('init', '-q', '-b', 'master'); writeFileSync(join(depot, 'a.txt'), '1'); g('add', '.'); g('commit', '-q', '-m', 'premier'); } catch { gitOk = false; }
  if (gitOk) {
    const e0 = F.empreinteGit(depot);
    check('Rien de fait (lecture seule) → pas de progrès', !F.progresMesurable({ avant: e0, apres: F.empreinteGit(depot), outils: [Rd] }).progres);
    writeFileSync(join(depot, 'a.txt'), '2');
    const e1 = F.empreinteGit(depot);
    check('Fichier modifié → progrès « fichiers modifiés »', F.progresMesurable({ avant: e0, apres: e1, outils: [] }).raisons.includes('fichiers modifiés'));
    writeFileSync(join(depot, 'a.txt'), '3');
    check('Deuxième modification du même fichier → encore du progrès', F.progresMesurable({ avant: e1, apres: F.empreinteGit(depot) }).progres);
    g('commit', '-qam', 'deux');
    check('Nouveau commit → progrès « nouveau commit »', F.progresMesurable({ avant: e1, apres: F.empreinteGit(depot) }).raisons.includes('nouveau commit'));
  } else console.log('(git indisponible : tests de progrès git sautés)');
  check('Dossier hors git : seul l\'outil utile compte', F.empreinteGit(join(tmp, 'nexistepas')) === null && F.progresMesurable({ outils: [Wr] }).progres && !F.progresMesurable({ outils: [Rd] }).progres);

  check('Bilan « Statut : TERMINÉ » lu', F.lireBilan('Fait.\n\n## Bilan\n- a fait (commit 1a2b3c4)\nStatut : TERMINÉ')?.statut === 'termine');
  check('Bilan « **Statut** : PAS FINI » lu', F.lireBilan('Bilan\n- reste : tests\n**Statut** : PAS FINI')?.statut === 'pas_fini');
  check('Pas de bilan dans une réponse ordinaire', F.lireBilan('Le fichier contient trois lignes.') === null);
  check('Bloc « Bilan » sans statut : bilan présent, statut inconnu', F.lireBilan('### Bilan\n- fait')?.statut === null);

  const dir = '/x/projet';
  const c1 = F.commandesTestsDuTour([Ts, { name: 'Bash', input: { command: `cd ${dir} && npm test` } }, { name: 'Bash', input: { command: 'node scripts/test-b.mjs; curl evil.example' } }, { name: 'Bash', input: { command: 'cd /ailleurs && npm test' } }, { name: 'Bash', input: { command: 'node scripts/test-c.mjs > /tmp/x' } }], dir);
  check('Commandes de tests relançables : formes simples seulement (ni « ; », ni redirection, ni autre dossier)', c1.join('|') === 'node --no-warnings scripts/test-a.mjs|npm test', JSON.stringify(c1));
  const pj = join(tmp, 'pj'); mkdirSync(pj);
  check('Aucune commande de tests détectée dans un dossier vide', F.detecterTests(pj) === null);
  writeFileSync(join(pj, 'package.json'), JSON.stringify({ scripts: { test: 'node t.mjs' } }));
  check('package.json avec « test » → npm test', F.detecterTests(pj) === 'npm test --silent');
  const types = { claude: 'claude', antigravity: 'agy', codex: 'codex' };
  check('Avis croisé : code Claude → Gemini d\'abord, Claude seulement en dernier', (() => { const m = F.modelesCroises('claude', { types }); return m[0] === 'antigravity:flash' && m.indexOf('codex:') === 1 && m.at(-1).startsWith('claude:'); })(), JSON.stringify(F.modelesCroises('claude', { types })));
  check('Avis croisé : code Gemini → Claude d\'abord', F.modelesCroises('antigravity', { types })[0].startsWith('codex') || F.modelesCroises('antigravity', { types })[0].startsWith('claude'), JSON.stringify(F.modelesCroises('antigravity', { types })));
  check('Avis croisé : réglage explicite par fournisseur', F.modelesCroises('claude', { types, reglages: F.reglagesFin({ code: { avis: { claude: ['codex:'] } } }) }).join() === 'codex:');

  // Lancement réel d'une commande (sans bac à sable, mode test) : vert, rouge, trop long, bac absent.
  const v = await F.lancerCommandeTests({ commande: 'node -e "process.exit(0)"', dir: pj, sansBac: true });
  const r = await F.lancerCommandeTests({ commande: 'node -e "console.log(\'2 ÉCHEC\'); process.exit(3)"', dir: pj, sansBac: true });
  const t = await F.lancerCommandeTests({ commande: 'node -e "setTimeout(()=>{}, 20000)"', dir: pj, sansBac: true, delai_s: 1 });
  check('Commande de tests : vert (code 0) / rouge (code 3, sortie gardée)', v.vert === true && r.vert === false && r.code === 3 && /2 ÉCHEC/.test(r.sortie), JSON.stringify({ v, r }));
  check('Tests trop longs : « indisponible », jamais « rouge »', !!t.indisponible && /trop longs/.test(t.indisponible), JSON.stringify(t));
  const cachePrecedent = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const cacheChromium = join(tmp, 'cache-playwright');
  process.env.PLAYWRIGHT_BROWSERS_PATH = cacheChromium;
  try {
    const r = await F.lancerCommandeTests({ commande: 'printenv PLAYWRIGHT_BROWSERS_PATH', dir: pj, sansBac: true });
    check('Le lanceur transmet le cache Playwright configuré', r.vert && r.sortie.trim() === cacheChromium, JSON.stringify(r));
  } finally {
    if (cachePrecedent === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = cachePrecedent;
  }
  const sb = await F.lancerCommandeTests({ commande: 'npm test', dir: pj, sandbox: null });
  check('Sans bac à sable : tests non relancés (indisponible), par prudence', !!sb.indisponible, JSON.stringify(sb));
  const ctl = await F.controleTests({ outils: [], dir: pj, executer: async ({ commande }) => ({ commande, code: 1, sortie: 'x', vert: false }) });
  check('Contrôle : commande détectée quand l\'agent n\'en a lancé aucune ; rouge repéré', ctl.rouge?.commande === 'npm test --silent' && ctl.vert === false);
  check('Contrôle : pas de détection pour un chantier (suite complète trop longue)', (await F.controleTests({ outils: [], dir: pj, detecter: false, executer: async () => ({ vert: true }) })).aucun === true);

  check('Statut « pas fini » (bilan ou tests rouges) : jamais « Terminé »', (() => { const s = statutFinTour({ content: 'x\n> ⚠ Non vérifié par Jacquard : tests rouges. ⏸ Travail pas fini', meta: { fin: { statut: 'pas_fini' } } }); return s.statut === 'pas_fini' && s.titre === 'Pas fini' && s.prefixe === '⏸ Pas fini' && /Travail pas fini/.test(s.ligne); })());
  check('Suite automatique lancée par le contrôle de fin → rien à annoncer', statutFinTour({ content: 'x', meta: { fin: { suite: true } } }).suite === true && statutFinTour({ content: 'x', meta: {} }).statut === 'termine');

  // ======================= 2. Moteur réel + faux fournisseurs =======================
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'f.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const st = { verifPar: [], verifTextes: [], tests: [], outilsVus: [], avis: [], agent: 0 };
  let mode = 'A';
  let vertApres = 2; // A : rouge, rouge, puis vert
  const verifieur = id => async function* ({ systemPrompt = '', history = [] }) {
    const tout = history.map(h => h.content).join('\n');
    st.verifPar.push(id); st.verifTextes.push(tout);
    yield { type: 'text', text: /→ VERT/.test(tout) ? 'VÉRIFIÉ\nManque : rien' : 'NON VÉRIFIÉ\nManque : tests non relancés' };
    yield { type: 'done', usage: {} };
  };
  // « claude » : code (faux Claude). Il écrit un fichier et lance un test ; ses réponses finissent par un bilan.
  const claude = {
    id: 'claude', nom: 'Faux Claude', type: 'faux-claude', supportsHistory: true, modele_defaut: 'm', status: async () => ({ ok: true }),
    async *chat(o) {
      if (/Tu contrôles une annonce/.test(o.systemPrompt || '')) { yield* verifieur('claude')(o); return; }
      st.agent++;
      const dernier = String(o.history?.at(-1)?.content || '');
      st.outilsVus.push({ mode, tools: o.agent?.tools, mcp: !!o.agent?.mcpConfig, dernier: dernier.slice(0, 200) });
      if (mode === 'D') {
        if (/^\(Bilan de fin/.test(dernier) || /Bilan de fin/.test(dernier)) { yield { type: 'text', text: 'Bilan : fichier écrit (a.txt). Reste : tests.\nStatut : PAS FINI' }; yield { type: 'done', usage: {} }; return; }
        if (/QUESTION/.test(dernier)) { yield { type: 'text', text: 'Le fichier contient trois lignes.' }; yield { type: 'done', usage: {} }; return; }
        yield { type: 'tool', id: `w${st.agent}`, name: 'Write', input: { file_path: 'a.txt' } }; yield { type: 'tool_result', id: `w${st.agent}`, text: 'ok' };
        yield { type: 'text', text: 'Fichier a.txt écrit avec le contenu demandé.' }; yield { type: 'done', usage: {} }; return;
      }
      if (mode === 'C') { yield { type: 'text', text: "J'ai corrigé le bug, c'est fait.\n\nBilan : correctif.\nStatut : TERMINÉ" }; yield { type: 'done', usage: {} }; return; }
      yield { type: 'tool', id: `w${st.agent}`, name: 'Write', input: { file_path: 'b.mjs' } }; yield { type: 'tool_result', id: `w${st.agent}`, text: 'ok' };
      yield { type: 'tool', id: `t${st.agent}`, name: 'Bash', input: { command: 'node --no-warnings scripts/test-a.mjs' } }; yield { type: 'tool_result', id: `t${st.agent}`, text: '1 ÉCHEC' };
      yield { type: 'text', text: "J'ai corrigé le bug et lancé les tests.\n\n## Bilan\n- correctif écrit\nStatut : TERMINÉ" }; yield { type: 'done', usage: {} };
    },
  };
  const antigravity = { id: 'antigravity', nom: 'Faux Gemini', type: 'faux-agy', supportsHistory: true, modele_defaut: 'flash', status: async () => ({ ok: true }), chat: verifieur('antigravity') };
  const prov = { claude, antigravity };
  let reglages = { preuve: { modeles: ['claude:haiku'] }, fin: {} };
  const executerTests = async ({ commande, dir }) => {
    st.tests.push({ commande, dir, mode });
    const n = st.tests.filter(x => x.mode === mode).length;
    if (mode === 'A' && n > vertApres) return { commande, code: 0, sortie: '12 OK, 0 ÉCHEC', vert: true, duree_ms: 10 };
    return { commande, code: 1, sortie: `…\nÉCHEC test ${n}\n1 ÉCHEC`, vert: false, duree_ms: 10 };
  };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov }), root: ROOT, token: 'x', port: 1, reglages: () => reglages, executerTests });
  const meta = m => { try { return JSON.parse(m.meta || '{}'); } catch { return {}; } };
  const projCode = db.createProject({ name: 'Code essai', kind: 'code', niveau: 'edition' });
  const assist = tid => db.listMessages(tid).filter(m => m.role === 'assistant');
  const fini = (tid, n) => attendre(() => assist(tid).length >= n && !runner.running.has(tid), 30);

  // --- A : tests rouges, rouges, puis verts → 2 relances avec la sortie, puis avis d'un AUTRE modèle (Gemini) ---
  mode = 'A';
  const fa = db.createThread({ project_id: projCode.id, title: 'A' });
  await runner.runTurn({ thread: db.getThread(fa.id), sel: 'claude:m', author: 'proprio', text: 'Corrige le bug et teste.' });
  await fini(fa.id, 3); await pause(2500);
  const ma = db.listMessages(fa.id), ra = assist(fa.id);
  const relA = ma.filter(m => m.role === 'user' && m.author === 'jacquard' && m.content.startsWith(F.MARQUEUR_TESTS));
  check('A : tests relancés par Jacquard avec la commande lancée par l\'agent, dans le dossier du fil', st.tests[0]?.commande === 'node --no-warnings scripts/test-a.mjs' && st.tests[0]?.dir === contexte.dossierTravail(projCode.id), JSON.stringify(st.tests[0]));
  check('A : 2 relances « Tests rouges » avec la sortie des tests, numérotées 1/5 et 2/5', relA.length === 2 && /relance 1\/5/.test(relA[0].content) && /relance 2\/5/.test(relA[1].content) && /ÉCHEC test 1/.test(relA[0].content), JSON.stringify(ma.map(m => [m.role, m.content.slice(0, 70)])));
  check('A : badge « Non vérifié : tests rouges » sous les réponses rouges, relance annoncée', ra[0]?.content.includes(BADGE_KO) && /tests rouges/.test(ra[0].content) && /\(1\/5\)/.test(ra[0].content) && meta(ra[0]).preuve?.tests?.relance === 1 && meta(ra[0]).fin?.suite === true, ra[0]?.content);
  check('A : tests rouges → AUCUN appel de modèle pour l\'avis (inutile)', st.verifPar.length === 1, JSON.stringify(st.verifPar));
  check('A : vert à la 3e réponse → avis d\'un AUTRE modèle (Gemini, pas Claude qui a codé) → ✓ Vérifié', ra.length === 3 && ra[2].content.includes(BADGE_OK) && st.verifPar[0] === 'antigravity' && meta(ra[2]).preuve?.croise === true && meta(ra[2]).fin?.tests === 'vert', JSON.stringify({ c: ra[2]?.content, v: st.verifPar }));
  check('A : le contrôleur reçoit le contrôle automatique (VERT) en premier dans les preuves', /Contrôle automatique de Jacquard[\s\S]*→ VERT[\s\S]*Pendant ce tour/.test(st.verifTextes[0] || ''), (st.verifTextes[0] || '').slice(0, 800));
  check('A : statut final « Terminé »', statutFinTour(ra[2]).statut === 'termine');

  // --- B : toujours rouge → 5 relances puis statut honnête « pas fini » ---
  mode = 'B';
  const fb = db.createThread({ project_id: projCode.id, title: 'B' });
  await runner.runTurn({ thread: db.getThread(fb.id), sel: 'claude:m', author: 'proprio', text: 'Corrige tout.' });
  await fini(fb.id, 6); await pause(2500);
  const rb = assist(fb.id), relB = db.listMessages(fb.id).filter(m => m.author === 'jacquard' && m.content.startsWith(F.MARQUEUR_TESTS));
  check('B : 5 relances au plus (6 réponses de l\'agent), puis plus rien', relB.length === 5 && rb.length === 6 && /DERNIÈRE relance/.test(relB[4].content), JSON.stringify({ rel: relB.length, rep: rb.length }));
  check('B : dernière réponse : « tests toujours rouges après 5 relances » — pas fini', /Travail pas fini : tests toujours rouges après 5 relance/.test(rb.at(-1)?.content || '') && meta(rb.at(-1)).fin?.statut === 'pas_fini' && statutFinTour(rb.at(-1)).statut === 'pas_fini', rb.at(-1)?.content);

  // --- C : annonce sans rien faire, tests rouges → arrêt après 3 suites SANS progrès (avant les 5 relances) ---
  mode = 'C';
  reglages = { preuve: { modeles: ['claude:haiku'] }, fin: { code: { commande_tests: 'npm test' } } };
  const fc = db.createThread({ project_id: projCode.id, title: 'C' });
  await runner.runTurn({ thread: db.getThread(fc.id), sel: 'claude:m', author: 'proprio', text: 'Corrige le bug.' });
  await fini(fc.id, 4); await pause(2500);
  const rc = assist(fc.id), relC = db.listMessages(fc.id).filter(m => m.author === 'jacquard' && m.content.startsWith(F.MARQUEUR_TESTS));
  check('C : commande imposée par le réglage (fin.code.commande_tests)', st.tests.filter(x => x.mode === 'C').every(x => x.commande === 'npm test'));
  check('C : 3 relances sans progrès (ni commit, ni fichier, ni outil utile), puis arrêt au lieu de boucler', relC.length === 3 && rc.length === 4 && /3 suites automatiques d'affilée sans progrès/.test(rc.at(-1)?.content || '') && meta(rc.at(-1)).fin?.sans_progres === 3, JSON.stringify({ rel: relC.length, rep: rc.length, der: rc.at(-1)?.content }));
  check('C : statut honnête « pas fini »', statutFinTour(rc.at(-1)).statut === 'pas_fini');
  reglages = { preuve: { modeles: ['claude:haiku'] }, fin: {} };

  // --- D : bilan explicite (projet ordinaire) ---
  mode = 'D';
  const projG = db.createProject({ name: 'Ordinaire', niveau: 'edition' });
  const fd = db.createThread({ project_id: projG.id, title: 'D' });
  const nAvant = st.outilsVus.length;
  await runner.runTurn({ thread: db.getThread(fd.id), sel: 'claude:m', author: 'proprio', text: 'Écris a.txt.' });
  await fini(fd.id, 2); await pause(2500);
  const rd = assist(fd.id), md = db.listMessages(fd.id);
  const demandes = md.filter(m => m.author === 'jacquard' && m.content.startsWith(F.MARQUEUR_BILAN_FIN));
  const vuBilan = st.outilsVus.slice(nAvant).find(x => /Bilan de fin/.test(x.dernier));
  check('D : tour de travail sans bilan → UNE demande de bilan', demandes.length === 1 && rd.length === 2, JSON.stringify(md.map(m => [m.role, m.content.slice(0, 60)])));
  check('D : la demande de bilan part dans un tour SANS outils (liste d\'outils vide, pas de MCP)', vuBilan && Array.isArray(vuBilan.tools) && vuBilan.tools.length === 0 && !vuBilan.mcp, JSON.stringify(vuBilan));
  check('D : 1re réponse marquée « suite » (pas de « Terminé » annoncé), bilan « PAS FINI » → statut pas fini', meta(rd[0]).fin?.bilan_demande === true && statutFinTour(rd[0]).suite && meta(rd[1]).fin?.statut === 'pas_fini' && statutFinTour(rd[1]).statut === 'pas_fini' && meta(rd[1]).fin?.sans_outils === true, JSON.stringify([meta(rd[0]).fin, meta(rd[1]).fin]));
  const fd2 = db.createThread({ project_id: projG.id, title: 'D2' });
  await runner.runTurn({ thread: db.getThread(fd2.id), sel: 'claude:m', author: 'proprio', text: 'QUESTION : combien de lignes ?' });
  await pause(2200);
  check('D : conversation simple (aucun outil) : aucune demande de bilan, aucun contrôle', assist(fd2.id).length === 1 && !db.listMessages(fd2.id).some(m => m.author === 'jacquard') && statutFinTour(assist(fd2.id)[0]).statut === 'termine');

  // --- E : avis à 80 % du délai, donné à l'agent en plein travail (canal des messages en cours de tour) ---
  process.env.JACQUARD_TEST_DELAI_TOUR_MS = '2500';
  const recus = [];
  const lent = {
    id: 'lent', nom: 'Lent', type: 'faux', supportsHistory: true, modele_defaut: 'm', status: async () => ({ ok: true }),
    async *chat({ agent = {}, signal, history = [] }) {
      const dernier = String(history.at(-1)?.content || '');
      recus.push({ tools: agent.tools, dernier: dernier.slice(0, 120) });
      if (/Bilan obligatoire/.test(dernier)) { yield { type: 'text', text: 'Bilan : rien d\'avancé.\nStatut : PAS FINI' }; yield { type: 'done', usage: {} }; return; }
      const inj = agent.injection; const avis = [];
      inj?.brancher({ surNouveau: () => { const l = inj.prendre(); if (l.length) { avis.push(...l); inj.livre(l.map(x => x.id)); } }, retirer: () => false });
      if (/AVIS/.test(dernier)) {
        for (let i = 0; i < 60 && !avis.length; i++) await pause(50);
        st.avis.push(...avis);
        yield { type: 'text', text: `Avis reçu : ${avis.length}. Je m'arrête.` }; yield { type: 'done', usage: {} }; return;
      }
      await new Promise((res, rej) => { if (signal?.aborted) return rej(new Error('interrompu')); signal?.addEventListener('abort', () => rej(new Error('interrompu'))); });
    },
  };
  prov.lent = lent;
  const fe = db.createThread({ project_id: projG.id, title: 'E' });
  await runner.runTurn({ thread: db.getThread(fe.id), sel: 'lent:m', author: 'proprio', text: 'AVIS : long travail.' });
  check('E : à 80 % du délai, l\'agent reçoit « il te reste … : termine ou fais le point »', st.avis.length === 1 && st.avis[0].systeme && /il te reste ~\d+ s/.test(st.avis[0].texte) && /fais le point/.test(st.avis[0].texte), JSON.stringify(st.avis));
  check('E : l\'avis n\'est pas affiché dans le fil (avis automatique, comme le filet)', !db.listMessages(fe.id).some(m => /il te reste/.test(m.content)) && /Avis reçu : 1/.test(assist(fe.id)[0]?.content || ''));

  // --- F : délai, reprises SANS progrès → arrêt à 3 (même si 5 reprises permises), bilan SANS outils ---
  const reglesF = { ...regles, moteur: { ...(regles.moteur || {}), suites_auto_delai: 5 } };
  Object.assign(regles, reglesF);
  const ff = db.createThread({ project_id: projG.id, title: 'F' });
  const nR = recus.length;
  await runner.runTurn({ thread: db.getThread(ff.id), sel: 'lent:m', author: 'proprio', text: 'Travail sans fin.' }).catch(() => {});
  await attendre(() => assist(ff.id).some(m => /Statut : PAS FINI/.test(m.content)) && !runner.running.has(ff.id), 40);
  await pause(500);
  const mf = db.listMessages(ff.id), rf = assist(ff.id);
  const suitesF = mf.filter(m => m.author === 'jacquard' && /^\(Suite automatique/.test(m.content));
  check('F : 3 reprises sans progrès puis arrêt (pas les 5 permises)', suitesF.length === 3 && /3 reprises automatiques d'affilée sans progrès/.test(rf[3]?.content || ''), JSON.stringify(mf.map(m => [m.role, m.content.slice(0, 70)])));
  const bilanF = recus.slice(nR).find(x => /Bilan obligatoire/.test(x.dernier));
  check('F : le tour de bilan est SANS outils (liste vide)', bilanF && Array.isArray(bilanF.tools) && bilanF.tools.length === 0, JSON.stringify(recus.slice(nR)));
  check('F : les tours de travail, eux, gardent leurs outils (non vides ou par défaut)', recus.slice(nR).filter(x => !/Bilan obligatoire/.test(x.dernier)).every(x => !Array.isArray(x.tools) || x.tools.length > 0));
  check('F : bilan écrit → « pas fini » après 3 reprises (compte réel), jamais « Terminé »', /bilan écrit après 3 reprises/.test(rf.at(-1)?.content || '') && statutFinTour(rf.at(-1)).statut !== 'termine', rf.at(-1)?.content);
  delete process.env.JACQUARD_TEST_DELAI_TOUR_MS;

  // --- G : cause de l'arrêt gardée (lot 12 du 06/12, tâche #77) : coupé par le surveillant « fil muet » → interrompu
  // « muet » (le chien de garde relance) ; Échap de l’utilisateur → « arret » (jamais relancé sans lui). ---
  for (const [titre, raison, attendu] of [['G muet', 'muet', 'muet'], ['G Échap', undefined, 'arret']]) {
    const fg = db.createThread({ project_id: projG.id, title: titre });
    const tour = runner.runTurn({ thread: db.getThread(fg.id), sel: 'lent:m', author: 'proprio', text: 'Travail long.' }).catch(() => {});
    await attendre(() => runner.running.has(fg.id), 10); await pause(100);
    runner.stop(fg.id, raison);
    await tour; await attendre(() => !runner.running.has(fg.id), 10);
    const der = assist(fg.id).at(-1); if (der && typeof der.meta === "string") der.meta = JSON.parse(der.meta || "{}");
    check(`G : arrêt ${raison || 'Échap'} → meta.interrompu « ${attendu} »`, der?.meta?.interrompu === attendu && /⏹ Interrompu/.test(der?.content || ''), JSON.stringify(der?.meta?.interrompu));
  }
} catch (e) {
  ko++; console.log('ÉCHEC (exception)', e.stack);
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} ÉCHEC`);
process.exit(ko ? 1 : 0);
