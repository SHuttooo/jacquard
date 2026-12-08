// Correctifs de la simulation pratique du 01/12/2026 (scénario « simu » du banc réel) :
//  1. un fil qui code ET teste hors projet « code » peut lancer ses tests (executer_code : direct dans le bac à sable en Édition, 07/12) ;
//  2. la conversation principale fait elle-même une recherche web simple (WebSearch/WebFetch) ;
//  3. voir_attente rend aussi rappels, fils de côté, travaux pas finis ou non vérifiés ;
//  4. « mets ce fil de côté » → programmer_rappel avec de_cote=true (consigne de l'outil).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { accesExecution, eleverFil, phraseCarteExecution, texteCarteExecution } from '../server/execution-fil.mjs';
import { complementsBilan, etatTravail, PAS_FINI } from '../server/bilan-attente.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let ok = 0, ko = 0;
const t = (nom, cond, detail = '') => { if (cond) ok++; else { ko++; console.error(`  ✗ ${nom}${detail ? ` — ${detail}` : ''}`); } };
const src = f => readFileSync(join(ROOT, f), 'utf8');

// ---------- 1. Exécution pour un fil de code ----------
const general = { id: 'essai-jacquard', kind: 'general', niveau: 'edition' };
t('projet de code : direct', accesExecution({ projet: { kind: 'code' }, niveau: 'lecture' }).ok === true);
t('Jacquard (racine de l’utilisateur) : direct', accesExecution({ projet: { kind: 'racine', owner_id: 'proprio' }, niveau: 'edition' }).ok === true);
t('projet général, fil en Exécution : direct', accesExecution({ projet: general, niveau: 'execution' }).ok === true);
t('projet général, fil en Édition : direct dans le bac à sable, sans carte (07/12, Q219)', (() => { const a = accesExecution({ projet: general, niveau: 'edition' }); return a.ok === true && a.bac_seul === true && !a.carte && !a.refus; })());
t('projet général, fil en Lecture : refus', !!accesExecution({ projet: general, niveau: 'lecture' }).refus);
t('niveau inconnu : refus', !!accesExecution({ projet: general }).refus);
t('projet sensible : refus, même en code', !!accesExecution({ projet: { kind: 'code', sensible: 1 }, niveau: 'execution' }).refus);
t('projet inconnu : refus', !!accesExecution({ projet: null, niveau: 'execution' }).refus);
t('phrase de la carte : commande et « Exécution »', /Exécution/.test(phraseCarteExecution('python test_textes.py', 'Essai Jacquard')) && /python test_textes\.py/.test(phraseCarteExecution('python test_textes.py')));
t('texte : une seule carte', /seule carte/.test(texteCarteExecution('Q3')) && /déjà/.test(texteCarteExecution('Q3', true)));
{
  const fils = { a: { id: 'a', project_id: 'p', niveau: null }, b: { id: 'b', project_id: 's', niveau: null }, c: { id: 'c', project_id: 'p', incognito: 1 } };
  const projets = { p: { id: 'p', kind: 'general' }, s: { id: 's', kind: 'general', sensible: 1 } };
  const db = { getThread: id => fils[id], getProject: id => projets[id], updateThread: (id, f) => Object.assign(fils[id], f) };
  t('eleverFil : passe le fil en Exécution', eleverFil(db, 'a') && fils.a.niveau === 'execution');
  t('eleverFil : jamais un projet sensible', !eleverFil(db, 'b') && fils.b.niveau === null);
  t('eleverFil : jamais un fil incognito', !eleverFil(db, 'c') && !fils.c.niveau);
  t('eleverFil : fil inconnu', !eleverFil(db, 'zz') && !eleverFil(db, null));
}
{
  const r = src('server/routes-agents.mjs');
  t('executer : décision par accesExecution (plus de refus « réservée aux projets de code »)', /accesExecution\(\{ projet: pj, niveau:/.test(r) && !/réservée aux projets de code \(et à Jacquard\)/.test(r));
  t('executer : carte « elever_fil » déposée une seule fois par fil', /elever_fil: true/.test(r) && /"elever_fil":true%/.test(r));
  const i = src('server/index.mjs');
  t('rejeu de la carte : le fil passe en Exécution', /if \(b\.elever_fil\) eleverFil\(db, ctx\.thread_id\)/.test(i));
  const m = src('server/mcp.mjs');
  t('rôle « fil » : executer_code', /fil: \[\.\.\.BASE, [^\]]*'executer_code'/.test(m));
  t('executer_code : consigne « lance tes tests » ; Édition direct dans le bac à sable', /LANCE-LES/.test(m) && /fil en Édition : direct aussi, dans le bac à sable/.test(m) && !/UNE carte « Exécution pour ce fil »/.test(m));
  t('executer : hors bac à sable (le PC), toujours une carte ; suppression et « ask » du garde : carte', /const horsBac = choixEx\.executeur\.carte === 'toujours';/.test(r) && /if \(DIFFERE && \(o\.permissionDecision === 'ask' \|\| suppr \|\| horsBac\)\)/.test(r) && /choixEx\.executeur\.carte === 'toujours' && !choixEx\.accorde/.test(r));
  t('executer : le refus du garde reste un refus, avant tout', /if \(o\.permissionDecision === 'deny'\) return json\(res, 403/.test(r));
}
// ---------- 2. Recherche web simple par la conversation principale ----------
{
  const r = src('server/runner.mjs');
  t('conversation principale : WebSearch et WebFetch', /thread\.kind === 'coordinateur' && !task_id \? \['WebSearch', 'WebFetch'\]/.test(r));
  const c = src('server/contexte.mjs');
  t('consigne : recherche web simple faite soi-même', /Une recherche web simple[^\n]*WebSearch[^\n]*sans lancer de fil/.test(c));
  t('consigne : plus de « pas de web »', !/de web ni d'exécution/.test(c));
  t('consigne : la recherche LONGUE reste déléguée', /pas de recherche longue/.test(c));
}
// ---------- 3. Bilan : rappels, fils de côté, travaux pas finis ----------
t('PAS_FINI : « Statut : PAS FINI »', PAS_FINI.test('Bilan…\nStatut : PAS FINI'));
t('PAS_FINI : « ne sont donc pas vérifiés »', PAS_FINI.test('Ils ne sont donc pas vérifiés.'));
t('PAS_FINI : « je n\'ai pas pu les lancer »', PAS_FINI.test("mais je n'ai pas pu les lancer : aucun outil"));
t('PAS_FINI : pas une phrase ordinaire', !PAS_FINI.test('Les tests passent : 7 réussis, 0 échoué. Statut : FINI'));
t('etatTravail : le dernier message ne dit rien, le bilan d\'avant est pas fini', etatTravail([{ content: 'Fil mis de côté.' }, { content: 'Statut : PAS FINI' }]).pas_fini === true);
t('etatTravail : tests verts ensuite = fini', etatTravail([{ content: 'Tests lancés.', meta: JSON.stringify({ fin: { tests: 'vert' } }) }, { content: 'Statut : PAS FINI' }]).pas_fini === false);
t('etatTravail : meta fin pas_fini', etatTravail([{ content: 'bilan', meta: { fin: { statut: 'pas_fini' } } }]).pas_fini === true);
{
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT, title TEXT, kind TEXT, archive INTEGER DEFAULT 0, updated_at TEXT, de_cote_jusqua TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, role TEXT, content TEXT, meta TEXT, created_at TEXT);
    CREATE TABLE rappels (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, thread_id TEXT NOT NULL, quand TEXT NOT NULL, texte TEXT NOT NULL, agir INTEGER NOT NULL DEFAULT 0, fait INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);`);
  const now = Date.parse('2026-12-01T01:00:00Z'), iso = h => new Date(now + h * 3600e3).toISOString();
  const th = raw.prepare(`INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)`);
  th.run('code', 'essai-jacquard', 'Dans le dossier code du projet', 'fil', 0, iso(-0.5), iso(7));
  th.run('coord', 'jacquard', 'Jacquard', 'coordinateur', 0, iso(-0.1), null);
  th.run('vieux', 'essai-jacquard', 'Vieux fil', 'fil', 0, iso(-100), null);
  th.run('autre', 'perso-autre', 'Fil d’un autre compte', 'fil', 0, iso(-0.2), iso(5));
  th.run('fini', 'essai-jacquard', 'Fil fini', 'fil', 0, iso(-0.3), null);
  const msg = raw.prepare(`INSERT INTO messages (thread_id, role, content, meta, created_at) VALUES (?, ?, ?, ?, ?)`);
  msg.run('code', 'assistant', "J'ai ajouté slugifier, mais je n'ai pas pu les lancer.\nStatut : PAS FINI", null, iso(-0.6));
  msg.run('code', 'assistant', 'Fil mis de côté. Je te le rappelle à 9 h.', null, iso(-0.5));
  msg.run('coord', 'assistant', 'Ces prix ne sont pas vérifiés : non vérifié', null, iso(-0.1));
  msg.run('vieux', 'assistant', 'Statut : PAS FINI', null, iso(-100));
  msg.run('autre', 'assistant', 'Statut : PAS FINI', null, iso(-0.2));
  msg.run('fini', 'assistant', 'Tests : 7 réussis. Statut : FINI', null, iso(-0.3));
  const rp = raw.prepare(`INSERT INTO rappels (owner, thread_id, quand, texte, agir, fait, created_at) VALUES ('proprio', ?, ?, ?, 0, ?, ?)`);
  rp.run('code', iso(7), 'Reprendre slugifier : lancer les tests', 0, iso(-0.5));
  rp.run('code', iso(-2), 'Rappel déjà fait', 1, iso(-3));
  rp.run('autre', iso(3), 'Rappel d’un autre compte', 0, iso(-0.2));
  const memeCompte = p => p !== 'perso-autre';
  const b = complementsBilan({ raw, memeCompte, nomProjet: id => ({ 'essai-jacquard': 'Essai Jacquard' })[id] || id, now });
  t('bilan : le rappel à venir', b.rappels.length === 1 && /slugifier/.test(b.rappels[0].texte) && b.rappels[0].lien === '#/p/essai-jacquard/t/code', JSON.stringify(b.rappels));
  t('bilan : le fil mis de côté', b.de_cote.length === 1 && b.de_cote[0].fil === 'Dans le dossier code du projet' && b.de_cote[0].projet === 'Essai Jacquard', JSON.stringify(b.de_cote));
  t('bilan : le travail pas fini (slugifier non testée)', b.pas_fini.length === 1 && /pas pu les lancer/.test(b.pas_fini[0].ce_qui_reste), JSON.stringify(b.pas_fini));
  t('bilan : ni coordinateur, ni vieux fil, ni fil fini, ni autre compte', !b.pas_fini.some(x => /Jacquard$|Vieux|fini|autre/i.test(x.fil)));
  t('bilan : consigne de citer le tout', /rappels à venir/.test(b.bilan));
  const sansCol = new DatabaseSync(':memory:');
  sansCol.exec(`CREATE TABLE threads (id TEXT, project_id TEXT, title TEXT, kind TEXT, archive INTEGER, updated_at TEXT); CREATE TABLE messages (id INTEGER, thread_id TEXT, role TEXT, content TEXT, meta TEXT, created_at TEXT);`);
  const b2 = complementsBilan({ raw: sansCol, now });
  t('bilan : base sans table rappels ni colonne de_cote_jusqua → listes vides', b2.rappels.length === 0 && b2.de_cote.length === 0 && b2.pas_fini.length === 0);
}
{
  const r = src('server/routes-agents.mjs');
  t('voir_attente : compléments du bilan (vue par défaut)', /Object\.assign\(l, complementsBilan\(/.test(r));
  t('voir_attente : description des compléments', /pas_fini \(travaux pas finis ou non vérifiés/.test(src('server/mcp-socle.mjs')));
  t('consigne du bilan pour la conversation principale', /voir_attente rend aussi les rappels à venir, les fils mis de côté/.test(src('server/contexte.mjs')));
}
// ---------- 4. « Mets ce fil de côté » ----------
t('programmer_rappel : de_cote obligatoire pour « mets de côté »', /mets \(ce fil\) de côté[^"]*de_cote=true OBLIGATOIRE/.test(src('server/mcp.mjs')));

console.log(`test-simu-fix : ${ok} réussis, ${ko} échoué(s)`);
process.exit(ko ? 1 : 0);
