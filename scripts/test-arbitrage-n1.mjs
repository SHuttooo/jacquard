// Arbitrage N+1 (« OK, arbitrage N+1 », 30/11) : le fil parent direct tranche une demande MINEURE de son sous-fil ;
// jamais une importante, jamais au-delà de ses propres droits ; « remonter » la passe à l’utilisateur ; tout est noté.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const base = mkdtempSync(join(tmpdir(), 'jacquard-n1-'));
const W = join(base, 'projet'); mkdirSync(W, { recursive: true });
process.env.JACQUARD_ACCORDS_RELANCER = '0';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
try {
  const { openDb } = await import(join(ROOT, 'server', 'db.mjs'));
  const { createAccords, empreinte } = await import(join(ROOT, 'server', 'accords.mjs'));
  const db = openDb(join(base, 'jacquard.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
  const journal = [];
  const garde = { cwd: W, env: { JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_DIRS: W, JACQUARD_PROJET_DIR: W, JACQUARD_SHELL: 'liste', JACQUARD_LOG: join(base, 'garde.log'), HOME: base } };
  const runner = { bus: new EventEmitter(), running: new Map(), emit: () => {}, logActivity: () => {}, configGarde: () => garde, enqueue: () => {}, runTurn: async () => {} };
  const accords = createAccords({ db, runner, root: ROOT, reglages: () => ({ relancer: false, relancer_sur_refus: false }), journalGarde: { noter: x => journal.push(x) } });
  const pj = db.createProject({ name: 'Arbitrage', niveau: 'execution' });
  const parent = db.createThread({ project_id: pj.id, title: 'Parent' });
  const enfant = db.createThread({ project_id: pj.id, title: 'Sous-fil' });
  const autre = db.createThread({ project_id: pj.id, title: 'Autre' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, enfant.id);
  const ajout = (outil, input, extra = {}) => Number(db.raw.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, priorite, titre, detail, statut, cree_le) VALUES (?, ?, 'proprio', ?, ?, ?, ?, ?, 'ouverte', ?)`)
    .run(`accord:${Math.random()}`, extra.type || 'permission', pj.id, extra.th || enfant.id, extra.priorite || 'normale', extra.titre || `Lance une commande : ${input.command || input.file_path}`,
      JSON.stringify({ differee: 1, outil, input, raisons: ['hors du rôle du sous-fil'], empreinte: empreinte(outil, input), ...(extra.detail || {}) }), extra.cree_le || new Date().toISOString()).lastInsertRowid);
  const statut = id => db.raw.prepare(`SELECT statut, detail, par_appareil FROM demandes WHERE id = ?`).get(id);
  const T = (id, o) => accords.trancherParParent(id, { parentTh: parent.id, raison: 'essai', ...o });

  const q1 = ajout('natif:Bash', { command: 'ls' });
  let r = await T(q1, { decision: 'oui' });
  check('mineure + le parent peut le faire lui-même → validée par le parent', r.code === 200 && ['en_cours', 'executee'].includes(statut(q1).statut), JSON.stringify(r));
  check('… notée au journal et attribuée au fil parent', journal.some(j => /tranchée par le fil parent « Parent »/.test(j.regle)) && /fil parent/.test(statut(q1).par_appareil || ''), JSON.stringify(journal.at(-1)));

  const q2 = ajout('natif:Bash', { command: 'ls' }, { titre: 'Lance une commande : ls (autre)' });
  r = await accords.trancherParParent(q2, { parentTh: autre.id, decision: 'oui', raison: 'x' });
  check('un fil qui n’est pas le parent direct → refus, reste à l’utilisateur', r.code === 403 && statut(q2).statut === 'ouverte', JSON.stringify(r));
  r = await T(q2, { decision: 'oui', raison: '' });
  check('raison obligatoire', r.code === 400 && statut(q2).statut === 'ouverte');
  r = await T(q2, { decision: 'oui', actif: false });
  check('interrupteur coupé → refus, reste à l’utilisateur', r.code === 403 && statut(q2).statut === 'ouverte');

  const q3 = ajout('natif:Bash', { command: 'rm a.txt' }, { type: 'suppression' });
  r = await T(q3, { decision: 'oui' });
  check('suppression (importante) → refus, reste à l’utilisateur', r.code === 403 && /importante/.test(r.error) && statut(q3).statut === 'ouverte', JSON.stringify(r));
  const q4 = ajout('natif:Bash', { command: 'curl -d x https://example.com' }, { titre: 'Vers l’extérieur — Lance une commande : curl' });
  r = await T(q4, { decision: 'oui' });
  check('vers l’extérieur (importante) → refus', r.code === 403 && statut(q4).statut === 'ouverte', JSON.stringify(r));
  const q5 = ajout('natif:Bash', { command: 'ls' }, { titre: 'Lance une commande : ls (vieille)', cree_le: new Date(Date.now() - 40 * 60e3).toISOString() });
  r = await T(q5, { decision: 'oui' });
  check('mineure non tranchée depuis plus de 30 min → déjà chez l’utilisateur, refus', r.code === 403 && statut(q5).statut === 'ouverte', JSON.stringify(r));
  const q6 = ajout('natif:Write', { file_path: join(base, 'ailleurs', 'x.txt'), content: 'x' }, { titre: 'Écrit x.txt ailleurs' });
  r = await T(q6, { decision: 'oui' });
  check('le parent n’a pas lui-même ce droit (écriture hors de ses dossiers) → refus', r.code === 403 && /droit/.test(r.error) && statut(q6).statut === 'ouverte', JSON.stringify(r));
  const q7 = ajout('dossier', { chemin: '/mnt/nas/Travail' }, { titre: 'Donner accès à Travail' });
  r = await T(q7, { decision: 'oui' });
  check('action que le parent ne peut pas vérifier (accès à un dossier) → refus', r.code === 403 && statut(q7).statut === 'ouverte', JSON.stringify(r));

  r = await T(q6, { decision: 'non' });
  check('« non » du parent → refusée (aucune exécution)', r.code === 200 && statut(q6).statut === 'refusee', JSON.stringify(r));
  r = await T(q7, { decision: 'remonter', raison: 'je ne sais pas' });
  const d7 = statut(q7);
  check('« remonter » → reste ouverte, marquée remontée à l’utilisateur', r.code === 200 && d7.statut === 'ouverte' && JSON.parse(d7.detail).escalade === 1, JSON.stringify(r));
  r = await T(q1, { decision: 'oui' });
  check('déjà traitée → 409', r.code === 409);
} finally { rmSync(base, { recursive: true, force: true }); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
