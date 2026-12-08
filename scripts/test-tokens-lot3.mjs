// Lot 3 de l'audit tokens (07/12/2026) :
//   A. un pilote n'est plus réveillé à chaque compte rendu de sous-fil : un seul réveil quand son arbre a fini (ou après un
//      délai), tout de suite pour un échec / blocage / question, jamais pour un compte rendu vide, et un lot « rien de
//      nouveau » est rangé dans le fil sans tour de modèle (rien n'est perdu) ;
//   B. une session Codex n'est plus reprise sans fin (chaque relance relisait toute la session) : plafonds de reprise ;
//   C. classement de difficulté recalibré : le modèle fixe des textes de Jacquard n'est plus compté, une relance reste
//      « courant », les messages de l’utilisateur gardent les mêmes règles, les coordinateurs restent sur Opus.
// Base jetable, faux moteur, aucun modèle, aucun réseau.   node --no-warnings scripts/test-tokens-lot3.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { classerDifficulte, partieUtile, choisirAuto, allegerChaine } from '../server/difficulte.mjs';
import { decisionRepriseCumulee, statsSession, memeRelance, texteRepriseCumulee, SESSION_CUMULEE } from '../server/reprise-bornee.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-tokens-lot3-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// Faux moteur (comme test-controle-fils) : chaque tour attend qu'on le termine.
function fauxRunner(db) {
  const bus = new EventEmitter(); bus.setMaxListeners(50);
  const running = new Map(), tours = new Map(), activite = [];
  const emit = ev => bus.emit('ev', { at: new Date().toISOString(), ...ev });
  return {
    bus, running, emit, tours, activite,
    ajouterGardeArret: () => {}, retirerTachesFile: () => [], clearQueue: () => ({ ok: true }), stop: () => {},
    logActivity: a => activite.push(a),
    runTurn({ thread, text, author = 'jacquard' }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true);
      emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      db.addMessage({ thread_id: thread.id, role: 'user', author, content: text });
      return new Promise(res => {
        tours.set(thread.id, { finir: (contenu = 'fait') => {
          const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: contenu });
          running.delete(thread.id); tours.delete(thread.id);
          emit({ type: 'message', thread_id: thread.id, project_id: thread.project_id, message: m });
          emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false });
          res({ message: m });
        } });
      });
    },
  };
}

