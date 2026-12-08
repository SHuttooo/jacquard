// Outil « forge » des agents (07/12 soir, server/forge-agents.mjs) : sondes adverses sans réseau (git simulé).
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createForgeAgents, brancheDeTravail, depotValide, dossierDansProjet, JETON_ABSENT, URL_FORGE } from '../server/forge-agents.mjs';
let ok = 0, ko = 0;
const vrai = (v, nom) => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}`); } };

// Branches : seules les branches de travail passent.
for (const b of ['fix/forge', 'lot/74-socle', 'proto/socle', 'feat.a_b-c', 'origin/main-2']) vrai(brancheDeTravail(b) === b, `branche de travail « ${b} » permise`);
for (const b of ['main', 'MAIN', 'master', 'Master', 'HEAD', 'head', 'refs/heads/main', 'refs/heads/x', 'x:main', 'HEAD:main', '+x', '+main', ':main', ':x', 'a..b', '../main', ' main', 'main ', 'a b', 'x~1', 'x^', 'x@{0}', '-f', '--force', '--delete', '-d', 'x.lock', 'x/', '/x', 'a//b', '.x', 'a/.b', 'x.', '', null, undefined, 'a\\b', 'a*', 'a?', 'a[b'])
  vrai(brancheDeTravail(b) === null, `branche « ${String(b)} » refusée`);

// Dépôts : propriétaire/nom seulement.
vrai(depotValide('proprio/jacquard') === 'proprio/jacquard' && depotValide('proprio/jacquard.git') === 'proprio/jacquard', 'dépôt propriétaire/nom');
for (const d of ['jacquard', 'proprio/../root/x', '../x/y', 'a/b/c', 'http://evil/x', 'a/.git', '/a/b', 'a b/c', '', null]) vrai(depotValide(d) === null, `dépôt « ${String(d)} » refusé`);

// Dossiers : dans le projet, pas de lien qui en sort.
const base = mkdtempSync(join(tmpdir(), 'forge-test-')), dehors = mkdtempSync(join(tmpdir(), 'forge-dehors-'));
try {
  mkdirSync(join(base, 'clone', '.git'), { recursive: true });
  let lien = true; try { symlinkSync(dehors, join(base, 'lien')); } catch { lien = false; }
  vrai(!!dossierDansProjet(base, 'clone'), 'clone du projet accepté');
  for (const d of ['../x', '/etc', '..', '', 'clone/../../x']) vrai(dossierDansProjet(base, d) === null, `dossier « ${d} » refusé`);
  if (lien) { vrai(dossierDansProjet(base, 'lien') === null, 'lien qui sort du projet refusé'); vrai(dossierDansProjet(base, 'lien/neuf', { doitExister: false }) === null, 'clone neuf sous un lien sortant refusé'); }
  vrai(dossierDansProjet(base, 'clone', { doitExister: false }) === null, 'cloner par-dessus un dossier existant refusé');
  vrai(!!dossierDansProjet(base, 'neuf', { doitExister: false }), 'dossier neuf accepté pour cloner');

  // Sans jeton : message clair, rien n'est lancé.
  const appels = [];
  const gitFaux = async (args, o = {}) => { appels.push({ args, env: o.env || {} }); if (args.includes('--get')) return { ok: true, out: `${URL_FORGE}/proprio/jacquard.git\n`, err: '' }; return { ok: true, out: '', err: '' }; };
  const sans = createForgeAgents({ jeton: () => null, git: gitFaux, fetchImpl: async () => { throw new Error('pas de réseau'); } });
  for (const [n, p] of [['depots', sans.depots()], ['cloner', sans.cloner({ base, depot: 'proprio/jacquard', dossier: 'n2' })], ['pousser', sans.pousser({ base, dossier: 'clone', branche: 'fix/a' })], ['recuperer', sans.recuperer({ base, dossier: 'clone' })]])
    vrai((await p).erreur === JETON_ABSENT, `${n} sans jeton → « jeton Forgejo absent »`);
  vrai(appels.length === 0, 'sans jeton, aucun git lancé');

  // Avec jeton : le jeton n'est QUE dans l'environnement des git réseau, jamais dans les arguments ; poussée non forcée.
  const J = 'jeton-de-test-0123456789abcdef';
  const avec = createForgeAgents({ jeton: () => J, git: gitFaux });
  appels.length = 0;
  const r = await avec.pousser({ base, dossier: 'clone', branche: 'fix/a' });
  vrai(r.ok && r.branche === 'fix/a', 'poussée d’une branche de travail');
  const push = appels.find(a => a.args.includes('push'));
  vrai(!!push && push.args.at(-1) === 'refs/heads/fix/a:refs/heads/fix/a' && !push.args.some(x => /^(-f|--force|--force-with-lease|--mirror|--delete|-d|\+)/.test(x)), 'refspec exacte, jamais forcée ni suppression');
  vrai(appels.every(a => !a.args.join(' ').includes(J)), 'le jeton n’est jamais dans une ligne de commande');
  vrai(appels.filter(a => a.env.FORGE_JETON === J).every(a => a.args.includes('push') || a.args.includes('fetch') && a.args.some(x => x.startsWith(URL_FORGE))), 'jeton seulement pour les échanges avec la forge');
  vrai(appels.filter(a => a.env.FORGE_JETON).every(a => a.args[0] === '-C' && !a.args[1].startsWith(base)), 'jamais de jeton dans un git lancé dans le dépôt de l’agent');
  vrai((await avec.pousser({ base, dossier: 'clone', branche: 'main' })).erreur?.includes('main'), 'pousser main → refusé avant tout git');
  const gitMauvais = async (args) => args.includes('--get') ? { ok: true, out: 'http://evil.example/x/y.git\n', err: '' } : { ok: true, out: '', err: '' };
  vrai(/forge/.test((await createForgeAgents({ jeton: () => J, git: gitMauvais }).pousser({ base, dossier: 'clone', branche: 'fix/a' })).erreur || ''), 'dépôt « forge » pointant ailleurs → refusé');
} finally { rmSync(base, { recursive: true, force: true }); rmSync(dehors, { recursive: true, force: true }); }

console.log(`\ntest-forge-agents : ${ok} ok, ${ko} échec(s)`); process.exit(ko ? 1 : 0);
