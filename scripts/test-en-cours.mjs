// Tests du panneau « En cours » (server/en-cours.mjs) : vrais processus sur la machine (Linux), base jetable.
// Un faux « serveur de test » est lancé comme si un agent l'avait démarré (JACQUARD_FIL dans son environnement) :
// il doit apparaître avec son port, passer « orphelin » quand son fil ne travaille plus, et s'arrêter au Stop.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { openDb } from '../server/db.mjs';
import { createEnCours, scannerProcessus, processusVisibles, resumeCommande } from '../server/en-cours.mjs';

if (process.platform !== 'linux') { console.log('test-en-cours : processus lisibles seulement sous Linux (machine de Jacquard), test sauté'); process.exit(0); }
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
// Vivant = existe et n'est pas un zombie (un processus tué attend parfois d'être ramassé par init).
const vivant = pid => { try { const st = readFileSync(`/proc/${pid}/stat`, 'utf8'); return st.slice(st.lastIndexOf(')') + 2)[0] !== 'Z'; } catch { return false; } };

const db = openDb(join(mkdtempSync(join(tmpdir(), 'jacquard-en-cours-')), 'jacquard.db'));
db.raw.exec(`CREATE TABLE IF NOT EXISTS pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, project_id TEXT, thread_id TEXT, commande TEXT NOT NULL, dossier TEXT,
  statut TEXT NOT NULL DEFAULT 'pret', sortie TEXT, code INTEGER, cree_le TEXT NOT NULL, fini_le TEXT, origine TEXT, langage TEXT, debut_le TEXT, arret INTEGER, duree_ms INTEGER)`);
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
const p = db.createProject({ name: 'Site maman', parent_id: racine.id });
const autre = db.createProject({ name: 'Projet d’un autre', parent_id: racine.id });
const fil = db.createThread({ project_id: p.id, title: 'Refonte ferme' });
const filAutre = db.createThread({ project_id: autre.id, title: 'Pas à moi' });

const running = new Map();
const evs = [];
const runner = { running, emit: e => evs.push(e) };
const orchestration = { instantane: () => ({ noeuds: [{ id: 'x1', titre: 'Fil délégué', projet: 'Site maman', project_id: p.id, kind: 'fil', etat: 'en_cours', en_cours_depuis: new Date().toISOString(), parent_thread_id: fil.id }, { id: 'x2', titre: 'fini', etat: 'fini', project_id: p.id }] }) };
const travaux = [{ id: 'x-1', statut: 'en_cours', executeur: 'bac', commande: 'npm test', fil: fil.id, debut: new Date().toISOString() }];
const arretes = [];
const executeurs = { enCours: () => travaux.filter(t => !arretes.includes(t.id)), arreter: id => { arretes.push(id); return true; } };
const visible = pid => pid !== autre.id;
const E = createEnCours({ db, runner, orchestration, executeurs });

// Serveur oublié par un agent : sh -c « node serveur » (deux processus, une seule ligne attendue), avec le port.
const code = `require('http').createServer((q,r)=>r.end('ok')).listen(0,'127.0.0.1',function(){console.log(this.address().port)}); setInterval(()=>{},1e6)`;
const srv = spawn('sh', ['-c', `node -e "${code}"`], { env: { ...process.env, JACQUARD_FIL: fil.id, JACQUARD_PROJET: p.id }, stdio: ['ignore', 'pipe', 'ignore'], detached: true });
const port = await new Promise(r => srv.stdout.once('data', d => r(Number(String(d).trim()))));
// Serveur d'un projet non visible, et processus quelconque sans port ni fil : ne doivent pas apparaître.
const srvAutre = spawn('node', ['-e', code], { env: { ...process.env, JACQUARD_FIL: filAutre.id, JACQUARD_PROJET: autre.id }, stdio: ['ignore', 'pipe', 'ignore'] });
await new Promise(r => srvAutre.stdout.once('data', r));
const neutre = spawn('sleep', ['60'], { stdio: 'ignore' });
// Serveur qui n'a pas été lancé par un agent (dictée, outil de l’utilisateur…) : montré, jamais arrêtable d'ici.
const libre = spawn('node', ['-e', code], { env: (({ JACQUARD_FIL, JACQUARD_PROJET, ...r }) => r)(process.env), stdio: ['ignore', 'pipe', 'ignore'] });
await new Promise(r => libre.stdout.once('data', r));
// Infrastructure d'un agent (serveur MCP de Jacquard) : jamais montrée.
const infra = spawn('sh', ['-c', 'exec -a "node /app/server/mcp.mjs" sleep 60'], { env: { ...process.env, JACQUARD_FIL: fil.id }, stdio: 'ignore' });
await pause(300);

