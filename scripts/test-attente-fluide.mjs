// Panneau « T'attend » fluide (07/12/2026, Q231/Q230) : chaque demande se règle d'un geste.
//   1. « ok next » n'est jamais demandé à l’utilisateur ; file next pleine → note au journal, aucune demande ;
//   2. une phrase à écrire → champ phrase ; « Copier » la met dans la saisie du fil ; envoyée par l’utilisateur → élément fermé ;
//   3. choix A/B réversible avec recommandation → tranché seul après 10 min, note dans le fil ; irrémédiable : jamais.
// Pur + base SQLite jetable (pas de serveur, pas de modèle).
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createAttente, validerDemande, phraseCitee } from '../server/attente.mjs';
import { createAlerteFilePleine } from '../server/routes-file-next.mjs';
import { choixTranchable, trancherChoixEnAttente, DELAI_CHOIX_MIN } from '../server/choix-auto.mjs';

let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, String(info).slice(0, 300)); } };
const J = x => JSON.stringify(x);

console.log('1. Phrase citée, « ok next »');
t('phrase citée repérée', phraseCitee('Écris « ok noyau garde isolement : bac » dans le fil') === 'ok noyau garde isolement : bac');
t('pas de phrase dans un texte ordinaire', phraseCitee('Installer l’appli de bureau') === null);
t('« ok next » refusé (dans le texte)', /intégration groupée/.test(validerDemande({ type: 'geste', titre: 'Mettre le lot en service', detail: 'écris « ok next » dans le fil du lot' }) || ''));
t('« ok next » refusé (champ phrase)', /intégration groupée/.test(validerDemande({ type: 'accord', titre: 'Valider la mise en service', phrase: 'ok next' }) || ''));
t('phrase dans le texte sans champ phrase → refus explicatif', /champ phrase/.test(validerDemande({ type: 'accord', titre: 'Valider le lot noyau', detail: 'Écris « ok noyau x » dans le fil' }) || ''));
t('phrase dans le champ → acceptée', validerDemande({ type: 'accord', titre: 'Valider le lot noyau', detail: 'Écris « ok noyau x » dans le fil', phrase: 'ok noyau x' }) === null);

