// Secours hors Claude et confidentialité (06/12, relecture d'integ/audit-0612). Les tâches de fond (vérification d'une
// tâche, contrôle de preuve, contexte projet, suggestion, rétrospective) ajoutent Gemini (agy) puis Codex APRÈS
// resolveChain (chaineDeFond). Sans filtre par projet, ces secours contournaient ses règles : un projet sensible partait
// chez Gemini ou Codex dès que le modèle local échouait, une autre personne utilisait les abonnements de l’utilisateur, et Codex
// revenait dans les projets reliés au dossier central. Ici : mêmes règles que resolveChain, pour chaque appelant.
// Lancer : node --no-warnings scripts/test-secours-confidentialite.mjs
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-secours-conf-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };

process.env.JACQUARD_TEST_DIR = join(dir, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createRunner } = await imp('runner.mjs');
const { createArchive } = await imp('archive.mjs');
const { createPreuve } = await imp('preuve.mjs');
const { createContexteProjet } = await imp('contexte-projet.mjs');
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
regles.roles = { ...regles.roles, tache: ['exec:'], chat: ['exec:'], sensible: ['local:'] };

const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
// Table des comptes (créée au démarrage par server/securite.mjs) : l’utilisateur (« moi ») et une autre personne.
db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'utilisateur', personne TEXT NOT NULL DEFAULT 'moi', hash TEXT NOT NULL, racine TEXT, profil TEXT, actif INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, plafond_tokens INTEGER)`);
db.raw.prepare(`INSERT OR IGNORE INTO users (id, identifiant, nom, personne, hash, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', 'x', '2026-01-01'), ('invite', 'invite', 'Invité', 'autre', 'x', '2026-01-01')`).run();
for (const id of ['perso', 'secret', 'invite']) if (!db.getProject(id)) db.createProject({ id, name: id, parent_id: null });
if (!db.getProject('sous-secret')) db.createProject({ id: 'sous-secret', name: 'sous-secret', parent_id: 'secret' });
db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'proprio' WHERE id IN ('perso', 'secret')`).run();
db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'invite' WHERE id = 'invite'`).run();
db.raw.prepare(`UPDATE projects SET sensible = 1 WHERE id = 'secret'`).run();
const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
for (const id of ['perso', 'secret', 'invite', 'sous-secret']) mkdirSync(contexte.projectDir(id), { recursive: true });

// Faux moteurs : chacun note ses appels ; « echec » = limite hebdomadaire, « absent » = injoignable.
const sc = {}, appels = [];
const VERDICT = JSON.stringify({ complet: true, manque: [], preuves: 'lu', regles_respectees: true });
const moteur = (id, type, extra = {}) => ({
  id, nom: id, type, modele_defaut: '', ...extra,
  status: async () => (sc[id] === 'absent' ? { ok: false, detail: 'injoignable' } : { ok: true }),
  async *chat({ prompt, history }) {
    const txt = prompt || history?.at(-1)?.content || '';
    const role = /VÉRIFICATEUR de Jacquard/.test(txt) ? 'verif' : /Travaille jusqu.à ce que TOUT soit fait/.test(txt) ? 'tache' : 'autre';
    appels.push({ id, role });
    if (role === 'tache') { yield { type: 'text', text: 'Fait. **Rapport de preuve** : a.txt créé.' }; yield { type: 'done' }; return; }
    if (sc[id] === 'echec') throw new Error("You've hit your weekly limit · resets 1pm (Europe/Paris)");
    yield { type: 'text', text: role === 'verif' ? VERDICT : '{"verifie": true, "manque": ""}' }; yield { type: 'done' };
  },
});
const prov = {
  exec: moteur('exec', 'test-exec'),
  local: moteur('local', 'openai-local', { local: true, supportsHistory: true }),
  claude: moteur('claude', 'claude-cli', { modele_defaut: 'sonnet' }),
  lmstudio: moteur('lmstudio', 'openai-local', { local: true, supportsHistory: true }),
  antigravity: moteur('antigravity', 'agy-cli'),
  codex: moteur('codex', 'codex-cli'),
};
const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
const ids = l => l.map(c => c.provider.id).join(',');

// ---------- 1. Règles de runner.secoursPour (les mêmes que resolveChain) ----------
check('cas normal : Antigravity puis Codex', ids(runner.secoursPour(db.getProject('perso'))) === 'antigravity,codex', ids(runner.secoursPour(db.getProject('perso'))));
check('projet sensible : aucun secours hors du PC', runner.secoursPour(db.getProject('secret')).length === 0, ids(runner.secoursPour(db.getProject('secret'))));
check('sous-projet d’un projet sensible : aucun secours', runner.secoursPour(db.getProject('sous-secret')).length === 0, ids(runner.secoursPour(db.getProject('sous-secret'))));
check('autre personne que l’utilisateur : aucun secours (pas ses abonnements)', runner.secoursPour(db.getProject('invite')).length === 0, ids(runner.secoursPour(db.getProject('invite'))));
const racinesAvant = contexte.racines;
contexte.racines = [{ id: 'central', chemin: join(dir, 'central') }];
check('dossier central relié : Antigravity seulement, jamais Codex', ids(runner.secoursPour(db.getProject('perso'))) === 'antigravity', ids(runner.secoursPour(db.getProject('perso'))));
check('dossier central relié + sensible : toujours rien', runner.secoursPour(db.getProject('secret')).length === 0);
contexte.racines = racinesAvant;