db.raw.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, statut, cree_le, debut_le, origine) VALUES ('proprio', ?, ?, 'npm run dev', 'en_cours', ?, ?, 'agent')`).run(p.id, fil.id, new Date().toISOString(), new Date().toISOString());
db.raw.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, statut, cree_le, origine) VALUES ('proprio', ?, ?, 'secret', 'en_cours', ?, 'agent')`).run(autre.id, filAutre.id, new Date().toISOString());
db.raw.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, statut, code, cree_le, fini_le) VALUES ('proprio', ?, ?, 'git status', 'fini', 1, ?, ?)`).run(p.id, fil.id, new Date().toISOString(), new Date().toISOString());
db.addRun({ thread_id: fil.id, project_id: p.id, kind: 'chat', provider: 'claude', ok: true, started_at: new Date().toISOString() });
db.addRun({ thread_id: fil.id, project_id: p.id, kind: 'chat', provider: 'claude', ok: false, erreur: 'quota atteint', started_at: new Date().toISOString() });
db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES ('q1', 'choix', ?, ?, 'Valider ?', ?)`).run(p.id, fil.id, new Date().toISOString());

check('résumé de commande : « sh -c » retiré', resumeCommande(['sh', '-c', 'npx vite --port 5173']) === 'npx vite --port 5173');
check('résumé de commande : node + script', resumeCommande(['/usr/bin/node', '/app/node_modules/vite/bin/vite.js', '--port', '5']) === 'bin/vite.js --port 5');

running.set(fil.id, {});
let e = E.instantane(visible);
let l = e.processus.filter(x => x.fil === fil.id);
check('serveur de l’agent visible, une seule ligne pour sh + node', l.length === 1, JSON.stringify(l.map(x => x.commande)));
check('… avec son port', l[0]?.ports.some(x => x.port === port && x.ecoute === 'localhost'), JSON.stringify(l[0]?.ports));
check('… et le fil qui l’a lancé (au travail → pas orphelin)', l[0]?.origine === 'fil' && l[0]?.titre_fil === 'Refonte ferme');
check('… arbre de 2 processus', l[0]?.processus === 2, l[0]?.processus);
check('processus d’un projet non visible : absent', !e.processus.some(x => x.fil === filAutre.id));
check('processus quelconque (sans fil ni port) : absent', !e.processus.some(x => x.pid === neutre.pid));
check('infrastructure de l’agent (mcp.mjs) : absente', !e.processus.some(x => x.pid === infra.pid));
check('le serveur Jacquard lui-même : absent', !e.processus.some(x => x.pid === process.pid));
check('agents : délégué en cours listé, fini absent', e.agents.some(a => a.id === 'x1') && !e.agents.some(a => a.id === 'x2'));
check('agents : fil de l’utilisateur qui travaille listé', e.agents.some(a => a.id === fil.id && a.titre === 'Refonte ferme'));
check('commande PC en cours listée, celle d’un autre projet non', e.pc.length === 1 && e.pc[0].commande === 'npm run dev');
check('travail d’exécuteur listé', e.travaux.length === 1);
check('finis 24 h : 2 tours + 1 commande PC, 2 échecs', e.compte_finis === 3 && e.compte_echecs === 2, `${e.compte_finis}/${e.compte_echecs}`);
check('ce qui attend l’utilisateur : un compteur, pas une 2e liste', e.attente === 1);

