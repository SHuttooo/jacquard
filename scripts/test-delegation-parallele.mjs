// #1 (30/11) : un coordinateur qui délègue VRAIMENT en parallèle. Une demande à 3 parties indépendantes doit lancer 3
// sous-fils qui travaillent EN MÊME TEMPS (et non l'un après l'autre). Vérifié ici sans modèle :
//   1. moteur : 3 lancer_fil d'affilée (appels parallèles d'une même réponse) → 3 tours démarrés avant qu'aucun ne finisse,
//      horodatages de départ à quelques ms ; au-delà de la limite, la file (et non un refus) ;
//   2. consignes : la conversation principale lance toutes les parties dans la même réponse, et la réponse de lancer_fil ne
//      l'invite plus à terminer son tour après le premier fil.
// La vérification en vrai (modèle réel) est le scénario « parallele » du banc réel (scripts/banc-reel/robot.mjs).
// Lancer : node --no-warnings scripts/test-delegation-parallele.mjs
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { CLASSES, classeDe } from '../server/banc-classes.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-parallele-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 500) : JSON.stringify(i).slice(0, 500)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));

// Faux moteur : chaque tour reste ouvert jusqu'à finir(id) ; on note l'heure de départ de chaque tour.
function fauxRunner(db) {
  const bus = new EventEmitter();
  const running = new Map(), tours = new Map(), departs = new Map();
  const R = {
    bus, running, departs, emit: ev => bus.emit('ev', ev), ajouterGardeArret: () => {}, logActivity: () => {}, stop: () => {}, clearQueue: () => ({ ok: true }),
    runTurn({ thread, text, author = 'jacquard' }) {
      if (running.has(thread.id)) return Promise.reject(new Error('déjà en cours'));
      running.set(thread.id, true); departs.set(thread.id, process.hrtime.bigint());
      db.addMessage({ thread_id: thread.id, role: 'user', author, content: text });
      return new Promise(res => tours.set(thread.id, () => {
        const m = db.addMessage({ thread_id: thread.id, role: 'assistant', author: 'claude', content: 'fait' });
        running.delete(thread.id); tours.delete(thread.id); res({ message: m });
      }));
    },
    finir: id => tours.get(id)?.(),
  };
  return R;
}

try {
  const db = openDb(join(dir, 'p.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  const runner = fauxRunner(db);
  let regles = {}; // règles par défaut du moteur (fils_simultanes 8, fils_par_projet 8)
  const O = createOrchestration({ db, runner, getRegles: () => regles, notifier: () => Promise.resolve(), machine: 'NAS' });
  const principal = db.createThread({ project_id: 'jacquard', title: 'Jacquard', kind: 'coordinateur' });
  db.addMessage({ thread_id: principal.id, role: 'user', author: 'proprio', content: 'Trois choses : A, B et C.' });
  const cible = db.getProject('jacquard');

  // 1. Trois lancer_fil d'affilée (trois appels d'outil de la même réponse).
  const fils = ['Partie A', 'Partie B', 'Partie C'].map(titre => O.lancer({ from: 'jacquard', th: principal.id, cible, titre, consigne: `fais ${titre}` }));
  await pause(30);
  check('3 sous-fils lancés, aucun en file', fils.length === 3 && fils.every(f => !f.en_file), fils.map(f => f.en_file));
  check('Les 3 travaillent EN MÊME TEMPS (3 tours ouverts avant qu’aucun ne finisse)', fils.every(f => runner.running.has(f.fil)) && runner.running.size === 3, [...runner.running.keys()].length);
  const t = fils.map(f => runner.departs.get(f.fil)).filter(Boolean);
  const ecartMs = t.length === 3 ? Number((t.reduce((a, b) => (b > a ? b : a)) - t.reduce((a, b) => (b < a ? b : a))) / 1000000n) : Infinity;
  check('Horodatages de départ à moins de 1 s d’écart', ecartMs < 1000, `${ecartMs} ms`);
  check('Les 3 sont des enfants de la conversation principale', fils.every(f => db.getThread(f.fil).parent_thread_id === principal.id));
  // Le premier qui finit ne bloque pas les autres (ils restent au travail).
  runner.finir(fils[0].fil); await pause(30);
  check('Le premier fini, les deux autres continuent', !runner.running.has(fils[0].fil) && runner.running.has(fils[1].fil) && runner.running.has(fils[2].fil));
  runner.finir(fils[1].fil); runner.finir(fils[2].fil); await pause(30);

  // 2. Limite basse (réglage « fils en même temps » à 2) : le 3e attend dans la file et démarre dès qu'une place se libère.
  regles = { orchestration: { fils_simultanes: 2 } };
  const g = ['D', 'E', 'F'].map(titre => O.lancer({ from: 'jacquard', th: principal.id, cible, titre: `Partie ${titre}`, consigne: `fais ${titre}` }));
  await pause(30);
  check('Limite à 2 : 2 au travail, le 3e en file (pas de refus)', runner.running.size === 2 && g[2].en_file === true, { en_cours: runner.running.size, file: g.map(x => x.en_file) });
  runner.finir(g[0].fil); await pause(80);
  check('…le 3e démarre dès qu’une place se libère', runner.running.has(g[2].fil));
  runner.finir(g[1].fil); runner.finir(g[2].fil);

  // 3. Consignes et réponse de lancer_fil.
  const consigne = readFileSync(join(ROOT, 'prompts', 'roles', 'jacquard-principal', 'consigne.md'), 'utf8');
  check('Consigne du principal : un lancer_fil par partie, tous dans la même réponse, sans attendre un retour', /un lancer_fil par partie, tous dans la même réponse/.test(consigne) && /n'attends pas un retour pour lancer la suite/.test(consigne));
  const routes = readFileSync(join(ROOT, 'server', 'routes-agents.mjs'), 'utf8');
  check('Réponse de lancer_fil : lancer d’abord les autres parties indépendantes, puis terminer le tour', /Lance d’abord, dans cette même réponse, les autres parties indépendantes/.test(routes));
  check('Réponse de lancer_fil : plus de « termine ton tour maintenant » après le premier fil', !/Si tu as besoin de ce résultat, termine ton tour maintenant/.test(routes));
  const orch = readFileSync(join(ROOT, 'prompts', 'roles', 'orchestrateur', 'consigne.md'), 'utf8');
  check('Orchestrateur : « lance en parallèle ce qui peut l’être »', /Lance en parallèle/.test(orch));

  // 4. Banc réel : scénario « parallele » présent et classé (Délégation et rôles).
  const robot = readFileSync(join(ROOT, 'scripts', 'banc-reel', 'robot.mjs'), 'utf8');
  check('Banc réel : scénario « parallele » (3 parties, horodatages des sous-fils)', /^scenario\('parallele'/m.test(robot) && /ecart_depart_s/.test(robot));
  check('Banc réel : « parallele » dans la classe Délégation', classeDe('parallele') === 'delegation' && CLASSES.delegation.scenarios.includes('parallele'));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
