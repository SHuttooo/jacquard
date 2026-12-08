// Jacquard Évolution autonome (30/11) : boîte « Retours → Évolution » (server/retours-evolution.mjs) et Pilote Évolution
// (server/pilote-evolution.mjs). Dépôt git et base jetables, aucun modèle, aucun réseau.
//   1. chaque source alimente la boîte (garde, erreur, 👎, critique, rétrospective, banc, bouton, agent) ; dédoublonnage ;
//      tri gravité puis fréquence ; statuts ; outil signaler_a_evolution proposé seulement si le garde le connaît ;
//   2. aucune fuite d'un projet sensible ou d'un fil incognito (résumé neutre, ni texte, ni lien, ni projet) ;
//   3. la routine choisit (bloquant d'abord) et lance un chantier par fiche ; plafond par jour ; interrupteur ;
//   4. tests ciblés selon les fichiers touchés + suite du garde ; refus net si le noyau est touché ; test rouge → pas livré ;
//      fiche qui échoue deux fois → « à voir avec l’utilisateur » ; interface touchée → banc demandé ;
//   5. lot vert (relecture « VERDICT : OK ») → livré dans next, fiche « fait » ; résumé de mise en service → « ok next » :
//      jamais déployé sans l'accord écrit de l’utilisateur (aujourd'hui).
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createFeedbackErreurs } from '../server/feedback-erreurs.mjs';
import { createRetoursEvolution, typeDeSource, trierRetours, titreNeutre } from '../server/retours-evolution.mjs';
import { createPiloteEvolution, choisirFiches, testsCibles, verdictRelecture, resumeMiseEnService, scenariosBanc, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { createChantiers, ENV_GIT_AGENT } from '../server/chantiers.mjs';
import { createAccords } from '../server/accord-deploiement.mjs';
import { lotNonVert } from '../server/mise-en-service-auto.mjs';
import { outilsEvolution, gardeConnait } from '../server/mcp-evolution.mjs';
import { nettoyerEnvAgent } from './lib-env-test.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'jacquard-evo-'));
const root = join(dir, 'depot');
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

try {
  // ------------------------------------------------------------------ Mise en place
  mkdirSync(join(root, 'server'), { recursive: true }); mkdirSync(join(root, 'scripts'), { recursive: true }); mkdirSync(join(root, 'config'), { recursive: true }); mkdirSync(join(root, 'web'), { recursive: true });
  writeFileSync(join(root, '.gitignore'), 'data/\nnode_modules\n');
  writeFileSync(join(root, 'server', 'outil.mjs'), 'export const v = 1;\n');
  writeFileSync(join(root, 'server', 'garde.mjs'), '// garde\n');
  writeFileSync(join(root, 'web', 'page.js'), 'export const p = 1;\n');
  writeFileSync(join(root, 'config', 'protege.yaml'), "noyau:\n  - '^server/garde\\.mjs$'\n");
  for (const t of ['outil', 'autre', ...SUITE_GARDE.map(x => x.replace(/^scripts\/test-|\.mjs$/g, ''))]) writeFileSync(join(root, 'scripts', `test-${t}.mjs`), t === 'autre' ? "import '../server/outil.mjs';\n" : '// test\n');
  g(['init', '-q', '-b', 'master']); g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const chantiers = createChantiers({ root });

  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const sens = db.createProject({ name: 'Santé', niveau: 'edition', sensible: 1 });
  const enfantSens = db.createProject({ name: 'Sous-dossier médical', niveau: 'edition', parent_id: sens.id });
  const fil = db.createThread({ project_id: proj.id, title: 'Fil de travail' });
  const filS = db.createThread({ project_id: sens.id, title: 'Rendez-vous cardiologue' });
  const filInco = db.createThread({ project_id: proj.id, title: 'Incognito', incognito: 1 });
  const bus = new EventEmitter();
  const lancees = [];
  const runner = { bus, emit: ev => bus.emit('ev', { at: new Date().toISOString(), ...ev }), runTask: id => { lancees.push(id); }, chantiers };
  const competences = createCompetences({ root, dataDir: join(dir, 'data'), db });
  const evoDir = join(dir, 'next-donnees', 'evolution');
  const bancDir = join(dir, 'banc-nuit');
  const autoAm = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => evoDir });
  const retours = createRetoursEvolution({ db, autoAm, runner, dossierEvolution: () => evoDir, dossierBanc: () => bancDir }).brancher();
  const fb = createFeedbackErreurs({ db, autoAm, runner: null, dossierEvolution: () => evoDir, reglages: () => ({ fiches_par_heure: 50 }) });
  const fiche = id => JSON.parse(readFileSync(join(evoDir, `${id}.json`), 'utf8'));
  const tout = () => readdirSync(evoDir).filter(f => /\.(json|md)$/.test(f)).map(f => readFileSync(join(evoDir, f), 'utf8')).join('\n');

  // ------------------------------------------------------------------ 1. Sources
  check('typeDeSource : signal feedback refus → garde, erreur → erreur, origine retrospective', typeDeSource({ signal: 'feedback:refus:x' }) === 'garde' && typeDeSource({ signal: 'feedback:erreur:y' }) === 'erreur' && typeDeSource({ origine: 'retrospective' }) === 'retrospective');
  const rG = fb.noter({ type: 'refus', categorie: 'trop_strict', motif: 'Bash|hostname|lecture', titre: 'Garde : commande anodine refusée (Bash hostname)', outil: 'Bash', projet: proj.id, fil: fil.id, commande: 'hostname' });
  check('Refus du garde (feedback-erreurs) → fiche de la boîte, source « garde », lien vers le fil', rG?.fiche && fiche(rG.fiche).sources?.garde?.n >= 1 && fiche(rG.fiche).sources.garde.liens.some(l => l.fil === fil.id));
  const rE = fb.noter({ type: 'erreur', categorie: 'outil_jacquard', motif: 'lire_fil|introuvable', titre: "L'outil lire_fil échoue : fil introuvable", outil: 'lire_fil', projet: proj.id, fil: fil.id, message: 'fil introuvable' });
  check('Erreur d’outil → source « erreur »', rE?.fiche && !!fiche(rE.fiche).sources?.erreur);
  const mSkill = db.addMessage({ thread_id: fil.id, role: 'evenement', author: 'jacquard', content: '📚 Skill utilisé', meta: { skill_retour: [{ nom: 'compte-rendu', usage: 1 }] } });
  check('👍 : pas un retour', retours.depuisVote({ message_id: mSkill.id, nom: 'compte-rendu', vote: 1 }) === null);
  const rV = retours.depuisVote({ message_id: mSkill.id, nom: 'compte-rendu', vote: -1 });
  check('👎 sur un skill → retour « vote » (idée), lien vers le message', rV.ok && fiche(rV.fiche).gravite === 'idee' && fiche(rV.fiche).sources.vote.liens.some(l => l.message === mSkill.id));
  const rV2 = retours.depuisVote({ nom: 'compte-rendu', vote: -1 });
  check('Dédoublonnage : deuxième 👎 sur le même skill = même fiche, compteur 2', rV2.fiche === rV.fiche && rV2.deja && fiche(rV.fiche).occurrences === 2);
  const mCrit = db.addMessage({ thread_id: fil.id, role: 'user', author: 'proprio', content: "non, ce n'est pas ce que je t'ai demandé" });
  runner.emit({ type: 'message', thread_id: fil.id, message: mCrit });
  const fCrit = autoAm.fiches().find(f => f.sources?.critique);
  check('Critique de l’utilisateur (bus) → retour « critique », une fiche par projet', !!fCrit && /Projet essai/.test(fCrit.titre));
  const rR = autoAm.evolution({ titre: 'Le fil relit trois fois le même fichier avant de répondre', constat: 'gaspillage', gravite: 'genant', project_id: proj.id, thread_id: fil.id, origine: 'retrospective' });
  check('Rétrospective (autoAm.evolution, origine retrospective) → source « retrospective »', rR.ok && rR.source === 'retrospective' && !!fiche(rR.fiche).sources.retrospective);
  mkdirSync(join(bancDir, 'dernier', 'sortie'), { recursive: true });
  writeFileSync(join(bancDir, 'dernier', 'sortie', 'rapport.json'), JSON.stringify({ debut: new Date().toISOString(), fin: new Date().toISOString(), scenarios: [
    { id: 'bonjour', titre: 'Bonjour', ok: true, criteres: [{ nom: 'Réponse', ok: true }] },
    { id: 'mails', titre: 'Mails non répondus', ok: false, criteres: [{ nom: 'Cite les mails sans réponse', ok: false, detail: 'Claire Martin entretien de stage confidentiel' }] }] }));
  check('Banc : un échec → une fiche (une seule fois par rapport)', retours.lireBanc() === 1 && retours.lireBanc() === 0);
  const fBanc = autoAm.fiches().find(f => f.sources?.banc);
  check('Banc : titre = scénario + critère, jamais le détail (données copiées)', !!fBanc && /Mails non répondus/.test(fBanc.titre) && !/Claire|confidentiel/.test(tout()));
  const mRep = db.addMessage({ thread_id: fil.id, role: 'assistant', author: 'jacquard', content: 'Voici le planning, mais j’ai oublié la moitié des tâches.' });
  const rB = retours.depuisInterface({ message_id: mRep.id, commentaire: 'Il oublie la moitié des tâches du planning. Encore.', gravite: 'bloquant' });
  check('Bouton « Envoyer à Évolution » (message + commentaire) → source « bouton », gravité, lien vers le message', rB.ok && fiche(rB.fiche).gravite === 'bloquant' && fiche(rB.fiche).sources.bouton.liens.some(l => l.message === mRep.id) && /oublie la moitié/.test(fiche(rB.fiche).titre));
  const rB2 = retours.depuisInterface({ message_id: mRep.id, commentaire: 'Il oublie la moitié des tâches du planning. Encore.' });
  check('Dédoublonnage : même message renvoyé = même fiche, compteur augmenté', rB2.fiche === rB.fiche && rB2.deja);
  const rF = retours.depuisInterface({ thread_id: fil.id });
  check('Bouton sur un FIL (sans commentaire) → fiche', rF.ok && !!fiche(rF.fiche).sources.bouton);
  const rA = retours.signaler({ source: 'agent', titre: 'executer_code coupe la sortie au milieu des tests', constat: 'sortie tronquée à 20 000 caractères', gravite: 'genant', outil: 'executer_code', project_id: proj.id, thread_id: fil.id });
  check('Outil d’agent (signaler_a_evolution) → source « agent »', rA.ok && !!fiche(rA.fiche).sources.agent);
  check('signaler_a_evolution : proposé aux agents seulement si le garde le connaît', outilsEvolution(() => {}, { source: "const OUTILS_JACQUARD = new Set(('lire_fil noter_amelioration').split(' '));" }).length === 0
    && outilsEvolution(() => {}, { source: "const OUTILS_JACQUARD = new Set(('lire_fil signaler_a_evolution').split(' '));" }).length === 1);
  console.log(`     (garde actuel : signaler_a_evolution ${gardeConnait('signaler_a_evolution') ? 'connu' : 'inconnu → proposition noyau P1'})`);

  // Tri et statuts.
  const l = retours.liste({ statut: 'ouvertes' }).retours;
  const rang = { bloquant: 0, genant: 1, idee: 2 };
  check('Vue : triée par gravité puis fréquence', l.length >= 6 && l.every((x, i) => i === 0 || rang[l[i - 1].gravite] < rang[x.gravite] || (rang[l[i - 1].gravite] === rang[x.gravite] && l[i - 1].occurrences >= x.occurrences)) && l[0].gravite === 'bloquant');
  check('trierRetours : ouvertes avant les closes', trierRetours([{ statut: 'fait', gravite: 'bloquant' }, { statut: 'nouveau', gravite: 'idee' }])[0].statut === 'nouveau');
  check('Statut : « écarter » sans raison refusé', !retours.changerStatut(rA.fiche, { statut: 'ecarte' }).ok);
  check('Statut : « écarter » avec raison, puis rouvrir', retours.changerStatut(rA.fiche, { statut: 'ecarte', raison: 'déjà corrigé par un autre chantier' }).ok && fiche(rA.fiche).raison && retours.changerStatut(rA.fiche, { statut: 'nouveau' }).ok);

  // ------------------------------------------------------------------ 2. Aucune fuite N3 / projet sensible
  const mS = db.addMessage({ thread_id: filS.id, role: 'assistant', author: 'jacquard', content: 'Diagnostic : arythmie, traitement bêtabloquant, rendez-vous le 12 chez le Dr Durand.' });
  const rS = retours.depuisInterface({ message_id: mS.id, commentaire: 'Il a mal noté le traitement bêtabloquant du Dr Durand' });
  const rS2 = retours.signaler({ source: 'agent', titre: 'Le dossier arythmie du Dr Durand est mal rangé', outil: 'lire_fichier', project_id: enfantSens.id });
  const mS3 = db.addMessage({ thread_id: filS.id, role: 'user', author: 'proprio', content: 'non, le cardiologue a dit autre chose' });
  runner.emit({ type: 'message', thread_id: filS.id, message: mS3 });
  const rS4 = fb.noter({ type: 'erreur', categorie: 'outil_jacquard', motif: 'lire_fil|arythmie', titre: "L'outil lire_fil échoue : dossier arythmie", outil: 'lire_fil', projet: sens.id, fil: filS.id, message: 'arythmie' });
  const rI = retours.depuisInterface({ thread_id: filInco.id, commentaire: 'mon code secret de casier 4521' });
  const fuite = /arythmie|b[êe]tabloquant|Durand|cardiologue|casier|4521|Santé|médical|Rendez-vous/i;
  check('Projet sensible (bouton) : fiche neutre, marquée privée', rS.ok && rS.neutre && fiche(rS.fiche).prive === true && fiche(rS.fiche).titre === titreNeutre('bouton'));
  check('Sous-projet d’un projet sensible (agent) : neutre aussi', rS2.ok && rS2.neutre);
  check('Fil incognito : neutre', rI.ok && rI.neutre);
  check('AUCUNE donnée du projet sensible ni du fil incognito dans les fiches, INDEX.md, liens ou projets', !fuite.test(tout()) && !tout().includes(sens.id) && !tout().includes(filS.id) && !tout().includes(filInco.id), (tout().match(fuite) || [])[0]);
  const vueS = retours.liste({}).retours.filter(x => x.neutre);
  check('Vue : retours neutres sans constat, sans lien, sans projet', vueS.length >= 3 && vueS.every(x => !x.constat && !x.projet && x.sources.every(s => !s.liens.length)) && !fuite.test(JSON.stringify(retours.liste({}))));
  check('Erreur d’outil du projet sensible (feedback) : neutre aussi', !!rS4 && !fuite.test(tout()));
  db.updateProject(proj.id, { sensible: 1 });
  check('Projet devenu sensible après coup : affiché neutre à la lecture', retours.liste({}).retours.filter(x => x.id === rB.fiche).every(x => x.neutre && !/planning/.test(x.titre)));
  db.updateProject(proj.id, { sensible: 0 });

  // ------------------------------------------------------------------ 3. Pilote : choix, lancement, plafond, interrupteur
  check('choisirFiches : bloquant d’abord, puis fréquence ; ni privées, ni « à voir », ni trop d’échecs', (() => {
    const c = choisirFiches([{ id: 'a', gravite: 'idee', occurrences: 9, statut: 'nouveau' }, { id: 'b', gravite: 'bloquant', occurrences: 1, statut: 'nouveau' }, { id: 'c', gravite: 'genant', occurrences: 5, statut: 'nouveau' },
      { id: 'd', gravite: 'bloquant', statut: 'nouveau', prive: true }, { id: 'e', gravite: 'bloquant', statut: 'nouveau', pilote: { a_voir: true } }, { id: 'f', gravite: 'bloquant', statut: 'nouveau' }, { id: 'g', gravite: 'bloquant', statut: 'en_cours' }], { echecs: new Map([['f', 2]]), n: 3 });
    return c.map(x => x.id).join() === 'b,c,a';
  })());
  // On repart d'une boîte propre pour la boucle : une fiche bloquante, une gênante, une idée.
  for (const f of autoAm.fiches()) if (!['fait', 'ecarte'].includes(f.statut)) autoAm.suivreFiche(f.id, { statut: 'ecarte', raison: 'nettoyage du test de la boucle', par: 'test' });
  const fBloq = retours.signaler({ source: 'agent', titre: 'La valeur de outil.mjs est fausse (doit valoir 2)', gravite: 'bloquant', project_id: proj.id }).fiche;
  const fGen = retours.signaler({ source: 'agent', titre: 'La page web affiche une mauvaise valeur', gravite: 'genant', project_id: proj.id }).fiche;
  const fIdee = retours.signaler({ source: 'agent', titre: 'Le garde pourrait être plus clair sur les refus', gravite: 'idee', project_id: proj.id }).fiche;
  let REG = { plafond_jour: 3, par_passage: 1, par_passage_nuit: 1, simultanes: 2, simultanes_max: 2, max_echecs: 2, preuve_avant_correctif: false }; // preuve testée à part (test-lot-base-preuve)
  const executes = []; let testRouge = null;
  const auditTasks = [];
  const P = createPiloteEvolution({ integration: null /* le banc fait bouger next lui-même (garde du 07/12 testée à part) */, db, runner, autoAm, retours, root, chantiers, dossierEvolution: () => evoDir, dossierBanc: () => bancDir, reglages: () => REG,
    // Rejeu sur la base (o.base) : vert — le rouge vient du changement (les rouges préexistants : test-pilote-rouges-connus.mjs).
    executer: (cmd, args, o = {}) => { if (o.base) return { code: 0, sortie: 'ok' }; executes.push(args.at(-1)); return { code: testRouge && args.at(-1) === testRouge ? 1 : 0, sortie: testRouge && args.at(-1) === testRouge ? 'assertion échouée' : 'ok' }; },
    essaiDemarrage: async () => ({ ok: true, sante: true, secondes: 1 }),
    lancerAudit: async o => { const th = db.createThread({ project_id: 'jacquard-next', title: 'Auditeur', kind: 'fil' }); const t = db.createTask({ project_id: 'jacquard-next', thread_id: th.id, titre: 'Relecture', consigne: o.consigne_en_plus, role: 'analyste' }); const rapport = join(dir, `audit-${t.id}.md`); auditTasks.push({ t, rapport, o }); return { ok: true, task_id: t.id, rapport }; } });

  const p1 = P.passage({ origine: 'test' });
  const lot1 = p1.lances?.[0];
  const t1 = lot1 && db.getTask(lot1.task_id);
  check('Routine : choisit la fiche BLOQUANTE et lance un chantier (fil jacquard-next, tâche « codeur », branche chantier/<fil>)', lot1?.fiche === fBloq && t1?.role === 'codeur' && db.getThread(lot1.thread_id)?.project_id === 'jacquard-next' && lancees.includes(t1.id) && existsSync(join(chantiers.dirDe(lot1.thread_id), '.git')));
  check('Fiche prise : statut « en_cours », consigne = méthode (reproduire, test, ne pas livrer)', fiche(fBloq).statut === 'en_cours' && /REPRODUIS/.test(t1.consigne) && /NE LIVRE PAS/.test(t1.consigne));
  check('livrer_chantier refusé à l’agent tant que le lot n’est pas vérifié', /Pilote Évolution/.test(P.refusLivraison(lot1.thread_id) || '') && P.refusLivraison('autre-fil') === null);

  // L'agent corrige et commite ; la tâche finit → vérification par le serveur.
  const d1 = chantiers.dirDe(lot1.thread_id);
  writeFileSync(join(d1, 'server', 'outil.mjs'), 'export const v = 2;\n'); g(['add', '-A'], d1); g(['commit', '-qm', 'outil : valeur corrigée'], d1);
  db.updateTask(t1.id, { etat: 'fait' });
  await P.surTache(db.getTask(t1.id));
  const L1 = P.lot(lot1.lot);
  const plan = testsCibles(['server/outil.mjs'], { tests: readdirSync(join(root, 'scripts')).map(f => `scripts/${f}`), lire: t => readFileSync(join(root, t), 'utf8') });
  check('Tests ciblés : test du même nom + test qui importe le module + suite du garde', plan.cibles.includes('scripts/test-outil.mjs') && plan.cibles.includes('scripts/test-autre.mjs') && SUITE_GARDE.every(x => plan.tous.includes(x)));
  check('Tests ciblés : docs seules → suite du garde seulement', testsCibles(['docs/x.md'], { tests: ['scripts/test-outil.mjs'] }).cibles.length === 0);
  check('Vérification : le serveur a lancé exactement les tests ciblés + garde', plan.tous.every(t => executes.includes(t)) && executes.length === plan.tous.length, executes.join(','));
  check('Lot vérifié → relecture de l’Auditeur lancée (diff dans ses faits, VERDICT demandé, rien à demander à l’utilisateur)', L1.etat === 'relecture' && auditTasks.length === 1 && /VERDICT : OK/.test(auditTasks[0].o.consigne_en_plus) && /En attente de toi/.test(auditTasks[0].o.consigne_en_plus) && /outil\.mjs/.test(JSON.stringify(P.faitsRelecture())));
  const nextAvant = g(['rev-parse', 'next']), masterAvant = g(['rev-parse', 'master']);
  writeFileSync(auditTasks[0].rapport, '# Relecture\nLa correction répond à la fiche, test présent.\nVERDICT : OK\n');
  // Faille 6 (03/12) : la relecture a réellement tourné sur Sonnet (repli), pas sur Codex.
  db.addRun({ thread_id: auditTasks[0].t.thread_id, project_id: 'jacquard-next', task_id: auditTasks[0].t.id, kind: 'tache', provider: 'claude', model: 'sonnet', input_tokens: 10, output_tokens: 5 });
  db.updateTask(auditTasks[0].t.id, { etat: 'fait' });
  await P.surTache(db.getTask(auditTasks[0].t.id)); await sleep(50);
  const L1b = P.lot(lot1.lot);
  check('Relecture faite par Sonnet : modèle réel noté (claude:sonnet), pas feu vert pour la mise en service seule', JSON.parse(L1b.audit).modele_reel === 'claude:sonnet' && /pas faite par Codex/.test(lotNonVert(L1b) || ''), L1b.audit);
  check('Relecture OK → livré dans next (une livraison), fiche « fait » avec le commit', L1b.etat === 'livre' && g(['rev-parse', 'next']) !== nextAvant && readFileSync(join(root, 'data', 'jacquard-next', 'server', 'outil.mjs'), 'utf8').includes('2') && fiche(fBloq).statut === 'fait' && !!fiche(fBloq).commit);
  check('Rien en service : master inchangé', g(['rev-parse', 'master']) === masterAvant);
  const etat1 = P.etat();
  const msgs = db.listMessages(etat1.fil_mise_en_service);
  check('Résumé de mise en service calculé par le serveur, posté dans « Évolution — mises en service », attend « ok next »', msgs.length === 1 && /ok next/.test(msgs[0].content) && /La valeur de outil\.mjs/.test(msgs[0].content) && db.getThread(etat1.fil_mise_en_service).project_id === 'jacquard-next');
  check('Résumé : pas reposté tant que next ne bouge pas', P.proposerMiseEnService().rien === true && db.listMessages(etat1.fil_mise_en_service).length === 1);
  const accords = createAccords({ dir: join(dir, 'deploiements'), nextHead: () => g(['rev-parse', 'next']) });
  const v = accords.verifierPourDeployer(etat1.fil_mise_en_service, { from: 'jacquard-next' });
  check('Refus de déployer sans accord (aujourd’hui) : deployer_next attend « ok next » de l’utilisateur', !v.ok && v.attendre && /ok next/.test(v.erreur));
  check('Le Pilote n’a aucun moyen de déployer lui-même', !Object.keys(P).some(k => /deploy|appliquer|promo/i.test(k)) && /ok next/.test(etat1.deploiement));
  const accMsg = accords.noter({ thread_id: etat1.fil_mise_en_service, project_id: 'jacquard-next', user: 'agent', texte: 'ok next' });
  check('Un « ok next » écrit par un agent ne vaut pas accord', accMsg === null && !accords.verifierPourDeployer(etat1.fil_mise_en_service, { from: 'jacquard-next' }).ok);

  // Noyau touché : refus net, rien livré.
  const p2 = P.passage({ origine: 'test' }); const lot2 = p2.lances?.[0];
  check('Deuxième passage : la fiche gênante suivante', lot2?.fiche === fGen);
  const d2 = chantiers.dirDe(lot2.thread_id);
  writeFileSync(join(d2, 'server', 'garde.mjs'), '// garde assoupli\n'); g(['add', '-A'], d2); g(['commit', '-qm', 'garde plus souple'], d2);
  const n2 = g(['rev-parse', 'next']);
  db.updateTask(lot2.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot2.task_id));
  // Depuis le 03/12 (carte « noyau » de la semaine, scripts/test-noyau-hebdo.mjs) : plus de refus net ; le lot est vérifié
  // comme les autres (ici : relecture), rien n'entre dans next sans l'accord de l’utilisateur.
  check('Noyau touché : lot vérifié comme les autres (relecture), rien dans next, fiche gardée « en cours »', P.lot(lot2.lot).etat === 'relecture' && JSON.parse(P.lot(lot2.lot).noyau || '{}').fichiers?.includes('server/garde.mjs') && g(['rev-parse', 'next']) === n2 && fiche(fGen).statut === 'en_cours' && !fiche(fGen).pilote?.a_voir);

  // Plafond par jour (3) : un dernier lot, puis plus rien.
  const p3 = P.passage({ origine: 'test' }); const lot3 = p3.lances?.[0];
  check('Troisième passage : la fiche « idée » (la gênante est en cours, lot noyau)', lot3?.fiche === fIdee);
  const p4 = P.passage({ origine: 'test' });
  check('Plafond par jour atteint : aucun nouveau chantier', p4.rien && /plafond/.test(p4.info));
  // Test rouge → pas livré ; deux échecs → « à voir ».
  const d3 = chantiers.dirDe(lot3.thread_id);
  writeFileSync(join(d3, 'web', 'page.js'), 'export const p = 2;\n'); g(['add', '-A'], d3); g(['commit', '-qm', 'page'], d3);
  testRouge = 'scripts/test-garde-v2.mjs';
  db.updateTask(lot3.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot3.task_id));
  check('Test rouge (suite du garde) : pas livré, fiche rendue à « nouveau »', P.lot(lot3.lot).etat === 'echec' && /test-garde-v2/.test(P.lot(lot3.lot).erreur) && fiche(fIdee).statut === 'nouveau' && !fiche(fIdee).pilote?.a_voir);
  REG = { ...REG, plafond_jour: 10 };
  const p5 = P.passage({ origine: 'test' }); const lot5 = p5.lances?.[0];
  check('La fiche ratée une fois est reprise', lot5?.fiche === fIdee);
  testRouge = null;
  const d5 = chantiers.dirDe(lot5.thread_id);
  writeFileSync(join(d5, 'web', 'page.js'), 'export const p = 3;\n'); g(['add', '-A'], d5); g(['commit', '-qm', 'page v3'], d5);
  db.updateTask(lot5.task_id, { etat: 'fait' }); await P.surTache(db.getTask(lot5.task_id));
  const dem = join(bancDir, 'demandes', `lot-${lot5.lot}.json`);
  check('Interface touchée : banc demandé (fichier pour l’hôte, scénarios choisis), lot en attente du banc', P.lot(lot5.lot).etat === 'banc' && existsSync(dem) && JSON.parse(readFileSync(dem, 'utf8')).scenarios_csv.includes('pages'));
  writeFileSync(join(bancDir, 'demandes', `lot-${lot5.lot}.resultat.json`), JSON.stringify({ ok: false, dossier: '/banc/run-x/sortie', rapport: { debut: new Date().toISOString(), scenarios: [{ id: 'pages', titre: 'Pages', ok: false, criteres: [{ nom: 'La page s’ouvre', ok: false }], captures: ['pages-01.png'] }] } }));
  P.tick();
  check('Banc en échec : pas livré, échec noté dans la boîte (source banc)', P.lot(lot5.lot).etat === 'echec' && autoAm.fiches().some(f => f.sources?.banc && /Pages/.test(f.titre)));
  check('Deux échecs : fiche « à voir avec l’utilisateur », plus reprise par la boucle', fiche(fIdee).pilote?.a_voir === true && !choisirFiches(autoAm.fiches(), { n: 5 }).some(f => f.id === fIdee));
  // Interrupteur.
  P.regler({ actif: false });
  retours.signaler({ source: 'agent', titre: 'Encore une fiche ouverte pour la boucle', gravite: 'bloquant', project_id: proj.id });
  const p6 = P.passage({ origine: 'test' });
  check('Interrupteur coupé : aucun chantier', p6.rien && /coup/.test(p6.info) && P.etat().actif === false);
  P.regler({ actif: true });
  check('Interrupteur rallumé', P.etat().actif === true);

  // ------------------------------------------------------------------ Fonctions pures
  check('verdictRelecture : OK / À REVOIR / absent', verdictRelecture('…\nVERDICT : OK').ok && !verdictRelecture('VERDICT : À REVOIR — pas de test').ok && verdictRelecture('rien').verdict === null);
  { const e = { JACQUARD_DIRS: '/x', JACQUARD_RESEAU: 'aucun', JACQUARD_FIL: 'f', MCP_TOOL_TIMEOUT: '1', JACQUARD_TEST_DIR: '/t', JACQUARD_INTEGRATION: '1', PATH: '/bin' }; nettoyerEnvAgent(e);
    check('Tests lancés depuis un agent : réglages de son garde retirés, réglages de test gardés', !e.JACQUARD_DIRS && !e.JACQUARD_RESEAU && !e.JACQUARD_FIL && !e.MCP_TOOL_TIMEOUT && e.JACQUARD_TEST_DIR === '/t' && e.JACQUARD_INTEGRATION === '1' && e.PATH === '/bin'); }
  check('scenariosBanc : dictée → scénario dictée', scenariosBanc(['web/dictee.js']).includes('dictee'));
  check('resumeMiseEnService : noyau signalé à part, phrase « ok next »', /NOYAU/.test(resumeMiseEnService({ commits: ['abc1234 x'], noyau: ['server/garde.mjs'], next: 'abcdef12' })) && /ok next/.test(resumeMiseEnService({ commits: ['a b'] })));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
