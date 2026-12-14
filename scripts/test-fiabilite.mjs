// Tests de fiabilité (banc, axe fiabilité) : classement des échecs, backoff, décision de réessayer, flux SSE rejouable
// (Last-Event-ID / ?depuis=), santé, taux d'échec, reprise des tours interrompus. Instance isolée, aucun appel de modèle.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { classerErreur, delaiEssai, decider, indiceReprise, sansEffet, createFiabilite } from '../server/fiabilite.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- 1. Classement des causes (erreurs réelles relevées sur le NAS le 25/11) ----------
const outilsHiggsfield = 'mcp__claude_ai_Higgsfield__tiktok_music_trending, mcp__claude_ai_Higgsfield__editing_room_get_results, mcp__claude_ai_Slack__slack_search_public, mcp__claude_ai_Google_Calendar__list_events';
const cas = [
  ['error_during_execution', 'session_introuvable'],
  ['No conversation found with session ID: 26c73ed6-cf3c-4273-bad2-a3f2368a4e39', 'session_introuvable'],
  ['fermer is not defined', 'bug'],
  [`/usr/local/bin/claude a quitté avec le code 1 : ${outilsHiggsfield}`, 'cli_args'],
  ['API Error: 429 {"type":"rate_limit_error"}', 'quota'],
  ["Claude AI usage limit reached|1764100000", 'quota'],
  ['API Error: 529 Overloaded', 'quota'],
  ['read ECONNRESET', 'reseau'],
  ['API Error: 500 Internal server error', 'reseau'],
  ['/usr/local/bin/claude a quitté avec le code null', 'cli_crash'],
  ['/usr/local/bin/claude a quitté avec le code 143', 'cli_crash'],
  ['OAuth token has expired. Please run /login', 'auth'],
  ['plafond du tour atteint (2 $ en équivalent API)', 'budget'],
  ['quelque chose de bizarre', 'autre'],
];
for (const [m, c] of cas) check(`cause « ${m.slice(0, 50)} » → ${c}`, classerErreur(m) === c, classerErreur(m));

// ---------- 2. Backoff ----------
const d1 = delaiEssai(1, { alea: () => 0 }), d3 = delaiEssai(3, { alea: () => 1 }), dMax = delaiEssai(20, { alea: () => 1 });
check('Backoff exponentiel croissant', d1 === 750 && d3 === 6000, `${d1} ${d3}`);
check('Backoff borné (30 s)', dMax === 30000, dMax);
check('Gigue : deux tirages diffèrent', new Set(Array.from({ length: 20 }, () => delaiEssai(3))).size > 5);
check('Indice « retry after 12 » respecté', indiceReprise('429 retry-after: 12') === 12000);
check('Indice resetsAt (epoch s) respecté', Math.abs(indiceReprise('', { rate_limit_info: { resetsAt: Math.floor(Date.now() / 1000) + 60 } }) - 60000) < 2000);

// ---------- 3. Décider ----------
check('Réseau, rien fait → réessayer', decider({ erreur: 'socket hang up', essai: 1 }).reessayer);
check('Après 3 essais → stop', !decider({ erreur: 'socket hang up', essai: 3, max: 3 }).reessayer);
check('Outil avec effet (Write) → pas de nouvel essai', !decider({ erreur: 'ECONNRESET', essai: 1, tools: [{ name: 'Read' }, { name: 'Write' }] }).reessayer);
check('Seulement des lectures → réessayer', decider({ erreur: 'ECONNRESET', essai: 1, tools: [{ name: 'Read' }, { name: 'mcp__jacquard__lire_fil' }] }).reessayer);
check('Réponse déjà diffusée → pas de nouvel essai', !decider({ erreur: 'ECONNRESET', essai: 1, sortie: 'Voici' }).reessayer);
const erreurProc = "bwrap: Can't mount proc on /newroot/proc: Operation not permitted";
check('Montage proc refusé : isolement, sans nouvel essai', classerErreur(erreurProc) === 'isolement' && !decider({ erreur: erreurProc, essai: 1 }).reessayer);
check('Bug de code → pas de nouvel essai', !decider({ erreur: 'x is not defined', essai: 1 }).reessayer);
check('Quota avec reprise dans 3 h → modèle suivant', !decider({ erreur: 'rate limit', essai: 1, indice: 3 * 3600e3 }).reessayer);
check('Quota avec reprise dans 20 s → attendre 20 s', (d => d.reessayer && d.delai >= 20000)(decider({ erreur: 'rate limit', essai: 1, indice: 20000 })));
check('sansEffet : Bash = effet', !sansEffet([{ name: 'Bash' }]));

