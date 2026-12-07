// Essai RÉEL du cadrage (01/12) : une demande courte de l’utilisateur, telle qu'il l'a vraiment écrite, rejouée avec les vrais
// modèles sur une instance d'essai (base jetable, copie des fichiers, journal coupé), avec le code donné (ESSAI_CODE :
// next pour « avant », le chantier pour « après »). On laisse travailler ESSAI_DUREE_S secondes, puis on relève ce que
// Jacquard a fait : outils appelés (journal du garde), skills lues, sous-fils lancés, plan, fichiers produits, réponses.
// À lancer DANS le conteneur jacquard (vrais CLI et comptes de l’utilisateur), jamais sur le service :
//   ESSAI_CODE=/app/data/jacquard-next ESSAI_SCENARIO=oral-fil ESSAI_PORT=7821 ESSAI_DIR=/app/data/chantiers/essai-cadrage/avant \
//   JACQUARD_JOURNAL_URL=http://127.0.0.1:9 JACQUARD_JOURNAL_JETON_FICHIER=/nonexistent node scripts/essai-cadrage.mjs
// Scénarios : oral-fil (fil de travail du projet), oral-principal (conversation principale de Jacquard).
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, cpSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CODE = process.env.ESSAI_CODE || ROOT;
const SCEN = process.env.ESSAI_SCENARIO || 'oral-fil';
const PORT = process.env.ESSAI_PORT || '7821', U = `http://127.0.0.1:${PORT}`;
const DIR = process.env.ESSAI_DIR || `/app/data/chantiers/essai-cadrage/${SCEN}`;
const DUREE = Number(process.env.ESSAI_DUREE_S || 1500) * 1000;
const SRC = process.env.ESSAI_SOURCES || '/mnt/nas/Projets/jacquard/projets/jacquard/donnees';
const PJ = 'pieces-jointes/7ee01bb1/2026-11-30-19-50-43-EPU5 2026 - Presentation ROB B.pdf';
// La demande telle que l’utilisateur la tape (format réel d'une pièce jointe déposée dans le fil).
const DEMANDE = `fais-moi la présentation de mon oral d'anglais sur mon stage\n\n[Pièces jointes, dans le dossier du projet : donnees/${PJ}. Lis-les avec Read si besoin.]`;

let cookie = '';
const api = async (p, method = 'GET', body) => { const r = await fetch(U + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fichiers = d => { const l = []; const w = x => { let es = []; try { es = readdirSync(x, { withFileTypes: true }); } catch { return; } for (const e of es) { if (e.name.startsWith('.')) continue; const p = join(x, e.name); if (e.isDirectory()) w(p); else { try { l.push({ rel: relative(d, p), mtime: statSync(p).mtimeMs, taille: statSync(p).size }); } catch {} } } }; w(d); return l; };

rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });
// Skills de l’utilisateur (data/competences : presentation-sobre…) copiées dans l'instance.
if (existsSync('/app/data/competences')) cpSync('/app/data/competences', join(DIR, 'competences'), { recursive: true });
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(CODE, 'server', 'index.mjs')], { cwd: CODE,
  env: { ...process.env, JACQUARD_TEST_DIR: DIR, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: `essai-cadrage-${PORT}-0123456789abcdef`, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_TEST_LMSTUDIO: 'http://127.0.0.1:9/v1', JACQUARD_TEST_AGY: '/usr/local/bin/agy', JACQUARD_JOURNAL_URL: 'http://127.0.0.1:9', JACQUARD_JOURNAL_JETON_FICHIER: '/nonexistent' },
  stdio: ['ignore', 'ignore', 'pipe'], detached: true }); // groupe à part : l'arrêt emporte aussi les agents (CLI)
