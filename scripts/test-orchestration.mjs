// Orchestration bornée et visible (banc A1/A2) : profondeur, fils simultanés et file d'attente, budget de la demande
// et arrêt propre, rattachement des fils au message qui les a lancés, états vivants, sous-agents, workflows rejouables,
// outils de délégation par rôle (E01 : un projet de code lance de vrais fils). Sans appeler de modèle.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { EventEmitter } from 'node:events';
import { once } from 'node:events';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { createWorkflows, lireWorkflow } from '../server/workflows.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-orch-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// ---------- Faux moteur : chaque tour attend qu'on le termine à la main ----------
function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), stops = [], activite = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  return {
    bus, running, emit, stops, activite, tours,
    logActivity: a => { activite.push(a); db.raw.prepare(`INSERT INTO activity(project_id, thread_id, agent, texte, niveau, at) VALUES (?, ?, ?, ?, ?, ?)`).run(a.project_id ?? null, a.thread_id ?? null, a.agent ?? null, a.texte, a.niveau || 'info', new Date().toISOString()); },
    stop: id => { stops.push(id); tours.get(id)?.finir('⏹ Interrompu.'); },
    runTurn({ thread, text }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author: 'jacquard', content: text });
      return new Promise((res, rej) => {
        tours.set(thread.id, {
          finir: (contenu = 'fait', cout = 0.5) => {
            const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu });
            db.addRun({ thread_id: thread.id, project_id: thread.project_id, kind: 'chat', provider: 'claude', model: 'haiku', input_tokens: 1000, output_tokens: 100, cost_equiv_usd: cout, duree_ms: 1200 });
            running.delete(thread.id); tours.delete(thread.id);
            emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
            emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
            res({ message: m });
          },
          echouer: e => { running.delete(thread.id); tours.delete(thread.id); emit({ type: 'busy', thread_id: thread.id, busy: false }); rej(new Error(e)); },
        });
      });
    },
  };
}
// fenetre_relais_long_s: 0 : ce banc vérifie la fenêtre courte de regroupement d’avant le lot 3 (07/12) ; la longue attente
// de la fin de l’arbre (défaut 600 s) est vérifiée par scripts/test-tokens-lot3.mjs.
let regles = { orchestration: { profondeur_max: 3, fils_simultanes: 2, budget_fil_usd: 3, budget_demande_usd: 5, fenetre_relais_long_s: 0 } };

