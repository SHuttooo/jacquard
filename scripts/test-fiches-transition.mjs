// Transition vers Jacquard Évolution (03/12, rapport de l'essai réel, soucis 2, 10, 14). Dépôt git et base jetables, aucun
// modèle, aucun réseau.
//   1. fiches déjà corrigées fermées AVEC PREUVE (server/fermeture-fiches.mjs) : commit en service qui cite la fiche → fait ;
//      test lié vert après un commit qui touche l'outil → fait ; commit qui touche l'outil sans nouvelle occurrence →
//      « à vérifier » ; rien sur next seul ; preuve écrite et visible ;
//   2. tri ponctuel (scripts/trier-fiches.mjs) : lecture seule, liste Markdown à fermer / à vérifier / à garder par fréquence ;
//   3. lots verts → file next d'eux-mêmes (sans doublon, branche, commit, fiche, tests), sans bloquer le Pilote.
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { evaluerFiche, outilDeFiche, causesDeFiche, citeLaCause, createFermetureFiches, gitDe, resultatsEnregistres } from '../server/fermeture-fiches.mjs';
import { ENV_GIT_AGENT, brancheDe } from '../server/chantiers.mjs';
import { createFileNext, decisionVert } from '../server/file-next.mjs';
import { createFileNextAuto } from '../server/file-next-auto.mjs';
import { createPiloteEvolution, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createAttente } from '../server/attente.mjs';
import { createRecalageFile, dossierDeBranche } from '../server/recalage-file.mjs';
import { createAlerteFilePleine } from '../server/routes-file-next.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const ICI = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-fiches-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, quand = null) => execFileSync('git', args, { cwd: root, env: quand ? { ...env, GIT_AUTHOR_DATE: quand, GIT_COMMITTER_DATE: quand } : env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const ID = { cite: 'aaaaaaaaaaa1', outil: 'bbbbbbbbbbb2', next: 'ccccccccccc3', revu: 'ddddddddddd4', bash: 'eeeeeeeeeee5', test: 'fffffffffff6', reouv: '111111111117', annule: '44444444444a', ancien: '55555555555b', deux: '66666666666c' };

