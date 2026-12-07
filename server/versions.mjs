// Versions de Jacquard : Jacquard s'améliore dans une copie séparée (branche « next », dossier jacquard-next),
// jamais dans la version qui tourne. La mise à jour n'est appliquée que sur un clic de l’utilisateur.
// Les versions majeures sont gardées en tags git annotés (v0.3, v0.4…).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function createVersions({ root, db, contexte, emit }) {
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return ''; } };
  const nextDir = join(root, 'data', 'jacquard-next'); // dans data/ (ignoré par git), donc dans le dossier jacquard
  const BR = 'next';

  function version() { try { return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version; } catch { return '?'; } }

  function etat() {
    const main = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const tags = tryGit(['tag', '-l', 'v*', '--sort=-v:refname', '--format=%(refname:short)|%(creatordate:iso8601)|%(contents:subject)'])
      .split('\n').filter(Boolean).map(l => { const [tag, date, note] = l.split('|'); return { tag, date, note }; });
    const branche = !!tryGit(['rev-parse', '--verify', '--quiet', BR]);
    const enAvance = branche ? tryGit(['log', `${main}..${BR}`, '--format=%h|%ad|%s', '--date=iso']).split('\n').filter(Boolean).map(l => { const [h, d, s] = l.split('|'); return { h, d, s }; }) : [];
    const nonCommite = existsSync(nextDir) ? tryGit(['status', '--porcelain'], nextDir).split('\n').filter(Boolean).length : 0;
    const diff = branche ? tryGit(['diff', '--shortstat', `${main}...${BR}`]) : '';
    const fichiers_securite = branche ? tryGit(['diff', '--name-only', `${main}...${BR}`]).split('\n').filter(f => SECU.test(f)) : [];
    return { version: version(), branche_principale: main, tags, suivante: { existe: branche && existsSync(nextDir), dossier: nextDir, commits: enAvance, non_commite: nonCommite, diff, fichiers_securite }, projet: db.getProject('jacquard-next') ? 'jacquard-next' : null };
  }

  // Fichiers qui définissent la sécurité : toute modification exige une revue explicite avant « Appliquer ».
  const SECU = /^(server\/(garde|securite|index|runner|mcp|versions)\.mjs|server\/providers\/|config\/regles\.yaml|electron\/|plugin\/)/;
  function diffSecurite() {
    const main = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const files = tryGit(['diff', '--name-only', `${main}...${BR}`]).split('\n').filter(f => SECU.test(f));
    return files.length ? tryGit(['diff', `${main}...${BR}`, '--', ...files]).slice(0, 200000) : '';
  }

  function preparer() {
    if (tryGit(['status', '--porcelain']).length) git(['add', '-A']), git(['commit', '-m', 'Sauvegarde avant préparation de la version suivante']);
    if (!tryGit(['rev-parse', '--verify', '--quiet', BR])) git(['branch', BR]);
    if (!existsSync(nextDir)) git(['worktree', 'add', nextDir, BR]);
    // Les fichiers de travail de l'agent ne vont pas dans le code.
    const gi = join(nextDir, '.gitignore');
    const cur = existsSync(gi) ? readFileSync(gi, 'utf8') : '';
    if (!cur.includes('/CONTEXTE.md')) writeFileSync(gi, cur.trimEnd() + '\n/CONTEXTE.md\n/journal.md\n/donnees/\n/memoire.md\n', 'utf8');
    // Ces lignes sont commitées tout de suite : sinon « Appliquer » refuserait une copie next « non commitée ».
    if (tryGit(['status', '--porcelain', '.gitignore'], nextDir)) { git(['add', '.gitignore'], nextDir); git(['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost', 'commit', '-m', 'next : ignorer les fichiers de travail de l\'agent'], nextDir); }
    // La copie next repart de la version en service la plus récente (sans perdre son propre travail).
    const main = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
    if (tryGit(['rev-list', '--count', `${BR}..${main}`]) !== '0' && !tryGit(['merge', '--ff-only', main], nextDir)) tryGit(['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost', 'merge', '--no-edit', main], nextDir);
    let p = db.getProject('jacquard-next');
    if (!p) {
      p = db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', parent_id: 'jacquard', kind: 'code', niveau: 'execution', dossier: nextDir,
        but: 'Améliorer Jacquard dans une copie séparée. Rien ne change dans la version en service tant que l’utilisateur n\'a pas validé la mise à jour.' });
      writeFileSync(join(nextDir, 'CONTEXTE.md'), `# Jacquard — version suivante

## But
Améliorer Jacquard (son code, son interface, ses règles) dans cette copie. La version en service n'est jamais touchée.

## Règles
- Tu travailles uniquement dans ce dossier (copie git, branche « next »).
- Chaque amélioration = un commit clair (git add, git commit). Jamais de git push.
- Tester avant de dire que c'est fini : \`node --check\` sur chaque fichier modifié, et les scripts de \`scripts/\` quand ils existent.
- Ne touche pas aux fichiers de config qui contiennent des chemins personnels sans le dire.
- La mise à jour de la version en service est faite par l’utilisateur (bouton « Appliquer » dans Réglages → Versions).
`, 'utf8');
      contexte.journal('jacquard-next', 'Copie de travail créée (branche next)');
      emit({ type: 'project', project: p });
    }
    return etat();
  }

  function appliquer({ majeure = false, note = '' } = {}) {
    if (tryGit(['status', '--porcelain'], nextDir)) throw new Error('la version suivante a des modifications non enregistrées (commit) : demande à son agent de les enregistrer');
    // Garde-fou : les tests de sécurité de la version suivante doivent passer avant d'entrer en service (règles absolues
    // de l’utilisateur comprises, ex. Google seulement par les connecteurs).
    const t = spawnSync(process.execPath, ['--no-warnings', join(nextDir, 'scripts', 'test-securite.mjs')], { cwd: nextDir, encoding: 'utf8', timeout: 300000 });
    if (t.status !== 0) throw new Error(`tests de sécurité de la version suivante en échec : ${(String(t.stdout).match(/ÉCHEC.*$/gm) || [t.stderr || 'erreur']).slice(0, 5).join(' ; ')}`);
    if (tryGit(['status', '--porcelain']).length) { git(['add', '-A']); git(['commit', '-m', 'Sauvegarde avant mise à jour']); }
    const avant = git(['rev-parse', 'HEAD']);
    git(['merge', '--no-ff', BR, '-m', `Mise à jour depuis la version suivante${note ? ' : ' + note : ''}`]);
    let tag = null;
    if (majeure) {
      const pj = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      const [maj, min] = pj.version.split('.').map(Number);
      pj.version = `${maj}.${min + 1}.0`;
      writeFileSync(join(root, 'package.json'), JSON.stringify(pj, null, 2) + '\n', 'utf8');
      git(['add', 'package.json']);
      git(['commit', '-m', `Version ${pj.version}`]);
      tag = `v${maj}.${min + 1}`;
      git(['tag', '-a', tag, '-m', note || `Version ${pj.version}`]);
    }
    // La copie suivante repart de la version à jour.
    tryGit(['merge', tryGit(['rev-parse', '--abbrev-ref', 'HEAD'])], nextDir);
    contexte.journal('jacquard', `Mise à jour appliquée${tag ? ` (${tag})` : ''} : ${note || ''} (retour arrière possible : git reset --hard ${avant.slice(0, 8)})`);
    return { ok: true, tag, avant, etat: etat() };
  }

  // Avant de mettre « next » en service (bouton Appliquer) : copie enregistrée et tests de sécurité verts.
  // Le déploiement lui-même passe par mises-a-jour.mjs (version précédente gardée, notes, un seul redémarrage).
  function verifierSuivante() {
    if (!existsSync(nextDir)) throw Object.assign(new Error('pas de version suivante'), { code: 404 });
    if (tryGit(['status', '--porcelain'], nextDir)) throw Object.assign(new Error('la version suivante a des modifications non enregistrées (commit) : demande à son agent de les enregistrer'), { code: 409 });
    const t = spawnSync(process.execPath, ['--no-warnings', join(nextDir, 'scripts', 'test-securite.mjs')], { cwd: nextDir, encoding: 'utf8', timeout: 300000 });
    if (t.status !== 0) throw Object.assign(new Error(`tests de sécurité de la version suivante en échec : ${(String(t.stdout).match(/ÉCHEC.*$/gm) || [t.stderr || 'erreur']).slice(0, 5).join(' ; ')}`), { code: 409 });
  }
  // Version majeure : numéro dans package.json + tag annoté (vX.Y).
  function marquerMajeure(note = '') {
    const pj = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const [maj, min] = pj.version.split('.').map(Number);
    pj.version = `${maj}.${min + 1}.0`;
    writeFileSync(join(root, 'package.json'), JSON.stringify(pj, null, 2) + '\n', 'utf8');
    git(['add', 'package.json']);
    git(['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost', 'commit', '-m', `Version ${pj.version}`]);
    const tag = `v${maj}.${min + 1}`;
    git(['-c', 'user.name=Jacquard', '-c', 'user.email=jacquard@localhost', 'tag', '-a', tag, '-m', note || `Version ${pj.version}`]);
    return tag;
  }

  // « appliquer » (fusion directe dans le conteneur, échoue sur le garde en lecture seule) n'est plus exposé :
  // la mise en service passe par server/promotion.mjs.
  return { etat, preparer, diffSecurite, verifierSuivante, marquerMajeure };
}
