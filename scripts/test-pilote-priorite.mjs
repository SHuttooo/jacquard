// Pilote Évolution : champ « priorite » des fiches (07/12, tri de l’utilisateur). Fonctions pures, aucun modèle.
//   node --no-warnings scripts/test-pilote-priorite.mjs
import { choisirFiches, ficheEssai, prioriteDe } from '../server/pilote-evolution.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d); } };
const F = (id, o = {}) => ({ id, statut: 'nouveau', gravite: 'genant', titre: 'Défaut ' + id, occurrences: 1, derniere: '2026-12-01', ...o });

const l = [F('a', { gravite: 'bloquant', occurrences: 9 }), F('b', { priorite: 2 }), F('c', { priorite: 1, gravite: 'idee' }), F('d', { occurrences: 20 }), F('e', { priorite: '3' })];
const ids = choisirFiches(l, { n: 5 }).map(f => f.id).join('');
vrai(ids === 'cbead', 'priorisées d\'abord (1, 2, 3), puis l\'ordre habituel (gravité, occurrences)', ids);
vrai(choisirFiches(l.map(f => ({ ...f, priorite: undefined })), { n: 5 }).map(f => f.id).join('') === 'adbec', 'sans priorité : ordre inchangé (gravité puis occurrences)');
vrai(choisirFiches([F('x', { priorite: 1, statut: 'fait' }), F('y')], { n: 2 }).map(f => f.id).join('') === 'y', 'une fiche priorisée déjà faite n\'est pas reprise');
vrai(choisirFiches([F('x', { priorite: 1 }), F('y')], { n: 2, echecs: new Map([['x', 2]]) }).map(f => f.id).join('') === 'y', 'deux échecs : la priorité ne force pas une troisième tentative');
vrai(prioriteDe(F('p', { priorite: '' })) === null && prioriteDe(F('p', { priorite: 'haute' })) === null && prioriteDe(F('p', { priorite: 0 })) === 0, 'priorite vide ou non numérique : ignorée ; 0 accepté');

vrai(ficheEssai(F('i', { gravite: 'idee', priorite: 4 })), 'mode essai : une idée priorisée est prise');
vrai(!ficheEssai(F('i', { gravite: 'idee' })), 'mode essai : une idée sans priorité reste écartée');
vrai(!ficheEssai(F('g', { gravite: 'idee', priorite: 1, titre: 'Refus du garde sur un heredoc' })), 'mode essai : cause garde écartée même priorisée');
vrai(!ficheEssai(F('w', { priorite: 1, constat: 'plantage de l\'appli Electron sous Windows' })), 'mode essai : cause PC / Electron écartée même priorisée');

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
