// Retours du 27/11, points 10 à 15 (audit du 29/11/2026, B9). Sans aucun modèle : base et dossiers jetables, vrai runner
// pour les droits donnés à l'agent, instance isolée pour les outils des agents, lecture du code de l'interface.
//  10 : outil deplacer_fil ; projet créé par un agent en Édition (jamais plus que son parent).
//  12 : fil direct sous Jacquard : bac Bash sans la copie next ni /app/.git, dossier de travail à lui.
//  13 : le travail d'un fil direct ne réécrit plus la fiche CONTEXTE.md du projet racine.
//  14 : phrases d'étape séparées (déjà dans next, 24cc257) : vérifié ici sur le flux de Claude.
//  15 : clic sur un projet (signe immédiat, chargements en parallèle, clic récent prioritaire) ; Ctrl+J depuis une fenêtre.
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, delimiter } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import http from 'node:http';
import YAML from 'yaml';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-r1015-'));

// ---------- 12. Droits d'un fil direct sous Jacquard (vrai runner, aucun appel de modèle) ----------
{
  process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
  const { openDb } = await imp('db.mjs');
  const { createContexte } = await imp('contexte.mjs');
  const { createRunner } = await imp('runner.mjs');
  const { createArchive } = await imp('archive.mjs');
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
  if (!db.getProject('jacquard')) db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
  db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => regles });
  const prov = { claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'sonnet', status: async () => ({ ok: true }) } };
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const direct = db.createThread({ project_id: 'jacquard', title: 'TP4 identification' });
  const ag = runner.apercuAgent(db.getThread(direct.id));
  const coord = runner.apercuAgent(db.coordinatorThread('jacquard'));
  const ecrit = a => a.hooksSettings?.sandbox?.filesystem?.allowWrite || [];
  const next = join(ROOT, 'data', 'jacquard-next');
  check('Fil direct : dossier de travail à lui (fils/<id>/), pas le dossier du projet racine', !!ag.cwdFil && ag.cwdFil.endsWith(join('fils', direct.id.slice(0, 8))), ag.cwdFil);
  if (process.platform === 'linux') {
    check('Fil direct : le bac Bash n\'écrit ni dans la copie next ni dans /app/.git', !ecrit(ag).some(p => p === next || p.startsWith(join(ROOT, '.git'))), ecrit(ag).join(' ; '));
    check('Fil direct : le bac Bash écrit dans son propre dossier, pas dans tout le dossier racine (CONTEXTE.md)', ecrit(ag).includes(ag.cwdFil) && !ecrit(ag).includes(contexte.projectDir('jacquard')), ecrit(ag).join(' ; '));
    check('Conversation principale de Jacquard : inchangée (copie next en écriture, pas de dossier de fil)', !coord.cwdFil && ecrit(coord).includes(next), ecrit(coord).join(' ; '));
  } else console.log('(bac Bash : vérifié seulement sous Linux)');
}

// ---------- 14. Phrases d'étape séparées dans le flux de Claude (faux binaire claude) ----------
{
  const { createClaudeCli } = await imp('providers/claude-cli.mjs').catch(() => ({}));
  if (!createClaudeCli) check('claude-cli : module chargé', false);
  else {
    const windows = process.platform === 'win32';
    const script = join(tmp, windows ? 'claude14.cjs' : 'claude14');
    const bin = windows ? join(tmp, 'claude14.cmd') : script;
    const ev = o => JSON.stringify(o);
    const lignes = [
      ev({ type: 'system', subtype: 'init', session_id: 's1', tools: [] }),
      ev({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } }),
      ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Je regarde autrement).' } } }),
      ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'x' } }] } }),
      ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }),
      ev({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text' } } }),
      ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Je lis le fichier.' } } }),
      ev({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: 's1', usage: {} }),
    ];
    writeFileSync(script, `#!${process.execPath}\nprocess.stdin.resume();process.stdin.on('data',()=>{});\nfor (const l of ${JSON.stringify(lignes)}) console.log(l);\nsetTimeout(()=>process.exit(0),50);\n`); chmodSync(script, 0o755);
    if (windows) writeFileSync(bin, `@echo off\r\n"${process.execPath}" "${script}"\r\n`);
    let txt = '';
    try {
      const p = createClaudeCli({ id: 'claude', nom: 'Claude', type: 'claude-cli', commande: bin, modele_defaut: 'sonnet' });
      for await (const e of p.chat({ prompt: 'x', systemPrompt: 's', model: 'sonnet', cwd: tmp, agent: {} })) if (e.type === 'text') txt += e.text;
    } catch (e) { txt += ` [erreur : ${e.message}]`; }
    check('Phrases d\'étape séparées par une ligne vide (plus de « …autrement).Je lis… »)', /autrement\)\.\n\nJe lis le fichier\./.test(txt), JSON.stringify(txt));
  }
}

