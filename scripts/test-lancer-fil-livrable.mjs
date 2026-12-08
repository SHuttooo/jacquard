import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as droits from '../server/droits.mjs';

const brief = { but: 'Comprendre les articles et bâtir le plan', consigne: 'Rédige le plan dans plan-et-notes.md.' };
const verifier = (b, parent = 'edition', cible = 'lecture') => droits.demandeEcritureLivrable(b)
  ? droits.droitsPourLivrable(b, parent, cible)
  : null;

test('Un livrable dans le même projet en Lecture reçoit Édition dès la création', () => {
  assert.deepEqual(verifier(brief), { droits: { niveau: 'edition' } });
});

test('Les champs du brief et les noms de fichier portent la demande', () => {
  assert.deepEqual(verifier({ but: 'Écrire un fichier de synthèse' }, 'execution'), { droits: { niveau: 'edition' } });
  assert.deepEqual(verifier({ fini_quand: 'Produire une synthèse dans plan-et-notes.md' }), { droits: { niveau: 'edition' } });
});

// Accord écrit de l’utilisateur du 07/12 (point 8) : « J'autorise un fil en Lecture à écrire le seul fichier livrable nommé dans
// son brief, et rien d'autre (droits.mjs et runner.mjs). » Un seul fichier nommé → Lecture + ce fichier ; sinon, refus d'avant.
test('Parent en Lecture ou Lecture explicite : un seul livrable nommé → Lecture + ce fichier seul', () => {
  const seul = { droits: { niveau: 'lecture' }, livrable_lecture: 'plan-et-notes.md' };
  assert.deepEqual(verifier(brief, 'lecture', 'execution'), seul);
  assert.deepEqual(verifier({ ...brief, lecture_seule: true }), seul);
  assert.deepEqual(verifier({ ...brief, droits: { niveau: 'lecture' } }), seul);
});

test('Un parent en Lecture et une demande de Lecture explicite sans livrable unique sont refusés', () => {
  const deux = { ...brief, consigne: 'Rédige le plan dans plan.md et les notes dans notes.md.' };
  const aucun = { but: 'Écrire un fichier de synthèse' };
  assert.match(verifier(deux, 'lecture', 'execution').erreur, /parent.*Lecture/);
  assert.match(verifier(aucun, 'lecture', 'execution').erreur, /parent.*Lecture/);
  assert.match(verifier({ ...deux, lecture_seule: true }).erreur, /Lecture seule/);
  assert.match(verifier({ ...aucun, droits: { niveau: 'lecture' } }).erreur, /Lecture seule/);
});

test('Les droits explicites restent vérifiés et les outils donnés sont conservés', () => {
  assert.match(verifier({ ...brief, droits: { niveau: 'execution' } }).erreur, /au-dessus/);
  for (const niveau of ['edition', 'execution']) {
    const donnes = { niveau, outils: ['lire_fil'] };
    assert.deepEqual(verifier({ ...brief, droits: donnes }, 'execution'), { droits: donnes });
  }
  assert.deepEqual(verifier({ ...brief, droits: { outils: ['lire_fil'] } }), { droits: { niveau: 'edition', outils: ['lire_fil'] } });
});

test('Une analyse sans fichier et un projet où Édition est déjà acquise gardent leur fonctionnement', () => {
  assert.equal(verifier({ but: 'Lire le fichier de synthèse et répondre dans le fil' }), null);
  assert.equal(verifier({ but: 'Ne pas écrire de fichier. Rédiger la réponse dans le fil.' }), null);
  assert.deepEqual(verifier(brief, 'edition', 'execution'), { droits: undefined });
});
