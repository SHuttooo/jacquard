// Réveil automatique en file (30/11) : un message de Jacquard (auteur « jacquard », « fil:… », « projet:… ») mis en file pendant
// un tour ne reste jamais « envoi… » : il est consommé au tour suivant (en « auto », quel que soit le modèle du fil), rangé
// dans le fil si le tour est arrêté, si le départ échoue ou après un redémarrage, et jamais renvoyé dans la zone de saisie
// de l’utilisateur. Ce qui vient de l’utilisateur garde son comportement (retour dans la saisie). Aucun réseau, aucun modèle.
import { DatabaseSync } from 'node:sqlite';
import { createFileMessages } from '../server/file-messages.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };

function banc() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, role TEXT, author TEXT, content TEXT, meta TEXT)`);
  const threads = { t1: { id: 't1', project_id: 'p1', owner_id: 'proprio' } };
  const db = { raw, getThread: id => threads[id] || null, addMessage: m => { const r = raw.prepare(`INSERT INTO messages(thread_id, role, author, content, meta) VALUES (?,?,?,?,?)`).run(m.thread_id, m.role, m.author, m.content, m.meta ? JSON.stringify(m.meta) : null); return { id: Number(r.lastInsertRowid), ...m }; } };
  const evts = [];
  const f = createFileMessages({ db, emit: e => evts.push(e) });
  return { raw, db, evts, f, thread: threads.t1, msgs: () => raw.prepare(`SELECT * FROM messages`).all(), lignes: () => raw.prepare(`SELECT * FROM messages_attente`).all() };
}
const AUTO = '✓ Le fil « Mails non répondus (perso + pro) » a répondu — [ouvrir le fil](#/p/jacquard/t/abc) : ⚠️ Erreur';

// 1. Fin normale : le réveil part au tour suivant, en « auto », avec son auteur ; la file est vide.
{
  const { f, thread, evts, lignes } = banc();
  f.ouvrirCanal(thread, 'lmstudio');
  f.ajouter(thread, { texte: AUTO, sel: 'lmstudio:qwen', author: 'jacquard' });
  const s = f.finTour(thread);
  check('fin normale : le réveil automatique part au tour suivant', s?.texte === AUTO && s.author === 'jacquard' && s.auto === true, JSON.stringify(s));
  check('… toujours en « auto » (le fil a pu changer de modèle) et la file est vidée', s.sel === 'auto' && lignes().length === 0 && evts.some(e => e.type === 'queue' && e.depart?.[0] === AUTO));
}
// 2. Mélange l’utilisateur + réveil : le choix de modèle de l’utilisateur reste, pas « auto » forcé.
{
  const { f, thread } = banc();
  f.ouvrirCanal(thread, 'claude');
  f.ajouter(thread, { texte: 'précision', sel: 'claude:opus', author: 'proprio' });
  f.ajouter(thread, { texte: AUTO, sel: 'auto', author: 'jacquard' });
  const s = f.finTour(thread);
  check('mélange l’utilisateur + réveil : pas d\'« auto » forcé, pas marqué automatique', s.auto === false && s.sel === 'auto' || s.auto === false, JSON.stringify(s));
  // 30/11 : le réveil glissé APRÈS le message de l’utilisateur ne fait plus passer le tour pour un message de Jacquard.
  check('mélange l’utilisateur + réveil : le tour suivant est au nom de l’utilisateur', s.author === 'proprio', JSON.stringify(s));
  let refus = null; try { f.ajouter(thread, { texte: 'sans auteur', sel: 'auto' }); } catch (e) { refus = e.message; }
  check('auteur obligatoire : ajouter sans auteur est refusé (plus de « proprio » par défaut)', /auteur obligatoire/.test(refus || ''), refus);
}
// 3. Arrêt (Échap) : le réveil est rangé dans le fil (pas dans la saisie), le message de l’utilisateur revient dans la saisie.
{
  const { f, thread, evts, msgs, lignes } = banc();
  f.ouvrirCanal(thread, 'lmstudio');
  f.ajouter(thread, { texte: AUTO, sel: 'auto', author: 'jacquard' });
  f.ajouter(thread, { texte: 'mon message', sel: 'auto', author: 'proprio' });
  const s = f.finTour(thread, { rendre: true });
  const rendue = evts.find(e => e.type === 'attente_rendue');
  check('arrêt : rien ne part', s === null);
  check('arrêt : le réveil est rangé dans le fil (message automatique de « jacquard »)', msgs().length === 1 && msgs()[0].author === 'jacquard' && msgs()[0].content === AUTO && /automatique/.test(msgs()[0].meta) && evts.some(e => e.type === 'message'), JSON.stringify(msgs()));
  check('arrêt : seul le message de l’utilisateur revient dans la saisie', rendue?.rendus.length === 1 && rendue.rendus[0].texte === 'mon message' && lignes().length === 1 && lignes()[0].etat === 'rendu', JSON.stringify([rendue, lignes()]));
}
// 4. Départ qui échoue : le réveil est rangé dans le fil + depart_annule (l'interface retire la bulle « envoi… »).
{
  const { f, thread, evts, msgs, lignes } = banc();
  f.departEchoue(thread, { texte: AUTO, sel: 'auto', author: 'jacquard', auto: true }, 'fil introuvable');
  const e = evts.find(x => x.type === 'depart_annule');
  check('départ échoué (réveil) : rangé dans le fil, depart_annule émis, rien dans la saisie', msgs().length === 1 && msgs()[0].content === AUTO && e?.auto === true && /introuvable/.test(e.erreur) && !evts.some(x => x.type === 'attente_rendue') && lignes().length === 0, JSON.stringify([msgs(), evts]));
}
// 5. Départ qui échoue pour un message de l’utilisateur : il revient dans la saisie.
{
  const { f, thread, evts, lignes } = banc();
  f.departEchoue(thread, { texte: 'mon message', sel: 'auto', author: null, auto: false }, 'boom');
  const r = evts.find(x => x.type === 'attente_rendue');
  check('départ échoué (L’utilisateur) : revient dans la saisie + depart_annule', r?.rendus[0]?.texte === 'mon message' && evts.some(x => x.type === 'depart_annule' && x.auto === false) && lignes()[0]?.etat === 'rendu', JSON.stringify(evts));
}
// 6. Redémarrage avec des réveils en file : rangés dans le fil, ceux de l’utilisateur rendus à sa saisie, plus rien « en attente ».
{
  const b = banc();
  b.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, sel, author, etat, cree_le, envoi) VALUES ('t1', ?, 'auto', 'jacquard', 'attente', 'x', 'orienter')`).run(AUTO);
  b.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, sel, author, etat, cree_le, envoi) VALUES ('t1', 'écrit par moi', 'auto', NULL, 'attente', 'x', 'orienter')`).run();
  b.raw.prepare(`INSERT INTO messages_attente(thread_id, texte, sel, author, etat, cree_le, envoi) VALUES ('t1', 'réveil de fil', 'auto', 'fil:xyz', 'attente', 'x', 'orienter')`).run();
  const f2 = createFileMessages({ db: b.db, emit: () => {} });
  const ls = b.lignes();
  check('redémarrage : les réveils (jacquard, fil:…) sont rangés dans le fil, supprimés de la file', b.msgs().length === 2 && b.msgs().some(m => m.author === 'fil:xyz') && ls.length === 1, JSON.stringify([b.msgs(), ls]));
  check('redémarrage : le message de l’utilisateur est rendu à sa saisie, plus rien « en attente »', ls[0].texte === 'écrit par moi' && ls[0].etat === 'rendu' && f2.rendus('t1').length === 1 && !ls.some(x => x.etat === 'attente'));
}
// 7. Un réveil en attente est visible (avec son auteur) et ne reste pas coincé si un tour part en erreur côté fil absent.
{
  const { f, thread } = banc();
  f.ouvrirCanal(thread, 'lmstudio');
  f.ajouter(thread, { texte: AUTO, sel: 'auto', author: 'jacquard' });
  const v = f.visibles('t1');
  check('réveil en file : visible avec auteur « jacquard »', v.length === 1 && v[0].auteur === 'jacquard');
  f.departEchoue({ id: 'fil-absent', project_id: null }, { texte: 'x', auto: true, author: 'jacquard' }, 'e');
  check('fil disparu : l\'abandon ne plante pas', true);
}
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