try {
  // ------------------------------------------------------------------ Mise en place : dépôt (master = en service, next en avance)
  mkdirSync(join(root, 'server'), { recursive: true }); mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  // Témoin : si la fermeture lançait ce test, le fichier lance.txt apparaîtrait (audit croisé du 03/12 : aucun test lancé).
  writeFileSync(join(root, 'scripts', 'test-alias.mjs'), "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('../../lance.txt', import.meta.url), 'lancé'); process.exit(0);\n");
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base'], '2026-11-20T10:00:00Z');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 2;\n');
  g(['commit', '-qam', `Correctif de la boîte (fiche ${ID.cite})`], '2026-12-01T10:00:00Z');
  writeFileSync(join(root, 'server', 'outil.mjs'), "export const ALIAS = { plan_du_fil: { index: 'etape' } };\n");
  g(['commit', '-qam', 'Alias des arguments des outils Jacquard', '-m', 'Corrige « paramètre inconnu index » de plan_du_fil.'], '2026-12-02T10:00:00Z');
  // Citation annulée (git revert) et citation antérieure à la fiche : ni l'une ni l'autre ne ferment.
  writeFileSync(join(root, 'server', 'annule.mjs'), 'export const a = 1;\n'); g(['add', '-A']);
  g(['commit', '-qm', `Correctif annulé ensuite (fiche ${ID.annule})`], '2026-12-02T11:00:00Z');
  g(['-c', 'core.editor=true', 'revert', '--no-edit', 'HEAD'], '2026-12-02T12:00:00Z');
  writeFileSync(join(root, 'server', 'ancien.mjs'), 'export const a = 1;\n'); g(['add', '-A']);
  g(['commit', '-qm', `Mention ancienne (fiche ${ID.ancien})`], '2026-11-29T10:00:00Z');
  g(['checkout', '-qb', 'next']);
  writeFileSync(join(root, 'server', 'outil.mjs'), "export const ALIAS = { plan_du_fil: { index: 'etape' } }; // pas encore en service\n");
  g(['commit', '-qam', `Correctif pas encore en service (fiche ${ID.next})`], '2026-12-03T09:00:00Z');
  g(['checkout', '-q', 'master']);

  // ------------------------------------------------------------------ 1a. Règle (pure)
  // C cite la cause (« paramètre inconnu index ») ; C0 touche seulement l'outil (fix/fermeture-cause, 07/12).
  const C = { sha: 'abc1234def', le: '2026-12-02T10:00:00Z', message: 'Alias : corrige le paramètre inconnu index' };
  const C0 = { sha: 'abc0000def', le: '2026-12-02T10:00:00Z', message: 'Alias des arguments' };
  const T = "L'outil plan_du_fil échoue : paramètre inconnu index";
  check('causesDeFiche : message d’erreur du titre et empreinte du signal', (c => c.includes('parametre inconnu index') && c.includes('5d51367e04ce'))(causesDeFiche({ titre: T, signal: 'feedback:erreur:outil_jacquard:5d51367e04ce' })));
  check('causesDeFiche : message trop court ignoré', causesDeFiche({ titre: "L'outil plan_du_fil échoue : autre" }).length === 0);
  check('(c) commit qui touche l’outil SANS citer la fiche ni sa cause → gardée, même sans occurrence depuis', (r => r.decision === 'garder' && r.candidat === C0.sha)(evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', titre: T, premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-01T00:00:00Z' }, { touchants: [C0] })));
  check('(c) le plus récent ne cite pas la cause, un plus ancien oui → à vérifier sur celui qui la cite', (r => r.decision === 'a_verifier' && r.preuve.commit === C.sha)(evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', titre: T, premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-01T00:00:00Z' }, { touchants: [{ ...C0, le: '2026-12-02T11:00:00Z' }, C] })));
  // Cas réel du 07/12 : f075e1861b35 mise « à vérifier » par 86fbcf40, qui touchait lire_page sans corriger l'erreur.
  const F075 = { id: 'f075e1861b35', statut: 'nouveau', outil: 'lire_page', titre: "L'outil lire_page échoue : outil inconnu ou non disponible pour ton rôle : « lire_page ». catalogue : chercher_outil", signal: 'feedback:erreur:outil_jacquard:5d51367e04ce', premiere: '2026-12-06T22:47:49.349Z', derniere: '2026-12-06T22:47:49.745Z' };
  const C86 = { sha: '86fbcf4063e7c127b98bca831f6257bec01fb06e', le: '2026-12-07T16:51:29+01:00', message: "Recherche d'achat v2 : corriger routage, comparateurs, vignettes LDLC/Materiel.net, Dealabs RSS et chercher_web" };
  const C64 = { sha: '64bb479d85aa', le: '2026-12-07T15:00:00+01:00', message: 'Navigateur : lire_page plus rapide' };
  check('f075e1861b35 : 86fbcf40 (et 64bb479d) touchent lire_page sans la corriger → elle reste « nouveau »', (r => r.decision === 'garder')(evaluerFiche(F075, { touchants: [C86, C64] })));
  check('f075e1861b35 déjà « à vérifier » par 86fbcf40 : pas confirmée (gardée, pas fait)', evaluerFiche({ ...F075, statut: 'a_verifier', preuve_fermeture: { commit: C86.sha, le: C86.le } }, { touchants: [C86] }).decision === 'garder');
  check('f075e1861b35 : un commit qui cite sa cause → à vérifier', evaluerFiche(F075, { touchants: [{ sha: 'beef000000', le: '2026-12-08T10:00:00Z', message: 'lire_page : « outil inconnu ou non disponible pour ton rôle » → alias vers telecharger' }] }).decision === 'a_verifier');
  check('f075e1861b35 : un commit qui cite l’empreinte du signal → à vérifier', evaluerFiche(F075, { touchants: [{ sha: 'beef000001', le: '2026-12-08T10:00:00Z', message: 'Corrige feedback 5d51367e04ce' }] }).decision === 'a_verifier');
  check('citeLaCause : accents et guillemets ignorés', citeLaCause({ titre: T }, { message: 'PARAMETRE INCONNU INDEX' }));
  check('outilDeFiche : outil Jacquard précis gardé, Bash / ? écartés, titre « L’outil X échoue » lu', outilDeFiche({ outil: 'plan_du_fil' }) === 'plan_du_fil' && outilDeFiche({ outil: 'Bash' }) === null && outilDeFiche({ outil: '?' }) === null && outilDeFiche({ titre: "L'outil lire_fil échoue : fil introuvable" }) === 'lire_fil');
  check('(a) commit en service qui cite la fiche → fait, preuve « commit_cite_la_fiche »', (r => r.decision === 'fait' && r.preuve.regle === 'commit_cite_la_fiche' && r.preuve.commit === 'x1y2z3a')(evaluerFiche({ id: 'x', statut: 'nouveau', premiere: '2026-11-30T00:00:00Z' }, { citants: [{ sha: 'x1y2z3a', le: '2026-12-01', message: 'm' }] })));
  check('(a) citation ANTÉRIEURE à la fiche → pas fait', evaluerFiche({ id: 'x', statut: 'nouveau', premiere: '2026-12-02T00:00:00Z' }, { citants: [{ sha: 'x1y2z3a', le: '2026-12-01', message: 'm' }] }).decision === 'garder');
  check('(a) citation par un commit ANNULÉ → pas fait', evaluerFiche({ id: 'x', statut: 'nouveau', premiere: '2026-11-30T00:00:00Z' }, { citants: [{ sha: 'x1y2z3a', le: '2026-12-01', message: 'm', annule: true }] }).decision === 'garder');
  check('(a) fiche sans date de création : une citation seule ne suffit pas', evaluerFiche({ id: 'x', statut: 'nouveau' }, { citants: [{ sha: 'x1y2z3a', le: '2026-12-01', message: 'm' }] }).decision === 'garder');
  check('(b) plusieurs tests liés : UN seul vert ne suffit pas (→ à vérifier, aucune occurrence depuis)', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', titre: T, tests: ['scripts/test-alias.mjs', 'scripts/test-autre.mjs'], premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-01T00:00:00Z' }, { touchants: [C], tests: { 'scripts/test-alias.mjs': { ok: true, le: '2026-12-03T01:00:00Z' } } }).decision === 'a_verifier');
  check('(b) plusieurs tests liés, TOUS verts après le commit → fait', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', tests: ['scripts/test-alias.mjs', 'scripts/test-autre.mjs'], premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z' }, { touchants: [C], tests: { 'scripts/test-alias.mjs': { ok: true, le: '2026-12-03T01:00:00Z' }, 'scripts/test-autre.mjs': { ok: true, le: '2026-12-03T02:00:00Z' } } }).decision === 'fait');
  check('(b) résultat vert enregistré AVANT le commit → ne prouve rien', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', test: 'scripts/test-alias.mjs', premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z' }, { touchants: [C], tests: { 'scripts/test-alias.mjs': { ok: true, le: '2026-12-01T01:00:00Z' } } }).decision === 'garder');
  check('(c) commit qui touche l’outil et cite la cause, aucune occurrence depuis → à vérifier (pas fait)', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', titre: T, premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-01T00:00:00Z' }, { touchants: [C] }).decision === 'a_verifier');
  check('(c) occurrence vue APRÈS le commit → gardée', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z' }, { touchants: [C] }).decision === 'garder');
  check('(c) commit ANTÉRIEUR à la fiche → ne prouve rien', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', premiere: '2026-12-02T12:00:00Z', derniere: '2026-12-02T13:00:00Z' }, { touchants: [C] }).decision === 'garder');
  check('(b) test lié vert après le commit qui touche l’outil → fait (même avec une occurrence après)', (r => r.decision === 'fait' && r.preuve.test === 'scripts/test-alias.mjs')(evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', test: 'scripts/test-alias.mjs', premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z' }, { touchants: [C], tests: { 'scripts/test-alias.mjs': { ok: true, le: '2026-12-03T01:00:00Z' } } })));
  check('(b) test rouge → pas fait', evaluerFiche({ statut: 'nouveau', outil: 'plan_du_fil', tests: ['scripts/test-alias.mjs'], premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z' }, { touchants: [C], tests: { 'scripts/test-alias.mjs': { ok: false, le: '2026-12-03T01:00:00Z' } } }).decision === 'garder');
  check('« à vérifier » + nouvelle occurrence après la preuve → rouverte', evaluerFiche({ statut: 'a_verifier', outil: 'plan_du_fil', premiere: '2026-11-30T00:00:00Z', derniere: '2026-12-03T00:00:00Z', preuve_fermeture: { commit: C.sha, le: C.le } }, { touchants: [C] }).decision === 'rouvrir');
  check('Fiche déjà faite ou écartée : jamais touchée', evaluerFiche({ statut: 'fait' }, { citants: [C] }).decision === 'garder' && evaluerFiche({ statut: 'ecarte' }, { citants: [C] }).decision === 'garder');

  // ------------------------------------------------------------------ 1b. Passage réel (git + fiches + boîte)
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', ev) };
  const competences = createCompetences({ root, dataDir: join(dir, 'data'), db });
  const evoDir = join(dir, 'evolution'); mkdirSync(evoDir, { recursive: true });
  const autoAm = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => evoDir });
  const fiche = id => JSON.parse(readFileSync(join(evoDir, `${id}.json`), 'utf8'));
  const poser = (id, x) => writeFileSync(join(evoDir, `${id}.json`), JSON.stringify({ id, titre: `Fiche ${id}`, gravite: 'genant', origine: 'serveur', statut: 'nouveau', occurrences: 1, premiere: '2026-11-30T00:00:00Z', derniere: '2026-11-30T12:00:00Z', ...x }, null, 1));
  poser(ID.cite, { occurrences: 3 });
  poser(ID.outil, { outil: 'plan_du_fil', titre: "L'outil plan_du_fil échoue : paramètre inconnu index", occurrences: 584, derniere: '2026-12-01T22:00:00Z' });
  poser(ID.next, { occurrences: 2 });
  poser(ID.revu, { outil: 'plan_du_fil', titre: "L'outil plan_du_fil échoue : autre", occurrences: 9, derniere: '2026-12-03T08:00:00Z' });
  poser(ID.bash, { outil: 'Bash', titre: 'Garde : Bash refusé', occurrences: 17, derniere: '2026-12-01T00:00:00Z' });
  poser(ID.test, { outil: 'plan_du_fil', titre: "L'outil plan_du_fil échoue : étape", test: 'scripts/test-alias.mjs', occurrences: 4, derniere: '2026-12-03T08:00:00Z' });
  poser('222222222228', { statut: 'fait', commit: 'abcdef1', occurrences: 1 });
  poser(ID.annule, { occurrences: 2 });
  poser(ID.ancien, { occurrences: 2 });
  const avantFait = statSync(join(evoDir, '222222222228.json')).mtimeMs;

  let journal = [];
  // Résultats de tests DÉJÀ enregistrés (lot du Pilote en base) : la seule source du cas (b).
  db.raw.exec(`CREATE TABLE IF NOT EXISTS evolution_lots (id INTEGER PRIMARY KEY AUTOINCREMENT, fiche TEXT NOT NULL, titre TEXT, thread_id TEXT, task_id INTEGER, etat TEXT NOT NULL, branche TEXT, fichiers TEXT, tests TEXT, essai TEXT, banc TEXT, audit_task INTEGER, audit TEXT, livraison TEXT, erreur TEXT, cree_le TEXT NOT NULL, maj_le TEXT)`);
  db.raw.prepare(`INSERT INTO evolution_lots(fiche, etat, tests, cree_le, maj_le) VALUES (?, 'livre', ?, ?, ?)`).run(ID.test, JSON.stringify({ resultats: [{ test: 'scripts/test-alias.mjs', ok: true }] }), '2026-12-03T00:00:00Z', '2026-12-03T01:00:00Z');
  check('resultatsEnregistres : lit les résultats des lots du Pilote (rien lancé)', resultatsEnregistres(db)['scripts/test-alias.mjs']?.ok === true);
  let horlogeF = Date.parse('2026-12-03T10:00:00Z'); let actif = false;
  const F = createFermetureFiches({ autoAm, root, journal: t => journal.push(t), resultatsTests: () => resultatsEnregistres(db), tourActif: () => actif, maintenant: () => horlogeF });
  check('Fermeture : pas prête juste après le démarrage (délai)', F.pret() === false);
  horlogeF += 11 * 60e3; actif = true;
  check('Fermeture : pas pendant un tour d’agent actif', F.pret() === false);
  actif = false;
  check('Fermeture : prête ensuite', F.pret() === true);
  const pr = F.passage();
  check('Fermeture : passage asynchrone (promesse, pas de résultat bloquant)', typeof pr?.then === 'function');
  const r = await pr;
  const shaCite = g(['log', '--format=%H', '-1', '--grep', ID.cite, 'master']);
  check('Passage : fiche citée par un commit en service → fait, avec le commit', fiche(ID.cite).statut === 'fait' && fiche(ID.cite).commit === shaCite, JSON.stringify(fiche(ID.cite)));
  check('Preuve écrite dans la fiche (règle, commit, date, message)', fiche(ID.cite).preuve_fermeture?.regle === 'commit_cite_la_fiche' && fiche(ID.cite).preuve_fermeture.commit === shaCite && /^2026-12-01/.test(fiche(ID.cite).preuve_fermeture.le) && /Correctif de la boîte/.test(fiche(ID.cite).preuve_fermeture.message));
  check('Historique « suivi » : par fermeture-auto', fiche(ID.cite).suivi?.at(-1)?.par === 'fermeture-auto');
  check('Commit qui touche plan_du_fil, plus d’occurrence depuis → « à vérifier » (preuve gardée)', fiche(ID.outil).statut === 'a_verifier' && fiche(ID.outil).preuve_fermeture?.regle === 'commit_outil_sans_nouvelle_occurrence' && fiche(ID.outil).preuve_fermeture.outil === 'plan_du_fil', JSON.stringify(fiche(ID.outil).preuve_fermeture));
  check('Commit seulement sur next (pas en service) → fiche gardée ouverte', fiche(ID.next).statut === 'nouveau' && !fiche(ID.next).preuve_fermeture);
  check('Occurrence vue après le correctif → gardée', fiche(ID.revu).statut === 'nouveau');
  check('Outil générique (Bash) → gardée', fiche(ID.bash).statut === 'nouveau');
  check('Test lié : résultat vert DÉJÀ enregistré après le commit qui touche l’outil → fait', fiche(ID.test).statut === 'fait' && fiche(ID.test).preuve_fermeture?.test === 'scripts/test-alias.mjs', JSON.stringify(fiche(ID.test).preuve_fermeture));
  check('Aucun test lancé par la fermeture (témoin absent, aucun spawn dans le module)', !existsSync(join(dir, 'lance.txt')) && !/\bspawn(Sync)?\b|execFileSync/.test(readFileSync(join(ICI, '..', 'server', 'fermeture-fiches.mjs'), 'utf8')));
  check('Citation annulée par git revert → fiche gardée ouverte', fiche(ID.annule).statut === 'nouveau', JSON.stringify(fiche(ID.annule)));
  check('Citation antérieure à la création de la fiche → fiche gardée ouverte', fiche(ID.ancien).statut === 'nouveau', JSON.stringify(fiche(ID.ancien)));
  check('Fiche déjà faite : non réécrite', statSync(join(evoDir, '222222222228.json')).mtimeMs === avantFait);
  check('Compte rendu du passage + journal', r.fait.length === 2 && r.a_verifier.length === 1 && journal.some(t => /2 fermée/.test(t)));
  check('INDEX.md : « à vérifier » reste dans les ouvertes, preuve affichée', (t => /## Ouvertes[\s\S]*a_verifier[\s\S]*## Closes/.test(t) && /preuve : [0-9a-f]{10} \(commit_cite_la_fiche\)/.test(t))(readFileSync(join(evoDir, 'INDEX.md'), 'utf8')));
  const r2 = await F.passage();
  check('Second passage : rien de neuf (idempotent)', !r2.fait.length && !r2.a_verifier.length && !r2.rouvert.length);

  // Nouvelle occurrence d'une fiche « à vérifier » → rouverte
  autoAm.evolution({ titre: "L'outil plan_du_fil échoue : paramètre inconnu index", signal: null, prevenirFil: false });
  const occ = fiche(ID.outil);
  check('Nouvelle occurrence comptée sur la fiche « à vérifier » (encore ouverte)', occ.occurrences === 585 && occ.statut === 'a_verifier');
  await F.passage();
  check('… puis rouverte au passage suivant (« nouveau », preuve retirée)', fiche(ID.outil).statut === 'nouveau' && !fiche(ID.outil).preuve_fermeture);

  // Boîte : preuve visible, cadence, compte
  let appels = 0; let t = Date.parse('2026-12-03T10:00:00Z');
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, maintenant: () => t, fermeture: { passage: () => { appels++; return { ok: true }; } } });
  const v = retours.liste({ statut: '' }).retours.find(x => x.id === ID.cite);
  check('Boîte : preuve_fermeture visible (règle, commit, message)', v?.preuve_fermeture?.regle === 'commit_cite_la_fiche' && v.preuve_fermeture.commit === shaCite && /Correctif/.test(v.preuve_fermeture.message));
  retours.fermerCorrigees(); retours.fermerCorrigees(); t += 3601e3; retours.fermerCorrigees();
  check('Boîte : fermeture au plus une fois par heure', appels === 2, String(appels));
  { let pret = false, n = 0; let t2 = Date.parse('2026-12-03T10:00:00Z');
    const db9 = openDb(join(dir, 'u9.db'));
    const ret2 = createRetoursEvolution({ db: db9, autoAm, runner, dossierEvolution: () => evoDir, maintenant: () => t2, fermeture: { pret: () => pret, passage: async () => { n++; return { ok: true }; } } });
    ret2.fermerCorrigees(); pret = true; ret2.fermerCorrigees();
    check('Boîte : fermeture remise tant qu’elle n’est pas prête (démarrage, tour actif), puis lancée', n === 1, String(n)); }
  check('Boîte : compte « a_verifier » présent', 'a_verifier' in retours.liste({}).compte);
  check('suivreFiche accepte « a_verifier » sans commit', autoAm.suivreFiche(ID.bash, { statut: 'a_verifier', raison: 'essai' }).ok && fiche(ID.bash).statut === 'a_verifier');
  autoAm.suivreFiche(ID.bash, { statut: 'nouveau' });

  // ------------------------------------------------------------------ 2. Tri ponctuel (lecture seule)
  const triDir = join(dir, 'tri'); mkdirSync(triDir, { recursive: true });
  const poserTri = (id, x) => writeFileSync(join(triDir, `${id}.json`), JSON.stringify({ id, titre: `Fiche ${id}`, gravite: 'genant', statut: 'nouveau', occurrences: 1, premiere: '2026-11-30T00:00:00Z', derniere: '2026-11-30T12:00:00Z', ...x }, null, 1));
  poserTri(ID.cite, { occurrences: 3 });
  poserTri(ID.outil, { outil: 'plan_du_fil', titre: "L'outil plan_du_fil échoue : paramètre inconnu index", occurrences: 584, derniere: '2026-12-01T22:00:00Z' });
  poserTri(ID.revu, { outil: 'plan_du_fil', occurrences: 9, derniere: '2026-12-03T08:00:00Z' });
  poserTri(ID.bash, { outil: 'Bash', occurrences: 17 });
  poserTri(ID.next, { occurrences: 40 });
  poserTri('333333333339', { statut: 'fait', commit: 'abcdef1' });
  const instantane = () => readdirSync(triDir).map(f => f + ':' + readFileSync(join(triDir, f), 'utf8')).join('|');
  const avant = instantane();
  const md = execFileSync(process.execPath, [join(ICI, 'trier-fiches.mjs'), '--fiches', triDir, '--depot', root], { encoding: 'utf8' });
  check('Tri : aucune fiche écrite (lecture seule)', instantane() === avant && readdirSync(triDir).length === 6);
  const sec = t => md.split(/^## /m).find(x => x.startsWith(t)) || '';
  check('Tri : « À fermer » avec la preuve (commit qui cite la fiche)', sec('À fermer').includes(ID.cite) && /cité par `[0-9a-f]{10}` du 2026-12-01/.test(sec('À fermer')), md);
  check('Tri : « À vérifier » : la fiche plan_du_fil sans occurrence depuis', sec('À vérifier').includes(ID.outil) && !sec('À vérifier').includes(ID.revu));
  const gard = sec('À garder');
  check('Tri : « À garder » trié par fréquence décroissante (40, 17, 9)', gard.includes(ID.next) && gard.indexOf(ID.next) < gard.indexOf(ID.bash) && gard.indexOf(ID.bash) < gard.indexOf(ID.revu));
  check('Tri : fiches closes ignorées, « rien n’a été fermé » dit', !md.includes('333333333339') && /Rien n'a été fermé/.test(md));
  const ext = join(dir, 'extrait.json');
  writeFileSync(ext, JSON.stringify([{ id: ID.outil, s: 'nouveau', g: 'genant', t: "L'outil plan_du_fil échoue : paramètre inconnu index", o: 'plan_du_fil', n: 584, c: '', m: '2026-12-01T22:00:00Z', sig: '' }, { id: ID.cite, s: 'en_cours', t: 'x', o: '', n: 2, c: '', m: '' }]));
  const md2 = execFileSync(process.execPath, [join(ICI, 'trier-fiches.mjs'), '--extrait', ext, '--depot', root, '--ref', 'master', '--depuis', '2026-11-25T00:00:00Z'], { encoding: 'utf8' });
  check('Tri depuis un extrait (clés courtes, sans date de création + --depuis)', (md2.split(/^## /m).find(x => x.startsWith('À vérifier')) || '').includes(ID.outil) && (md2.split(/^## /m).find(x => x.startsWith('À fermer')) || '').includes(ID.cite), md2);

  // ------------------------------------------------------------------ 3. Lots verts → file next d'eux-mêmes
  check('decisionVert : ajouter / déjà (même commit) / maj (autre commit) / déjà passé (fini, même commit)',
    decisionVert({ lots: [], branche: 'b', commit: 'abc' }).action === 'ajouter'
    && decisionVert({ lots: [{ branche: 'b', etat: 'en_attente', commit_sha: 'abc' }], branche: 'b', commit: 'abc' }).action === 'deja'
    && decisionVert({ lots: [{ branche: 'b', etat: 'en_attente', commit_sha: 'abc' }], branche: 'b', commit: 'def' }).action === 'maj'
    && decisionVert({ lots: [{ branche: 'b', etat: 'retire', commit_sha: 'abc' }], branche: 'b', commit: 'abc' }).action === 'deja_passe'
    && decisionVert({ lots: [{ branche: 'b', etat: 'retire', commit_sha: 'abc' }], branche: 'b', commit: 'def' }).action === 'ajouter');
  const db3 = openDb(join(dir, 'f.db'));
  db3.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const prevenus = [];
  const FN = createFileNext({ db: db3, prevenir: (th, t) => { prevenus.push(th); return true; } });
  // Dépôt : un chantier vert lancé à la main (commit absent de next), un sans avance.
  const thV = db3.createThread({ project_id: 'jacquard-next', title: 'Correctif plan_du_fil (fiche 80c6861de860)' });
  const thVide = db3.createThread({ project_id: 'jacquard-next', title: 'Rien de neuf' });
  const thPilote = db3.createThread({ project_id: 'jacquard-next', title: 'Évolution · lot du Pilote' });
  const brV = brancheDe(thV.id);
  g(['branch', '-f', brV, 'next']); g(['checkout', '-q', brV]); writeFileSync(join(root, 'server', 'v.mjs'), 'export const v = 1;\n'); g(['add', '-A']); g(['commit', '-qm', 'Correctif'], '2026-12-03T10:00:00Z'); g(['checkout', '-q', 'master']);
  g(['branch', '-f', brancheDe(thVide.id), 'next']);
  g(['branch', '-f', brancheDe(thPilote.id), brV]);
  const commitV = g(['rev-parse', brV]);
  const journ = [];
  const auto = createFileNextAuto({ db: db3, fileNext: FN, root, estLotPilote: th => th === thPilote.id, journal: t => journ.push(t) });
  const a1 = auto.observer({ type: 'chantier_vert', thread_id: thV.id, tests: ['node scripts/tests-cibles.mjs'] });
  const lotV = FN.voir().lots.find(l => l.branche === brV);
  check('Chantier vert (fin de tour, tests verts) → lot dans la file : branche, commit, fiche citée, tests, accord « ok next »', a1?.ok && lotV && lotV.commit === commitV && lotV.fiche === '80c6861de860' && lotV.tests?.[0] === 'node scripts/tests-cibles.mjs' && lotV.accord.requis && lotV.accord.type === 'ok next' && lotV.fil === thV.id && lotV.origine === 'chantier_vert', JSON.stringify(lotV));
  check('… sans prise de main ni déploiement (aucun verrou, personne réveillé)', !FN.verrou() && !prevenus.length);
  const a2 = auto.observer({ type: 'chantier_vert', thread_id: thV.id });
  check('Deuxième fin de tour verte : pas de doublon', a2?.deja && FN.voir().lots.filter(l => l.branche === brV).length === 1);
  check('Chantier sans commit absent de next : rien', auto.observer({ type: 'chantier_vert', thread_id: thVide.id })?.rien);
  check('Lot du Pilote : laissé au Pilote', auto.observer({ type: 'chantier_vert', thread_id: thPilote.id })?.rien);
  // Nouveau commit sur la branche → le lot en attente suit
  g(['checkout', '-q', brV]); writeFileSync(join(root, 'server', 'v.mjs'), 'export const v = 2;\n'); g(['commit', '-qam', 'Suite'], '2026-12-03T11:00:00Z'); g(['checkout', '-q', 'master']);
  const a3 = auto.observer({ type: 'chantier_livre', thread_id: thV.id });
  check('livrer_chantier (nouveau commit) : le lot en attente est mis à jour, toujours un seul', a3?.maj && FN.voir().lots.find(l => l.branche === brV).commit === g(['rev-parse', brV]) && FN.voir().lots.filter(l => l.branche === brV).length === 1);
  // Retiré par l’utilisateur : pas reproposé au même commit
  FN.retirer(FN.voir().lots.find(l => l.branche === brV).id);
  check('Retiré par l’utilisateur : pas reproposé pour le même commit', auto.observer({ type: 'chantier_vert', thread_id: thV.id })?.deja_passe && !FN.voir().lots.some(l => l.branche === brV));
  // Rattrapage : branche verte d'avant (meta fin.tests vert après le dernier commit)
  const thR = db3.createThread({ project_id: 'jacquard-next', title: 'Boucle de connexion' });
  const thRouge = db3.createThread({ project_id: 'jacquard-next', title: 'Rouge' });
  for (const [th, verdict] of [[thR, 'vert'], [thRouge, 'rouge']]) {
    g(['branch', '-f', brancheDe(th.id), 'next']); g(['checkout', '-q', brancheDe(th.id)]); writeFileSync(join(root, 'server', `${verdict}.mjs`), '1;\n'); g(['add', '-A']); g(['commit', '-qm', verdict], '2026-12-03T09:00:00Z'); g(['checkout', '-q', 'master']);
    db3.addMessage({ thread_id: th.id, role: 'assistant', author: 'jacquard', content: 'fini', meta: { fin: { tests: verdict } } });
  }
  const etatCh = { etat: () => ({ chantiers: [thR, thRouge, thVide].map(t => ({ fil: t.id.slice(0, 8), commits_a_livrer: t === thVide ? 0 : 1 })) }) };
  const auto2 = createFileNextAuto({ db: db3, fileNext: FN, root, chantiers: etatCh });
  const rat = auto2.rattraper();
  check('Rattrapage : la branche verte d’avant entre dans la file (pas la rouge, pas celle sans avance)', rat.length === 1 && rat[0].fil === thR.id && FN.voir().lots.some(l => l.branche === brancheDe(thR.id) && l.origine === 'rattrapage') && !FN.voir().lots.some(l => l.branche === brancheDe(thRouge.id)), JSON.stringify(rat));
  check('Rattrapage relancé : rien de plus', auto2.rattraper().length === 0);

  // Pilote : lot vert LIVRÉ dans next → file (propriétaire : fil « mises en service »), et il ne bloque plus le Pilote
  // (simultanes 1). Audit du 03/12 : jamais dans la file avant une livraison réussie ; retiré si la livraison échoue.
  const fichesP = [{ id: '9999999999a1', gravite: 'genant', titre: 'Une autre fiche', statut: 'nouveau', occurrences: 3 }];
  const autoP = { fiches: () => fichesP, suivreFiche: (id, o) => { const f = fichesP.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  let livraisonOk = false;
  const P = createPiloteEvolution({ recalerFileNext: false /* commits fictifs : recalage hors sujet ici (test-pilote-file-next-reel) */, db: db3, runner: { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() }, autoAm: autoP, root, chantiers: { assurer: () => null, livrer: async () => (livraisonOk ? { ok: true, next_avant: 'a', next_apres: 'b' } : { ok: false, erreur: 'refusée dans ce test' }) },
    reglages: () => ({ simultanes: 1, par_passage: 1, par_passage_nuit: 1, plafond_jour: 5, intervalle_h: 0 }), executer: () => ({ code: 0, sortie: '' }), fileNext: FN });
  P.regler({ actif: false });
  const thL = db3.createThread({ project_id: 'jacquard-next', title: 'Évolution · lot vert' });
  g(['branch', '-f', brancheDe(thL.id), brV]);
  db3.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, etat, branche, tests, cree_le, maj_le) VALUES ('8888888888a1', 'Lot vert resté en cours', ?, 'vert', ?, ?, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z')`).run(thL.id, brancheDe(thL.id), JSON.stringify({ resultats: [{ test: 'scripts/test-x.mjs', ok: true }] }));
  P.tick();
  check('Pilote : lot « vert » pas encore livré → PAS dans la file next', !FN.voir().lots.some(l => l.branche === brancheDe(thL.id)));
  P.regler({ actif: true });
  await P.livrer(db3.raw.prepare(`SELECT * FROM evolution_lots WHERE thread_id = ?`).get(thL.id));
  check('Pilote : livraison refusée → lot en échec, toujours hors de la file', !FN.voir().lots.some(l => l.branche === brancheDe(thL.id)) && db3.raw.prepare(`SELECT etat FROM evolution_lots WHERE thread_id = ?`).get(thL.id).etat === 'echec');
  // Lot entré dans la file avant le 03/12 (ancien comportement) puis livraison en échec → retiré de la file.
  const thAncien = db3.createThread({ project_id: 'jacquard-next', title: 'Évolution · ancien lot vert' });
  g(['branch', '-f', brancheDe(thAncien.id), brV]);
  const fA = FN.proposerVert({ titre: 'Ancien lot vert', branche: brancheDe(thAncien.id), commit: g(['rev-parse', brV]), thread_id: thAncien.id, origine: 'pilote' });
  db3.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, thread_id, etat, branche, file_next, cree_le, maj_le) VALUES ('8888888888a2', 'Ancien lot', ?, 'vert', ?, ?, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z')`).run(thAncien.id, brancheDe(thAncien.id), fA.lot.id);
  await P.livrer(db3.raw.prepare(`SELECT * FROM evolution_lots WHERE thread_id = ?`).get(thAncien.id));
  check('Pilote : lot déjà dans la file puis livraison en échec → retiré de la file next', !FN.voir().lots.some(l => l.branche === brancheDe(thAncien.id)) && !db3.raw.prepare(`SELECT file_next FROM evolution_lots WHERE thread_id = ?`).get(thAncien.id).file_next, JSON.stringify(FN.voir().lots));
  db3.raw.prepare(`UPDATE evolution_lots SET etat = 'vert', erreur = NULL WHERE thread_id = ?`).run(thL.id);
  livraisonOk = true;
  await P.livrer(db3.raw.prepare(`SELECT * FROM evolution_lots WHERE thread_id = ?`).get(thL.id));
  P.regler({ actif: false });
  const lotP = FN.voir().lots.find(l => l.branche === brancheDe(thL.id));
  const filMes = db3.raw.prepare(`SELECT v FROM evolution_etat WHERE k = 'fil_mise_en_service'`).get();
  check('Pilote : lot livré dans next → file next (fiche, commit, tests ; propriétaire : fil des mises en service)', lotP && lotP.fiche === '8888888888a1' && lotP.commit === g(['rev-parse', brancheDe(thL.id)]) && lotP.tests?.[0] === 'test-x.mjs' && lotP.fil === JSON.parse(filMes.v) && lotP.origine === 'pilote', JSON.stringify(lotP));
  check('Pilote : lot livré entré dans la file → ne compte plus comme chantier en cours', P.etat().en_cours === 0);
  P.regler({ actif: true });
  const pas = P.passage({ origine: 'test' });
  check('Pilote (simultanes 1) : une nouvelle fiche est prise malgré le lot vert en attente de mise en service', pas.lances?.length === 1 && pas.lances[0].fiche === '9999999999a1', JSON.stringify(pas));
  P.tick();
  check('Pilote : pas de doublon dans la file au tick suivant', FN.voir().lots.filter(l => l.branche === brancheDe(thL.id)).length === 1);

  // ------------------------------------------------------------------ A. File plafonnée à 3 (accord du 03/12)
  {
    const db5 = openDb(join(dir, 'plein.db'));
    db5.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`); // comme server/index.mjs
    db5.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
    const evts5 = [];
    const runner5 = { emit: ev => evts5.push(ev), logActivity: () => {}, running: new Set(), enqueue: () => {}, runTask: () => Promise.resolve() };
    const F5 = createFileNext({ db: db5, maxVerts: () => 3 });
    const att = createAttente({ db: db5, runner: runner5, auto: () => false });
    const alerte = createAlerteFilePleine({ db: db5, fileNext: F5, attente: att });
    const th5 = [1, 2, 3, 4].map(i => db5.createThread({ project_id: 'jacquard-next', title: `Chantier ${i}` }));
    const ouvertes = () => db5.raw.prepare(`SELECT id, statut FROM demandes WHERE cle LIKE 'file-next-pleine:%'`).all();
    // Lots du Pilote (07/12 : ses places ne comptent que ses lots ; les lots des autres fils sont testés dans test-pilote-places-file).
    for (const i of [0, 1]) F5.proposerVert({ titre: `Lot ${i}`, branche: `chantier/b${i}`, commit: `c${i}aaaaaaa`, thread_id: th5[i].id, origine: 'pilote' });
    alerte.verifier();
    check('A. 2 lots sur 3 : file pas pleine, aucune ligne « En attente de toi »', !F5.pleine().pleine && !ouvertes().length);
    F5.proposerVert({ titre: 'Lot 2', branche: 'chantier/b2', commit: 'c2aaaaaaa', thread_id: th5[2].id, origine: 'pilote' });
    const r4 = F5.proposerVert({ titre: 'Lot 3', branche: 'chantier/b3', commit: 'c3aaaaaaa', thread_id: th5[3].id, origine: 'pilote' });
    check('A. 4e lot vert refusé (file pleine 3/3), rien ajouté', !r4.ok && r4.plein && F5.voir().lots.length === 3 && F5.pleine().pleine, JSON.stringify(r4));
    check('A. un lot déjà dans la file se met encore à jour (pas un ajout)', F5.proposerVert({ titre: 'Lot 0', branche: 'chantier/b0', commit: 'c0bbbbbbb', thread_id: th5[0].id, origine: 'pilote' }).maj);
    alerte.verifier(); alerte.verifier();
    const o1 = ouvertes();
    check('A. file pleine : UNE seule ligne dans « En attente de toi » (pas de doublon)', o1.length === 1 && o1[0].statut === 'ouverte', JSON.stringify(o1));
    const fichesA = [{ id: '7777777777a1', gravite: 'genant', titre: 'Fiche à prendre', statut: 'nouveau', occurrences: 2 }];
    const PA = createPiloteEvolution({ recalerFileNext: false /* commits fictifs : recalage hors sujet ici (test-pilote-file-next-reel) */, db: db5, runner: runner5, autoAm: { fiches: () => fichesA, suivreFiche: () => ({ ok: true }) }, root, chantiers: { assurer: () => null },
      reglages: () => ({ simultanes: 2, par_passage: 2, par_passage_nuit: 2, plafond_jour: 9, intervalle_h: 0 }), executer: () => ({ code: 0, sortie: '' }), fileNext: F5 });
    PA.regler({ actif: true });
    const pa = PA.passage({ origine: 'test' });
    check('A. Pilote : file pleine → aucune nouvelle fiche, info claire', pa.rien && pa.file_pleine && /file next pleine : 3 lot\(s\)/.test(pa.info) && fichesA[0].statut === 'nouveau', JSON.stringify(pa));
    F5.retirer(F5.voir().lots[0].id);
    alerte.verifier();
    check('A. la file redescend (2/3) : la ligne est écartée d’elle-même', !ouvertes().some(x => x.statut === 'ouverte') && ouvertes().length === 1);
    const pa2 = PA.passage({ origine: 'test' });
    check('A. Pilote : reprend une fiche dès qu’une place se libère', pa2.lances?.length === 1, JSON.stringify(pa2));
    F5.proposerVert({ titre: 'Lot 3', branche: 'chantier/b3', commit: 'c3aaaaaaa', thread_id: th5[3].id, origine: 'pilote' }); alerte.verifier();
    check('A. de nouveau pleine : une nouvelle ligne (une seule ouverte)', ouvertes().filter(x => x.statut === 'ouverte').length === 1);
    check('A. réglage file_next.max_verts: 3 dans config/jacquard.yaml', /file_next:\s*\n\s*max_verts: 3/.test(readFileSync(join(ICI, '..', 'config', 'jacquard.yaml'), 'utf8')));
  }

  // ------------------------------------------------------------------ B. Recalage après une mise en service (accord du 03/12)
  {
    const rB = join(dir, 'recalage');
    mkdirSync(join(rB, 'scripts'), { recursive: true });
    const gB = (args, cwd = rB) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    writeFileSync(join(rB, 'a.txt'), 'ligne 1\n'); writeFileSync(join(rB, 'scripts', 'test-a.mjs'), 'process.exit(0);\n'); for (const t of SUITE_GARDE) writeFileSync(join(rB, t), 'process.exit(0);\n');
    gB(['init', '-q', '-b', 'master']); gB(['add', '-A']); gB(['commit', '-qm', 'base']);
    const mk = (br, f, txt) => { gB(['checkout', '-qb', br, 'master']); writeFileSync(join(rB, f), txt); gB(['add', '-A']); gB(['commit', '-qm', br]); gB(['checkout', '-q', 'master']); };
    mk('chantier/deploye', 'd.txt', 'déployé\n'); mk('chantier/propre', 'p.txt', 'propre\n'); mk('chantier/conflit', 'a.txt', 'ligne 1 (chantier)\n');
    mk('chantier/rouge', 'r.txt', 'rouge\n'); mk('chantier/occupe', 'o.txt', 'occupé\n'); mk('chantier/extrait', 'e.txt', 'extrait\n');
    const wt = join(dir, 'chantier-extrait'); gB(['worktree', 'add', '-q', wt, 'chantier/extrait']);
    check('B. dossierDeBranche : lit git worktree list --porcelain', dossierDeBranche(gB(['worktree', 'list', '--porcelain']), 'chantier/extrait')?.replace(/\\/g, '/').toLowerCase().endsWith('chantier-extrait') && dossierDeBranche('', 'x') === null);
    // Mise en service : master avance (le lot déployé + un changement de a.txt qui entre en conflit avec chantier/conflit)
    const avantConflit = gB(['rev-parse', 'chantier/conflit']);
    const avantPropre = gB(['rev-parse', 'chantier/propre']);
    const db6 = openDb(join(dir, 'recalage.db'));
    const p6 = db6.createProject({ name: 'Recalage', niveau: 'edition' });
    const F6 = createFileNext({ db: db6, maxVerts: () => 9 });
    const th6 = {};
    for (const b of ['deploye', 'propre', 'conflit', 'rouge', 'occupe', 'extrait']) { th6[b] = db6.createThread({ project_id: p6.id, title: b }).id; F6.proposerVert({ titre: `Lot ${b}`, branche: `chantier/${b}`, commit: gB(['rev-parse', `chantier/${b}`]), fiche: b === 'conflit' ? '5555555555a1' : null, thread_id: th6[b] }); }
    const refaits = [], testes = [];
    let occupeUneFois = true;
    const rec = createRecalageFile({ fileNext: F6, root: rB, base: () => 'master', aRefaire: (l, raison) => refaits.push({ b: l.branche, fiche: l.fiche, raison }),
      relancerTests: async ({ dir: d, branche }) => { testes.push({ branche, dir: d, fichier: existsSync(join(d, 'a.txt')) }); if (branche === 'chantier/rouge') return { ok: false, resultats: [{ test: 'scripts/test-r.mjs', ok: false }] }; if (branche === 'chantier/occupe' && occupeUneFois) { occupeUneFois = false; return { occupe: true, resultats: [] }; } return { ok: true, resultats: [{ test: 'scripts/test-a.mjs', ok: true }] }; } });
    let passe = null;
    F6.reglerApresService(() => { passe = rec.lancer(); });
    F6.prendre({ thread_id: th6.deploye });
    gB(['merge', '-q', '--no-ff', '-m', 'mise en service', 'chantier/deploye']); writeFileSync(join(rB, 'a.txt'), 'ligne 1 (master)\n'); gB(['commit', '-qam', 'master change a.txt']);
    F6.liberer({ thread_id: th6.deploye, etat: 'en_service' });
    check('B. recalage pas lancé dans la réponse de liberer', !passe);
    await new Promise(r => setImmediate(r));
    check('B. lot libéré « en_service » → recalage lancé', !!passe);
    const res = await passe;
    const etatDe = b => F6.voir({ tous: true }).lots.concat(F6.voir({ tous: true }).finis).find(l => l.branche === `chantier/${b}`);
    const masterB = gB(['rev-parse', 'master']);
    check('B. sans conflit : branche recalée sur master, tests relancés, lot redevenu vert (en_attente, nouveau commit)', etatDe('propre').etat === 'en_attente' && gB(['merge-base', '--is-ancestor', 'master', 'chantier/propre']) === '' && etatDe('propre').commit === gB(['rev-parse', 'chantier/propre']) && etatDe('propre').tests?.[0] === 'scripts/test-a.mjs', JSON.stringify(etatDe('propre')));
    check('B. tests relancés dans un dossier jetable (supprimé ensuite), sur le code recalé', testes.some(t => t.branche === 'chantier/propre' && t.fichier) && !existsSync(testes.find(t => t.branche === 'chantier/propre').dir));
    check('B. chantier extrait et propre : recalé sur place', gB(['merge-base', '--is-ancestor', masterB, 'HEAD'], wt) === '' && etatDe('extrait').etat === 'en_attente' && resolve(testes.find(t => t.branche === 'chantier/extrait').dir) === resolve(wt), JSON.stringify(testes));
    check('B. conflit : rebase annulé (branche intacte), lot sorti de la file, chantier à refaire, fiche d’origine passée à l’appelant', gB(['rev-parse', 'chantier/conflit']) === avantConflit && etatDe('conflit').etat === 'retire' && /conflit au recalage.*a\.txt/.test(etatDe('conflit').note) && refaits.some(x => x.b === 'chantier/conflit' && x.fiche === '5555555555a1' && /a\.txt/.test(x.raison)), JSON.stringify(refaits));
    check('B. tests rouges après recalage : sorti de la file, à refaire', etatDe('rouge').etat === 'retire' && refaits.some(x => x.b === 'chantier/rouge' && /tests rouges/.test(x.raison)));
    check('B. NAS occupé pendant les tests : reste « à revérifier » (pas vert, pas déployable)', etatDe('occupe').etat === 'a_reverifier' && res.some(x => x.lot === etatDe('occupe').id && x.occupe));
    check('B. un lot « à revérifier » ne prend pas la main (tour au suivant prêt)', F6.voir().tour?.lot !== etatDe('occupe').id);
    const res2 = await rec.lancer();
    check('B. passage suivant : le lot à revérifier (déjà recalé) est testé puis redevient vert', etatDe('occupe').etat === 'en_attente' && res2.some(x => x.lot === etatDe('occupe').id && x.etat === 'vert'), JSON.stringify(res2));
    check('B. passage suivant : les lots verts déjà recalés ne bougent pas', res2.filter(x => x.etat === 'a_jour').length === 2);
    check('B. aucun déploiement : verrou libre, rien en cours', !F6.verrou() && !F6.voir().lots.some(l => l.etat === 'en_cours'));
    const wtList = gB(['worktree', 'list', '--porcelain']);
    check('B. dossiers jetables retirés de git worktree', !/jacquard-recalage-/.test(wtList));
    // H7 : référence de sauvegarde avant chaque rebase
    const lotPropre = etatDe('propre');
    check('B. sauvegarde refs/jacquard/avant-recalage/<lot> posée avant le rebase (ancien commit)', (() => { try { return gB(['rev-parse', `refs/jacquard/avant-recalage/${lotPropre.id}`]) === avantPropre; } catch { return false; } })());
    // H6 / H7 : main prise pendant la passe, agent actif, chantier sale (non suivi), fusion conservée
    for (const l of F6.voir().lots) F6.retirer(l.id);
    mk('chantier/fusion', 'f.txt', 'fusion\n');
    gB(['checkout', '-qb', 'sous-fusion', 'chantier/fusion']); writeFileSync(join(rB, 'sf.txt'), 'sous\n'); gB(['add', '-A']); gB(['commit', '-qm', 'sous']);
    gB(['checkout', '-q', 'chantier/fusion']); gB(['merge', '-q', '--no-ff', '-m', 'fusion interne', 'sous-fusion']); gB(['checkout', '-q', 'master']);
    mk('chantier/pris', 'pr.txt', 'pris\n'); mk('chantier/agent', 'ag.txt', 'agent\n'); mk('chantier/sale', 'sa.txt', 'sale\n');
    const wtSale = join(dir, 'chantier-sale'); gB(['worktree', 'add', '-q', wtSale, 'chantier/sale']); writeFileSync(join(wtSale, 'brouillon.txt'), 'travail non ajouté\n');
    writeFileSync(join(rB, 'm.txt'), 'master avance\n'); gB(['add', '-A']); gB(['commit', '-qm', 'master avance']);
    for (const b of ['fusion', 'pris', 'agent', 'sale']) { th6[b] = db6.createThread({ project_id: p6.id, title: b }).id; F6.proposerVert({ titre: `Lot ${b}`, branche: `chantier/${b}`, commit: gB(['rev-parse', `chantier/${b}`]), thread_id: th6[b] }); }
    const avant7 = Object.fromEntries(['pris', 'agent', 'sale'].map(b => [b, gB(['rev-parse', `chantier/${b}`])]));
    let pris = null;
    const rec7 = createRecalageFile({ fileNext: F6, root: rB, base: () => 'master', agentActif: l => l.fil === th6.agent,
      relancerTests: async ({ branche }) => { if (branche === 'chantier/fusion' && !pris) pris = F6.prendre({ thread_id: th6.pris }); return { ok: true, resultats: [{ test: 'scripts/test-a.mjs', ok: true }] }; } });
    const res7 = await rec7.lancer();
    const de7 = b => res7.find(x => x.lot === etatDe(b).id);
    check('H7. rebase --rebase-merges : la fusion interne de la branche est conservée', etatDe('fusion').etat === 'en_attente' && gB(['rev-list', '--merges', 'master..chantier/fusion']).split(/\s+/).filter(Boolean).length === 1, JSON.stringify(res7));
    check('H6. fil qui prend la main pendant la passe : sa branche n’est pas réécrite', pris?.ok && gB(['rev-parse', 'chantier/pris']) === avant7.pris && de7('pris')?.etat === 'occupe' && etatDe('pris').etat === 'en_attente', JSON.stringify({ pris, r: de7('pris') }));
    check('H7. agent en plein tour dans le fil du lot : pas de rebase', gB(['rev-parse', 'chantier/agent']) === avant7.agent && de7('agent')?.etat === 'occupe' && /agent/.test(de7('agent')?.raison), JSON.stringify(de7('agent')));
    check('H7. chantier avec un fichier non suivi : pas de rebase', gB(['rev-parse', 'chantier/sale']) === avant7.sale && de7('sale')?.etat === 'occupe' && existsSync(join(wtSale, 'brouillon.txt')), JSON.stringify(de7('sale')));
    F6.liberer({ thread_id: th6.pris, etat: 'retire' });
    gB(['worktree', 'remove', '--force', wtSale]);
    // Pilote : relancerTests suit le même chemin que verifier (executer injecté ici, lourd.sh sur le NAS)
    const appels = [];
    const P6 = createPiloteEvolution({ db: db6, runner: { emit: () => {}, running: new Map() }, autoAm: { fiches: () => [], suivreFiche: () => ({ ok: true }) }, root: rB, chantiers: {},
      executer: (cmd, args, o) => { appels.push({ args, cwd: o.cwd }); return { code: 0, sortie: 'ok' }; } });
    const rt = await P6.relancerTests({ dir: wt, base: 'master', branche: 'chantier/extrait' });
    check('B. Pilote.relancerTests : tests ciblés + suite du garde lancés dans le dossier recalé', rt.ok && appels.length >= 3 && appels.every(a => a.cwd === wt) && SUITE_GARDE.every(t => appels.some(a => a.args.includes(t))), JSON.stringify(appels));
    gB(['worktree', 'remove', '--force', wt]);
  }
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
