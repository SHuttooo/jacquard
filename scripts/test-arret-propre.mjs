// Arrêt propre sur SIGTERM (revue d'architecture du 30/11, recommandation 3 ; amélioration auto du 30/11).
// 1. Module instance : fonctions d'arrêt appelées avec le temps restant, verrou libéré, sortie forcée au-delà du délai,
//    2e signal = sortie immédiate.
// 2. Serveur réel (instance isolée, faux modèle local) : un tour court se termine pendant l'arrêt ; un tour long reste
//    « en cours » dans le journal (repris au démarrage) ; base fermée avec point de contrôle (WAL vidé).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-arret-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const fin = p => new Promise(r => { if (p.exitCode != null) return r(p.exitCode); p.once('exit', c => r(c)); });

// ---------- 1. Module instance ----------
async function essaiInstance(nom, { delai, hook, signaux = 1 }) {
  const d = join(dir, nom); mkdirSync(d);
  const script = join(d, 'essai.mjs');
  writeFileSync(script, `import { createInstance } from ${JSON.stringify('file://' + join(ROOT, 'server', 'instance.mjs'))};
import { writeFileSync } from 'node:fs';
const i = createInstance({ dir: ${JSON.stringify(d)}, delaiArret: ${delai} });
i.surArret(async ({ delaiMs }) => { writeFileSync(${JSON.stringify(join(d, 'restant'))}, String(delaiMs)); ${hook} writeFileSync(${JSON.stringify(join(d, 'fini'))}, '1'); });
setInterval(() => {}, 1000);
console.log('pret');`);
  const p = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = ''; p.stdout.on('data', x => { sortie += x; }); p.stderr.on('data', x => { sortie += x; });
  for (let k = 0; k < 100 && !/pret/.test(sortie); k++) await pause(50);
  const t0 = Date.now();
  p.kill('SIGTERM');
  if (signaux > 1) { await pause(150); p.kill('SIGTERM'); }
  const code = await fin(p);
  return { code, ms: Date.now() - t0, fini: existsSync(join(d, 'fini')), restant: existsSync(join(d, 'restant')) ? Number(readFileSync(join(d, 'restant'), 'utf8')) : null, verrou: existsSync(join(d, 'instance.lock')), sortie };
}
{
  const r = await essaiInstance('court', { delai: 3000, hook: 'await new Promise(r => setTimeout(r, 300));' });
  check('SIGTERM : la fonction d\'arrêt est appelée jusqu\'au bout, puis sortie 0', r.code === 0 && r.fini && r.ms >= 250 && r.ms < 2500, JSON.stringify(r));
  check('Elle reçoit le temps restant (≤ délai)', r.restant > 2000 && r.restant <= 3000, r.restant);
  check('Verrou d\'instance libéré', !r.verrou);
  const l = await essaiInstance('long', { delai: 800, hook: 'await new Promise(() => {});' });
  check('Fonction d\'arrêt bloquée : sortie forcée au délai (pas d\'attente infinie)', l.code === 0 && !l.fini && l.ms >= 700 && l.ms < 2500 && /sortie forcée/.test(l.sortie) && !l.verrou, JSON.stringify(l));
  const s2 = await essaiInstance('double', { delai: 5000, hook: 'await new Promise(() => {});', signaux: 2 });
  check('Deuxième SIGTERM : sortie immédiate', s2.code === 0 && s2.ms < 1500 && /arrêt immédiat/.test(s2.sortie), JSON.stringify(s2));
}

// ---------- 2. Serveur réel ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
// Faux modèle local : « lent » répond en 1,2 s, « bloque » ne répond jamais.
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
  const txt = b;
  if (/BLOQUE/.test(txt)) return; // jamais de réponse
  await pause(/LENT/.test(txt) ? 1200 : 0);
  const j = JSON.parse(b || '{}');
  if (j.stream) { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'réponse finie' } }] })}\n\ndata: [DONE]\n\n`); return res.end(); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'réponse finie' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
}).listen(P.modele, '127.0.0.1');
const B = `http://127.0.0.1:${P.srv}`;
const sdir = join(dir, 'srv'); mkdirSync(sdir);
const HOME = join(dir, 'home'); mkdirSync(HOME);
const demarrer = () => {
  const s = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, HOME, USERPROFILE: HOME, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ARRET_MS: '4000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.journal = ''; s.stdout.on('data', d => { s.journal += d; }); s.stderr.on('data', d => { s.journal += d; });
  return s;
};
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
let srv = demarrer();
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Arret', rediger: false } })).project;
  const tLent = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  const tBloque = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  await f(`/api/threads/${tLent.id}/messages`, { method: 'POST', body: { text: 'LENT : réponds', sel: 'lmstudio:faux' } });
  await f(`/api/threads/${tBloque.id}/messages`, { method: 'POST', body: { text: 'BLOQUE : réponds', sel: 'lmstudio:faux' } });
  await pause(500);
  const t0 = Date.now();
  srv.kill('SIGTERM');
  const code = await fin(srv);
  const ms = Date.now() - t0;
  check('Serveur : SIGTERM → sortie 0 dans le délai (4 s), après avoir attendu les tours', code === 0 && ms >= 1000 && ms < 4800, `${code} ${ms} ms\n${srv.journal.slice(-800)}`);
  check('Journal : arrêt propre annoncé avec le bilan', /arrêt propre, 2 tour\(s\) en cours/.test(srv.journal) && /1 tour\(s\) terminé\(s\), 1 à reprendre/.test(srv.journal), srv.journal.slice(-800));
  const wal = join(sdir, 'jacquard.db-wal');
  check('Base fermée avec point de contrôle (WAL vide ou absent)', !existsSync(wal) || statSync(wal).size === 0, existsSync(wal) && statSync(wal).size);
  const db = new DatabaseSync(join(sdir, 'jacquard.db'));
  const rep = db.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant'`).all(tLent.id);
  check('Tour court : terminé pendant l\'arrêt, sa réponse est en base', rep.some(m => /réponse finie/.test(m.content)), JSON.stringify(rep));
  const tours = db.prepare(`SELECT etat FROM tours WHERE thread_id = ?`).all(tBloque.id);
  const repB = db.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant'`).all(tBloque.id);
  check('Tour long : resté « en cours » dans le journal, sans message d\'échec (repris au démarrage)', tours.length === 1 && tours[0].etat === 'en_cours' && repB.length === 0, JSON.stringify({ tours, repB }));
  const act = db.prepare(`SELECT texte FROM activity WHERE thread_id = ?`).all(tBloque.id).map(x => x.texte).join(' | ');
  check('Activité du fil coupé : « sera repris au redémarrage »', /sera repris au redémarrage/.test(act), act);
  db.close();
  // Redémarrage : le tour coupé est repéré (recupererTours) et repris.
  srv = demarrer();
  await attendreServeur(B + '/api/login/etat');
  await pause(4000);
  const db2 = new DatabaseSync(join(sdir, 'jacquard.db'), { readOnly: true });
  const t2 = db2.prepare(`SELECT etat, cause FROM tours WHERE thread_id = ? ORDER BY id`).all(tBloque.id);
  db2.close();
  check('Au redémarrage : le tour coupé est repris (cause redémarrage)', t2[0]?.etat === 'repris' && t2[0]?.cause === 'redemarrage' && t2.length === 2, JSON.stringify(t2));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message, srv.journal?.slice(-800)); }
finally {
  srv.kill('SIGKILL'); modele.close(); modele.closeAllConnections?.(); await pause(500);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
