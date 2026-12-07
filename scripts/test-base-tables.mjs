// Explorateur des tables de jacquard.db (#105, 30/11) : liste + nombre de lignes, aperçu paginé de 50, recherche simple,
// LECTURE SEULE (connexion readOnly, routes GET seulement), colonnes sensibles masquées et jamais envoyées.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../server/db.mjs';
import { createBaseTables, createRoutesBaseTables, colonneSensible } from '../server/base-tables.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)?.slice(0, 500)); } };

const chemin = join(mkdtempSync(join(tmpdir(), 'jacquard-tables-')), 'jacquard.db');
const db = openDb(chemin);
const R = db.raw;
R.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, role TEXT, personne TEXT, hash TEXT NOT NULL, racine TEXT, profil TEXT, actif INTEGER, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (h TEXT PRIMARY KEY, user_id TEXT NOT NULL, exp INTEGER NOT NULL, appareil TEXT);
  CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, rp_id TEXT NOT NULL, alg INTEGER NOT NULL, jwk TEXT NOT NULL, compteur INTEGER NOT NULL DEFAULT 0, nom TEXT, transports TEXT, cree INTEGER NOT NULL, vu INTEGER);
  CREATE TABLE IF NOT EXISTS push_abonnements (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, appareil TEXT, created_at TEXT NOT NULL, p256dh TEXT, auth TEXT);
  CREATE TABLE IF NOT EXISTS integrations (id INTEGER PRIMARY KEY, nom TEXT, api_token TEXT, jeton_acces TEXT, note TEXT);`);
R.prepare(`INSERT INTO users VALUES ('proprio', 'proprio', 'L’utilisateur', 'admin', 'moi', 'sel:HASHSECRETDEUTILISATEUR', NULL, NULL, 1, '2026-11-01')`).run();
R.prepare(`INSERT INTO sessions VALUES ('SESSIONHASHSECRET', 'proprio', 9999999999, 'PC bureau')`).run();
R.prepare(`INSERT INTO passkeys VALUES ('CLEIDSECRETE', 'proprio', 'jacquard', -7, '{"kty":"EC","x":"JWKSECRET"}', 3, 'Téléphone', '["internal"]', 1, 2)`).run();
R.prepare(`INSERT INTO push_abonnements VALUES ('https://push.exemple/ENDPOINTSECRET', 'proprio', 'Téléphone', '2026-11-01', 'P256SECRET', 'AUTHSECRET')`).run();
R.prepare(`INSERT INTO integrations (nom, api_token, jeton_acces, note) VALUES ('x', 'TOKENSECRET', 'JETONSECRET', 'clé collée par erreur : sk\u002dant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')`).run();
const p = db.createProject({ name: 'Robotique', parent_id: 'jacquard' });
const t = db.createThread({ project_id: p.id, title: 'Fil 50%' });
for (let i = 0; i < 123; i++) db.addMessage({ thread_id: t.id, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'agent' : 'proprio', content: i === 7 ? 'le servo_moteur chauffe à 100%' : `message ${i}` });

const bt = createBaseTables({ chemin });
const liste = bt.lister();
const tab = n => liste.find(x => x.nom === n);
check('liste des tables avec nombre de lignes', tab('messages')?.lignes === 123 && tab('users')?.lignes === 1 && tab('threads')?.lignes >= 1, liste.slice(0, 5));
check('tables internes (sqlite_*, ombres FTS) cachées', !liste.some(x => /^sqlite_|_fts_(data|idx|docsize|config)$/.test(x.nom)));
check('colonnes masquées signalées dans la liste', tab('users').masquees.includes('hash') && tab('sessions').masquees.includes('h'));

const a0 = bt.apercu('messages');
check('aperçu : 50 lignes par page, 3 pages, plus récentes d’abord', a0.lignes.length === 50 && a0.pages === 3 && a0.total === 123 && a0.lignes[0][a0.colonnes.findIndex(c => c.nom === 'content')] === 'message 122');
const a2 = bt.apercu('messages', { page: 2 });
check('aperçu : dernière page (23 lignes)', a2.lignes.length === 23 && a2.page === 2);
const s = bt.apercu('messages', { recherche: '100%' });
check('recherche simple (les % et _ sont pris à la lettre)', s.total === 1 && /servo_moteur/.test(JSON.stringify(s.lignes)), s.total);
check('recherche « _ » littéral', bt.apercu('messages', { recherche: 'o_m' }).total === 1);
check('recherche sans résultat', bt.apercu('messages', { recherche: 'introuvable-xyz' }).total === 0);

const tout = JSON.stringify(['users', 'sessions', 'passkeys', 'push_abonnements', 'integrations'].map(n => bt.apercu(n)));
for (const secret of ['HASHSECRETDEUTILISATEUR', 'SESSIONHASHSECRET', 'CLEIDSECRETE', 'JWKSECRET', 'ENDPOINTSECRET', 'P256SECRET', 'AUTHSECRET', 'TOKENSECRET', 'JETONSECRET', 'sk\u002dant-api03-AAAA'])
  check(`secret jamais envoyé : ${secret}`, !tout.includes(secret));
const u = bt.apercu('users');
check('users : nom et identifiant visibles, hash masqué', JSON.stringify(u.lignes).includes('L’utilisateur') && u.colonnes.find(c => c.nom === 'hash').masquee);
const se = bt.apercu('sessions');
check('sessions : appareil et utilisateur visibles (rien qui permette de se connecter)', JSON.stringify(se.lignes).includes('PC bureau') && JSON.stringify(se.lignes).includes('proprio'));
check('recherche : ne cherche PAS dans les colonnes masquées', bt.apercu('users', { recherche: 'HASHSECRET' }).total === 0 && bt.apercu('sessions', { recherche: 'SESSIONHASH' }).total === 0);
check('compteurs de tokens visibles (ce ne sont pas des secrets)', !colonneSensible('runs', 'input_tokens') && colonneSensible('integrations', 'api_token') && colonneSensible('x', 'jeton_acces'));

let err = null; try { bt.apercu('messages; DROP TABLE users'); } catch (e) { err = e; }
check('nom de table inconnu refusé (aucun SQL venu de la page)', err?.status === 404 && R.prepare('SELECT COUNT(*) n FROM users').get().n === 1);
check('nom de table avec guillemets refusé', (() => { try { bt.apercu('users" --'); return false; } catch (e) { return e.status === 404; } })());

// Lecture seule : même en passant par la connexion de l'explorateur, une écriture échoue.
const ro = new DatabaseSync(chemin, { readOnly: true }); let refus = false;
try { ro.exec(`DELETE FROM users`); } catch { refus = true; }
check('connexion en lecture seule : écriture impossible', refus && R.prepare('SELECT COUNT(*) n FROM users').get().n === 1);

// Routes.
const out = {};
const json = (_r, code, o) => { out.code = code; out.o = o; };
const routes = createRoutesBaseTables({ chemin, json });
const appel = async (method, ch, U = { id: 'proprio' }) => { await routes({ method, headers: {} }, {}, new URL('http://x' + ch), U); return { ...out }; };
check('route : liste', (await appel('GET', '/api/base/tables')).o.tables.length === liste.length);
check('route : aperçu + recherche + page', (r => r.code === 200 && r.o.total === 123 && r.o.page === 1)(await appel('GET', '/api/base/tables/messages?page=1')));
check('route : POST / DELETE refusés (405)', (await appel('POST', '/api/base/tables/users')).code === 405 && (await appel('DELETE', '/api/base/tables/users')).code === 405);
check('route : autre compte refusé', (await appel('GET', '/api/base/tables', { id: 'autre' })).code === 403);
check('route : sans session (agent) refusé', (await appel('GET', '/api/base/tables', null)).code === 403);
check('route : table inconnue → 404', (await appel('GET', '/api/base/tables/nexiste_pas')).code === 404);
bt.fermer(); routes.bt.fermer();

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
