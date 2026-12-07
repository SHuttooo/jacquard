// Déploiement par l'agent sur l'accord écrit de l’utilisateur (« ok next », 29/11) : reconnaissance de la phrase, accord lié à
// next et à un fil, un seul usage, vérification par l'hôte (accord + message dans la base), demande du noyau
// « accord_fil » qui ne s'applique jamais sans cette vérification. Dépôt et base jetables.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { normaliser, estPhraseAccord, reglagesAccord, createAccords, verifierAccordHote, messageDeLAccord } from '../server/accord-deploiement.mjs';
import { createMisesAJour } from '../server/mises-a-jour.mjs';
import { createPromotion } from '../server/promotion.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const T = mkdtempSync(join(tmpdir(), 'jacquard-accord-'));

// ---------- Phrase ----------
check('« OK next ! » = « ok next »', estPhraseAccord('OK next !', ['ok next']) && normaliser('  Ok   NEXT.  ') === 'ok next');
check('Phrase en première ligne, suite libre', estPhraseAccord('ok next\net je ne veux plus faire Appliquer', ['ok next']));
check('Phrase ailleurs qu\'en première ligne : pas un accord', !estPhraseAccord('je pense que\nok next', ['ok next']));
check('« ok next ? » sans plus : accord (ponctuation ignorée), « pas ok next » : non', estPhraseAccord('ok next ?', ['ok next']) && !estPhraseAccord('pas ok next', ['ok next']));
check('Accents ignorés (« ok déploie » = « ok deploie »)', estPhraseAccord('Ok déploie', ['ok deploie']));
let r = reglagesAccord("accord_deploiement:\n  phrases: ['ok', 'go go go']\n  validite_h: 500\n");
check('Phrases trop courtes écartées, validité bornée', r.phrases.join() === 'ok,go go go' && r.validite_h === 24 && r.actif, JSON.stringify(r));
r = reglagesAccord("accord_deploiement:\n  phrases: ['ok']\n");
check('Que des phrases trop courtes : phrase par défaut', r.phrases.join() === 'ok next', JSON.stringify(r));
{ const r = reglagesAccord('noyau: []'); check('Sans section : « ok next », 24 h, actif, mode ok_next (P2 du 02/12 inactif)', JSON.stringify({ phrases: r.phrases, validite_h: r.validite_h, actif: r.actif, mode: r.mode }) === JSON.stringify({ phrases: ['ok next'], validite_h: 24, actif: true, mode: 'ok_next' })); }
check('actif: false coupe', reglagesAccord('accord_deploiement:\n  actif: false\n').actif === false);

