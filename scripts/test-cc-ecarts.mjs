// Écarts avec Claude Code (1/12, docs : donnees/ecarts-claude-code-2026-12-01.md) :
//  1. #29 : le bac Bash écrit et voit là où Write écrit (fil direct, « toujours autoriser », dossier donné dans Administratif) ;
//  2. E2 : après une erreur de Bash, note « cause probable + prochaine étape » (crochet après outil, outil commande) ;
//  3. E3 : bloc Environnement du tour (dossier de travail, où Bash écrit, git lu hors du bac).
// Aucun modèle appelé. Sous Linux avec bwrap : vrai bac à sable bubblewrap pour le point 1.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sandboxBash, dossiersEcritureBac, dossiersToujoursAutorises, CROCHETS_APRES_OUTIL } from '../server/runner.mjs';
import { indiceErreur, texteErreurCrochet, ctxDepuisEnv } from '../server/indices-erreurs.mjs';
import { blocEnvironnement, instantaneGit } from '../server/environnement-tour.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const B = mkdtempSync(join(tmpdir(), 'cc-ecarts-'));
try {
  // ---------- 1. #29 : listes du bac ----------
  const root = join(B, 'app'), dir = join(root, 'data', 'projets', 'jacquard'), dirFil = join(dir, 'fils', 'abcd1234');
  const Et = join(B, 'nas', 'Etudes'), Pr = join(B, 'nas', 'Projets'), Ad = join(B, 'nas', 'Administratif'), Br = join(B, 'nas', 'Brut'), maison = join(B, 'maison');
  for (const d of [dirFil, join(root, 'config'), join(root, 'server'), Et, join(Pr, 'autre'), join(Ad, 'Pro'), join(Ad, 'Banque'), join(Br, 'x'), maison, join(B, 'ailleurs', 'accorde')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(Ad, 'Banque', 'releve.pdf'), 'secret'); writeFileSync(join(Ad, 'Pro', 'devis.md'), 'devis');
  const racines = [{ nom: 'Etudes', reel: Et, droit: 'ecriture' }, { nom: 'Projets', reel: Pr, droit: 'lecture' }, { nom: 'Administratif', reel: Ad, droit: 'sur_accord' }, { nom: 'Brut', reel: Br, droit: 'lecture' }];

  const ecr = dossiersEcritureBac({ dirFil, ecritureProjet: [dir], ecritureEnPlus: [Et] });
  check('Fil direct : le bac écrit dans son propre dossier et les dossiers donnés, jamais dans tout le dossier du projet racine (#30)', ecr.includes(dirFil) && !ecr.includes(dir) && ecr.includes(Et), JSON.stringify(ecr));
  check('Sans fil direct : mêmes dossiers que le garde', JSON.stringify(dossiersEcritureBac({ ecritureProjet: [dir], ecritureEnPlus: [Et] })) === JSON.stringify([dir, Et]));

  const fr = join(B, 'regles-autorisees.json');
  writeFileSync(fr, JSON.stringify([
    { outil: 'ecriture', dossier: join(B, 'ailleurs', 'accorde') }, // gardé
    { outil: 'ecriture', dossier: join(root, 'server') },            // code de Jacquard : jamais
    { outil: 'ecriture', dossier: '/' },                             // tout le disque : jamais
    { outil: 'ecriture', dossier: join(B, 'nas') },                  // au-dessus des racines : jamais
    { outil: 'ecriture', dossier: join(Br, 'x') },                   // dans Brut : jamais
    { outil: 'ecriture', dossier: join(Ad, 'Banque') },              // dans une racine sur accord : jamais
    { outil: 'ecriture', dossier: join(maison, '.ssh') },            // maison : jamais
    { outil: 'ecriture', dossier: join(B, 'absent') },               // n'existe pas
    { outil: 'Bash', prefixe: 'ls' },                                // pas une règle de dossier
  ]));
  const tj = dossiersToujoursAutorises(fr, { root, racines, maison });
  check('« Toujours autoriser » en écriture : donné au bac', JSON.stringify(tj) === JSON.stringify([join(B, 'ailleurs', 'accorde')]), JSON.stringify(tj));
  check('« Toujours autoriser » : fichier absent ou illisible → rien', dossiersToujoursAutorises(join(B, 'nope.json'), { root, racines, maison }).length === 0);

  const tmp = join(B, 'tmp');
  const avant = sandboxBash({ root, ecriture: [dirFil, Et], tmp, racines, maison });
  check('Sans dossier donné : Administratif reste masqué en entier', avant.filesystem.denyRead.includes(Ad));
  const sb = sandboxBash({ root, ecriture: [...ecr, join(Ad, 'Pro')], tmp, racines, maison, lectureDonnee: [join(Ad, 'Pro')] });
  const dr = sb.filesystem.denyRead;
  check('#29 : dossier donné dans Administratif (Pro) plus masqué', !dr.includes(Ad) && !dr.some(p => p === join(Ad, 'Pro') || p.startsWith(join(Ad, 'Pro') + '/')), JSON.stringify(dr));
  check('#29 : le reste d\'Administratif reste masqué (Banque)', dr.includes(join(Ad, 'Banque')), JSON.stringify(dr));
  check('Masques fixes inchangés (maison, config, Brut non écrivable)', dr.includes(maison) && dr.includes(join(root, 'config')) && sb.filesystem.denyWrite.includes('/mnt/nas/Brut'));
  const lecSeule = sandboxBash({ root, ecriture: [dirFil], tmp, racines, maison, lectureDonnee: [join(Ad, 'Pro')] });
  check('Dossier donné en LECTURE dans Administratif : visible, pas écrivable', !lecSeule.filesystem.denyRead.includes(Ad) && lecSeule.filesystem.denyRead.includes(join(Ad, 'Banque')) && !lecSeule.filesystem.allowWrite.includes(join(Ad, 'Pro')));

  // Vrai bubblewrap (Linux) : mêmes montages que jacquard-fichiers (server/mcp-fichiers.mjs, lancer).
  const bw = process.platform === 'linux' && spawnSync('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--', 'true']).status === 0;
  if (bw) {
    const dans = (bac, cmd) => {
      const fs = bac.filesystem, a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--unshare-net', '--die-with-parent'];
      for (const p of fs.allowWrite) if (existsSync(p)) a.push('--bind', p, p);
      for (const p of fs.denyRead) { if (!existsSync(p)) continue; a.push(...(readdirOk(p) ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p])); }
      return spawnSync('bwrap', [...a, '--', 'sh', '-c', cmd], { encoding: 'utf8' });
    };
    const readdirOk = p => { try { return execFileSync('test', ['-d', p]) !== null; } catch { return false; } };
    // Write (hors bac) après le lancement, puis Bash.
    writeFileSync(join(dirFil, 'note.md'), 'x');
    const r1 = dans(sb, `cat '${join(dirFil, 'note.md')}' && echo ok > '${join(dirFil, 'depuis-bash.txt')}' && cat '${join(Ad, 'Pro', 'devis.md')}' && echo ok > '${join(Ad, 'Pro', 'bash.txt')}'; echo; echo "BANQUE=$(ls '${join(Ad, 'Banque')}' | wc -l)"`);
    check('bwrap : Bash lit et écrit dans le dossier du fil direct', existsSync(join(dirFil, 'depuis-bash.txt')), r1.stderr);
    const r1b = dans(sb, `echo x > '${join(dir, 'racine.txt')}'`);
    check('bwrap : Bash n\'écrit pas à la racine du projet (fiche CONTEXTE protégée, #30)', r1b.status !== 0 && !existsSync(join(dir, 'racine.txt')), r1b.stderr);
    check('bwrap : Bash voit et écrit dans le dossier donné d\'Administratif', /devis/.test(r1.stdout) && existsSync(join(Ad, 'Pro', 'bash.txt')), r1.stdout + r1.stderr);
    check('bwrap : Banque (non donnée) reste vide pour Bash', /BANQUE=\s*0\b/.test(r1.stdout), r1.stdout);
    const r2 = dans(avant, `echo x > '${join(dir, 'interdit.txt')}'`);
    check('bwrap : sans le correctif, le dossier du projet était en lecture seule (reproduction #29)', r2.status !== 0 && /Read-only/i.test(r2.stderr) && !existsSync(join(dir, 'interdit.txt')), r2.stderr);
  } else console.log('(bwrap absent ou refusé : partie bubblewrap sautée)');

  // ---------- 2. E2 : notes après erreur ----------
  const ctx = { ecriture: [dirFil, Et], domaines: ['registry.npmjs.org'] };
  check('EROFS → où Bash écrit, Write/Edit, ne pas relancer', /n'écrit pas dans ce dossier/.test(indiceErreur('touch: cannot touch \'/mnt/nas/Brut/a\': Read-only file system', ctx)) && indiceErreur('Read-only file system', ctx).includes(Et));
  check('Réseau coupé → domaines permis, WebFetch', /registry\.npmjs\.org/.test(indiceErreur('curl: (6) Could not resolve host: exemple.fr', ctx)) && /WebFetch/.test(indiceErreur('getaddrinfo ENOTFOUND exemple.fr', ctx)));
  check('Programme absent → pas d\'installation sans accord', /Ne l'installe pas/.test(indiceErreur('bash: line 1: matlab: command not found', ctx)));
  check('Permission refusée → règle, pas de contournement', /pas une panne/.test(indiceErreur('cat: /x: Permission denied', ctx)));
  check('Erreur inconnue → pas de note', indiceErreur('SyntaxError: Unexpected token', ctx) === '' && indiceErreur('', ctx) === '');
  check('Crochet : seul stderr/erreur compte (pas stdout)', texteErreurCrochet({ tool_response: { stdout: 'Permission denied dans mes notes', stderr: '' } }) === '' && /EROFS/.test(texteErreurCrochet({ error: 'EROFS: read-only' })));
  check('Contexte du crochet lu dans l\'environnement', JSON.stringify(ctxDepuisEnv({ JACQUARD_BAC_ECRITURE: '/a;/b', JACQUARD_BAC_DOMAINES: 'x.org' })) === JSON.stringify({ ecriture: ['/a', '/b'], domaines: ['x.org'] }));
  const crochet = (entree, env = {}) => spawnSync(process.execPath, [join(ROOT, 'server', 'apres-outil.mjs')], { input: typeof entree === 'string' ? entree : JSON.stringify(entree), encoding: 'utf8', env: { ...process.env, ...env }, timeout: 8000 });
  const c1 = crochet({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'touch /x' }, error: 'touch: cannot touch \'/x\': Read-only file system' }, { JACQUARD_BAC_ECRITURE: dirFil });
  let j1 = null; try { j1 = JSON.parse(c1.stdout); } catch {}
  check('apres-outil.mjs : échec Bash → additionalContext (même évènement)', c1.status === 0 && j1?.hookSpecificOutput?.hookEventName === 'PostToolUseFailure' && j1.hookSpecificOutput.additionalContext.includes(dirFil), c1.stdout + c1.stderr);
  const c2 = crochet({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: 'ok', stderr: '' } });
  const c3 = crochet({ hook_event_name: 'PostToolUse', tool_name: 'Write', error: 'Read-only file system' });
  const c4 = crochet('pas du json');
  check('apres-outil.mjs : succès, autre outil, entrée illisible → rien, code 0', [c2, c3, c4].every(c => c.status === 0 && c.stdout === ''), JSON.stringify([c2.stdout, c3.stdout, c4.stdout]));
  check('Crochets après outil déclarés sur Bash seulement (PostToolUse, PostToolUseFailure)', JSON.stringify(CROCHETS_APRES_OUTIL) === JSON.stringify(['PostToolUse', 'PostToolUseFailure']));
  const src = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
  check('runner : bac = ecritureBac, dossiers donnés passés en lecture, crochet apres-outil branché', /sandbox: sandboxBash\(\{[^}]*ecriture: ecritureBac, lectureDonnee: donnes\.map/.test(src) && /apres-outil\.mjs/.test(src) && /JACQUARD_BAC_ECRITURE/.test(src));
  const mf = readFileSync(join(ROOT, 'server', 'mcp-fichiers.mjs'), 'utf8');
  check('jacquard-fichiers (Gemini, Qwen) : note ajoutée à une commande en erreur', /indiceErreur\(r\.sortie, (ctxBac\(\)|\{ \.\.\.ctxBac\(\), commande: a\.commande \})\)/.test(mf));

  // ---------- 3. E3 : bloc Environnement ----------
  const depot = join(B, 'depot'); mkdirSync(depot);
  const g = (...a) => execFileSync('git', ['-C', depot, ...a], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  let gitOk = true; try { g('init', '-q', '-b', 'essai'); writeFileSync(join(depot, 'a.txt'), '1'); g('add', '.'); g('commit', '-q', '-m', 'premier commit'); writeFileSync(join(depot, 'a.txt'), '2'); writeFileSync(join(depot, 'b.txt'), 'n'); } catch { gitOk = false; }
  if (gitOk) {
    const ig = instantaneGit(depot);
    check('Instantané git : branche, fichiers modifiés et nouveaux, dernier commit', /^essai/.test(ig?.branche) && ig.fichiers.some(f => /a\.txt/.test(f)) && ig.fichiers.some(f => /\?\? b\.txt/.test(f)) && /premier commit/.test(ig.commits[0]), JSON.stringify(ig));
    const bl = blocEnvironnement({ cwd: depot, ecritureBash: [depot, tmp] });
    check('Bloc Environnement : dossier, où Bash écrit, git qui fait foi', bl.startsWith('<environnement>') && bl.includes(`Dossier de travail : ${depot}`) && bl.includes(`écrit seulement dans : ${depot}, ${tmp}`) && /fait foi/.test(bl) && /premier commit/.test(bl), bl);
    check('Instantané git : aucun verrou laissé (index.lock)', !existsSync(join(depot, '.git', 'index.lock')));
  } else console.log('(git absent : partie git sautée)');
  const nd = blocEnvironnement({ cwd: join(B, 'ailleurs'), ecritureBash: null });
  check('Hors dépôt, sans bac (Windows) : le dit, pas de ligne Bash', /pas un dépôt/.test(nd) && !/Bash/.test(nd), nd);
  check('runner : bloc Environnement dans <etat_actuel> (etatTour), coupable par moteur.bloc_environnement', /etatTour: \[extraSystem \|\| '', blocEnv\]/.test(src) && /bloc_environnement !== false/.test(src));
} finally { try { rmSync(B, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
