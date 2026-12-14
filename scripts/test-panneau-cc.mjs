// Panneau de droite « comme les projets Claude Code » (01/12/2026) — sans navigateur ni modèle :
//  1. statuts en français simple (web/statut-fil.js) : jamais de nom de modèle, cause d'échec en mots simples ;
//  2. rangement : à relire / échec < 1 h / arrêt récent en vue ; résolu, fini, échec > 1 h repliés dans « Terminés » ;
//  3. flux du panneau (web/panneau-droit.js) contextuel au fil ouvert (règle N-1), trois groupes T'attend / En cours /
//     Inactifs, tâche « à faire » jamais « en cours », Relancer sur l'échec récent, échec ancien rangé sans rouge ;
//  4. rattrapage au démarrage (server/cycle-fil.mjs) : fils déjà finis marqués résolus, réversible ;
//  5. lots zombies du Pilote Évolution (server/pilote-evolution.mjs) : boucle coupée + chantier déjà dans next → tâche
//     « faite ailleurs » (annulée), lot « fait_ailleurs » ; rien n'est touché si la boucle tourne ou si le chantier n'y est pas.
// Usage : node --no-warnings scripts/test-panneau-cc.mjs
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 700)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-panneau-cc-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'd'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
// Noms techniques (modèle, version, outil, formule) : interdits. « Claude », « Gemini », « Codex » seuls restent permis dans
// une cause simple (« Échoué : Claude indisponible »).
const MODELES = /sonnet|opus|haiku|antigravity|gemini-|gpt|qwen|ollama|lm ?studio|abonnement|flash|claude-|\(claude/i;

// ======================= 1. Statuts simples =======================
const SF = await import(pathToFileURL(join(ROOT, 'web', 'statut-fil.js')).href);
const st = (etat, resume, o = {}) => SF.statutSimple({ etat, resume, ...o }).texte;
check('« Non vérifié (antigravity gemini-3.8-flash) : … » → « À vérifier »', st('fini', 'Non vérifié (antigravity gemini-3.8-flash) : la sortie des tests absente des preuves') === 'À vérifier');
check('« Preuve vérifiée (claude sonnet) » → « Vérifié »', st('a_relire', 'Preuve vérifiée (claude sonnet)') === 'Vérifié');
check('« Claude (abonnement) a échoué, passage au suivant » → « Échoué : Claude indisponible »', st('echec', 'Claude (abonnement) a échoué, passage au suivant') === 'Échoué : Claude indisponible');
check('Gemini en panne → « Échoué : Gemini indisponible »', st('echec', 'antigravity gemini-3.8-flash : quota atteint') === 'Échoué : Gemini indisponible');
check('Délai → « Échoué : trop long » ; inconnu → « Échoué »', st('echec', 'Échec : délai dépassé') === 'Échoué : trop long' && st('echec', 'xyz') === 'Échoué');
check('Phrase de résultat sans jargon : gardée', st('fini', 'Défilement corrigé, 12 tests verts') === 'Défilement corrigé, 12 tests verts');
check('Phrase technique (fichier, chemin) : remplacée par un mot simple', st('fini', 'scripts/menage.sh modifié') === 'Terminé' && st('a_relire', 'web/bourse.js modifié') === 'À relire');
check('Au travail, en file, attend, sous-fil actif, arrêté', st('en_cours') === 'Travaille' && st('file') === 'En file' && st('attend') === 'Attend ta réponse' && st('fini', '', { sousActif: true }) === 'Un sous-fil travaille' && st('arrete') === 'Arrêté');
const lot = ['Non vérifié (claude sonnet) : x', 'Preuve vérifiée (antigravity gemini-3.8-flash)', 'Claude (abonnement) a échoué, passage au suivant', 'codex gpt-5.5 a échoué', 'qwen3 sur lmstudio injoignable, échoué', 'Fini avec claude-sonnet-4 : 3 fichiers'];
check('Aucun statut ne nomme un modèle ou un fournisseur', lot.every(t => ['fini', 'echec', 'a_relire'].every(e => !MODELES.test(st(e, t)))), lot.map(t => st('fini', t) + ' | ' + st('echec', t)).join(' ; '));
check('Fin honnête : « Pas fini » l’emporte sur un badge « vérifié »', st('a_relire', 'Preuve vérifiée (claude sonnet)', { fin: 'pas_fini' }) === 'Pas fini : à reprendre' && st('fini', 'x', { fin: 'interrompu' }) === 'Interrompu avant la fin');
check('Pas fini : dit ce qui reste, ou « pas commencé »', st('fini', '', { fin: 'pas_fini', reste: { reste: 'la conversion en PDF' } }) === 'Pas fini : reste la conversion en PDF' && st('fini', '', { fin: 'pas_fini', reste: { rien: true } }) === 'Pas commencé : à relancer');
{ const { resteAFaire } = await import(pathToFileURL(join(ROOT, 'server', 'statut-tour.mjs')).href);
  const bilan = '## Bilan\n- Fait : rien.\n- Reste à faire : tout (conversion, contrôle de la page).\n\nStatut : PAS FINI';
  check('Bilan « Fait : rien / Reste : tout » → pas commencé', resteAFaire(bilan).rien === true && !resteAFaire(bilan).reste, JSON.stringify(resteAFaire(bilan)));
  check('Bilan « Reste à faire : la conversion (PDF) » → reste lisible', resteAFaire('- Fait : le HTML\n- **Reste à faire** : la conversion (PDF).').reste === 'la conversion', JSON.stringify(resteAFaire('- Fait : le HTML\n- **Reste à faire** : la conversion (PDF).'))); }
check('Le brut reste dans le détail (survol)', SF.statutSimple({ etat: 'echec', resume: 'Claude (abonnement) a échoué' }).detail === 'Claude (abonnement) a échoué');
const maintenant = Date.now();
const rg = o => SF.rangement(o, maintenant);
check('Rangement : échec de 30 min en vue, de 3 h dans Terminés', rg({ etat: 'echec', quand: il(0.5) }) === 'visible' && rg({ etat: 'echec', quand: il(3) }) === 'termine');
check('Rangement : arrêt de 30 min en vue (Relancer), de 2 h rangé', rg({ etat: 'arrete', quand: il(0.5) }) === 'visible' && rg({ etat: 'arrete', quand: il(2) }) === 'termine');
check('Rangement : à relire < 48 h en vue, > 48 h rangé ; fini toujours rangé ; résolu toujours rangé', rg({ etat: 'a_relire', quand: il(5) }) === 'visible' && rg({ etat: 'a_relire', quand: il(50) }) === 'termine' && rg({ etat: 'fini', quand: il(0.1) }) === 'termine' && rg({ etat: 'a_relire', quand: il(1), resolu_le: il(1) }) === 'termine');

// ======================= 2. Flux du panneau (N-1, trois groupes) =======================
const src = readFileSync(join(ROOT, 'web', 'panneau-droit.js'), 'utf8')
  .replace("import { enCours, chargerEnCours } from '/en-cours.js';", 'const enCours = () => globalThis.__E; const chargerEnCours = async () => {};')
  .replace("from '/statut-fil.js';", `from '${pathToFileURL(join(ROOT, 'web', 'statut-fil.js')).href}';`)
  .replace("from '/fils-roles.js';", `from '${pathToFileURL(join(ROOT, 'web', 'fils-roles.js')).href}';`);
const f = join(tmp, 'panneau.mjs'); writeFileSync(f, src);
globalThis.document = { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, hidden: true };
globalThis.CSS = { escape: s => s };
const PD = await import(pathToFileURL(f).href);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const nd = (id, parent, etat, h, texte, o = {}) => ({ id, titre: 'Fil ' + id, etat, project_id: 'jacquard-next', parent_thread_id: parent, kind: 'fil', provider: 'claude', model: 'sonnet', derniere: texte ? { texte, at: il(h) } : null, maj_le: il(h), ...o });
const S = { pid: 'jacquard-next', special: false, thread: { id: 'P0', kind: 'coordinateur' },
  proj: { donnees: [], taches: [{ id: 30, titre: 'Évolution : Accès en écriture accordé (Q82)', etat: 'a_faire', project_id: 'jacquard-next', thread_id: 'zz' }] },
  orch: { noeuds: [
    nd('a1', 'P0', 'fini', 2, 'Non vérifié (antigravity gemini-3.8-flash) : la sortie des tests', { resolu_le: il(2) }),
    nd('a2', 'P0', 'a_relire', 2, 'Preuve vérifiée (claude sonnet)'),
    nd('a3', 'P0', 'echec', 3, 'Claude (abonnement) a échoué, passage au suivant'),
    nd('a4', 'P0', 'echec', 0.3, 'Échec : délai dépassé'),
    nd('a5', 'P0', 'en_cours', 0.1, 'Modifie web/app.js'),
    nd('b1', 'a5', 'fini', 1, 'Tests verts'),
    nd('a6', 'P0', 'fini', 4, 'Rapport rendu', { resolu_le: il(4) }),
    nd('b2', 'a6', 'en_cours', 0.05, 'Travail du petit-fils'),
    nd('c1', 'b2', 'fini', 0.2, 'Arrière-petit-fils'),
    nd('a7', 'P0', 'attend', 0.2, 'Demande d’accord Q12'),
    nd('a8', 'P0', 'fini', 30, 'ok'),
  ] } };
globalThis.__E = { agents: [{ id: 'a5', titre: 'Fil a5', project_id: 'jacquard-next', etat: 'en_cours', parent: 'P0', depuis: il(0.1), moteur: 'sonnet' }],
  taches: [{ id: 40, titre: 'Tâche qui tourne vraiment', etat: 'en_cours', project_id: 'jacquard-next', parent_thread_id: 'P0', thread_id: null, updated_at: il(0.1) },
    { id: 41, titre: 'Tâche d’un autre fil', etat: 'en_cours', project_id: 'jacquard-next', parent_thread_id: 'autre', thread_id: null, updated_at: il(0.1) }],
  pc: [], travaux: [], finis: [{ type: 'tour', id: 1, titre: 'Audit · Architecture', fil: 'audit', project_id: 'jacquard-next', ok: false, erreur: 'Claude (abonnement) a échoué', fini_le: il(3) }],
  processus: [{ pid: 4242, ports: [{ port: 5173, ecoute: 'localhost' }], commande: 'npm run dev', commande_complete: 'vite', origine: 'fil', fil: 'b2', depuis: il(0.1) }], compte_finis: 0, attente: 0 };
PD.installerPanneau({ S, esc, ic: () => '', provName: x => x, demandesHtml: () => '', tachesHtml: () => '', compteAttente: () => 0, go() {}, api: async () => ({}) });
const h = PD._fluxHtml();
const html = h.html + h.attention;
// Sections repliables (01/12 soir) : <details class="pd-sec …"> ; une zone va jusqu'à la section suivante.
const zone = cle => { const i = h.html.indexOf(`class="pd-sec pd-sec-${cle}"`); if (i < 0) return ''; const j = h.html.indexOf('class="pd-sec pd-sec-', i + 10); return h.html.slice(i, j < 0 ? undefined : j); };
const ids = re => [...re.matchAll(/data-pd-k="f:([^"]+)"/g)].map(x => x[1]);
check('N-1 : dans le Pilote, seulement les fils lancés directement depuis lui (aucun N-2 ni N-3)', !/Fil b1|Fil b2|Fil c1/.test(html) && ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].every(x => html.includes('Fil ' + x)), ids(html));
check('En cours : seul le fil qui travaille ; À suivre : le parent dont un sous-fil travaille',
  ids(zone('encours')).join() === 'a5' && ids(zone('asuivre')).includes('a6') && /Un sous-fil travaille/.test(zone('asuivre')), ids(html));
