// Vérificateur sans moteur (06/12, fiche a346721cbcfd, tâche #68 du 05/12) : LM Studio en délai dépassé, Claude en
// échec, et la tâche repartait chez l'exécutant comme « incomplète » sans qu'aucune vérification ait tourné (essais
// brûlés pour rien). integ/audit-0612 a ajouté le secours (Gemini puis Codex) et le cas « quota » (tâche remise à faire,
// reprise programmée). Ici, le reste : un échec SANS quota (panne, délai, moteur absent) arrête la tâche, essai rendu,
// sans relancer l'exécutant ; le secours et la confidentialité sont revérifiés bout à bout.
// Règle de master (25ce702a, 7c8bd449, 06/12) : Gemini et Codex ne sont essayés que sur QUOTA (ou pour éviter
// l'auto-vérification) ; une panne ordinaire de Claude ne les réveille pas. Les scénarios de secours partent donc d'un quota.
// Lancer : node --no-warnings scripts/test-verificateur-non-quota.mjs
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-verif-secours-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };

process.env.JACQUARD_TEST_DIR = join(dir, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createRunner } = await imp('runner.mjs');
const { createArchive } = await imp('archive.mjs');
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
// Scénario historique #68 avant 53318944. Les cas de secours ont besoin
// d'un Claude en tête. La chaîne actuelle est exercée séparément ci-dessous.
const actuelle = regles.roles.verification;
regles.roles = { ...regles.roles, tache: ['exec:'], chat: ['exec:'], verification: ['claude:sonnet','claude:haiku','lmstudio:qwen/qwen3.6-27b'] };
const verifChaine = (regles.roles.verification || []).map(x => String(x).split(':')[0]);
check('chaîne historique du vérificateur : Claude et LM Studio, ni Antigravity ni Codex', verifChaine.includes('claude') && verifChaine.includes('lmstudio') && !verifChaine.includes('antigravity') && !verifChaine.includes('codex'), verifChaine);