// Refonte 30/11 : une tâche et le fil qui l'exécute = UNE ligne ; la plomberie du bac à sable n'est jamais un travail.
{
  const nt = db.raw.prepare(`INSERT INTO tasks(project_id, thread_id, titre, consigne, etat, created_at, updated_at) VALUES (?, ?, 'Refonte ferme', 'x', 'en_cours', ?, ?)`).run(p.id, fil.id, new Date().toISOString(), new Date().toISOString()).lastInsertRowid;
  const nt2 = db.raw.prepare(`INSERT INTO tasks(project_id, thread_id, titre, consigne, etat, created_at, updated_at) VALUES (?, NULL, 'Fil délégué', 'x', 'en_cours', ?, ?)`).run(p.id, new Date().toISOString(), new Date().toISOString()).lastInsertRowid;
  const f = E.instantane(visible);
  check('tâche portée par son fil (thread_id) : pas de ligne de tâche en double', !f.taches.some(t => t.id === nt) && f.agents.find(a => a.id === fil.id)?.tache?.id === nt, JSON.stringify(f.taches.map(t => t.id)));
  check('tâche sans thread_id mais de même titre qu’un fil : fusionnée aussi', !f.taches.some(t => t.id === nt2) && f.agents.find(a => a.id === 'x1')?.tache?.id === nt2);
  check('le total ne compte ni les processus de fond ni la tâche fusionnée', f.total === f.agents.length + f.taches.length + f.travaux.length, `${f.total}`);
  db.raw.prepare(`DELETE FROM tasks WHERE id IN (?, ?)`).run(nt, nt2);
}
{
  const cmd = c => ({ pid: 0, ppid: 1, pgid: 1, cmd: ['sh', '-c', c], env: { JACQUARD_FIL: 'f' }, ports: [], cwd: '/', depuis: null });
  const liste = [cmd('socat UNIX-LISTEN:/tmp/jacquard-x.sock,fork EXEC:foo'), cmd('exec 3<&- || exit 126; source /x'), cmd('{ set +euvx unset TMOUT readonly; }'), cmd('npm run build')].map((p, i) => ({ ...p, pid: 900 + i }));
  const v = processusVisibles({ dispo: true, liste, parPid: new Map(liste.map(p => [p.pid, p])), ancetres: new Set(), soi: 1 });
  check('socat / exec 3<&- / { set +euvx… : jamais listés, une vraie commande reste', v.length === 1 && /npm run build/.test(v[0].commande), JSON.stringify(v.map(x => x.commande)));
}

running.delete(fil.id);
e = E.instantane(visible);
l = e.processus.filter(x => x.fil === fil.id);
check('fil fini → serveur orphelin, compté', l[0]?.origine === 'orphelin' && e.orphelins >= 1);

// Arrêts
let refus = '';
try { await E.arreterProcessus(process.pid, { visible, attente: 10 }); } catch (err) { refus = err.message; }
check('Stop refusé sur le serveur Jacquard', /refusé/.test(refus), refus);
refus = '';
try { await E.arreterProcessus(neutre.pid, { visible, attente: 10 }); } catch (err) { refus = err.message; }
check('Stop refusé sur un processus qui n’est pas d’un agent', /refusé/.test(refus), refus);
refus = '';
try { await E.arreterProcessus(libre.pid, { visible, attente: 10 }); } catch (err) { refus = err.message; }
check('serveur pas lancé par un agent : montré (origine inconnue) mais Stop refusé', E.instantane(visible).processus.some(x => x.pid === libre.pid && x.origine === 'inconnue') && /refusé/.test(refus) && vivant(libre.pid), refus);
refus = '';
try { await E.arreterProcessus(srvAutre.pid, { visible, attente: 10 }); } catch (err) { refus = err.message; }
check('Stop refusé sur le processus d’un projet non visible', !!refus && vivant(srvAutre.pid), refus);

const enfant = scannerProcessus().liste.find(x => x.ppid === srv.pid)?.pid;
const r = await E.arreterProcessus(srv.pid, { visible, attente: 500 });
await pause(200);
check('Stop : le shell et le serveur sont arrêtés', !vivant(srv.pid) || srv.exitCode !== null || srv.signalCode, `${r.arretes}`);
check('… y compris l’enfant node (le port est libéré)', enfant && !vivant(enfant), enfant);
check('… réponse avec la commande et le port (pour le journal d’audit)', r.ports.includes(port) && r.fil === fil.id && r.arretes === 2, JSON.stringify(r));
check('… un événement relance le panneau', evs.some(x => x.type === 'en_cours'));
check('après l’arrêt : plus listé', !E.instantane(visible).processus.some(x => x.fil === fil.id));

const idPC = E.instantane(visible).pc[0].id;
E.arreterPC(idPC, { visible });
check('Stop d’une commande PC : arrêt demandé à l’appli du PC (arret = 1)', db.raw.prepare(`SELECT arret FROM pc_travaux WHERE id = ?`).get(idPC).arret === 1);
refus = '';
try { E.arreterPC(2, { visible }); } catch (err) { refus = err.message; }
check('Stop refusé sur la commande PC d’un projet non visible', /introuvable/.test(refus), refus);
E.arreterTravail('x-1', { visible });
check('Stop d’un travail d’exécuteur', arretes.includes('x-1'));

// Linux seulement : ailleurs, liste vide et pas d'erreur
const W = createEnCours({ db, runner, orchestration, executeurs, plateforme: 'win32' });
check('sous Windows : pas de liste de processus, le reste marche', W.instantane(visible).processus.length === 0 && W.instantane(visible).processus_dispo === false && W.instantane(visible).agents.length > 0);
check('processusVisibles sans /proc : vide', processusVisibles({ dispo: false, liste: [] }).length === 0);

for (const c of [srvAutre, neutre, infra, libre]) { try { c.kill('SIGKILL'); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
