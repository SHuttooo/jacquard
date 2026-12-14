// Tests ciblés d'un chantier (ou de n'importe quelle copie du dépôt), en UNE commande, comme le Pilote Évolution :
//   node scripts/tests-cibles.mjs                 → fichiers changés par rapport à next (commités ou non)
//   node scripts/tests-cibles.mjs server/x.mjs …  → ces fichiers-là
//   options : --base <ref> (défaut next), --sans-garde (sans la suite du garde), --liste (affiche le plan sans lancer),
//             --tout (dans le bac à sable d'un agent : lancer aussi les suites qui ne peuvent y passer)
// Plan : test du même nom + tests qui citent les modules touchés (testsCibles de server/pilote-evolution.mjs) + suite du
// garde (actions-extérieures, sécurité, garde-v2). Une ligne par test, puis un bilan ; TOUS les tests sont lancés (30/11 :
// s'arrêter au premier rouge cachait les autres), code de sortie 1 s'il y a au moins un rouge.
//
// Essai réel du 30/11 (scripts/essai-capacites-evolution.mjs) : lancés depuis un agent, test-securite et
// test-actions-exterieures étaient ROUGES (5 et 7 échecs) alors qu'ils sont verts ailleurs : les tests héritaient de
// l'environnement du GARDE de l'agent (JACQUARD_DIRS, JACQUARD_READ_DIRS, JACQUARD_RESEAU, JACQUARD_FIL…) et le garde qu'ils
// lancent jugeait avec les règles de l'agent. Ici chaque test tourne avec un environnement NETTOYÉ de ces variables.
import { spawn, execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { testsCibles, SUITE_GARDE } from '../server/pilote-evolution.mjs';
import { HORS_BAC } from '../server/indices-erreurs.mjs';

const arg = process.argv.slice(2);
const opt = n => { const i = arg.indexOf(n); return i >= 0 ? (arg[i + 1] && !arg[i + 1].startsWith('--') ? arg[i + 1] : true) : null; };
const BASE = typeof opt('--base') === 'string' ? opt('--base') : 'next';
const racine = process.cwd();
// En CI, une base absente ou illisible doit rendre la vérification rouge.
const ci = arg.includes('--ci');
function nomsGit(args) {
  try {
    return execFileSync('git', args, { cwd: racine, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
  } catch (e) {
    if (ci) throw new Error('Impossible de calculer les fichiers modifiés : git ' + args[0], { cause: e });
    return [];
  }
}
let fichiers = arg.filter((a, i) => !a.startsWith('--') && !(i > 0 && arg[i - 1] === '--base'));
if (!fichiers.length) {
  fichiers = [...new Set([
    ...nomsGit(['diff', '--name-only', '-z', BASE + '...HEAD', '--']),
    ...nomsGit(['diff', '--name-only', '-z', '--']),
    ...nomsGit(['diff', '--name-only', '-z', '--cached', '--']),
    ...nomsGit(['ls-files', '--others', '--exclude-standard', '-z']),
  ])];
}
const tests = existsSync(join(racine, 'scripts')) ? readdirSync(join(racine, 'scripts')).filter(f => /^test-[\w-]+\.mjs$/.test(f)).map(f => `scripts/${f}`) : [];
const contenus = new Map();
const plan = testsCibles(fichiers, { tests, ...(ci ? { max: Infinity } : {}), lire: t => { if (!contenus.has(t)) contenus.set(t, readFileSync(join(racine, t), 'utf8')); return contenus.get(t); } });
// Dans le bac à sable d'un agent (chantier), deux suites ne PEUVENT pas passer, par conception : le bac masque tout chemin
// « _prive » (test-garde-journal, lancé par test-securite, en écrit un) et coupe le réseau sortant (test-actions-exterieures
// rejoue des envois vers example.com). Essai réel du 30/11 : 1 et 7 échecs, uniquement là. Ces deux suites sont lancées
// par Jacquard, HORS du bac, à la vérification du lot (server/pilote-evolution.mjs) ; ici on le dit au lieu de rougir à tort.
const DANS_LE_BAC = !!(process.env.JACQUARD_CHANTIER || process.env.JACQUARD_FIL) && !opt('--tout');
// test-banc-reel (30/11) : il parle à un serveur Jacquard lancé à part, par le réseau, coupé dans le bac (vert hors du bac : 47/47).
// Liste commune avec la note d'erreur donnée aux agents : server/indices-erreurs.mjs › HORS_BAC.
const prevus = opt('--sans-garde') ? plan.cibles : plan.tous;
const ecartes = DANS_LE_BAC ? prevus.filter(t => HORS_BAC.includes(t)) : [];
const liste = prevus.filter(t => !ecartes.includes(t));
// Fiche 2aedb8e6f4c7 (05/12) : l'ancienne annonce, en tête et toujours affichée, était prise pour la cause d'un rouge.
if (ecartes.length) console.log(`Écartés dans ton bac à sable (ce n'est PAS un échec) : ${ecartes.join(', ')}. Ils ne peuvent pas y passer (réseau coupé, _prive masqué) ; Jacquard les lance hors du bac à la vérification du lot. Ne les relance pas toi-même.`);
console.log(`Fichiers (${fichiers.length}) : ${fichiers.join(', ') || '(aucun)'}`);
console.log(`Tests : ${liste.join(', ') || '(aucun)'}${plan.omis ? ` (+${plan.omis} omis)` : ''}`);
if (opt('--liste')) process.exit(0);

// Environnement propre : rien du garde ni de l'agent (sinon le garde des tests juge avec les règles de l'agent).
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^JACQUARD_|^MCP_TOOL_TIMEOUT$|^CLAUDE_CODE_|^(HTTPS?|ALL|NO)_PROXY$/i.test(k)));
const lancer = t => new Promise(res => {
  const t0 = Date.now(); let out = '';
  const p = spawn(process.execPath, ['--no-warnings', t], { cwd: racine, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => { out = (out + d).slice(-20000); }); p.stderr.on('data', d => { out = (out + d).slice(-20000); });
  const k = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 15 * 60e3);
  p.on('close', code => { clearTimeout(k); res({ t, code, s: Math.round((Date.now() - t0) / 1000), out }); });
});
const rouges = [];
for (const t of liste) {
  const r = await lancer(t);
  const fin = r.out.trim().split('\n').filter(Boolean);
  console.log(`${r.code === 0 ? 'VERT ' : 'ROUGE'} ${t} (${r.s} s) — ${fin.at(-1) || ''}`);
  if (r.code !== 0) { rouges.push(r.t); console.log(fin.filter(l => /ÉCHEC|ERREUR|Error/i.test(l)).slice(0, 15).map(l => `      ${l.slice(0, 300)}`).join('\n')); }
}
const reste = ecartes.length ? ` ; écartés du bac, lancés par Jacquard à la vérification du lot : ${ecartes.join(', ')}` : '';
console.log(rouges.length ? `\nBILAN : ROUGE (${rouges.length}/${liste.length} : ${rouges.join(', ')})${reste}` : `\nBILAN : VERT (${liste.length} test(s)${liste.some(t => SUITE_GARDE.includes(t)) ? ', suite du garde comprise' : ''})${reste}`);
process.exit(rouges.length ? 1 : 0);