// ---------- 4. Tampon d'événements ----------
{
  const db = { raw: new DatabaseSync(':memory:') };
  const f = createFiabilite({ db, instance: 'aaaa', tailleTampon: 5 });
  for (let i = 0; i < 8; i++) f.numeroter({ type: 'x', i });
  check('Rejoue depuis un id récent', f.depuis('aaaa:6')?.map(e => e.i).join() === '6,7');
  check('À jour : rien à rejouer', f.depuis('aaaa:8')?.length === 0);
  check('Tampon dépassé → resync (null)', f.depuis('aaaa:1') === null);
  check('Autre instance (redémarrage) → resync (null)', f.depuis('bbbb:6') === null);
}

// ---------- 5. Instance isolée : santé, SSE rejouable, taux d'échec, reprise des tours ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-fiab-'));
const PORT = '7786', B = `http://127.0.0.1:${PORT}`;
const demarrer = () => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT }, stdio: 'ignore' });
const attendreSrv = async () => { await attendreServeur(B + '/healthz'); return; };
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
// Lit le flux SSE pendant `ms` et rend les blocs reçus.
async function lireSse(query = '', ms = 1200, pendant = async () => {}) {
  const ac = new AbortController();
  const r = await fetch(B + '/api/events' + query, { headers: { cookie }, signal: ac.signal });
  const blocs = []; let buf = '';
  const lecture = (async () => { try { for await (const c of r.body) { buf += Buffer.from(c).toString('utf8'); let i; while ((i = buf.indexOf('\n\n')) >= 0) { blocs.push(buf.slice(0, i)); buf = buf.slice(i + 2); } } } catch {} })();
  await new Promise(r => setTimeout(r, 300)); await pendant(); await new Promise(r => setTimeout(r, ms));
  ac.abort(); await lecture;
  return blocs.map(b => ({ event: b.match(/^event: (.*)$/m)?.[1] || 'message', id: b.match(/^id: (.*)$/m)?.[1] || null, data: b.match(/^data: (.*)$/m)?.[1] || null }));
}

