// Fiche 9 (07/12/2026) — Passage de main entre pilotes, réveil de secours court et sous-fil muet :
//  (a) au passage de main pendant qu'un sous-fil tourne (ou est en file / en regroupement), le sous-fil est rattaché
//      au nouveau pilote et son retour réveille directement le nouveau pilote (jamais l'ancien fil) ;
//  (b) le réveil de secours d'un pilote qui attend un sous-fil est court (15 min par défaut, 20 min max, jamais 3 h),
//      et consulte l'état réel du sous-fil à son déclenchement ;
//  (c) un sous-fil qui ne rend rien après un délai raisonnable (en cours muet ou hors running sans réponse) est signalé
//      au nouveau pilote et relancé (et le pilote est réveillé s'il reste muet après relance), pas attendu en silence.
// Usage : node --no-warnings scripts/test-passage-de-main.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createOrchestration, estPassageDeMain } from '../server/orchestration.mjs';
import { initReveils, programmerReveil, verifierReveils, decrireEtatFil, DELAI_SECOURS_FIL_DEFAUT_MIN, DELAI_SECOURS_FIL_MAX_MIN } from '../server/reveils.mjs';
import { createSurveillanceMuet } from '../server/fil-muet.mjs';
import { createChienDeGarde } from '../server/chien-de-garde.mjs';
import { createPlanFil } from '../server/plan-fil.mjs';
import { createFileMessages } from '../server/file-messages.mjs';

const dir = mkdtempSync(join(tmpdir(), 'jacquard-passage-main-'));
mkdirSync(dir, { recursive: true });
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => {
  if (cond) { ok++; console.log('OK   ', nom); }
  else { ko++; console.log('ÉCHEC', nom, String(info).slice(0, 500)); }
};
const pause = ms => new Promise(r => setTimeout(r, ms));

function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), stops = [], activite = [];
  const signesDeVie = new Map(), outilsEnCours = new Map(), appelsDirects = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  return {
    bus, running, tours, stops, activite, signesDeVie, outilsEnCours, appelsDirects, emit,
    logActivity: a => {
      activite.push(a);
      try { db.raw.prepare(`INSERT INTO activity(project_id, thread_id, agent, texte, niveau, at) VALUES (?, ?, ?, ?, ?, ?)`).run(a.project_id ?? null, a.thread_id ?? null, a.agent ?? null, a.texte, a.niveau || 'info', new Date().toISOString()); } catch {}
    },
    stop: (id, raison = '') => { stops.push([id, raison]); },
    clearQueue: () => {},
    runTurn({ thread, text, author = 'jacquard' }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      signesDeVie.set(thread.id, Date.now());
      appelsDirects.push({ fil: thread.id, author, text });
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author, content: text });
      return new Promise((res, rej) => {
        tours.set(thread.id, {
          finir: (contenu = 'Relecture terminée : 3 remarques.', cout = 0.2) => {
            const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu });
            db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'chat', provider: 'claude', model: 'sonnet', input_tokens: 500, output_tokens: 100, cost_equiv_usd: cout, duree_ms: 800 });
            running.delete(thread.id); tours.delete(thread.id);
            emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
            emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
            res({ message: m });
          },
          echouer: e => { running.delete(thread.id); tours.delete(thread.id); emit({ type: 'busy', thread_id: thread.id, busy: false }); rej(new Error(e)); },
        });
      });
    },
  };
}