// ---------- Accords ----------
let maintenant = Date.parse('2026-11-29T18:00:00Z'); let head = 'a'.repeat(40);
const reg = { phrases: ['ok next'], validite_h: 24, actif: true };
let reglages = reg;
const A = createAccords({ dir: join(T, 'dep'), reglages: () => reglages, nextHead: () => head, maintenant: () => maintenant });
check('Message d\'un autre que l’utilisateur : aucun accord', A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'jacquard', texte: 'ok next' }) === null);
check('Hors projet Jacquard — évolution : aucun accord', A.noter({ thread_id: 'f1', project_id: 'perso', user: 'proprio', texte: 'ok next' }) === null);
check('Autre texte : aucun accord', A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'proprio', texte: 'ok, on verra demain' }) === null);
let v = A.verifierPourDeployer('f1', { from: 'jacquard-next' });
check('Sans accord : refus qui dit d\'attendre l’utilisateur', !v.ok && v.attendre && /ok next/.test(v.erreur), v.erreur);
check('Depuis un autre projet : refus', !A.verifierPourDeployer('f1', { from: 'perso' }).ok);
const a1 = A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'proprio', texte: 'Ok next\nmerci' });
check('Accord noté avec le commit de next', a1 && a1.commit === head && a1.statut === 'libre' && a1.phrase === 'ok next', JSON.stringify(a1));
check('L\'accord d\'un fil ne vaut pas pour un autre fil', !A.verifierPourDeployer('f2', { from: 'jacquard-next' }).ok);
v = A.verifierPourDeployer('f1', { from: 'jacquard-next' });
check('Accord valable dans son fil', v.ok && v.accord.id === a1.id);
head = 'b'.repeat(40);
v = A.verifierPourDeployer('f1', { from: 'jacquard-next' });
check('next a bougé après l\'accord : refus, redemander', !v.ok && v.attendre && /a changé/.test(v.erreur), v.erreur);
const a2 = A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'proprio', texte: 'ok next' });
check('Nouvel accord : l\'ancien est remplacé', A.lire(a1.id).statut === 'remplace' && A.verifierPourDeployer('f1', { from: 'jacquard-next' }).accord.id === a2.id);
A.utiliser(a2.id, { tache: 'X' });
check('Un accord = un déploiement', !A.verifierPourDeployer('f1', { from: 'jacquard-next' }).ok && A.lire(a2.id).statut === 'utilise');
const a3 = A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'proprio', texte: 'ok next' });
maintenant += 25 * 3600e3;
check('Accord périmé après 24 h', !A.verifierPourDeployer('f1', { from: 'jacquard-next' }).ok);
maintenant -= 25 * 3600e3;
reglages = { ...reg, actif: false };
check('Mécanisme coupé : refus', !A.verifierPourDeployer('f1', { from: 'jacquard-next' }).ok && A.noter({ thread_id: 'f1', project_id: 'jacquard-next', user: 'proprio', texte: 'ok next' }) === null);
reglages = reg;

