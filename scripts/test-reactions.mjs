// Réactions (1/12) : 👀 posée sur le message de l’utilisateur quand un tour dure ; ✅ à la fin d'un tour réussi, 👀 seulement
// retirée sinon ; tour bref : rien ; outil reagir (emojis permis, dernier message de l’utilisateur du fil).
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { brancherReactions, poserReaction, retirerReaction, reagir, basculerReaction, REACTIONS_MAX } from '../server/reactions.mjs';
let ok = 0, ko = 0;
const vrai = (c, m, i = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, i); } };
const R = new DatabaseSync(':memory:');
R.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id TEXT, role TEXT, author TEXT, content TEXT, meta TEXT)`);
R.exec(`CREATE TABLE tours (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, etat TEXT)`);
R.prepare(`INSERT INTO messages(id, thread_id, role, author, content, meta) VALUES (1, 'f', 'user', 'proprio', 'fais X', NULL), (2, 'f', 'assistant', 'claude', 'ok', NULL), (3, 'f', 'user', 'proprio', 'et Y', '{"lu_en_route":true}'), (4, 'g', 'user', 'proprio', 'Z', NULL)`).run();
const bus = new EventEmitter(), evs = [];
brancherReactions({ db: { raw: R }, bus, emit: e => evs.push(e), delaiMs: 80 });
const meta = id => JSON.parse(R.prepare(`SELECT meta FROM messages WHERE id = ?`).get(id).meta || '{}');
const emojis = id => (meta(id).reactions || []).map(r => r.e).join('');
const attendre = ms => new Promise(r => setTimeout(r, ms));
vrai(JSON.stringify(retirerReaction(poserReaction({}, '👀'), '👀')) === '{}', 'poser puis retirer : rien ne reste');
bus.emit('ev', { type: 'busy', thread_id: 'f', busy: true }); await attendre(30); bus.emit('ev', { type: 'busy', thread_id: 'f', busy: false }); await attendre(120);
vrai(!meta(3).reactions && !evs.length, 'tour bref : aucune réaction');
bus.emit('ev', { type: 'busy', thread_id: 'f', busy: true }); await attendre(150);
vrai(emojis(3) === '👀' && meta(3).lu_en_route === true && !meta(1).reactions && evs.some(e => e.type === 'message_maj' && e.id === 3), '👀 sur le DERNIER message de l’utilisateur, le reste du meta gardé');
R.prepare(`INSERT INTO tours(thread_id, etat) VALUES ('f', 'fini')`).run();
bus.emit('ev', { type: 'busy', thread_id: 'f', busy: false }); await attendre(20);
vrai(emojis(3) === '✅' && meta(3).lu_en_route === true, 'tour fini : 👀 devient ✅');
bus.emit('ev', { type: 'busy', thread_id: 'g', busy: true }); await attendre(150);
R.prepare(`INSERT INTO tours(thread_id, etat) VALUES ('g', 'echec')`).run();
bus.emit('ev', { type: 'busy', thread_id: 'g', busy: false }); await attendre(20);
vrai(!meta(4).reactions, 'tour en échec : 👀 retirée, pas de ✅');
const D = { raw: R };
vrai(reagir(D, 'f', { emoji: '🎉' }).code === 200 && emojis(3) === '✅🎉', 'outil reagir : 🎉 ajoutée au dernier message de l’utilisateur');
vrai(reagir(D, 'f', { emoji: 'bonjour' }).code === 400, 'outil reagir : pas de texte, emojis permis seulement');
vrai(reagir(D, 'f', { emoji: '🎉', retirer: true }).code === 200 && emojis(3) === '✅', 'outil reagir : retirer');
vrai(reagir(D, 'zz', { emoji: '👍' }).code === 404, 'fil sans message de l’utilisateur : refus');
// Réactions de l’utilisateur (01/12, « comme Claude ») : bascule sur n'importe quel message, à côté de celles de Jacquard.
{ let r = basculerReaction({ reactions: [{ e: '✅', par: 'jacquard' }] }, '✅');
  vrai(r.pose && r.meta.reactions.length === 2 && r.meta.reactions.some(x => x.par === 'proprio' && x.e === '✅'), 'L’utilisateur se joint au ✅ de Jacquard (2 réactions)');
  r = basculerReaction(r.meta, '✅');
  vrai(!r.pose && r.meta.reactions.length === 1 && r.meta.reactions[0].par === 'jacquard', 'second clic : sa réaction est retirée, celle de Jacquard reste');
  r = basculerReaction({ lu_en_route: true }, '👍');
  vrai(r.pose && r.meta.lu_en_route === true && r.meta.reactions[0].e === '👍', 'nouvelle réaction sur un message sans réaction, le reste du meta gardé');
  vrai(!!basculerReaction({}, 'coucou').error && !!basculerReaction({}, '<b>').error, 'pas de texte ni de HTML : emojis de la liste seulement');
  const plein = { reactions: Array.from({ length: REACTIONS_MAX }, (_, i) => ({ e: ['👍', '👎', '❤️', '😄', '🎉', '🙏', '👀', '✅'][i], par: 'jacquard' })) };
  vrai(!!basculerReaction(plein, '🔥').error, `${REACTIONS_MAX} réactions au plus`); }
console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
