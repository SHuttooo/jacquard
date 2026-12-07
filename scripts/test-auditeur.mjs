// Tests du rôle permanent « Auditeur » (server/roles-permanents.mjs) — sans aucun modèle ni abonnement : base jetable,
// dossier de projet jetable, faux runner pour le lancement, vrai runner pour vérifier les droits donnés à l'agent.
// Usage : node --no-warnings scripts/test-auditeur.mjs
import { sourceServeur } from "./lib-source-serveur.mjs";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-auditeur-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createRolesPermanents, slugSujet, sujetDuPassage, formaterFaits, dateParis } = await imp('roles-permanents.mjs');
const { createCarte } = await imp('carte.mjs');
const { createRoutines } = await imp('routines.mjs');

const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
const nextDir = join(tmp, 'jacquard-next'); mkdirSync(nextDir, { recursive: true });
db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', parent_id: racine.id, kind: 'code', niveau: 'execution', dossier: nextDir });
db.raw.prepare(`UPDATE projects SET owner_id = 'proprio'`).run();
const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => regles });

const lances = [], evts = [];
const faux = { bus: new EventEmitter(), emit: ev => evts.push(ev), runTask: id => { lances.push(id); } };
const roles = createRolesPermanents({ root: ROOT, db, runner: faux, contexte, faits: async ({ sujet }) => ({ 'Santé détaillée': { ok: true, base: 'ok' }, 'En attente de toi (ouvertes)': [`Q1 [geste] essai (${sujet})`] }) });

