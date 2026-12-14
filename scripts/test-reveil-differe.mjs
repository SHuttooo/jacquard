// Point 23 Astrolab (07/12) : des comptes rendus de sous-fils perdus, un Pilote figé.
// Constat (fil 00e28369) : de 21:30 à 22:00 UTC, « Limite de réveils automatiques atteinte pour cette heure » à chaque compte
// rendu : reveiller rendait false et le compte rendu, déjà retiré de la file de l'orchestration, était perdu. À 22:04 et
// 22:09, le chien de garde les reprenait, mais en « message rangé, sans réveiller le coordinateur ». Le Pilote n'a plus fait
// de tour, avec 5 étapes à son plan. Correctifs :
//   1. limite atteinte → rien n'est perdu : glissé dans le tour en cours, ou gardé dans le fil + UN réveil à l'heure suivante ;
//   2. toute reprise d'un compte rendu (chien de garde, redémarrage) réveille le parent (tour s'il est libre, glissé sinon).
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { createReveilsDifferes, heureSuivante, TEXTE_REVEIL_DIFFERE } from '../server/reveil-differe.mjs';
import { createOrdonnanceur } from '../server/ordonnanceur.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 400) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'reveil-differe-'));
const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');

try {
  console.log('1. Réveil différé (limite de réveils atteinte)');
  {
    // Lot 3 (09/12) : le réveil est une échéance en base (server/ordonnanceur.mjs), plus un minuteur en mémoire.
    const S = { t: Date.parse('2026-12-07T21:30:40Z'), minuteurs: [], relances: [] };
    const base1 = openDb(join(dir, 'reveils.db'));
    const mkOrdo = () => createOrdonnanceur({ raw: base1.raw, maintenant: () => S.t, planifier: (f, ms) => { const h = { f, ms }; S.minuteurs.push(h); return h; }, annuler: () => {} });
    const O = mkOrdo();
    const D = createReveilsDifferes({ ordonnanceur: O, maintenant: () => S.t, relancer: (id, o) => S.relances.push([id, o]) });
    const a = D.differer('pilote', { action: false });
    vrai(a.nouveau && a.a === '2026-12-07T22:00:05.000Z' && O.prevue('reveil:pilote')?.du_le === heureSuivante(S.t), 'premier message gardé : un réveil au début de l’heure suivante', JSON.stringify(a));
    S.t += 3 * 60e3;
    const b = D.differer('pilote', { action: true, consigne: 'fais la suite' });
    const c = D.differer('pilote', {});
    vrai(!b.nouveau && !c.nouveau && O.liste().filter(e => e.thread_id === 'pilote').length === 1, 'messages suivants du même fil : pas de réveil en plus (un seul par fil)');
    D.differer('autre', { action: true });
    vrai(D.taille() === 2 && D.enAttente('pilote') && D.enAttente('autre'), 'un autre fil a son propre réveil');
    // Redémarrage avant l'heure dite : une NOUVELLE instance (même base) retrouve les deux réveils et les fait à l'heure.
    const O2 = mkOrdo();
    const D2 = createReveilsDifferes({ ordonnanceur: O2, maintenant: () => S.t, relancer: (id, o) => S.relances.push([id, o]) });
    vrai(D2.enAttente('pilote') && D2.enAttente('autre'), 'redémarrage : les réveils prévus sont toujours là (en base)');
    S.t = heureSuivante(Date.parse('2026-12-07T21:30:40Z'));
    O2.passer();
    const rp = S.relances.find(r => r[0] === 'pilote');
    vrai(S.relances.length === 2 && rp && rp[1].action === true && rp[1].consigne === 'fais la suite', 'à l’heure dite (après redémarrage) : un réveil par fil, avec action si un des messages l’attendait', JSON.stringify(S.relances));
    O2.passer();
    vrai(S.relances.length === 2 && !D2.enAttente('pilote') && D2.taille() === 0, 'réveil fait une seule fois : le fil sort de l’attente');
    D2.differer('pilote', { action: false });
    vrai(D2.enAttente('pilote'), 'après le réveil, une nouvelle limite atteinte reprogramme un réveil');
    base1.raw.close?.();
    vrai(/comptes rendus de sous-fils/.test(TEXTE_REVEIL_DIFFERE), 'texte du réveil : dit pourquoi il a lieu');
  }

  console.log('2. reveiller (index.mjs) : la limite ne perd plus rien');
  {
    const I = src('../server/index.mjs');
    const bloc = I.slice(I.indexOf('  if (n > 10) {'), I.indexOf('  if (t.kind === \'coordinateur\') {', I.indexOf('  if (n > 10) {')));
    const code = bloc.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    vrai(bloc && !/return false/.test(code), 'plus de « return false » à la limite (le compte rendu n’est plus jeté)', bloc.slice(0, 300));
    vrai(/if \(runner\.running\.has\(t\.id\)\) \{ runner\.enqueue\(t, texte, 'auto', author\); return true; \}/.test(bloc), 'fil au travail : message glissé dans son tour');
    vrai(/db\.addMessage\(\{ thread_id: t\.id, role: 'user', author, content: texte, meta: \{ automatique: true, action, differe: true \} \}\)/.test(bloc) && /reveilsDifferes\.differer\(t\.id, \{ action: action \|\| t\.kind !== 'coordinateur'/.test(bloc), 'fil libre : message gardé dans le fil + réveil différé');
    vrai(/if \(x\.kind === 'coordinateur' && !o\.action\) return;/.test(I) && /runner\.running\.has\(id\)\) return;/.test(I), 'à l’heure dite : rien si le fil travaille déjà, ou coordinateur sans action attendue');
    vrai(/reveillerParent: \(parent, texte\) => notifierParent\(parent, texte, null, \{ reveil: true \}\)/.test(I), 'chien de garde : un compte rendu repris RÉVEILLE le parent (avant : rangé sans tour)');
  }

  console.log('3. Comptes rendus repris après un redémarrage : réveil du parent');
  {
    const db = openDb(join(dir, 'o.db'));
    db.createProject({ id: 'astrolab', name: 'Astrolab' });
    const pilote = db.createThread({ project_id: 'astrolab', title: 'Pilote', kind: 'coordinateur' });
    const enfant = db.createThread({ project_id: 'astrolab', title: 'Lot 75 B', kind: 'tache', parent_thread_id: pilote.id });
    const bus = new EventEmitter();
    const runner = { bus, running: new Map(), emit: ev => bus.emit('ev', ev), logActivity: () => {}, stop: () => {}, runTurn: () => new Promise(() => {}) };
    writeFileSync(join(dir, 'relais-en-attente.json'), JSON.stringify({ [pilote.id]: [{ titre: 'Lot 75 B', projet: 'Astrolab', pid: 'astrolab', tid: enfant.id, statut: 'ok', texte: 'Rien de nouveau.', recu_le: new Date().toISOString() }] }));
    const notes = [];
    const O = createOrchestration({ db, runner, getRegles: () => ({ orchestration: { fenetre_relais_s: 0 } }), notifier: (th, t, c, o) => { notes.push({ th, t, o }); return true; }, dossierEtat: dir });
    const n = O.reprendreRelais();
    vrai(n === 1 && notes.length === 1 && notes[0].th === pilote.id, 'compte rendu repris : relayé au Pilote', JSON.stringify(notes));
    vrai(notes[0]?.o?.reveil === true && !notes[0]?.o?.ranger, 'repris = réveil du parent, jamais « rangé sans tour » (même « Rien de nouveau »)', JSON.stringify(notes[0]?.o));
  }
} catch (e) { ko++; console.log('  ÉCHEC exception', e?.stack || e); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
