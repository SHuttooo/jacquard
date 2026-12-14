// Garde-fous de fiabilité du 29/11 (audit, axes 1 et 5), sans aucun appel réel (faux fournisseurs, base temporaire) :
//  1. « Pas de fait sans preuve » pour les fils : détection d'une annonce, preuves lues par le serveur (git, tests),
//     verdict d'un petit modèle, badge, compte rendu au coordinateur, UNE relance au plus ;
//  2. compaction plus sûre : seconde passe, coupe-circuit, élagage seul, message de reprise.
// Usage : node --no-warnings scripts/test-preuve.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 600)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const attendre = async (cond, s = 15) => { for (let i = 0; i < s * 20; i++) { const v = cond(); if (v) return v; await pause(50); } return cond(); };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-preuve-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { annonceResultat, doitVerifier, lireVerdict, collecterPreuves, reglagesPreuve, ligneBadge, BADGE_OK, BADGE_KO, MARQUEUR_RELANCE, fichiersGitRecents } = await imp('preuve.mjs');
const { createFilContexte, MARQUEUR_COMPLEMENTS, MARQUEUR_REPRISE, reglagesCompaction } = await imp('fil-contexte.mjs');
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const { createOrchestration } = await imp('orchestration.mjs');
const YAML = (await import(pathToFileURL(join(ROOT, '..', '..', 'node_modules', 'yaml', 'dist', 'index.js')).href).catch(() => import('yaml'))).default;