check('En cours : la tâche qui tourne vraiment (#40), pas la tâche « à faire » #30, pas celle d’un autre fil (#41)', /data-pd-k="t:40"/.test(zone('encours')) && !/t:30|#30/.test(html) && !/t:41/.test(html));
check('Processus du N-2 : absent du panneau (fiche 66e3ee079907, il est dans « Agents en cours »)', !/data-pd-k="p:4242"|arrière-plan|5173/.test(html) && /data-pd-k="f:a6"/.test(zone('asuivre')));
check('T’attend : le fil qui attend (a7), hors des autres groupes', ids(h.attention).join() === 'a7' && !ids(h.html).includes('a7'));
const inac = zone('inactifs');
// 01/12 soir (comme « Idle » chez Claude) : tous les fils au repos en vue dans Inactifs, plus de « Terminés » caché.
check('Inactifs : les fils au repos, sans section Terminés ; À suivre : le fil à relire',
  ids(inac).sort().join() === 'a1,a3,a4,a8' && !/pd-termines/.test(inac) && ids(zone('asuivre')).includes('a2'), ids(inac));
check('Inactifs : le compteur correspond aux quatre fils au repos', /<span>Inactifs<\/span><span class="pd-n">4<\/span>/.test(inac));
check('Échec récent : bouton Relancer visible ; échec ancien : discret, sans rouge ni Relancer', /data-pd-k="f:a4"[^]*?data-ag-relancer="a4"/.test(inac) && /pd-l e-echec-range[^"]*" data-pd-k="f:a3"/.test(inac) && !/data-ag-relancer="a3"/.test(html));
check('Échec ancien : « Échoué : Claude indisponible »', /data-pd-k="f:a3"[^]*?Échoué : Claude indisponible/.test(inac));
const visible = html.replace(/<div class="pd-det"[^>]*>[\s\S]*?<\/div><\/div>/g, '').replace(/<[^>]+>/g, ' ');
check('Aucun nom de modèle hors du détail au survol', !MODELES.test(visible), (visible.match(new RegExp('.{0,40}(' + MODELES.source + ').{0,40}', 'i')) || [])[0]);
check('Le détail au survol garde le brut (modèle, preuve)', /class="pd-det"[\s\S]*Preuve vérifiée \(claude sonnet\)/.test(html));
check('Les tours d’autres fils (« Audit · Architecture » en échec) ne sont plus des lignes', !/Audit · Architecture/.test(html));
check('Ordre : En cours avant Inactifs ; plus de section « Résolus »', h.html.indexOf('pd-sec-encours') < h.html.indexOf('pd-sec-inactifs') && !/pd-sec-resolus/.test(h.html));
// Fil N-1 ouvert : on voit SES enfants (N-2 du Pilote), et pas ses frères.
S.thread = { id: 'a6', kind: 'fil' };
const h2 = PD._fluxHtml();
check('Fil a6 ouvert : on voit son sous-fil b2 (au travail), pas c1 ni les fils du Pilote', ids(h2.html).join() === 'b2' && /Travaille/.test(h2.html), ids(h2.html));
S.thread = { id: 'P0', kind: 'coordinateur' };

// ======================= 3. Rattrapage des fils résolus =======================
const { openDb } = await import(pathToFileURL(join(ROOT, 'server', 'db.mjs')).href);
const { createCycleFil } = await import(pathToFileURL(join(ROOT, 'server', 'cycle-fil.mjs')).href);
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'p.db'));
const runner = { running: new Map(), emit() {}, logActivity() {}, bus: { on() {} } };
const fil = (titre, contenu, meta) => { const t = db.createThread({ project_id: 'jacquard', title: titre }); db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: 'Fais-le' }); db.addMessage({ thread_id: t.id, role: 'assistant', author: 'claude', content: contenu, meta }); db.raw.prepare(`UPDATE messages SET created_at = ? WHERE thread_id = ?`).run(il(5), t.id); return t.id; };
const fFini = fil('Corriger la page', 'Page corrigée, tests verts.');
const fQuestion = fil('Choisir un nom', 'J’ai trois idées. Laquelle préfères-tu ?');
const fEchec = fil('Compiler', '⚠️ Erreur (claude) : délai', { echec: true });
const fTourne = fil('Encore au travail', 'Je continue.');
runner.running.set(fTourne, {});
const cycle = createCycleFil({ db, runner, attenteMs: 10 });
const faits = cycle.rattraper();
check('Rattrapage : le fil fini est résolu (date = son dernier message), pas la question, l’échec ni le fil au travail', faits.length === 1 && faits[0] === fFini && db.getThread(fFini).resolu_le === db.raw.prepare(`SELECT MAX(created_at) le FROM messages WHERE thread_id = ?`).get(fFini).le && [fQuestion, fEchec, fTourne].every(id => !db.getThread(id).resolu_le), JSON.stringify(faits));
check('Rattrapage : un 2e passage ne change rien (idempotent)', cycle.rattraper().length === 0);
check('Rattrapage réversible : le fil se rouvre au tour suivant', cycle.rouvrir(fFini) === true && !db.getThread(fFini).resolu_le);