// ---------- 1. Petits outils ----------
check('slugSujet : « Sécurité » → securite, vide → fonctionnement, sujet libre gardé', slugSujet('Sécurité') === 'securite' && slugSujet('') === 'fonctionnement' && slugSujet('La dictée vocale !') === 'la-dictee-vocale');
const vus = new Set(); for (let i = 0; i < 21; i++) vus.add(sujetDuPassage(['fonctionnement', 'securite', 'utilite'], new Date(Date.UTC(2026, 10, 1 + i * 7))));
check('sujetDuPassage : les trois sujets tournent d’une semaine à l’autre', vus.size === 3, [...vus]);
check('formaterFaits : liste, objet et rubrique vide lisibles', /## a\n- x/.test(formaterFaits({ a: ['x'], b: { k: 1 }, c: [] })) && /```json/.test(formaterFaits({ b: { k: 1 } })) && /## c\n- \(rien\)/.test(formaterFaits({ c: [] })));

// ---------- 2. Définition et conversation permanente ----------
const a1 = roles.assurer();
const fDef = join(nextDir, 'donnees', 'roles', 'auditeur.yaml');
check('Définition modifiable copiée dans le dossier du projet (donnees/roles/auditeur.yaml)', existsSync(fDef));
check('Gabarits fonctionnement / utilité / sécurité copiés à côté', ['fonctionnement', 'utilite', 'securite'].every(g => existsSync(join(nextDir, 'donnees', 'roles', 'auditeur', 'gabarits', `${g}.md`))));
check('Exemple d’audit « agent malveillant » copié', existsSync(join(nextDir, 'donnees', 'roles', 'auditeur', 'exemples', 'securite-agent-malveillant-2026-11-26.md')));
const th = db.getThread(a1[0]?.thread_id);
check('Conversation permanente « Auditeur » créée dans jacquard-next, niveau Lecture', th && th.project_id === 'jacquard-next' && th.title === 'Auditeur' && th.niveau === 'lecture', JSON.stringify(th));
check('assurer() est idempotent (même conversation)', roles.assurer()[0].thread_id === th.id);
db.updateThread(th.id, { archive: 1, niveau: 'execution' });
roles.assurer();
check('Conversation archivée ou remontée en niveau : réparée (désarchivée, Lecture)', db.getThread(th.id).archive === 0 && db.getThread(th.id).niveau === 'lecture');
check('roleDuFil : le fil de l’auditeur est reconnu, un autre non', roles.roleDuFil(th.id) === 'auditeur' && roles.roleDuFil('autre') === null);

// La définition est modifiable (comme le ferait Jacquard) : la nouvelle fréquence est prise sans redémarrage.
writeFileSync(fDef, readFileSync(fDef, 'utf8').replace('quand: dimanche 11:00', 'quand: mercredi 07:30'));
check('Définition relue à chaud : nouvelle fréquence dans la routine', roles.routines()[0]?.quand === 'mercredi 07:30' && roles.routines()[0]?.type === 'role_permanent', JSON.stringify(roles.routines()));
const copie = readFileSync(fDef, 'utf8');
roles.assurer();
check('La copie de travail n’est jamais écrasée par le modèle', readFileSync(fDef, 'utf8') === copie);
writeFileSync(fDef, 'consigne: [cassé');
const dCassee = roles.definition('auditeur');
check('Définition cassée : le modèle d’origine prend le relais, erreur signalée', !!dCassee.erreur && /AUDITEUR/.test(dCassee.consigne) && dCassee.regulier.quand === 'dimanche 11:00', dCassee.erreur);
writeFileSync(fDef, copie);

// ---------- 3. Lancer un audit ----------
const r1 = await roles.lancer('auditeur', { sujet: 'Sécurité', origine: 'proprio', consigne_en_plus: 'vérifie le verrou N3' });
const t1 = db.getTask(r1.task_id);
check('Audit lancé : une tâche dans la conversation permanente, spécialiste analyste', t1 && t1.thread_id === th.id && t1.project_id === 'jacquard-next' && t1.role === 'analyste' && lances.includes(t1.id), JSON.stringify(t1));
check('Fichier de faits écrit par Jacquard (santé, file « En attente de toi »)', existsSync(r1.faits) && /Santé détaillée/.test(readFileSync(r1.faits, 'utf8')) && /Q1 \[geste\]/.test(readFileSync(r1.faits, 'utf8')));
check('Consigne : gabarit sécurité, chemins du rapport et des faits, demande précise, rappel lecture seule',
  /agent malveillant/i.test(t1.consigne) && t1.consigne.includes(r1.rapport) && t1.consigne.includes(r1.faits) && /verrou N3/.test(t1.consigne) && /n'écris aucun fichier/.test(t1.consigne));
check('Rapport prévu dans donnees/audits/audit-securite-<date>.md', r1.rapport === join(nextDir, 'donnees', 'audits', `audit-securite-${dateParis()}.md`), r1.rapport);
let refus = null; try { await roles.lancer('auditeur', { sujet: 'utilite' }); } catch (e) { refus = e.message; }
check('Un seul audit à la fois', /déjà en cours/.test(refus || ''), refus);

// ---------- 4. Le rapport est enregistré par Jacquard, pas par l'agent ----------
db.updateTask(t1.id, { etat: 'en_cours' });
faux.bus.emit('ev', { type: 'message', thread_id: 'autre-fil', message: { role: 'assistant', author: 'claude', content: 'pas moi' } });
check('Message d’un autre fil : aucun rapport', !existsSync(r1.rapport));
faux.bus.emit('ev', { type: 'message', thread_id: th.id, message: { role: 'assistant', author: 'claude', content: '# Audit de sécurité\nRésumé…' } });
faux.bus.emit('ev', { type: 'message', thread_id: th.id, message: { role: 'assistant', author: 'verificateur', content: '**Vérification** : complet' } });
const txt = existsSync(r1.rapport) ? readFileSync(r1.rapport, 'utf8') : '';
check('Dernier message de l’auditeur enregistré tel quel (le vérificateur n’écrase pas)', /# Audit de sécurité/.test(txt) && !/Vérification/.test(txt) && /tâche #/.test(txt), txt.slice(0, 200));
// Audit #25 (30/11) : un essai suivant en erreur (.claude apparu, aucun modèle) n'écrase pas le rapport enregistré.
faux.bus.emit('ev', { type: 'message', thread_id: th.id, message: { role: 'assistant', author: 'claude', content: "⚠️ Erreur (Claude (abonnement)) : un dossier .claude est apparu dans le projet : refus par sécurité" } });
faux.bus.emit('ev', { type: 'message', thread_id: th.id, message: { role: 'assistant', author: 'jacquard', content: "⚠️ Aucun modèle n'a pu répondre.\n\n- Claude : refus" } });
check('Essai suivant en erreur : le rapport déjà enregistré est gardé', readFileSync(r1.rapport, 'utf8') === txt);
db.updateTask(t1.id, { etat: 'fait' });
faux.bus.emit('ev', { type: 'message', thread_id: th.id, message: { role: 'assistant', author: 'claude', content: 'conversation libre après l’audit' } });
check('Hors audit, une réponse de l’auditeur ne touche pas au rapport', readFileSync(r1.rapport, 'utf8') === txt);
const r2 = await roles.lancer('auditeur', { sujet: 'securite' });
check('Deuxième audit du même jour : nouveau fichier (-2), l’ancien est gardé', r2.rapport.endsWith(`audit-securite-${dateParis()}-2.md`) && readFileSync(r1.rapport, 'utf8') === txt, r2.rapport);
check('La consigne du 2e audit cite le précédent', db.getTask(r2.task_id).consigne.includes(`audit-securite-${dateParis()}.md`));
db.updateTask(r2.task_id, { etat: 'fait' });
const r3 = await roles.lancer('auditeur', { sujet: 'la dictée' });
check('Sujet libre : gabarit fonctionnement, nom de fichier propre', /audit-la-dictee-/.test(r3.rapport) && /sujet libre/.test(db.getTask(r3.task_id).consigne) && /FONCTIONNEMENT/.test(db.getTask(r3.task_id).consigne));
db.updateTask(r3.task_id, { etat: 'fait' });

// ---------- 5. Vue Architecture : bloc marqué ----------
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
const e = createCarte({ db, running: new Map() }).etat('proprio');
const f = e.fils.find(x => x.id === th.id);
check('Carte : le fil de l’auditeur porte role_permanent (id, nom, dernier audit)', f?.role_permanent?.id === 'auditeur' && f.role_permanent.nom === 'Auditeur' && !!f.role_permanent.dernier_audit, JSON.stringify(f));
check('État des rôles : définition, sujets, dernier audit', roles.etat()[0]?.sujets.includes('securite') && roles.etat()[0]?.dernier?.task_id === r3.task_id && roles.etat()[0]?.definition === fDef);

// ---------- 6. Routine régulière ----------
let appel = null;
const rout = createRoutines({ root: ROOT, db, runner: faux, contexte, createProject: () => null, enPlus: () => roles.routines(), lancerRolePermanent: async (role, o) => { appel = { role, ...o }; return { task_id: 999 }; } });
check('Routine « role-auditeur » listée avec les autres routines', rout.list().some(r => r.id === 'role-auditeur' && r.quand === 'mercredi 07:30') && rout.list().some(r => r.id === 'point-du-matin'));
await rout.lancer('role-auditeur');
check('Passage régulier : lance l’auditeur avec un sujet de la rotation', appel?.role === 'auditeur' && ['fonctionnement', 'securite', 'utilite'].includes(appel.sujet) && /^routine:role-auditeur/.test(appel.origine), JSON.stringify(appel));
check('Passage noté (pas de relance la même période)', !!db.raw.prepare(`SELECT 1 FROM routine_runs WHERE routine = 'role-auditeur'`).get());

// ---------- 7. Droits réels donnés à l'agent (vrai runner, aucun appel de modèle) ----------
{
  const { createRunner } = await imp('runner.mjs');
  const { createArchive } = await imp('archive.mjs');
  const prov = { claude: { id: 'claude', nom: 'Claude', type: 'claude-cli', modele_defaut: 'sonnet', status: async () => ({ ok: true }) } };
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov, abonnements: {} }), root: ROOT, token: 'x', port: 1 });
  const ag = runner.apercuAgent(db.getThread(th.id));
  const env = ag.mcpConfig.mcpServers.jacquard.env;
  check('Auditeur : aucun outil d’écriture ni de commande (Write, Edit, Bash, PowerShell, NotebookEdit)', !ag.tools.some(o => ['Write', 'Edit', 'Bash', 'PowerShell', 'NotebookEdit', 'MultiEdit'].includes(o)) && ag.tools.includes('Read') && ag.tools.includes('Grep'), ag.tools.join(','));
  check('Auditeur : ni web (WebFetch, WebSearch) ni connecteurs, réseau « aucun » pour le garde', !ag.tools.includes('WebFetch') && !ag.tools.includes('WebSearch') && ag.connectorTools.length === 0 && ag.env.JACQUARD_RESEAU === 'aucun');
  check('Auditeur : rôle Jacquard « auditeur » (outils MCP réduits)', env.JACQUARD_ROLE === 'auditeur', env.JACQUARD_ROLE);
  check('Auditeur : lit le code de Jacquard, pas le reste de data/ (garde)', ag.env.JACQUARD_READ_DIRS.split(';').includes(ROOT) && ag.env.JACQUARD_READ_DENY.split(';').includes(join(ROOT, 'data')));
  // Le vrai garde, avec l'environnement que recevrait l'auditeur.
  const { spawnSync } = await import('node:child_process');
  const garde = (tool_name, tool_input) => /"deny"/.test(spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: nextDir }), env: { ...process.env, ...ag.env, JACQUARD_LOG: '' }, encoding: 'utf8' }).stdout) ? 'refus' : 'ok';
  check('Garde : l’auditeur lit le code de Jacquard et ses audits passés', garde('Read', { file_path: join(ROOT, 'server', 'index.mjs') }) === 'ok' && garde('Read', { file_path: r1.rapport }) === 'ok');
  check('Garde : Suivi/_prive et Brut/conversations refusés', garde('Read', { file_path: '/mnt/nas/Suivi/_prive/journal-prive/2026-11.md' }) === 'refus' && garde('Read', { file_path: '/mnt/nas/Brut/conversations/jacquard/x.jsonl' }) === 'refus');
  check('Garde : la base de Jacquard (data/) refusée', garde('Read', { file_path: join(ROOT, 'data', 'jacquard.db') }) === 'refus');
  db.updateThread(th.id, { niveau: 'execution' }); // même si quelqu'un remonte le niveau du fil à la main
  const ag2 = runner.apercuAgent(db.getThread(th.id));
  check('Niveau du fil remonté à Exécution : l’auditeur reste en Lecture', !ag2.tools.includes('Write') && !ag2.tools.includes('Bash'), ag2.tools.join(','));
  const autre = db.createThread({ project_id: 'jacquard-next', title: 'fil de code' });
  const ag3 = runner.apercuAgent(autre);
  check('Un fil ordinaire de jacquard-next garde ses droits (Bash, rôle code)', ag3.tools.includes('Bash') && ag3.mcpConfig.mcpServers.jacquard.env.JACQUARD_ROLE === 'code', ag3.tools.join(','));
}