try {
  // ======================= 1. Orchestration (module, base réelle, faux moteur) =======================
  const db = openDb(join(dir, 'u.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const runner = fauxRunner(db);
  const notes = [];
  const live = new Map();
  const O = createOrchestration({ db, runner, getRegles: () => regles, notifier: (th, t, c) => notes.push([th, t, c]), getLive: id => live.get(id) || null, machine: 'NAS', fournisseurs: () => [{ id: 'claude' }, { id: 'lmstudio', local: true, url: 'http://100.64.0.20:1234/v1' }] });
  const code = db.createProject({ name: 'Banc A1A2', kind: 'code', niveau: 'edition' });
  const racine = db.coordinatorThread('jacquard');
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Analyse en parallèle' });

  // Profondeur bornée
  const f1 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Niveau 1', consigne: 'x' });
  check('Fil lancé par Jacquard : profondeur 1, démarré', f1.profondeur === 1 && !f1.en_file && runner.running.has(f1.fil), JSON.stringify(f1));
  const f2 = O.lancer({ from: code.id, th: f1.fil, cible: code, titre: 'Niveau 2', consigne: 'x' });
  check('Fil lancé par un fil : profondeur 2', f2.profondeur === 2, JSON.stringify(f2));
  // 2 simultanés au plus : le niveau 3 attend dans la file
  const f3 = O.lancer({ from: code.id, th: f2.fil, cible: code, titre: 'Niveau 3', consigne: 'x' });
  check('Au-delà de 2 fils simultanés : en file (position 1), pas démarré', f3.en_file && f3.position === 1 && !runner.running.has(f3.fil), JSON.stringify(f3));
  let refus = null; try { O.lancer({ from: code.id, th: f3.fil, cible: code, titre: 'Niveau 4', consigne: 'x' }); } catch (e) { refus = e; }
  check('Profondeur 4 refusée (409) avec un message clair', refus?.status === 409 && /profondeur maximale atteinte \(3\)/.test(refus.message), refus?.message);
  check('Le refus est noté en alerte dans l’activité', runner.activite.some(a => a.niveau === 'alerte' && /Délégation refusée/.test(a.texte)));
  check('Compteur : 2/2 agents, 1 en file, profondeur 3/3', (c => c.agents === 2 && c.agents_max === 2 && c.file === 1 && c.profondeur === 3 && c.profondeur_max === 3)(O.compteur(racine.id)), JSON.stringify(O.compteur(racine.id)));

  // Rattachement au message du parent (lignes « ╰ » sous le message)
  const mRacine = db.addMessage({ thread_id: racine.id, role: 'assistant', author: 'claude', content: 'Je lance l’analyse.' });
  runner.emit({ type: 'message', thread_id: racine.id, project_id: 'jacquard', message: mRacine });
  check('Fils lancés pendant le tour rattachés au message qui les a lancés', db.getThread(f1.fil).parent_message_id === mRacine.id && db.getThread(f2.fil).parent_message_id == null);

  // Instantané : états vivants, machine, sous-agents
  live.set(f2.fil, { provider: 'claude', model: 'opus', tools: [{ id: 't1', name: 'Agent', phrase: 'Explore src', input: { description: 'Explore src', subagent_type: 'Explore' } }] });
  let I = O.instantane();
  const n = id => I.noeuds.find(x => x.id === id);
  check('Instantané : en cours / en file, profondeur et parent', n(f1.fil)?.etat === 'en_cours' && n(f3.fil)?.etat === 'file' && n(f3.fil)?.position === 1 && n(f2.fil)?.parent_thread_id === f1.fil && n(f2.fil)?.profondeur === 2, JSON.stringify(I.noeuds.map(x => [x.titre, x.etat])));
  check('Instantané : la racine (conversation de l’utilisateur) est dans l’arbre avec son compteur', !!n(racine.id) && !!I.compteurs[racine.id]);
  check('Instantané : moteur et machine du fil (Claude sur le NAS)', n(f2.fil)?.provider === 'claude' && n(f2.fil)?.machine === 'NAS');
  check('Instantané : sous-agent interne (outil Agent) en feuille sous son fil', I.noeuds.some(x => x.id === 'sa:t1' && x.parent_thread_id === f2.fil && x.etat === 'en_cours' && x.kind === 'sous-agent'));

  // Fin d'un fil → le suivant de la file démarre ; le parent est prévenu ; « à relire » puis « fini » une fois vu
  runner.tours.get(f2.fil).finir('Résultat niveau 2', 0.4);
  await pause(80);
  check('Un fil se termine → le fil en file démarre tout seul', runner.running.has(f3.fil));
  check('Le parent reçoit le compte rendu du fil', notes.some(([th, t]) => th === f1.fil && /Résultat niveau 2/.test(t)));
  I = O.instantane();
  check('Fil terminé non lu : « à relire »', n(f2.fil)?.etat === 'a_relire' && n(f2.fil)?.jetons === 1100 && n(f2.fil)?.cout === 0.4, JSON.stringify(n(f2.fil)));
  O.marquerVu(f2.fil); I = O.instantane();
  check('Ouvert par l’utilisateur : « fini »', n(f2.fil)?.etat === 'fini');
  runner.tours.get(f3.fil).finir('⚠️ Erreur (Claude) : quota', 0.1);
  await pause(30); I = O.instantane();
  check('Réponse en erreur : « échec »', n(f3.fil)?.etat === 'echec');
  // Accords différés : un fil qui a déposé une demande mais travaille encore reste « en cours » ; un fil arrêté qui attend
  // une demande ouverte est « attend ton accord ».
  db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES ('perm:x', 'permission', ?, ?, 'Écrire a.txt', ?)`).run(code.id, f1.fil, new Date().toISOString());
  db.raw.prepare(`INSERT INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES ('perm:y', 'permission', ?, ?, 'Écrire b.txt', ?)`).run(code.id, f2.fil, new Date().toISOString());
  I = O.instantane();
  check('Accord demandé par un fil qui travaille encore : « en cours » (il n’attend pas)', runner.running.has(f1.fil) && n(f1.fil)?.etat === 'en_cours', n(f1.fil)?.etat);
  check('Accord demandé par un fil arrêté : « attend ton accord »', !runner.running.has(f2.fil) && n(f2.fil)?.etat === 'attend', n(f2.fil)?.etat);

  // Budget de la demande : depuis le 26/11, plus de plafond par défaut (l'agent gère, informé de sa consommation).
  check('Par défaut (26/11) : aucun plafond de budget par demande', O.limites().budget_demande_bloque === false, JSON.stringify(O.limites()));
  // Le mécanisme reste disponible si l’utilisateur le réactive (orchestration.budget_demande_bloque: true) : vérifié ci-dessous.
  regles.orchestration.budget_demande_bloque = true;
  const g1 = O.lancer({ from: code.id, th: f1.fil, cible: code, titre: 'Gros travail', consigne: 'x' });
  const g2 = O.lancer({ from: code.id, th: f1.fil, cible: code, titre: 'En file', consigne: 'x' });
  check('2 fils au travail, le 3e en file', runner.running.has(g1.fil) && g2.en_file);
  runner.tours.get(g1.fil).finir('fini cher', 4.8);   // 0.4 + 0.1 + 4.8 > 5 $
  await pause(80);
  const arret = db.listMessages(racine.id).find(m => /Arrêt propre de la délégation : budget de la demande dépassé/.test(m.content));
  check('Budget dépassé : message clair dans le fil de l’utilisateur', !!arret, db.listMessages(racine.id).map(m => m.content).join(' | '));
  check('Budget dépassé : fils en cours arrêtés et file vidée', runner.stops.includes(f1.fil) && O.enFile().length === 0 && db.getThread(g2.fil).etat_orch === 'arrete' && !runner.running.has(g2.fil));
  refus = null; try { O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Encore', consigne: 'x' }); } catch (e) { refus = e; }
  check('Budget épuisé : nouveau fil refusé (402)', refus?.status === 402 && /budget de la demande épuisé/.test(refus.message), refus?.message);
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Nouvelle demande' });
  await pause(5);
  const h = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Nouvelle', consigne: 'x' });
  check('Nouveau message de l’utilisateur = nouvelle demande, budget remis à zéro', !!h.fil && O.compteur(racine.id).budget_pct === 0);
  regles.orchestration.budget_demande_bloque = false;
  runner.tours.get(h.fil)?.finir('ok', 0);
  await pause(30);
  // Retours regroupés : deux fils du même parent → un seul réveil du parent, quand le second a répondu
  const avantNotes = notes.length;
  const s1 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Frère 1', consigne: 'x' });
  const s2 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Frère 2', consigne: 'x' });
  runner.tours.get(s1.fil).finir('résultat un', 0);
  await pause(40);
  check('Retours regroupés : rien tant qu’un frère travaille', notes.length === avantNotes);
  runner.tours.get(s2.fil).finir('résultat deux', 0);
  await pause(40);
  // Récursion : un fil réveillé par le retour de ses fils (tour automatique) fait remonter sa nouvelle réponse
  const avantSuite = notes.length;
  db.addMessage({ thread_id: s1.fil, role: 'user', author: 'jacquard', content: '✓ Le fil « petit-fils » a répondu : 42' });
  const suite = db.addMessage({ thread_id: s1.fil, role: 'assistant', author: 'claude', content: 'Mon petit-fils a trouvé 42.' });
  runner.running.set(s1.fil, true); // comme en vrai : le fil est encore « en cours » quand son message part
  runner.emit({ type: 'message', thread_id: s1.fil, project_id: code.id, message: suite });
  runner.running.delete(s1.fil);
  check('Récursion : la réponse d’un fil réveillé par ses fils remonte à son parent', notes.slice(avantSuite).some(([th, t]) => th === racine.id && /↻ Suite du fil « Frère 1 »[\s\S]*42/.test(t)));
  db.addMessage({ thread_id: s1.fil, role: 'user', author: 'proprio', content: 'question perso' });
  const perso = db.addMessage({ thread_id: s1.fil, role: 'assistant', author: 'claude', content: 'réponse à l’utilisateur' });
  const avantPerso = notes.length;
  runner.emit({ type: 'message', thread_id: s1.fil, project_id: code.id, message: perso });
  check('… mais pas une réponse à un message de l’utilisateur dans ce fil', notes.length === avantPerso);
  // Relais façon projets Claude : lien vers le fil, consigne « 1 à 3 phrases, jamais de copie brute » ; fenêtre de
  // regroupement (un frère lent n'empêche pas le relais des autres) ; « a besoin de toi » relayé sans modèle.
  const noteSuite = notes.slice(avantSuite).find(([th]) => th === racine.id) || [], relaisSuite = noteSuite[1] || '', consigneSuite = noteSuite[2] || '';
  check('Relais : lien vers le fil dans le texte ; consigne courte (1 à 3 phrases, jamais de copie brute) donnée à part, pas affichée (essai TP4)', /\[ouvrir le fil\]\(#\/p\/[^)]+\/t\/[\w-]+\)/.test(relaisSuite) && /1 à 3 phrases/.test(consigneSuite) && /Jamais de copie brute/.test(consigneSuite) && !/Fais d'abord/.test(relaisSuite), relaisSuite.slice(-400));
  regles = { orchestration: { ...regles.orchestration, fenetre_relais_s: 0.3 } };
  const avantFen = notes.length;
  const w1 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Rapide', consigne: 'x' });
  const w2 = O.lancer({ from: 'jacquard', th: racine.id, cible: code, titre: 'Lent', consigne: 'x' });
  runner.tours.get(w1.fil).finir('rapide fini', 0);
  await pause(80);
  check('Fenêtre de regroupement : pas de relais immédiat tant qu’un frère travaille', notes.length === avantFen);
  await pause(400);
  const fen = notes.slice(avantFen).filter(([th]) => th === racine.id);
  check('Fenêtre écoulée : relais du fil rapide sans attendre le lent', fen.length === 1 && /rapide fini/.test(fen[0][1]) && !/Lent/.test(fen[0][1]), JSON.stringify(fen).slice(0, 200));
  const avantBesoin = db.listMessages(racine.id).length;
  runner.emit({ type: 'permission', permission: { id: 'p-lent', thread_id: w2.fil, phrase: 'Écrire rapport.md' }, thread_id: w2.fil });
  runner.emit({ type: 'permission', permission: { id: 'p-lent', thread_id: w2.fil, phrase: 'Écrire rapport.md' }, thread_id: w2.fil });
  const besoin = db.listMessages(racine.id).slice(avantBesoin);
  check('« A besoin de toi » : une seule ligne de relais dans le fil de l’utilisateur, avec le lien', besoin.length === 1 && /⏸ Le fil « Lent » a besoin de toi : Écrire rapport\.md/.test(besoin[0].content) && /#\/p\//.test(besoin[0].content) && besoin[0].author === 'jacquard', JSON.stringify(besoin.map(m => m.content)));
  runner.tours.get(w2.fil).finir('lent fini', 0);
  await pause(60);
  regles = { orchestration: { ...regles.orchestration, fenetre_relais_s: 25 } };
  const reveils = notes.slice(avantNotes, avantSuite).filter(([th]) => th === racine.id);
  check('Retours regroupés : un seul réveil du parent avec les deux comptes rendus', reveils.length === 1 && /2 fils ont répondu/.test(reveils[0][1]) && /résultat un/.test(reveils[0][1]) && /résultat deux/.test(reveils[0][1]), JSON.stringify(reveils).slice(0, 300));

  // ======================= 2. Workflows =======================
  let err = null; try { lireWorkflow('etapes:\n  - id: a\n    consigne: x\n    apres: [b]\n  - id: b\n    consigne: y\n    apres: [a]\n'); } catch (e) { err = e.message; }
  check('Workflow : cycle détecté', /cycle/.test(err || ''), err);
  err = null; try { lireWorkflow('etapes:\n  - titre: vide\n'); } catch (e) { err = e.message; } check('Workflow : consigne vide refusée', /consigne vide/.test(err || ''));
  err = null; try { lireWorkflow('etapes:\n  - consigne: x\n    apres: [zz]\n'); } catch (e) { err = e.message; } check('Workflow : « apres » inconnu refusé', /aucune étape/.test(err || ''));
  const projets = join(dir, 'projets');
  const contexte = { projectDir: id => join(projets, id) };
  const demandes = [];
  const W = createWorkflows({ db, contexte, orchestration: O, runner, notifier: (th, t) => notes.push([th, t]), ouvrirDemande: (cle, o) => demandes.push([cle, o]) });
  mkdirSync(join(projets, code.id, '.agents', 'workflows'), { recursive: true });
  const wfFichier = join(projets, code.id, '.agents', 'workflows', 'revue.yaml');
  writeFileSync(wfFichier, 'description: Revue en deux temps\netapes:\n  - id: lire\n    titre: Lire\n    consigne: Lis les fichiers\n  - id: noter\n    titre: Noter\n    consigne: Note-les\n  - id: rapport\n    titre: Rapport\n    consigne: Rapport final\n    apres: [lire, noter]\n');
  let l = W.lister(code.id);
  check('Workflow listé, non validé', l.length === 1 && l[0].nom === 'revue' && !l[0].valide && l[0].etapes.length === 3);
  err = null; try { W.lancer(code.id, 'revue', { th: racine.id }); } catch (e) { err = e; }
  check('Workflow non validé : refus 403 + demande de validation à l’utilisateur', err?.status === 403 && demandes.some(([c, o]) => c.startsWith(`workflow:${code.id}:revue:`) && o.type === 'workflow'), err?.message);
  W.valider(code.id, 'revue', l[0].empreinte);
  check('Validé une fois', W.lister(code.id)[0].valide);
  const e1 = W.lancer(code.id, 'revue', {});
  await pause(20);
  let run = W.historique(code.id)[0];
  check('Rejoué : 2 étapes sans dépendance lancées en parallèle, la 3e attend', run.statut === 'en_cours' && run.etapes.filter(x => x.etat === 'en_cours').length === 2 && run.etapes[2].etat === 'attente', JSON.stringify(run.etapes.map(x => x.etat)));
  const coordCode = db.coordinatorThread(code.id);
  check('Lancé depuis l’interface : message « ▶ Workflow » dans le Pilote, fils rattachés dessous', db.getThread(run.etapes[0].fil).parent_message_id === run.message_id && db.getThread(run.etapes[0].fil).parent_thread_id === coordCode.id);
  runner.tours.get(run.etapes[0].fil).finir('lu', 0.1);
  runner.tours.get(run.etapes[1].fil).finir('noté', 0.1);
  await pause(80);
  run = W.historique(code.id)[0];
  check('Étapes finies → l’étape dépendante démarre avec leurs résultats', run.etapes[2].etat === 'en_cours' && /Résultat de l’étape « Lire »[\s\S]*lu/.test(db.listMessages(run.etapes[2].fil)[0]?.content || ''));
  runner.tours.get(run.etapes[2].fil).finir('rapport prêt', 0.1);
  await pause(60);
  run = W.historique(code.id)[0];
  check('Exécution terminée et gardée dans l’historique', run.statut === 'fini' && !!run.fin && e1.execution === run.id);
  check('Bilan envoyé au Pilote', notes.some(([th, t]) => th === coordCode.id && /Workflow « revue » \(exécution #\d+\) terminé/.test(t)));
  writeFileSync(wfFichier, 'etapes:\n  - consigne: autre chose\n');
  l = W.lister(code.id);
  check('Fichier modifié : plus validé (à revalider)', !l[0].valide && l[0].modifie_depuis_validation);

  // ======================= 3. Outils de délégation par rôle (E01) =======================
  const outils = role => new Promise(res => {
    const p = spawn(process.execPath, [join(ROOT, 'server', 'mcp.mjs')], { env: { ...process.env, JACQUARD_ROLE: role, JACQUARD_OUTILS_MODE: 'complet' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = ''; p.stdout.on('data', d => { out += d; const ligne = out.split('\n').find((x, i, a) => i < a.length - 1 && x.includes('"tools":[')); if (ligne) { p.kill(); try { res(JSON.parse(ligne).result.tools.map(t => t.name)); } catch { res([]); } } });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    setTimeout(() => { p.kill(); res([]); }, 5000);
  });
  const tc = await outils('code'), tpc = await outils('pilote_code'), tf = await outils('fil'), tco = await outils('coordination');
  check('E01 : un fil de projet de code peut lancer de vrais fils (lancer_fil)', tc.includes('lancer_fil') && tc.includes('executer_code'), tc.join(','));
  check('E01 : le Pilote d’un projet de code aussi, et les workflows', tpc.includes('lancer_fil') && tpc.includes('lancer_workflow'));
  check('Un fil ordinaire peut déléguer (borné) et voir ses limites', tf.includes('lancer_fil') && tf.includes('limites_delegation'));
  check('Coordinateur : lancer_workflow et limites_delegation', tco.includes('lancer_workflow') && tco.includes('limites_delegation'));

  // ======================= 4. Serveur réel (routes, outils des agents) =======================
  const sdir = join(dir, 'srv'); mkdirSync(sdir);
  const TOKEN = 'jeton-test-orchestration';
  const preload = `
    import { registerHooks } from 'node:module';
    const fetchLocal = globalThis.fetch;
    globalThis.fetch = (url, opts) => {
      if (new URL(url).hostname !== '127.0.0.1') throw Error('Réseau sortant interdit');
      return fetchLocal(url, opts);
    };
    registerHooks({ load(url, opts, next) {
      const result = next(url, opts);
      if (!url.endsWith('/server/index.mjs')) return result;
      const source = Buffer.from(result.source).toString('utf8');
      if (!source.includes('function getProviders() {')) throw Error('Point de test manquant');
      return { ...result, source: source.replace('function getProviders() {', ${JSON.stringify(`function getProviders() {
        const faux = { id: 'codex', type: 'codex-cli', supportsHistory: true, modeles: ['synthese'], modele_defaut: 'synthese',
          async status() { return { ok: true, models: ['synthese'] }; },
          async *chat({ history }) {
            const mots = String(history.at(-1)?.content || '');
            const id = /Lis ton message #([0-9]+)/.exec(mots)?.[1];
            yield { type: 'text', text: id ? 'Réveil synthétique du message #' + id : 'Tour de test' };
            yield { type: 'done', usage: {} };
          } };
        return { list: [faux], byId: { codex: faux }, defaut: 'codex', abonnements: {}, images: {} };
      }
      function fournisseursSansTest() {`)}) };
    } });
  `;
  const demarrer = () => spawn(process.execPath, ['--no-warnings', '--import', 'data:text/javascript,' + encodeURIComponent(preload), join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_TEST_REEL: '0', JACQUARD_PORT: '7796', JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ATTENTE_AUTO: '0' },
    stdio: 'ignore', windowsHide: true,
  });
  let srv = demarrer();
  const arreter = async () => { if (srv.exitCode == null && srv.signalCode == null) { const fin = once(srv, 'exit'); srv.kill(); await fin; } };
  const B = 'http://127.0.0.1:7796';
  let cookie = '';
  const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
  const agent = (action, body) => fetch(`${B}/api/agent/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, j: await r.json().catch(() => ({})) }));
  try {
    await attendreServeur(B + '/api/login/etat');
    await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
    const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Banc essai A1A2', kind: 'code', rediger: false } })).j.project;
    const o = await f('/api/orchestration');
    check('GET /api/orchestration : limites de regles.yaml (profondeur 3, 8 simultanés au plus, réglables)', o.status === 200 && o.j.limites?.profondeur_max === 3 && o.j.limites?.simultanes_max >= 1 && o.j.limites?.simultanes_max <= 8 && Array.isArray(o.j.noeuds), JSON.stringify(o.j.limites));
    // Chaîne de fils de profondeur 3 écrite en base, puis demande de délégation depuis le plus profond
    const sdb = new DatabaseSync(join(sdir, 'jacquard.db'));
    const now = new Date().toISOString();
    let parent = null;
    for (let p = 1; p <= 3; p++) { const id = `fil-p${p}`; sdb.prepare(`INSERT INTO threads(id, project_id, title, kind, created_at, updated_at, permissions, parent_thread_id, profondeur) VALUES (?, ?, ?, 'fil', ?, ?, 'auto', ?, ?)`).run(id, pr.id, `Profondeur ${p}`, now, now, parent, p); parent = id; }
    const idCoord = 'coordinateur-g3', idFil = 'travailleur-g3', idTiers = 'tiers-g3', idPrive = 'incognito-g3', idHerite = 'incognito-herite-g3', idSensible = 'fil-sensible-g3';
    const autreCompte = 'projet-tiers-g3', projetPrive = 'projet-prive-g3', sousProjetPrive = 'projet-enfant-g3';
    const ajouterProjet = sdb.prepare('INSERT INTO projects(id,name,parent_id,sensible,owner_id,created_at) VALUES (?,?,?,?,?,?)');
    ajouterProjet.run(autreCompte, autreCompte, null, 0, 'autre-compte', now);
    ajouterProjet.run(projetPrive, projetPrive, pr.id, 1, 'proprio', now);
    ajouterProjet.run(sousProjetPrive, sousProjetPrive, projetPrive, 0, 'proprio', now);
    const ajouterFil = sdb.prepare('INSERT INTO threads(id,project_id,title,kind,created_at,updated_at,permissions,parent_thread_id,incognito) VALUES (?,?,?,?,?,?,\'auto\',?,?)');
    for (const [id, projet, kind, parentId, incognito] of [
      [idCoord, pr.id, 'coordinateur', null, 0], [idFil, pr.id, 'fil', idCoord, 0],
      [idTiers, autreCompte, 'fil', null, 0], [idPrive, pr.id, 'fil', null, 1],
      [idHerite, pr.id, 'fil', idPrive, 0], [idSensible, sousProjetPrive, 'fil', null, 0],
    ]) ajouterFil.run(id, projet, id, kind, now, now, parentId, incognito);
    sdb.close();
    const r4 = await agent('lancer_fil', { _project: pr.id, _thread: 'fil-p3', projet: pr.id, titre: 'trop profond', consigne: 'x', type: 'code' });
    check('Agent à la profondeur 3 : lancer_fil refusé (409, message clair)', r4.status === 409 && /profondeur maximale atteinte/.test(r4.j.error || ''), JSON.stringify(r4));
    const lim = await agent('orchestration', { _project: pr.id, _thread: 'fil-p2' });
    check('Outil limites_delegation : profondeur du fil et limites', lim.status === 200 && lim.j.profondeur_de_ce_fil === 2 && lim.j.limites?.simultanes_max >= 1 && lim.j.limites?.simultanes_max <= 8, JSON.stringify(lim.j));
    const o2 = await f('/api/orchestration');
    check('Vue Manager : la chaîne de fils apparaît en arbre', ['fil-p1', 'fil-p2', 'fil-p3'].every(id => o2.j.noeuds.some(x => x.id === id)) && o2.j.noeuds.find(x => x.id === 'fil-p3')?.parent_thread_id === 'fil-p2');
    // Workflows par les routes
    const wd = join(sdir, 'projets', pr.id, '.agents', 'workflows'); mkdirSync(wd, { recursive: true });
    writeFileSync(join(wd, 'essai.yaml'), 'etapes:\n  - titre: Un\n    consigne: Écris un.txt\n    type: code\n');
    const w = await f(`/api/workflows?project=${pr.id}`);
    check('GET /api/workflows : listé, non validé', w.status === 200 && w.j.workflows?.[0]?.nom === 'essai' && !w.j.workflows[0].valide);
    const lw = await agent('lancer_workflow', { _project: pr.id, _thread: null, nom: 'essai' });
    check('Agent : workflow non validé refusé (403)', lw.status === 403 && /pas validé/.test(lw.j.error || ''), JSON.stringify(lw));
    const dq = await f('/api/demandes');
    check('Demande « Workflow à valider » dans la file En attente de toi', dq.j.some?.(d => d.type === 'workflow' && d.statut === 'ouverte'));
    const v = await f('/api/workflows/valider', { method: 'POST', body: { project: pr.id, nom: 'essai', empreinte: w.j.workflows[0].empreinte } });
    check('Validation par l’utilisateur, la demande est close', v.status === 200 && v.j.valide && !(await f('/api/demandes')).j.some(d => d.type === 'workflow' && d.statut === 'ouverte'), JSON.stringify(v.j));
    const mauvais = await f('/api/workflows/valider', { method: 'POST', body: { project: pr.id, nom: 'essai', empreinte: 'autre' } });
    check('Validation d’une version qu’il n’a pas vue : refusée', mauvais.status === 400);

    // Transport typé via les mêmes routes que les outils MCP, réouvert après redémarrage.
    const ecrireFil = (source, fil, type, texte, extra = {}) => agent('ecrire_fil', { _project: pr.id, _thread: source, fil, type, texte, ...extra });
    const lireFil = (source, fil, message) => agent('lire_fil', { _project: pr.id, _thread: source, fil, message });
    const attendreReveil = async (id, message) => {
      for (let i = 0; i < 50; i++) {
        const l = await lireFil(id, id);
        if (l.j.messages?.some(m => m.texte === `Réveil synthétique du message #${message}`)) return true;
        await pause(100);
      }
      return false;
    };
    const messages = [];
    for (const [type, source, dest, texte] of [
      ['question', idCoord, idFil, 'Quel est le résultat de la mesure ?'],
      ['reponse', idFil, idCoord, 'La mesure confirme le témoin.'],
      ['passation', idCoord, idFil, 'Reprends la relecture depuis le chapitre deux.'],
      ['statut', idFil, idCoord, 'Relecture du chapitre deux terminée.'],
      ['escalade', idFil, idCoord, 'Deux résultats se contredisent : quelle mesure retenir ?'],
    ]) {
      const repond_a = type === 'reponse' ? messages[0]?.id : undefined;
      const r = await ecrireFil(source, dest, type, texte, { repond_a });
      if (r.status !== 200 || !r.j.message_id) throw new Error(`Mesure G3 ${type} : ${JSON.stringify(r)}`);
      messages.push({ type, source, dest, texte, id: r.j.message_id, ...(repond_a ? { repond_a } : {}) });
      if (type !== 'statut') check(`G3 : le destinataire est réveillé pour ${type} avec le numéro du message`, await attendreReveil(dest, r.j.message_id));
    }
    const etat = await lireFil(idCoord, idCoord);
    check('G3 : le statut est lisible sans réveiller le coordinateur', etat.j.messages?.some(m => m.n === messages[3].id) &&
      !etat.j.messages?.some(m => m.texte.includes(`Lis ton message #${messages[3].id}`)));
    check('G3 : une réponse ne peut pas référencer un message reçu d’un autre fil', (await ecrireFil(idCoord, idFil, 'reponse', 'référence inversée', { repond_a: messages[0].id })).status === 404);
    check('G3 : type inconnu et transfert déguisé refusés', (await ecrireFil(idCoord, idFil, 'autre', 'non')).status === 400 &&
      (await ecrireFil(idCoord, idFil, 'statut', 'non', { passer_la_main: true })).status === 400);
    check('G3 : écriture inter-comptes, lignée incognito et lignée sensible refusées',
      (await ecrireFil(idCoord, idTiers, 'statut', 'non')).status === 404 &&
      (await ecrireFil(idCoord, idHerite, 'statut', 'non')).status === 404 &&
      (await ecrireFil(idCoord, idSensible, 'statut', 'non')).status === 403);
    const ordinaire = await ecrireFil(idFil, idCoord, undefined, 'Relais témoin sans type');
    check('G3 : le relais sans type reste compatible', ordinaire.status === 200 && (await lireFil(idCoord, idCoord)).j.messages?.some(m => m.texte.includes('Relais témoin sans type') && !m.message_fil));
    await arreter();
    srv = demarrer();
    if (!await attendreServeur(B + '/api/login/etat')) throw new Error('redémarrage G3 indisponible');
    for (const { id, source, dest, type, texte, repond_a } of messages) {
      const page = await lireFil(dest, dest), detail = await lireFil(dest, dest, String(id));
      const metadonnees = { type, source, ...(repond_a ? { repond_a } : {}) };
      const occurrences = page.j.messages?.filter(m => m.n === id) || [];
      check(`G3 : ${type} lisible une fois après redémarrage dans la liste et par numéro`, occurrences.length === 1 &&
        JSON.stringify(occurrences[0].message_fil) === JSON.stringify(metadonnees) &&
        JSON.stringify(detail.j.message?.message_fil) === JSON.stringify(metadonnees) && detail.j.message.texte.includes(texte));
    }
  } finally { await arreter(); }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
