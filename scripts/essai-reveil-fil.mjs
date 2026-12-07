// Essai RÉEL (vrais modèles) du réveil du coordinateur par la réponse d'un fil (01/12, retour de l’utilisateur : « le
// coordinateur n'est pas réveillé quand un sous-fil répond à une demande qu'il lui a transmise »). Pas dans npm test.
// À lancer DANS le conteneur jacquard depuis une copie du code (comme essai-elagage-froid.mjs) :  node scripts/essai-reveil-fil.mjs
// 1. un fil existe (un premier échange) ; 2. le coordinateur lui écrit avec ecrire_a_un_fil, SANS attend_reponse ;
// 3. le fil répond ; sa réponse doit arriver dans la conversation principale ET la réveiller (un tour du coordinateur).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-reveil-'));
const PORT = '7815', B = `http://127.0.0.1:${PORT}`, TOKEN = 'essai-reveil-jeton-0123456789abcdef';
let cookie = '', ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const agent = async (action, body, th, projet = 'jacquard') => { const r = await fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ ...body, _project: projet, _thread: th }) }); const j = await r.json().catch(() => ({})); j._code = r.status; return j; };
const attendre = async (cond, s = 300) => { for (let i = 0; i < s; i++) { const v = await cond(); if (v) return v; await new Promise(r => setTimeout(r, 1000)); } return null; };
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_ATTENTE_AUTO: '0', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' }, stdio: ['ignore', 'ignore', process.env.VERBEUX ? 'inherit' : 'ignore'] });
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const coord = (await f('/api/projects/jacquard')).coordinateur;
  vrai(!!coord?.id, 'conversation principale trouvée');
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: 'jacquard' } });
  await f(`/api/threads/${fil.id}/messages`, { method: 'POST', body: { text: 'Retiens ceci : le mot du jour est « banane ». Réponds seulement « noté ».', sel: 'claude:haiku' } });
  await attendre(async () => { const d = await f(`/api/threads/${fil.id}`); return !d.occupe && d.messages?.some(m => m.role === 'assistant'); }, 180);
  const avant = (await f(`/api/threads/${coord.id}`)).messages.length;
  const r = await agent('ecrire_fil', { fil: fil.id, texte: 'L’utilisateur demande : quel est le mot du jour ? Réponds en une phrase.' }, coord.id);
  vrai(r._code === 200 && /reviendra/.test(r.info || ''), `ecrire_a_un_fil sans attend_reponse : « ${r.info} »`, JSON.stringify(r));
  const relais = await attendre(async () => { const d = await f(`/api/threads/${coord.id}`); return d.messages.slice(avant).find(m => /a répondu/.test(m.content || '') && m.content.includes(fil.id)); }, 300);
  vrai(!!relais && /banane/i.test(relais.content), 'la réponse du fil arrive dans la conversation principale', relais?.content?.slice(0, 300));
  const tour = await attendre(async () => { const d = await f(`/api/threads/${coord.id}`); const i = d.messages.findIndex(m => m.id === relais?.id); return !d.occupe && i >= 0 && d.messages.slice(i + 1).find(m => m.role === 'assistant'); }, 300);
  vrai(!!tour, `le coordinateur est RÉVEILLÉ et relaie : « ${String(tour?.content || '').slice(0, 200)} »`);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { srv.kill(); } catch {} await new Promise(r => setTimeout(r, 1500)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
