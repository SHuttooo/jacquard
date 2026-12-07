// État gardé sur disque et relu au démarrage (revue d'architecture du 30/11, P8/P9 ; amélioration auto du 30/11) :
//   - relais des fils en attente de regroupement (orchestration.retours → data/relais-en-attente.json) ;
//   - mises à l'écart des fournisseurs (santé → data/sante-fournisseurs.json).
// Un « redémarrage » = une nouvelle instance du module sur le même dossier.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { createSante } from '../server/sante-fournisseurs.mjs';

const dir = mkdtempSync(join(tmpdir(), 'jacquard-etat-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), activite = [];
  const emit = ev => bus.emit('ev', ev);
  return {
    bus, running, emit, activite, tours,
    logActivity: a => activite.push(a),
    stop: () => {},
    runTurn({ thread, text }) {
      running.set(thread.id, true);
      db.addMessage({ thread_id: thread.id, role: 'user', author: 'jacquard', content: text });
      return new Promise((res, rej) => {
        tours.set(thread.id, {
          finir: (contenu = 'fait') => { const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu }); running.delete(thread.id); tours.delete(thread.id); res({ message: m }); },
          echouer: e => { running.delete(thread.id); tours.delete(thread.id); rej(new Error(e)); },
        });
      });
    },
  };
}