const dir = mkdtempSync(join(tmpdir(), 'jacquard-attente-fluide-'));
const db = openDb(join(dir, 'j.db'));
try {
  db.createProject({ id: 'p', name: 'P', parent_id: null });
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER,
    agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const emis = [], prevenus = [];
  const runner = { emit: e => emis.push(e), running: new Set(), enqueue: (...a) => prevenus.push(a), runTurn: async o => { prevenus.push(o); }, logActivity() {} };
  const A = createAttente({ db, runner, reglages: () => ({}) });
  const fil = db.createThread({ project_id: 'p', title: 'Lot noyau' });

  console.log('2. Dépôt avec phrase, fermée quand l’utilisateur l’écrit');
  const sansFil = A.deposer({ type: 'accord', titre: 'Valider le lot noyau', phrase: 'ok noyau x', from: 'p' });
  t('phrase sans fil → refusée', !!sansFil.error && /fil/.test(sansFil.error), J(sansFil));
  const r = A.deposer({ type: 'accord', titre: 'Valider le lot noyau garde', detail: 'Écris « ok noyau garde » dans le fil', phrase: '  ok   noyau garde ', from: 'p', th: fil.id });
  t('déposé', r.id && !r.error, J(r));
  const det = JSON.parse(db.raw.prepare('SELECT detail FROM demandes WHERE id = ?').get(r.id).detail);
  t('phrase gardée, nettoyée', det.phrase === 'ok noyau garde', det.phrase);
  const okNext = A.deposer({ type: 'geste', titre: 'Mettre le lot en service', phrase: 'ok next', from: 'p', th: fil.id });
  t('« ok next » jamais déposé', !!okNext.error && okNext.mal_formee, J(okNext));
  const nPrev = prevenus.length;
  t('un autre message du fil ne ferme rien', J(A.phraseRecue(fil.id, 'ok noyau')) === '[]' && db.raw.prepare('SELECT statut FROM demandes WHERE id = ?').get(r.id).statut === 'ouverte');
  t('la phrase dans un autre fil ne ferme rien', J(A.phraseRecue('autre-fil', 'ok noyau garde')) === '[]');
  const recue = A.phraseRecue(fil.id, '  OK noyau   garde ', { appareil: 'pc' });
  const env = { code: J(recue) === J([r.id]) ? 200 : 0 };
  const apres = db.raw.prepare('SELECT statut, reponse FROM demandes WHERE id = ?').get(r.id);
  t('phrase écrite par l’utilisateur dans le fil → élément fermé « faite »', env.code === 200 && apres.statut === 'faite' && /phrase envoyée par l’utilisateur : « ok noyau garde »/.test(apres.reponse), J({ env, apres }));
  t('pas de second message à l’agent (la phrase elle-même le prévient)', prevenus.length === nPrev);
  t('deuxième envoi : rien de plus', J(A.phraseRecue(fil.id, 'ok noyau garde')) === '[]');
  const sansPhrase = A.deposer({ type: 'geste', titre: 'Installer l’appli de bureau', from: 'p', th: fil.id });
  t('élément sans phrase → 400', A.phraseEnvoyee(sansPhrase.id).code === 400);

  console.log('3. File next pleine : aucune demande');
  const deposes = [], journal = [];
  const fileNext = { pleine: () => ({ pleine: true, n: 4, max: 3, lots: [{ id: 1, titre: 'a', branche: 'x' }], a_part: [] }) };
  const att = { deposer: o => { deposes.push(o); return { id: 999 }; }, ecarter() {} };
  const v = createAlerteFilePleine({ db, fileNext, attente: att, journal: l => journal.push(l), demande: false }).verifier();
  t('demande: false → rien déposé, une note au journal', v.pleine && v.note && deposes.length === 0 && /aucune demande/.test(journal[0] || ''), J({ v, journal }));
  const v2 = createAlerteFilePleine({ db, fileNext, attente: att }).verifier();
  t('défaut inchangé (tests existants)', v2.depose === 999 && deposes.length === 1, J(v2));
  const idx = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  t('serveur : file pleine sans demande', /createAlerteFilePleine\(\{[^\n]*demande: false/.test(idx));
  t('serveur : message de l’utilisateur → phraseRecue ; plus de route qui poste à sa place', /auteurMsg\.parUtilisateur\) \{ try \{ attente\.phraseRecue\(t\.id, b\.text/.test(idx) && !/action === 'phrase'/.test(idx));
  t('serveur : choix tranchés toutes les minutes', /setInterval\([\s\S]{0,200}trancherChoixEnAttente/.test(idx));
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  t('interface : « Copier » met la phrase dans la saisie, rien n’est posté pour l’utilisateur', /data-att-copier-phrase/.test(app) && !/data-att-phrase/.test(app) && /i\.value = d\.phrase/.test(app));

  console.log('4. Choix tranché seul après 10 min');
  const NOW = Date.parse('2026-12-07T13:00:00Z'), il = min => new Date(NOW - min * 60e3).toISOString();
  const opts = [{ titre: 'Garder la version actuelle' }, { titre: 'Passer à la nouvelle version' }];
  t('délai = 10 min', DELAI_CHOIX_MIN === 10);
  t('récent → attend', !choixTranchable({ options: opts, recommande: 2 }, { cree_le: il(5), maintenant: NOW }).ok);
  t('10 min, réversible, recommandé → tranché', J(choixTranchable({ options: opts, recommande: 2 }, { cree_le: il(11), maintenant: NOW })) === J({ ok: true, option: 2 }));
  t('sans recommandation → jamais', !choixTranchable({ options: opts }, { cree_le: il(60), maintenant: NOW }).ok);
  t('déjà répondu → rien', !choixTranchable({ options: opts, recommande: 1, reponse: '1' }, { cree_le: il(60), maintenant: NOW }).ok);
  t('irrémédiable (drapeau) → jamais', !choixTranchable({ options: opts, recommande: 1, irremediable: true }, { cree_le: il(60), maintenant: NOW }).ok);
  t('fil en attente (attend) → jamais', !choixTranchable({ options: opts, recommande: 1, attend: true }, { cree_le: il(60), maintenant: NOW }).ok);
  t('irrémédiable (texte : supprimer) → jamais', !choixTranchable({ question: 'Supprimer définitivement les sauvegardes ?', options: [{ titre: 'Supprimer' }, { titre: 'Garder' }], recommande: 1 }, { cree_le: il(60), maintenant: NOW }).ok);

  // Cartes réelles : la même forme que routes-agents (message meta.choix + demande « choix:<id> »).
  const fermees = [];
  const demande = { fermer: (cle, statut, reponse, app) => { const x = db.raw.prepare(`UPDATE demandes SET statut = ?, reponse = ? WHERE cle = ? AND statut = 'ouverte'`).run(statut, reponse, cle); fermees.push(cle); return x.changes > 0; } };
  const carte = (choix, minutes) => {
    const m = db.addMessage({ thread_id: fil.id, role: 'user', author: 'jacquard', content: `❓ ${choix.question || 'Choix'}`, meta: { choix: { reponse: null, ...choix } } });
    db.raw.prepare(`INSERT INTO demandes (cle, type, owner, project_id, thread_id, titre, statut, cree_le) VALUES (?, 'choix', 'proprio', 'p', ?, ?, 'ouverte', ?)`).run(`choix:${m.id}`, fil.id, choix.question || 'Choix', il(minutes));
    return m.id;
  };
  const m1 = carte({ question: 'Quelle version garder ?', options: opts, recommande: 2, continue_sur: 2 }, 12);
  const m2 = carte({ question: 'Quelle version garder (récent) ?', options: opts, recommande: 2 }, 3);
  const m3 = carte({ question: 'Supprimer les anciennes sauvegardes ?', options: [{ titre: 'Supprimer' }, { titre: 'Garder' }], recommande: 1, attend: true, irremediable: true }, 30);
  const faits = trancherChoixEnAttente({ db, demande, runner, maintenant: NOW });
  t('seule la carte réversible de plus de 10 min est tranchée', J(faits.map(f => f.message)) === J([m1]), J(faits));
  const meta1 = JSON.parse(db.raw.prepare('SELECT meta FROM messages WHERE id = ?').get(m1).meta);
  t('carte : réponse = option recommandée, marquée auto', meta1.choix.auto === true && /^2\. Passer à la nouvelle version/.test(meta1.choix.reponse), J(meta1.choix));
  t('demande fermée « repondue »', db.raw.prepare('SELECT statut FROM demandes WHERE cle = ?').get(`choix:${m1}`).statut === 'repondue');
  const note = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'evenement' ORDER BY id DESC LIMIT 1`).get(fil.id);
  t('note dans le fil', /Sans réponse en 10 min : option 2/.test(note?.content || ''), note?.content);
  t('les autres restent ouvertes', ['ouverte', 'ouverte'].join() === [m2, m3].map(id => db.raw.prepare('SELECT statut FROM demandes WHERE cle = ?').get(`choix:${id}`).statut).join());
  t('deuxième passage : rien de plus', trancherChoixEnAttente({ db, demande, runner, maintenant: NOW }).length === 0);
} finally { try { db.raw.close?.(); } catch {} rmSync(dir, { recursive: true, force: true }); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
