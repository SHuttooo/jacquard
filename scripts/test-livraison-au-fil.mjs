// Livraison au fil de l'eau (07/12) : quand la mise en service seule d'un lot vert n'attend plus que la fin du travail en
// cours (miseEnServiceAuto.attend()), le Pilote ne lance pas de nouveau lot ; sinon il lance comme avant. Base jetable.
//   node --no-warnings scripts/test-livraison-au-fil.mjs
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createPiloteEvolution, heureParis } from '../server/pilote-evolution.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 400)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-livraison-fil-'));
const ROOT = join(import.meta.dirname, '..');
const parisA = h => { const d = new Date('2026-12-02T00:00:00Z'); for (let i = 0; i < 48; i++) { const t = d.getTime() + i * 3600e3; if (heureParis(t) === h) return t; } return d.getTime(); };
try {
  const db = openDb(join(dir, 'j.db'));
  if (!db.getProject('jacquard-next')) db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution' });
  const fiches = [{ id: 'aaaaaaaaaaaa', statut: 'nouveau', gravite: 'genant', titre: 'Défaut simple', occurrences: 1, derniere: '2026-12-01' }];
  const autoAm = { fiches: () => fiches, suivreFiche: (id, o) => { const f = fiches.find(x => x.id === id); if (f) f.statut = o.statut; return { ok: true }; } };
  const runner = { emit: () => {}, runTask: () => Promise.resolve(), running: new Map() };
  let attend = true, appels = 0;
  const P = createPiloteEvolution({ db, runner, autoAm, root: dir, chantiers: { assurer: () => null }, reglages: () => ({ essai: { actif: true, par_jour: 9, par_nuit: 9 } }), maintenant: () => parisA(3),
    executer: () => ({ code: 0, sortie: '' }), recalerFileNext: false, miseEnServiceAttend: () => { appels++; if (attend === 'erreur') throw new Error('x'); return attend; } });
  const r1 = await P.passage({ origine: 'test' });
  vrai(appels >= 1 && r1?.rien && /mise en service seule/.test(r1.info || '') && !(r1.lances || []).length, 'mise en service seule attendue : aucun nouveau lot', JSON.stringify(r1));
  attend = 'erreur';
  const r2 = await P.passage({ origine: 'test' });
  vrai(!/mise en service seule/.test(r2?.info || ''), 'attend() en erreur : lu comme faux, le Pilote continue', JSON.stringify(r2));
  const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
  vrai(/miseEnServiceAttend: \(\) => \{ try \{ return miseEnServiceAuto\.attend\(\); \} catch \{ return false; \} \}/.test(idx), 'index.mjs : le Pilote reçoit miseEnServiceAuto.attend (faux en cas d’erreur)');
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
