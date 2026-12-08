// Fiche 15 (07/12) : vrai auteur d'un message posté par un relais ; heure, date au survol, séparateur de jour.
import { readFileSync } from 'node:fs';
import { auteurDuMessage, nomOrigine } from '../server/auteur-message.mjs';
import { heureCourte, dateComplete, jourDe, libelleJour, separateurJour, heureHtml, nomRelais } from '../web/horodatage.js';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, JSON.stringify(i).slice(0, 300)); } };
const M = { id: 'proprio' };
check('session de l’utilisateur sans origine : auteur proprio', JSON.stringify(auteurDuMessage({ user: M, corps: { text: 'x' } })) === JSON.stringify({ author: 'proprio', parUtilisateur: true, origine: null }));
const r = auteurDuMessage({ user: M, corps: { text: 'x', origine: 'Claude Code' } });
check('origine déclarée : auteur relais:claude-code, jamais une saisie de l’utilisateur', r.author === 'relais:claude-code' && r.parUtilisateur === false, r);
check('origine par en-tête x-jacquard-origine', auteurDuMessage({ user: M, entetes: { 'x-jacquard-origine': 'test-relais' } }).author === 'relais:test-relais');
check('origine « proprio » ne se fait pas passer pour lui', auteurDuMessage({ user: M, corps: { origine: 'proprio' } }).author === 'relais:proprio');
check('nom d’origine nettoyé et borné', nomOrigine('  É/té ../x '.repeat(10)).length <= 32 && !/[^a-z0-9._-]/.test(nomOrigine('É/té x')));
check('origine vide : compte de la session', auteurDuMessage({ user: M, corps: { origine: '  ' } }).author === 'proprio');
// Route : l'auteur et les accords passent par auteurMsg (plus de U.id brut dans la route d'envoi).
const src = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
const fin = src.indexOf('// ----- Tâches -----');
const route = src.slice(src.lastIndexOf("/messages$/)) && req.method === 'POST'", fin), fin);
check('route d’envoi : auteur = auteurMsg.author', /author: auteurMsg\.author, text: b\.text\.trim\(\)/.test(route) && /mettreEnAttente\(t, b\.text\.trim\(\), b\.sel \|\| 'auto', auteurMsg\.author/.test(route));
check('route d’envoi : plus de U.id === proprio pour les accords', !/U\??\.id\s*[!=]==\s*'proprio'/.test(route) && (route.match(/auteurMsg\.parUtilisateur/g) || []).length >= 4);
// Heure et jours (fuseau Paris).
const t1 = '2026-12-06T22:30:00Z', t2 = '2026-12-07T14:48:12Z', now = new Date('2026-12-07T15:00:00Z');
check('heure courte en heure de Paris', heureCourte(t2) === '15:48', heureCourte(t2));
check('date complète au survol', /lundi 7 décembre 2026 à 15:48:12/.test(dateComplete(t2)), dateComplete(t2));
check('22h30 UTC le 6 = 23h30 Paris, jour 2026-12-06', jourDe(t1) === '2026-12-06');
check('libellés Aujourd’hui / Hier', libelleJour(t2, now) === 'Aujourd’hui' && libelleJour(t1, now) === 'Hier');
check('séparateur entre deux jours différents', /class="jour-sep"/.test(separateurJour(t2, t1)));
check('pas de séparateur le même jour', separateurJour('2026-12-07T10:00:00Z', t2) === '');
check('séparateur avant le tout premier message', /jour-sep/.test(separateurJour(t2, null)));
const h = heureHtml(t2);
check('heure + title sur le message de l’utilisateur', /class="m-heure time" title="[^"]*7 décembre 2026[^"]*">15:48</.test(h), h);
check('nomRelais', nomRelais('relais:claude-code') === 'claude-code' && nomRelais('proprio') === '');
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
check('app.js : heure sur le message de l’utilisateur, séparateur dans la boucle, relais nommé', /heureHtml\(m\.created_at, esc\)/.test(app) && /separateurJour\(m\.created_at/.test(app) && /Relais \$\{esc\(nomRelais/.test(app));
console.log(`\n${ok} OK / ${ko} échec`); process.exit(ko ? 1 : 0);
