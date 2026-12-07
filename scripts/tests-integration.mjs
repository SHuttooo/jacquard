// Tests de la file d'intégration et des mises à jour (config/jacquard.yaml › mises_a_jour.tests) : la suite de
// « npm test », script par script, avec
//   - une relance automatique d'un script échoué sur une erreur de démarrage/réseau du serveur d'essai
//     (« fetch failed », ECONNREFUSED…) : sur un NAS chargé, ce n'est pas un défaut du code ;
//   - les échecs DÉJÀ CONNUS de master tolérés (config/tests-connus.yaml) : la base n'a pas à être 100 % verte,
//     elle ne doit pas être PIRE que ce qui est connu. Un nouvel échec reste bloquant.
// Sortie 0 = rien de nouveau en échec.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const RESEAU = /fetch failed|ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET|socket hang up/;
export function commandesDeNpmTest(pkg) { return String(pkg?.scripts?.test || '').split('&&').map(s => s.trim()).filter(Boolean); }
export function scriptDe(cmd) { return (cmd.match(/scripts\/[\w.-]+\.mjs/) || [cmd])[0]; }
export function bilan(resultats, connus) {
  const k = new Set((connus || []).map(String));
  const rouges = resultats.filter(r => r.code !== 0);
  const nouveaux = rouges.filter(r => !k.has(r.script)), tolere = rouges.filter(r => k.has(r.script));
  return { ok: nouveaux.length === 0, nouveaux, tolere };
}
function lancer(cmd) {
  return new Promise(ok => {
    const p = spawn(cmd, { cwd: ROOT, shell: true, windowsHide: true, env: process.env });
    let out = ''; const g = s => { out = (out + s).slice(-40000); };
    p.stdout.on('data', g); p.stderr.on('data', g);
    p.on('close', code => ok({ code, out })); p.on('error', e => ok({ code: -1, out: e.message }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  let connus = [];
  try { connus = (YAML.parse(readFileSync(join(ROOT, 'config', 'tests-connus.yaml'), 'utf8')) || {}).echecs_connus || []; } catch {}
  const res = [];
  for (const cmd of commandesDeNpmTest(pkg)) {
    const script = scriptDe(cmd);
    let r = await lancer(cmd), relance = false;
    if (r.code !== 0 && RESEAU.test(r.out)) { relance = true; r = await lancer(cmd); }
    const extrait = (r.out.match(/^.*(ÉCHEC|ERREUR).*$/gm) || []).slice(0, 3).map(s => s.trim().slice(0, 160));
    res.push({ script, code: r.code, relance, extrait });
    console.log(`${r.code === 0 ? 'vert ' : 'rouge'} ${script}${relance ? ' (relancé après une erreur réseau)' : ''}${r.code !== 0 ? ' — ' + extrait.join(' ; ') : ''}`);
  }
  const b = bilan(res, connus);
  if (b.tolere.length) console.log(`Échecs déjà connus de master, tolérés : ${b.tolere.map(r => r.script).join(', ')}`);
  for (const r of b.nouveaux) console.log(`ÉCHEC ${r.script} : ${r.extrait.join(' ; ') || 'code ' + r.code}`);
  console.log(b.ok ? `Tests : rien de nouveau en échec (${res.length} scripts)` : `Tests : ${b.nouveaux.length} nouvel(s) échec(s)`);
  process.exit(b.ok ? 0 : 1);
}
