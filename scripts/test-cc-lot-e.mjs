// Lot E (30/11) — Jacquard se comporte comme les projets Claude Code — sans aucun appel réel (faux fournisseur, base temporaire) :
//  1. règles de parole : au plus 2 messages d'avancement, l'agent est prévenu, les suivants sont retirés de la réponse ;
//  2. cartes de décision : le fil continue sur l'option recommandée, seul l'irrémédiable attend, réponse différente → adapte ;
//  3. une ligne par fil dans la conversation principale (fini, bloqué), regroupées, sans réveiller le coordinateur ;
//  4. réveils par condition (fin d'un fil, réponse à Qn, tâche, délai maximal) et mise de côté avec rappel ;
//  5. titre par le but, fil résolu tout seul quand rien n'attend, rouvert au tour suivant.
// Usage : node --no-warnings scripts/test-cc-lot-e.mjs
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const attendre = async (cond, s = 20) => { for (let i = 0; i < s * 20; i++) { const v = cond(); if (v) return v; await pause(50); } return cond(); };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-lot-e-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const P = await imp('parole.mjs');
const C = await imp('cycle-fil.mjs');
const D = await imp('decision.mjs');
const V = await imp('reveils.mjs');
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const YAML = (await import('yaml')).default;

try {
  // ======================= 1. Règles de parole (fonctions pures) =======================
  {
    const p = P.createParoleTour();
    p.texte('Je regarde le dossier.'); check('Parole : 1er avancement diffusé', p.texte('').diffuser === true); p.outil();
    p.texte('Je lance les tests.'); const r2 = p.outil();
    check('Parole : au 2e avancement, l’agent est prévenu (une fois)', r2 === 'prevenir');
    check('Parole : au-delà, le texte n’est plus diffusé en direct', p.texte('Encore un point d’étape.').diffuser === false);
    check('Parole : … et le 3e avancement ne déclenche pas de 2e avis', p.outil() === null);
    p.texte('Tu veux la version courte ?'); check('Parole : une vraie question à l’utilisateur est diffusée et jamais retirée', p.texte('').diffuser === true); p.outil();
    p.texte('Résultat : 3 fichiers corrigés.');
    const out = 'Je regarde le dossier.\n\nJe lance les tests.\n\nEncore un point d’étape.\n\nTu veux la version courte ?\n\nRésultat : 3 fichiers corrigés.';
    const r = p.replier(out);
    check('Parole : la réponse enregistrée garde 2 avancements, la question et le résultat, sans le 3e avancement', !/Encore un point/.test(r) && /Je lance les tests/.test(r) && /version courte \?/.test(r) && /Résultat : 3 fichiers/.test(r), r);
    check('Parole : état { avancement: 2, replies: 1 }', JSON.stringify(p.etat()) === '{"avancement":2,"replies":1}', JSON.stringify(p.etat()));
    check('Parole : l’avis demande le silence jusqu’au résultat, sans récapitulatif', /Tais-toi maintenant jusqu'au résultat/.test(P.texteSilence()) && /sans récapitulatif/.test(P.texteSilence()));
    const socle = readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8'), local = readFileSync(join(ROOT, 'prompts', 'jacquard-local.md'), 'utf8');
    check('Socle commun : règles de parole, décision recommandée, réveils, titre et résolu (jacquard.md et version locale)', /at most 2 one-line progress messages/.test(socle) && /No recap/.test(socle) && /proposer_choix with the option you recommend/.test(socle) && /programmer_rappel/.test(socle) && /plan_du_fil action "titre"/.test(socle) && /marks itself resolved/.test(socle) && /at most 2 progress messages/.test(local));
  }

  // ======================= 2. Décisions (fonctions pures) =======================
  {
    const reversible = { question: 'Quel contenu pour essai.txt ?', options: [{ titre: 'bonjour' }, { titre: 'salut' }], attendre: true };
    const b1 = D.choixBloquant(reversible);
    check('Décision réversible : « attendre » refusé, le fil continue sur l’option recommandée', b1.attendre === false && b1.refuse_attente === true && b1.irremediable === false, JSON.stringify(b1));
    for (const q of ['Envoyer le mail à Paul ?', 'Supprimer définitivement le dossier ?', 'Payer l’abonnement (12 €) ?', 'Toucher au noyau (garde) ?', 'Mettre en service la version ?'])
      check(`Décision irrémédiable attend : « ${q} »`, D.choixBloquant({ question: q, options: [{ titre: 'oui' }, { titre: 'non' }], attendre: true }).attendre === true);
    check('Décision : irremediable: true de l’agent suffit', D.choixBloquant({ question: 'A ou B ?', options: [{ titre: 'A' }, { titre: 'B' }], attendre: true, irremediable: true }).attendre === true);
    check('Décision : « regarde » ne passe pas pour « garde »', D.choixIrremediable({ question: 'Je regarde le fichier A ou B ?' }) === false);
    const ch = { question: 'Quel contenu ?', options: [{ titre: 'bonjour' }, { titre: 'salut' }], recommande: 1, continue_sur: 1 };
    const s1 = D.suiteReponseChoix(ch, { option: 1 }), s2 = D.suiteReponseChoix(ch, { option: 2 }), s3 = D.suiteReponseChoix(ch, { option: 1, precision: 'avec un point' });
    check('Réponse = option déjà suivie : le fil n’est pas réveillé', s1.action === 'rien' && s1.reponse === 'Mon choix : 1. bonjour', JSON.stringify(s1));
    check('Réponse = autre option : le fil est réveillé avec son choix et la consigne d’adapter', s2.action === 'reveiller' && /Mon choix : 2\. salut/.test(s2.texte) && /continué sur l'option 1 « bonjour »/.test(s2.texte) && /Adapte/.test(s2.texte), s2.texte);
    check('Réponse avec précision : réveillé', s3.action === 'reveiller');
    check('Réponse vide refusée', !!D.suiteReponseChoix(ch, {}).error);
  }

  // ======================= 5a. Titre par le but (fonctions pures) =======================
  {
    const cas = [['Crée le fichier essai.txt avec bonjour dedans', /^Créer le fichier essai\.txt$/], ['peux-tu corriger le bug de la page Réglages stp', /^Corriger le bug/], ['Je voudrais que tu résumes mes mails non répondus', /^Résumer mes mails/],
      ['Jacquard, mets à jour le README du projet robot', /^Mettre à jour le README$/], ['fais-moi un plan de révision pour le partiel', /^Faire un plan de révision/], ['Essai du banc, sois bref. Crée un petit fichier lot-e.txt. Le contenu est à choisir', /^Créer un petit fichier lot-e\.txt$/]];
    for (const [t, re] of cas) { const x = C.titreParBut(t); check(`Titre par le but : « ${t.slice(0, 40)}… » → « ${x} »`, re.test(x) && x.split(/\s+/).length <= 7, x); }
    check('Titre : une question garde ses premiers mots', C.titreParBut('Où en est le projet TP4 ?') === 'Où en est le projet TP4');
    check('Titre valide : 2 à 8 mots, 60 caractères', C.titreValide('Corriger la page Réglages') && !C.titreValide('Corriger') && !C.titreValide('un deux trois quatre cinq six sept huit neuf dix'));
    check('Phrase de résultat : première phrase, sans mise en forme ni « Statut »', C.phraseResultat("**C'est fait** : le fichier `a.txt` contient bonjour. Il est rangé.\n\nStatut : TERMINÉ") === "C'est fait : le fichier a.txt contient bonjour.");
    check('Ligne de fil : « Fil « X » : résultat — [ouvrir](…) »', C.ligneFil({ titre: 'Créer essai.txt', phrase: 'Fichier créé.', lien: '#/p/j/t/1' }) === 'Fil « Créer essai.txt » : Fichier créé. — [ouvrir](#/p/j/t/1)');
    check('Ligne de fil bloqué : la demande', /bloqué, attend ta réponse \(Q7 : Valider \?\)/.test(C.ligneFil({ titre: 'X', etat: 'bloque', demande: { id: 7, titre: 'Valider ?' } })));
    check('Non résolu : demandes, réveils, sous-fils, question', C.raisonsNonResolu({ statut: { statut: 'termine', titre: 'Terminé' }, demandes: 1, reveils: 1, enfants: 1, question: true }).length === 4 && C.raisonsNonResolu({ statut: { statut: 'termine', titre: 'Terminé' } }).length === 0);
  }

  // ======================= 4a. Réveils (fonctions pures) =======================
  {
    check('Attente : { fil }, { reponse: "Q12" }, { tache: "#3" }, « Q5 » en texte', V.lireAttente({ fil: 'abcd-1234' }).condition?.fil === 'abcd-1234' && V.lireAttente({ reponse: 'Q12' }).condition?.reponse === 12 && V.lireAttente({ tache: '#3' }).condition?.tache === 3 && V.lireAttente('Q5').condition?.reponse === 5);
    check('Attente : deux conditions ou une inconnue refusées', !!V.lireAttente({ fil: 'abcd', reponse: 1 }).error && !!V.lireAttente({ heure: 3 }).error);
    const now = Date.parse('2026-11-30T12:00:00Z');
    check('Quand : « dans 3 jours », « dans 2 semaines », heure de Paris', V.lireQuand('dans 3 jours', now).getTime() === now + 3 * 86400e3 && V.lireQuand('dans 2 semaines', now).getTime() === now + 14 * 86400e3 && V.lireQuand('2026-12-01T08:00', now).toISOString() === '2026-12-01T07:00:00.000Z');
  }

  // ======================= Moteur réel + faux fournisseur =======================
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'e.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
    db.raw.exec(`CREATE TABLE IF NOT EXISTS orch_file (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL UNIQUE)`);
  V.initReveils(db);
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  let script = [];
  const vus = [];
  const faux = {
    id: 'claude', nom: 'Faux Claude', type: 'faux-claude', supportsHistory: true, modele_defaut: 'm', status: async () => ({ ok: true }),
    async *chat(o) { vus.push(String(o.history?.at(-1)?.content || '')); for (const ev of script) { if (ev.pause) await pause(ev.pause); else yield ev; } yield { type: 'done', usage: {} }; },
  };
  const prov = { claude: faux };
  const contexte = createContexte({ root: ROOT, projetsDir: join(process.env.JACQUARD_TEST_DIR, 'projets'), db, getRegles: () => regles });
  const runner = createRunner({ db, archive: createArchive({ localDir: join(process.env.JACQUARD_TEST_DIR, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: Object.values(prov), byId: prov }), root: ROOT, token: 'x', port: 1, reglages: () => ({ fin: { actif: false } }) });
  const meta = m => { try { return JSON.parse(m.meta || '{}'); } catch { return {}; } };
  const assist = tid => db.listMessages(tid).filter(m => m.role === 'assistant');
  const proj = db.createProject({ name: 'Essai lot E', niveau: 'edition' });
  const principal = db.coordinatorThread('jacquard');
  const deltas = []; runner.bus.on('ev', ev => { if (ev.type === 'delta') deltas.push(ev); });

  // ---- 1. Parole dans un vrai tour : 4 avancements → 2 gardés, prévenu, le reste retiré ; titre par le but ----
  script = [
    { type: 'text', text: 'Je regarde le dossier.' }, { type: 'tool', id: 't1', name: 'Read', input: { file_path: 'a' } }, { type: 'tool_result', id: 't1', text: 'ok' },
    { type: 'text', text: '\n\nJe lis le fichier.' }, { type: 'tool', id: 't2', name: 'Read', input: { file_path: 'b' } }, { type: 'tool_result', id: 't2', text: 'ok' },
    { type: 'text', text: '\n\nPoint d’étape bavard.' }, { type: 'tool', id: 't3', name: 'Read', input: { file_path: 'c' } }, { type: 'tool_result', id: 't3', text: 'ok' },
    { type: 'text', text: '\n\nEncore du bavardage.' }, { type: 'tool', id: 't4', name: 'Read', input: { file_path: 'd' } }, { type: 'tool_result', id: 't4', text: 'ok' },
    { type: 'text', text: '\n\nLe fichier contient trois lignes.' },
  ];
  const f1 = db.createThread({ project_id: proj.id });
  await runner.runTurn({ thread: db.getThread(f1.id), sel: 'claude:m', author: 'proprio', text: 'Peux-tu lire le fichier notes.txt et compter ses lignes ?' });
  const m1 = assist(f1.id).at(-1), pm = meta(m1).parole || {};
  check('Parole (moteur) : la réponse garde 2 avancements et le résultat, sans les 2 suivants', /Je regarde le dossier/.test(m1.content) && /Je lis le fichier/.test(m1.content) && !/bavard/.test(m1.content) && /trois lignes/.test(m1.content), m1.content);
  check('Parole (moteur) : meta.parole = 2 avancements, 2 repliés (gardés)', pm.avancement === 2 && pm.replies === 2 && /Point d’étape bavard/.test((pm.retires || []).join(' ')), JSON.stringify(pm));
  check('Parole (moteur) : les avancements repliés ne sont pas diffusés en direct', !deltas.some(d => d.thread_id === f1.id && /bavard/.test(d.text)) && deltas.some(d => d.thread_id === f1.id && /Je lis le fichier/.test(d.text)));
  const titre1 = db.getThread(f1.id).title;
  check('Titre par le but dès le premier message (sans modèle)', titre1 === 'Lire le fichier notes.txt', titre1);

  // ---- 5. Résolu tout seul, ligne au coordinateur, rouvert ----
  const cycle = C.createCycleFil({ db, runner, attenteMs: 10 });
  const r1 = cycle.finDeTour(f1.id, { long: true });
  check('Fil fini sans rien en attente : résolu tout seul', r1?.resolu === true && !!db.getThread(f1.id).resolu_le, JSON.stringify(r1));
  const lp = db.listMessages(principal.id).at(-1);
  check('Conversation principale : une ligne « Fil « titre » : résultat », sans réveiller (aucun tour lancé)', lp && /^Fil « Lire le fichier notes\.txt » : Le fichier contient trois lignes\./.test(lp.content) && meta(lp).resumes_fils?.[f1.id] && meta(lp).action === false && !runner.running.has(principal.id), lp?.content);
  // Un 2e fil qui finit : regroupé dans le MÊME message ; le même fil remplace sa ligne.
  script = [{ type: 'text', text: 'Fichier créé : `essai.txt` contient bonjour.' }];
  const f2 = db.createThread({ project_id: proj.id });
  await runner.runTurn({ thread: db.getThread(f2.id), sel: 'claude:m', author: 'proprio', text: 'Crée le fichier essai.txt avec bonjour' });
  cycle.finDeTour(f2.id, { long: true });
  const lp2 = db.listMessages(principal.id).at(-1);
  check('Deux fils finis d’affilée : regroupés dans UN message (2 lignes)', lp2.id === lp.id && lp2.content.split('\n').length === 2 && /Fil « Créer le fichier essai\.txt » : Fichier créé/.test(lp2.content), lp2.content);
  check('Réponse courte sans changement d’état (L’utilisateur suit en direct) : pas de nouvelle ligne', (() => { const n0 = db.listMessages(principal.id).at(-1).content; const r = cycle.finDeTour(f2.id, { long: false }); return r.ligne === null && db.listMessages(principal.id).at(-1).content === n0; })());
  check('Tour court qui résout le fil : la ligne est écrite quand même (banc réel 30/11)', (() => { db.raw.prepare('UPDATE threads SET resolu_le = NULL WHERE id = ?').run(f2.id); const r = cycle.finDeTour(f2.id, { long: false }); return !!r.ligne && r.resolu; })());
  // Rouvert dès qu'un tour commence.
  check('Rouvert quand un nouveau tour commence (L’utilisateur écrit dedans)', cycle.rouvrir(f1.id) === true && !db.getThread(f1.id).resolu_le);
  // Demande ouverte : pas résolu, ligne « bloqué ».
  db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, cree_le) VALUES ('perm:1', 'permission', ?, 'Écrire hors du dossier ?', ?)`).run(f1.id, new Date().toISOString());
  const qid = db.raw.prepare(`SELECT id FROM demandes WHERE cle = 'perm:1'`).get().id;
  const r3 = cycle.finDeTour(f1.id, { long: false });
  check('Demande d’accord ouverte : pas résolu, ligne « bloqué, attend ta réponse (Qn) » même pour un tour court', r3.resolu === false && r3.etat === 'bloque' && new RegExp(`bloqué, attend ta réponse \\(Q${qid}`).test(r3.ligne || ''), JSON.stringify(r3));
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue' WHERE id = ?`).run(qid);
  // Carte de décision NON bloquante : pas « bloqué », mais pas résolu tant qu'elle est ouverte.
  const mq = db.addMessage({ thread_id: f2.id, role: 'user', author: 'jacquard', content: '❓ Quel contenu ?', meta: { choix: { question: 'Quel contenu ?', options: [{ titre: 'a' }, { titre: 'b' }], recommande: 1, continue_sur: 1 } } });
  db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, detail, cree_le) VALUES (?, 'choix', ?, 'Quel contenu ?', ?, ?)`).run(`choix:${mq.id}`, f2.id, JSON.stringify({ message: mq.id }), new Date().toISOString());
  db.raw.prepare(`UPDATE threads SET resolu_le = NULL WHERE id = ?`).run(f2.id);
  const r4 = cycle.finDeTour(f2.id, { long: true });
  check('Carte de décision non bloquante ouverte : « fini » (pas bloqué), question ouverte signalée, pas résolu', r4.etat === 'fini' && r4.resolu === false && /question ouverte Q\d+ : le fil a continué sur l'option recommandée/.test(r4.ligne || ''), JSON.stringify(r4));
  // Réponse qui finit par une question : pas résolu.
  script = [{ type: 'text', text: 'J’ai deux pistes. Tu préfères la A ou la B ?' }];
  const f3 = db.createThread({ project_id: proj.id });
  await runner.runTurn({ thread: db.getThread(f3.id), sel: 'claude:m', author: 'proprio', text: 'Trouve une piste' });
  const r5 = cycle.finDeTour(f3.id, { long: true });
  check('Réponse qui pose une question : pas résolu, ligne « bloqué » avec la question', r5.resolu === false && r5.etat === 'bloque' && /la A ou la B \?/.test(r5.ligne || ''), JSON.stringify(r5));
  // Titre changé par l'agent (plan_du_fil action « titre »).
  check('Titre changé par l’agent : contrôlé (but en 3 à 6 mots)', C.titrerFil({ db, runner }, f3.id, 'Choisir une piste de recherche').ok && db.getThread(f3.id).title === 'Choisir une piste de recherche' && !!C.titrerFil({ db, runner }, f3.id, 'x').error && !!C.titrerFil({ db, runner }, principal.id, 'Renommer la conversation principale').error);
  // Fil lancé par la conversation principale : pas de ligne (son compte rendu lui revient déjà).
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(principal.id, f3.id);
  check('Fil lancé par la conversation principale : pas de ligne en double', cycle.concerne(db.getThread(f3.id)) === false && cycle.concerne(db.getThread(f2.id)) === true);

  // ---- 4. Réveils par condition et mise de côté ----
  const fa = db.createThread({ project_id: proj.id, title: 'Attendre un autre fil' });
  const cible = db.createThread({ project_id: proj.id, title: 'Fil attendu' });
  const pr = V.programmerReveil({ db, runner, b: { attendre: { fil: cible.id }, texte: 'relire son résultat' }, th: fa.id, from: proj.id });
  check('programmer_rappel attendre { fil } : accepté, délai maximal 30 jours, consigne de finir le tour', pr.status === 200 && pr.corps.attendre?.fil === cible.id && /Termine ton tour maintenant/.test(pr.corps.info), JSON.stringify(pr));
  check('Pas de réveil tant que le fil attendu n’a pas fini', V.verifierReveils({ db, runner }).length === 0);
  const relances = []; const runTurn0 = runner.runTurn; runner.runTurn = o => { relances.push(o); return Promise.resolve({}); };
  await pause(5);
  db.addMessage({ thread_id: cible.id, role: 'assistant', author: 'claude', content: 'Analyse finie : 2 bugs trouvés.' });
  const fv = V.verifierReveils({ db, runner });
  check('Fil attendu fini → le fil qui attend est réveillé par le serveur, avec le résultat', fv.length === 1 && fv[0].remplie && relances.length === 1 && relances[0].thread.id === fa.id && /a fini.*2 bugs trouvés/.test(relances[0].text), JSON.stringify({ fv, t: relances[0]?.text }));
  check('Réveil fait une seule fois', V.verifierReveils({ db, runner }).length === 0);
  // Réponse de l’utilisateur à Qn.
  db.raw.prepare(`INSERT INTO demandes(cle, type, thread_id, titre, cree_le) VALUES ('q:2', 'question', ?, 'Quel nom ?', ?)`).run(fa.id, new Date().toISOString());
  const q2 = db.raw.prepare(`SELECT id FROM demandes WHERE cle = 'q:2'`).get().id;
  V.programmerReveil({ db, runner, b: { attendre: { reponse: `Q${q2}` } }, th: fa.id });
  check('Attente d’une réponse : rien tant que Q est ouverte', V.verifierReveils({ db, runner }).length === 0);
  db.raw.prepare(`UPDATE demandes SET statut = 'repondue', reponse = 'Robo' WHERE id = ?`).run(q2);
  const fq = V.verifierReveils({ db, runner });
  check('Réponse de l’utilisateur → réveil avec sa réponse', fq.length === 1 && new RegExp(`Q${q2}.*repondue — Robo`).test(relances.at(-1).text), relances.at(-1)?.text);
  // Tâche.
  db.raw.prepare(`INSERT INTO tasks(project_id, titre, consigne, etat, created_at, updated_at) VALUES (?, 'Vérifier', 'vérifier', 'en_cours', datetime(), datetime())`).run(proj.id);
  const tk = db.raw.prepare(`SELECT MAX(id) id FROM tasks`).get().id;
  V.programmerReveil({ db, runner, b: { attendre: { tache: tk } }, th: fa.id });
  check('Attente d’une tâche : rien tant qu’elle tourne', V.verifierReveils({ db, runner }).length === 0);
  db.raw.prepare(`UPDATE tasks SET etat = 'fait' WHERE id = ?`).run(tk);
  check('Tâche finie → réveil', V.verifierReveils({ db, runner }).length === 1 && /tâche #\d+ .* « fait »/.test(relances.at(-1).text));
  // Délai maximal atteint sans la condition.
  const autre = db.createThread({ project_id: proj.id, title: 'Jamais fini' });
  V.programmerReveil({ db, runner, b: { attendre: { fil: autre.id }, quand: 'dans 1 minute' }, th: fa.id });
  const tard = V.verifierReveils({ db, runner, now: Date.now() + 2 * 60e3 });
  check('Délai maximal atteint : réveil quand même, en le disant', tard.length === 1 && !tard[0].remplie && /délai d'attente atteint/.test(relances.at(-1).text));
  // Mise de côté avec rappel.
  const fc = db.createThread({ project_id: proj.id, title: 'Préparer le dossier de stage' });
  const dc = V.programmerReveil({ db, runner, b: { de_cote: true, quand: 'dans 3 jours' }, th: fc.id });
  check('Mettre de côté avec rappel dans 3 jours : fil marqué « de côté »', dc.status === 200 && dc.corps.de_cote && Date.parse(db.getThread(fc.id).de_cote_jusqua) > Date.now() + 2.9 * 86400e3, JSON.stringify(dc));
  check('Fil de côté : ni résolu ni « bloqué » (état « de côté »)', (() => { db.addMessage({ thread_id: fc.id, role: 'assistant', author: 'claude', content: 'Je le mets de côté.' }); const e = cycle.etatFin(fc.id); return e.resolu === false && e.etat === 'de_cote'; })());
  const rap = V.verifierReveils({ db, runner, now: Date.now() + 3 * 86400e3 + 60e3 });
  const mr = db.listMessages(fc.id).at(-1);
  check('3 jours plus tard : rappel dans le fil, plus « de côté », sans relancer d’agent', rap.length === 1 && /^⏰ Rappel : Reprendre ce fil mis de côté/.test(mr.content) && !db.getThread(fc.id).de_cote_jusqua && relances.length === 4, JSON.stringify({ rap, c: mr.content, n: relances.length }));
  check('Programmer sans heure ni condition : refusé clairement', V.programmerReveil({ db, runner, b: { texte: 'x' }, th: fa.id }).status === 400);
  runner.runTurn = runTurn0;
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`);
}
process.exit(ko ? 1 : 0);
