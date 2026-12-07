// Essai RÉEL (vrai Claude Code, vrai modèle Haiku) de l'élagage à froid (01/12, chantier harnais-reel). Pas dans npm test :
// il consomme un peu d'abonnement. À lancer DANS le conteneur jacquard (connexion Claude), depuis le dossier du code :
//   node scripts/essai-elagage-froid.mjs
// Instance d'essai à part (JACQUARD_TEST_DIR temporaire, port 7814, journal infalsifiable coupé, LM Studio coupé).
// 1. un fil lit 5 gros fichiers (sorties d'outils lourdes) ; 2. on vieillit le fichier de session de 2 h (cache froid) ;
// 3. message suivant : Jacquard doit élaguer AVANT le tour (évènement visible), et l'appel doit écrire moins de cache.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-froid-'));
const PORT = '7814', B = `http://127.0.0.1:${PORT}`;
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 500)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
async function dire(tid, texte, sel = 'claude:haiku') {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel } });
  let d; for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 1500)); d = await f(`/api/threads/${tid}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant) break; }
  return d;
}
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: 'essai-froid-jeton-0123456789abcdef', JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
let fichierSession = null;
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai froid', rediger: false } })).project;
  const PR = join(dir, 'projets', p.id); mkdirSync(join(PR, 'docs'), { recursive: true });
  const lignes = n => Array.from({ length: 900 }, (_, i) => `Ligne ${i + 1} du document ${n} : mesure ${(i * 7919) % 1000} unités, capteur ${String.fromCharCode(65 + (i % 26))}${i % 97}, état ${i % 3 ? 'nominal' : 'à surveiller'}.`).join('\n');
  for (const n of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) writeFileSync(join(PR, 'docs', `${n}.txt`), `MOT-CLE-${n.toUpperCase()}\n${lignes(n)}`);
  const t = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  let d = await dire(t.id, 'Lis en entier avec Read les fichiers docs/alpha.txt, docs/bravo.txt et docs/charlie.txt, puis réponds seulement « lus ».');
  d = await dire(t.id, 'Lis maintenant en entier avec Read docs/delta.txt et docs/echo.txt, puis réponds seulement « lus aussi ».');
  const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
  const sess = db.prepare(`SELECT session_id FROM provider_sessions WHERE thread_id = ? ORDER BY last_message_id DESC`).get(t.id);
  const ctx1 = db.prepare(`SELECT contexte_tokens FROM threads WHERE id = ?`).get(t.id)?.contexte_tokens;
  const base = join(homedir(), '.claude', 'projects');
  for (const x of readdirSync(base)) { const c = join(base, x, `${sess?.session_id}.jsonl`); if (existsSync(c)) fichierSession = c; }
  vrai(!!fichierSession && ctx1 > 60000, `après 2 tours : session trouvée, contexte ${Math.round((ctx1 || 0) / 1000)} k tokens (> 60 k)`, JSON.stringify({ sess, ctx1 }));
  const taille1 = fichierSession ? statSync(fichierSession).size : 0;
  const ilya2h = (Date.now() - 2 * 3600e3) / 1000; if (fichierSession) utimesSync(fichierSession, ilya2h, ilya2h);
  d = await dire(t.id, 'Sans relire de fichier si tu peux : quel est le mot-clé écrit en première ligne de docs/alpha.txt ? Réponds en une ligne.');
  const ev = d.messages.find(m => m.role === 'evenement' && /allégé à la reprise/.test(m.content || ''));
  vrai(!!ev, `évènement visible dans le fil : « ${ev?.content?.slice(0, 160)} »`);
  vrai(fichierSession && statSync(fichierSession).size < taille1 * 0.8, `session réécrite : ${Math.round(taille1 / 1024)} Ko → ${fichierSession ? Math.round(statSync(fichierSession).size / 1024) : '?'} Ko`);
  const run = db.prepare(`SELECT input_tokens, cache_tokens, cache_ecrit, contexte_tokens, ok, erreur FROM runs WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(t.id);
  vrai(run?.ok === 1 && (run.contexte_tokens || 0) < ctx1 * 0.7, `tour après l'élagage réussi, contexte ${Math.round((run?.contexte_tokens || 0) / 1000)} k au lieu de ${Math.round(ctx1 / 1000)} k (cache écrit ${Math.round((run?.cache_ecrit || 0) / 1000)} k)`, JSON.stringify(run));
  const rep = d.messages.filter(m => m.role === 'assistant').pop()?.content || '';
  vrai(/MOT-CLE-ALPHA/i.test(rep) || /relu|relire|élagu/i.test(rep), `le modèle s'y retrouve (réponse : « ${rep.slice(0, 160)} »)`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally {
  try { srv.kill(); } catch {}
  await new Promise(r => setTimeout(r, 1500));
  if (fichierSession && /jacquard-froid/.test(dirname(fichierSession))) { try { rmSync(dirname(fichierSession), { recursive: true, force: true }); } catch {} } // dossier de session de l'essai seulement
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
