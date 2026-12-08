// Sortie d'une commande exécutée depuis « En attente de toi » (07/12 soir, Q255) : l'agent la reçoit, coupée si longue.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, String(info).slice(0, 300)); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-attente-sortie-'));
const db = openDb(join(dir, 'j.db'));
try {
  db.createProject({ id: 'p', name: 'P', parent_id: null });
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const tours = [];
  const runner = { emit() {}, running: new Set(), enqueue: (th, txt) => tours.push(txt), runTurn: async o => { tours.push(o.text); }, logActivity() {} };
  let reponse = null;
  const A = createAttente({ db, runner, reglages: () => ({}), lancer: async () => reponse, disponibilite: () => ({ ok: true }) });
  const fil = db.createThread({ project_id: 'p', title: 'Audit' });
  const branches = 'fil/a 1234567 2026-12-07\nfil/b 89abcde 2026-12-06';
  const q = A.deposer({ type: 'geste', titre: 'Lister les branches fil/*', commande: 'git for-each-ref refs/heads/fil', ou: 'pc', from: 'p', th: fil.id });
  t('geste déposé', q.id && !q.error, JSON.stringify(q));
  reponse = { etat: 'fait', info: 'terminé sur le PC (code 0)', sortie: branches };
  await A.executer(q.id);
  t('l’agent est relancé avec la sortie', tours.some(x => /Sortie de la commande :\nfil\/a 1234567/.test(x) && /fil\/b/.test(x)), JSON.stringify(tours));
  const q2 = A.deposer({ type: 'geste', titre: 'Journal long', commande: 'Get-Content build.log', ou: 'pc', from: 'p', th: fil.id });
  reponse = { etat: 'fait', info: 'ok', sortie: 'D'.repeat(3000) + 'M'.repeat(10000) + 'F'.repeat(3000) };
  tours.length = 0; await A.executer(q2.id);
  t('sortie longue coupée au milieu (début et fin gardés)', tours.some(x => /caractères coupés/.test(x) && x.includes('DDDD') && x.includes('FFFF') && x.length < 7000), tours[0]?.length);
  const q3 = A.deposer({ type: 'geste', titre: 'Compiler le jeu avec le lot 74', commande: 'Build.bat AstrolabEditor', ou: 'pc', from: 'p', th: fil.id });
  reponse = { etat: 'echec', info: 'terminé sur le PC (code 6)', sortie: 'error C2065: identificateur non déclaré' };
  tours.length = 0; await A.executer(q3.id);
  t('échec : la sortie part aussi à l’agent', tours.some(x => /C2065/.test(x)) || db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? ORDER BY id DESC LIMIT 1`).get(fil.id)?.content?.includes('C2065'));
  // Dernière exécution gardée dans l'élément (Q257 : seul « erreurs: [ » restait)
  const det3 = JSON.parse(db.raw.prepare('SELECT detail FROM demandes WHERE id = ?').get(q3.id).detail);
  t('dernière exécution gardée : état, raison, sortie complète', det3.derniere_execution?.etat === 'echec' && /code 6/.test(det3.derniere_execution.info) && /C2065/.test(det3.derniere_execution.sortie || ''), JSON.stringify(det3.derniere_execution));
} catch (e) { t('sans exception', false, e.stack); }
finally { try { db.close?.(); } catch {} rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
