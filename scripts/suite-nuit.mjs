// Suite complète de la nuit (02/12/2026, Pilote Évolution, server/evolution-suite-nuit.mjs) : toutes les commandes de
// « npm test » d'un dossier (le worktree next), UNE PAR UNE (npm test s'arrête au premier rouge ; ici on veut la liste
// complète des rouges pour la comparer à la nuit précédente). Lancé par le Pilote sous scripts/lourd.sh (verrou commun).
//
//   node scripts/suite-nuit.mjs --dir <dossier testé> --sortie <fichier.json> [--delai <s par script>]
//
// Écrit { dossier, commit, debut, fin, n, rouges: [{ test, code, duree_s, fin }] } ; « fin » = 40 dernières lignes de
// sortie (4 000 caractères au plus). Un script relancé une fois sur une erreur réseau du serveur d'essai, comme
// scripts/tests-integration.mjs. Sortie 0 = tout vert, 1 = au moins un rouge, 2 = usage.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RESEAU = /fetch failed|ECONNREFUSED|ECONNRESET|UND_ERR_SOCKET|socket hang up/;
export const commandesDeNpmTest = pkg => String(pkg?.scripts?.test || '').split('&&').map(s => s.trim()).filter(Boolean);
export const scriptDe = cmd => (cmd.match(/scripts\/[\w.-]+\.mjs/) || [cmd])[0];
export const finSortie = (out, lignes = 40, n = 4000) => String(out || '').split(/\r?\n/).filter(x => x.trim()).slice(-lignes).join('\n').slice(-n);

function lancer(cmd, cwd, delai_s) {
  return new Promise(ok => {
    const p = spawn(cmd, { cwd, shell: true, windowsHide: true, env: { ...process.env, JACQUARD_INTEGRATION: '1' } });
    let out = ''; const g = s => { out = (out + s).slice(-60000); };
    const t = setTimeout(() => { out += `\n(arrêté : plus de ${delai_s} s)`; try { p.kill('SIGKILL'); } catch {} }, delai_s * 1000);
    p.stdout.on('data', g); p.stderr.on('data', g);
    p.on('close', code => { clearTimeout(t); ok({ code: code ?? -1, out }); });
    p.on('error', e => { clearTimeout(t); ok({ code: -1, out: e.message }); });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const dir = arg('--dir'), sortie = arg('--sortie'), delai = Number(arg('--delai')) || 900;
  if (!dir || !sortie) { console.error('usage : node scripts/suite-nuit.mjs --dir <dossier> --sortie <fichier.json> [--delai s]'); process.exit(2); }
  const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
  let commit = null; try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8', windowsHide: true }).trim(); } catch {}
  const debut = new Date().toISOString(), rouges = [];
  const cmds = commandesDeNpmTest(pkg);
  for (const cmd of cmds) {
    const test = scriptDe(cmd), d0 = Date.now();
    let r = await lancer(cmd, dir, delai);
    if (r.code !== 0 && RESEAU.test(r.out)) r = await lancer(cmd, dir, delai);
    const duree_s = Math.round((Date.now() - d0) / 1000);
    console.log(`${r.code === 0 ? 'vert ' : 'rouge'} ${test} (${duree_s} s)`);
    if (r.code !== 0) rouges.push({ test, code: r.code, duree_s, fin: finSortie(r.out) });
  }
  mkdirSync(dirname(resolve(sortie)), { recursive: true });
  writeFileSync(sortie, JSON.stringify({ dossier: dir, commit, debut, fin: new Date().toISOString(), n: cmds.length, rouges }, null, 1));
  console.log(`Suite de la nuit : ${cmds.length} scripts, ${rouges.length} rouge(s)`);
  process.exit(rouges.length ? 1 : 0);
}
