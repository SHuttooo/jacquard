// Fiche 13 (07/12) : accusé de réception à deux états. « vu, je m'y mets » dès le début du tour (délai par défaut 0),
// « fait » à la fin d'un tour réussi ; deux libellés différents à l'écran.
import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { brancherReactions } from '../server/reactions.mjs';
import { accuseDe } from '../web/accuse.js';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, JSON.stringify(i).slice(0, 300)); } };
const R = new DatabaseSync(':memory:');
R.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, thread_id TEXT, role TEXT, author TEXT, content TEXT, meta TEXT)`);
R.exec(`CREATE TABLE tours (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, etat TEXT)`);
R.prepare(`INSERT INTO messages(id, thread_id, role, author, content) VALUES (1,'f','user','proprio','fais X'), (2,'g','user','proprio','Y'), (3,'g','user','jacquard','(réveil)')`).run();
const bus = new EventEmitter();
brancherReactions({ db: { raw: R }, bus, emit: () => {} }); // délai PAR DÉFAUT
const emojis = id => (JSON.parse(R.prepare(`SELECT meta FROM messages WHERE id = ?`).get(id).meta || '{}').reactions || []).map(r => r.e).join('');
const attendre = ms => new Promise(r => setTimeout(r, ms));
bus.emit('ev', { type: 'busy', thread_id: 'f', busy: true }); await attendre(30);
check('début du tour : 👀 posée tout de suite (vu, je m’y mets), pas ✅', emojis(1) === '👀', emojis(1));
R.prepare(`INSERT INTO tours(thread_id, etat) VALUES ('f','fini')`).run();
bus.emit('ev', { type: 'busy', thread_id: 'f', busy: false }); await attendre(30);
check('fin du tour réussi : ✅ (fait) à la place de 👀', emojis(1) === '✅', emojis(1));
bus.emit('ev', { type: 'busy', thread_id: 'g', busy: true }); await attendre(30);
check('tour lancé par un réveil automatique : le vieux message de l’utilisateur n’est pas marqué', emojis(2) === '' && emojis(3) === '');
bus.emit('ev', { type: 'busy', thread_id: 'g', busy: false }); await attendre(30);
// Libellés visibles : deux états différents.
const vu = accuseDe('👀', ['jacquard']), fait = accuseDe('✅', ['jacquard']);
check('deux libellés distincts : « vu, je m’y mets » / « fait »', vu?.mot === 'vu, je m’y mets' && fait?.mot === 'fait' && vu.classe !== fait.classe, { vu, fait });
check('✅ de l’utilisateur (ou partagé) : simple réaction, sans libellé', accuseDe('✅', ['proprio']) === null && accuseDe('✅', ['jacquard', 'proprio']) === null && accuseDe('👍', ['jacquard']) === null);
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
check('app.js affiche le libellé de l’accusé', /accuseDe\(e, par\)/.test(app) && /class="reac-t"/.test(app));
console.log(`\n${ok} OK / ${ko} échec`); process.exit(ko ? 1 : 0);