// ---------- 15. Interface (lecture du code : le navigateur réel est testé à part) ----------
{
  const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
  const iJ = app.indexOf("e.key.toLowerCase() === 'j' && !$('#login')"), iModal = app.indexOf("if (!$('#modal').hidden) { if (e.key === 'Escape'");
  check('Ctrl+J traité AVANT que la fenêtre ouverte n\'avale les touches, et il la ferme', iJ > 0 && iModal > 0 && iJ < iModal && /closeModal\(\{ nav: true \}\)/.test(app.slice(iJ, iJ + 300)));
  check('Clic sur un projet : signe immédiat « Ouverture de … »', /function apercuOuverture/.test(app) && /Ouverture de (?:« )?\$\{nom/.test(app));
  check('Clic sur un projet : projet et fil chargés en même temps (fil du coordinateur mémorisé)', /const pThread = tidVoulu/.test(app) && /S\.projCache/.test(app));
  check('Clic récent prioritaire : une réponse lente d\'un projet quitté est ignorée', /seq !== S\.navSeq/.test(app) && /réponse lente d'un projet quitté/.test(app));
}

// ---------- 10 et 13. Instance isolée : deplacer_fil, projet créé en Édition, fiche du projet racine ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre() };
const dir = join(tmp, 'inst'); mkdirSync(dir);
const HOME = join(tmp, 'home'); mkdirSync(HOME);
const bin = join(tmp, 'bin'); mkdirSync(bin);
writeFileSync(join(bin, 'claude'), '#!/bin/sh\nexit 1\n'); chmodSync(join(bin, 'claude'), 0o755);
const TOKEN = 'jeton-de-test-' + 'x'.repeat(24);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, PATH: bin + delimiter + process.env.PATH, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0' }, stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
const B = `http://127.0.0.1:${P.srv}`;
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const agent = async (action, body, from, th) => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: from, _thread: th }) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coordJ = (await f('/api/projects/jacquard')).coordinateur;
  // 10 b : projet créé par Jacquard (agent) → Édition ; sous un projet en Lecture → reste Lecture.
  const c1 = await agent('creer_projet', { nom: 'Cours robotique test', but: 'préparer le cours' }, 'jacquard', coordJ?.id);
  const p1 = (await f(`/api/projects/${c1.id}`)).project;
  check('Projet créé par un agent sous Jacquard : en Édition (plus en Lecture)', c1.status === 200 && p1?.niveau === 'edition', JSON.stringify({ c1, niveau: p1?.niveau }));
  const lec = (await f('/api/projects', { method: 'POST', body: { name: 'Parent en lecture', rediger: false } })).project;
  const c2 = await agent('creer_projet', { nom: 'Sous-projet', but: 'x' }, lec.id, null);
  const p2 = (await f(`/api/projects/${c2.id}`)).project;
  check('Sous-projet créé par un agent sous un projet en Lecture : reste en Lecture (jamais plus que le parent)', c2.status === 200 && p2?.niveau === 'lecture', JSON.stringify({ c2, niveau: p2?.niveau, parent: lec.niveau }));
  // 10 a : deplacer_fil
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  const d1 = await agent('deplacer_fil', { fil: fil.id.slice(0, 8), projet: c1.id }, 'jacquard', coordJ?.id);
  const apres = (await f(`/api/threads/${fil.id}`)).thread;
  check('deplacer_fil : le fil (8 premiers caractères) est rangé dans le projet voulu', d1.status === 200 && apres?.project_id === c1.id, JSON.stringify({ d1, pid: apres?.project_id }));
  const d2 = await agent('deplacer_fil', { fil: fil.id, projet: 'jacquard' }, 'jacquard', coordJ?.id);
  check('deplacer_fil : réversible (retour sous Jacquard)', d2.status === 200 && (await f(`/api/threads/${fil.id}`)).thread?.project_id === 'jacquard', JSON.stringify(d2));
  const d3 = await agent('deplacer_fil', { fil: fil.id, projet: 'jacquard' }, lec.id, null);
  check('deplacer_fil : un Pilote ne range pas hors de son propre projet', d3.status === 403, JSON.stringify(d3));
  const d4 = await agent('deplacer_fil', { fil: 'zzzzzzzz', projet: 'jacquard' }, 'jacquard', coordJ?.id);
  check('deplacer_fil : fil inconnu → erreur claire', d4.status === 404 && /fil introuvable/.test(d4.error || ''), JSON.stringify(d4));
  const outils = readFileSync(join(ROOT, 'server', 'mcp.mjs'), 'utf8');
  check('deplacer_fil donné à Jacquard et aux Pilotes', /coordination: \[[^\]]*'deplacer_fil'/s.test(outils) && /pilote: \[[^\]]*'deplacer_fil'/.test(outils));
  // 13 : le code ne signale plus la fiche racine après le tour d'un fil direct
  const runnerSrc = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  check('Fil direct sous Jacquard : sa fin de tour ne met plus à jour la fiche CONTEXTE.md du projet racine', /filDirectRacine = thread\.kind !== 'coordinateur' && !task_id && db\.getProject\(thread\.project_id\)\?\.kind === 'racine'/.test(runnerSrc) && /!filDirectRacine && \(tools\.length/.test(runnerSrc));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); await pause(800);
  if (ko && errSrv) console.log('--- stderr serveur ---\n' + errSrv.slice(-1500));
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