try {
  // ======================= 1. Détection, verdict, preuves (fonctions pures) =======================
  for (const t of ["J'ai corrigé le bug dans runner.mjs, les tests passent.", "C'est fait : commit 4c74934 livré dans next.", 'Correctif livré. 17 tests OK.', '✓ Seconde passe ajoutée et testée.', 'La branche est en service depuis ce matin.'])
    check(`Annonce détectée : « ${t.slice(0, 40)} »`, annonceResultat(t));
  for (const t of ['Le fichier contient trois lignes et une fonction.', 'Veux-tu que je lance les tests maintenant ?', 'ok', 'Voici le plan proposé : 1) lire 2) modifier 3) tester.'])
    check(`Pas d'annonce : « ${t.slice(0, 40)} »`, !annonceResultat(t));
  const fil = { id: 'f', kind: 'fil', parent_thread_id: 'p', project_id: 'x' };
  const R0 = reglagesPreuve({});
  check('Fil délégué qui annonce : à vérifier', doitVerifier({ thread: fil, texte: "J'ai corrigé le bug.", reglages: R0 }));
  check('Simple réponse d\'un fil délégué : pas de contrôle', !doitVerifier({ thread: fil, texte: 'Le fichier contient trois lignes.', reglages: R0 }));
  check('Tâche (vérificateur à part), coordinateur, fil de l’utilisateur hors chantier : pas de contrôle',
    !doitVerifier({ thread: fil, task_id: 3, texte: "J'ai corrigé.", reglages: R0 }) && !doitVerifier({ thread: { ...fil, kind: 'coordinateur' }, texte: "J'ai corrigé.", reglages: R0 }) && !doitVerifier({ thread: { ...fil, parent_thread_id: null }, texte: "J'ai corrigé.", reglages: R0 }));
  check('Fil de chantier (jacquard-next) sans parent : contrôlé', doitVerifier({ thread: { ...fil, parent_thread_id: null }, chantier: true, texte: "J'ai corrigé et commité.", reglages: R0 }));
  check('Tour interrompu ou en erreur : pas de contrôle', !doitVerifier({ thread: fil, texte: "J'ai corrigé.", interrompu: 'delai', reglages: R0 }) && !doitVerifier({ thread: fil, texte: "J'ai corrigé.", erreur: true, reglages: R0 }));
  check('Réglage preuve.actif: false : rien n\'est contrôlé', !doitVerifier({ thread: fil, texte: "J'ai corrigé.", reglages: reglagesPreuve({ actif: false }) }));
  check('Modèles par défaut : Haiku puis Gemini Flash', R0.modeles.join() === 'claude:haiku,antigravity:flash');
  const v1 = lireVerdict('NON VÉRIFIÉ\nManque : la sortie des tests'), v2 = lireVerdict('**VÉRIFIÉ**\nManque : rien'), v3 = lireVerdict('{"verifie": false, "manque": "commit absent"}');
  check('Verdict lu : NON VÉRIFIÉ + manque', v1 && v1.verifie === false && v1.manque === 'la sortie des tests', JSON.stringify(v1));
  check('Verdict lu : VÉRIFIÉ (gras), « rien » → vide', v2 && v2.verifie === true && v2.manque === '', JSON.stringify(v2));
  check('Verdict lu : JSON accepté ; texte illisible → null', v3?.verifie === false && /commit/.test(v3.manque) && lireVerdict('peut-être') === null);
  check('Badges : ✓ Vérifié / ⚠ Non vérifié avec ce qui manque', ligneBadge(v2).includes(BADGE_OK) && ligneBadge(v1, { relance: true }).includes(BADGE_KO) && /relancé une fois/.test(ligneBadge(v1, { relance: true })));

  // Preuves lues dans un vrai dépôt git (temporaire)
  const depot = join(tmp, 'depot'); mkdirSync(depot);
  const envGit = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const g = (...a) => execFileSync('git', a, { cwd: depot, env: envGit, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let gitOk = true;
  try { g('init', '-q', '-b', 'master'); writeFileSync(join(depot, 'a.txt'), '1'); g('add', '.'); g('commit', '-q', '-m', 'premier'); } catch { gitOk = false; }
  if (gitOk) {
    const debut = new Date(Date.now() - 1000).toISOString();
    await pause(1100);
    writeFileSync(join(depot, 'b.mjs'), 'x'); g('add', '.'); g('commit', '-q', '-m', 'correctif du bug');
    // Un hash court tout en chiffres (≈ 4 % des cas) n'est pas lu comme un hash par collecterPreuves (exige lettre ET
    // chiffre) : le test échouait au hasard (suite NAS du 03/12). On refait le commit jusqu'à un hash mixte.
    let h = g('rev-parse', '--short', 'HEAD');
    for (let i = 0; i < 50 && !(/[a-f]/.test(h) && /\d/.test(h)); i++) { g('commit', '-q', '--amend', '-m', `correctif du bug (${i})`); h = g('rev-parse', '--short', 'HEAD'); }
    writeFileSync(join(depot, 'c.txt'), 'pas commité');
    const p = collecterPreuves({ texte: `C'est fait : commit ${h}, et aussi deadbeef1`, dossierGit: depot, racine: depot, debut,
      outils: [{ name: 'Bash', input: { command: 'node --no-warnings scripts/test-preuve.mjs' } }, { name: 'Write', fichier: 'b.mjs' }],
      extraits: [{ type: 'tests', commande: 'node scripts/test-preuve.mjs', sortie: '…\n12 OK, 0 ÉCHEC' }] });
    check('Preuves : commit fait pendant le tour lu dans git', p.includes('correctif du bug') && /Commits faits pendant ce tour/.test(p), p);
    check('Preuves : fichier non commité signalé', /non commités : 1/.test(p) && p.includes('c.txt'), p);
    check('Preuves : hash cité vérifié (existe, en service) ; hash inventé introuvable', new RegExp(`${h}.*EN SERVICE`).test(p) && /deadbeef1 : INTROUVABLE/.test(p), p);
    check('Preuves : sortie de tests du tour et fichiers écrits', p.includes('12 OK, 0 ÉCHEC') && /1 lancement\(s\) de tests/.test(p) && p.includes('b.mjs'), p);
    mkdirSync(join(depot, 'donnees'), { recursive: true }); writeFileSync(join(depot, 'donnees', 'presentation-v3.pdf'), '%PDF-1.7');
    const pf = collecterPreuves({ texte: 'Prête : `donnees/presentation-v3.pdf`, et aussi script-oral.pdf ; voir ../../etc/passwd.txt', dossierGit: depot, debut });
    check('Preuves : fichier cité produit sans Write (script, conversion) vu « écrit pendant ce tour » ; fichier inventé introuvable ; rien hors du dossier', /donnees\/presentation-v3\.pdf : existe .*ÉCRIT PENDANT CE TOUR/.test(pf) && /script-oral\.pdf : INTROUVABLE/.test(pf) && /passwd\.txt : INTROUVABLE/.test(pf), pf);
    const pl = collecterPreuves({ texte: 'Fait : [fil](#/p/jacquard/t/9e337a95-916a-4823-a843-6c60a31a3df6) et https://x.fr/abc1234def', dossierGit: depot, racine: depot, debut });
    check('Preuves : un identifiant de fil ou une adresse ne passe pas pour un commit introuvable', !/9e337a95 : INTROUVABLE|abc1234def : INTROUVABLE/.test(pl), pl);
    const avant = collecterPreuves({ texte: "J'ai corrigé.", dossierGit: depot, debut: new Date(Date.now() + 60e3).toISOString() });
    check('Preuves : aucun commit pendant le tour → « AUCUN »', /Commits faits pendant ce tour : AUCUN/.test(avant), avant);
    const fr = fichiersGitRecents(depot, 5).map(x => x.chemin);
    check('Derniers fichiers touchés (git) : non commité d\'abord, puis derniers commits', fr[0].endsWith('c.txt') && fr.some(f => f.endsWith('b.mjs')), JSON.stringify(fr));
  } else console.log('(git indisponible : tests des preuves git sautés)');

  // ======================= 2. Moteur réel + faux fournisseur : badge, relance unique, compte rendu =======================
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'p.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const appels = { verif: 0, agent: 0, verifTextes: [] };
  const faux = {
    id: 'faux', nom: 'Faux', type: 'faux', local: true, supportsHistory: true, modele_defaut: 'm', status: async () => ({ ok: true }),
    async *chat({ history = [], systemPrompt = '' }) {
      const tout = history.map(h => h.content).join('\n');
      const dernier = history.at(-1)?.content || '';
      let r;
      if (/Tu contrôles une annonce/.test(systemPrompt)) { appels.verif++; appels.verifTextes.push(tout); r = /PREUVE-OK/.test(tout) ? 'VÉRIFIÉ\nManque : rien' : 'NON VÉRIFIÉ\nManque : la sortie réelle des tests'; }
      else { appels.agent++; r = dernier.includes(MARQUEUR_RELANCE) ? 'Sortie réelle : 12 tests OK (PREUVE-OK). C\'est fait.' : /QUESTION/.test(dernier) ? 'Le fichier contient trois lignes.' : "J'ai corrigé le bug, les tests passent. C'est fait."; }
      yield { type: 'text', text: r };
      yield { type: 'done', usage: { input_tokens: 100, output_tokens: 10 } };
    },
  };
  const prov = { faux };
  let reglages = { preuve: { modeles: ['faux:m'] } };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  let filEnPause = null;
  const runner = createRunner({ repriseSuspendue: t => !!t && t.id === filEnPause, db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov }), root: ROOT, token: 'x', port: 1, reglages: () => reglages });
  const proj = db.createProject({ name: 'Essai preuve', niveau: 'edition' });
  const parent = db.createThread({ project_id: proj.id, title: 'Parent' });
  const notes = [];
  const orch = createOrchestration({ db, runner, getRegles: () => ({ orchestration: { fils_simultanes: 2, fenetre_relais_s: 1 } }), notifier: (th, texte) => notes.push({ th, texte }) });
  const l = orch.lancer({ from: proj.id, th: parent.id, cible: proj, titre: 'Corriger le bug', consigne: 'Corrige le bug du runner et teste.', sel: 'faux:m' });
  const msgs = () => db.listMessages(l.fil);
  const meta = m => { try { return JSON.parse(m.meta || '{}'); } catch { return {}; } };
  await attendre(() => msgs().filter(m => m.role === 'assistant').length >= 2 && notes.length >= 2 && !runner.running.has(l.fil), 20);
  const reps = msgs().filter(m => m.role === 'assistant');
  check('Réponse non prouvée : badge « Non vérifié » + ce qui manque, sous la réponse', reps[0]?.content.includes(BADGE_KO) && /sortie réelle des tests/.test(reps[0]?.content), reps[0]?.content);
  check('meta.preuve enregistré (verifie: false, relance: true, preuves lues par le serveur)', meta(reps[0]).preuve?.verifie === false && meta(reps[0]).preuve?.relance === true && /Pendant ce tour/.test(meta(reps[0]).preuve?.preuves || ''), JSON.stringify(meta(reps[0]).preuve));
  check('Le contrôleur reçoit la réponse ET les preuves du serveur', /J'ai corrigé le bug/.test(appels.verifTextes[0] || '') && /Preuves rassemblées par le serveur/.test(appels.verifTextes[0] || ''));
  check('UNE relance automatique avec ce qui manque', msgs().filter(m => m.role === 'user' && m.author === 'jacquard' && m.content.startsWith(MARQUEUR_RELANCE)).length === 1 && msgs().some(m => m.content.startsWith(MARQUEUR_RELANCE) && /sortie réelle des tests/.test(m.content)));
  check('Après la relance : badge « Vérifié »', reps[1]?.content.includes(BADGE_OK) && meta(reps[1]).preuve?.verifie === true && meta(reps[1]).preuve?.apres_relance === true, reps[1]?.content);
  check('Compte rendu au coordinateur : « NON VÉRIFIÉ » dans l\'en-tête, relance annoncée', notes[0]?.th === parent.id && /a répondu — NON VÉRIFIÉ : la sortie réelle des tests/.test(notes[0]?.texte) && /relance ce fil une fois/.test(notes[0]?.texte), notes[0]?.texte);
  check('Puis le retour de la relance remonte : « vérifié ✓ »', /Suite du fil « Corriger le bug » \(après la relance pour la preuve\) — vérifié ✓/.test(notes[1]?.texte || ''), notes[1]?.texte);
  check('Coût borné : 2 contrôles (un par réponse annonçant un résultat), 2 tours d\'agent', appels.verif === 2 && appels.agent === 2, JSON.stringify({ v: appels.verif, a: appels.agent }));
  check('Contrôles comptés à part (runs kind « verification » du fil)', db.raw.prepare(`SELECT COUNT(*) n FROM runs WHERE thread_id = ? AND kind = 'verification'`).get(l.fil).n === 2);

  // Pas de boucle : la réponse à la relance reste non prouvée → pas de 2e relance.
  {
    const f2 = db.createThread({ project_id: proj.id, title: 'Sans preuve' });
    db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, f2.id);
    const avantV = appels.verif;
    const fauxNon = { ...faux, async *chat(o) { if (/Tu contrôles une annonce/.test(o.systemPrompt || '')) { appels.verif++; yield { type: 'text', text: 'NON VÉRIFIÉ\nManque : aucun commit' }; yield { type: 'done', usage: {} }; return; } yield* faux.chat(o); } };
    prov.faux = fauxNon;
    await runner.runTurn({ thread: db.getThread(f2.id), sel: 'faux:m', text: 'Fais le travail', author: 'jacquard' });
    await attendre(() => db.listMessages(f2.id).filter(m => m.role === 'assistant').length >= 2 && !runner.running.has(f2.id), 15);
    await pause(2500);
    const r2 = db.listMessages(f2.id);
    check('Pas de boucle : une seule relance même si la réponse suivante reste non prouvée', r2.filter(m => m.content.startsWith(MARQUEUR_RELANCE)).length === 1 && r2.filter(m => m.role === 'assistant').length === 2 && appels.verif - avantV === 2, JSON.stringify(r2.map(m => [m.role, m.author, m.content.slice(0, 50)])));
    check('Le 2e « non vérifié » ne relance pas (relance: false, apres_relance: true)', meta(r2.filter(m => m.role === 'assistant')[1]).preuve?.relance === false && meta(r2.filter(m => m.role === 'assistant')[1]).preuve?.apres_relance === true);
    prov.faux = faux;
  }
  // Deux tours du même lot : le manque établi du bac ne programme aucune relance de preuve.
  {
    const fil = db.createThread({ project_id: proj.id, title: 'Vérifier hors bac' });
    db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, fil.id);
    db.raw.exec('CREATE TABLE IF NOT EXISTS evolution_lots(task_id INTEGER, thread_id TEXT, etat TEXT)');
    db.raw.prepare("INSERT INTO evolution_lots VALUES (1, ?, 'travail')").run(fil.id);
    prov.faux = { ...faux, async *chat(o) {
      if (/Tu contrôles une annonce/.test(o.systemPrompt || '')) {
        yield { type: 'text', text: 'NON VÉRIFIÉ\nManque : Docker indisponible dans le bac' };
        yield { type: 'done', usage: {} };
      } else yield* faux.chat(o);
    } };
    for (let passage = 1; passage <= 2; passage++) {
      await runner.runTurn({ thread: db.getThread(fil.id), sel: 'faux:m', text: 'Relis le travail', author: 'jacquard' });
      await attendre(() => meta(db.listMessages(fil.id).filter(m => m.role === 'assistant').at(-1)).preuve?.en_cours !== true, 5);
      const messages = db.listMessages(fil.id);
      const preuve = meta(messages.filter(m => m.role === 'assistant').at(-1)).preuve;
      check('Contrôle de preuve à la porte au passage ' + passage, preuve?.a_la_porte && preuve.relance === false && !messages.some(m => m.content.startsWith(MARQUEUR_RELANCE)), preuve);
    }
    prov.faux = faux;
  }
  // La décision de pause peut arriver après le verdict, pendant le délai avant la relance.
  {
    const f = db.createThread({ project_id: proj.id, title: 'Pause de la reprise' });
    db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, f.id);
    const avant = appels.agent;
    const suspendre = ev => { if (ev.type === 'preuve_fin' && ev.thread_id === f.id) filEnPause = f.id; };
    runner.bus.on('ev', suspendre);
    await runner.runTurn({ thread: db.getThread(f.id), sel: 'faux:m', text: 'Corrige le bug', author: 'jacquard' });
    await attendre(() => filEnPause === f.id, 5);
    await pause(1800);
    check('La pause du fil suspend la relance du contrôleur de preuve', filEnPause === f.id && appels.agent === avant + 1);
    runner.bus.off('ev', suspendre); filEnPause = null;

  }
  // Simple question/réponse dans un fil délégué : aucun contrôle.
  {
    const f3 = db.createThread({ project_id: proj.id, title: 'Question' });
    db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, f3.id);
    const avantV = appels.verif;
    await runner.runTurn({ thread: db.getThread(f3.id), sel: 'faux:m', text: 'QUESTION : combien de lignes ?', author: 'jacquard' });
    await pause(300);
    check('Question/réponse simple : aucun contrôle, aucun badge', appels.verif === avantV && !db.listMessages(f3.id).some(m => /Vérifié|Non vérifié/.test(m.content)));
  }
  // Réglage coupé : aucun contrôle même sur une annonce.
  {
    reglages = { preuve: { actif: false, modeles: ['faux:m'] } };
    const f4 = db.createThread({ project_id: proj.id, title: 'Coupé' });
    db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, f4.id);
    const avantV = appels.verif;
    await runner.runTurn({ thread: db.getThread(f4.id), sel: 'faux:m', text: 'Corrige', author: 'jacquard' });
    await pause(300);
    check('preuve.actif: false (jacquard.yaml / local.yaml) : aucun contrôle', appels.verif === avantV && db.listMessages(f4.id).filter(m => m.role === 'assistant').length === 1);
    reglages = { preuve: { modeles: ['faux:m'] } };
  }

  // ======================= 3. Compaction : seconde passe, reprise, coupe-circuit, élagage =======================
  const projDir = join(process.env.JACQUARD_TEST_DIR, 'projc');
  const evs = [], acts = [];
  let modeResume = 'ok'; const appelsResume = { resume: 0, seconde: 0 };
  const petit = {
    id: 'petit', nom: 'Petit', type: 'faux', local: true, supportsHistory: true, status: async () => ({ ok: true }),
    async *chat({ systemPrompt = '' }) {
      if (/Tu relis un résumé/.test(systemPrompt)) { appelsResume.seconde++; yield { type: 'text', text: '- Chemin oublié : /volume1/x/oublie.mjs\n- Demande de l’utilisateur : « pas de push »' }; }
      else { appelsResume.resume++; if (modeResume === 'vide') { yield { type: 'text', text: '' }; } else yield { type: 'text', text: '## Demandes\nRésumé de base.' }; }
      yield { type: 'done', usage: {} };
    },
  };
  let rc = {};
  const fc = createFilContexte({ db, getRegles: () => ({ moteur: {} }), resolveChain: () => [{ provider: petit, model: 'p' }], contexte: { projectDir: () => projDir }, emit: e => evs.push(e), logActivity: a => acts.push(a),
    contexteProjet: () => 'FICHE-PROJET : but, état, décisions', reglages: () => rc, fichiersRecents: () => [{ chemin: '/chantier/server/recent.mjs', quand: new Date().toISOString() }] });
  check('Réglages de compaction par défaut : seconde passe, coupe-circuit 3, gain 10 %, élagage 20 k / 40 k', (() => { const r = reglagesCompaction({}); return r.seconde_passe && r.coupe_circuit === 3 && r.gain_min_pct === 10 && r.elagage_gain_min_tokens === 20000 && r.elagage_proteger_tokens === 40000; })());
  const tc = db.createThread({ project_id: 'jacquard', title: 'compaction' });
  const add = (role, author, content, metaM = null) => db.addMessage({ thread_id: tc.id, role, author, content, meta: metaM });
  for (let i = 0; i < 4; i++) { add('user', 'proprio', `Demande ${i}`); add('assistant', 'claude', `Réponse ${i} ` + 'z'.repeat(2000), { tools: [{ name: 'Write', fichier: `donnees/f${i}.md` }] }); }
  const c1 = await fc.compacter(tc.id, { declencheur: 'manuel' });
  check('Seconde passe : le résumé est COMPLÉTÉ (rubrique Compléments) avec ce qui manquait', c1.resume.includes(MARQUEUR_COMPLEMENTS) && c1.resume.includes('/volume1/x/oublie.mjs') && c1.resume.indexOf('Résumé de base') < c1.resume.indexOf(MARQUEUR_COMPLEMENTS), c1.resume.slice(0, 600));
  check('Reprise : fiche du projet + derniers fichiers touchés (chantier et outils), après la mémoire du fil', c1.resume.includes(MARQUEUR_REPRISE) && c1.resume.includes('FICHE-PROJET') && c1.resume.includes('/chantier/server/recent.mjs') && /f\d\.md/.test(c1.resume) && c1.resume.indexOf('### Mémoire du fil') < c1.resume.indexOf(MARQUEUR_REPRISE), c1.resume.slice(-900));
  check('Reprise : 5 fichiers au plus', (c1.resume.slice(c1.resume.indexOf(MARQUEUR_REPRISE)).match(/^- `/gm) || []).length <= 5);
  rc = { seconde_passe: false };
  const s0 = appelsResume.seconde;
  await fc.compacter(tc.id, { declencheur: 'manuel' });
  check('seconde_passe: false : pas de seconde passe', appelsResume.seconde === s0);
  rc = {};
  // Coupe-circuit : 3 résumés ratés d'affilée → arrêt, alerte, compteur en base ; plus rien n'est tenté ensuite.
  modeResume = 'vide';
  for (let i = 0; i < 3; i++) { add('user', 'proprio', `Encore ${i}`); add('assistant', 'claude', 'w'.repeat(3000)); await fc.compacter(tc.id, { declencheur: 'auto', tokens_avant: 500000 }).catch(() => {}); }
  const tcB = db.getThread(tc.id);
  check('Coupe-circuit : 3 échecs d\'affilée comptés en base, compaction auto coupée', tcB.compaction_echecs === 3 && !!tcB.compaction_coupee, JSON.stringify({ e: tcB.compaction_echecs, c: tcB.compaction_coupee }));
  check('Coupe-circuit : alerte dans l\'activité', acts.some(a => a.niveau === 'alerte' && /Compaction automatique arrêtée pour ce fil/.test(a.texte)));
  const r0 = appelsResume.resume;
  const cCoupe = await fc.compacter(tc.id, { declencheur: 'auto', tokens_avant: 500000 });
  check('Coupe-circuit : plus aucune tentative automatique (aucun appel de modèle)', cCoupe === null && appelsResume.resume === r0);
  check('etat() expose le coupe-circuit', !!fc.etat(tc.id).compaction_coupee && fc.etat(tc.id).compaction_echecs === 3);
  modeResume = 'ok';
  await fc.compacter(tc.id, { declencheur: 'manuel' });
  check('Un /compact manuel réussi réarme la compaction auto (compteur à 0)', db.getThread(tc.id).compaction_echecs === 0 && !db.getThread(tc.id).compaction_coupee);
  // Résumé « inutile » (gain < 10 %) : compté comme raté.
  add('user', 'proprio', 'Suite'); add('assistant', 'claude', 'v'.repeat(3000));
  await fc.compacter(tc.id, { declencheur: 'auto', tokens_avant: 1000 });
  check('Résumé inutile (gain < 10 %) compté comme raté', db.getThread(tc.id).compaction_echecs === 1, db.getThread(tc.id).compaction_echecs);

  // Élagage seul : vieilles sorties > 20 k tokens de gain et le fil élagué tient mot pour mot → pas de résumé.
  const te = db.createThread({ project_id: 'jacquard', title: 'élagage', provider: 'antigravity' });
  const addE = (role, content) => db.addMessage({ thread_id: te.id, role, author: role === 'user' ? 'proprio' : 'claude', content });
  addE('user', 'Montre la sortie');
  addE('assistant', 'Voici la sortie :\n```\n' + 'ligne de sortie\n'.repeat(6000) + '```\nFin VIEUX.');
  for (let i = 0; i < 3; i++) { addE('user', `Question ${i}`); addE('assistant', `Réponse récente ${i} ` + 'r'.repeat(20000)); }
  rc = { elagage_proteger_tokens: 10000 };
  const rE = appelsResume.resume;
  const ce = await fc.compacter(te.id, { declencheur: 'auto', tokens_avant: 800000 });
  const teB = db.getThread(te.id);
  check('Élagage seul : gain > 20 k tokens → aucune passe de résumé', ce === null && appelsResume.resume === rE && teB.elague_jusqua > 0, JSON.stringify({ ce, n: appelsResume.resume - rE, ej: teB.elague_jusqua }));
  const vueE = fc.texteVue(fc.vue(te.id), { budgetTokens: Infinity });
  check('Élagage seul : la vieille sortie est remplacée par un renvoi, les messages récents restent mot pour mot', /bloc de \d+ lignes élagué/.test(vueE) && vueE.includes('Fin VIEUX') && (vueE.match(/ligne de sortie/g) || []).length < 5 && vueE.includes('Réponse récente 2 ' + 'r'.repeat(20000)), vueE.slice(0, 300));
  check('Élagage seul : évènement visible dans le fil, comptée comme réussie', db.listMessages(te.id).some(m => m.role === 'evenement' && /allégé sans résumé/.test(m.content)) && db.getThread(te.id).compaction_echecs === 0);
  // Gain trop faible (< 20 k) : on résume normalement.
  const tf = db.createThread({ project_id: 'jacquard', title: 'petit gain', provider: 'antigravity' });
  db.addMessage({ thread_id: tf.id, role: 'user', author: 'proprio', content: 'Montre' });
  db.addMessage({ thread_id: tf.id, role: 'assistant', author: 'claude', content: 'Sortie :\n```\n' + 'l\n'.repeat(2000) + '```' });
  for (let i = 0; i < 2; i++) { db.addMessage({ thread_id: tf.id, role: 'user', author: 'proprio', content: `Q${i}` }); db.addMessage({ thread_id: tf.id, role: 'assistant', author: 'claude', content: 'r'.repeat(40000) }); }
  const rF = appelsResume.resume;
  const cf = await fc.compacter(tf.id, { declencheur: 'auto', tokens_avant: 800000 });
  check('Gain d\'élagage < 20 k tokens : résumé normal (avec seconde passe)', !!cf?.id && appelsResume.resume > rF && !db.getThread(tf.id).elague_jusqua, JSON.stringify({ id: cf?.id, ej: db.getThread(tf.id).elague_jusqua }));
  rc = {};
} catch (e) {
  ko++; console.log('ÉCHEC (exception)', e.stack);
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} OK, ${ko} ÉCHEC`);
process.exit(ko ? 1 : 0);
