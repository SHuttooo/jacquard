// Essai RÉEL (vrai modèle Haiku) du carnet du fil (mémoire courte relue à chaque tour). Pas dans npm test.
// Dans le conteneur jacquard, depuis une copie du code : node scripts/essai-carnet.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-carnet-'));
const PORT = '7816', B = `http://127.0.0.1:${PORT}`;
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 500)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
async function dire(tid, texte) {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel: 'claude:haiku' } });
  let d; for (let i = 0; i < 240; i++) { await new Promise(r => setTimeout(r, 1500)); d = await f(`/api/threads/${tid}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant) break; }
  return d.messages.filter(m => m.role === 'assistant').pop()?.content || '';
}
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: 'essai-carnet-jeton-0123456789abcdef', JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
let sessDir = null;
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai carnet', rediger: false, niveau: 'edition' } })).project;
  const t = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  await dire(t.id, 'On commence un travail en plusieurs tours : préparer un exposé sur les robots martiens. Décision prise : 8 diapos, thème marine, le mot-clé est ORCHIDÉE. Note ça dans ton carnet du fil, puis réponds seulement « noté ».');
  const carnet = join(dir, 'projets', p.id, 'fils', t.id.slice(0, 8), 'CARNET.md');
  vrai(existsSync(carnet) && /ORCHID/i.test(readFileSync(carnet, 'utf8')), `l'agent tient son carnet à sa place dans l'arbre (${carnet.replace(dir, '…')})`, existsSync(carnet) ? readFileSync(carnet, 'utf8') : 'absent');
  const rep = await dire(t.id, 'Combien de diapos avions-nous décidé, et quel mot-clé ? Réponds en une ligne.');
  vrai(/8/.test(rep) && /ORCHID/i.test(rep), `il s'en sert au tour suivant : « ${rep.slice(0, 120)} »`);
  const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
  const sid = db.prepare(`SELECT session_id FROM provider_sessions WHERE thread_id = ? ORDER BY last_message_id DESC`).get(t.id)?.session_id;
  const base = join(homedir(), '.claude', 'projects');
  let texte = '';
  for (const x of readdirSync(base)) { const c = join(base, x, `${sid}.jsonl`); if (existsSync(c)) { texte = readFileSync(c, 'utf8'); sessDir = join(base, x); } }
  vrai(/<carnet_du_fil chemin=/.test(texte) && /carnet_du_fil chemin=[^<]{0,400}ORCHID/i.test(texte), 'le carnet est redonné dans le message du tour suivant (fin de message)', `session ${sid} trouvée : ${!!texte}, occurrences carnet_du_fil : ${(texte.match(/carnet_du_fil/g) || []).length}, extrait : ${texte.slice(Math.max(0, texte.lastIndexOf('carnet_du_fil') - 200), texte.lastIndexOf('carnet_du_fil') + 300)}`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); if (sessDir && /jacquard-carnet/.test(sessDir)) { try { rmSync(sessDir, { recursive: true, force: true }); } catch {} } try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
