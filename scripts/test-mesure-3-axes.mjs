// Tests de la mesure des 3 axes (server/mesure-3-axes.mjs, scripts/mesure-3-axes.mjs, GET /api/mesure-3-axes) et de
// l'enregistrement du délai avant le premier signe de vie (runs.ttft_ms, started_at = lancement réel). Aucun appel de modèle.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';
import { openDb } from '../server/db.mjs';
import { createFiabilite } from '../server/fiabilite.mjs';
import { mesurer, texte, classerResultat, estLecture, stats } from '../server/mesure-3-axes.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- 1. Fonctions pures ----------
check('stats : médiane et p90', JSON.stringify(stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])) === JSON.stringify({ n: 10, mediane: 6, p90: 9, max: 10 }), JSON.stringify(stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])));
check('stats : vide', stats([]).n === 0 && stats([null]).mediane === null);
check('classer : refus du garde', classerResultat("PreToolUse:Bash hook error: Garde Jacquard : commande hors de la liste blanche") === 'garde');
check('classer : carte d\'accord', classerResultat("Demande Q28 déposée dans « En attente de toi » : « Lance une commande »") === 'accord');
check('classer : permission du CLI', classerResultat("Permission to use Bash has been denied because Claude Code is running in don't ask mode.") === 'permission');
check('classer : vraie erreur', classerResultat("Exit code 1\nModuleNotFoundError: No module named 'numpy'") === 'erreur');
for (const c of ['ls -la donnees', 'git log --oneline -5', 'ls /usr/bin/python3* 2>/dev/null', 'python3 -c "import numpy, matplotlib; print(\'ok\')"', 'cat a.txt | head -20', 'find . -name "*.m"'])
  check(`lecture pure : ${c}`, estLecture('Bash', { command: c }));
for (const c of ['rm -rf x', 'echo a > b.txt', 'git commit -m x', 'pip install numpy', 'cp a b', 'mkdir -p x'])
  check(`pas une lecture : ${c}`, !estLecture('Bash', { command: c }));
check('lecture pure : outil Read', estLecture('Read', {}));

// ---------- 2. Mesure sur une base d'essai ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-mesure3-'));
const db = openDb(join(dir, 'jacquard.db'));
createFiabilite({ db });
const R = db.raw;
R.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT, titre TEXT, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', reponse TEXT, repondu_le TEXT, par_appareil TEXT, cree_le TEXT NOT NULL, vivante INTEGER)`);
const t = iso => new Date(Date.parse('2026-11-27T10:00:00Z') + iso * 1000).toISOString();
const th = db.createThread({ project_id: 'jacquard', title: 'Fil A' });
const enfant = db.createThread({ project_id: 'jacquard', title: 'Fil enfant' });
R.prepare(`UPDATE threads SET parent_thread_id = ?, created_at = ? WHERE id = ?`).run(th.id, t(0), enfant.id);
R.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES ('u-e', ?, 'assistant', 'claude', 'rendu', ?)`).run(enfant.id, t(42));
// Deux runs : session neuve (socle 30 k) puis reprise (socle 40 k) ; un run en échec ; enregistrement par addRun (chrono).
db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', model: 'opus', input_tokens: 30000, cache_tokens: 20000, output_tokens: 100, session_id: 's1', started_at: t(1), fini_at: t(20), ttft_ms: 4000, premier_evt: 'thinking', appels: [{ rang: 1, modele: 'opus', neufs: 10000, cache_lu: 20000, cache_ecrit: 0, sortie: 100, at: t(5) }] });
db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', model: 'opus', input_tokens: 40000, cache_tokens: 38000, output_tokens: 100, session_id: 's1', started_at: t(100), fini_at: t(110), ttft_ms: 2000, premier_evt: 'text', appels: [{ rang: 1, modele: 'opus', neufs: 2000, cache_lu: 38000, cache_ecrit: 0, sortie: 100, at: t(104) }] });
db.addRun({ thread_id: th.id, project_id: 'jacquard', kind: 'chat', provider: 'claude', model: 'opus', ok: false, erreur: 'error_during_execution', started_at: t(200) });
const r1 = R.prepare(`SELECT started_at, ttft_ms, premier_evt, fini_at FROM runs ORDER BY id LIMIT 1`).get();
check('runs : started_at = lancement réel, ttft et fin enregistrés', r1.started_at === t(1) && r1.ttft_ms === 4000 && r1.premier_evt === 'thinking' && r1.fini_at === t(20), JSON.stringify(r1));
// Tours, compaction, outils (garde, carte d'accord, vraie erreur), accords pour une lecture.
for (const [d, f, k, e] of [[0, 30, 'chat', 'fini'], [100, 112, 'chat', 'fini'], [200, 201, 'chat', 'echec']]) R.prepare(`INSERT INTO tours(thread_id, kind, etat, instance, reprises, started_at, ended_at) VALUES (?, ?, ?, 'x', 0, ?, ?)`).run(th.id, k, e, t(d), t(f));
R.prepare(`INSERT INTO compactions(thread_id, de_message, a_message, resume, declencheur, tokens_avant, cree_le) VALUES (?, 1, 2, 'r', 'auto', 92000, ?)`).run(th.id, t(31));
const outils = [{ name: 'Bash', error: true, result: 'Garde Jacquard : commande hors de la liste blanche' }, { name: 'Bash', error: true, result: 'Demande Q24 déposée dans « En attente de toi »' }, { name: 'Bash', error: true, result: "ModuleNotFoundError: No module named 'numpy'" }, { name: 'Bash' }, { name: 'Read' }];
R.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES ('u-a', ?, 'assistant', 'claude', 'x', ?, ?)`).run(th.id, JSON.stringify({ tools: outils }), t(30));
R.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, statut, cree_le) VALUES ('a1', 'permission', ?, 'Inspecter le dossier', ?, 'ouverte', ?)`).run(th.id, JSON.stringify({ differee: 1, outil: 'natif:Bash', input: { command: 'ls -la Etudes && git log --oneline -3' } }), t(40));
R.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, statut, cree_le) VALUES ('a2', 'permission', ?, 'Copier', ?, 'ouverte', ?)`).run(th.id, JSON.stringify({ differee: 1, outil: 'natif:Bash', input: { command: 'cp a b' } }), t(41));

