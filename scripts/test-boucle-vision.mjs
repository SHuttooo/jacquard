// Boucle de relances et vision sous agy (02/12, fil « Simulateur DCA autonome (Gemini) » : même « PAS FINI » remonté 3 fois
// au coordinateur, Gemini incapable de voir la planche PNG). Sans appel de modèle (base temporaire, faux moteur, faux claude).
//  1. Même blocage redit après une relance → « Bloqué » tout de suite (pas de 2e relance), UNE remontée au coordinateur ;
//  2. un compte rendu identique au précédent n'est pas relayé une 2e fois ;
//  3. convertir_document rend toujours controles_rendu (vide = « 0 contrôle rouge » prouvé) ;
//  4. sous agy, lire_fichier d'une image passe par la vision de Claude (ce fichier seul, Read permis sur lui seulement).
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-boucle-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

// Les trois réponses RÉELLES du fil DCA (transcription agy du 02/12, étapes 70, 73, 76).
const DCA = [
  "L'étape « Convertir en PNG et contrôler la planche (0 contrôle rouge) » est bloquée : `convertir_document` n'a pas renvoyé `controles_rendu` et la lecture visuelle des PNG reste impossible depuis ce modèle (`lire_fichier` décharge l'image dans un chemin bloqué par `read_file`).\n\nStatut : PAS FINI",
  "L'étape « Convertir en PNG et contrôler la planche (0 contrôle rouge) » reste bloquée : `convertir_document` ne retourne pas `controles_rendu` et la lecture visuelle des PNG est impossible depuis ce modèle (`lire_fichier` décharge l'image dans un chemin bloqué par `read_file`).\n\nStatut : PAS FINI",
  "L'étape « Convertir en PNG et contrôler la planche (0 contrôle rouge) » reste bloquée (`convertir_document` ne renvoie pas `controles_rendu` et la lecture visuelle des PNG est impossible depuis ce modèle).\n\nStatut : PAS FINI",
];

const { memeBlocage, similarite, causeDe } = await imp('meme-blocage.mjs');
{
  check('Réponses réelles du fil DCA : même blocage (1 et 2, 2 et 3)', memeBlocage(DCA[0], DCA[1]) && memeBlocage(DCA[1], DCA[2]), `${similarite(DCA[0], DCA[1]).toFixed(2)} / ${similarite(DCA[1], DCA[2]).toFixed(2)}`);
  check('Deux réponses différentes : pas le même blocage', !memeBlocage(DCA[0], "J'ai corrigé le débordement sur téléphone et reconverti la page : la planche n'a plus aucun contrôle rouge, le simulateur est prêt."));
  check('Textes trop courts : jamais « même blocage »', !memeBlocage('ok', 'ok'));
  check('Cause lisible : la phrase du blocage', /bloquée/.test(causeDe(DCA[1])) && causeDe(DCA[1]).length <= 300, causeDe(DCA[1]));
}