let srv = demarrer();
try {
  await attendreSrv();
  const h = await fetch(B + '/healthz');
  check('/healthz sans connexion : 200 + base ok', h.status === 200 && (await h.json()).base === true);
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const s = await f('/api/sante/detail');
  check('/api/sante/detail : base, modèles, file, tours bloqués, dernière erreur, échecs 24 h', s.base === 'ok' && Array.isArray(s.modeles) && 'file_taches' in s && Array.isArray(s.tours_bloques) && 'derniere_erreur' in s && s.echecs_24h?.heures === 24, JSON.stringify(s).slice(0, 300));
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Fiabilite', rediger: false } })).project;

  // SSE : hello + ids ; coupure ; événements manqués ; reprise avec ?depuis= → rejoués.
  let dernierId = null;
  const b1 = await lireSse('', 400, async () => { await f('/api/threads', { method: 'POST', body: { project_id: pr.id, title: 'avant coupure' } }); });
  const hello = b1.find(b => b.event === 'hello');
  check('SSE : hello avec instance', !!JSON.parse(hello?.data || '{}').instance);
  dernierId = b1.filter(b => b.id).at(-1)?.id;
  check('SSE : événements numérotés (id: instance:n)', /^\w+:\d+$/.test(dernierId || ''), JSON.stringify(b1).slice(0, 300));
  // Pendant la coupure : un fil créé (événement « thread »).
  const t2 = await f('/api/threads', { method: 'POST', body: { project_id: pr.id, title: 'pendant la coupure' } });
  const b2 = await lireSse(`?depuis=${encodeURIComponent(dernierId)}`, 300);
  const rejoue = b2.filter(b => b.event === 'message' && b.data?.includes(t2.id));
  check('SSE : événement manqué pendant la coupure rejoué', rejoue.length >= 1, JSON.stringify(b2).slice(0, 400));
  check('SSE : hello indique le nombre rejoué', JSON.parse(b2.find(b => b.event === 'hello')?.data || '{}').rejoue >= 1);
  const b3 = await lireSse('?depuis=zzzz:3', 200);
  check('SSE : id d\'une autre instance → resync', b3.some(b => b.event === 'resync'));

  // Taux d'échec : runs + tours coupés.
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const now = new Date().toISOString();
  for (const [okv, err] of [[1, null], [1, null], [0, 'error_during_execution'], [0, 'read ECONNRESET']]) db.prepare(`INSERT INTO runs(kind, provider, model, ok, erreur, started_at) VALUES ('chat', 'claude', 'opus', ?, ?, ?)`).run(okv, err, now);
  // Tours interrompus par un « redémarrage » (autre instance) : l'un sera repris, l'autre (déjà repris 2 fois) signalé.
  const fil = (titre) => { const id = crypto.randomUUID(); db.prepare(`INSERT INTO threads(id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(id, pr.id, titre, now, now); return id; };
  const msg = (tid, txt) => Number(db.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'user', 'proprio', ?, ?)`).run(crypto.randomUUID(), tid, txt, now).lastInsertRowid);
  const fA = fil('coupé A'), fB = fil('coupé B');
  const mA = msg(fA, 'demande A'), mB = msg(fB, 'demande B');
  db.prepare(`INSERT INTO tours(thread_id, project_id, message_id, kind, etat, provider, model, instance, reprises, started_at) VALUES (?, ?, ?, 'chat', 'en_cours', 'aucun', 'x', 'ancienne', 0, ?)`).run(fA, pr.id, mA, now);
  db.prepare(`INSERT INTO tours(thread_id, project_id, message_id, kind, etat, provider, model, instance, reprises, started_at) VALUES (?, ?, ?, 'chat', 'en_cours', 'aucun', 'x', 'ancienne', 2, ?)`).run(fB, pr.id, mB, now);
  db.close();
  srv = demarrer(); await attendreSrv(); await new Promise(r => setTimeout(r, 4500));
  const db2 = new DatabaseSync(join(dir, 'jacquard.db'));
  const tA = db2.prepare(`SELECT * FROM tours WHERE thread_id = ? ORDER BY id`).all(fA);
  const tB = db2.prepare(`SELECT * FROM tours WHERE thread_id = ? ORDER BY id`).all(fB);
  const msgsA = db2.prepare(`SELECT author, content FROM messages WHERE thread_id = ? ORDER BY id`).all(fA);
  const msgsB = db2.prepare(`SELECT author, content FROM messages WHERE thread_id = ? ORDER BY id`).all(fB);
  db2.close();
  check('Tour coupé repéré et repris (cause redémarrage)', tA[0]?.etat === 'repris' && tA[0]?.cause === 'redemarrage', JSON.stringify(tA));
  check('Reprise = nouveau tour compté (reprises = 1)', tA[1]?.reprises === 1, JSON.stringify(tA));
  check('Demande d\'origine conservée dans le fil', msgsA[0]?.content === 'demande A' && msgsA.some(m => /interrompu pendant ton travail/.test(m.content)), JSON.stringify(msgsA).slice(0, 300));
  check('Au-delà de 2 reprises : signalé dans le fil, pas perdu', tB[0]?.etat === 'abandonne' && msgsB.some(m => /a été interrompu/.test(m.content) && /renvoie-la/.test(m.content)), JSON.stringify({ tB, msgsB }).slice(0, 400));
  const tx = await (async () => { await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', phrase: 'phrase de test longue' } }); return f('/api/fiabilite?heures=1&provider='); })();
  check('Taux d\'échec : runs + tours coupés, par cause', tx.par_cause?.session_introuvable === 1 && tx.par_cause?.reseau === 1 && tx.par_cause?.interrompu_redemarrage === 2 && tx.total === 6 && tx.taux > 0, JSON.stringify(tx));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
