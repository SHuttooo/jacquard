// Essai RÉEL (vrai modèle Haiku) des « Nouvelles des sous-fils » données au fil parent. Pas dans npm test.
// Dans le conteneur jacquard, depuis une copie du code : node scripts/essai-sous-fils.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-sousfils-'));
const PORT = '7817', B = `http://127.0.0.1:${PORT}`, TOKEN = 'essai-sousfils-jeton-0123456789abcdef';
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 500)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const agent = async (action, body, th, projet) => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); return r.json().catch(() => ({})); };
const attendre = async (cond, s = 300) => { for (let i = 0; i < s; i++) { const v = await cond(); if (v) return v; await new Promise(r => setTimeout(r, 1000)); } return null; };
async function dire(tid, texte) {
  const avant = (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length;
  await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text: texte, sel: 'claude:haiku' } });
  return attendre(async () => { const d = await f(`/api/threads/${tid}`); return !d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant ? d.messages.filter(m => m.role === 'assistant').pop().content : null; }, 240);
}
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
const sessions = [];
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const p = (await f('/api/projects', { method: 'POST', body: { name: 'Essai sous-fils', rediger: false, niveau: 'edition' } })).project;
  const parent = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  await dire(parent.id, 'Réponds seulement « prêt ».');
  const db = new DatabaseSync(join(dir, 'jacquard.db'));
  const enfant = await f('/api/threads', { method: 'POST', body: { project_id: p.id } });
  db.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, enfant.id);
  const r = await dire(enfant.id, 'Tu es un sous-fil. Décide une couleur de thème pour un exposé : choisis « vert sapin ». Note-le dans ton carnet du fil (rubrique État), puis réponds en une phrase avec la couleur choisie.');
  vrai(/sapin/i.test(r || ''), `le sous-fil a travaillé : « ${String(r).slice(0, 100)} »`);
  const rp = await dire(parent.id, 'Sans lire d’autre fil ni utiliser d’outil : quelle couleur ton sous-fil a-t-il choisie ? Une ligne.');
  vrai(/sapin/i.test(rp || ''), `le parent est au courant sans aller lire le sous-fil : « ${String(rp).slice(0, 120)} »`);
  const rp2 = await dire(parent.id, 'Réponds seulement « ok ».');
  const sid = db.prepare(`SELECT session_id FROM provider_sessions WHERE thread_id = ? ORDER BY last_message_id DESC`).get(parent.id)?.session_id;
  let txt = ''; const base = join(homedir(), '.claude', 'projects');
  for (const x of readdirSync(base)) { const c = join(base, x, `${sid}.jsonl`); if (existsSync(c)) { txt = readFileSync(c, 'utf8'); sessions.push(join(base, x)); } }
  // Messages envoyés au modèle seulement (le fichier de session recopie aussi le dernier message dans « last-prompt »).
  const n = txt.split('\n').filter(l => { try { const o = JSON.parse(l); return o.type === 'user' && JSON.stringify(o.message?.content || '').includes('<nouvelles_des_sous_fils>'); } catch { return false; } }).length;
  vrai(n === 1, `bloc donné une seule fois (le sous-fil n'a plus bougé ensuite) : ${n} fois`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); for (const s of sessions) if (/jacquard-sousfils/.test(s)) { try { rmSync(s, { recursive: true, force: true }); } catch {} } try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