// ---------- Vérification par l'hôte ----------
const acc = { ...A.lire(a3.id) };
const dem = { id: 'N1', statut: 'accord_fil', accord: acc.id, cible: acc.commit };
const msg = { thread_id: 'f1', role: 'user', author: 'proprio', content: 'ok next', created_at: acc.le };
const H = o => verifierAccordHote({ demande: dem, accord: acc, message: msg, reglages: reg, maintenant: Date.parse(acc.le) + 60e3, ...o });
check('Hôte : accord + message valides', H({}) === null, H({}));
check('Hôte : sans message dans la base, refus', !!H({ message: null }));
check('Hôte : message d\'un agent, refus', !!H({ message: { ...msg, author: 'jacquard' } }));
check('Hôte : message sans la phrase, refus', !!H({ message: { ...msg, content: 'pas encore' } }));
check('Hôte : accord pour un autre commit, refus', !!H({ demande: { ...dem, cible: 'c'.repeat(40) } }));
check('Hôte : autre accord que celui de la demande, refus', !!H({ demande: { ...dem, accord: 'A1' } }));
check('Hôte : accord trop ancien, refus', !!H({ maintenant: Date.parse(acc.le) + 30 * 3600e3 }));
check('Hôte : mécanisme coupé, refus', !!H({ reglages: { ...reg, actif: false } }));
check('Hôte : demande signée classique ignorée ici', !!H({ demande: { ...dem, statut: 'signee' } }));
// Base jetable
const dbPath = join(T, 'jacquard.db');
const db = new DatabaseSync(dbPath);
db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, thread_id TEXT, role TEXT, author TEXT, model TEXT, content TEXT, thinking TEXT, meta TEXT, created_at TEXT)`);
const ins = (th, author, content, at) => db.prepare(`INSERT INTO messages (uid, thread_id, role, author, content, created_at) VALUES (?, ?, 'user', ?, ?, ?)`).run(String(Math.random()), th, author, content, at);
ins('f1', 'jacquard', 'ok next', acc.le);
check('Base : message d\'agent non retenu', (await messageDeLAccord(dbPath, acc)) === null);
ins('f1', 'proprio', 'OK next\net merci', new Date(Date.parse(acc.le) + 120e3).toISOString());
const trouve = await messageDeLAccord(dbPath, acc);
check('Base : message de l’utilisateur retrouvé (même arrivé après, depuis la file)', trouve && trouve.author === 'proprio' && verifierAccordHote({ demande: dem, accord: acc, message: trouve, reglages: reg, maintenant: Date.parse(acc.le) + 5 * 60e3 }) === null);
db.close();

// ---------- Promotion : demande du noyau « accord_fil » ----------
const R = join(T, 'depot'); mkdirSync(R);
const g = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...a], { cwd: R, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ecrire = (f, s) => { mkdirSync(join(R, f, '..'), { recursive: true }); writeFileSync(join(R, f), s); };
g('init', '-q', '-b', 'master');
ecrire('.gitignore', 'data/\n'); ecrire('t.mjs', "console.log('1 réussis');\n");
ecrire('server/garde.mjs', '// v1\n'); ecrire('server/a.mjs', 'export const a = 1;\n');
ecrire('config/protege.yaml', "noyau:\n  - '^server/garde\\.mjs$'\n  - '^deploy/nas/Dockerfile$'\n");
ecrire('deploy/nas/Dockerfile', 'FROM node\n');
g('add', '-A'); g('commit', '-q', '-m', 'Départ'); g('branch', 'next');
g('checkout', '-q', 'next'); ecrire('server/a.mjs', 'export const a = 2;\n'); ecrire('server/garde.mjs', '// v2\n'); ecrire('deploy/nas/Dockerfile', 'FROM node:24\n'); g('add', '-A'); g('commit', '-q', '-m', 'Lot'); g('checkout', '-q', 'master');
const cible = g('rev-parse', 'next');
const dataDir = join(R, 'data'); mkdirSync(dataDir, { recursive: true });
const cfg = { mises_a_jour: { tests_appliquer: ['node t.mjs'], essai_demarrage: false } };
const maj = createMisesAJour({ root: R, dataDir, getConfig: () => cfg, journal: () => {} });
const promo = createPromotion({ maj, root: R, dataDir, journal: () => {}, verifierPhrase: () => false, redemarrer: () => {} });
const tch = promo.appliquer({ source: cible, par: 'proprio (accord écrit A9)', accord: 'A9' });
await promo.attendre();
const t = promo.etatTache();
const d = promo.demandes()[0];
check('Appliquer sur accord : hors noyau en service, noyau en « accord_fil »', t.statut === 'reussi' && d && d.statut === 'accord_fil' && d.accord === 'A9' && d.cible === cible && g('show', 'HEAD:server/a.mjs').includes('a = 2') && g('show', 'HEAD:server/garde.mjs').includes('v1'), JSON.stringify({ t, d: d && { ...d, diff: undefined } }));
check('Demande : reconstruction de l\'image annoncée par l\'hôte', d.reconstruire && /reconstruite par l’hôte/.test(d.resume));
let refus = null; try { promo.executerNoyau(promo.lireDemande(d.id), null); } catch (e) { refus = e; }
check('Noyau « accord_fil » jamais appliqué sans vérification de l\'hôte', refus && refus.code === 403 && promo.lireDemande(d.id).statut === 'refusee' && g('show', 'HEAD:server/garde.mjs').includes('v1'));
// Nouvelle demande, cette fois vérifiée par l'hôte
promo.appliquer({ source: cible, par: 'x', accord: 'A10' }); await promo.attendre();
const d2 = promo.demandes().find(x => x.accord === 'A10');
let r2 = null; try { r2 = promo.executerNoyau(d2 || {}, null, { accordVerifie: true }); } catch (e) { r2 = e; }
check('Noyau « accord_fil » vérifié : appliqué (garde v2 en service)', d2 && r2?.statut === 'appliquee' && g('show', 'HEAD:server/garde.mjs').includes('v2') && /accord écrit A10/.test(g('log', '-4', '--format=%s')), r2?.message || JSON.stringify(d2 && { ...d2, diff: undefined }));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
