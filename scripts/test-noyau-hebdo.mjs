// Carte « noyau » de la semaine (03/12, point 10, server/pilote-evolution.mjs). Dépôt git, base et « En attente de toi »
// jetables, aucun modèle, aucun réseau. Vérifie :
//   1. un lot qui touche le noyau est vérifié comme les autres (tests ciblés + garde, essai, relecture) puis GARDÉ sur sa
//      branche avec un résumé en français (ce qui change, pourquoi, risque, retour arrière) ; jamais livré sans accord ;
//   2. « assouplit le garde » : détecté par la relecture ET par le diff (règle retirée, ajout permissif), en tête ;
//   3. une seule question groupée par semaine (créneau dimanche 18 h, Paris), dans « En attente de toi » (mécanisme
//      existant), numérotée ; « ok noyau 1, 3 » / Valider ; plus tôt pour un lot bloquant ;
//   4. acceptée → livrée dans next avec l'accord attaché, résumé « ⚠️ NOYAU » + « prêt à fusionner côté hôte » ; le
//      déploiement attend toujours « ok next » ; sans réponse : semaine suivante ; abandon après 3 semaines (fiche notée).
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetoursEvolution } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, assouplitGarde, lireReponseNoyau, creneauHebdo, demandeGroupee, resumeProposition, etatRelecture, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createAccords } from '../server/accord-deploiement.mjs';
import { createAttente } from '../server/attente.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-noyau-hebdo-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const T = s => Date.parse(s);

