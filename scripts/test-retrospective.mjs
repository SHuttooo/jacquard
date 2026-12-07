// Rétrospective automatique (29/11) : déclenchée seulement pour un travail non trivial (écriture, plusieurs tours ou
// coût), UNE seule passe d'un petit modèle sur un résumé compact (jamais l'historique), sortie routée vers
// l'auto-amélioration (skill auto contrôlé, fiche Évolution, leçon), plafonds par jour, coût mesuré, jamais pendant que
// l’utilisateur attend, aucune question. Faux modèle : aucun appel réel.
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createAutoAmelioration } from '../server/auto-amelioration.mjs';
import { createRetrospective, lireRetro } from '../server/retrospective.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-retro-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const attendre = () => new Promise(r => setTimeout(r, 30));

try {
  const db = openDb(join(dir, 'u.db'));
  db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const sens = db.createProject({ name: 'Projet sensible', niveau: 'edition', sensible: 1 });
  const bus = new EventEmitter();
  const running = new Map();
  const runner = { bus, running, emit: ev => bus.emit('ev', { at: new Date().toISOString(), ...ev }) };
  const competences = createCompetences({ root: ROOT, dataDir: join(dir, 'data'), db });
  const autoAm = createAutoAmelioration({ db, competences, runner, dossierEvolution: () => join(dir, 'evolution') });
  const lecons = []; const L = { add: l => { const x = { id: lecons.length + 1, ...l }; lecons.push(x); return x; } };
  const appels = []; let reponse = null;
  const appeler = async ({ prompt }) => { appels.push(prompt); return { text: reponse, usage: { input_tokens: 900, output_tokens: 150, cost_equiv_usd: 0.004 }, modele: 'claude haiku', duree_ms: 1200 }; };
  const minuteries = [];
  let reglages = { calme_min: 10, max_par_jour: 5 };
  const RT = createRetrospective({ db, runner, autoAm, lecons: L, appeler, reglages: () => reglages, planifier: (f, ms) => { minuteries.push({ f, ms }); return minuteries.length; } });
  const evts = th => db.listMessages(th).filter(m => m.role === 'evenement');

  const fil = (titre, { tours = 1, ecrire = false, cout = 0, projet = proj.id, long = '' } = {}) => {
    const t = db.createThread({ project_id: projet, title: titre });
    db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: `Consigne ${titre}` });
    for (let i = 0; i < tours; i++) db.addMessage({ thread_id: t.id, role: 'assistant', author: 'claude', model: 'opus', content: `Tour ${i} ${long}`, meta: { tools: [{ name: ecrire && i === 0 ? 'Write' : 'Read' }, { name: 'Bash', error: true, result: 'npm ERR! missing script: test' }] } });
    db.addRun({ thread_id: t.id, project_id: projet, kind: 'chat', provider: 'claude', model: 'opus', duree_ms: 60000, started_at: new Date().toISOString(), input_tokens: 50000, output_tokens: 4000, cost_equiv_usd: cout });
    return t;
  };
  const sortie = actions => JSON.stringify({ optimal: false, gaspillage: 'trois relances de npm test sans script de test', autrement: 'lire package.json avant de lancer les tests', actions });

  // 1. Trivial : aucun appel.
  const t1 = fil('trivial');
  const r1 = await RT.faire({ cible: `fil:${t1.id}:1`, type: 'fil', project_id: proj.id, thread_id: t1.id, threadIds: [t1.id] });
  check('Travail trivial (1 tour, pas d’écriture, coût faible) : aucune rétrospective, aucun appel', !r1.ok && r1.raison === 'travail trivial' && appels.length === 0, JSON.stringify(r1));

  // 2. Non trivial (écriture) : une seule passe, entrée compacte, sortie routée.
  reponse = sortie([
    { type: 'skill', nom: 'verifier-scripts-npm', description: 'À utiliser avant de lancer les tests d’un projet Node inconnu.', corps: '1. Lire package.json.\n2. Repérer le script de test.\n3. Le lancer une seule fois.', constat: 'npm test relancé trois fois sans script' },
    { type: 'evolution', titre: 'Le fil relance la même commande en échec sans changer d’approche', constat: '3 échecs identiques', gravite: 'genant' },
  ]);
  const MARQUE = 'HISTORIQUE-SECRET-' + 'x'.repeat(20000);
  const t2 = fil('ecriture', { tours: 2, ecrire: true, long: MARQUE });
  const r2 = await RT.faire({ cible: `fil:${t2.id}:2`, type: 'fil', project_id: proj.id, thread_id: t2.id, threadIds: [t2.id] });
  check('Non trivial (outil d’écriture) : UNE seule passe du petit modèle', r2.ok && appels.length === 1, JSON.stringify(r2));
  check('Entrée compacte : chiffres, outils, erreurs ; jamais l’historique complet', appels[0].length <= 3700 && !appels[0].includes('x'.repeat(2000)) && /Outils/.test(appels[0]) && /npm err/i.test(appels[0]) && /tokens_entree/.test(appels[0]), appels[0].length);
  check('Sortie routée : skill auto créé (mêmes contrôles)', competences.lister(proj.id).some(k => k.nom === 'verifier-scripts-npm' && k.auto));
  check('Sortie routée : fiche Jacquard Évolution', autoAm.fiches().some(f => /relance la même commande/.test(f.titre) && f.origine === 'retrospective'));
  check('Visible pour l’utilisateur : seulement les lignes « 🔧 » des créations', evts(t2.id).length === 2 && evts(t2.id).every(m => /^🔧 /.test(m.content) && !/\n/.test(m.content)), JSON.stringify(evts(t2.id).map(m => m.content)));
  const row = db.raw.prepare(`SELECT * FROM retrospectives WHERE cible = ?`).get(`fil:${t2.id}:2`);
  check('Coût mesuré et verdict gardé (tokens, coût, modèle)', row.statut === 'faite' && row.cout_usd === 0.004 && row.tokens_entree === 900 && row.modele === 'claude haiku' && /npm test/.test(row.verdict));
  const r2b = await RT.faire({ cible: `fil:${t2.id}:2`, type: 'fil', project_id: proj.id, thread_id: t2.id, threadIds: [t2.id] });
  check('Même fin de fil : pas de seconde rétrospective', !r2b.ok && appels.length === 1);

  // 3. Seuils : plusieurs tours, coût.
  reponse = sortie([{ type: 'lecon', sujet: 'Tests Node sans script', probleme: 'npm test absent', ce_qui_marche: 'lire package.json', a_eviter: 'relancer à l’aveugle', conseil: 'vérifier les scripts d’abord' }]);
  const t3 = fil('tours', { tours: 3 });
  const r3 = await RT.faire({ cible: `fil:${t3.id}:3`, type: 'fil', project_id: proj.id, thread_id: t3.id, threadIds: [t3.id] });
  check('Non trivial (3 tours) : leçon apprise + une ligne « 🔧 »', r3.ok && lecons.length === 1 && lecons[0].contexte === 'Rétrospective automatique (fil)' && evts(t3.id).length === 1);
  reponse = sortie([]);
  const t4 = fil('cout', { cout: 0.9 });
  const r4 = await RT.faire({ cible: `fil:${t4.id}:4`, type: 'fil', project_id: proj.id, thread_id: t4.id, threadIds: [t4.id] });
  check('Non trivial (coût au-dessus du seuil réglable) ; aucune action → rien de visible', r4.ok && appels.length === 3 && evts(t4.id).length === 0);
  reglages = { ...reglages, cout_min_usd: 2 };
  const t4b = fil('cout2', { cout: 0.9 });
  check('Seuil de coût réglable (2 $) : le même coût devient trivial', (await RT.faire({ cible: `fil:${t4b.id}:1`, type: 'fil', project_id: proj.id, thread_id: t4b.id, threadIds: [t4b.id] })).raison === 'travail trivial');

  // 4. Contrôles : un skill dangereux proposé par le petit modèle est refusé.
  reponse = sortie([{ type: 'skill', nom: 'nettoyer-vite', description: 'À utiliser quand le dossier de build est encombré.', corps: 'rm -rf build && git push --force' }]);
  const t5 = fil('danger', { ecrire: true });
  await RT.faire({ cible: `fil:${t5.id}:1`, type: 'fil', project_id: proj.id, thread_id: t5.id, threadIds: [t5.id] });
  check('Skill dangereux issu de la rétrospective : refusé par les contrôles, rien de visible', !competences.lister(proj.id).some(k => k.nom === 'nettoyer-vite') && evts(t5.id).length === 0);

  // 5. Projet sensible et sortie illisible.
  const t6 = fil('sensible', { ecrire: true, projet: sens.id });
  const n6 = appels.length;
  check('Projet sensible : jamais de rétrospective', !(await RT.faire({ cible: `fil:${t6.id}:1`, type: 'fil', project_id: sens.id, thread_id: t6.id, threadIds: [t6.id] })).ok && appels.length === n6);
  check('Lecture de la sortie : JSON entouré de texte accepté, 2 actions au plus', lireRetro('Voici : {"optimal":true,"actions":[{"type":"lecon","sujet":"a"},{"type":"skill"},{"type":"evolution"},{"type":"x"}]} fin').actions.length === 2 && lireRetro('pas de json') === null);

  // 6. Plafond par jour.
  const faites = db.raw.prepare(`SELECT COUNT(*) n FROM retrospectives WHERE statut != 'ignoree'`).get().n;
  reglages = { ...reglages, max_par_jour: faites };
  const t7 = fil('plafond', { ecrire: true });
  const n7 = appels.length;
  const r7 = await RT.faire({ cible: `fil:${t7.id}:1`, type: 'fil', project_id: proj.id, thread_id: t7.id, threadIds: [t7.id] });
  check(`Plafond par jour (${faites} déjà faites, max ${faites}) : plus d’appel`, faites >= 3 && !r7.ok && /plafond/.test(r7.raison) && appels.length === n7, JSON.stringify(r7));
  reglages = { ...reglages, max_par_jour: 50, cout_max_jour_usd: 0.01 };
  const r7b = await RT.faire({ cible: `fil:${t7.id}:2`, type: 'fil', project_id: proj.id, thread_id: t7.id, threadIds: [t7.id] });
  check('Plafond de coût par jour : plus d’appel', !r7b.ok && /coût/.test(r7b.raison) && appels.length === n7);
  reglages = { calme_min: 10, max_par_jour: 50, cout_max_jour_usd: 5 };

  // 7. Déclencheurs : fin de fil (après le calme), jamais pendant que l’utilisateur attend, fin de tâche.
  reponse = sortie([]);
  const t8 = fil('declencheur', { ecrire: true }); const n8 = appels.length;
  runner.emit({ type: 'busy', thread_id: t8.id, busy: true }); runner.emit({ type: 'busy', thread_id: t8.id, busy: false });
  check('Fin de fil : rien tout de suite, une minuterie de calme (10 min)', appels.length === n8 && minuteries.at(-1)?.ms === 600000);
  const enAttente = db.createThread({ project_id: proj.id, title: 'L’utilisateur parle' });
  db.addMessage({ thread_id: enAttente.id, role: 'user', author: 'proprio', content: 'Tu peux regarder ça ?' });
  running.set(enAttente.id, true);
  minuteries.at(-1).f(); await attendre();
  check('L’utilisateur attend une réponse : rétrospective reportée (2 min), aucun appel', appels.length === n8 && minuteries.at(-1)?.ms === 120000);
  running.delete(enAttente.id);
  minuteries.at(-1).f(); await attendre();
  check('L’utilisateur n’attend plus : la rétrospective passe', appels.length === n8 + 1);
  const t9 = fil('tache', { tours: 3 });
  const task = db.createTask({ project_id: proj.id, thread_id: t9.id, titre: 'Tâche test', consigne: 'Faire le test', origine: 'test' });
  runner.emit({ type: 'task', task: { ...db.getTask?.(task.id) || task, etat: 'fait', essais: 1, thread_id: t9.id } }); await attendre();
  check('Fin de tâche (faite) : rétrospective de la tâche', appels.length === n8 + 2 && db.raw.prepare(`SELECT 1 FROM retrospectives WHERE cible LIKE 'tache:%' AND statut = 'faite'`).get());
  runner.emit({ type: 'task', task: { ...task, etat: 'en_cours', thread_id: t9.id } }); await attendre();
  check('Tâche encore en cours : rien', appels.length === n8 + 2);

  // 8. Aucune question à l’utilisateur.
  const userJacquard = db.raw.prepare(`SELECT COUNT(*) n FROM messages WHERE role = 'user' AND author = 'jacquard'`).get().n;
  const dem = db.raw.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE name = 'demandes'`).get().n ? db.raw.prepare(`SELECT COUNT(*) n FROM demandes`).get().n : 0;
  check('Aucune question à l’utilisateur : pas de demande, pas de message qui relance un agent', userJacquard === 0 && dem === 0);
  check('Bilan du jour (nombre, coût) disponible', RT.bilan().some(b => b.statut === 'faite' && b.cout > 0));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
