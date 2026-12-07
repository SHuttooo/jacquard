// Suggestion de prochain message (29/11) : cache par fil, pas de double appel, jamais pendant un tour, jamais pour un fil
// incognito ou un projet sensible, plafond par heure, réglage de désactivation. Faux modèle : aucun appel réel.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createSuggestion, lireSuggestion, reglagesSuggestion } from '../server/suggestion.mjs';

process.env.JACQUARD_SUGGESTION = '1';
const dir = mkdtempSync(join(tmpdir(), 'jacquard-sugg-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const attendre = ms => new Promise(r => setTimeout(r, ms));

try {
  const db = openDb(join(dir, 'u.db'));
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const sens = db.createProject({ name: 'Projet sensible', niveau: 'edition', sensible: 1 });
  const enfant = db.createProject({ name: 'Sous-projet', niveau: 'edition', parent_id: sens.id });
  const running = new Map();
  const runner = { running };
  const appels = []; let texte = 'Oui, vas-y et dis-moi quand c’est fait.'; let delai = 0;
  const appeler = async ({ prompt }) => { appels.push(prompt); if (delai) await attendre(delai); return { text: texte, usage: {} }; };
  let reg = { max_par_heure: 4 };
  let t = 1_700_000_000_000;
  const SG = createSuggestion({ db, runner, appeler, reglages: () => reg, maintenant: () => t });
  const fil = (pid, opts = {}) => db.createThread({ project_id: pid, title: 'Essai', ...opts });
  const dire = (th, role, content) => db.addMessage({ thread_id: th, role, content, author: role === 'user' ? 'proprio' : 'jacquard' });

  // Lecture de la sortie
  check('sortie : guillemets et préambule retirés', lireSuggestion('Suggestion : « Lance les tests »') === 'Lance les tests' && lireSuggestion('"Lance les tests"') === 'Lance les tests');
  check('sortie : AUCUNE → rien', lireSuggestion('AUCUNE') === null && lireSuggestion('') === null);
  check('sortie : une seule ligne, coupée à 200 caractères', !lireSuggestion('abc\ndef').includes('\n') && lireSuggestion('mot '.repeat(300)).length <= 201);
  check('réglages : coupée sans JACQUARD_SUGGESTION en instance de test', (() => { const a = process.env.JACQUARD_SUGGESTION, b = process.env.JACQUARD_TEST_DIR; delete process.env.JACQUARD_SUGGESTION; process.env.JACQUARD_TEST_DIR = '/x'; const v = reglagesSuggestion({}).actif; process.env.JACQUARD_SUGGESTION = a; if (b === undefined) delete process.env.JACQUARD_TEST_DIR; else process.env.JACQUARD_TEST_DIR = b; return v === false; })());

  // Cas nominal + cache
  const f1 = fil(proj.id); dire(f1.id, 'user', 'Corrige le bug du bouton'); dire(f1.id, 'assistant', 'C’est corrigé, les tests passent.');
  const a = await SG.pour(f1.id);
  check('suggestion produite pour un fil au repos dont Jacquard a eu le dernier mot', a.texte === texte && appels.length === 1, JSON.stringify(a));
  check('le contexte envoyé contient les derniers échanges', /Corrige le bug/.test(appels[0]) && /tests passent/.test(appels[0]));
  const b = await SG.pour(f1.id);
  check('deuxième demande : même texte, servi du cache, pas de nouvel appel', b.texte === texte && b.cache === true && appels.length === 1);
  dire(f1.id, 'user', 'Merci'); dire(f1.id, 'assistant', 'Autre chose ?');
  texte = 'Fais un résumé de ce qui a changé.';
  const c = await SG.pour(f1.id);
  check('nouveau message : recalculée', c.texte === texte && appels.length === 2, JSON.stringify(c));

  // Pas de double appel simultané
  texte = 'Lance la suite complète.'; delai = 60;
  dire(f1.id, 'user', 'Encore'); dire(f1.id, 'assistant', 'Fait.');
  const [d1, d2, d3] = await Promise.all([SG.pour(f1.id), SG.pour(f1.id), SG.pour(f1.id)]);
  check('trois demandes simultanées : un seul appel au modèle', appels.length === 3 && d1.texte === d2.texte && d2.texte === d3.texte && d1.texte === texte, `${appels.length}`);
  delai = 0;

  // Exclusions
  const inc = fil(proj.id, { incognito: 1 }); dire(inc.id, 'user', 'secret'); dire(inc.id, 'assistant', 'ok');
  const e1 = await SG.pour(inc.id);
  check('fil incognito : aucune suggestion, aucun appel', e1.texte === null && e1.raison === 'incognito' && appels.length === 3, JSON.stringify(e1));
  const fs = fil(sens.id); dire(fs.id, 'user', 'x'); dire(fs.id, 'assistant', 'y');
  const fe = fil(enfant.id); dire(fe.id, 'user', 'x'); dire(fe.id, 'assistant', 'y');
  const e2 = await SG.pour(fs.id), e3 = await SG.pour(fe.id);
  check('projet sensible (et sous-projet d’un projet sensible) : aucune suggestion, aucun appel', !e2.texte && !e3.texte && appels.length === 3, JSON.stringify([e2, e3]));
  const f2 = fil(proj.id); dire(f2.id, 'user', 'Va'); dire(f2.id, 'assistant', 'Je travaille');
  running.set(f2.id, {});
  const e4 = await SG.pour(f2.id);
  check('tour en cours : aucune suggestion, aucun appel', e4.texte === null && e4.raison === 'tour en cours' && appels.length === 3);
  running.delete(f2.id);
  const f3 = fil(proj.id); dire(f3.id, 'user', 'Question sans réponse');
  const e5 = await SG.pour(f3.id);
  check('dernier mot à l’utilisateur (réponse attendue) : rien à proposer, aucun appel', e5.texte === null && appels.length === 3);
  check('fil inconnu : rien, sans erreur', (await SG.pour('nope')).texte === null);

  // Le fil repart pendant l'appel : rien de périmé (4e appel du compteur horaire)
  const f4 = fil(proj.id); dire(f4.id, 'user', 'Go'); dire(f4.id, 'assistant', 'Terminé');
  delai = 50; texte = 'Périmé ?';
  const p = SG.pour(f4.id); await attendre(10); running.set(f4.id, {});
  const e6 = await p; running.delete(f4.id); delai = 0;
  check('le fil repart pendant le calcul : résultat jeté', e6.texte === null && e6.raison === 'le fil a changé', JSON.stringify(e6));

  // Plafond par heure (4 appels comptés : f1 ×3 + f4 ; f5 serait le 5e)
  const n0 = appels.length;
  check('plafond : 4 appels dans l’heure', n0 === 4, String(n0));
  const f5 = fil(proj.id); dire(f5.id, 'user', 'Go'); dire(f5.id, 'assistant', 'Terminé');
  const pl = await SG.pour(f5.id);
  check('plafond par heure atteint : aucune suggestion, aucun appel', pl.texte === null && /plafond/.test(pl.raison || '') && appels.length === n0, JSON.stringify(pl));
  t += 3601e3;
  const pl2 = await SG.pour(f5.id);
  check('une heure plus tard : le plafond est levé', !!pl2.texte && appels.length === n0 + 1, JSON.stringify(pl2));

  // Désactivée
  reg = { actif: false };
  const off = await SG.pour(f1.id);
  check('réglage actif: false : aucune suggestion', off.texte === null && off.raison === 'désactivée');

  // Panne du modèle : pas d'exception
  reg = { max_par_heure: 50 };
  const f6 = fil(proj.id); dire(f6.id, 'user', 'Go'); dire(f6.id, 'assistant', 'Fini');
  const SG2 = createSuggestion({ db, runner, appeler: async () => { throw new Error('boum'); }, reglages: () => reg });
  const pa = await SG2.pour(f6.id);
  check('modèle en panne : aucune suggestion, pas d’exception', pa.texte === null);
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n[suggestion] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