// ======================= 4. Lots zombies du Pilote Évolution =======================
const repo = join(tmp, 'repo'); mkdirSync(repo);
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
git('init', '-q', '-b', 'next'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
writeFileSync(join(repo, 'a.txt'), 'a'); git('add', '.'); git('commit', '-qm', 'base');
git('branch', 'chantier/fusionne');                       // déjà dans next
git('checkout', '-qb', 'chantier/pas-fusionne'); writeFileSync(join(repo, 'b.txt'), 'b'); git('add', '.'); git('commit', '-qm', 'travail'); git('checkout', '-q', 'next');
const { createPiloteEvolution } = await import(pathToFileURL(join(ROOT, 'server', 'pilote-evolution.mjs')).href);
const tache = (titre, etat) => { const t = db.createTask({ project_id: 'jacquard', titre, consigne: 'x', origine: 'pilote-evolution:abc' }); db.raw.prepare(`UPDATE tasks SET etat = ? WHERE id = ?`).run(etat, t.id); return t.id; };
db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
const P = createPiloteEvolution({ db, runner, autoAm: { fiches: () => [], suivreFiche() {} }, root: repo, chantiers: null });
const lotDe = (task, branche) => Number(db.raw.prepare(`INSERT INTO evolution_lots(fiche, titre, task_id, etat, branche, cree_le, maj_le) VALUES ('abc', 't', ?, 'travail', ?, ?, ?)`).run(task, branche, il(4), il(4)).lastInsertRowid);
const t30 = tache('Évolution : Accès en écriture', 'a_faire'), l1 = lotDe(t30, 'chantier/fusionne');
const tPas = tache('Évolution : pas encore livré', 'a_faire'), l2 = lotDe(tPas, 'chantier/pas-fusionne');
P.regler({ actif: true });
check('Boucle active : aucun lot rangé', P.rangerZombies().length === 0 && db.getTask(t30).etat === 'a_faire');
P.regler({ actif: false });
const r = P.rangerZombies();
check('Boucle coupée + chantier dans next : tâche « annule » (faite ailleurs), lot « fait_ailleurs »', r.length === 1 && db.getTask(t30).etat === 'annule' && /faite ailleurs/.test(db.getTask(t30).verdict || '') && P.lot(l1).etat === 'fait_ailleurs', JSON.stringify(r));
check('Chantier pas encore dans next : rien n’est touché', db.getTask(tPas).etat === 'a_faire' && P.lot(l2).etat === 'travail');
check('État d’avant noté (réversible) et 2e passage sans effet', P.rangerZombies().length === 0 && JSON.parse(db.raw.prepare(`SELECT v FROM evolution_etat WHERE k = 'zombies_ranges'`).get().v)[0].tache_avant === 'a_faire');

console.log(`\n[panneau-cc] ${ok} / ${ok + ko} réussis`);
process.exit(ko ? 1 : 0);
