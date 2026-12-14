// Charge du NAS et chantiers (07/12, NAS à 12-15 de charge avec 5 chantiers ensemble) : base jetable, aucun modèle.
//   - server/charge-nas.mjs : verrou des charges lourdes + charge moyenne, seuil réglable, cache ;
//   - orchestration : fils lancés dans un projet à chantiers → au plus chantiers_simultanes (2 par défaut) au travail ;
//     au-delà, ou charge lourde / NAS chargé : en file SANS échec, raison visible, départ seul quand la place se libère ;
//   - Pilote Évolution : un chantier à la fois (simultanes_max: 1), aucun nouveau chantier si le NAS est chargé ;
//   - exécutants : contrôle /sante du bac à 8 s, 2e essai, échec tracé.
// Usage : node --no-warnings scripts/test-charge-chantiers.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { openDb } from '../server/db.mjs';
import { createChargeNas, decisionCharge, seuilParDefaut } from '../server/charge-nas.mjs';
import { createOrchestration } from '../server/orchestration.mjs';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';
import { createExecuteurs } from '../server/executeurs.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-charge-'));

try {
  // ---------- 1. charge-nas ----------
  console.log('Charge du NAS');
  vrai(decisionCharge({ lourd: null, charge: 1, seuil: 4 }).libre, 'charge 1 < seuil 4, verrou libre : libre');
  { const d = decisionCharge({ lourd: 'suite.sh (pid 42)', charge: 0.1, seuil: 4 }); vrai(!d.libre && /charge lourde tourne/.test(d.raison) && /suite\.sh/.test(d.raison), 'verrou tenu : pas libre, raison nomme le détenteur', JSON.stringify(d)); }
  { const d = decisionCharge({ charge: 12.4, seuil: 4 }); vrai(!d.libre && /NAS chargé \(charge 12\.4 > seuil 4\)/.test(d.raison), 'charge 12,4 > 4 : pas libre, raison chiffrée', JSON.stringify(d)); }
  vrai(seuilParDefaut() >= 2, 'seuil par défaut ≥ 2');
  let t = 0, charge = 1, qui = null, seuil = 4, lectures = 0;
  const C = createChargeNas({ seuil: () => seuil, lireCharge: () => { lectures++; return charge; }, qui: () => qui, cacheMs: 15000, maintenant: () => t });
  vrai(C.etat().libre && C.etat().seuil === 4 && lectures === 1, 'libre, et la 2e lecture vient du cache');
  charge = 9; t = 5000;
  vrai(C.etat().libre, 'dans les 15 s du cache : valeur précédente');
  vrai(!C.etat({ frais: true }).libre, 'lecture fraîche : charge 9 > 4 → pas libre');
  seuil = 10; t = 40000;
  vrai(C.etat().libre && C.etat().seuil === 10, 'seuil relu à chaque mesure (réglable sans redémarrage)');
  qui = 'tests garde'; t = 80000;
  vrai(!C.etat().libre && /charge lourde/.test(C.etat().raison), 'verrou des charges lourdes tenu → pas libre');
  seuil = 'absurde'; qui = null; charge = 1; t = 120000;
  vrai(C.etat().libre && C.etat().seuil === seuilParDefaut(), 'seuil absurde → seuil par défaut');
  { const Cx = createChargeNas({ lireCharge: () => { throw new Error('x'); }, qui: () => { throw new Error('y'); } }); vrai(Cx.etat().libre, 'erreurs de lecture : libre (le verrou reste la vraie barrière)'); }
  { const Cw = createChargeNas({ root: join(dir, 'absent'), lireCharge: () => 0 }); vrai(Cw.etat().libre, 'lourd.sh absent : libre'); }

  // ---------- 2. Orchestration : chantiers des coordinateurs ----------
  console.log('Fils lancés par un coordinateur');
  const db = openDb(join(dir, 'o.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, thread_id TEXT, task_id INTEGER, agent TEXT, texte TEXT NOT NULL, detail TEXT, niveau TEXT NOT NULL DEFAULT 'info', at TEXT NOT NULL)`);
  db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT, priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT)`);
  const bus = new EventEmitter(); const running = new Map(), tours = new Map(), activite = [];
  const runner = {
    bus, running, activite,
    emit: ev => bus.emit('ev', { at: new Date().toISOString(), ...ev }),
    logActivity: a => activite.push(a),
    stop: () => {},
    runTurn({ thread }) {
      running.set(thread.id, true);
      runner.emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: true });
      return new Promise(res => tours.set(thread.id, () => { running.delete(thread.id); tours.delete(thread.id); runner.emit({ type: 'busy', thread_id: thread.id, project_id: thread.project_id, busy: false }); res({}); }));
    },
  };
  let etatCharge = { libre: true, raison: '' }, dernierOptsCharge = null;
  const chargeO = { etat: (o = {}) => { dernierOptsCharge = o; return etatCharge.lourd !== undefined ? { ...decisionCharge({ lourd: etatCharge.lourd, charge: etatCharge.charge, seuil: etatCharge.seuil, codage: !!o.codage }) } : etatCharge; } };
  const next = db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
  const autre = db.createProject({ name: 'Autre', kind: 'code', niveau: 'edition' });
  let regles = { orchestration: { profondeur_max: 3, fils_simultanes: 8, fils_par_projet: 8 } };
  const O = createOrchestration({ db, runner, getRegles: () => regles, charge: chargeO, dossierEtat: dir });
  const racine = db.coordinatorThread('jacquard');
  db.addMessage({ thread_id: racine.id, role: 'user', author: 'proprio', content: 'Trois chantiers' });
  // EG (09/12) : sans réglage de chantiers, le plafond suit « Fils en même temps » (8 ici), plus 2 fixes.
  vrai(O.limites().chantiers_max === 8 && O.limites().projets_chantier.includes('jacquard-next'), 'par défaut : autant de chantiers que de fils en même temps (réglage de l’utilisateur), jacquard-next est un projet à chantiers', JSON.stringify(O.limites()));
  { const r0 = regles; regles = { orchestration: { ...regles.orchestration, fils_simultanes: 4 } }; vrai(O.limites().chantiers_max === 4, 'fils en même temps = 4 → 4 chantiers, pas 2', JSON.stringify(O.limites())); regles = r0; }
  regles = { orchestration: { ...regles.orchestration, chantiers_simultanes: 2 } }; // suite du banc : plafond explicite à 2
  const a = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier A', consigne: 'x' });
  const b = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier B', consigne: 'x' });
  let c = null, err = null; try { c = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier C', consigne: 'x' }); } catch (e) { err = e; }
  vrai(!a.en_file && !b.en_file && running.has(a.fil) && running.has(b.fil), 'A et B démarrent');
  vrai(!err && c?.en_file && !running.has(c.fil), '3e chantier : en file, sans échec', err?.message || JSON.stringify(c));
  vrai(/2 chantier\(s\) déjà au travail \(au plus 2 à la fois\)/.test(c?.attente || ''), 'la raison est rendue au coordinateur', JSON.stringify(c));
  vrai(activite.some(x => x.thread_id === c.fil && /en attente : 2 chantier/.test(x.texte) && /repart seul/.test(x.texte)), 'raison visible dans l’activité');
  const noeud = O.instantane(() => true, { parent: racine.id }).fils?.find?.(n => n.id === c.fil) ?? null;
  { const inst = O.instantane(() => true, { parent: racine.id }); const tous = JSON.stringify(inst); vrai(tous.includes('"attente_raison":"2 chantier(s) déjà au travail (au plus 2 à la fois)"'), 'raison visible dans la vue des fils (attente_raison)', noeud ? JSON.stringify(noeud) : tous.slice(0, 400)); }
  const d = O.lancer({ from: 'jacquard', th: racine.id, cible: autre, titre: 'Hors chantier', consigne: 'x' });
  vrai(!d.en_file && running.has(d.fil), 'un fil d’un autre projet n’est pas retenu');
  const nAct = activite.length; O.pomper();
  vrai(activite.length === nAct, 'repompage sans changement : raison notée une seule fois');
  tours.get(a.fil)(); await new Promise(r => setTimeout(r, 30)); O.pomper();
  vrai(running.has(c.fil), 'A fini : C repart seul');
  // Charge : un nouveau chantier attend, puis repart quand la charge retombe.
  tours.get(b.fil)(); await new Promise(r => setTimeout(r, 30));
  // 09/12 (fiche 006b7053202e) : le verrou des charges lourdes seul ne retient plus le CODAGE d'un chantier (seuls ses tests
  // y passent) ; un NAS chargé, si. Le simulacre applique la vraie décision (decisionCharge) avec l'option reçue.
  etatCharge = { libre: false, raison: 'une charge lourde tourne (suite garde)', lourd: 'suite garde', charge: 0.5, seuil: 4 };
  const v1 = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier V1', consigne: 'x' });
  vrai(!v1.en_file && running.has(v1.fil) && dernierOptsCharge?.codage === true, 'verrou des charges lourdes tenu, NAS peu chargé : le chantier démarre (codage ≠ charge lourde)', JSON.stringify({ v1, o: dernierOptsCharge }));
  tours.get(v1.fil)(); await new Promise(r => setTimeout(r, 30));
  etatCharge = { libre: false, raison: 'NAS chargé (charge 9.0 > seuil 4)', lourd: 'suite garde', charge: 9, seuil: 4 };
  const e = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier E', consigne: 'x' });
  vrai(e.en_file && !running.has(e.fil) && /NAS chargé/.test(e.attente || ''), 'NAS chargé : en file avec la raison, pas démarré', JSON.stringify(e));
  const f = O.lancer({ from: 'jacquard', th: racine.id, cible: autre, titre: 'Autre pendant la charge', consigne: 'x' });
  vrai(!f.en_file, 'la charge ne retient que les projets à chantiers');
  etatCharge = { libre: true, raison: '' }; O.pomper();
  vrai(running.has(e.fil), 'charge retombée : E repart seul');
  // Plafond réglable.
  regles = { orchestration: { ...regles.orchestration, chantiers_simultanes: 3 } };
  const g = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier G', consigne: 'x' });
  vrai(!g.en_file && running.has(g.fil), 'chantiers_simultanes: 3 → un 3e chantier démarre', JSON.stringify(g));
  regles = { orchestration: { ...regles.orchestration, chantiers_simultanes: 0 } };
  const h = O.lancer({ from: 'jacquard', th: racine.id, cible: next, titre: 'Chantier H', consigne: 'x' });
  vrai(!h.en_file, 'chantiers_simultanes: 0 → pas de plafond');
  for (const fin of [...tours.values()]) fin();

  // ---------- 3. Pilote Évolution ----------
  console.log('Pilote Évolution');
  const dbp = openDb(join(dir, 'p.db'));
  if (!dbp.getProject('jacquard-next')) dbp.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = ['ccccccccccc1', 'ccccccccccc2', 'ccccccccccc3'].map((id, i) => ({ id, gravite: 'genant', titre: `Défaut ${i + 1} à corriger dans le panneau`, statut: 'nouveau', occurrences: 1 }));
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const x = fiches.find(y => y.id === id); if (x) x.statut = o.statut; return { ok: true }; } };
  const rp = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  let etatP = { libre: false, raison: 'NAS chargé (charge 12.0 > seuil 4)' };
  const P = createPiloteEvolution({ db: dbp, runner: rp, autoAm, root: dir, chantiers: { assurer: () => null }, charge: { etat: () => etatP },
    reglages: () => ({ simultanes: 2, quota: { part_max: 1, plancher_jetons: 1e12 } }), executer: () => ({ code: 0, sortie: '' }) });
  const p0 = P.passage({ origine: 'test' });
  vrai(p0.rien && p0.charge && /NAS chargé/.test(p0.info) && !p0.lances?.length, 'NAS chargé : aucun chantier, raison donnée, rien n’échoue', JSON.stringify(p0));
  etatP = { libre: true, raison: '' };
  const p1 = P.passage({ origine: 'test' });
  vrai(p1.lances?.length === 1, 'simultanes 2 mais simultanes_max 1 : un seul chantier lancé', JSON.stringify(p1));
  const p2 = P.passage({ origine: 'test' });
  vrai(!p2.lances?.length, 'passage suivant : toujours un seul chantier en cours', JSON.stringify(p2));
  const dbq = openDb(join(dir, 'q.db'));
  if (!dbq.getProject('jacquard-next')) dbq.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  for (const x of fiches) x.statut = 'nouveau';
  const Q = createPiloteEvolution({ db: dbq, runner: rp, autoAm, root: dir, chantiers: { assurer: () => null },
    reglages: () => ({ simultanes: 2, simultanes_max: 2, quota: { part_max: 1, plancher_jetons: 1e12 } }), executer: () => ({ code: 0, sortie: '' }) });
  const q1 = Q.passage({ origine: 'test' });
  vrai(q1.lances?.length === 2, 'simultanes_max: 2 réglé → deux chantiers (le plafond est réglable)', JSON.stringify(q1));

  // ---------- 4. Bac à sable : /sante 8 s, 2e essai, échec tracé ----------
  console.log('Contrôle /sante du bac');
  const vraiFetch = globalThis.fetch, vraiErr = console.error;
  const traces = []; console.error = (...x) => traces.push(x.join(' '));
  try {
    const def = [{ id: 'bac', nom: 'bac', type: 'bac-a-sable', url: 'http://bac.invalide', priorite: 1, actif: true, capacites: {} }];
    const X = createExecuteurs({ liste: def, env: {} });
    let appels = [], reponses = [];
    globalThis.fetch = async (u, o) => { appels.push({ u, o }); const r = reponses.shift(); if (r instanceof Error) throw r; return { ok: r, status: r ? 200 : 503 }; };
    const timeout = Object.assign(new Error('délai'), { name: 'TimeoutError' });
    reponses = [timeout, true];
    const r1 = await X.choisir({});
    vrai(r1.executeur?.id === 'bac' && appels.length === 2 && traces.length === 0, '1er essai sans réponse, 2e bon : bac disponible, rien tracé', JSON.stringify({ n: appels.length, traces }));
    vrai(appels.every(x => x.o?.signal) && /\/sante$/.test(appels[0].u), 'chaque essai a son délai (signal) sur /sante');
    appels = []; reponses = [timeout, false];
    const r2 = await X.choisir({});
    vrai(!r2.executeur && appels.length === 2 && traces.length === 1 && /bac à sable indisponible .*2 essais.*HTTP 503/.test(traces[0]), 'deux échecs : indisponible, échec tracé avec la raison', JSON.stringify(traces));
    appels = []; reponses = [true];
    await X.choisir({});
    vrai(appels.length === 1, 'bac qui répond : un seul essai');
  } finally { globalThis.fetch = vraiFetch; console.error = vraiErr; }
  { const src = (await import('node:fs')).readFileSync(join(import.meta.dirname, '..', 'server', 'executeurs.mjs'), 'utf8');
    vrai(/AbortSignal\.timeout\(8000\)/.test(src) && !/sante`, \{ signal: AbortSignal\.timeout\(3000\)/.test(src), 'délai de /sante : 8 s (plus 3 s)'); }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
