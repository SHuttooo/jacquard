import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import YAML from 'yaml';

const tmp = mkdtempSync(join(tmpdir(), 'jacquard-trois-chantiers-'));
const root = join(tmp, 'depot'), data = join(tmp, 'donnees');
mkdirSync(root); mkdirSync(data);
process.env.JACQUARD_TEST_DIR = data;
// Les appels Git du runner comme ceux des fixtures doivent viser exclusivement ce dépôt jetable.
for (const cle of ['GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete process.env[cle];
process.env.GIT_CONFIG_NOSYSTEM = '1';
process.env.GIT_CONFIG_GLOBAL = join(tmp, 'gitconfig');
process.env.GIT_TEMPLATE_DIR = join(tmp, 'git-templates');
mkdirSync(process.env.GIT_TEMPLATE_DIR);
const { openDb } = await import('../server/db.mjs');
const { createRunner } = await import('../server/runner.mjs');
const { createOrchestration } = await import('../server/orchestration.mjs');
const { createContexte } = await import('../server/contexte.mjs');
const { createArchive } = await import('../server/archive.mjs');
const { brancheDe } = await import('../server/chantiers.mjs');
const regles = YAML.parse(readFileSync(new URL('../config/regles.yaml', import.meta.url), 'utf8'));
const git = (cwd, ...args) => execFileSync('git', args, {
  cwd, encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Travailleur de test', GIT_AUTHOR_EMAIL: 'fixture@localhost',
    GIT_COMMITTER_NAME: 'Travailleur de test', GIT_COMMITTER_EMAIL: 'fixture@localhost' },
}).trim();
const noms = ['ambre', 'indigo', 'ocre'];
const visites = new Map(), recus = [];
const barriere = Promise.withResolvers();
let db, runner, erreurTravailleur, debutOrch;
async function attendre(cond, quoi) {
  const fin = Date.now() + 12000;
  while (!cond()) {
    if (erreurTravailleur) throw erreurTravailleur;
    if (Date.now() > fin) throw new Error(quoi + ' : ' + JSON.stringify([...visites.keys()]) + ' / ' + JSON.stringify(recus));
    await pause(25);
  }
}
try {
  git(root, 'init', '-b', 'master');
  writeFileSync(join(root, 'base.txt'), 'Base commune\n');
  git(root, 'add', '--', 'base.txt'); git(root, 'commit', '-m', 'Base commune');
  mkdirSync(join(root, 'data'));
  git(root, 'worktree', 'add', '-b', 'next', join(root, 'data', 'jacquard-next'), 'HEAD');
  const base = git(root, 'rev-parse', 'next');

  db = openDb(join(data, 'base.sqlite'));
  const contexte = createContexte({ root, projetsDir: join(data, 'projets'), db, getRegles: () => regles });
  // Seul le transport de génération est remplacé. Le runner choisit lui-même cwd et branche pour chaque fil.
  const fournisseurs = noms.map(nom => ({ id: 'fixture-' + nom, type: nom === 'ocre' ? 'openai-local' : 'claude-cli', nom: 'Travailleur synthétique', local: true, supportsHistory: true,
    modele_defaut: 'local', status: async () => ({ ok: true }),
    async *chat({ cwd, history, agent }) {
      try {
        const consigne = history.at(-1)?.content || '';
        assert.ok(consigne.includes('marqueur-' + nom) && !visites.has(nom), 'Appel imprévu au fournisseur synthétique');
        const branche = git(cwd, 'branch', '--show-current');
        if (nom === 'ocre') {
          assert.ok(consigne.includes(branche) && branche.startsWith('chantier/'), 'Le tour local reçoit le nom de sa branche de travail');
        } else {
          assert.equal(branche, agent.env.JACQUARD_CHANTIER_BRANCHE);
          assert.equal(realpathSync(cwd), realpathSync(agent.env.JACQUARD_CHANTIER));
        }
        assert.equal(git(cwd, 'rev-parse', 'HEAD'), base);
        const fichier = nom + '.txt', contenu = 'Travail indépendant : ' + nom + '\n';
        if (nom === 'ocre') await agent.localTools.exec('ecrire_fichier', { chemin: fichier, contenu });
        else writeFileSync(join(cwd, fichier), contenu, { flag: 'wx' });
        assert.equal(readFileSync(join(cwd, fichier), 'utf8'), contenu);
        const v = { nom, cwd, branche, fichier, contenu }; visites.set(nom, v);
        await barriere.promise;
        git(cwd, 'add', '--', fichier); git(cwd, 'commit', '-m', 'Fixture ' + nom);
        v.commit = git(cwd, 'rev-parse', 'HEAD');
        yield { type: 'text', text: `Branche rendue ${branche}, commit ${v.commit}, fichier ${fichier}.` };
        yield { type: 'done', usage: {} };
      } catch (e) { erreurTravailleur = e; throw e; }
    },
  }));
  const byId = Object.fromEntries(fournisseurs.map(f => [f.id, f]));
  runner = createRunner({ db, root, contexte, archive: createArchive({ localDir: join(data, 'archive') }), token: 'fixture', port: 1,
    getRegles: () => regles, getProviders: () => ({ list: fournisseurs, byId }),
    reglages: () => ({ preuve: { actif: false }, fin_de_tour: { actif: false } }) });
  debutOrch = Date.now();
  const orch = createOrchestration({ db, runner, getRegles: () => ({ orchestration: { fils_simultanes: 3, fils_par_projet: 3, fenetre_relais_s: 1 } }),
    notifier: (fil, texte) => recus.push({ fil, texte }) });
  const projet = db.createProject({ id: 'jacquard-next', name: 'Projet temporaire', kind: 'code', niveau: 'edition' });
  const parent = db.createThread({ project_id: projet.id, title: 'Coordination du parcours', kind: 'coordinateur' });
  db.addMessage({ thread_id: parent.id, role: 'user', author: 'proprio', content: 'Préparer trois modifications indépendantes.' });
  const fils = noms.map(n => orch.lancer({ from: projet.id, th: parent.id, cible: projet, titre: 'Rédaction ' + n,
    consigne: 'Créer le fichier dédié pour marqueur-' + n, sel: 'fixture-' + n + ':local' }).fil);
  await attendre(() => visites.size === 3, 'Les trois travailleurs doivent atteindre la barrière');
  assert.deepEqual(new Set(runner.running.keys()), new Set(fils));
  const chantiers = [...visites.values()];
  assert.equal(new Set(chantiers.map(v => realpathSync(v.cwd))).size, 3);
  assert.equal(new Set(chantiers.map(v => v.branche)).size, 3);
  const inscrits = git(root, 'worktree', 'list', '--porcelain');
  for (const [i, fil] of fils.entries()) {
    const v = visites.get(noms[i]);
    assert.equal(v.branche, brancheDe(fil));
    assert.equal(realpathSync(v.cwd), realpathSync(runner.chantiers.dirDe(fil)));
    assert.ok(inscrits.includes('branch refs/heads/' + v.branche));
    assert.equal(db.getThread(fil).parent_thread_id, parent.id);
    for (const autre of chantiers) assert.equal(existsSync(join(v.cwd, autre.fichier)), v === autre);
  }
  barriere.resolve();
  await attendre(() => chantiers.every(v => v.commit && recus.some(r => r.fil === parent.id && r.texte.includes(v.commit))), 'Trois comptes rendus du coordinateur');
  for (const [i, fil] of fils.entries()) {
    const v = visites.get(noms[i]);
    assert.equal(git(root, 'rev-parse', v.branche), v.commit);
    assert.equal(git(root, 'rev-parse', v.commit + '^'), base);
    assert.equal(git(root, 'diff', '--name-only', base, v.branche), v.fichier);
    assert.equal(git(root, 'show', v.branche + ':' + v.fichier), v.contenu.trimEnd());
    assert.ok(recus.some(r => r.texte.includes(v.branche) && r.texte.includes(v.commit)));
    assert.ok(db.listMessages(fil).some(m => m.role === 'assistant' && m.content.includes(v.commit)));
  }
  assert.equal(git(root, 'rev-parse', 'next'), base);
  assert.equal(git(join(root, 'data', 'jacquard-next'), 'status', '--porcelain'), '');
  assert.equal(existsSync(join(contexte.projectDir(projet.id), 'ocre.txt')), false);
  assert.equal(git(root, 'remote'), '');
  console.log('Trois fils simultanés, trois worktrees Git isolés, trois commits indépendants et trois branches rendues au coordinateur.');
} finally {
  barriere.resolve();
  if (runner) {
    const limite = Date.now() + 3000;
    while (runner.running.size && Date.now() < limite) await pause(25);
    // L'orchestrateur repompe sa file au démarrage (3 s) et après le dernier compte rendu (20 ms).
    await pause(Math.max(300, (debutOrch || 0) + 3100 - Date.now()));
  }
  db?.raw.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