// ---------------------------------------------------------------- Chien de garde + orchestration (faux moteur)
const { openDb } = await imp('db.mjs');
const { createPlanFil } = await imp('plan-fil.mjs');
const { initReveils } = await imp('reveils.mjs');
const { createFileMessages } = await imp('file-messages.mjs');
const { createChienDeGarde } = await imp('chien-de-garde.mjs');
const { createOrchestration } = await imp('orchestration.mjs');
{
  const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'c.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
    priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
  initReveils(db);
  const bus = new EventEmitter(), activite = [], gardes = [];
  const runner = { bus, running: new Map(), signesDeVie: new Map(), outilsEnCours: new Map(), emit: ev => bus.emit('ev', ev), logActivity: a => activite.push(a), stop: () => {}, clearQueue: () => {},
    ajouterGardeArret: fn => gardes.push(fn), runTurn: async () => ({ message: { content: 'ok' } }), runTask: () => {}, tachesActives: () => ({ actives: [], file: [] }), relancerFile: () => true };
  const planFil = createPlanFil({ db }); runner.planFil = planFil;
  createFileMessages({ db, emit: () => {} });
  const remontees = [];
  const orchestration = createOrchestration({ db, runner, getRegles: () => ({}), dossierEtat: process.env.JACQUARD_TEST_DIR, notifier: (parent, texte) => remontees.push({ parent, texte }) });
  const relances = [];
  orchestration.relancer = (t, c) => { relances.push({ fil: t.id, c }); return true; };
  let horloge = Date.now() + 10 * 60e3;
  const demandes = [];
  const chien = createChienDeGarde({ db, runner, orchestration, planFil, reglages: () => ({ max_par_passage: 10 }), maintenant: () => horloge,
    ouvrirDemande: (cle, o) => { demandes.push({ cle, ...o }); db.raw.prepare(`INSERT OR IGNORE INTO demandes(cle, type, project_id, thread_id, titre, cree_le) VALUES (?, ?, ?, ?, ?, ?)`).run(cle, o.type, o.project_id, o.thread_id, o.titre, new Date().toISOString()); } });
  const proj = db.createProject({ name: 'Essai boucle', niveau: 'edition' });
  const parent = db.createThread({ project_id: proj.id, title: 'Coordinateur' });
  const D = db.createThread({ project_id: proj.id, title: 'Simulateur DCA autonome (Gemini)' });
  db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, D.id);
  db.addMessage({ thread_id: D.id, role: 'user', author: 'jacquard', content: 'Fais le simulateur DCA, convertis-le en PNG et contrôle la planche.' });
  db.addMessage({ thread_id: D.id, role: 'assistant', author: 'antigravity', content: "Le simulateur est créé. Je n'ai pas encore pu vérifier la planche PNG : statut PAS FINI." });
  planFil.remplacer(D.id, [{ texte: 'Écrire la page', etat: 'fait' }, { texte: 'Convertir en PNG et contrôler la planche (0 contrôle rouge)', etat: 'en_cours' }]);
  let r = chien.passage();
  check('Relance 1 : le fil délégué repart par la file de l’orchestration', relances.filter(x => x.fil === D.id).length === 1, JSON.stringify(r));
  // Le tour relancé répond le blocage (réponse réelle 1), puis repos.
  db.addMessage({ thread_id: D.id, role: 'user', author: 'jacquard', content: relances[0].c });
  db.addMessage({ thread_id: D.id, role: 'assistant', author: 'antigravity', content: DCA[0] });
  horloge += 6 * 60e3; r = chien.passage();
  check('Relance 2 : la 1re réponse de blocage diffère de la réponse d’avant → relancé encore', relances.filter(x => x.fil === D.id).length === 2, JSON.stringify(r));
  db.addMessage({ thread_id: D.id, role: 'user', author: 'jacquard', content: relances[1].c });
  db.addMessage({ thread_id: D.id, role: 'assistant', author: 'antigravity', content: DCA[1] });
  horloge += 6 * 60e3; r = chien.passage();
  check('Même blocage redit 2 fois de suite → « Bloqué » (meme_blocage), pas de 3e relance', relances.filter(x => x.fil === D.id).length === 2 && r.bloques.some(b => b.fil === D.id && b.raison === 'meme_blocage'), JSON.stringify(r));
  check('Carte « Reprendre » pour l’utilisateur', demandes.some(d => d.cle === `pause:${D.id}:chien`));
  await new Promise(res => setTimeout(res, 50));
  const bl = remontees.filter(x => x.parent === parent.id && /BLOQUÉ/.test(x.texte));
  check('Remonté UNE fois au coordinateur, en « BLOQUÉ », avec la cause et le geste', bl.length === 1 && /bloquée/.test(bl[0].texte) && /Geste attendu/.test(bl[0].texte), JSON.stringify(remontees).slice(0, 600));
  horloge += 6 * 60e3; r = chien.passage(); horloge += 6 * 60e3; chien.passage();
  await new Promise(res => setTimeout(res, 50));
  check('Passages suivants : ni relance ni nouvelle remontée', relances.filter(x => x.fil === D.id).length === 2 && remontees.filter(x => x.parent === parent.id && /BLOQUÉ/.test(x.texte)).length === 1);
  // l’utilisateur EFFACE la carte : ce n'est pas « Reprendre », le fil reste bloqué (fil DCA relancé après un effacement).
  db.raw.prepare("UPDATE demandes SET statut = 'ecartee' WHERE cle = ?").run(`pause:${D.id}:chien`);
  horloge += 6 * 60e3; chien.passage(); horloge += 6 * 60e3; chien.passage();
  check('Carte effacée par l’utilisateur : toujours bloqué, aucune relance', relances.filter(x => x.fil === D.id).length === 2 && chien.bloquesListe().some(b => b.fil === D.id));
  // l’utilisateur écrit dans le fil : le blocage est levé (comportement existant gardé).
  db.addMessage({ thread_id: D.id, role: 'user', author: 'proprio', content: 'Réessaie, la vision est réparée.' });
  horloge += 6 * 60e3; r = chien.passage();
  check('Message de l’utilisateur : débloqué', !chien.bloquesListe().some(b => b.fil === D.id), JSON.stringify(chien.bloquesListe()));
  const src = readFileSync(join(ROOT, 'server', 'orchestration.mjs'), 'utf8');
  check('Orchestration : compte rendu identique au précédent pas relayé (même blocage)', src.includes('memeBlocage(d.texte, item.texte)') && src.includes('pas relayé une deuxième fois'));
}