const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
// Table des comptes (créée au démarrage par server/securite.mjs) : l’utilisateur (« moi ») et une autre personne.
db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'utilisateur', personne TEXT NOT NULL DEFAULT 'moi', hash TEXT NOT NULL, racine TEXT, profil TEXT, actif INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, plafond_tokens INTEGER)`);
db.raw.prepare(`INSERT OR IGNORE INTO users (id, identifiant, nom, personne, hash, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', 'x', '2026-01-01'), ('invite', 'invite', 'Invité', 'autre', 'x', '2026-01-01')`).run();
for (const id of ['perso', 'secret', 'invite']) { if (!db.getProject(id)) db.createProject({ id, name: id, parent_id: null }); }
db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'proprio' WHERE id IN ('perso', 'secret')`).run();
db.raw.prepare(`UPDATE projects SET sensible = 1 WHERE id = 'secret'`).run();
db.raw.prepare(`UPDATE projects SET kind = 'racine', owner_id = 'invite' WHERE id = 'invite'`).run();
const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
for (const id of ['perso', 'secret', 'invite']) mkdirSync(contexte.projectDir(id), { recursive: true });

// Scénario réglable : chaque moteur du vérificateur répond, échoue ou est absent.
const VERDICT_OK = JSON.stringify({ complet: true, manque: [], preuves: 'fichier lu', regles_respectees: true });
const sc = {};
const appels = [];
const moteur = (id, type, extra = {}) => ({
  id, nom: { claude: 'Claude', lmstudio: 'LM Studio', antigravity: 'Google (Antigravity)', codex: 'ChatGPT (Codex)', exec: 'Exécutant' }[id], type, modele_defaut: '', ...extra,
  status: async () => (sc[id] === 'absent' ? { ok: false, detail: 'injoignable' } : { ok: true }),
  async *chat({ prompt, history, agent }) {
    const txt = prompt || history?.at(-1)?.content || '';
    const verif = /VÉRIFICATEUR de Jacquard/.test(txt);
    appels.push({ id, verif, mcp: agent?.tacheMcp && !!agent?.mcpConfig?.mcpServers?.jacquard, tache: /Travaille jusqu.à ce que TOUT soit fait|Le vérificateur a relu ton travail/.test(txt) && !/leçon/i.test(txt) });
    if (!verif) { yield { type: 'text', text: 'Fait. **Rapport de preuve** : fichier a.txt créé.' }; yield { type: 'done' }; return; }
    if (sc[id] === 'echec') throw new Error('délai dépassé (3 s) : connect ETIMEDOUT');
    if (sc[id] === 'quota') throw new Error("You've hit your weekly limit · resets 1pm (Europe/Paris)");
    if (sc[id] === 'muet') { yield { type: 'text', text: 'je ne sais pas' }; yield { type: 'done' }; return; }
    if (sc[id] === 'livraison') {
      yield {type:'text', text:JSON.stringify({complet:false, regles_respectees:true, preuves:'Commit vérifié', livrable_principal_verifie:true,
        manque:['Livrer ou intégrer le commit dans la branche en service `master`']})};
    } else yield { type: 'text', text: VERDICT_OK };
    yield { type: 'done' };
  },
});
const prov = {
  exec: moteur('exec', 'test-exec'),
  execlocal: moteur('execlocal', 'openai-local', { local: true, supportsHistory: true }),
  claude: moteur('claude', 'claude-cli', { modele_defaut: 'sonnet' }),
  lmstudio: moteur('lmstudio', 'openai-local', { local: true, supportsHistory: true }),
  antigravity: moteur('antigravity', 'agy-cli'),
  codex: moteur('codex', 'codex-cli'),
};
let byId = prov;
// Un runner neuf par scénario : la santé des moteurs (mise à l'écart après un échec) ne passe pas d'un scénario à l'autre.
let nRunner = 0;
const neuf = () => { process.env.JACQUARD_TEST_DIR = join(dir, `r${++nRunner}`); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true }); return createRunner({ db, archive: createArchive({ localDir: join(dir, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(byId), byId, abonnements: {} }), root: ROOT, token: 'x', port: 1 }); };
let runner = neuf();

const attendre = async (id, aFaireFinal = false) => { for (let i = 0; i < 400; i++) { const t = db.getTask(id); if (t && !(aFaireFinal ? ['en_cours', 'verification'] : ['a_faire', 'en_cours', 'verification']).includes(t.etat) && !runner.tachesActives?.().some?.(x => x === id || x?.id === id)) return t; await new Promise(r => setTimeout(r, 25)); } return db.getTask(id); };
const lancer = async (project_id, titre, { avant = null, aFaire = false } = {}) => {
  appels.length = 0; runner = neuf(); avant?.(runner);
  const th = db.createThread({ project_id, title: titre });
  const t = db.createTask({ project_id, titre, consigne: 'Crée a.txt', thread_id: th.id, max_essais: 3 });
  await runner.runTask(t.id);
  const fin = await attendre(t.id, aFaire || titre === 'Quota');
  const acts = db.raw.prepare(`SELECT texte FROM activity WHERE task_id = ? ORDER BY id`).all(t.id).map(a => a.texte);
  const msgs = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND author = 'verificateur' ORDER BY rowid`).all(th.id).map(m => m.content);
  return { fin, acts, msgs, verifs: [...new Set(appels.filter(a => a.verif).map(a => a.id))], execs: appels.filter(a => !a.verif && a.tache).length };
};

const historique = regles.roles.verification;
regles.roles.verification = actuelle;
Object.assign(sc, { claude: 'absent', lmstudio: 'absent', antigravity: 'absent', codex: 'ok' });
const direct = await lancer('perso', 'Chaîne configurée sans Claude');
check('règles actuelles : vérification Codex sans Claude', direct.fin.etat === 'fait' && direct.verifs.join() === 'codex', direct.verifs);
regles.roles.verification = historique;
// 1. Le cas de la tâche #68 : LM Studio absent, Claude à sa limite → Antigravity vérifie.
Object.assign(sc, { claude: 'quota', lmstudio: 'absent', antigravity: 'ok', codex: 'ok' });
let r = await lancer('perso', 'Tâche #68 rejouée');
check('#68 : Claude essayé puis Antigravity en secours', r.verifs.includes('claude') && r.verifs.includes('antigravity'), r.verifs);
check('#68 : la tâche est vérifiée et terminée (fait)', r.fin.etat === 'fait', r.fin.etat);
check('#68 : un seul tour d’exécutant (pas de relance)', r.execs === 1, r.execs);
check('#68 : Antigravity avant Codex (Codex pas appelé)', !r.verifs.includes('codex'), r.verifs);
check('#68 : la bascule est dite dans l’activité', r.acts.some(a => a.includes('bascule sur antigravity')), r.acts);

