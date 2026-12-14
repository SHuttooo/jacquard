// Chantiers de jacquard-next (server/chantiers.mjs) : une copie git par fil, commit par l'agent, livraison dans next
// une à la fois, conflit annulé proprement, état réel. Dépôt jetable dans le dossier temporaire.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createChantiers, ENV_GIT_AGENT, brancheDe } from '../server/chantiers.mjs';
import { sandboxBash } from '../server/runner.mjs';
import { verifierCondition, decrireCondition } from '../server/attente.mjs';

let ok = 0, ko = 0;
const vrai = (c, m) => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m); } };
const root = mkdtempSync(join(tmpdir(), 'jacquard-chantiers-'));
const env = { ...process.env, ...ENV_GIT_AGENT };
const g = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
try {
  g(['init', '-q', '-b', 'master']);
  writeFileSync(join(root, 'a.mjs'), 'export const a = 1;\n'); writeFileSync(join(root, '.gitignore'), 'data/\n');
  g(['add', '-A']); g(['commit', '-qm', 'base']);
  g(['branch', 'next']); g(['worktree', 'add', '-q', join(root, 'data', 'jacquard-next'), 'next']);
  const ch = createChantiers({ root });
  vrai(ch.actif(), 'actif quand next existe');

  const A = 'aaaaaaaa-1111', B = 'bbbbbbbb-2222';
  const ca = ch.assurer(A), cb = ch.assurer(B);
  vrai(ca && existsSync(join(ca.dir, 'a.mjs')) && ca.branche === brancheDe(A), 'chantier créé à partir de next, branche chantier/<fil>');
  vrai(ca.dir !== cb.dir && ch.assurer(A).dir === ca.dir, 'un chantier par fil, réutilisé au tour suivant');
  vrai(ca.ecritureGit.some(p => /worktrees/.test(p)) && ca.ecritureGit.includes(join(root,'.git','refs','heads','chantier','aaaaaaaa')) && !ca.ecritureGit.includes(join(root,'.git','refs','heads','chantier')) && !ca.ecritureGit.some(p => /refs[\\/]heads$/.test(p)), 'bac à sable : admin du worktree + refs/heads/chantier/<fil> seulement (pas next ni master)');

  const sb = sandboxBash({ root, ecriture: [ca.dir], tmp: join(root, 'tmp'), gitEcriture: ca.ecritureGit, maison: join(root, 'maison') });
  vrai(sb.filesystem.allowWrite.includes(ca.dir) && ca.ecritureGit.every(p => sb.filesystem.allowWrite.includes(p)), 'sandboxBash ouvre le chantier et son git');
  vrai(!sb.filesystem.allowWrite.includes(join(root, 'data', 'jacquard-next')), 'sandboxBash ne donne pas la copie next partagée');

  // L'agent commite dans son chantier (identité par l'environnement, sans git -c).
  writeFileSync(join(ca.dir, 'b.mjs'), 'export const b = 2;\n'); g(['add', '-A'], ca.dir); g(['commit', '-qm', 'ajout b'], ca.dir);
  let r = await ch.livrer(A, { note: 'essai' });
  vrai(r.ok && r.livre === 1 && existsSync(join(root, 'data', 'jacquard-next', 'b.mjs')), 'livraison : fusion dans next');
  vrai(g(['rev-list', '--count', 'next..' + brancheDe(A)]) === '0' && g(['rev-list', '--count', brancheDe(A) + '..next']) === '0', 'chantier aligné sur next après livraison');
  r = await ch.livrer(A); vrai(r.ok && r.rien, 'rien à livrer : réponse claire');

  // Non commité → refus.
  writeFileSync(join(ca.dir, 'a.mjs'), 'export const a = 3;\n');
  r = await ch.livrer(A); vrai(!r.ok && /non commité/.test(r.erreur), 'chantier non commité : refus');
  g(['commit', '-qam', 'a=3'], ca.dir);

  // Conflit : B modifie la même ligne ; livraisons en parallèle sérialisées.
  writeFileSync(join(cb.dir, 'a.mjs'), 'export const a = 4;\n'); g(['commit', '-qam', 'a=4'], cb.dir);
  const [ra, rb] = await Promise.all([ch.livrer(A), ch.livrer(B)]);
  vrai(ra.ok && !rb.ok && rb.conflits?.includes('a.mjs') && rb.next_intact, 'conflit : refus, liste des fichiers, next intact');
  vrai(!existsSync(join(root, '.git', 'worktrees', 'jacquard-next', 'MERGE_HEAD')) && g(['status', '--porcelain', '--untracked-files=no'], join(root, 'data', 'jacquard-next')) === '', 'aucune fusion laissée ouverte dans next');
  vrai(readFileSync(join(root, 'data', 'jacquard-next', 'a.mjs'), 'utf8').includes('3'), 'next garde la livraison de A');

  // B résout dans son chantier et relivre.
  try { g(['merge', 'next'], cb.dir); } catch {}
  writeFileSync(join(cb.dir, 'a.mjs'), 'export const a = 34;\n'); g(['add', '-A'], cb.dir); g(['commit', '-qm', 'résolu'], cb.dir);
  r = await ch.livrer(B); vrai(r.ok && readFileSync(join(root, 'data', 'jacquard-next', 'a.mjs'), 'utf8').includes('34'), 'après git merge next et résolution : livré');

  // Copie next modifiée hors chantier (30/11) : le serveur met de côté (git stash) et livre, sans rien demander à l’utilisateur.
  { const nd = join(root, 'data', 'jacquard-next'); writeFileSync(join(nd, 'a.mjs'), readFileSync(join(nd, 'a.mjs'), 'utf8') + '// traîne\n');
    g(['merge', '-q', 'next'], cb.dir); writeFileSync(join(cb.dir, 'e.mjs'), 'export const e = 1;\n'); g(['add', '-A'], cb.dir); g(['commit', '-qm', 'e'], cb.dir);
    const r2 = await ch.livrer(B);
    vrai(r2.ok && r2.mis_de_cote?.fichiers?.length === 1 && existsSync(join(nd, 'e.mjs')) && /mis de côté/.test(g(['stash', 'list'], nd)) && !readFileSync(join(nd, 'a.mjs'), 'utf8').includes('traîne'), 'next modifiée hors chantier : mise de côté (git stash) puis livrée');
    g(['stash', 'drop', '-q'], nd); }

  // Syntaxe cassée : rien n'est livré.
  writeFileSync(join(ca.dir, 'c.mjs'), 'export const = ;\n'); g(['add', '-A'], ca.dir); g(['commit', '-qm', 'cassé'], ca.dir);
  const avant = g(['rev-parse', 'next']);
  r = await ch.livrer(A); vrai(!r.ok && /syntaxe/.test(r.erreur) && g(['rev-parse', 'next']) === avant, 'erreur de syntaxe : rien livré');

  const vc = verifierCondition({ commit: { hash: 'ABCDEF1', branche: 'next' } });
  vrai(vc.verification?.commit?.hash === 'abcdef1' && /dans next/.test(decrireCondition(vc.verification)), 'attente : condition « commit dans next » acceptée et lisible');
  vrai(!!verifierCondition({ commit: { hash: 'zz', branche: 'next' } }).error && !!verifierCondition({ commit: { hash: 'abcdef1', branche: 'master; rm' } }).error, 'attente : condition commit invalide refusée');
  const e = ch.etat();
  vrai(e.next && e.next.commits_pas_en_service > 0 && e.chantiers.length === 2 && e.chantiers.some(c => c.commits_a_livrer === 1), 'etat() : next et chantiers lus dans git');
  // Fiche 8c250a5bd3f6 : état git réel du chantier du fil, lu hors du bac à sable (non suivis compris).
  vrai(!('ton_chantier' in e), 'etat() sans fil : pas de ton_chantier');
  writeFileSync(join(ca.dir, 'nouveau.txt'), 'x\n');
  const t = ch.etat({ fil: A }).ton_chantier;
  vrai(t && t.branche === brancheDe(A) && !t.git_status.propre && t.git_status.fichiers.some(l => /\?\? nouveau\.txt/.test(l)) && /fait foi/.test(t.note), 'etat({ fil }) : ton_chantier avec git_status réel (non suivis compris) et la note sur le bac');
  rmSync(join(ca.dir, 'nouveau.txt'));
  vrai(ch.etat({ fil: A }).ton_chantier.git_status.propre === true, 'ton_chantier : propre une fois le fichier retiré');
  vrai(!('ton_chantier' in ch.etat({ fil: 'cccccccc-inconnu' })), 'fil sans chantier : pas de ton_chantier');

  // Fiche du 30/11 : reprise d'un ancien fil → chantier remis à jour sur next (avance, fusion, conflit signalé, sale).
  const C = 'cccc0001-x', D = 'dddd0001-x', E = 'eeee0001-x', F = 'ffff0001-x';
  const cc = ch.assurer(C), cd = ch.assurer(D), ce = ch.assurer(E), cf = ch.assurer(F);
  for (const x of [C, D, E, F]) ch.prendreSynchro(x);
  writeFileSync(join(cd.dir, 'd.mjs'), 'export const d = 1;\n'); g(['add', '-A'], cd.dir); g(['commit', '-qm', 'ajout d'], cd.dir);
  writeFileSync(join(ce.dir, 'z.mjs'), 'export const z = "chantier";\n'); g(['add', '-A'], ce.dir); g(['commit', '-qm', 'z chantier'], ce.dir);
  writeFileSync(join(cf.dir, 'a.mjs'), 'export const a = 99;\n'); // non commité
  const nx = join(root, 'data', 'jacquard-next');
  writeFileSync(join(nx, 'z.mjs'), 'export const z = "next";\n'); writeFileSync(join(nx, 'n.mjs'), 'export const n = 1;\n'); g(['add', '-A'], nx); g(['commit', '-qm', 'next avance'], nx);
  const headE = g(['rev-parse', 'HEAD'], ce.dir), headF = g(['rev-parse', 'HEAD'], cf.dir);
  ch.assurer(C); let s = ch.prendreSynchro(C);
  vrai(s?.etat === 'avance' && existsSync(join(cc.dir, 'n.mjs')) && g(['rev-list', '--count', brancheDe(C) + '..next']) === '0', 'reprise sans commit à livrer : avance rapide sur next');
  vrai(/avance rapide/.test(ch.phraseSynchro(s)) && ch.prendreSynchro(C) === null, 'phrase claire, rendue une seule fois');
  ch.assurer(D); s = ch.prendreSynchro(D);
  vrai(s?.etat === 'fusion' && s.a_livrer === 1 && existsSync(join(cd.dir, 'n.mjs')) && existsSync(join(cd.dir, 'd.mjs')) && g(['rev-list', '--count', brancheDe(D) + '..next']) === '0', 'reprise avec commits à livrer : next fusionné sans conflit, le travail du fil gardé');
  ch.assurer(D); vrai(ch.prendreSynchro(D) === null, 'déjà à jour : rien à dire');
  ch.assurer(E); s = ch.prendreSynchro(E);
  vrai(s?.etat === 'conflit' && s.conflits.includes('z.mjs') && g(['rev-parse', 'HEAD'], ce.dir) === headE && !existsSync(join(ch.adminDe(ce.dir), 'MERGE_HEAD')) && g(['status', '--porcelain', '--untracked-files=no'], ce.dir) === '', 'conflit : fusion annulée, chantier intact');
  vrai(/ATTENTION/.test(ch.phraseSynchro(s)) && /z\.mjs/.test(ch.phraseSynchro(s)) && /git merge next/.test(ch.phraseSynchro(s)), 'conflit : signalé clairement (fichiers + geste)');
  ch.assurer(F); s = ch.prendreSynchro(F);
  vrai(s?.etat === 'fusion' && s.commit_auto === 1 && g(['rev-parse', 'HEAD'], cf.dir) !== headF && readFileSync(join(cf.dir, 'a.mjs'), 'utf8').includes('99') && /Travail en cours du fil/.test(g(['log', '--format=%s', '-3'], cf.dir)) && g(['status', '--porcelain', '--untracked-files=no'], cf.dir) === '' && /commités automatiquement/.test(ch.phraseSynchro(s)), 'fichiers non commités (fiche 8eaed0) : commités automatiquement (« Travail en cours »), puis next fusionné, rien de perdu', JSON.stringify(s));
  const src = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  vrai(/chantiers\.prendreSynchro\(thread\.id\)/.test(src) && /role: 'evenement'[^\n]*chantier_synchro/.test(src), 'runner : la remise à jour est dite à l’agent et dans le fil');
} finally {
  try { rmSync(root, { recursive: true, force: true }); } catch {}
}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