// ---------------------------------------------------------------- convertir_document : controles_rendu toujours rendu
{
  const src = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check('convertir_document (page) : controles_rendu et controles_rouges toujours présents', src.includes('controles_rendu: r.controles_page || [], controles_rouges:'));
  check('convertir_document (bureautique) : controles_rendu toujours présent', src.includes('controles_rendu: v.controles || [], controles_rouges:'));
}

// ---------------------------------------------------------------- Vision sous agy
const { argsVision, voirImage } = await imp('vision-claude.mjs');
{
  const f = join(tmp, 'planche.png'); writeFileSync(f, Buffer.from('89504e470d0a1a0a', 'hex'));
  const a = argsVision(f);
  check('Vision : claude -p, dontAsk, Read de CE fichier seulement, sans MCP', a.includes('-p') && a[a.indexOf('--permission-mode') + 1] === 'dontAsk' && a[a.indexOf('--allowedTools') + 1] === `Read(${f})` && a.includes('--strict-mcp-config') && !a.some(x => /bypass|dangerously/.test(x)), a.join(' '));
  let vu = null;
  const faux = async function* (bin, args, o) { vu = { bin, args, o }; yield JSON.stringify({ type: 'result', is_error: false, result: 'Planche : 4 captures, rien ne déborde, texte lisible en clair et en sombre.', modelUsage: { 'claude-haiku-5-5': {}, 'claude-sonnet-5-5': {} } }); };
  const r = await voirImage({ fichier: f, question: 'débordements ?', runLines: faux });
  check('Vision : description et modèle exact (sonnet choisi parmi modelUsage), vérifié', /rien ne déborde/.test(r.description) && r.modele_exact === 'claude-sonnet-5-5' && r.verifie, JSON.stringify(r));
  check('Vision : clés d’API retirées, question transmise', vu.o.sansClesApi === true && /débordements \?/.test(vu.o.stdin));
  const mf = readFileSync(join(ROOT, 'server', 'mcp-fichiers.mjs'), 'utf8');
  check('lire_fichier sous agy : image → /api/agent/voir_image (plus d’image déchargée illisible)', mf.includes("ENV.JACQUARD_CLIENT === 'agy' && typeImage(p) && ENV.JACQUARD_URL") && mf.includes('/api/agent/voir_image'));
  const ra = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check('voir_image : image limitée aux dossiers du projet', ra.includes("case 'voir_image'") && ra.includes('image hors des dossiers du projet'));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
