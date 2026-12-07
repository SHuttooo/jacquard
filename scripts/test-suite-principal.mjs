// Conversation principale : quand l’utilisateur demande un travail délégué, la principale est réveillée d'office au retour des
// fils pour lui faire le point (banc réel du 30/11, scénario « roles ») — même si le modèle oublie « suite ». Sans modèle.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { suiteParDefaut, SUITE_PRINCIPAL } from '../server/delegation.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };

// ---------- 1. Règle seule ----------
const coord = { kind: 'coordinateur' }, racine = { id: 'jacquard', parent_id: null }, sous = { id: 'x', parent_id: 'jacquard' };
check('Suite donnée par l’appelant : gardée telle quelle', suiteParDefaut({ suite: ' relire ', appelant: coord, projetAppelant: racine, auteurDemande: 'proprio' }) === 'relire');
check('Principale + demande de l’utilisateur, sans suite : point d’office', suiteParDefaut({ appelant: coord, projetAppelant: racine, auteurDemande: 'proprio' }) === SUITE_PRINCIPAL);
check('Principale réveillée par Jacquard (routine, réveil) : pas de suite imposée', suiteParDefaut({ appelant: coord, projetAppelant: racine, auteurDemande: 'jacquard' }) === null);
check('Pilote d’un sous-projet : règle A11 inchangée', suiteParDefaut({ appelant: coord, projetAppelant: sous, auteurDemande: 'proprio' }) === null);
check('Fil de travail : règle inchangée (il reprend la main de toute façon)', suiteParDefaut({ appelant: { kind: 'fil' }, projetAppelant: racine, auteurDemande: 'proprio' }) === null);

// ---------- 2. Serveur réel : lancer_fil depuis la principale ----------
const dir = mkdtempSync(join(tmpdir(), 'jacquard-suite-principal-'));
const TOKEN = 'jeton-test-suite', PORT = '7783', B = `http://127.0.0.1:${PORT}`;
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN }, stdio: 'ignore' });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Banc suite', niveau: 'edition', rediger: false } })).j.project;
  const principal = (await f('/api/projects/jacquard')).j?.coordinateur?.id;
  check('Conversation principale trouvée', !!principal);
  const sdb = new DatabaseSync(join(dir, 'jacquard.db'));
  const msg = (author, meta = null) => sdb.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, meta, created_at) VALUES (?, ?, 'user', ?, 'lance ces fils', ?, ?)`).run(randomUUID(), principal, author, meta, new Date().toISOString());
  const suiteDe = id => sdb.prepare('SELECT suite FROM threads WHERE id = ?').get(id)?.suite ?? null;
  const brief = n => ({ _project: 'jacquard', _thread: principal, projet: pr.id, titre: `Travail ${n}`, but: `résultat ${n}`, contexte: 'aucun', fini_quand: 'réponse donnée', forcer: true });

  msg('proprio');
  const a = await agent('lancer_fil', brief('alpha'));
  check('lancer_fil depuis la principale (demande de l’utilisateur) : accepté', a.status === 200 && a.j.fil, JSON.stringify(a).slice(0, 300));
  check('… suite d’office : faire le point pour l’utilisateur', suiteDe(a.j.fil) === SUITE_PRINCIPAL, suiteDe(a.j.fil));
  check('… l’agent est prévenu qu’il sera réveillé', /réveillé à son retour/.test(a.j.info || ''), a.j.info);

  // Relais automatique rangé après la demande : c'est toujours l’utilisateur qui a demandé (les messages automatiques ne comptent pas).
  msg('jacquard', JSON.stringify({ automatique: true, action: false }));
  const b = await agent('lancer_fil', { ...brief('beta'), suite: 'relire et lancer la rédaction' });
  check('Suite donnée par le modèle : gardée', suiteDe(b.j.fil) === 'relire et lancer la rédaction', suiteDe(b.j.fil));

  // Tour lancé par un réveil de Jacquard (message non automatique d'auteur jacquard : rappel, routine) : règle A11 inchangée.
  msg('jacquard');
  const c = await agent('lancer_fil', brief('gamma'));
  check('Tour lancé par Jacquard lui-même : pas de suite imposée (rangé sans réveil)', c.status === 200 && suiteDe(c.j.fil) === null, suiteDe(c.j.fil));
  sdb.close();
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv.kill(); await new Promise(r => setTimeout(r, 800)); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