try {
  const db = openDb(join(dir, 'test.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  initReveils(db);
  createFileMessages({ db, emit: () => {} });
  const planFil = createPlanFil({ db });

  const runner = fauxRunner(db);
  runner.planFil = planFil;
  const notifs = [];
  const O = createOrchestration({
    db, runner,
    getRegles: () => ({ orchestration: { profondeur_max: 4, fils_simultanes: 3, fenetre_relais_s: 2 } }),
    notifier: (th, texte, consigne, opts) => notifs.push({ th, texte, consigne, opts }),
    dossierEtat: dir,
  });

  // =========================================================================
  // (a) Passage de main pendant qu'un sous-fil tourne (scénario réel du 07/12)
  // =========================================================================
  const etudes = db.createProject({ name: 'Études M2', kind: 'general', niveau: 'edition' });
  const expose = db.createProject({ name: 'expose-article-ia', parent_id: etudes.id, kind: 'general', niveau: 'edition' });
  const ancienPilote = db.createThread({ project_id: etudes.id, title: 'Exposé article IA (ancien fil)' });
  const nouveauPilote = db.coordinatorThread(expose.id);

  check('estPassageDeMain reconnaît un passage de main et ignore une consigne banale',
    estPassageDeMain('Je te passe la main sur expose-article-ia')
    && estPassageDeMain('Tu reprends le pilotage de ce sujet')
    && !estPassageDeMain('Analyse les chiffres du tableau'));

  // 1. L'ancien fil lance la relecture, qui tourne en ce moment.
  const rel = O.lancer({ from: etudes.id, th: ancienPilote.id, cible: etudes, titre: 'Relire le plan v3 comme un étudiant', consigne: 'Relis le plan v3.' });
  check('(a) Sous-fil de relecture lancé et en cours sous l’ancien fil',
    runner.running.has(rel.fil) && db.getThread(rel.fil).parent_thread_id === ancienPilote.id);

  // Le nouveau pilote pose un réveil de secours sur cette relecture (pour vérifier aussi qu'il est clos au retour).
  const t0 = Date.parse('2026-12-07T12:38:00Z');
  const revAvant = programmerReveil({ db, runner, b: { attendre: { fil: rel.fil }, quand: 'dans 3 heures', texte: 'Vérifier la relecture' }, th: nouveauPilote.id, from: expose.id, now: t0 });
  check('(b) Réveil de secours de 3 h sur un sous-fil → borné à ≤ 20 min',
    revAvant.status === 200
    && revAvant.corps.plafonne === true
    && Date.parse(revAvant.corps.quand_iso) - t0 === DELAI_SECOURS_FIL_MAX_MIN * 60e3,
    JSON.stringify(revAvant));

  // 2. Passage de main pendant que la relecture tourne !
  const rat = O.rattacherSousFils(ancienPilote.id, nouveauPilote.id, {
    texte: `Je te passe la main sur expose-article-ia ; la relecture ${rel.fil.slice(0, 8)} est en cours.`,
    cibleProjet: expose.id,
  });
  check('(a) Passage de main rattache le sous-fil en cours au nouveau pilote',
    rat.rattaches.length === 1
    && rat.rattaches[0].id === rel.fil
    && db.getThread(rel.fil).parent_thread_id === nouveauPilote.id
    && !!db.getThread(rel.fil).suite
    && db.getThread(rel.fil).suite_faite == null,
    JSON.stringify({ rat, th: db.getThread(rel.fil) }));

  // 3. La relecture se termine → son retour doit réveiller DIRECTEMENT le nouveau pilote, PAS l'ancien !
  runner.tours.get(rel.fil).finir('Plan v3 relu : 2 transitions à renforcer.');
  await pause(40);
  check('(a) Fin du sous-fil après passage de main : réveille directement le NOUVEAU pilote (reveil: true), jamais l’ancien',
    notifs.length === 1
    && notifs[0].th === nouveauPilote.id
    && notifs[0].opts?.reveil === true
    && /2 transitions à renforcer/.test(notifs[0].texte)
    && !notifs.some(n => n.th === ancienPilote.id),
    JSON.stringify(notifs));

  const rappelClos = db.raw.prepare(`SELECT fait FROM rappels WHERE id = ?`).get(revAvant.corps.id);
  check('(a) Réveil de secours clos automatiquement au retour direct du sous-fil (pas de double réveil)',
    rappelClos?.fait === 1, JSON.stringify(rappelClos));

  // 4. Passage de main alors qu'un sous-fil attend encore en file d'attente (orch_file)
  const Ofile = createOrchestration({
    db, runner,
    getRegles: () => ({ orchestration: { profondeur_max: 4, fils_simultanes: 1 } }),
    notifier: (th, texte, consigne, opts) => notifs.push({ th, texte, consigne, opts }),
    dossierEtat: dir,
  });
  const bloqueur = Ofile.lancer({ from: etudes.id, th: ancienPilote.id, cible: etudes, titre: 'Travail long 1', consigne: 'x' });
  const enFileFil = Ofile.lancer({ from: etudes.id, th: ancienPilote.id, cible: expose, titre: 'Sous-fil en file', consigne: 'y' });
  check('(a) Sous-fil en file avant passage de main', enFileFil.en_file === true && db.getThread(enFileFil.fil).parent_thread_id === ancienPilote.id);
  const ratFile = Ofile.rattacherSousFils(ancienPilote.id, nouveauPilote.id, { fils: [enFileFil.fil] });
  const rowFile = db.raw.prepare(`SELECT parent_thread_id FROM orch_file WHERE thread_id = ?`).get(enFileFil.fil);
  check('(a) Passage de main met aussi à jour orch_file.parent_thread_id',
    ratFile.rattaches.length === 1 && rowFile?.parent_thread_id === nouveauPilote.id, JSON.stringify({ ratFile, rowFile }));
  // Libère le bloqueur → enFileFil démarre et finit → réveille nouveauPilote
  const notifsAvant = notifs.length;
  runner.tours.get(bloqueur.fil).finir('Bloqueur fini.');
  await pause(60);
  check('(a) Sous-fil rattaché depuis la file a démarré', runner.running.has(enFileFil.fil));
  runner.tours.get(enFileFil.fil).finir('Sous-fil file terminé.');
  await pause(60);
  const nNouv = notifs.slice(notifsAvant).filter(n => n.th === nouveauPilote.id);
  check('(a) Retour du sous-fil rattaché depuis la file réveille directement le nouveau pilote',
    nNouv.length === 1 && nNouv[0].opts?.reveil === true && /Sous-fil file terminé/.test(nNouv[0].texte), JSON.stringify(nNouv));

  // 5. Anti-cycle : on ne peut jamais rattacher un fil à lui-même ni à son descendant
  const pere = db.createThread({ project_id: etudes.id, title: 'Père' });
  const filsA = O.lancer({ from: etudes.id, th: pere.id, cible: etudes, titre: 'Fils A', consigne: 'a' });
  const petitFils = O.lancer({ from: etudes.id, th: filsA.fil, cible: etudes, titre: 'Petit-fils', consigne: 'b' });
  const antiCycle = O.rattacherSousFils(pere.id, petitFils.fil, { tous: true });
  check('(a) Anti-cycle : impossible de rattacher un fil à son propre descendant',
    antiCycle.rattaches.length === 0 && db.getThread(filsA.fil).parent_thread_id === pere.id);
  runner.tours.get(filsA.fil).finir('ok');
  runner.tours.get(petitFils.fil).finir('ok');
  await pause(30);

  // =========================================================================
  // (b) Réveil de secours court (15-20 min max, jamais 3 h) + état réel du sous-fil
  // =========================================================================
  const sousFilLent = db.createThread({ project_id: expose.id, title: 'Relecture lente' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(nouveauPilote.id, sousFilLent.id);
  runner.running.set(sousFilLent.id, true);
  runner.signesDeVie.set(sousFilLent.id, t0);

  // b1. Sans « quand », attendre: { fil } prend 15 min par défaut (pas 30 jours)
  const rDef = programmerReveil({ db, runner, b: { attendre: { fil: sousFilLent.id }, texte: 'Vérifier la relecture lente' }, th: nouveauPilote.id, from: expose.id, now: t0 });
  check('(b) attendre { fil } sans « quand » → délai de secours par défaut de 15 min (≤ 20 min)',
    rDef.status === 200 && Date.parse(rDef.corps.quand_iso) - t0 === DELAI_SECOURS_FIL_DEFAUT_MIN * 60e3, JSON.stringify(rDef));
  db.raw.prepare(`UPDATE rappels SET fait = 2 WHERE id = ?`).run(rDef.corps.id);

  // b2. Rappel horaire (sans « attendre ») demandant +3 h pour vérifier un sous-fil cité par id → plafonné à 20 min + condition { fil } attachée
  const rHor = programmerReveil({
    db, runner,
    b: { quand: 'dans 3 heures', agir: true, texte: `Réveil de secours : vérifier le retour de la relecture ${sousFilLent.id.slice(0, 8)}` },
    th: nouveauPilote.id, from: expose.id, now: t0,
  });
  check('(b) Rappel horaire +3 h citant un sous-fil → plafonné à 20 min et condition { fil } attachée',
    rHor.status === 200
    && rHor.corps.plafonne === true
    && rHor.corps.attendre?.fil === sousFilLent.id
    && Date.parse(rHor.corps.quand_iso) - t0 === DELAI_SECOURS_FIL_MAX_MIN * 60e3,
    JSON.stringify(rHor));

  // b3. À +20 min, le réveil de secours se déclenche et inclut l'état réel du sous-fil (en cours, dernier signe de vie)
  const relancesReveil = [];
  const runnerRev = { ...runner, running: new Map([[sousFilLent.id, true]]), runTurn: o => { relancesReveil.push(o); return Promise.resolve({}); } };
  const t20 = t0 + 20 * 60e3 + 1000;
  const faitsRev = verifierReveils({ db, runner: runnerRev, now: t20 });
  check('(b) Au bout de 20 min, le réveil de secours réveille le pilote avec l’état réel du sous-fil',
    faitsRev.length === 1
    && faitsRev[0].fil === nouveauPilote.id
    && /en cours.*dernier signe de vie il y a 20 min/i.test(faitsRev[0].etat_cible || '')
    && relancesReveil.length === 1
    && /État réel du sous-fil : en cours/i.test(relancesReveil[0].text)
    && /lire_fil/i.test(relancesReveil[0].text),
    JSON.stringify({ faitsRev, txt: relancesReveil[0]?.text }));

  // b4. Non-régression : rappel normal (+3 h) et mise de côté (+3 jours) ne sont PAS plafonnés
  const rNorm = programmerReveil({ db, runner, b: { quand: 'dans 3 heures', texte: 'Prendre le train pour Paris' }, th: ancienPilote.id, from: etudes.id, now: t0 });
  const rCote = programmerReveil({ db, runner, b: { de_cote: true, quand: 'dans 3 jours', texte: 'Revoir plus tard' }, th: ancienPilote.id, from: etudes.id, now: t0 });
  check('(b) Non-régression : un rappel normal (+3 h) et un fil de côté (+3 j) ne sont pas plafonnés',
    !rNorm.corps.plafonne && Date.parse(rNorm.corps.quand_iso) - t0 === 3 * 3600e3
    && !rCote.corps.plafonne && Date.parse(rCote.corps.quand_iso) - t0 === 3 * 86400e3,
    JSON.stringify({ rNorm, rCote }));
  runner.running.delete(sousFilLent.id);

  // =========================================================================
  // (c) Sous-fil muet : signalé au nouveau pilote et relancé (pas attendu en silence)
  // =========================================================================

  // c1. Sous-fil en cours (dans runner.running) devenu muet APRÈS passage de main
  {
    let horloge = Date.parse('2026-12-07T14:00:00Z');
    const rm = fauxRunner(db);
    const relancesOrch = [];
    const orchFake = { relancer: (t, texte) => { relancesOrch.push({ fil: t.id, parent: t.parent_thread_id, texte }); return true; }, estBloque: () => false };
    const reveilsParent = [];
    const S = createSurveillanceMuet({
      db, runner: rm, orchestration: orchFake,
      maintenant: () => horloge,
      reveillerParent: (pid, texte) => reveilsParent.push({ pid, texte }),
    });
    const sfMuet = db.createThread({ project_id: expose.id, title: 'Relecture muette en cours' });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(nouveauPilote.id, sfMuet.id);
    rm.running.set(sfMuet.id, true);
    rm.signesDeVie.set(sfMuet.id, horloge);

    horloge += 6 * 60e3;
    const f1 = S.verifier();
    const ev1 = db.listMessages(nouveauPilote.id).at(-1);
    check('(c1) Sous-fil en cours muet (6 min) : signalé dans le fil du NOUVEAU pilote',
      f1.some(x => x.fil === sfMuet.id && x.action === 'alerte')
      && ev1?.role === 'evenement' && /Relecture muette en cours/.test(ev1.content),
      JSON.stringify({ f1, ev1 }));

    horloge += 1 * 60e3;
    const f2 = S.verifier();
    check('(c1) 2e constat : arrêté pour silence (muet)',
      f2.some(x => x.fil === sfMuet.id && x.action === 'arret')
      && rm.stops.some(([id, r]) => id === sfMuet.id && r === 'muet'));

    rm.running.delete(sfMuet.id);
    horloge += 1 * 60e3;
    const f3 = S.verifier();
    check('(c1) Reprise automatique via orchestration.relancer + notification au nouveau pilote',
      f3.some(x => x.fil === sfMuet.id && x.action === 'reprise')
      && relancesOrch.some(x => x.fil === sfMuet.id && x.parent === nouveauPilote.id)
      && /relance automatiquement/.test(db.listMessages(nouveauPilote.id).at(-1)?.content || ''),
      JSON.stringify({ f3, relancesOrch }));

    // Toujours aucune réponse 10 min après la reprise → le nouveau pilote est RÉVEILLÉ (pas attendu en silence)
    rm.running.set(sfMuet.id, true);
    horloge += 11 * 60e3;
    const f4 = S.verifier();
    check('(c1) Toujours muet 10 min après relance : signalé ET nouveau pilote réveillé',
      f4.some(x => x.fil === sfMuet.id && x.action === 'alerte_reprise')
      && reveilsParent.some(x => x.pid === nouveauPilote.id && /Relecture muette en cours/.test(x.texte)),
      JSON.stringify({ f4, reveilsParent }));
  }

  // c2. Sous-fil HORS runner.running qui n'a rien rendu depuis 15 min (dernier message = consigne, aucune réponse assistant)
  {
    let horloge = Date.parse('2026-12-07T15:00:00Z');
    const rm = fauxRunner(db);
    const relancesOrch = [];
    const orchFake = { relancer: (t, texte) => { relancesOrch.push({ fil: t.id, parent: t.parent_thread_id, texte }); return true; }, estBloque: () => false };
    const reveilsParent = [];
    const S = createSurveillanceMuet({
      db, runner: rm, orchestration: orchFake,
      maintenant: () => horloge,
      reveillerParent: (pid, texte) => reveilsParent.push({ pid, texte }),
    });
    const sfAband = db.createThread({ project_id: expose.id, title: 'Relecture silencieuse sans réponse' });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ?, updated_at = ? WHERE id = ?`).run(nouveauPilote.id, new Date(horloge).toISOString(), sfAband.id);
    const mCons = db.addMessage({ thread_id: sfAband.id, role: 'user', author: `projet:${etudes.id}`, content: 'Relis le plan v3.' });
    db.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(new Date(horloge).toISOString(), mCons.id);

    horloge += 10 * 60e3; // 10 min (< 15 min) : pas encore
    check('(c2) Sous-fil sans réponse à 10 min : pas encore relancé', S.verifier().filter(x => x.fil === sfAband.id).length === 0);

    horloge += 6 * 60e3; // 16 min (≥ 15 min) : signalé et relancé !
    const fm = S.verifier().filter(x => x.fil === sfAband.id);
    check('(c2) Sous-fil sans réponse à 16 min : signalé au nouveau pilote ET relancé',
      fm.length === 1 && fm[0].action === 'relance_muet'
      && relancesOrch.some(x => x.fil === sfAband.id && x.parent === nouveauPilote.id)
      && /n'a rien rendu depuis 16 min/.test(db.listMessages(nouveauPilote.id).at(-1)?.content || ''),
      JSON.stringify({ fm, relancesOrch }));

    // Toujours aucune réponse 10 min après la relance → réveille le nouveau pilote
    horloge += 11 * 60e3;
    const fm2 = S.verifier().filter(x => x.fil === sfAband.id);
    check('(c2) Toujours rien 10 min après relance : nouveau pilote réveillé',
      fm2.some(x => x.action === 'alerte_reprise')
      && reveilsParent.some(x => x.pid === nouveauPilote.id && /Relecture silencieuse/.test(x.texte)),
      JSON.stringify({ fm2, reveilsParent }));
  }

  // c3. Chien de garde : détecte et relance aussi un sous-fil sans réponse (survit au redémarrage, persistant en base)
  {
    let horloge = Date.parse('2026-12-07T16:00:00Z');
    const rc = fauxRunner(db);
    rc.planFil = planFil;
    const relancesChien = [];
    const orchChien = { relancer: (t, texte) => { relancesChien.push({ fil: t.id, texte }); return true; }, estBloque: () => false, limites: () => ({ simultanes_max: 8 }) };
    const chien = createChienDeGarde({ db, runner: rc, orchestration: orchChien, planFil, maintenant: () => horloge, reglages: () => ({ max_par_passage: 10 }) });
    const sfChien = db.createThread({ project_id: expose.id, title: 'Sous-fil oublié après redémarrage' });
    db.raw.prepare(`UPDATE threads SET parent_thread_id = ?, updated_at = ? WHERE id = ?`).run(nouveauPilote.id, new Date(horloge).toISOString(), sfChien.id);
    const m = db.addMessage({ thread_id: sfChien.id, role: 'user', author: `projet:${expose.id}`, content: 'Fais la relecture.' });
    db.raw.prepare(`UPDATE messages SET created_at = ? WHERE id = ?`).run(new Date(horloge).toISOString(), m.id);

    horloge += 10 * 60e3;
    chien.passage();
    check('(c3) Chien de garde : à 10 min (< 15 min), sous-fil pas encore relancé', !relancesChien.some(x => x.fil === sfChien.id));

    horloge += 6 * 60e3;
    const resChien = chien.passage();
    check('(c3) Chien de garde : à 16 min, sous-fil muet signalé au parent ET relancé',
      resChien.relances.some(x => x.fil === sfChien.id && x.raison === 'sous_fil_muet')
      && relancesChien.some(x => x.fil === sfChien.id)
      && db.listMessages(nouveauPilote.id).some(m => m.role === 'evenement' && /Sous-fil oublié après redémarrage.*n'a rien rendu/.test(m.content)),
      JSON.stringify({ resChien, relancesChien }));
  }

  // Vérification rapide de decrireEtatFil sur un fil sans réponse
  const etatCheck = decrireEtatFil(db.createThread({ project_id: expose.id, title: 'Vide' }).id, { db, runner, now: t0 });
  check('(b) decrireEtatFil décrit proprement un fil au repos sans message', /au repos, aucun message/.test(etatCheck), etatCheck);
} catch (e) {
  ko++;
  console.log('ERREUR', e.stack || e.message);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\nPassage de main (fiche 9) : ${ok} OK, ${ko} échec(s)`);
  process.exit(ko ? 1 : 0);
}