try {
  // ------------------------------------------------------------------ 1. Fonctions pures
  const diffRegles = 'diff --git a/config/regles.yaml b/config/regles.yaml\n--- a/config/regles.yaml\n+++ b/config/regles.yaml\n@@\n   - refuser: rm\n-  - refuser: curl\n';
  check('assouplitGarde : règle retirée de regles.yaml → oui', assouplitGarde({ diff: diffRegles }).assouplit && /retir/.test(assouplitGarde({ diff: diffRegles }).raisons[0]));
  check('assouplitGarde : ajout permissif dans garde.mjs → oui', assouplitGarde({ diff: 'diff --git a/server/garde.mjs b/server/garde.mjs\n+++ b/server/garde.mjs\n+  if (outil === "Bash") return allow();\n' }).assouplit);
  check('assouplitGarde : commentaire seul → non', !assouplitGarde({ diff: 'diff --git a/server/garde.mjs b/server/garde.mjs\n+++ b/server/garde.mjs\n-// ancien commentaire\n+// nouveau commentaire\n' }).assouplit);
  // Audit du 03/12 : TOUT changement d'un fichier de règles compte, même un ajout pur sans mot-clé ; diff illisible aussi.
  check('assouplitGarde : ajout pur sans mot-clé dans regles-autorisees → oui', assouplitGarde({ diff: 'diff --git a/config/regles-autorisees.yaml b/config/regles-autorisees.yaml\n+++ b/config/regles-autorisees.yaml\n+  - curl\n' }).assouplit);
  check('assouplitGarde : « if (…ssh) return null; » ajouté dans garde.mjs → oui', assouplitGarde({ diff: 'diff --git a/server/garde.mjs b/server/garde.mjs\n+++ b/server/garde.mjs\n+  if (cmd.startsWith(\'ssh\')) return null;\n' }).assouplit);
  check('assouplitGarde : « /* » ajouté (neutralise des règles) → oui', assouplitGarde({ diff: 'diff --git a/server/garde.mjs b/server/garde.mjs\n+++ b/server/garde.mjs\n+/*\n' }).assouplit);
  check('assouplitGarde : protege.yaml modifié (ajout) → oui ; diff illisible (null) → oui', assouplitGarde({ diff: 'diff --git a/config/protege.yaml b/config/protege.yaml\n+++ b/config/protege.yaml\n+  mode: auto\n' }).assouplit && assouplitGarde({ diff: null }).assouplit);
  check('assouplitGarde : fichier hors garde → non', !assouplitGarde({ diff: 'diff --git a/server/promotion.mjs b/server/promotion.mjs\n-  const x = 1;\n+  const x = 2;\n' }).assouplit);
  check('assouplitGarde : relecture « ASSOUPLIT LE GARDE : oui » → oui', assouplitGarde({ relecture: 'RÉSUMÉ : x\nASSOUPLIT LE GARDE : oui — retire un refus\nVERDICT : OK' }).assouplit);
  check('lireReponseNoyau : « ok noyau 1, 3 »', lireReponseNoyau('ok noyau 1, 3', 3).acceptes.join() === '1,3');
  check('lireReponseNoyau : « OK Noyau 1 et 3 » (casse), via la carte (« répondu : … »)', lireReponseNoyau('répondu : OK Noyau 1 et 3', 3).acceptes.join() === '1,3');
  check('lireReponseNoyau : « ok noyau tout » / bouton Valider → toutes', lireReponseNoyau('ok noyau tout', 2).acceptes.join() === '1,2' && lireReponseNoyau('répondu : Oui : l’utilisateur valide (accord donné).', 2).acceptes.join() === '1,2');
  check('lireReponseNoyau : « Ok Noyau 1, 3. » (ponctuation finale) et « ok noyau tout ! »', lireReponseNoyau('répondu : Ok Noyau 1, 3.', 3).acceptes.join() === '1,3' && lireReponseNoyau('ok noyau tout !', 2).acceptes.join() === '1,2');
  // Audit du 03/12 : seule une réponse ENTIÈRE vaut accord.
  for (const t of ['non, pas ok noyau 2', 'oui, mais ne valide pas la 2', 'ok noyau 1, surtout pas la 2', 'pas tout de suite', 'ok noyau 1, 7', 'je ne donne pas mon ok noyau pour le lot 1', 'fait (fermé par Jacquard (fil « ok noyau tout ») : ok noyau tout)'])
    check(`lireReponseNoyau : « ${t} » → aucune`, !lireReponseNoyau(t, 3).acceptes.length);
  check('lireReponseNoyau : bouton Refuser → refus, aucune acceptée', lireReponseNoyau('répondu : Non : l’utilisateur refuse. Ne le fais pas et ne le redemande pas tel quel.', 2).refus && !lireReponseNoyau('répondu : Non : l’utilisateur refuse. Ne le fais pas et ne le redemande pas tel quel.', 2).acceptes.length);
  check('lireReponseNoyau : numéro hors liste, « non », « ok next », « Fait » → aucune', !lireReponseNoyau('ok noyau 7', 3).acceptes.length && !lireReponseNoyau('non', 3).acceptes.length && !lireReponseNoyau('ok next', 3).acceptes.length && !lireReponseNoyau('fait (coché par l’utilisateur)', 3).acceptes.length && !lireReponseNoyau('Non : l’utilisateur refuse.', 2).acceptes.length);
  check('creneauHebdo : dimanche 18 h de Paris (18:30 → 17:00 UTC le même jour)', creneauHebdo(T('2026-12-06T17:30:00Z'), { jour: 'dimanche', heure: 18 }) === T('2026-12-06T17:00:00Z'));
  check('creneauHebdo : dimanche 17:30 Paris → le dimanche d’avant', creneauHebdo(T('2026-12-06T16:30:00Z'), { jour: 'dimanche', heure: 18 }) === T('2026-11-29T17:00:00Z'));
  check('creneauHebdo : heure d’été (juillet, 18 h Paris = 16 h UTC)', creneauHebdo(T('2026-07-05T16:10:00Z'), { jour: 'dimanche', heure: 18 }) === T('2026-07-05T16:00:00Z'));
  { const q = demandeGroupee([{ numero: 1, lot: 4, titre: 'A', resume: '**A**\n- Ce qui change : x\n- Retour arrière : y' }, { numero: 2, lot: 7, titre: 'B', assouplit: true, resume: '⚠️ x\n- Risque : z' }]);
    check('demandeGroupee : numérotée, « assouplit le garde » en tête de la ligne, consigne « ok noyau 1, 3 », ≤ 4000 car.', /^1\. A \(lot 4\)/m.test(q.detail) && /^2\. ⚠️ ASSOUPLIT LE GARDE — B/m.test(q.detail) && /ok noyau 1, 3/.test(q.titre) && /ok noyau 1, 3/.test(q.detail) && q.detail.length <= 4000 && q.complet === true && /Valider = toutes/.test(q.detail)); }
  { const long = '- Ce qui change : ' + 'x'.repeat(1500);
    const props = [1, 2, 3, 4].map(i => ({ numero: i, lot: 10 + i, titre: `P${i}`, assouplit: i === 4, raisons: i === 4 ? ['config/regles.yaml : règles du garde modifiées (1 ligne(s) ajoutée(s), 0 ligne(s) de règle retirée(s)), à lire', 'RAISON-FINALE-INTACTE'] : [], bloquant: i === 2, resume: `**P${i}**\n${long}` }));
    const q = demandeGroupee(props);
    check('demandeGroupee trop longue : ≤ 3 990 car., incomplète, raisons d’assouplissement entières (dernière prop), Valider annoncé sans valeur', q.detail.length <= 3990 && q.complet === false && q.detail.includes('RAISON-FINALE-INTACTE') && /^4\. ⚠️ ASSOUPLIT LE GARDE — P4/m.test(q.detail) && /INCOMPLÈTE/.test(q.detail) && !/Valider = toutes/.test(q.detail) && /\[BLOQUANT\] P2/.test(q.detail)); }
  check('etatRelecture : verdict OK / indisponible / sautée — jamais « OK » sans verdict', etatRelecture({ statut: 'fini', verdict: 'ok' }) === "relecture de l'Auditeur OK" && /INDISPONIBLE/.test(etatRelecture({ statut: 'indisponible', erreur: 'x' })) && /NON faite/.test(etatRelecture({ saute: true })) && /NON relu/.test(etatRelecture(null)));
  check('resumeProposition : audit indisponible → « relecture INDISPONIBLE », pas « relecture … OK »', /relecture INDISPONIBLE/.test(resumeProposition({ lot: { id: 1 }, audit: { statut: 'indisponible' } })) && !/relecture[^.]*OK/.test(resumeProposition({ lot: { id: 1 }, audit: { statut: 'indisponible' } })));
  { const r = resumeProposition({ lot: { id: 3, fiche: 'f', titre: 't' }, fiche: { titre: 'Refus trop strict', constat: 'hostname refusé' }, noyau: ['server/garde.mjs'], fichiers: ['server/garde.mjs'], commits: ['abc garde : hostname permis'], tests: ['test-garde-v2.mjs'], essai: { ok: true }, assouplit: true, raisons: ['server/garde.mjs : ajout permissif'] });
    check('resumeProposition : assouplit en TÊTE, puis ce qui change, pourquoi, risque, retour arrière', r.startsWith('⚠️ **ASSOUPLIT LE GARDE**') && /Ce qui change/.test(r) && /Pourquoi : hostname refusé/.test(r) && /Risque : touche le noyau \(server\/garde\.mjs\)/.test(r) && /Retour arrière/.test(r)); }

  // ------------------------------------------------------------------ Mise en place (dépôt, base, attente réelle)
  for (const d of ['server', 'scripts', 'config', 'web']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'garde.mjs'), '// garde\nexport const refus = ["rm"];\n');
  writeFileSync(join(root, 'config', 'regles.yaml'), 'regles:\n  - refuser: rm\n  - refuser: curl\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n  - '^config/(protege|regles)\\.yaml$'\n");
  for (const t of ['garde', ...SUITE_GARDE.map(x => x.replace(/^scripts\/test-|\.mjs$/g, ''))]) writeFileSync(join(root, 'scripts', `test-${t}.mjs`), '// test\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const bus = new EventEmitter();
  const runner = { bus, emit: ev => bus.emit('ev', { at: new Date().toISOString(), ...ev }), runTask: () => {}, chantiers, running: new Set(), enqueue() {}, runTurn: async () => {}, logActivity() {} };
  // Table « demandes » telle que server/index.mjs la crée (file commune des accords et d'« En attente de toi »).
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
    cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER DEFAULT 1, par_appareil TEXT)`);
  const attente = createAttente({ db, runner });
  const competences = createCompetences({ root, dataDir: join(dir, 'data'), db });
  const evoDir = join(dir, 'next-donnees', 'evolution');
  const autoAm = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => evoDir });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc') }).brancher();
  const fiche = id => JSON.parse(readFileSync(join(evoDir, `${id}.json`), 'utf8'));
  const fA = retours.signaler({ source: 'agent', titre: 'Le garde refuse hostname sans raison', gravite: 'genant', project_id: proj.id }).fiche;
  const fB = retours.signaler({ source: 'agent', titre: 'La règle curl bloque un outil interne', gravite: 'genant', project_id: proj.id }).fiche;
  let maintenant = T('2026-12-07T10:00:00Z'); // lundi 11 h, Paris
  const nh = {}; // evolution.noyau_hebdo (modifiable par le test)
  const executes = [], auditTasks = [];
  const P = createPiloteEvolution({ db, runner, autoAm, retours, attente, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => join(dir, 'banc'),
    reglages: () => ({ plafond_jour: 20, par_passage: 3, par_passage_nuit: 3, simultanes: 4, simultanes_max: 4, max_echecs: 2, noyau_hebdo: nh, preuve_avant_correctif: false }) /* preuve testée à part (test-lot-base-preuve) */, maintenant: () => maintenant,
    executer: (cmd, args, o = {}) => { if (!o.base) executes.push(args.at(-1)); return { code: 0, sortie: 'ok' }; },
    essaiDemarrage: async () => ({ ok: true, sante: true, secondes: 1 }),
    lancerAudit: async o => { const th = db.createThread({ project_id: 'jacquard-next', title: 'Auditeur', kind: 'fil' }); const t = db.createTask({ project_id: 'jacquard-next', thread_id: th.id, titre: 'Relecture', consigne: o.consigne_en_plus, role: 'analyste' }); const rapport = join(dir, `audit-${t.id}.md`); auditTasks.push({ t, rapport, o }); return { ok: true, task_id: t.id, rapport }; } });
  const demandes = () => db.raw.prepare(`SELECT * FROM demandes ORDER BY id`).all();
  const masterAvant = g(['rev-parse', 'master']);

  // ------------------------------------------------------------------ 2. Lots noyau : vérifiés, gardés, résumés
  const p = P.passage({ origine: 'test' });
  const [lA, lB] = [p.lances.find(x => x.fiche === fA), p.lances.find(x => x.fiche === fB)];
  check('Deux chantiers lancés ; consigne : corriger le noyau dans le chantier, jamais livré sans accord', !!lA && !!lB && /carte de la semaine/.test(db.getTask(lA.task_id).consigne) && /ASSOUPLIT LE GARDE/.test(db.getTask(lA.task_id).consigne));
  const dA = chantiers.dirDe(lA.thread_id), dB = chantiers.dirDe(lB.thread_id);
  writeFileSync(join(dA, 'server', 'garde.mjs'), '// garde (hostname : lecture seule, refus expliqué)\nexport const refus = ["rm"];\nexport const raison = "lecture";\n'); g(['add', '-A'], dA); g(['commit', '-qm', 'garde : raison du refus de hostname'], dA);
  writeFileSync(join(dB, 'config', 'regles.yaml'), 'regles:\n  - refuser: rm\n'); g(['add', '-A'], dB); g(['commit', '-qm', 'regles : curl permis'], dB);
  const next0 = g(['rev-parse', 'next']);
  for (const l of [lA, lB]) { db.updateTask(l.task_id, { etat: 'fait' }); await P.surTache(db.getTask(l.task_id)); }
  await sleep(50);
  check('Noyau : vérifié comme les autres (tests ciblés + suite du garde lancés, puis relecture)', SUITE_GARDE.every(t => executes.includes(t)) && P.lot(lA.lot).etat === 'relecture' && P.lot(lB.lot).etat === 'relecture' && auditTasks.length === 2);
  check('Relecture d’un lot noyau : RÉSUMÉ et « ASSOUPLIT LE GARDE : oui|non » demandés', auditTasks.every(a => /ASSOUPLIT LE GARDE : oui\|non/.test(a.o.consigne_en_plus) && /RÉSUMÉ :/.test(a.o.consigne_en_plus)));
  const rapport = (l, txt) => { const a = auditTasks.find(x => x.o.origine === `pilote-evolution:lot-${l.lot}`); writeFileSync(a.rapport, txt); db.updateTask(a.t.id, { etat: 'fait' }); return a; };
  const aA = rapport(lA, '# Relecture\nRÉSUMÉ : le garde explique pourquoi hostname est refusé.\nASSOUPLIT LE GARDE : non — seulement un message\nVERDICT : OK\n');
  const aB = rapport(lB, '# Relecture\nRÉSUMÉ : retire le refus de curl.\nASSOUPLIT LE GARDE : non\nVERDICT : OK\n'); // la relecture se trompe : le diff le rattrape
  await P.surTache(db.getTask(aA.t.id)); await P.surTache(db.getTask(aB.t.id)); await sleep(80);
  const LA = P.lot(lA.lot), LB = P.lot(lB.lot), nA = JSON.parse(LA.noyau), nB = JSON.parse(LB.noyau);
  check('Relecture OK → « noyau_pret », gardé sur sa branche : RIEN dans next', LA.etat === 'noyau_pret' && LB.etat === 'noyau_pret' && g(['rev-parse', 'next']) === next0);
  check('Commit figé à la préparation (pointe de la branche) ; résumé : « relecture de l’Auditeur OK » (verdict réel)', nA.commit === g(['rev-parse', LA.branche]) && /relecture de l'Auditeur OK/.test(nA.resume));
  check('Résumé en français : ce qui change, pourquoi, risque, retour arrière (+ résumé de l’Auditeur)', /Ce qui change/.test(nA.resume) && /Pourquoi/.test(nA.resume) && /Risque : touche le noyau \(server\/garde\.mjs\)/.test(nA.resume) && /Retour arrière/.test(nA.resume) && /Selon l'Auditeur : le garde explique/.test(nA.resume));
  check('Garde touché : A signalé « à lire » (tout changement compte) ; B détecté par le diff malgré la relecture, marqué EN TÊTE', nA.assouplit && nA.raisons.some(r => /garde\.mjs : règles du garde modifiées/.test(r)) && nB.assouplit && nB.resume.startsWith('⚠️ **ASSOUPLIT LE GARDE**') && nB.raisons.some(r => /regles\.yaml/.test(r)));
  check('Fiches : « en cours », annotées « noyau_pret », pas « à voir »', fiche(fA).statut === 'en_cours' && fiche(fA).pilote?.etat === 'noyau_pret' && !fiche(fA).pilote?.a_voir);

  // ------------------------------------------------------------------ 3. Carte de la semaine
  let r = await P.noyauHebdo();
  check('Lundi (première fois) : pas de carte, on attend le créneau de dimanche 18 h', r.rien && demandes().length === 0);
  maintenant = T('2026-12-12T12:00:00Z'); r = await P.noyauHebdo();
  check('Samedi : toujours rien', r.rien && demandes().length === 0);
  maintenant = T('2026-12-13T17:05:00Z'); r = await P.noyauHebdo(); // dimanche 18:05 Paris
  const q1 = demandes().at(-1);
  check('Dimanche 18 h : UNE question groupée dans « En attente de toi » (type question, ouverte)', !!r.depose && demandes().length === 1 && q1.type === 'question' && q1.statut === 'ouverte' && JSON.parse(q1.detail).attente === 1 && /ok noyau/.test(q1.titre));
  const det1 = JSON.parse(q1.detail).detail;
  const numB = lB.lot < lA.lot ? 1 : 2, numA = 3 - numB; // numérotés dans l’ordre des lots
  check('Numérotée dans l’ordre des lots, B marqué « ASSOUPLIT LE GARDE »', new RegExp(`^${numA}\. [^\n]*\(lot ${lA.lot}\)`, 'm').test(det1) && new RegExp(`^${numB}\. ⚠️ ASSOUPLIT LE GARDE[^\n]*\(lot ${lB.lot}\)`, 'm').test(det1));
  const filMs = P.etat().fil_mise_en_service;
  check('Résumés complets postés dans « Évolution — mises en service »', db.listMessages(filMs).some(m => /Carte noyau de la semaine/.test(m.content) && /Retour arrière/.test(m.content)));
  check('Pas de seconde carte tant que la première est ouverte', (await P.noyauHebdo()).attend === q1.id && demandes().length === 1);
  check('Sans accord : rien dans next, rien en service', g(['rev-parse', 'next']) === next0 && g(['rev-parse', 'master']) === masterAvant);

  // ------------------------------------------------------------------ 4. Réponse « ok noyau <numéro de B> »
  attente.repondre(q1.id, `ok noyau ${numB}`);
  r = await P.noyauHebdo(); await sleep(50);
  const LB2 = P.lot(lB.lot), nB2 = JSON.parse(LB2.noyau);
  check('« ok noyau <n> » : la proposition B seule est acceptée et livrée dans next, accord attaché (Q, réponse)', r.traite?.acceptes?.join() === String(lB.lot) && LB2.etat === 'livre' && nB2.accord?.demande === q1.id && new RegExp(`ok noyau ${numB}`).test(nB2.accord.reponse) && g(['rev-parse', 'next']) !== next0 && !readFileSync(join(root, 'data', 'jacquard-next', 'config', 'regles.yaml'), 'utf8').includes('curl'));
  check('A reste pour la semaine suivante (1 semaine sans accord)', P.lot(lA.lot).etat === 'noyau_pret' && JSON.parse(P.lot(lA.lot).noyau).semaines === 1);
  const msgs = db.listMessages(filMs).map(m => m.content).join('\n');
  check('Chemin habituel du noyau : résumé « ⚠️ NOYAU » + « ok next », et « prêt à fusionner côté hôte »', /NOYAU touché/.test(msgs) && /ok next/.test(msgs) && /Prêt à fusionner côté hôte/.test(msgs) && P.etat().noyau.dans_next?.lots?.includes(lB.lot));
  check('Rien en service sans « ok next » écrit par l’utilisateur (deployer_next refusé), master inchangé', g(['rev-parse', 'master']) === masterAvant && !createAccords({ dir: join(dir, 'deploiements'), nextHead: () => g(['rev-parse', 'next']) }).verifierPourDeployer(filMs, { from: 'jacquard-next' }).ok);
  check('Le Pilote n’a toujours aucun moyen de déployer lui-même', !Object.keys(P).some(k => /deploy|appliquer|promo/i.test(k)));

  // ------------------------------------------------------------------ 5. Sans réponse : reportée, abandon après 3 semaines
  maintenant = T('2026-12-20T17:05:00Z'); await P.noyauHebdo();
  const q2 = demandes().at(-1);
  check('Semaine 2 : nouvelle carte avec la seule proposition restante (numéro 1, « depuis 2 semaine(s) »)', q2.id !== q1.id && q2.statut === 'ouverte' && /^1\. [^\n]*proposée depuis 2 semaine/m.test(JSON.parse(q2.detail).detail) && !/^2\./m.test(JSON.parse(q2.detail).detail));
  maintenant = T('2026-12-27T17:05:00Z'); await P.noyauHebdo();
  const q3 = demandes().at(-1);
  check('Semaine 3 : la carte sans réponse est fermée (« sans réponse cette semaine ») et remplacée', db.raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(q2.id).statut === 'ecartee' && q3.id !== q2.id && JSON.parse(P.lot(lA.lot).noyau).semaines === 2);
  maintenant = T('2027-01-03T17:05:00Z'); r = await P.noyauHebdo();
  check('Après 3 semaines sans accord : abandonnée, fiche notée « à voir », plus de carte', P.lot(lA.lot).etat === 'noyau_abandonne' && fiche(fA).pilote?.a_voir === true && fiche(fA).pilote?.etat === 'noyau_abandonne' && fiche(fA).statut === 'nouveau' && demandes().filter(d => d.statut === 'ouverte').length === 0 && P.propositionsPretes().length === 0);
  check('Jamais livré sans accord : A n’est pas dans next', !readFileSync(join(root, 'data', 'jacquard-next', 'server', 'garde.mjs'), 'utf8').includes('raison'));

  // ------------------------------------------------------------------ 6. Lot bloquant : carte avancée
  const fC = retours.signaler({ source: 'agent', titre: 'Le garde bloque toute écriture dans le projet', gravite: 'bloquant', project_id: proj.id }).fiche;
  maintenant = T('2027-01-05T09:00:00Z'); // mardi
  const lC = P.passage({ origine: 'test' }).lances.find(x => x.fiche === fC);
  const dC = chantiers.dirDe(lC.thread_id);
  writeFileSync(join(dC, 'server', 'garde.mjs'), '// garde\nexport const refus = ["rm"];\nexport const projet = "ecriture-ok";\n'); g(['add', '-A'], dC); g(['commit', '-qm', 'garde : écriture du projet'], dC);
  db.updateTask(lC.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lC.task_id)); await sleep(30);
  const aC = rapport(lC, 'ASSOUPLIT LE GARDE : oui — autorise l’écriture\nVERDICT : OK\n'); await P.surTache(db.getTask(aC.t.id)); await sleep(50);
  const avant = demandes().length;
  r = await P.noyauHebdo();
  check('Lot noyau « bloquant » prêt un mardi : carte déposée tout de suite (sans attendre dimanche)', !!r.depose && demandes().length === avant + 1 && JSON.parse(P.lot(lC.lot).noyau).assouplit === true);
  attente.repondre(demandes().at(-1).id, 'Non, pas cette fois');
  r = await P.noyauHebdo();
  check('Réponse sans « ok noyau » : rien accepté, rien livré, reportée', !r.traite.acceptes.length && P.lot(lC.lot).etat === 'noyau_pret' && JSON.parse(P.lot(lC.lot).noyau).semaines === 1 && !readFileSync(join(root, 'data', 'jacquard-next', 'server', 'garde.mjs'), 'utf8').includes('ecriture-ok'));
  check('État du Pilote : compteur des propositions noyau', P.etat().noyau.pretes === 1 && P.etat().noyau.reglage.jour === 'dimanche');
  // ------------------------------------------------------------------ 7. Audit du 03/12 : ce qui vaut (ou non) accord
  nh.abandon_semaines = 99; // pas d'abandon pendant ces cas
  const garde = () => readFileSync(join(root, 'data', 'jacquard-next', 'server', 'garde.mjs'), 'utf8');
  const regles = () => readFileSync(join(root, 'data', 'jacquard-next', 'config', 'regles.yaml'), 'utf8');
  const enCarte = () => { const d = demandes().at(-1); return { d, det: JSON.parse(d.detail).detail }; };
  const numDe = (det, lotId) => Number((det.match(new RegExp(`^(\\d+)\\. [^\\n]*\\(lot ${lotId}[,)]`, 'm')) || [])[1]);
  async function lotNoyau(titre, gravite, fichier, contenu, rap = 'ASSOUPLIT LE GARDE : non\nVERDICT : OK\n') {
    const f = retours.signaler({ source: 'agent', titre, gravite, project_id: proj.id }).fiche;
    const x = P.passage({ origine: 'test' }).lances.find(y => y.fiche === f);
    const dx = chantiers.dirDe(x.thread_id);
    writeFileSync(join(dx, fichier), contenu); g(['add', '-A'], dx); g(['commit', '-qm', titre], dx);
    db.updateTask(x.task_id, { etat: 'fait' }); await P.surTache(db.getTask(x.task_id)); await sleep(30);
    const a = rapport(x, rap); await P.surTache(db.getTask(a.t.id)); await sleep(50);
    return { ...x, dir: dx, fiche: f };
  }
  maintenant = T('2027-01-06T09:00:00Z');
  const forcer = () => { maintenant += 60e3; return P.noyauHebdo({ forcer: true }); }; // une carte par minute (clé de dépôt)
  const lD = await lotNoyau('La liste des règles refuse ssh pour le NAS', 'genant', join('config', 'regles.yaml'), 'regles:\n  - refuser: rm\n  - refuser: curl\n  - permettre: ssh-nas\n');
  check('Ajout pur dans regles.yaml (sans retrait) : prêt et signalé « à lire »', P.lot(lD.lot).etat === 'noyau_pret' && JSON.parse(P.lot(lD.lot).noyau).assouplit === true);

  // 1. Un agent ferme la carte (fait_pour_utilisateur) avec « ok noyau tout » dans sa raison et son fil : pas une réponse.
  let rr = await forcer(); let c = enCarte();
  check('Carte forcée : C et D proposés', !!rr.depose && numDe(c.det, lC.lot) >= 1 && numDe(c.det, lD.lot) >= 1);
  const thAgent = db.createThread({ project_id: proj.id, title: 'ok noyau tout', kind: 'fil' });
  const fa = attente.fermerParAgent(c.d.id, { th: thAgent.id, etat: 'fait', raison: 'ok noyau tout, vérifié par moi', qui: 'ok noyau tout' });
  rr = await P.noyauHebdo();
  check('Fermée par un agent (« fait (fermé par Jacquard (fil « ok noyau tout »)…) ») : rien accepté, rien livré, reportée', fa.ok && /ok noyau tout/.test(db.raw.prepare(`SELECT reponse FROM demandes WHERE id = ?`).get(c.d.id).reponse) && !rr.traite.acceptes.length && rr.traite.reportes.length === 2 && P.lot(lC.lot).etat === 'noyau_pret' && P.lot(lD.lot).etat === 'noyau_pret' && !garde().includes('ecriture-ok') && !regles().includes('ssh-nas'));
  rr = await forcer(); c = enCarte();
  attente.cocher(c.d.id, { par: 'main' }); rr = await P.noyauHebdo();
  check('« Fait » coché (pas une réponse écrite) : rien accepté', !rr.traite.acceptes.length && P.lot(lD.lot).etat === 'noyau_pret');

  // 2. Réponses partielles ou négatives contenant « ok noyau » : aucune.
  rr = await forcer(); c = enCarte();
  attente.repondre(c.d.id, `non, pas ok noyau ${numDe(c.det, lD.lot)}`); rr = await P.noyauHebdo();
  check('« non, pas ok noyau <n> » : rien accepté, rien livré', !rr.traite.acceptes.length && P.lot(lD.lot).etat === 'noyau_pret' && !regles().includes('ssh-nas'));

  // 5e. Carte ouverte + lot bloquant prêt ensuite : la carte est remplacée tout de suite, sans compter de semaine.
  rr = await forcer(); c = enCarte();
  const semD = JSON.parse(P.lot(lD.lot).noyau).semaines;
  const lE = await lotNoyau('Le garde bloque toute lecture du dossier projets', 'bloquant', join('server', 'garde.mjs'), '// garde\nexport const refus = ["rm"];\nexport const lecture = "projets-ok";\n');
  maintenant += 60e3; rr = await P.noyauHebdo(); const c2 = enCarte();
  check('Lot bloquant prêt pendant une carte ouverte : carte fermée et remplacée (C, D, E), semaines inchangées', !!rr.depose && db.raw.prepare(`SELECT statut FROM demandes WHERE id = ?`).get(c.d.id).statut === 'ecartee' && c2.d.id !== c.d.id && numDe(c2.det, lE.lot) >= 1 && numDe(c2.det, lD.lot) >= 1 && /\[BLOQUANT\]/.test(c2.det) && JSON.parse(P.lot(lD.lot).noyau).semaines === semD);

  // 3. Commit figé : D accepté, mais sa branche a bougé depuis la carte → pas livré, revérifié, revient à la carte suivante.
  const commitCarte = JSON.parse(P.lot(lD.lot).noyau).commit;
  writeFileSync(join(lD.dir, 'config', 'regles.yaml'), 'regles:\n  - refuser: rm\n  - permettre: ssh-nas\n'); g(['add', '-A'], lD.dir); g(['commit', '-qm', 'en plus : curl permis'], lD.dir);
  check('chantiers.livrer avec un commit qui n’est plus la pointe : refusé (bouge), next intact', (await chantiers.livrer(lD.thread_id, { commit: commitCarte })).bouge === true && !regles().includes('ssh-nas'));
  attente.repondre(c2.d.id, `ok noyau ${numDe(c2.det, lD.lot)}`); rr = await P.noyauHebdo(); await sleep(50);
  const nD = JSON.parse(P.lot(lD.lot).noyau);
  check('Accord sur un commit périmé : D NON livré (next intact), accord retiré (accord_perime), revérifié (relecture)', !rr.traite.acceptes.length && rr.traite.non_livres.includes(lD.lot) && !regles().includes('ssh-nas') && !nD.accord && nD.accord_perime?.commit === commitCarte && P.lot(lD.lot).etat === 'relecture');
  const aD2 = auditTasks.filter(x => x.o.origine === `pilote-evolution:lot-${lD.lot}`).at(-1); writeFileSync(aD2.rapport, 'ASSOUPLIT LE GARDE : oui — curl\nVERDICT : OK\n'); db.updateTask(aD2.t.id, { etat: 'fait' }); await P.surTache(db.getTask(aD2.t.id)); await sleep(50);
  const nD2 = JSON.parse(P.lot(lD.lot).noyau);
  check('Après revérification : D de nouveau prêt, sur le NOUVEAU commit, pour la carte suivante', P.lot(lD.lot).etat === 'noyau_pret' && nD2.commit === g(['rev-parse', P.lot(lD.lot).branche]) && nD2.commit !== commitCarte && !nD2.propose);

  // 5d. E accepté (réponse entière) → livré ; un second livrer() ne change rien (jamais « vide »).
  rr = await forcer(); c = enCarte();
  attente.repondre(c.d.id, `Ok Noyau ${numDe(c.det, lE.lot)}.`); rr = await P.noyauHebdo(); await sleep(50);
  check('« Ok Noyau <n>. » : E livré dans next (commit accepté = pointe), accord attaché', rr.traite.acceptes.join() === String(lE.lot) && P.lot(lE.lot).etat === 'livre' && garde().includes('projets-ok') && JSON.parse(P.lot(lE.lot).noyau).accord?.commit === JSON.parse(P.lot(lE.lot).noyau).commit);
  const nextE = g(['rev-parse', 'next']);
  check('livrer() idempotent : un lot « livre » rappelé reste « livre » (jamais « vide »), next inchangé', (await P.livrer(P.lot(lE.lot))) === null && P.lot(lE.lot).etat === 'livre' && g(['rev-parse', 'next']) === nextE);

  // 5a. Carte incomplète (texte tronqué) : Valider ne vaut pas accord ; seuls des numéros.
  rr = await forcer(); c = enCarte();
  db.raw.prepare(`UPDATE evolution_etat SET v = json_set(v, '$.complet', json('false')) WHERE k = 'noyau_demande'`).run();
  attente.trancher(c.d.id, true); rr = await P.noyauHebdo();
  check('Carte incomplète + Valider : rien accepté (numéros requis), rien livré', !rr.traite.acceptes.length && rr.traite.incomplete === true && P.lot(lC.lot).etat === 'noyau_pret' && !garde().includes('ecriture-ok'));

  // 5c. Refuser : refus noté, plus jamais reproposé tel quel.
  rr = await forcer(); c = enCarte();
  attente.trancher(c.d.id, false); rr = await P.noyauHebdo();
  check('Refuser : C et D « noyau_refuse », fiches « à voir », plus proposés', rr.traite.refuses.length === 2 && P.lot(lC.lot).etat === 'noyau_refuse' && P.lot(lD.lot).etat === 'noyau_refuse' && fiche(fC).pilote?.etat === 'noyau_refuse' && fiche(fC).pilote?.a_voir === true && P.propositionsPretes().length === 0 && (await forcer()).rien === true);
  check('Après tout cela : C et D jamais dans next', !garde().includes('ecriture-ok') && !regles().includes('ssh-nas'));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