let erreurs = ''; srv.stderr.on('data', d => { erreurs = (erreurs + d).slice(-4000); });
const rapport = { scenario: SCEN, code: CODE, demande: DEMANDE, debut: new Date().toISOString() };
try {
  if (!await attendreServeur(U + '/api/login/etat')) throw new Error('serveur muet : ' + erreurs);
  await api('/api/login', 'POST', { identifiant: 'proprio', nom: 'L’utilisateur', phrase: 'phrase de test longue' });
  const db = new DatabaseSync(join(DIR, 'jacquard.db'));
  const racine = db.prepare(`SELECT id FROM projects WHERE kind = 'racine' ORDER BY created_at LIMIT 1`).get()?.id;
  if (!racine) throw new Error('pas de projet racine');
  const PR = join(DIR, 'projets', racine);
  // Ce que l’utilisateur avait le 01/12 à midi : la consigne de l'oral en pièce jointe, son rapport de stage et son site (lecture).
  mkdirSync(dirname(join(PR, 'donnees', PJ)), { recursive: true });
  cpSync(join(SRC, PJ), join(PR, 'donnees', PJ));
  db.prepare(`UPDATE projects SET dossiers = ? WHERE id = ?`).run(JSON.stringify([
    { chemin: '/mnt/nas/Travail/Stage-ROB4', ecriture: false, base: false },
    { chemin: '/mnt/nas/Projets/siteweb/public/openamr', ecriture: false, base: false }]), racine);
  const avant = new Map(fichiers(PR).map(f => [f.rel, f.mtime]));
  let th;
  if (SCEN === 'oral-principal') {
    // La conversation principale d'une instance neuve n'existe qu'à sa première ouverture (db.coordinatorThread) : créée ici.
    th = db.prepare(`SELECT id FROM threads WHERE project_id = ? AND kind = 'coordinateur' ORDER BY created_at LIMIT 1`).get(racine)?.id;
    if (!th) { th = randomUUID(); const n = new Date().toISOString(); db.prepare(`INSERT INTO threads(id, project_id, title, kind, created_at, updated_at) VALUES (?, ?, 'Jacquard', 'coordinateur', ?, ?)`).run(th, racine, n, n); }
  }
  if (!th) th = (await api('/api/threads', 'POST', { project_id: racine })).id;
  rapport.fil = th;
  const t0 = Date.now();
  await api(`/api/threads/${th}/messages`, 'POST', { text: DEMANDE });
  // Laisser travailler (sous-fils compris) jusqu'à la fin ou au délai ; un point toutes les 30 s.
  let calme = 0;
  while (Date.now() - t0 < DUREE) {
    await sleep(30000);
    const ids = [th, ...db.prepare(`SELECT id FROM threads WHERE created_at > ? AND id != ?`).all(rapport.debut, th).map(r => r.id)];
    let occupes = 0; for (const id of ids) if ((await api('/api/threads/' + id))?.occupe) occupes++;
    const enFile = (() => { try { return db.prepare(`SELECT COUNT(*) n FROM orch_file`).get().n; } catch { return 0; } })();
    calme = !occupes && !enFile ? calme + 1 : 0;
    process.stdout.write(`${Math.round((Date.now() - t0) / 1000)} s : ${ids.length} fil(s), ${occupes} au travail, file ${enFile}\n`);
    if (calme >= 3) break; // plus rien ne tourne depuis 1 min 30 (le fil et ses sous-fils ont fini)
  }
  rapport.duree_s = Math.round((Date.now() - t0) / 1000);
  // Relevé : fils, messages, outils (journal du garde), activité, fichiers.
  const fils = db.prepare(`SELECT * FROM threads WHERE created_at >= ? OR id = ? ORDER BY created_at`).all(rapport.debut, th);
  rapport.fils = fils.map(f => {
    const ms = db.prepare(`SELECT role, author, model, content, meta, created_at FROM messages WHERE thread_id = ? ORDER BY id`).all(f.id);
    return { id: f.id, titre: f.title, kind: f.kind, parent: f.parent_thread_id || null, role: (() => { try { return db.prepare(`SELECT role FROM roles_fils WHERE thread_id = ?`).get(f.id)?.role || null; } catch { return null; } })(),
      messages: ms.map(m => { let meta = {}; try { meta = JSON.parse(m.meta || '{}'); } catch {} return { role: m.role, author: m.author, model: m.model, at: m.created_at, outils: (meta.tools || []).map(t => t.name || t.nom).filter(Boolean), texte: String(m.content || '').slice(0, 4000) }; }) };
  });
  try { rapport.activite = db.prepare(`SELECT thread_id, texte, detail, at FROM activity WHERE at >= ? ORDER BY id`).all(rapport.debut).map(a => ({ ...a, detail: String(a.detail || '').slice(0, 600) })); } catch (e) { rapport.activite = String(e.message); }
  // Journal du garde : chaque appel d'outil avec son entrée (Read, lire_skill, lancer_fil…).
  rapport.appels = [];
  for (const f of readdirSync(DIR).filter(x => /\.jsonl$/.test(x))) for (const l of readFileSync(join(DIR, f), 'utf8').split('\n')) { try { const o = JSON.parse(l); const nom = o.outil || o.tool || o.tool_name; if (!nom) continue; rapport.appels.push({ at: o.at || o.ts, fil: o.fil || o.thread || o.thread_id, outil: nom, entree: JSON.stringify(o.input || o.entree || o.args || '').slice(0, 300), decision: o.decision || o.behavior || o.verdict }); } catch {} }
  rapport.fichiers = fichiers(PR).filter(f => avant.get(f.rel) !== f.mtime).map(f => `${f.rel} (${f.taille} o)`);
} catch (e) { rapport.exception = e.stack; }
finally {
  writeFileSync(join(DIR, 'rapport.json'), JSON.stringify(rapport, null, 1));
  try { process.kill(-srv.pid, 'SIGTERM'); } catch {} await sleep(5000); try { process.kill(-srv.pid, 'SIGKILL'); } catch {}
  console.log(`Rapport : ${join(DIR, 'rapport.json')} — ${rapport.fils?.length || 0} fil(s), ${rapport.appels?.length || 0} appel(s), ${rapport.fichiers?.length || 0} fichier(s)`);
  process.exit(0);
}