// 2. Antigravity aussi en échec → Codex (projet sans dossier central relié).
Object.assign(sc, { claude: 'quota', lmstudio: 'absent', antigravity: 'echec', codex: 'ok' });
r = await lancer('perso', 'Secours Codex');
check('Antigravity en échec → Codex vérifie', r.verifs.join() === 'claude,antigravity,codex' && r.fin.etat === 'fait', { v: r.verifs, e: r.fin.etat });

// 2 bis. Panne ORDINAIRE de Claude (pas de quota) : Gemini et Codex ne sont pas réveillés (règle de master) ; la tâche
// s'arrête, essai rendu, sans relancer l'exécutant.
Object.assign(sc, { claude: 'echec', lmstudio: 'absent', antigravity: 'ok', codex: 'ok' });
r = await lancer('perso', 'Panne ordinaire');
check('panne ordinaire : ni Antigravity ni Codex appelés', r.verifs.join() === 'claude', r.verifs);
check('panne ordinaire : tâche « bloque », essai rendu, exécutant lancé une fois', r.fin.etat === 'bloque' && r.fin.essais === 0 && r.execs === 1, { e: r.fin.etat, n: r.fin.essais, x: r.execs });

// 3. Personne ne peut vérifier → tâche arrêtée, essai rendu, exécutant PAS relancé.
Object.assign(sc, { claude: 'echec', lmstudio: 'absent', antigravity: 'absent', codex: 'echec' });
r = await lancer('perso', 'Aucun vérificateur');
check('aucun vérificateur : exécutant lancé une seule fois (avant : relance « incomplet »)', r.execs === 1, r.execs);
check('aucun vérificateur : tâche « bloque »', r.fin.etat === 'bloque', r.fin.etat);
check('aucun vérificateur : essai rendu (0 compté)', r.fin.essais === 0, r.fin.essais);
check('aucun vérificateur : message « Vérification : impossible », pas « incomplet »', r.msgs.length === 1 && /Vérification\*\* : impossible/.test(r.msgs[0]) && !/incomplet/.test(r.msgs[0]), r.msgs);
check('aucun vérificateur : la cause sous « Cause de l’indisponibilité », jamais sous « Reste à faire »', /Cause de l’indisponibilité/.test(r.msgs[0]) && !/Reste à faire/.test(r.msgs[0]) && /délai dépassé|injoignable/.test(r.msgs[0]), r.msgs[0]);
check('aucun vérificateur : raison claire dans l’activité', r.acts.some(a => /vérificateur injoignable/.test(a) && /pas de relance/.test(a)), r.acts);
check('aucun vérificateur : pas de « Relance automatique »', !r.acts.some(a => /Relance automatique/.test(a)), r.acts);

// 4. Un vérificateur qui répond « incomplet » garde l'ancien comportement (relance) : ici un verdict illisible puis incomplet.
Object.assign(sc, { claude: 'ok', lmstudio: 'ok' });
const ancien = prov.claude.chat;
let n = 0;
prov.claude.chat = async function* (a) { const txt = a.prompt || ''; if (/VÉRIFICATEUR/.test(txt)) { appels.push({ id: 'claude', verif: true, tache: false }); n++; yield { type: 'text', text: JSON.stringify(n === 1 ? { complet: false, manque: ['a.txt vide'], preuves: 'lu', regles_respectees: true } : { complet: true, manque: [], preuves: 'lu', regles_respectees: true }) }; yield { type: 'done' }; return; } yield* ancien.call(this, a); };
r = await lancer('perso', 'Vrai incomplet');
check('vrai verdict « incomplet » : relance de l’exécutant inchangée', r.execs === 2 && r.fin.etat === 'fait' && r.acts.some(a => /Relance automatique/.test(a)), { execs: r.execs, e: r.fin.etat });
prov.claude.chat = ancien;

// 5. Confidentialité : projet sensible → aucun secours hors du PC.
Object.assign(sc, { claude: 'echec', lmstudio: 'absent', antigravity: 'ok', codex: 'ok' });
regles.roles.sensible = ['execlocal:'];
sc.execlocal = 'quota'; sc.claude = 'quota'; // quota vu : sans la règle de confidentialité, les secours seraient permis
r = await lancer('secret', 'Projet sensible', { aFaire: true });
check('projet sensible : ni Antigravity ni Codex', !r.verifs.includes('antigravity') && !r.verifs.includes('codex'), r.verifs);
check('projet sensible : le vérificateur local a bien été essayé', r.verifs.includes('execlocal'), r.verifs);

