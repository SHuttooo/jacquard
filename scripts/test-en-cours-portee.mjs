// Portée n-1 du panneau Activité (27/11/2026) : il ne montre que le niveau juste en dessous de l'endroit ouvert.
// Dans Jacquard : ses fils et les Pilotes de ses projets, pas les fils de ces projets (ceux-là : Architecture).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createEnCours } from '../server/en-cours.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)); } };

const db = openDb(join(mkdtempSync(join(tmpdir(), 'jacquard-portee-')), 'jacquard.db'));
const R = db.raw || db;
const p = db.createProject({ name: 'Projet', parent_id: 'jacquard' });
const q = db.createProject({ name: 'Sous-projet', parent_id: p.id });
const cj = db.coordinatorThread('jacquard'), cp = db.coordinatorThread(p.id), cq = db.coordinatorThread(q.id);
const fil = db.createThread({ project_id: p.id, title: 'Fil de l’utilisateur' });
const mk = (pid, titre, parent) => { const t = db.createThread({ project_id: pid, title: titre }); R.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent, t.id); return t; };
const dJ = mk('jacquard', 'Lancé par Jacquard', cj.id), dP = mk(p.id, 'Lancé par le Pilote', cp.id), dF = mk(p.id, 'Lancé par un fil', fil.id), dQ = mk(q.id, 'Petit-fils', cq.id);
const n = (t, parent, kind = 'fil') => ({ id: t.id, titre: t.title, project_id: t.project_id, kind, etat: 'en_cours', parent_thread_id: parent });
const orchestration = { instantane: () => ({ noeuds: [n(dJ, cj.id), n(cp, null, 'coordinateur'), n(cq, null, 'coordinateur'), n(dP, cp.id), n(dF, fil.id), n(dQ, cq.id),
  { id: 'sa', titre: 'sous-agent', kind: 'sous-agent', etat: 'en_cours', parent_thread_id: dF.id }] }) };
const E = createEnCours({ db, runner: { running: new Map() }, orchestration, executeurs: { enCours: () => [] }, plateforme: 'win32' });
const ids = portee => E.instantane(() => true, portee).agents.map(a => a.id).sort();
const egal = (a, b) => JSON.stringify(a) === JSON.stringify([...b].sort());

// 30/11/2026 : la portée est RÉCURSIVE (tout ce qui est en dessous), plus le seul niveau n-1.
check('Jacquard : tout, sous-projets et petit-fils compris', egal(ids({ projet: 'jacquard' }), [dJ.id, cp.id, cq.id, dP.id, dF.id, dQ.id, 'sa']), ids({ projet: 'jacquard' }));
check('projet : ses fils, ceux du sous-projet (petit-fils), le fil lancé par un fil de l’utilisateur ; pas ceux de Jacquard', egal(ids({ projet: p.id }), [cp.id, dP.id, cq.id, dF.id, dQ.id, 'sa']), ids({ projet: p.id }));
check('sous-projet : seulement le sien', egal(ids({ projet: q.id }), [cq.id, dQ.id]), ids({ projet: q.id }));
check('fil : tout ce qu’il a lancé, sous-agents compris', egal(ids({ fil: fil.id }), [dF.id, 'sa']), ids({ fil: fil.id }));
check('fil du Pilote = le projet', egal(ids({ fil: cp.id }), ids({ projet: p.id })));
check('fil lancé : ses sous-agents', egal(ids({ fil: dF.id }), [dF.id, 'sa']), ids({ fil: dF.id }));
// Petit-fils d'un fil de l’utilisateur (3 niveaux) : retrouvé par la récursion.
const ddF = mk(p.id, 'Petit-fils d’un fil', dF.id);
orchestration.instantane = (o => () => { const r = o(); r.noeuds.push(n(ddF, dF.id)); return r; })(orchestration.instantane);
check('3 niveaux : le petit-fils d’un fil de l’utilisateur apparaît dans le projet et dans le fil', ids({ projet: p.id }).includes(ddF.id) && ids({ fil: fil.id }).includes(ddF.id));
check('aucune commande ni processus dans la portée sans plateforme linux', E.instantane(() => true, { projet: p.id }).processus.length === 0);
check('sans portée : tout', ids(null).length === 8, ids(null));
check('la réponse dit sa portée', E.instantane(() => true, { projet: p.id }).portee?.projet === p.id);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
