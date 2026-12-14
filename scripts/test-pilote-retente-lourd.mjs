// Retente après charge lourde (07/12, fix/pilote-retente-lourd). Le 07/12, le Pilote a perdu 4 passages sur 5 : une charge
// lourde d'un autre chantier tournait à :20, et il attendait l'heure suivante. Un passage arrêté par la charge est désormais
// refait toutes les 5 min, 45 min au plus, sans toucher au plafond ni au rythme de jour.
// Trois cas : la charge finit pendant l'attente ; elle dure plus de 45 min ; la file next est pleine.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution } from '../server/pilote-evolution.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'retente-lourd-'));
const MIN = 60e3;
let n = 0;
function monter({ filePleine = () => false, plus = {} } = {}) {
  const db = openDb(join(dir, `p${n++}.db`));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = ['ddddddddddd1', 'ddddddddddd2'].map((id, i) => ({ id, gravite: 'genant', titre: `Défaut ${i + 1} à corriger dans le panneau`, statut: 'nouveau', occurrences: 1 }));
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const x = fiches.find(y => y.id === id); if (x) x.statut = o.statut; return { ok: true }; } };
  const rp = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  // 14 h à Paris : de jour, rythme d'un lancement toutes les 2 h.
  const S = { t: Date.parse('2026-12-07T13:20:00Z'), charge: { libre: false, raison: 'une charge lourde tourne (chantier « tests groupe 7 »)' }, journal: [] };
  const P = createPiloteEvolution({ db, runner: rp, autoAm, root: dir, chantiers: { assurer: () => null }, charge: { etat: () => S.charge },
    recalerFileNext: false, fileNext: { pleine: () => filePleine() ? { pleine: true, n: 3, max: 3 } : { pleine: false } },
    maintenant: () => S.t, journal: t => S.journal.push(t),
    reglages: () => ({ simultanes: 1, intervalle_h: 2, quota: { part_max: 1, plancher_jetons: 1e12 }, ...plus }), executer: () => ({ code: 0, sortie: '' }) });
  return { P, S, avance: m => { S.t += m * MIN; } };
}

try {
  console.log('1. La charge finit pendant l’attente');
  {
    const { P, S, avance } = monter();
    const p0 = P.passage({ origine: 'routine' });
    vrai(p0.rien && p0.charge && !p0.lances?.length, 'passage de :20 arrêté par la charge, rien lancé', JSON.stringify(p0));
    avance(2);
    vrai(P.retenterApresCharge() === null, '2 min après : pas encore de retente (pas de 5 min)');
    avance(3);
    const r1 = P.retenterApresCharge();
    vrai(r1?.charge && !r1.lances?.length, '5 min après : retente, toujours la charge, rien lancé', JSON.stringify(r1));
    S.charge = { libre: true, raison: '' };
    avance(5);
    const r2 = P.retenterApresCharge();
    vrai(r2?.lances?.length === 1, 'la charge a fini : la retente suivante lance UN chantier (simultanés 1)', JSON.stringify(r2));
    avance(5);
    vrai(P.retenterApresCharge() === null, 'après le lancement : plus de retente');
    S.charge = { libre: false, raison: 'une charge lourde tourne' };
    avance(10);
    vrai(P.retenterApresCharge() === null, 'une nouvelle charge sans passage arrêté : aucune retente (seul un passage arrêté en ouvre)');
  }
  console.log('2. La charge dure plus de 45 min (limite réglée : retente_lourd_min 45)');
  {
    const { P, S, avance } = monter({ plus: { retente_lourd_min: 45 } });
    P.passage({ origine: 'routine' });
    const faits = [];
    for (let m = 5; m <= 45; m += 5) { avance(5); const r = P.retenterApresCharge(); if (r) faits.push(r); }
    vrai(faits.length === 9 && faits.every(r => r.charge && !r.lances?.length), '9 retentes entre 5 et 45 min, toutes arrêtées par la charge, rien lancé', JSON.stringify(faits.map(r => r.info)));
    avance(5);
    const fin = P.retenterApresCharge();
    vrai(fin?.abandon && !fin.lances?.length && S.journal.some(t => /après 45 min de retentes/.test(t)), 'à 50 min : abandon, une ligne au journal, prochain essai au passage de l’heure', JSON.stringify(fin));
    avance(5);
    vrai(P.retenterApresCharge() === null, 'ensuite : plus rien jusqu’au passage de l’heure');
    S.charge = { libre: true, raison: '' };
    avance(5);
    const h = P.passage({ origine: 'routine' });
    vrai(h.lances?.length === 1, 'passage de l’heure suivante, charge finie : chantier lancé', JSON.stringify(h));
  }
  console.log('3. La file next est pleine');
  {
    let pleine = false;
    const { P, S, avance } = monter({ filePleine: () => pleine });
    P.passage({ origine: 'routine' });
    pleine = true; S.charge = { libre: true, raison: '' };
    avance(5);
    const r = P.retenterApresCharge();
    vrai(r?.file_pleine && !r.lances?.length, 'retente : la file next pleine juge toujours, rien lancé', JSON.stringify(r));
    pleine = false;
    avance(5);
    vrai(P.retenterApresCharge() === null, 'la retente s’arrête sur un autre refus que la charge (le passage de l’heure reprend)');
  }
  console.log('4. Plafond et rythme de jour inchangés');
  {
    const { P, S, avance } = monter();
    S.charge = { libre: true, raison: '' };
    const a = P.passage({ origine: 'routine' });
    vrai(a.lances?.length === 1, 'un chantier lancé à 14h20', JSON.stringify(a));
    avance(60);
    S.charge = { libre: false, raison: 'une charge lourde tourne' };
    const b = P.passage({ origine: 'routine' });
    vrai(b.rien && /prochain passage de jour/.test(b.info || ''), 'à 15h20 : le rythme de jour (2 h) répond avant la charge, aucune retente ouverte', JSON.stringify(b));
    avance(5);
    vrai(P.retenterApresCharge() === null, 'aucune retente : la retente ne contourne pas le rythme de jour');
  }
  console.log('2 bis. Par défaut (09/12) : pas de limite, la retente continue jusqu’à ce que ça passe');
  {
    const { P, S, avance } = monter();
    P.passage({ origine: 'routine' });
    let abandon = false, n = 0;
    for (let m = 5; m <= 180; m += 5) { avance(5); const r = P.retenterApresCharge(); if (r?.abandon) abandon = true; if (r) n++; }
    vrai(!abandon && n === 36, '3 h de charge : 36 retentes, aucun abandon', JSON.stringify({ n, abandon }));
    S.charge = { libre: true, raison: '' }; avance(5);
    vrai(P.retenterApresCharge()?.lances?.length === 1, 'la charge finit : chantier lancé sans attendre l’heure');
  }
  console.log('5. Branchement');
  {
    const src = (await import('node:fs')).readFileSync(new URL('../server/pilote-evolution.mjs', import.meta.url), 'utf8');
    vrai(/retenterApresCharge\(\); \} catch/.test(src) && /retente_lourd: true, retente_lourd_min: 0, retente_lourd_pas_min: 5, retente_libre_s: 30/.test(src) && /retenterSiLibre\(\); \} catch/.test(src), 'appelée par le minuteur de 5 min et par la veille de 30 s, sans limite par défaut');
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