try {
  // ============================== A. Réveils regroupés (orchestration réelle, faux moteur) ==============================
  console.log('A. Réveils du pilote');
  const db = openDb(join(dir, 'a.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  const runner = fauxRunner(db);
  const notes = [];
  // Le vrai notifier (index.mjs › notifierParent → reveiller) réveille un fil délégué par un tour : on fait pareil pour les
  // fils intermédiaires (pour obtenir leur « suite »), et on note seulement pour les fils racines.
  const racines = new Set();
  const regles = { orchestration: { profondeur_max: 4, fils_simultanes: 6, fenetre_relais_s: 1, fenetre_relais_long_s: 3 } };
  const O = createOrchestration({ db, runner, getRegles: () => regles, machine: 'NAS',
    notifier: (th, texte, consigne, o = {}) => { notes.push({ th, texte, o }); if (!racines.has(th) && !o.ranger) runner.runTurn({ thread: db.getThread(th), text: texte, author: 'jacquard' }).catch(() => {}); } });
  const proj = db.createProject({ name: 'Études', kind: 'general', niveau: 'edition' });
  const nouvelleRacine = titre => { const r = db.createThread({ project_id: 'jacquard', title: titre }); db.addMessage({ thread_id: r.id, role: 'user', author: 'proprio', content: titre }); racines.add(r.id); return r; };
  const pour = th => notes.filter(n => n.th === th);
  const finir = (id, txt) => runner.tours.get(id)?.finir(txt);

  // A1. Pilote P → sous-pilote C → petit-fils G. C rend un résultat d'étape pendant que G travaille : P n'est PAS réveillé.
  const P = nouvelleRacine('Refaire l’exposé');
  const C = O.lancer({ from: 'jacquard', th: P.id, cible: proj, titre: 'Mener l’exposé v3', consigne: 'x' });
  const G = O.lancer({ from: proj.id, th: C.fil, cible: proj, titre: 'Diapos v3', consigne: 'x' });
  check('A1 arbre lancé : sous-pilote et petit-fils au travail', runner.running.has(C.fil) && runner.running.has(G.fil));
  finir(C.fil, 'J’ai lancé les diapos v3 ; je reviens avec le résultat.');
  await pause(1400); // fenêtre courte (1 s) dépassée
  check('A1 compte rendu sans urgence pendant que le petit-fils travaille : P pas réveillé (ni à 1 s)', pour(P.id).length === 0, pour(P.id));
  check('A1 …journal : « un seul réveil quand les fils encore au travail auront fini »', runner.activite.some(a => a.thread_id === P.id && /un seul réveil quand les fils encore au travail auront fini/.test(a.texte)), runner.activite.map(a => a.texte));
  // G finit → C est réveillé (son fils a rendu) → C rend sa suite → l'arbre de P a fini : UN réveil avec les deux comptes rendus.
  finir(G.fil, 'Les 31 diapos v3 sont faites.');
  await pause(100);
  check('A1 le petit-fils réveille son parent direct (le sous-pilote)', pour(C.fil).length === 1 && runner.running.has(C.fil), pour(C.fil).length);
  finir(C.fil, 'Les diapos v3 sont validées : 31 diapos, 29 min de notes.');
  await pause(150);
  const nP = pour(P.id);
  check('A1 fin de l’arbre : P réveillé UNE fois, avec les deux comptes rendus (étape + suite)', nP.length === 1 && /2 fils ont répondu/.test(nP[0].texte) && /lancé les diapos/.test(nP[0].texte) && /validées/.test(nP[0].texte) && !nP[0].o.ranger, nP.map(n => n.texte.slice(0, 200)));
  await pause(3200); // la longue fenêtre (3 s) ne réveille pas une seconde fois
  check('A1 …et pas une seconde fois à la fin du délai', pour(P.id).length === 1, pour(P.id).length);

  // A2. Délai borné : l'arbre travaille encore après fenetre_relais_long_s → le compte rendu part quand même (rien n'attend sans fin).
  const P2 = nouvelleRacine('Oral anglais');
  const C2 = O.lancer({ from: 'jacquard', th: P2.id, cible: proj, titre: 'Pilote oral', consigne: 'x' });
  const G2 = O.lancer({ from: proj.id, th: C2.fil, cible: proj, titre: 'Designer pptx', consigne: 'x' });
  finir(C2.fil, 'Le designer refait la diapo 7.');
  await pause(1500);
  check('A2 arbre encore au travail : pas de réveil avant le délai', pour(P2.id).length === 0);
  await pause(2000);
  check('A2 délai long atteint (3 s) : P2 réveillé une fois quand même (aucun message perdu)', pour(P2.id).length === 1 && /diapo 7/.test(pour(P2.id)[0].texte) && runner.running.has(G2.fil), pour(P2.id).length);

  // A3. Urgent : échec / blocage / besoin de l’utilisateur → réveil sans attendre la fin de l'arbre.
  const P3 = nouvelleRacine('Bourse');
  const C3 = O.lancer({ from: 'jacquard', th: P3.id, cible: proj, titre: 'Pilote bourse', consigne: 'x' });
  O.lancer({ from: proj.id, th: C3.fil, cible: proj, titre: 'Relevé ETF', consigne: 'x' });
  finir(C3.fil, 'Je suis bloqué : il me faut l’accord de l’utilisateur pour lire le compte (besoin de ton accord).');
  await pause(150);
  check('A3 compte rendu urgent (blocage, besoin d’accord) : réveil tout de suite malgré l’arbre au travail', pour(P3.id).length === 1 && !pour(P3.id)[0].o.ranger, pour(P3.id).length);

  // A4. Compte rendu vide : aucun réveil, journal.
  const P4 = nouvelleRacine('Exposé vide');
  const C4 = O.lancer({ from: 'jacquard', th: P4.id, cible: proj, titre: 'Fil muet', consigne: 'x' });
  finir(C4.fil, '   ');
  await pause(1500);
  check('A4 compte rendu vide : le parent n’est pas réveillé', pour(P4.id).length === 0, pour(P4.id));
  check('A4 …et le journal le dit', runner.activite.some(a => a.thread_id === P4.id && /Compte rendu vide/.test(a.texte)));

  // A5. « Rien de nouveau » : rangé dans le fil (ranger), pas de tour de modèle.
  const P5 = nouvelleRacine('Suivi exposé');
  const C5 = O.lancer({ from: 'jacquard', th: P5.id, cible: proj, titre: 'Pilote qui attend', consigne: 'x' });
  finir(C5.fil, 'Rien de nouveau : le pilote travaille encore sur les diapos.');
  await pause(150);
  check('A5 « rien de nouveau » : transmis avec ranger (rangé dans le fil, pas de tour)', pour(P5.id).length === 1 && pour(P5.id)[0].o.ranger === true && /Rien de nouveau/.test(pour(P5.id)[0].texte), pour(P5.id).map(n => n.o));

  // A6. Ancien comportement disponible : fenetre_relais_long_s: 0.
  regles.orchestration.fenetre_relais_long_s = 0;
  const P6 = nouvelleRacine('Ancien comportement');
  const C6 = O.lancer({ from: 'jacquard', th: P6.id, cible: proj, titre: 'Pilote 6', consigne: 'x' });
  O.lancer({ from: proj.id, th: C6.fil, cible: proj, titre: 'Petit-fils 6', consigne: 'x' });
  finir(C6.fil, 'Étape faite.');
  await pause(150);
  check('A6 fenetre_relais_long_s: 0 → réveil immédiat comme avant', pour(P6.id).length === 1, pour(P6.id).length);
  regles.orchestration.fenetre_relais_long_s = 3;

  // A6 bis. Parent coordinateur (conversation principale, Pilote) : rien n'est retenu (il range sans tour ; l’utilisateur voit le
  // résultat partiel tout de suite).
  const coord = db.coordinatorThread(proj.id); racines.add(coord.id);
  const K = O.lancer({ from: proj.id, th: coord.id, cible: proj, titre: 'Sous-fil du coordinateur', consigne: 'x' });
  O.lancer({ from: proj.id, th: K.fil, cible: proj, titre: 'Petit-fils du coordinateur', consigne: 'x' });
  finir(K.fil, 'Premier résultat partiel.');
  await pause(150);
  check('A6 bis parent coordinateur : compte rendu transmis tout de suite malgré l’arbre au travail', pour(coord.id).length === 1, pour(coord.id).length);
  for (const id of [...runner.tours.keys()]) finir(id, 'fin du test');
  await pause(100);
  db.raw.close?.();

  // A7. Branchement dans index.mjs : « ranger » range sans tour et sans compter dans la limite ; une suite prévue l'emporte.
  const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  const fRev = idx.slice(idx.indexOf('function reveiller('), idx.indexOf('function deliverMail('));
  check('A7 reveiller(ranger) : message rangé (automatique, range) sans runTurn, avant le compteur de réveils',
    /if \(ranger && !runner\.running\.has\(t\.id\)\)/.test(fRev) && fRev.indexOf('ranger && !runner') < fRev.indexOf('reveils.get(k)') && /range: true/.test(fRev.slice(fRev.indexOf('ranger && !runner'), fRev.indexOf('const k ='))) && !/runTurn/.test(fRev.slice(fRev.indexOf('ranger && !runner'), fRev.indexOf('const k ='))));
  const fNot = idx.slice(idx.indexOf('function notifierParent('), idx.indexOf('function notifierParent(') + 1500);
  check('A7 notifierParent : ranger seulement sans suite prévue ni réponse attendue', /if \(ranger && !suites\.length && !reveil\) return reveiller\(th, texte, 'jacquard', \{ ranger: true \}\)/.test(fNot));

  // ============================== B. Sessions Codex : plafonds de reprise ==============================
  console.log('B. Relances Codex');
  check('B0 Codex est un moteur à session cumulée ; Claude non', SESSION_CUMULEE.has('codex-cli') && !SESSION_CUMULEE.has('claude-cli'));
  const st = (o = {}) => ({ tours: 2, cumul: 1_000_000, dernier_ok: true, dernier_texte: 'Corrige le test', ...o });
  check('B1 petite session (1 M, 2 tours) : reprise normale', !decisionRepriseCumulee({ stats: st(), auto: true, texte: '(Vérification de preuve : Ce qui manque : x.. Apporte cette preuve)' }).neuve);
  const d2 = decisionRepriseCumulee({ stats: st({ cumul: 5_851_628 }), auto: true, texte: '(Tests rouges — relance 1/5 : …)' });
  check('B2 relance automatique d’une session à 5,9 M lus : session neuve (cas 17b291c5 du 07/12)', d2.neuve && /5,9 M/.test(d2.raison), d2);
  check('B3 même session, message de l’utilisateur (sous 8 M) : reprise normale', !decisionRepriseCumulee({ stats: st({ cumul: 5_851_628 }), auto: false, texte: 'et pour la crypto ?' }).neuve);
  check('B4 plafond absolu 8 M, même pour l’utilisateur', decisionRepriseCumulee({ stats: st({ cumul: 8_100_000 }), auto: false, texte: 'ok' }).neuve);
  check('B5 plafond de 8 tours dans la même session', decisionRepriseCumulee({ stats: st({ tours: 8 }), auto: false, texte: 'ok' }).neuve && !decisionRepriseCumulee({ stats: st({ tours: 7 }), auto: false, texte: 'ok' }).neuve);
  const rouge = n => `(Tests rouges — relance ${n}/5 : Jacquard a relancé lui-même les tests après ton tour, ils échouent. Commande : \`node scripts/test-x.mjs\` (code 1). Fin de la sortie :\n\`\`\`\nÉCHEC journal (12 s)\n\`\`\`)`;
  check('B6 même relance que la précédente (même commande, même sortie, autre numéro) : reconnue', memeRelance(rouge(1), rouge(2)) && !memeRelance(rouge(1), rouge(2).replace('ÉCHEC journal', 'ÉCHEC autre')) && !memeRelance('Corrige le test', rouge(1)));
  check('B7 …et la session repart neuve même petite', decisionRepriseCumulee({ stats: st({ dernier_texte: rouge(1) }), auto: true, texte: rouge(2) }).neuve);
  check('B8 réglages : seuils réglables, reprise_cumulee: false coupe tout',
    !decisionRepriseCumulee({ stats: st({ cumul: 5_000_000 }), auto: true, texte: 'x', reglages: { reprise_cumul_auto_k: 6000 } }).neuve
    && !decisionRepriseCumulee({ stats: st({ cumul: 9e6, tours: 20 }), auto: true, texte: 'x', reglages: { reprise_cumulee: false } }).neuve);
  check('B9 session non mesurée : reprise normale', !decisionRepriseCumulee({ stats: null, auto: true }).neuve);
  check('B10 phrase du journal : session neuve, rien n’est supprimé', /session neuve/.test(texteRepriseCumulee(d2)) && /rien n'est supprimé/.test(texteRepriseCumulee(d2)));
  {
    const { DatabaseSync } = await import('node:sqlite');
    const raw = new DatabaseSync(':memory:');
    raw.exec(`CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, session_id TEXT, input_tokens INTEGER, ok INTEGER, started_at TEXT);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, role TEXT, content TEXT, created_at TEXT)`);
    raw.prepare(`INSERT INTO messages(thread_id, role, content, created_at) VALUES ('F', 'user', '# Ton rôle : Débogueur', '2026-12-07T00:40:00Z'), ('F', 'user', ?, '2026-12-07T00:49:00Z')`).run(rouge(1));
    const ins = raw.prepare(`INSERT INTO runs(thread_id, session_id, input_tokens, ok, started_at) VALUES (?, ?, ?, 1, ?)`);
    ins.run('F', 'S', 5851628, '2026-12-07T00:40:01Z'); ins.run('F', 'S', 12280032, '2026-12-07T00:49:01Z'); ins.run('F', 'AUTRE', 99e6, '2026-12-07T00:50:00Z');
    const s = statsSession(raw, { threadId: 'F', sessionId: 'S' });
    check('B11 statsSession (base) : cumul = plus grand compteur de LA session, tours, texte du dernier tour', s?.tours === 2 && s.cumul === 12280032 && s.dernier_texte.startsWith('(Tests rouges'), s);
  }
  const run = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  const iCum = run.indexOf('decisionRepriseCumulee({'), iFroid = run.indexOf('filCtx.elaguerAFroid('), iPrompt = run.indexOf('let prompt = nouveau;');
  const lCum = run.slice(run.lastIndexOf('\n', iCum), run.indexOf('\n', iCum));
  check('B12 runner.mjs : décision avant le prompt, seulement pour les moteurs cumulés, seule cette session oubliée',
    iCum > 0 && iPrompt > iCum && iFroid > iCum && /SESSION_CUMULEE\.has\(provider\.type\)/.test(lCum) && /db\.clearProviderSession\(thread\.id, cleSession\(provider, model\)\)/.test(lCum) && /sess = null/.test(lCum) && /texteRepriseCumulee/.test(lCum) && /auto: newMsgs0\.every\(m => m\.author !== 'proprio'\)/.test(lCum));

  // ============================== C. Classement de difficulté recalibré ==============================
  console.log('C. Difficulté');
  const niv = (texte, o = {}) => classerDifficulte({ texte, ...o }).niveau;
  // Messages de l’utilisateur : mêmes règles qu'avant (partie utile = texte entier).
  const proprio = [
    ['salut', 'simple'], ['ok merci', 'simple'], ['quelle heure est-il ?', 'simple'],
    ['peux-tu me résumer ce mail et me proposer une réponse ?', 'courant'],
    ['Fais un audit complet de l’architecture de Jacquard, compare avec les harnais open source et propose un plan détaillé de refactorisation étape par étape.', 'difficile'],
    ['```\nTypeError: x is undefined\n    at f (server/runner.mjs:12:3)\n```\npourquoi ça plante ? corrige le bug et explique la cause, puis vérifie avec les tests', 'difficile'],
  ];
  for (const [t, attendu] of proprio) check(`C1 l’utilisateur « ${t.slice(0, 50).replace(/\n/g, ' ')} » → ${attendu}`, niv(t) === attendu && partieUtile(t) === t, classerDifficulte({ texte: t }));
  // Relances automatiques : « courant » quoi que contienne le modèle fixe.
  const preuve = '(Vérification de preuve : Jacquard a contrôlé ta dernière réponse avec les preuves qu’il peut lire lui-même (git, sorties de tests, livraison) et ne trouve pas la preuve de ce que tu annonces. Ce qui manque : preuve du passage des deux fiches au statut fait.. Apporte cette preuve (lance la commande et cite sa sortie réelle, commite, livre) OU corrige ton annonce (dis clairement ce qui n’est pas fait). Puis termine par un bilan court : fait (avec sa preuve) / reste à faire.)';
  check('C2 relance de preuve → courant (ancien classement : difficile)', niv(preuve) === 'courant' && classerDifficulte({ texte: preuve }).relance === true && partieUtile(preuve).startsWith('preuve du passage'), classerDifficulte({ texte: preuve }));
  check('C3 tests rouges → courant, seule la commande compte', niv(rouge(1) + '\n```\n' + 'x'.repeat(3000) + '\n```') === 'courant' && /^tests rouges `node scripts\/test-x\.mjs`$/.test(partieUtile(rouge(1))));
  check('C4 « Continue : étape suivante » et tour de file → courant', niv('Continue : étape suivante « Vérifier et commiter » (4/4 de ton plan). (Relance automatique de Jacquard : ton plan a encore des étapes non faites.)') === 'courant' && niv("C'est ton tour dans la file de déploiement : lot 5 « Auditer l’architecture de Jacquard ».") === 'courant');
  const relais = `↻ Suite du fil « Mener l'exposé v3 » (après le retour de ses propres fils) — modèle : Claude Opus 5.5 (vérifié) — [ouvrir le fil](#/p/x/t/251a8427-b021-4717-8997-1787a9306b28) :\n\nLes 31 diapos v3 existent, mais le contrôle final n'est pas prouvé : la conversion a été faite sans vérification.\n- point 1\n- point 2\n- point 3 ${'texte '.repeat(150)}`;
  check('C5 compte rendu de sous-fil (✓ / ↻) → courant, en-tête retiré', niv(relais) === 'courant' && !/ouvrir le fil/.test(partieUtile(relais)) && /Les 31 diapos/.test(partieUtile(relais)));
  const echec = `⚠️ Le fil « Migration » (projet X) a échoué — [ouvrir le fil](#/p/x/t/1) : la migration de la base a cassé la sécurité des accords ; il faut concevoir une stratégie de reprise et auditer l'architecture.`;
  check('C6 échec relayé (⚠️) : classé sur son contenu (pas plafonné)', niv(echec) === 'difficile', classerDifficulte({ texte: echec }));
  // Consigne de rôle : le modèle fixe ne compte plus, le but décide.
  const role = `# Ton rôle : Codeur\n\nTu es le CODEUR : un changement précis, propre, prouvé.\n\n1. Lis avant d'écrire : les fichiers, leurs tests (AGENTS.md, CLAUDE.md).\n2. Lance les tests existants AVANT.\n3. Le plus petit changement.\n4. Ajoute un test.\n\n## Compte rendu attendu\n- Preuve : commande de test et résultat chiffré.\n\n---\n\n`;
  check('C7 consigne de rôle + but simple → courant (avant : difficile, à cause du modèle fixe)', niv(role + '## But\nRenommer le libellé « Envoyer » en « Valider » dans web/attente.js.') === 'courant', classerDifficulte({ texte: role + '## But\nRenommer le libellé.' }));
  check('C8 consigne de rôle + vrai but difficile → reste difficile', niv(role + '## But\nRefactoriser l’architecture de l’orchestration : concevoir la migration du registre des pilotes, prouver qu’aucun compte rendu n’est perdu, optimiser la file. Détail dans server/orchestration.mjs et server/index.mjs.\n- a\n- b\n- c') === 'difficile');
  const suivi = '# Tâche #33 : Suivi de l’utilisateur — 2026-12-01 (spécialiste : resume)\n\nTiens le journal… sécurité, audit, preuve, code, écris.\n' + '- 20:29 ligne de Brut\n'.repeat(200);
  check('C9 tâche du spécialiste « resume » (routine) → au plus courant', niv(suivi, { kind: 'tache', tache: true }) === 'courant');
  check('C10 aucune relance ne tombe en « simple »', niv('(Compte rendu ci-dessus. Suite prévue : ok)') === 'courant' && niv('[Demande Q86 validée par l’utilisateur] Refais maintenant EXACTEMENT cette action.') === 'courant');
  // Coordinateurs et décisions restent sur Opus.
  const a = await choisirAuto('claude:auto', { texte: preuve, kind: 'coordinateur', role: 'coordination', providers: { claude: {} } });
  check('C11 coordinateur en Auto sur une relance « courant » : toujours Opus (plancher)', a.modele === 'opus', a);
  const chaine = [{ provider: { type: 'claude-cli' }, model: 'opus' }, { provider: { type: 'claude-cli' }, model: 'sonnet' }];
  check('C12 chaîne d’un coordinateur : pas allégée par le nouveau classement', allegerChaine(chaine, { texte: relais, role: 'coordination', coordinateur: true }) === null);
  const g = await import('../server/gaspillage.mjs');
  check('C13 tour de fond « courant » qui décide ou corrige : reste sur Opus (RE_DECISION)', g.chaineFond(chaine, { author: 'jacquard', texte: preuve }) === null);
} catch (e) {
  ko++; console.log('ÉCHEC exception', e.stack);
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
