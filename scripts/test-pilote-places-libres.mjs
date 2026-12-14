// Plusieurs lots à la fois (fiche b913800a2d80, 08/12). Avec simultanes 4, deux lots lancés à 18:06 et 18:09 : la routine
// de 18:20 répondait « prochain passage de jour dans 19 min » alors qu'il restait 2 places et 2 fiches prêtes, car
// l'intervalle de jour (depuis dernier_lancement) jugeait AVANT les places libres ; la retente après charge lourde était
// bloquée de même. Désormais l'intervalle ne retient un passage que si aucun lot ne tourne ou si toutes les places sont
// prises ; simultanes 1 reste inchangé. Horloge simulée, base temporaire.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'places-libres-'));
const MIN = 60e3;
let n = 0;
function monter({ simultanes, nbFiches = 1, plafond_jour = 6 }) {
  const db = openDb(join(dir, `p${n++}.db`));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = [];
  const ajouter = k => { for (let i = 0; i < k; i++) { const id = `eeeeeeeeee${String(fiches.length).padStart(2, '0')}`; fiches.push({ id, gravite: 'genant', titre: `Défaut ${fiches.length + 1} à corriger dans le panneau`, statut: 'nouveau', occurrences: 1 }); } };
  ajouter(nbFiches);
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const x = fiches.find(y => y.id === id); if (x) x.statut = o.statut; return { ok: true }; } };
  const rp = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  // 19 h 06 à Paris (18:06 UTC) : de jour, intervalle de 2 h.
  const S = { t: Date.parse('2026-12-08T18:06:00Z'), charge: { libre: true, raison: '' }, journal: [] };
  const P = createPiloteEvolution({ db, runner: rp, autoAm, root: dir, chantiers: { assurer: () => null }, charge: { etat: () => S.charge },
    recalerFileNext: false, fileNext: { pleine: () => ({ pleine: false }) },
    maintenant: () => S.t, journal: t => S.journal.push(t),
    reglages: () => ({ simultanes, simultanes_max: simultanes, par_passage: 2, plafond_jour, intervalle_h: 2, quota: { part_max: 1, plancher_jetons: 1e12 } }),
    executer: () => ({ code: 0, sortie: '' }) });
  const finirTous = () => db.raw.prepare(`UPDATE evolution_lots SET etat = 'echec' WHERE etat IN ('travail','verification','banc','relecture','vert')`).run();
  return { P, S, ajouter, finirTous, avance: m => { S.t += m * MIN; } };
}

try {
  console.log('1. simultanes 4 : un lot en cours, places libres → la routine remplit');
  {
    const { P, ajouter, avance } = monter({ simultanes: 4 });
    const a = P.passage({ origine: 'routine' });
    vrai(a.lances?.length === 1, '18:06 : un lot lancé (une seule fiche prête)', JSON.stringify(a));
    ajouter(2); avance(14);
    const b = P.passage({ origine: 'routine' });
    vrai(b.lances?.length === 2, '18:20 : 1 lot sur 4, 2 fiches prêtes → la routine en lance 2 (plus de « prochain passage de jour »)', JSON.stringify(b));
  }
  console.log('2. simultanes 4 : la retente après charge lourde remplit aussi');
  {
    const { P, S, ajouter, avance } = monter({ simultanes: 4 });
    P.passage({ origine: 'routine' });
    ajouter(2); avance(5);
    S.charge = { libre: false, raison: 'une charge lourde tourne' };
    const b = P.passage({ origine: 'routine' });
    vrai(b.rien && b.charge, '5 min après : passage arrêté par la charge (et non par l’intervalle)', JSON.stringify(b));
    S.charge = { libre: true, raison: '' }; avance(5);
    const r = P.retenterApresCharge();
    vrai(r?.lances?.length === 2, 'retente 5 min plus tard, charge finie : 2 lots lancés', JSON.stringify(r));
  }
  console.log('3. simultanes 2 : places pleines → rien');
  {
    const { P, ajouter, avance } = monter({ simultanes: 2, nbFiches: 2 });
    const a = P.passage({ origine: 'routine' });
    vrai(a.lances?.length === 2, '2 lots lancés, places pleines', JSON.stringify(a));
    ajouter(2); avance(15);
    const b = P.passage({ origine: 'routine' });
    vrai(b.rien && !b.lances?.length && /prochain passage de jour/.test(b.info || ''), 'places pleines : l’intervalle répond comme avant, rien lancé', JSON.stringify(b));
  }
  console.log('4. simultanes 4 : aucun lot en cours → intervalle comme avant');
  {
    const { P, ajouter, finirTous, avance } = monter({ simultanes: 4 });
    P.passage({ origine: 'routine' });
    finirTous(); ajouter(2); avance(30);
    const b = P.passage({ origine: 'routine' });
    vrai(b.rien && !b.lances?.length && /prochain passage de jour dans 90 min/.test(b.info || ''), 'aucun lot en cours : « prochain passage de jour dans 90 min »', JSON.stringify(b));
  }
  console.log('5. simultanes 1 : comportement inchangé');
  {
    const { P, ajouter, avance } = monter({ simultanes: 1 });
    P.passage({ origine: 'routine' });
    ajouter(2); avance(60);
    const b = P.passage({ origine: 'routine' });
    vrai(b.rien && !b.lances?.length && /prochain passage de jour dans 60 min/.test(b.info || ''), 'simultanes 1 : « prochain passage de jour dans 60 min »', JSON.stringify(b));
  }
  console.log('6. Plafond par jour toujours appliqué');
  {
    const { P, ajouter, avance } = monter({ simultanes: 4, plafond_jour: 2 });
    P.passage({ origine: 'routine' });
    ajouter(3); avance(10);
    const b = P.passage({ origine: 'routine' });
    vrai(b.lances?.length === 1, 'plafond_jour 2 : un seul lot de plus', JSON.stringify(b));
    avance(10);
    const c = P.passage({ origine: 'routine' });
    vrai(c.rien && !c.lances?.length && /plafond de 2/.test(c.info || ''), 'plafond atteint : rien, raison « plafond »', JSON.stringify(c));
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
