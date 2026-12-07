// Taux d'échec des tours de Jacquard sur une fenêtre, par cause (lecture seule de la base).
//   node scripts/taux-echec.mjs [chemin/jacquard.db] [--heures 48] [--provider claude] [--json]
// Compte les exécutions du journal `runs` (ok / échec) et les tours coupés du journal `tours` (redémarrage, processus
// perdu), qui n'ont jamais écrit de ligne dans `runs`. Même calcul que GET /api/fiabilite.
import { DatabaseSync } from 'node:sqlite';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classerErreur } from '../server/fiabilite.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const valeurs = new Set(['heures', 'provider'].map(n => args.indexOf('--' + n)).filter(i => i >= 0).map(i => i + 1));
const chemin = args.find((a, i) => !a.startsWith('--') && !valeurs.has(i))
  || join(resolve(fileURLToPath(import.meta.url), '..', '..'), 'data', 'jacquard.db');
const heures = Number(opt('heures', 48)), provider = opt('provider', 'claude');
const db = new DatabaseSync(chemin, { readOnly: true });
const since = new Date(Date.now() - heures * 3600e3).toISOString();
const runs = db.prepare(`SELECT id, ok, erreur, kind, model, started_at FROM runs WHERE started_at >= ? AND provider LIKE ?`).all(since, provider ? provider + '%' : '%');
const parCause = {}, exemples = {};
let echecs = 0;
for (const r of runs) if (!r.ok) {
  echecs++;
  const c = classerErreur(r.erreur);
  parCause[c] = (parCause[c] || 0) + 1;
  (exemples[c] ||= []).push(`#${r.id} ${r.started_at} ${r.model} : ${String(r.erreur).replace(/\s+/g, ' ').slice(0, 140)}`);
}
let coupes = 0;
if (db.prepare(`SELECT 1 FROM sqlite_master WHERE name = 'tours'`).get())
  coupes = db.prepare(`SELECT COUNT(*) n FROM tours WHERE started_at >= ? AND etat IN ('interrompu', 'repris', 'abandonne')`).get(since).n;
if (coupes) parCause.interrompu_redemarrage = coupes;
const total = runs.length + coupes;
const res = { base: chemin, heures, provider, total, echecs: echecs + coupes, taux: total ? +((echecs + coupes) / total * 100).toFixed(1) : 0, par_cause: parCause, exemples };
if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
else {
  console.log(`Tours ${provider || 'tous fournisseurs'} sur ${heures} h : ${res.echecs} échec(s) / ${total} = ${res.taux} %`);
  for (const [c, n] of Object.entries(parCause).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${c.padEnd(24)} ${n}`);
    for (const e of (exemples[c] || []).slice(0, 2)) console.log(`      ${e}`);
  }
}
