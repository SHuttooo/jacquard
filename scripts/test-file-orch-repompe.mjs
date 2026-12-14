// EG (10/12) : une entrée en file d'orchestration sans aucun fil au travail (rien pour déclencher un pompage) doit partir
// d'elle-même au passage périodique, sinon son Pilote attend « ses sous-fils » sans fin.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-repompe-'));
let db;
try {
  db = openDb(join(dir, 'r.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  const bus = new EventEmitter(); const running = new Map(); const lances = [];
  const runner = { bus, running, emit: ev => bus.emit('ev', ev), logActivity: () => {}, stop: () => {},
    runTurn({ thread }) { running.set(thread.id, true); lances.push(thread.id); return new Promise(() => {}); } };
  const minuteurs = [];
  const O = createOrchestration({ db, runner, getRegles: () => ({ orchestration: { profondeur_max: 3, fils_simultanes: 2 } }), machine: 'NAS', fournisseurs: () => [{ id: 'codex' }],
    periodique: (f, ms) => { minuteurs.push({ f, ms }); return 0; } });
  check('un passage périodique est armé', minuteurs.length === 1 && minuteurs[0].ms <= 60e3, JSON.stringify(minuteurs.map(m => m.ms)));
  const p = db.createProject({ name: 'Banc file', kind: 'code', niveau: 'edition' });
  const parent = db.coordinatorThread(p.id);
  const fil = db.createThread({ project_id: p.id, title: 'Lot remis en file', parent_thread_id: parent.id });
  db.raw.prepare(`INSERT INTO orch_file(thread_id, parent_thread_id, projet_nom, sel, role, consigne, author, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(fil.id, parent.id, p.name, 'codex:gpt-6.2-sol', null, 'Reprends le lot', 'jacquard', new Date().toISOString());
  check('aucun fil au travail avant le passage', running.size === 0);
  for (const m of minuteurs) m.f();
  check('le passage périodique démarre l’entrée en file', lances.includes(fil.id), JSON.stringify(lances));
  check('la file est vidée', !db.raw.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ?`).get(fil.id));
} finally { try { db?.raw?.close?.(); } catch {} try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