// ---------- 8. Outils Jacquard (serveur MCP) par rôle ----------
const outilsDe = role => new Promise((ok, ko2) => {
  const p = spawn(process.execPath, ['--no-warnings', join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_URL: 'http://127.0.0.1:1', JACQUARD_TOKEN: 'x', JACQUARD_OUTILS_MODE: 'complet' }, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', d => { out += d; const l = out.split('\n').slice(0, -1).find(x => x.includes('"tools"')); if (l) { p.kill(); ok(JSON.parse(l).result.tools.map(t => t.name)); } });
  p.on('error', ko2);
  p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
  setTimeout(() => { p.kill(); ko2(new Error('pas de réponse du serveur MCP')); }, 8000);
});
const oa = await outilsDe('auditeur'), oc = await outilsDe('coordination'), ok2 = await outilsDe('code'), of = await outilsDe('fil');
check('MCP auditeur : propose (demander_a_utilisateur), lit le privé seulement sur carte (lire_fait_prive)', oa.includes('demander_a_utilisateur') && oa.includes('lire_fait_prive') && oa.includes('chercher_conversations'), oa.join(','));
check('MCP auditeur : ni exécution, ni délégation, ni envoi, ni écriture, ni retour arrière, ni lancer_audit',
  !['executer_code', 'executer_sur_pc', 'lancer_fil', 'creer_tache', 'proposer_envoi', 'ecrire_a_un_projet', 'ecrire_a_un_fil', 'ranger_fait_prive', 'revenir_en_arriere', 'gerer_projet', 'creer_projet', 'lancer_audit', 'generer_image', 'changer_modele'].some(t => oa.includes(t)), oa.join(','));
check('MCP : lancer_audit pour Jacquard (coordination) et les fils de code, pas pour un fil ordinaire', oc.includes('lancer_audit') && ok2.includes('lancer_audit') && !of.includes('lancer_audit'));

// ---------- 9. Garde-fous dans index.mjs (lecture du code : routes et retrait de la commande) ----------
const idx = sourceServeur(ROOT);
check('index.mjs : l’auditeur ne lance pas d’audit lui-même et ses propositions n’ont pas de commande',
  /case 'lancer_audit'[\s\S]{0,400}roleDuFil\(th\)/.test(idx) && /roleDuFil\(th\)\) \{ b\.commande = undefined/.test(idx));
check('index.mjs : route « Lancer un audit » réservée au propriétaire du projet', /\/api\\\/roles-permanents\\\/\(\[\\w-\]\+\)\\\/audit/.test(idx) && /owns\(U, r\.project_id\)/.test(idx));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
