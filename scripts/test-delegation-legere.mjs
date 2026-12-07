// Coordinateur léger (lot 2, 29/11) : brief obligatoire pour un coordinateur, consigne structurée, modèle fixé par type,
// compte rendu plafonné à ~2 000 tokens. Module + serveur réel (routes des agents), sans appeler de modèle.
//   node --no-warnings scripts/test-delegation-legere.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { attendreServeur } from './lib-test-serveur.mjs';
import { briefManquant, composerConsigne, plafonnerRetour, modeleParType, RETOUR_MAX_TOKENS } from '../server/delegation.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };

// ---------- 1. Module ----------
check('briefManquant : les trois champs', JSON.stringify(briefManquant({ consigne: 'x' })) === '["but","contexte","fini_quand"]' && briefManquant({ but: 'a', contexte: 'aucun', fini_quand: 'c' }).length === 0);
const c = composerConsigne({ but: 'Comparer 3 frameworks', contexte: 'Python, agents', fini_quand: 'tableau rendu', consigne: 'LangGraph, CrewAI, Agno' });
check('Consigne structurée : But, Contexte, Fini quand, Consigne, Compte rendu borné', /## But\nComparer/.test(c) && /## Contexte/.test(c) && /## Fini quand\ntableau/.test(c) && /## Consigne\nLangGraph/.test(c) && /2000 tokens au plus/.test(c), c);
check('Ancien format (sans brief) inchangé', composerConsigne({ consigne: 'fais x' }) === 'fais x');
const long = 'Résultat : tout est fait. ' + 'détail '.repeat(4000) + ' FIN : reste à tester X.';
const p = plafonnerRetour(long);
check(`Retour plafonné : ${long.length} → ${p.length} car. (≈ ${Math.round(p.length / 3.5)} tokens ≤ ~${RETOUR_MAX_TOKENS})`, p.length <= RETOUR_MAX_TOKENS * 3.5 + 200 && p.startsWith('Résultat') && /reste à tester X/.test(p) && /lire_fil/.test(p));
check('Retour court : inchangé', plafonnerRetour('court') === 'court');
const dispo = new Set(['claude:haiku', 'claude:sonnet', 'claude:opus']);
const essayer = s => { if (!dispo.has(s)) throw new Error('absent'); };
check('Modèle par type : recherche → Haiku, code → Sonnet, conception → Opus, chat → chaîne du rôle', modeleParType('recherche', { essayer }) === 'claude:haiku' && modeleParType('code', { essayer }) === 'claude:sonnet' && modeleParType('conception', { essayer }) === 'claude:opus' && modeleParType('chat', { essayer }) === null);
check('Modèle par type : repli sur Gemini si Claude indisponible, sinon null', modeleParType('recherche', { essayer: s => { if (!s.startsWith('antigravity')) throw new Error(); } }) === 'antigravity:auto' && modeleParType('recherche', { essayer: () => { throw new Error(); } }) === null);
check('Modèle par type : réglable (delegation.modeles_par_type)', modeleParType('recherche', { essayer, regles: { delegation: { modeles_par_type: { recherche: ['claude:sonnet'] } } } }) === 'claude:sonnet');

// ---------- 2. Serveur réel ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-deleg-'));
const TOKEN = 'jeton-test-delegation-legere';
const PORT = 7700 + Math.floor(Math.random() * 80);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: String(PORT), JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
const B = `http://127.0.0.1:${PORT}`;
let cookie = '';
const f = async (pth, { method = 'GET', body } = {}) => { const r = await fetch(B + pth, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Délégation légère', rediger: false, niveau: 'edition' } })).project;
  const coord = (await f(`/api/projects/${pr.id}`)).coordinateur;
  const fil = await f('/api/threads', { method: 'POST', body: { project_id: pr.id } });
  let r = await agent('lancer_fil', { _project: pr.id, _thread: coord.id, titre: 'Sans brief', consigne: 'fais une recherche', type: 'recherche' });
  check('Coordinateur sans brief : refusé (400) avec les champs attendus', r.status === 400 && /but/.test(r.j.error) && /fini_quand/.test(r.j.error) && /ne voit PAS/.test(r.j.error), JSON.stringify(r));
  r = await agent('lancer_fil', { _project: pr.id, _thread: coord.id, titre: 'Veille agents', but: 'Liste de 3 frameworks d’agents', contexte: 'aucun', fini_quand: 'tableau de 3 lignes rendu', type: 'recherche' });
  check('Coordinateur avec brief : lancé, modèle fixé par type (recherche → Haiku)', r.status === 200 && r.j.fil && r.j.modele === 'claude:haiku', JSON.stringify(r.j).slice(0, 300));
  const db = new DatabaseSync(join(dir, 'jacquard.db'), { readOnly: true });
  const t = db.prepare('SELECT choix_modele FROM threads WHERE id = ?').get(r.j.fil);
  const premier = db.prepare("SELECT content FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id LIMIT 1").get(r.j.fil)?.content || '';
  const consigneFile = db.prepare('SELECT consigne FROM orch_file WHERE thread_id = ?').get(r.j.fil)?.consigne || '';
  db.close();
  check('Modèle mémorisé comme choix du fil (relais, reprises)', t?.choix_modele === 'claude:haiku', JSON.stringify(t));
  const recu = premier || consigneFile;
  check('Le fil reçoit le brief structuré et la forme du compte rendu', /## But\nListe de 3/.test(recu) && /## Fini quand/.test(recu) && /## Compte rendu/.test(recu), recu.slice(0, 300));
  r = await agent('lancer_fil', { _project: pr.id, _thread: coord.id, but: 'b', contexte: 'aucun', fini_quand: 'f', type: 'code', modele: 'opus' });
  check('Modèle demandé par le coordinateur : respecté (pas de modèle fixé)', r.status === 200 && /opus/.test(r.j.modele), JSON.stringify(r.j).slice(0, 200));
  r = await agent('lancer_fil', { _project: pr.id, _thread: coord.id, but: 'b', contexte: 'aucun', fini_quand: 'f', type: 'chat' });
  check('Type sans modèle fixé (chat) : chaîne habituelle (auto)', r.status === 200 && r.j.modele === 'auto', JSON.stringify(r.j).slice(0, 200));
  r = await agent('lancer_fil', { _project: pr.id, _thread: fil.id, consigne: 'pong ?', type: 'chat' });
  check('Fil de travail (pas coordinateur) : ancien format accepté', r.status === 200 && r.j.fil, JSON.stringify(r));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 500)); try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
