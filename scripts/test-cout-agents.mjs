// #96 (lot G, 30/11) : indicateur d'usage dans « Agents en cours » : coût en euros (équivalent API) par session et par
// agent, total des sessions, coût de chaque tour fini. Base jetable, faux runs ; rendu du panneau vérifié par t32.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createEnCours, coutsAgents } from '../server/en-cours.mjs';
import { TAUX_USD_EUR } from '../server/euros.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const proche = (a, b) => a != null && Math.abs(a - b) < 0.0011;

const dir = mkdtempSync(join(tmpdir(), 'jacquard-cout-agents-'));
const db = openDb(join(dir, 'jacquard.db'));
db.raw.exec(`CREATE TABLE IF NOT EXISTS pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, project_id TEXT, thread_id TEXT, commande TEXT NOT NULL, dossier TEXT,
  statut TEXT NOT NULL DEFAULT 'pret', sortie TEXT, code INTEGER, cree_le TEXT NOT NULL, fini_le TEXT, origine TEXT, langage TEXT, debut_le TEXT, arret INTEGER, duree_ms INTEGER)`);
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
const p = db.createProject({ name: 'TP4', parent_id: racine.id });
const f1 = db.createThread({ project_id: p.id, title: 'Rapport TP4' });
const f2 = db.createThread({ project_id: p.id, title: 'Sans session' });
const f3 = db.createThread({ project_id: p.id, title: 'Jamais lancé' });
const ins = db.raw.prepare(`INSERT INTO runs(thread_id, project_id, kind, provider, model, cost_equiv_usd, session_id, ok, started_at) VALUES (?, ?, 'chat', ?, ?, ?, ?, 1, ?)`);
const maint = new Date().toISOString();
// f1 : ancienne session s1 (2 $), session courante s2 (1 $ + 0,5 $).
ins.run(f1.id, p.id, 'claude', 'opus', 1.0, 's1', maint); ins.run(f1.id, p.id, 'claude', 'opus', 1.0, 's1', maint);
ins.run(f1.id, p.id, 'claude', 'opus', 1.0, 's2', maint); ins.run(f1.id, p.id, 'claude', 'opus', 0.5, 's2', maint);
// f2 : pas d'id de session : la « session » = les tours depuis le dernier changement de modèle.
ins.run(f2.id, p.id, 'antigravity', 'gemini', 0.2, null, maint); ins.run(f2.id, p.id, 'claude', 'sonnet', 0.1, null, maint); ins.run(f2.id, p.id, 'claude', 'sonnet', 0.3, null, maint);

const c = coutsAgents(db.raw, [f1.id, f2.id, f3.id]);
check('agent avec sessions : session en cours (1,50 $) et tout le fil (3,50 $), en euros', proche(c.get(f1.id)?.session_eur, 1.5 * TAUX_USD_EUR) && proche(c.get(f1.id)?.fil_eur, 3.5 * TAUX_USD_EUR) && c.get(f1.id).tours === 4, JSON.stringify(c.get(f1.id)));
check('agent sans id de session : session = tours depuis le dernier changement de modèle', proche(c.get(f2.id)?.session_eur, 0.4 * TAUX_USD_EUR) && proche(c.get(f2.id)?.fil_eur, 0.6 * TAUX_USD_EUR), JSON.stringify(c.get(f2.id)));
check('agent sans tour : rien (pas de 0 € trompeur)', !c.has(f3.id));
check('liste vide : rien', coutsAgents(db.raw, []).size === 0);

const orchestration = { instantane: () => ({ noeuds: [
  { id: f1.id, titre: 'Rapport TP4', projet: 'TP4', project_id: p.id, kind: 'fil', etat: 'en_cours', en_cours_depuis: maint },
  { id: f2.id, titre: 'Sans session', projet: 'TP4', project_id: p.id, kind: 'fil', etat: 'file' },
  { id: f3.id, titre: 'Jamais lancé', projet: 'TP4', project_id: p.id, kind: 'fil', etat: 'en_cours' },
] }) };
const E = createEnCours({ db, runner: { running: new Map(), emit: () => {} }, orchestration, scanner: () => ({ dispo: false, liste: [] }), plateforme: 'win32' });
const s = E.instantane();
const a1 = s.agents.find(a => a.id === f1.id), a3 = s.agents.find(a => a.id === f3.id);
check('instantané : chaque agent porte son coût (session, fil)', proche(a1?.cout?.session_eur, 1.29) && proche(a1?.cout?.fil_eur, 3.01) && a3?.cout?.session_eur === null && a3?.cout?.fil_eur === null, JSON.stringify(s.agents.map(a => a.cout)));
check('instantané : total des sessions en cours des agents', proche(s.cout_agents_eur, (1.5 + 0.4) * TAUX_USD_EUR), String(s.cout_agents_eur));
const tour = s.finis.find(x => x.type === 'tour' && x.fil === f1.id);
check('tours finis : coût en euros de chaque tour', tour && [0.86, 0.43].some(v => proche(tour.cout_eur, v)), JSON.stringify(tour));

// Rendu : le panneau affiche ces euros (titre lisible, abonnements non facturés à l'usage).
const web = readFileSync(join(ROOT, 'web', 'en-cours.js'), 'utf8');
check('panneau : coût par agent « X € session · Y € fil » et total à côté de « Agents »', /coutAgent\(a\.cout\)/.test(web) && /\$\{eur\(c\.session_eur\)\} session/.test(web) && /\$\{eur\(c\.fil_eur\)\} fil/.test(web) && /E\.cout_agents_eur != null/.test(web) && /pas facturés à l’usage/.test(web));

db.raw.close?.(); rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