const m = mesurer(R, { depuis: t(-10) });
check('contexte : socle du 1er appel (30 k et 40 k, n = 2)', m.contexte.socle_1er_appel.n === 2 && m.contexte.socle_1er_appel.max === 40000 && m.contexte.socle_par_type.chat?.n === 2, JSON.stringify(m.contexte.socle_1er_appel));
check('contexte : 1 session neuve, 1 reprise', m.contexte.sessions.neuves === 1 && m.contexte.sessions.reprises === 1, JSON.stringify(m.contexte.sessions));
check('contexte : résumés par tour et tokens avant', m.contexte.compactions.nb === 1 && m.contexte.compactions.par_tour === 0.33 && m.contexte.compactions.tokens_avant.mediane === 92000, JSON.stringify(m.contexte.compactions));
check('contexte : part relue du cache', m.contexte.cache.part_relue_pct === 82.9, JSON.stringify(m.contexte.cache));
const bash = m.fiabilite.outils.par_outil.find(o => o.outil === 'Bash');
check('fiabilité : refus du garde, carte d\'accord et vraie erreur séparés', bash?.garde === 1 && bash?.accord === 1 && bash?.erreur === 1 && bash?.appels === 4, JSON.stringify(bash));
check('fiabilité : tours en échec', m.fiabilite.tours.par_etat.echec === 1 && m.fiabilite.tours.taux_echec_pct === 33.3, JSON.stringify(m.fiabilite.tours));
check('fiabilité : accords ouverts pour de simples lectures', m.fiabilite.accords.pour_lectures === 1 && m.fiabilite.accords.pour_lectures_ouverts === 1 && m.fiabilite.accords.ouverts === 2, JSON.stringify(m.fiabilite.accords));
check('vitesse : délai avant le premier signe de vie', m.vitesse.ttft_s.tous.n === 2 && m.vitesse.ttft_s.tous.mediane === 4, JSON.stringify(m.vitesse.ttft_s));
check('vitesse : durée des tours', m.vitesse.duree_tour_s.tous.n === 3 && m.vitesse.duree_tour_s.par_type.chat.max === 30, JSON.stringify(m.vitesse.duree_tour_s));
check('vitesse : délégation (lancer_fil → 1re réponse)', m.vitesse.delegation_s.n === 1 && m.vitesse.delegation_s.mediane === 42, JSON.stringify(m.vitesse.delegation_s));
check('filtre --fil : un fil inconnu ne compte rien', mesurer(R, { depuis: t(-10), fil: 'inconnu' }).fiabilite.outils.total.appels === 0);
const txt = texte(m);
check('rapport texte en français (3 sections)', /CONTEXTE/.test(txt) && /FIABILITÉ/.test(txt) && /VITESSE/.test(txt) && /cartes d'accord 1/.test(txt), txt.slice(0, 300));
// Base ancienne sans colonne ttft_ms : pas d'erreur.
{
  const vieille = new DatabaseSync(':memory:');
  vieille.exec(`CREATE TABLE runs (id INTEGER PRIMARY KEY, kind TEXT, provider TEXT, started_at TEXT, ok INTEGER)`);
  let e = null; try { texte(mesurer(vieille, {})); } catch (x) { e = x; }
  check('base ancienne (tables ou colonnes absentes) : pas d\'erreur', !e, e?.message);
}
R.close?.();

// ---------- 3. Script et route ----------
const sortie = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts', 'mesure-3-axes.mjs'), join(dir, 'jacquard.db'), '--depuis', t(-10), '--json'], { encoding: 'utf8' });
let js = null; try { js = JSON.parse(sortie.stdout); } catch {}
check('script --json : même JSON', js?.fiabilite?.outils?.total?.garde === 1, sortie.stderr || sortie.stdout.slice(0, 200));
const st = spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'scripts', 'mesure-3-axes.mjs'), join(dir, 'jacquard.db'), '--depuis', '2026-11-27'], { encoding: 'utf8' });
check('script : rapport texte, date courte acceptée', /VITESSE/.test(st.stdout) && /2026-11-27T00:00:00/.test(st.stdout), st.stderr || st.stdout.slice(0, 200));

const dir2 = mkdtempSync(join(tmpdir(), 'jacquard-mesure3-srv-'));
const PORT = '7783', B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir2, JACQUARD_PORT: PORT }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
try {
  await attendreServeur(B + '/healthz');
  const sans = await f('/api/mesure-3-axes');
  check('route : connexion exigée', sans.status === 401 || sans.status === 403, String(sans.status));
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const r = await f('/api/mesure-3-axes?depuis=2026-11-26');
  check('route : JSON des 3 axes', r.status === 200 && r.j.contexte && r.j.fiabilite && r.j.vitesse && r.j.depuis === '2026-11-26T00:00:00.000Z', JSON.stringify(r).slice(0, 300));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  for (const d of [dir, dir2]) try { rmSync(d, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