// ---------- 2. Vérificateur d'une tâche (runTask, bout à bout) ----------
const attendre = async id => { for (let i = 0; i < 400; i++) { const t = db.getTask(id); if (t && !['a_faire', 'en_cours', 'verification'].includes(t.etat)) return t; await new Promise(r => setTimeout(r, 25)); } return db.getTask(id); };
const lancer = async (project_id, titre) => {
  appels.length = 0;
  const th = db.createThread({ project_id, title: titre });
  const t = db.createTask({ project_id, titre, consigne: 'Crée a.txt', thread_id: th.id, max_essais: 3 });
  await runner.runTask(t.id);
  await attendre(t.id);
  return [...new Set(appels.filter(a => a.role === 'verif').map(a => a.id))];
};
Object.assign(sc, { claude: 'echec', lmstudio: 'absent', local: 'echec', antigravity: 'ok', codex: 'ok' });
let v = await lancer('perso', 'Normal');
check('vérificateur, cas normal : Antigravity prend la suite de Claude', v.includes('claude') && v.includes('antigravity'), v);
v = await lancer('secret', 'Sensible');
check('vérificateur, projet sensible : le modèle local essayé, ni Antigravity ni Codex', v.includes('local') && !v.includes('antigravity') && !v.includes('codex'), v);
v = await lancer('invite', 'Autre personne');
check('vérificateur, autre personne : ni Antigravity ni Codex', !v.includes('antigravity') && !v.includes('codex'), v);
contexte.racines = [{ id: 'central', chemin: join(dir, 'central') }];
regles.roles.tache = ['local:']; sc.antigravity = 'echec';
v = await lancer('perso', 'Dossier central');
check('vérificateur, dossier central : Antigravity essayé, Codex jamais', v.includes('antigravity') && !v.includes('codex'), v);
contexte.racines = racinesAvant; regles.roles.tache = ['exec:']; sc.antigravity = 'ok';

// ---------- 3. Contrôle de preuve (preuve.mjs), câblé comme dans runner.mjs ----------
const vus = [];
const preuve = createPreuve({ db, getProviders: () => ({ byId: prov }), resolveChain: (...a) => runner.resolveChain(...a),
  disponible: p => p.status(), reglages: () => ({ modeles: ['claude:haiku'] }),
  secours: projet => { vus.push(projet?.id ?? null); return runner.secoursPour(projet); } });
const controle = async project_id => { appels.length = 0; const th = db.createThread({ project_id, title: 'preuve' }); await preuve.verifier({ thread: db.getThread(th.id), consigne: 'x', reponse: 'Tests verts.', preuves: '(rien)' }).catch(() => null); return [...new Set(appels.map(a => a.id))]; };
let p = await controle('perso');
check('preuve : reçoit le projet du fil', vus.at(-1) === 'perso', vus);
// (Antigravity a été mis à l'écart par sa limite simulée plus haut : Codex prend alors la suite, c'est attendu.)
check('preuve, cas normal : un secours hors Claude prend la suite', p.includes('claude') && (p.includes('antigravity') || p.includes('codex')), p);
p = await controle('secret');
check('preuve, projet sensible : ni Antigravity ni Codex', !p.includes('antigravity') && !p.includes('codex'), p);

// ---------- 4. Contexte projet (contexte-projet.mjs) ----------
const vusCtx = [], journal = [];
const ctx = createContexteProjet({ db, contexte, resolveChain: (...a) => runner.resolveChain(...a), logActivity: a => journal.push(a.texte), getRegles: () => regles,
  secours: projet => { vusCtx.push(projet?.id ?? null); return runner.secoursPour(projet); }, ecarte: () => null, noterEchec: () => null });
db.addMessage({ thread_id: db.createThread({ project_id: 'secret', title: 'm' }).id, role: 'user', author: 'proprio', content: 'note secrète' });
db.addMessage({ thread_id: db.createThread({ project_id: 'perso', title: 'm' }).id, role: 'user', author: 'proprio', content: 'note' });
appels.length = 0; await ctx.mettreAJour('perso', { force: true, raison: 'essai' }).catch(() => null);
check('contexte projet : reçoit le projet', vusCtx.includes('perso'), vusCtx);
appels.length = 0; await ctx.mettreAJour('secret', { force: true, raison: 'essai' }).catch(() => null);
check('contexte projet, sensible : ni Antigravity ni Codex', !appels.some(a => ['antigravity', 'codex'].includes(a.id)), appels.map(a => a.id));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