// 5 bis. Projet d'une autre personne que l’utilisateur : jamais ses abonnements, donc pas de secours hors du PC.
r = await lancer('invite', 'Autre personne', { aFaire: true });
check('autre personne : ni Antigravity ni Codex', !r.verifs.includes('antigravity') && !r.verifs.includes('codex'), r.verifs);

// 6. Dossier central relié (données perso) : Antigravity oui, Codex jamais (comme les chaînes automatiques).
const racinesAvant = contexte.racines;
// Forme réelle (contexte.racines : chemin traduit en « reel », dossier existant) : sous Linux, le bac à sable lit r.reel.
mkdirSync(join(dir, 'central'), { recursive: true });
contexte.racines = [{ id: 'central', nom: 'Central', droit: 'ecriture', chemin: join(dir, 'central'), reel: join(dir, 'central') }];
regles.roles.tache = ['execlocal:']; sc.execlocal = 'echec'; // exécutant admis avec le dossier central (Claude, local ou Antigravity)
Object.assign(sc, { claude: 'quota', lmstudio: 'absent', antigravity: 'echec', codex: 'ok' });
r = await lancer('perso', 'Racines reliées', { aFaire: true });
check('dossier central relié : Codex exclu', !r.verifs.includes('codex'), r.verifs);
check('dossier central relié : Antigravity essayé', r.verifs.includes('antigravity'), r.verifs);
check('dossier central relié, rien de joignable (quota) : pas de relance, tâche remise « à faire »', r.fin.etat === 'a_faire' && r.execs === 1, { e: r.fin.etat, x: r.execs });
contexte.racines = racinesAvant; regles.roles.tache = ['exec:'];

// 6 bis. Quota (comportement d'integ, inchangé) : tâche remise « à faire », pas d'essai compté, pas de relance immédiate.
Object.assign(sc, { claude: 'quota', lmstudio: 'absent', antigravity: 'absent', codex: 'absent' });
r = await lancer('perso', 'Quota');
check('quota : tâche remise « à faire » (reprise programmée), pas « bloque »', r.fin.etat === 'a_faire' && r.fin.essais === 0 && r.execs === 1, { e: r.fin.etat, x: r.execs, n: r.fin.essais });
check('quota : message « impossible pour l’instant (quota…) », pas « incomplet » ni « Reste à faire »', /impossible pour l’instant \(quota/.test(r.msgs[0] || '') && !/incomplet|Reste à faire/.test(r.msgs[0] || ''), r.msgs);

// 7. Moteur mis de côté (bloqué) : pas pris en secours.
Object.assign(sc, { claude: 'quota', lmstudio: 'absent', antigravity: 'ok', codex: 'ok' });
r = await lancer('perso', 'Antigravity bloqué', { avant: x => x.bloquerFournisseur('antigravity', Date.now() + 60000, 'test') });
check('fournisseur bloqué : pas pris en secours (Codex à la place)', !r.verifs.includes('antigravity') && r.verifs.includes('codex') && r.fin.etat === 'fait', r.verifs);

// NAS sans bac natif et sans relevé de commande. Le rapport seul ne suffit pas.
regles.roles.tache = ['codex:'];
regles.roles.verification = actuelle;
Object.assign(sc, { claude:'absent', antigravity:'absent', lmstudio:'absent', codex:'ok' });
sc.codex = 'livraison';
r = await lancer('perso', 'Commit seulement');
check('Livraison ajoutée par le vérificateur : revue sans relance', r.execs === 1 && r.fin.etat === 'bloque' && r.acts.some(x=>x.includes('Aucun déploiement')), r.acts);
sc.codex = 'ok';
prov.codex.status = async () => ({ok:true, capacites:{natif:{ok:false}, verificationNas:true}});
r = await lancer('perso', 'Aucun relevé');
check('Tâche hors code : outils MCP du fil transmis à Codex', appels.some(a => a.id === 'codex' && a.tache && a.mcp), appels);
check('NAS sans preuve : ni vérification sur parole ni relance', !r.verifs.length && r.execs === 1 && r.fin.etat === 'bloque', r.verifs);
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