try {
  // ---------------- Relais en attente ----------------
  const db = openDb(join(dir, 'u.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  const regles = { orchestration: { profondeur_max: 3, fils_simultanes: 4, fenetre_relais_s: 60 } };
  const runner1 = fauxRunner(db);
  const notes1 = [];
  const O1 = createOrchestration({ db, runner: runner1, getRegles: () => regles, notifier: (th, t) => notes1.push([th, t]), dossierEtat: dir });
  const code = db.createProject({ name: 'Relais', kind: 'code', niveau: 'edition' });
  const racine = db.coordinatorThread('jacquard');
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Deux analyses' });
  const a = O1.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Analyse A', consigne: 'a' });
  const b = O1.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Analyse B', consigne: 'b' });
  runner1.tours.get(a.fil).finir('RESULTAT-A');
  await pause(60);
  const f = join(dir, 'relais-en-attente.json');
  check('Compte rendu de A en attente de B (regroupement) : pas encore relayé', notes1.length === 0, JSON.stringify(notes1));
  const surDisque = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  check('… et gardé sur disque (relais-en-attente.json)', surDisque[racine.id]?.length === 1 && /RESULTAT-A/.test(surDisque[racine.id][0].texte) && !!surDisque[racine.id][0].recu_le, JSON.stringify(surDisque));

  // « Redémarrage » : B a été tué avec le serveur (plus rien ne tourne), nouvelle orchestration sur le même dossier.
  const runner2 = fauxRunner(db);
  const notes2 = [];
  const O2 = createOrchestration({ db, runner: runner2, getRegles: () => regles, notifier: (th, t) => notes2.push([th, t]), dossierEtat: dir });
  const n = O2.reprendreRelais();
  check('Au démarrage : le compte rendu est relu et relayé au parent (aucun frère ne travaille)', n === 1 && notes2.length === 1 && notes2[0][0] === racine.id && /RESULTAT-A/.test(notes2[0][1]), JSON.stringify({ n, notes2 }));
  check('Relayé : le fichier est vidé (pas de double relais au démarrage suivant)', !existsSync(f) || Object.keys(JSON.parse(readFileSync(f, 'utf8'))).length === 0);
  const O3 = createOrchestration({ db, runner: fauxRunner(db), getRegles: () => regles, notifier: () => { throw new Error('ne doit pas être appelé'); }, dossierEtat: dir });
  check('Démarrage suivant : rien à reprendre', O3.reprendreRelais() === 0);
  check('Activité : la reprise des relais est notée', runner2.activite.some(x => /repris après un redémarrage/.test(x.texte)));

  // Ancien compte rendu (plus de 24 h) : écarté.
  writeFileSync(f, JSON.stringify({ [racine.id]: [{ titre: 'vieux', projet: 'x', pid: code.id, tid: b.fil, statut: 'ok', texte: 'VIEUX', recu_le: new Date(Date.now() - 30 * 3600e3).toISOString() }] }));
  const notes4 = [];
  const O4 = createOrchestration({ db, runner: fauxRunner(db), getRegles: () => regles, notifier: (th, t) => notes4.push(t), dossierEtat: dir });
  check('Compte rendu de plus de 24 h : écarté, pas relayé', O4.reprendreRelais() === 0 && notes4.length === 0);
  // Fichier abîmé : démarrage normal.
  writeFileSync(f, '{pas du json');
  const O5 = createOrchestration({ db, runner: fauxRunner(db), getRegles: () => regles, notifier: () => {}, dossierEtat: dir });
  check('Fichier de relais abîmé : ignoré, aucun plantage', O5.reprendreRelais() === 0);
  // Sans dossier (usage historique) : rien sur disque.
  const O6 = createOrchestration({ db, runner: fauxRunner(db), getRegles: () => regles, notifier: () => {} });
  check('Sans dossierEtat : reprendreRelais ne fait rien', O6.reprendreRelais() === 0);

  // ---------------- Santé des fournisseurs ----------------
  let t = Date.parse('2026-11-30T12:00:00Z');
  const now = () => t;
  const fs = join(dir, 'sante-fournisseurs.json');
  const lm = { id: 'lmstudio', nom: 'LM Studio', local: true, status: async () => ({ ok: false, detail: 'ECONNREFUSED' }) };
  const cl = { id: 'claude', nom: 'Claude', local: false, status: async () => ({ ok: true }) };
  const S1 = createSante({ now, fichier: fs, paliers: [30e3, 60e3, 300e3] });
  S1.noterEchec(lm, 'ECONNREFUSED'); S1.noterEchec(lm, 'ECONNREFUSED');
  S1.noterEchec(cl, 'usage limit reached');
  check('Écarts écrits sur disque (local injoignable, Claude en quota)', existsSync(fs) && (o => o.lmstudio?.echecs === 2 && o.claude?.quotaJusqua > t)(JSON.parse(readFileSync(fs, 'utf8'))), existsSync(fs) && readFileSync(fs, 'utf8'));
  t += 10e3;
  const S2 = createSante({ now, fichier: fs, paliers: [30e3, 60e3, 300e3] });
  check('Après redémarrage : LM Studio toujours à l\'écart (pas de nouvel essai perdu)', !!S2.misALEcart(lm) && S2.etat(lm).etat === 'injoignable', JSON.stringify(S2.etat(lm)));
  check('Après redémarrage : Claude toujours en quota', S2.etat(cl).etat === 'quota', JSON.stringify(S2.etat(cl)));
  const d = await S2.disponible(lm);
  check('disponible() refuse sans sonder (mis à l\'écart relu)', d.ok === false && d.ecart === true, JSON.stringify(d));
  S2.noterEchec(lm, 'ECONNREFUSED');
  check('Les échecs continuent de compter après redémarrage (palier suivant : 5 min)', S2.misALEcart(lm)?.echecs === 3 && S2.misALEcart(lm).jusqua === t + 300e3, JSON.stringify(S2.misALEcart(lm)));
  S2.noterSucces('lmstudio');
  const apres = JSON.parse(readFileSync(fs, 'utf8'));
  check('Succès : l\'écart est effacé aussi sur disque', !apres.lmstudio && !!apres.claude, JSON.stringify(apres));
  t += 3600e3 * 6;
  const S3 = createSante({ now, fichier: fs, paliers: [30e3, 60e3, 300e3] });
  check('Écart échu pendant l\'arrêt : oublié au démarrage', !S3.misALEcart(cl) && S3.etat(cl).etat === 'disponible', JSON.stringify(S3.etat(cl)));
  writeFileSync(fs, 'abîmé');
  check('Fichier de santé abîmé : démarrage normal', createSante({ now, fichier: fs }).etat(cl).etat === 'disponible');
  check('Sans fichier : comportement d\'avant (rien sur disque)', (() => { const S = createSante({ now }); S.noterEchec(lm, 'x'); return !!S.misALEcart(lm); })());
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
