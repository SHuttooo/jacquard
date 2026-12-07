// Simulation du 01/12 (banc-nuit run-20261201-012814, demande n° 5 : trois recherches en parallèle puis synthèse).
// Rejoue le cas sans modèle ni banc réel :
//   1. garde : un sous-fil chercheur du patron fait une recherche web, puis une 2e, longue (> 120 caractères) → carte,
//      parce que la 1re recherche a « souillé » le fil. Constat reproduit sur le garde en service ; proposition noyau
//      (docs/propositions-noyau-recherche.md) en service depuis le 01/12 : plus de carte, protections gardées.
//   2. pas deux cartes : la même recherche reformulée (« hold » → « holding torque ») après validation passe une fois,
//      sans 2e carte ; reformulée pendant qu'elle attend : pas de 2e carte non plus (route /api/agent/permission).
//   3. trois sous-fils finis → le parent est réveillé une fois, tout de suite (synthèse dans la minute), et la « suite
//      prévue » commune n'est dite qu'une fois.
import { spawn, spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { requetesProches, rechercheDejaDemandee, consommerRechercheProche } from '../server/recherche-proche.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
// Les deux requêtes réelles du sous-fil « Recherche B » (Q100 et Q101 de la simulation).
const Q100 = 'stepper motor vs DC motor efficiency power consumption idle current hold torque Analog Devices or Trinamic application note';
const Q101 = 'stepper motor vs DC motor efficiency power consumption idle current holding torque Analog Devices or Trinamic application note';

mkdirSync(join(ROOT, 'data'), { recursive: true });
const T = mkdtempSync(join(ROOT, 'data', 'essai-cc-recherche-'));
let srv = null;
try {
  // ======================= 1. Garde : recherche web dans un sous-fil chercheur du patron =======================
  const P = join(T, 'projet'), SNAP = join(T, 'snap'), TMP = join(T, 'tmp');
  for (const d of [P, SNAP, TMP, join(T, 'vers')]) mkdirSync(d, { recursive: true });
  const FIL = 'ef6cfa29-369b-4f3a-aeb9-8b5cb0bf1496';
  const BASE = { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'auto', JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: P,
    JACQUARD_PROJET_DIR: P, JACQUARD_TMP_DIR: TMP, TMPDIR: TMP, JACQUARD_VERSIONS: join(T, 'vers'), JACQUARD_SNAP: SNAP, JACQUARD_FIL: FIL, JACQUARD_PROJET: 'jacquard', JACQUARD_LOG: '', JACQUARD_ASKLOG: '' };
  let n = 0;
  const juger = (garde, tool_name, tool_input, env = {}) => {
    const r = spawnSync(process.execPath, [garde], { input: JSON.stringify({ tool_name, tool_input, cwd: P, session_id: 'essai-cc-recherche', tool_use_id: `toolu_rech${++n}` }), env: { PATH: process.env.PATH, HOME: process.env.HOME || tmpdir(), ...BASE, ...env }, encoding: 'utf8', timeout: 60000 });
    let o = {}; try { o = JSON.parse(r.stdout || '{}').hookSpecificOutput || {}; } catch {}
    const d = o.permissionDecision;
    return { classe: r.status !== 0 ? 'erreur' : d === 'deny' ? 'interdit' : d === 'ask' ? 'accord' : 'libre', raison: String(o.permissionDecisionReason || r.stderr || '').slice(0, 300) };
  };
  const souillure = join(SNAP, 'souillure', `${FIL}.json`);
  const souiller = outil => { mkdirSync(join(SNAP, 'souillure'), { recursive: true }); writeFileSync(souillure, JSON.stringify({ at: new Date().toISOString(), outil })); };
  const propre = () => rmSync(souillure, { force: true });

  // Proposition noyau (docs/propositions-noyau-recherche.md) en service depuis l'accord écrit de l’utilisateur du 01/12 : le
  // test juge le garde RÉEL (plus de copie).
  const GARDE = join(ROOT, 'server', 'garde.mjs');
  const src = readFileSync(GARDE, 'utf8');
  const APRES = "else if (souillure && !WEB_PUBLIC.has(souillure.outil) && q.length > 120) no(";
  check('Garde en service : la règle « fil exposé » ne compte plus une marque posée par WebSearch ou WebFetch', src.split(APRES).length === 2);
  const gardePropose = GARDE;

  propre();
  const r1 = juger(GARDE, 'WebSearch', { query: 'LiDAR petit robot mobile' });
  check('1re recherche web du sous-fil : libre (aucune carte)', r1.classe === 'libre', JSON.stringify(r1));
  const marque = existsSync(souillure) ? JSON.parse(readFileSync(souillure, 'utf8')) : null;
  check('… et le garde marque le fil « exposé au contenu externe » par cette recherche même', marque?.outil === 'WebSearch', JSON.stringify(marque));
  const r2 = juger(GARDE, 'WebSearch', { query: Q100 });
  // Constat de la simulation, rejoué : sur le garde en service (avant la proposition), cette 2e recherche demande l'accord.
  check('Garde en service : 2e recherche longue après une recherche web → libre (plus de carte Q100 ni Q101)', r2.classe === 'libre', JSON.stringify(r2));

  // Avec la proposition : une recherche web après une lecture du web ne demande plus rien…
  souiller('WebSearch');
  const p1 = juger(gardePropose, 'WebSearch', { query: Q100 });
  check('Proposition : sous-fil chercheur, 2e recherche longue après une recherche web → pas de carte', p1.classe === 'libre', JSON.stringify(p1));
  souiller('WebFetch');
  const p2 = juger(gardePropose, 'WebSearch', { query: Q101 });
  check('Proposition : recherche longue après la lecture d’une page web → pas de carte', p2.classe === 'libre', JSON.stringify(p2));
  // 03/12 (Q146) : une page publique lue par lire_page, telecharger ou le navigateur compte comme WebFetch.
  for (const o of ['mcp__jacquard__lire_page', 'mcp__jacquard__telecharger', 'mcp__jacquard__navigateur_voir']) {
    souiller(o);
    const pq = juger(gardePropose, 'WebSearch', { query: 'Cherche sur le web : saucisson sec artisanal ou foie gras coffret apéritif à partir de 20 euros, idées cadeaux de Noël livrés avant le 20 décembre en France' });
    check(`Recherche cadeaux longue après ${o.replace('mcp__jacquard__', '')} (page web publique) → pas de carte (Q146)`, pq.classe === 'libre', JSON.stringify(pq));
  }
  // … mais les protections restent : contenu privé lu (mail), requête trop longue, agent hors patron.
  souiller('mcp__jacquard__lire_mail');
  const p3 = juger(gardePropose, 'WebSearch', { query: Q100 });
  check('Proposition : après la lecture d’un mail, une recherche longue demande toujours l’accord', p3.classe === 'accord' && /contenu externe/.test(p3.raison), JSON.stringify(p3));
  const p4 = juger(gardePropose, 'WebSearch', { query: 'x '.repeat(160) });
  check('Proposition : requête de plus de 300 caractères → toujours l’accord', p4.classe === 'accord' && /trop longue/.test(p4.raison), JSON.stringify(p4));
  souiller('mcp__jacquard__lire_mail');
  const p5 = juger(gardePropose, 'WebSearch', { query: Q100 }, { JACQUARD_MODE: '', JACQUARD_PERMISSIONS: '' });
  check('Proposition : agent hors patron, après un mail → toujours refusé', p5.classe === 'interdit', JSON.stringify(p5));
  propre();
  const p6 = juger(gardePropose, 'WebSearch', { query: 'batteries LiPo stockage 3,8 V' });
  check('Proposition : recherche courte dans un fil propre → libre', p6.classe === 'libre', JSON.stringify(p6));

  // ======================= 2. Pas deux cartes pour la même recherche =======================
  check('Requêtes Q100 et Q101 (« hold » / « holding ») : la même recherche', requetesProches(Q100, Q101));
  check('Requête d’un autre sujet : différente', !requetesProches(Q100, 'LiPo battery storage voltage safety charging rules'));
  check('Requête voisine mais autre question : différente', !requetesProches(Q100, 'stepper motor driver TMC2209 datasheet microstepping noise'));
  {
    const db = openDb(join(T, 'u.db'));
    db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
    const ins = (statut, query, th = FIL, cree = new Date().toISOString()) => Number(db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, statut, cree_le) VALUES (?, 'permission', ?, 'Cherche sur le web', ?, ?, ?)`).run(`accord:${Math.random()}`, th, JSON.stringify({ differee: 1, outil: 'natif:WebSearch', input: { query } }), statut, cree).lastInsertRowid);
    const q = ins('validee', Q100);
    const t = rechercheDejaDemandee(db.raw, FIL, Q101);
    check('Q100 validée, l’agent refait « holding torque » : la demande validée est retrouvée', t?.id === q && t.statut === 'validee', JSON.stringify(t));
    check('… consommée une seule fois', consommerRechercheProche(db.raw, q) && !consommerRechercheProche(db.raw, q));
    check('… puis plus retrouvée (pas de 3e passage sans accord)', !rechercheDejaDemandee(db.raw, FIL, Q101));
    ins('validee', Q100, 'autre-fil');
    check('Autre fil : jamais', !rechercheDejaDemandee(db.raw, FIL, Q101));
    ins('validee', Q100, FIL, new Date(Date.now() - 2 * 3600e3).toISOString());
    check('Accord de plus de 30 min : jamais', !rechercheDejaDemandee(db.raw, FIL, Q101));
    db.raw.close?.();
  }

  // Bout à bout par la route /api/agent/permission (serveur d'essai, accords différés, sans modèle).
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-cc-recherche-'));
  const PORT = '7983', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-cc-recherche';
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
  const agent = async (action, body, th) => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: 'jacquard', _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
  const numero = r => Number(String((r.message || '').match(/Q(\d+)/)?.[1] || ''));
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  const cartes = async () => ((await f('/api/demandes')) || []).filter?.(d => d.thread_id === coord.id && /Cherche sur le web/.test(d.titre || '')) || [];
  const a1 = await agent('permission', { tool_name: 'WebSearch', input: { query: Q100 }, tool_use_id: 'toolu_rech_a1' }, coord.id);
  const qa = numero(a1);
  check('Route : 1re demande d’accord de recherche → une carte (Q…)', a1.behavior === 'deny' && qa > 0, JSON.stringify(a1).slice(0, 300));
  const a2 = await agent('permission', { tool_name: 'WebSearch', input: { query: Q101 }, tool_use_id: 'toolu_rech_a2' }, coord.id);
  check('Route : même recherche reformulée pendant qu’elle attend → pas de 2e carte', a2.behavior === 'deny' && /Déjà dans « En attente de toi » \(Q\d+\)/.test(a2.message || '') && (await cartes()).length === 1, JSON.stringify(a2).slice(0, 300));
  const v = await f(`/api/demandes/${qa}`, { method: 'POST', body: { decision: 'oui' } });
  check('Route : l’utilisateur valide → l’agent refera la recherche', v.statut === 'validee', JSON.stringify(v));
  const a3 = await agent('permission', { tool_name: 'WebSearch', input: { query: Q101 }, tool_use_id: 'toolu_rech_a3' }, coord.id);
  const apres = await cartes();
  check('Route : refaite reformulée (« holding torque ») → passe, sans 2e carte', a3.behavior === 'allow' && apres.length === 1, JSON.stringify({ a3, apres: apres.map(d => [d.id, d.statut]) }).slice(0, 400));
  check('Route : la carte validée est consommée (exécutée)', apres[0]?.statut === 'executee', JSON.stringify(apres[0]));
  const a4 = await agent('permission', { tool_name: 'WebSearch', input: { query: Q101 }, tool_use_id: 'toolu_rech_a4' }, coord.id);
  check('Route : une fois seulement (la suivante redemande)', a4.behavior === 'deny' && numero(a4) > qa, JSON.stringify(a4).slice(0, 300));
  srv.kill(); srv = null; await pause(500); try { rmSync(dir, { recursive: true, force: true }); } catch {}

  // ======================= 3. Trois sous-fils finis → synthèse du parent dans la minute =======================
  {
    const db = openDb(join(T, 'o.db'));
    db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
    db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
    const bus = new EventEmitter(); bus.setMaxListeners(50);
    const running = new Map(), tours = new Map();
    const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
    const runner = { bus, running, emit, logActivity: () => {}, stop: () => {},
      runTurn({ thread, text }) {
        running.set(thread.id, true);
        db.addMessage({ thread_id: thread.id, role: 'user', author: 'jacquard', content: text });
        return new Promise(res => tours.set(thread.id, { finir: contenu => { const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu }); running.delete(thread.id); tours.delete(thread.id); emit({ type: 'message', thread_id: thread.id, message: m }); res({ message: m }); } }));
      } };
    const reveils = [];
    // fenetre_relais_s par défaut (25 s) : le parent ne doit PAS attendre la fenêtre quand le dernier fil a répondu.
    const regles = { orchestration: { profondeur_max: 3, fils_simultanes: 3, fenetre_relais_s: 25 } };
    const O = createOrchestration({ db, runner, getRegles: () => regles, notifier: (th, t, c) => reveils.push({ th, t, c, at: Date.now() }) });
    const racine = db.coordinatorThread('jacquard');
    db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Lance trois recherches en parallèle… puis la synthèse en 10 lignes.' });
    const cible = db.getProject('jacquard');
    const fils = ['LiDAR', 'Pas-à-pas contre CC', 'LiPo'].map(titre => O.lancer({ from: 'jacquard', th: racine.id, cible, titre, consigne: `Recherche ${titre}` }));
    check('Trois sous-fils au travail en même temps', fils.every(x => runner.running.has(x.fil)), JSON.stringify(fils));
    tours.get(fils[2].fil).finir('LiPo : 4,20 V par élément, stockage 3,8 V.');
    await pause(50);
    tours.get(fils[0].fil).finir('LiDAR : LD19 ou RPLIDAR C1.');
    await pause(50);
    check('Deux fils sur trois finis : le parent attend encore les autres (regroupement)', reveils.length === 0, JSON.stringify(reveils).slice(0, 200));
    const t3 = Date.now();
    tours.get(fils[1].fil).finir('Moteurs : CC avec réducteur et encodeur pour les roues.');
    await pause(100);
    const r = reveils.filter(x => x.th === racine.id);
    check('Trois fils finis : le parent est réveillé UNE fois, avec les trois comptes rendus', r.length === 1 && /3 fils ont répondu/.test(r[0].t) && /LD19/.test(r[0].t) && /4,20 V/.test(r[0].t) && /réducteur/.test(r[0].t), JSON.stringify(r).slice(0, 300));
    check('… tout de suite après le dernier (bien moins d’une minute, sans attendre la fenêtre de 25 s)', r.length && r[0].at - t3 < 2000, r.length ? `${r[0].at - t3} ms` : 'aucun réveil');
    check('… avec la consigne de faire d’abord la synthèse', /Fais d'abord la suite qui t'incombe \(synthèse/.test(r[0]?.c || ''));
  }
  // La « suite prévue » commune aux trois fils (server/index.mjs, notifierParent) n'est dite qu'une fois.
  {
    const s = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
    const m = s.match(/const suitesUniques = (l => [^\n]+);/);
    const suitesUniques = m ? eval(m[1]) : null;
    const u = suitesUniques ? suitesUniques([{ suite: 'Synthèse globale A+B+C en 10 lignes pour l’utilisateur.' }, { suite: 'Synthèse globale A+B+C en 10 lignes pour l’utilisateur. ' }, { suite: 'Synthèse globale A+B+C en 10 lignes pour l’utilisateur.' }, { suite: null }]) : null;
    check('Suite prévue identique pour trois fils : dite une seule fois', Array.isArray(u) && u.length === 1, JSON.stringify(u));
    check('… et c’est bien elle qu’utilise le relais au parent', /Suite prévue : \$\{suitesUniques\(suites\)\.join/.test(s));
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { srv?.kill(); } catch {} await pause(300); try { rmSync(T, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
