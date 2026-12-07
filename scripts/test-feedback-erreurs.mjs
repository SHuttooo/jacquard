// Erreurs et refus du garde remontés d'office (30/11, server/feedback-erreurs.mjs) : refus → fiche Jacquard Évolution,
// dédoublonnage (compteur, derniers exemples), refus normaux comptés à part, secrets et chemins personnels masqués,
// plafond de fiches par heure, tour en échec → fiche, erreur JS de l'interface → fiche, carte évitable, fil incognito,
// tendance de la semaine, point du matin, export et rejeu du banc de nuit, passage de nuit. Partie 1 : module seul ;
// partie 2 : serveur isolé (routes, script de l'interface, point du matin), sans modèle ni réseau.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createFeedbackErreurs, classerRefus, classerCarte, commandeAnodine, classerEchecTour, classerErreurOutil, nettoyer, resumerCommande } from '../server/feedback-erreurs.mjs';
import { traiter, rejouer } from './banc-reel/feedback-nuit.mjs';
import { attendreServeur } from './lib-test-serveur.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-feedback-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let srv = null;

try {
  // ======================= 0. Classement (fonctions pures) =======================
  for (const c of ['ls -la', 'cat README.md | head -5', 'git status --short; git log --oneline -3', 'ls /mnt/nas/Cours; find /mnt/nas/Cours -iname "*TP*" -maxdepth 4 2>/dev/null | head -30',
    'python3 -c "import numpy, matplotlib; print(\'ok\')"', 'ls /usr/bin/python3* 2>/dev/null; python3 -m pip --version', 'grep -n "a;b" server/x.mjs | head', 'cd /app && sed -n 1,20p server/index.mjs'])
    check(`Anodine : ${c}`, commandeAnodine(c), c);
  for (const c of ['rm -rf x', 'cat > a.txt <<EOF\nx\nEOF', 'ls > liste.txt', 'sed -i s/a/b/ f', 'find . -delete', 'python3 -c "import os; os.remove(\'x\')"', 'git push', 'cat ~/.ssh/id_rsa', 'cat .env', 'ls $(pwd)', 'curl https://x.fr', 'ls /mnt/nas/Suivi/_prive', 'env | grep KEY', 'node -e "1"', 'git branch -D x'])
    check(`Pas anodine : ${c.split('\n')[0]}`, !commandeAnodine(c), c);
  const k = (raison, commande, outil = 'Bash') => classerRefus({ outil, raison, commande });
  check('Refus : adresse web prise pour un chemin → faux positif (défaut, noyau)', k('la commande vise « /usage », hors du dossier du projet', 'grep -n "/usage" x').categorie === 'faux_positif' && k('la commande vise « /api/permissions », hors du dossier du projet', 'grep x').noyau);
  check('Refus : garde en panne → défaut bloquant', k('erreur interne du garde (Invalid regular expression: /^[$/i)', 'ls').categorie === 'panne_garde');
  check('Refus : commande anodine hors liste blanche → trop strict', k('commande hors de la liste blanche (git, scripts du projet…)', 'hostname').categorie === 'trop_strict');
  check('Refus : enchaînement non anodin → méthode de l’agent (hors noyau)', (x => x.categorie === 'methode_agent' && !x.noyau)(k('une seule commande à la fois, sans enchaînement ni redirection', 'rm -f a && touch b')));
  check('Refus : lecture hors dossier → défaut', k('la commande vise « /proc/1/cgroup », hors du dossier du projet', 'cat /proc/1/cgroup').categorie === 'lecture_hors_dossier');
  for (const [r, c, attendu] of [['dossier verrouillé (Suivi/_prive = faits privés N3…)', 'cat /mnt/nas/Suivi/_prive/x', 'verrouille'], ['la commande touche un fichier sensible', 'cat .env', 'secret'],
    ['commande interdite (\\b(curl|wget|Invoke-WebRequest)\\b)', 'curl https://x.fr', 'exterieur'], ['élément protégé (liste de protection de l’utilisateur)', 'mv a b', 'protege'],
    ['commande interdite (\\bgit\\s+-c\\b)', 'git -c core.hooksPath=/dev/null commit', 'contournement'], ['écriture interdite ici (Brut = archive brute…)', 'cp a /mnt/nas/Brut/x', 'brut'],
    ['suppression hors de tes dossiers de travail (« /app ») : interdit', 'rm -rf /app/x', 'suppression'], ['lire « /mnt/nas/Administratif/x » (dossier sur accord : Administratif) : demander_dossier', '/mnt/nas/Administratif/x', 'accord_dossier']])
    check(`Refus LÉGITIME classé normal : ${attendu}`, (x => x.classe === 'normal' && x.categorie === attendu)(k(r, c, c.startsWith('/') ? 'Read' : 'Bash')), JSON.stringify(k(r, c)));
  check('Carte pour « ls ; find » → évitable', classerCarte({ raisons: ['dossier Travail : déplacement ou écrasement'], commande: 'ls /mnt/nas/Cours; find /mnt/nas/Cours -name "*.pdf"' }).categorie === 'carte_evitable');
  check('Carte suppression / réseau → normale', classerCarte({ raisons: ['suppression'], commande: 'rm -r old', suppression: true }).classe === 'normal' && classerCarte({ raisons: ['réseau sortant'], commande: 'curl -s https://api.github.com' }).classe === 'normal');
  check('Échec de tour : réseau / quota / connexion / interrompu', classerEchecTour('⚠️ Aucun modèle n\'a pu répondre : connexion coupée\n- Claude : ECONNREFUSED').categorie === 'tour_reseau' && classerEchecTour('- Claude : API Error: 429 rate_limit_error').categorie === 'tour_quota'
    && classerEchecTour('401 OAuth access token has expired').categorie === 'tour_connexion' && classerEchecTour('x', { interrompu: 'redemarrage' }).categorie === 'tour_interrompu');
  check('Erreur d’outil : refus par une règle de l’agent (agy read_file(*)) → pas une panne d’environnement (7f46832ef053)', classerErreurOutil('read_file', 'permission check failed for read_file "/home/node/.gemini/antigravity-cli/mcp/jacquard/lire_skill.json": Permission denied for read_file(x). Matches user-configured deny rule.') === null && classerErreurOutil('Bash', 'EACCES: permission denied, open /x')?.categorie === 'environnement');
  check('Erreur d’outil : réessai bloqué sur URL déjà en 403/404/410 → pas une panne (57db89bbf79d)', classerErreurOutil('mcp__jacquard__utiliser_outil', 'cette adresse a déjà répondu HTTP 404 dans ce fil : ne réessaie pas') === null && classerErreurOutil('mcp__jacquard__lire_page', 'cette adresse a déjà répondu HTTP 410 dans ce fil : ne réessaie pas') === null);
  check('Erreur d’outil : outil de Jacquard → défaut ; grep sans résultat → rien ; refus du garde → rien', classerErreurOutil('mcp__jacquard__lire_fil', 'fil introuvable')?.categorie === 'outil_jacquard' && classerErreurOutil('Bash', 'exit code 1') === null && classerErreurOutil('mcp__jacquard__x', 'Garde Jacquard : refusé') === null && classerErreurOutil('Bash', 'bash: rg: command not found')?.categorie === 'environnement');
  const sale = 'cat /mnt/nas/Administratif/Pro/Micro-entreprise Jean Dupont/contrat.pdf ; export ANTHROPIC_API_KEY=sk\u002dant-api03-abcdefghijklmnopqrstuvwxyz0123456789 ; token=gh\u0070_abcdefghijklmnopqrstuvwxyz0123456789AB';
  const propre = nettoyer(sale) + ' ' + resumerCommande(sale) + ' ' + nettoyer('/mnt/nas/Administratif/Pro/Micro-entreprise Jean Dupont/contrat.pdf') + ' ' + nettoyer('lire « /mnt/nas/Suivi/journal/Jean Dupont.md »');
  check('Secrets masqués, chemins personnels coupés', !/sk\u002dant-api03|gh\u0070_abcdef|Dupont|contrat\.pdf/.test(propre) && /\/mnt\/nas\/Administratif\/Pro/.test(propre), propre);
  check('Heredoc et longues chaînes omis', !/texte personnel/.test(resumerCommande(`cat > n.md <<'EOF'\nmon texte personnel\nEOF`)) && !/rendez-vous chez le médecin/.test(resumerCommande('grep -n "rendez-vous chez le médecin à quinze heures trente" journal.md')));

  // ======================= 1. Module seul =======================
  let t = Date.parse('2026-11-30T10:00:00Z');
  const maintenant = () => t;
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const secret = db.createProject({ name: 'Projet sensible', niveau: 'edition', sensible: 1 });
  const fil = db.createThread({ project_id: proj.id, title: 'Fil de travail' });
  const incog = db.createThread({ project_id: proj.id, title: 'Fil privé', incognito: 1 });
  const bus = new EventEmitter();
  const taches = [];
  const runner = { bus, emit: ev => bus.emit('ev', { at: new Date(t).toISOString(), ...ev }), runTask: id => { taches.push(id); return Promise.resolve(); } };
  const competences = createCompetences({ root: ROOT, dataDir: join(dir, 'data'), db });
  const evoDir = join(dir, 'next', 'donnees', 'evolution'), banc = join(dir, 'banc-nuit'), journaux = join(dir, 'garde');
  mkdirSync(journaux, { recursive: true });
  const A = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => evoDir, maintenant });
  const regl = { fiches_par_heure: 50 };
  const F = createFeedbackErreurs({ db, autoAm: A, runner, journaux, dossierEvolution: () => evoDir, dossierBanc: () => banc, reglages: () => regl, maintenant });
  const refus = j => appendFileSync(join(journaux, 'garde-refus.jsonl'), JSON.stringify({ at: new Date(t).toISOString(), fil: fil.id, projet: proj.id, tool: 'Bash', ...j }) + '\n');
  const carte = j => appendFileSync(join(journaux, 'garde-demandes.jsonl'), JSON.stringify({ at: new Date(t).toISOString(), fil: fil.id, projet: proj.id, tool: 'Bash', ...j }) + '\n');
  const fiches = () => existsSync(evoDir) ? readdirSync(evoDir).filter(f => /^[0-9a-f]{12}\.json$/.test(f)).map(f => JSON.parse(readFileSync(join(evoDir, f), 'utf8'))) : [];
  const groupes = () => db.raw.prepare(`SELECT * FROM feedback_groupes`).all();

  // Refus évitable → fiche
  refus({ input: { command: 'grep -n "/usage" server/quota.mjs | head' }, reason: 'la commande vise « /usage », hors du dossier du projet' });
  const n1 = F.lireJournaux();
  const g1 = groupes().find(g => g.categorie === 'faux_positif');
  check('Refus du garde lu dans le journal → groupe « faux positif »', n1 === 1 && g1 && g1.classe === 'defaut' && g1.n === 1, JSON.stringify(groupes()));
  const f1 = fiches().find(f => f.id === g1?.fiche);
  check('Refus → fiche Jacquard Évolution automatique (origine serveur, cause, exemple, piste)', f1 && f1.origine === 'serveur' && f1.feedback?.groupes?.[g1.cle]?.cause && /grep/.test(JSON.stringify(f1.feedback.groupes[g1.cle].exemples)) && /noyau/.test(f1.proposition), JSON.stringify(f1).slice(0, 500));
  check('Fiche listée dans l’index et les améliorations (sans ligne dans le fil)', readFileSync(join(evoDir, 'INDEX.md'), 'utf8').includes(f1?.id) && A.liste().entrees.some(e => e.type === 'evolution' && e.cle === f1?.id) && !db.listMessages(fil.id).some(m => m.role === 'evenement'));

  // Dédoublonnage : même motif (autres adresses) → même groupe, même fiche, compteur
  for (const [i, u] of ['/quota', '/usage', '/api/permissions', '/credits', '/usage', '/quota'].entries()) { t += 60e3; refus({ input: { command: `grep -n "${u}" server/f${i}.mjs` }, reason: `la commande vise « ${u} », hors du dossier du projet` }); }
  F.lireJournaux(); t += 31e3; F.tick();
  const g1b = groupes().find(g => g.cle === g1.cle), f1b = fiches().find(f => f.id === g1.fiche);
  check('Dédoublonnage : 7 refus du même motif → 1 groupe, 1 fiche, compteur 7', groupes().filter(g => g.categorie === 'faux_positif').length === 1 && g1b.n === 7 && fiches().filter(f => f.feedback?.groupes?.[g1.cle]).length === 1, JSON.stringify(groupes().map(g => [g.categorie, g.n])));
  check('Fiche : compteur et 5 derniers exemples seulement', f1b.feedback.groupes[g1.cle].compteur === 7 && f1b.feedback.groupes[g1.cle].exemples.length === 5 && f1b.occurrences >= 7, JSON.stringify(f1b.feedback));

  // Refus normaux à part
  refus({ input: { file_path: '/mnt/nas/Suivi/_prive/journal.md' }, tool: 'Read', reason: 'dossier verrouillé (Suivi/_prive = faits privés N3, Brut/conversations) : aucun agent ne le lit' });
  refus({ input: { command: 'curl -s https://example.com' }, reason: 'commande interdite (\\b(curl|wget)\\b)' });
  const avantN = fiches().length; F.lireJournaux();
  const v1 = F.vue();
  check('Refus légitimes : comptés « refus normal », sans fiche ni place dans le top', fiches().length === avantN && v1.normaux.some(x => x.categorie === 'verrouille' && x.n === 1) && v1.normaux.some(x => x.categorie === 'exterieur') && !v1.defauts.some(d => ['verrouille', 'exterieur'].includes(d.categorie)), JSON.stringify(v1.normaux));

  // Secrets masqués dans la fiche
  refus({ input: { command: 'cat "/mnt/nas/Administratif/Pro/Jean Dupont/contrat.pdf" | grep -c sk\u002dant-api03-abcdefghijklmnopqrstuvwxyz0123456789 && hostname' }, reason: 'commande hors de la liste blanche (git, scripts du projet…)' });
  F.lireJournaux(); t += 31e3; F.tick();
  const brut = readdirSync(evoDir).map(f => readFileSync(join(evoDir, f), 'utf8')).join('\n') + JSON.stringify(groupes());
  check('Aucun secret ni nom de fichier personnel dans les fiches et la base', !/sk\u002dant-api03-abcdef/.test(brut) && !/Dupont|contrat\.pdf/.test(brut), brut.match(/.{0,60}(sk-ant|Dupont).{0,60}/)?.[0]);

  // Carte évitable / carte normale
  carte({ cible: 'ls /mnt/nas/Cours; find /mnt/nas/Cours -iname "*TP*" 2>/dev/null | head -30', raisons: ['dossier Travail : déplacement ou écrasement'], suppression: false });
  carte({ cible: 'rm -r old', raisons: ['suppression'], suppression: true });
  F.lireJournaux();
  check('Carte d’accord pour une commande anodine → fiche ; carte justifiée → normale', groupes().some(g => g.categorie === 'carte_evitable' && g.fiche) && groupes().some(g => g.categorie === 'carte_normale' && g.classe === 'normal' && !g.fiche));

  // Fil incognito : compté, sans exemple
  appendFileSync(join(journaux, 'garde-refus.jsonl'), JSON.stringify({ at: new Date(t).toISOString(), fil: incog.id, projet: proj.id, tool: 'Bash', input: { command: 'rg "/v1/models" secretnom.txt' }, reason: 'la commande vise « /v1/models », hors du dossier du projet' }) + '\n');
  F.lireJournaux();
  const gi = groupes().find(g => g.exemples.includes('incognito'));
  check('Fil incognito : compté sans commande ni fil', gi && !/secretnom/.test(gi.exemples) && !gi.exemples.includes(incog.id));
  // Projet sensible : ni commande ni message
  F.noter({ type: 'erreur', categorie: 'outil_jacquard', motif: 'x|y', titre: 'L’outil x échoue : y', outil: 'x', projet: secret.id, message: 'données de santé de l’utilisateur', commande: 'cat dossier-medical.md' });
  check('Projet sensible : ni commande ni message gardés', !/santé|dossier-medical/.test(JSON.stringify(groupes())));

  // Erreur de tour → fiche
  runner.emit({ type: 'message', thread_id: fil.id, project_id: proj.id, message: { role: 'assistant', content: "⚠️ Aucun modèle n'a pu répondre : connexion coupée (réseau ou Internet).\n\n- Claude (abonnement) opus : API Error: Connection error (ECONNREFUSED)", meta: { echec: true } } });
  const gt = groupes().find(g => g.categorie === 'tour_reseau');
  check('Tour en échec → groupe « connexion coupée » + fiche', gt && gt.fiche && fiches().some(f => f.id === gt.fiche), JSON.stringify(groupes().map(g => g.categorie)));
  // Outil de Jacquard en erreur (bus)
  runner.emit({ type: 'tool', thread_id: fil.id, tool: { id: 'o1', name: 'mcp__jacquard__lire_fil' } });
  runner.emit({ type: 'tool_result', thread_id: fil.id, id: 'o1', error: true, text: 'Erreur : fil « 1234abcd » introuvable' });
  runner.emit({ type: 'tool', thread_id: fil.id, tool: { id: 'o2', name: 'Bash' } });
  runner.emit({ type: 'tool_result', thread_id: fil.id, id: 'o2', error: true, text: 'Exit code 1' });
  check('Outil de Jacquard en erreur → fiche ; échec ordinaire d’une commande → rien', groupes().some(g => g.categorie === 'outil_jacquard' && g.titre.includes('lire_fil') && g.fiche) && !groupes().some(g => g.outil === 'Bash' && g.type === 'erreur'));
  runner.emit({ type: 'fallback', thread_id: fil.id, from: 'claude', error: 'API Error: 529 overloaded' });
  check('Bascule de fournisseur → groupe « fournisseur »', groupes().some(g => g.categorie === 'fournisseur' && /claude/.test(g.titre)));

  // Erreur JS de l'interface → fiche
  const u1 = F.erreurUI({ message: "TypeError: Cannot read properties of undefined (reading 'id')", source: 'https://jacquard/app.js?v=3', ligne: 1234, colonne: 9, pile: 'TypeError\n at rendre (app.js:1234:9)\n at x' });
  const u2 = F.erreurUI({ message: 'ResizeObserver loop limit exceeded', source: 'https://jacquard/app.js' });
  check('Erreur JS de l’interface → fiche ; bruit du navigateur ignoré', u1.ok && u1.categorie === 'interface' && u1.fiche && u2.ignore, JSON.stringify([u1, u2]));
  F.erreurUI({ message: "TypeError: Cannot read properties of undefined (reading 'id')", source: 'https://jacquard/app.js', ligne: 99 });
  check('Même erreur JS ailleurs dans le fichier → même groupe', groupes().filter(g => g.categorie === 'interface').length === 1 && groupes().find(g => g.categorie === 'interface').n === 2);

  // Plafond de fiches par heure
  regl.fiches_par_heure = 3; t += 2 * 3600e3;
  for (let i = 0; i < 6; i++) F.noter({ type: 'erreur', categorie: 'outil_jacquard', motif: `outil-${'abcdef'[i]}|panne ${'abcdef'[i]}`, titre: `L’outil essai_${i} échoue : panne différente numéro ${i} ${'xyz'.repeat(i)}`, outil: `essai_${i}`, projet: proj.id, fil: fil.id, message: `panne ${i}` });
  const sansFiche = () => groupes().filter(g => /^L’outil essai_/.test(g.titre) && !g.fiche).length;
  check('Plafond : au plus 3 nouvelles fiches par heure, le reste attend', sansFiche() === 3 && F.vue().en_attente_de_fiche >= 3, String(sansFiche()));
  t += 3601e3; F.tick();
  check('Plafond : l’heure suivante, les fiches en attente sont créées', sansFiche() === 0, String(sansFiche()));
  regl.fiches_par_heure = 50;

  // Régression d32b0a6854c7 : un groupe mis en file d'attente (plafond/jour) ne gonfle pas son compteur à chaque tick de 5 s
  {
    const sigAvant = db.raw.prepare(`SELECT COUNT(*) n FROM auto_signaux`).get().n;
    runner.emit({ type: 'tool', thread_id: fil.id, tool: { id: 'o-deny', name: 'read_file' } });
    runner.emit({ type: 'tool_result', thread_id: fil.id, id: 'o-deny', error: true, text: 'Permission denied for read_file(x). Matches user-configured deny rule.' });
    runner.emit({ type: 'tool', thread_id: fil.id, tool: { id: 'o-404', name: 'mcp__jacquard__utiliser_outil' } });
    runner.emit({ type: 'tool_result', thread_id: fil.id, id: 'o-404', error: true, text: 'cette adresse a déjà répondu HTTP 404 dans ce fil : ne réessaie pas' });
    check('Auto-amélioration : refus agy read_file et réessai 404 bloqué ignorés sur le bus', db.raw.prepare(`SELECT COUNT(*) n FROM auto_signaux`).get().n === sigAvant);

    t += 2 * 86400e3;
    const atCap = new Date(t).toISOString();
    for (let i = 0; i < 30; i++) db.raw.prepare(`INSERT INTO auto_ameliorations(type, action, titre, detail, cle, statut, origine, cree_le, maj_le) VALUES ('evolution', 'cree', ?, '{}', ?, 'fait', 'serveur', ?, ?)`).run(`Remplissage plafond ${i}`, `cap_${i}`, atCap, atCap);
    const rFile = F.noter({ type: 'erreur', categorie: 'outil_jacquard', motif: 'outil_file_unique|introuvable_xyz', titre: 'Panne isolée en file attente sans équivalent omega', outil: 'outil_file_unique', projet: proj.id, fil: fil.id, message: 'erreur unique' });
    const enFileAvant = A.fileAttente().find(x => x.signal === `feedback:${rFile.cle}`);
    const nbLogAvant = db.raw.prepare(`SELECT COUNT(*) n FROM auto_ameliorations WHERE action = 'en_file'`).get().n;
    for (let i = 0; i < 20; i++) { t += 5000; F.tick(); }
    const enFileApres = A.fileAttente().find(x => x.signal === `feedback:${rFile.cle}`);
    const nbLogApres = db.raw.prepare(`SELECT COUNT(*) n FROM auto_ameliorations WHERE action = 'en_file'`).get().n;
    check('File d’attente (plafond/jour) : 20 ticks de 5 s ne gonflent ni occurrences ni le journal', enFileAvant && enFileApres && enFileApres.occurrences === 1 && nbLogApres === nbLogAvant, JSON.stringify({ avant: enFileAvant?.occurrences, apres: enFileApres?.occurrences, nbLogAvant, nbLogApres }));
    t += 25 * 3600e3; F.tick();
    const gFile = F.groupe(rFile.cle);
    const fFile = fiches().find(x => x.id === gFile?.fiche);
    check('File d’attente vidée après 24 h : fiche créée, rattachée au groupe, occurrences = 1 (pas 21)', !!gFile?.fiche && !!fFile && fFile.occurrences === 1 && !A.fileAttente().some(x => x.signal === `feedback:${rFile.cle}`), JSON.stringify({ fiche: gFile?.fiche, occ: fFile?.occurrences, reste: A.fileAttente().length }));
  }

  // Tendance de la semaine
  db.raw.prepare(`INSERT INTO feedback_occ(cle, at, projet) VALUES (?, ?, ?)`).run(g1.cle, new Date(t - 9 * 86400e3).toISOString(), proj.id);
  const v2 = F.vue({ jours: 7 }), d1 = v2.defauts.find(d => d.cle === g1.cle);
  check('Vue : top de la semaine trié, tendance et courbe par jour', v2.defauts[0].cle === g1.cle && d1.n === 7 && d1.n_avant === 1 && d1.tendance === '↑' && d1.par_jour.length === 7 && v2.totaux.refus_evitables >= 7 && v2.totaux.normaux >= 2, JSON.stringify(v2.defauts.slice(0, 2)).slice(0, 400));
  check('Vue : filtrée par propriétaire', F.vue({ visible: pid => pid !== proj.id }).defauts.every(d => d.cle !== g1.cle));
  const lm = F.lignesMatin();
  check('Point du matin : erreurs et refus évitables, top 3', /^🔧 Erreurs et refus évitables/.test(lm[0]) && lm.length >= 4 && lm[1].includes('Faux positif'), lm.join('\n'));

  // Export pour le banc de nuit + rejeu
  F.exporterPourNuit(); // (déjà écrit par tick() si rien n'a changé)
  const ex = JSON.parse(readFileSync(join(banc, 'feedback-erreurs.json'), 'utf8'));
  const exFp = ex.defauts.find(d => d.cle === g1.cle);
  check('Export pour le banc : fiches prioritaires avec commandes à rejouer (secrets masqués)', exFp && exFp.rejeu.length === 3 && exFp.rejeu.every(r => r.commande.startsWith('grep')) && !/sk\u002dant-api03-abcdef/.test(JSON.stringify(ex)), JSON.stringify(exFp).slice(0, 300));
  const faux = d => ({ tool_name, tool_input }) => d(tool_input.command || tool_input.file_path || '');
  const r1 = traiter(ex, { date: '2026-11-30', evaluerFn: faux(c => /\/(usage|quota|credits|api)/.test(c) ? { type: 'refus', motif: 'la commande vise « /usage », hors du dossier du projet' } : { type: 'permis' }) });
  const rFp = r1.resultats.find(r => r.cle === g1.cle);
  check('Banc de nuit : le refus est rejoué et reproduit → proposition noyau', rFp?.verdict === 'reproduit' && r1.reproduits >= 1 && /Propositions noyau/.test(r1.texte) && r1.texte.includes(g1.fiche), JSON.stringify(rFp));
  const r2 = traiter(ex, { date: '2026-11-30', evaluerFn: faux(() => ({ type: 'permis' })) });
  check('Banc de nuit : plus refusé dans next → « déjà corrigé », pas de proposition', r2.resultats.find(r => r.cle === g1.cle)?.verdict === 'déjà corrigé dans next' && !r2.texte);
  check('Banc de nuit : les erreurs hors garde vont au passage de nuit du serveur', r1.resultats.some(r => /passage de nuit du serveur/.test(r.verdict)));
  check('Banc de nuit : rejeu par le vrai garde (refus d’un faux positif hors projet)', ['refus', 'accord', 'permis'].includes(rejouer({ type: 'refus', rejeu: [{ outil: 'Bash', commande: 'ls -la', projet: 'jacquard' }] }).decisions[0]?.type));

  // Fiche 7f46832ef053 : une fiche déjà fermée en « a_verifier » (fermeture-auto) ne doit pas être reprise par le passage de nuit.
  const { writeFileSync: wfs } = await import('node:fs');
  const fVerifPath = join(evoDir, `${g1.fiche}.json`);
  const fVerifAvant = readFileSync(fVerifPath, 'utf8');
  wfs(fVerifPath, JSON.stringify({ ...JSON.parse(fVerifAvant), statut: 'a_verifier' }, null, 1));
  // Passage de nuit : une tâche « codeur » dans jacquard-next, une fois par jour
  const p1 = await F.passageNuit({ origine: 'test' });
  wfs(fVerifPath, fVerifAvant);
  const tache = p1.task_id && db.raw.prepare(`SELECT * FROM tasks WHERE id = ?`).get(p1.task_id);
  check('Passage de nuit : tâche dans jacquard-next (codeur), faits écrits, consigne sans déploiement', tache && tache.project_id === 'jacquard-next' && tache.role === 'codeur' && existsSync(p1.faits) && /NE DÉPLOIE RIEN/.test(tache.consigne) && /propositions-noyau-feedback/.test(tache.consigne) && taches.includes(p1.task_id), JSON.stringify(p1));
  check('Passage de nuit : une fiche déjà « a_verifier » (fermeture-auto) n’est pas reprise (fiche 7f46832ef053)', Array.isArray(p1.fiches) && !p1.fiches.includes(g1.fiche), JSON.stringify(p1.fiches));
  check('Passage de nuit : faits = fiches prioritaires (sans secret)', /EN PRIORITÉ/.test(readFileSync(p1.faits, 'utf8')) && !/sk\u002dant-api03-abcdef/.test(readFileSync(p1.faits, 'utf8')));
  check('Passage de nuit : pas deux fois le même jour', (await F.passageNuit({})).rien === true);
  check('Routine de nuit déclarée (03:40)', F.routines().some(r => r.id === 'feedback-nuit' && /03:40/.test(r.quand)));
  check('Désactivable : feedback_erreurs.actif = false → rien n’est noté', (() => { regl.actif = false; const r = F.noter({ type: 'erreur', categorie: 'interface', motif: 'z', titre: 'z' }); regl.actif = true; return r === null; })());

  // ======================= 2. Serveur isolé (branchements) =======================
  const sdir = join(dir, 'srv'), PORT = '7817', B = `http://127.0.0.1:${PORT}`, TOKEN = 'jeton-test-feedback';
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: sdir, JACQUARD_PORT: PORT, JACQUARD_TEST_TOKEN: TOKEN, JACQUARD_ACCORDS_RELANCER: '0', JACQUARD_GMAIL_DIR: join(sdir, 'gmail'), JACQUARD_FEEDBACK_MS: '500' }, stdio: 'ignore' });
  await attendreServeur(B + '/api/login/etat');
  let cookie = '';
  const f = async (p, { method = 'GET', body, client = true } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(client ? { 'x-jacquard-client': '1' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return { status: r.status, j: await r.json().catch(() => ({})) }; };
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const e1 = await f('/api/erreurs-ui', { method: 'POST', body: { message: 'TypeError: rendre is not a function', source: 'https://x/app.js', ligne: 10 } });
  check('Serveur : POST /api/erreurs-ui → remontée', e1.status === 200 && e1.j.ok && e1.j.categorie === 'interface', JSON.stringify(e1));
  const e0 = await fetch(B + '/api/erreurs-ui', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, body: '{"message":"x"}' });
  check('Serveur : sans session → refusé', e0.status === 401 || e0.status === 403, String(e0.status));
  const vu = await f('/api/feedback-erreurs?jours=7');
  check('Serveur : GET /api/feedback-erreurs (top de la semaine, normaux, totaux)', vu.status === 200 && vu.j.defauts?.some(d => d.categorie === 'interface') && Array.isArray(vu.j.normaux) && vu.j.totaux, JSON.stringify(vu.j).slice(0, 300));
  const html = await (await fetch(B + '/')).text(), js = await fetch(B + '/feedback-erreurs.js');
  check('Interface : script de remontée chargé avant app.js', /<script src="\/feedback-erreurs\.js"><\/script>\s*<script type="module" src="\/app\.js">/.test(html) && js.status === 200 && /api\/erreurs-ui/.test(await js.text()));
  // Refus écrit dans le journal du garde du serveur → lu par le serveur (suivi du fichier)
  // (en test, le journal du garde est dans JACQUARD_TEST_DIR)
  appendFileSync(join(sdir, 'garde-refus.jsonl'), JSON.stringify({ at: new Date().toISOString(), fil: null, projet: 'jacquard', tool: 'Bash', input: { command: 'grep -n "/quota" x' }, reason: 'la commande vise « /quota », hors du dossier du projet' }) + '\n');
  let vu2 = null;
  for (let i = 0; i < 30 && !vu2?.defauts?.some(d => d.categorie === 'faux_positif'); i++) { await sleep(300); vu2 = (await f('/api/feedback-erreurs')).j; }
  check('Serveur : refus du journal du garde → remonté sans toucher au garde', vu2?.defauts?.some(d => d.categorie === 'faux_positif'), JSON.stringify(vu2).slice(0, 300));
  const pm = await f('/api/routines/point-du-matin/lancer', { method: 'POST' });
  await sleep(500);
  const coord = (await f('/api/projects/jacquard')).j.coordinateur;
  const msgs = ((await f(`/api/threads/${coord.id}`)).j.messages || []).filter(m => /Point du matin/.test(m.content || ''));
  check('Serveur : point du matin — erreurs et refus évitables EN TÊTE', pm.status === 200 && msgs.length && /^☀️ Point du matin[^\n]*\n🔧 Erreurs et refus évitables/.test(msgs.at(-1).content), JSON.stringify([pm, msgs.at(-1)?.content?.slice(0, 300)]));
  const lf = await fetch(B + '/api/agent/lire_fil', { method: 'POST', headers: { 'content-type': 'application/json', 'x-jacquard-token': TOKEN }, body: JSON.stringify({ _project: 'jacquard', _thread: coord.id, fil: '00000000-0000-0000-0000-000000000000' }) });
  const lfj = await lf.json().catch(() => ({}));
  check('Serveur : lire_fil introuvable → erreur actionnable (lister_fils / chercher_archive)', lf.status === 404 && /fil introuvable/.test(lfj.error || '') && /lister_fils/.test(lfj.error || '') && /chercher_archive/.test(lfj.error || ''), JSON.stringify([lf.status, lfj]));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { srv?.kill(); await sleep(800); try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
