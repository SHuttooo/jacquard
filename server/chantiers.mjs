// Chantiers de « Jacquard — évolution » (projet jacquard-next) : UNE copie git par fil (worktree data/chantiers/<fil>, branche
// chantier/<fil>, partie de next). Audit du 26/11 (blocage des mises à jour) : les fils ne pouvaient pas commiter (git en
// lecture seule dans leur bac à sable) et cinq fils écrivaient en même temps dans la même copie next ; tout finissait en
// patchs et en clics « Exécuter ». Désormais :
//   - chaque fil commite lui-même dans SON chantier (le bac à sable n'ouvre que ce chantier, son dossier d'administration
//     git, les objets et refs/heads/chantier/ : ni next, ni master, ni une autre branche) ;
//   - livrer_chantier fusionne le chantier dans next côté serveur, UNE livraison à la fois (verrou), sans clic : next n'est
//     pas en service. La mise en service (next → master) reste le bouton « Appliquer » de l’utilisateur.
//   - en cas de conflit, rien n'est laissé à moitié : la fusion est annulée et le fil reçoit la liste des fichiers.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, isAbsolute } from 'node:path';
import { analyserPerimetre, changementsDeDiff, FICHIER_DONNEES } from './perimetre.mjs';
import { statutSansBac, cheminStatut } from './preuve.mjs';

export const PROJET_CHANTIERS = 'jacquard-next';
export const BRANCHE_BASE = 'next';
// Identité git des agents (sans « git -c », refusé par le garde) et pas de ménage automatique (gc écrirait hors du chantier).
export const ENV_GIT_AGENT = {
  GIT_AUTHOR_NAME: 'Jacquard (agent)', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0',
};
const ID_SERVEUR = { GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost' };

export const idCourt = threadId => String(threadId || '').replace(/[^\w-]/g, '').slice(0, 8);
export const brancheDe = threadId => `chantier/${idCourt(threadId)}`;

// demandeDe(threadId) → texte de la demande du fil (périmètre strict à la livraison, #16) ; null = pas de contrôle.
// sansResynchro(threadId) → true : chantier jamais remis à jour sur next à la reprise (chantiers du Pilote Évolution, 07/12).
export function createChantiers({ root, nextDir = join(root, 'data', 'jacquard-next'), dossier = join(root, 'data', 'chantiers'), demandeDe = null, sansResynchro = () => false }) {
  const env = { ...process.env, ...ID_SERVEUR, GIT_TERMINAL_PROMPT: '0' };
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return null; } };
  const dirDe = threadId => join(dossier, idCourt(threadId));
  const actif = () => existsSync(join(nextDir, '.git')) && !!tryGit(['rev-parse', '--verify', '--quiet', BRANCHE_BASE]);
  // Dossier d'administration git du worktree (…/.git/worktrees/<nom>), lu dans son fichier .git.
  const adminDe = dir => {
    try { const m = readFileSync(join(dir, '.git'), 'utf8').match(/^gitdir:\s*(.+)$/m); if (!m) return null; const p = m[1].trim(); return isAbsolute(p) ? p : resolve(dir, p); } catch { return null; }
  };
  const commun = () => { const c = tryGit(['rev-parse', '--git-common-dir']); return c ? resolve(root, c) : join(root, '.git'); };

  // Crée le chantier du fil au besoin (à partir de next), et rend ce qu'il faut au bac à sable pour y commiter.
  function assurer(threadId) {
    if (!idCourt(threadId) || !actif()) return null;
    const dir = dirDe(threadId), br = brancheDe(threadId);
    if (!existsSync(join(dir, '.git'))) {
      mkdirSync(dossier, { recursive: true });
      tryGit(['worktree', 'prune']);
      if (tryGit(['rev-parse', '--verify', '--quiet', br])) git(['worktree', 'add', dir, br]);
      else git(['worktree', 'add', '-b', br, dir, BRANCHE_BASE]);
    }
    // Chantier d'un lot du Pilote (07/12, lot 12) : PAS de remise à jour sur next. Fusionner next à la reprise embarquait des
    // commits pas encore en service (groupe en test) : le lot semblait « toucher le noyau », la relecture lisait le mauvais
    // périmètre, et sa livraison aurait emporté ces commits. Le Pilote le vérifie sur sa base et le recale lui-même.
    let fige = false; try { fige = !!sansResynchro(threadId); } catch {}
    if (!fige) resynchroniser(threadId, dir);
    const admin = adminDe(dir), c = commun();
    // Le journal des refs de la branche doit exister avant le lancement (le bac à sable n'ouvre que des chemins existants).
    for (const d of [join(c, 'refs', 'heads', 'chantier'), join(c, 'logs', 'refs', 'heads', 'chantier')]) { try { mkdirSync(d, { recursive: true }); } catch {} }
    return { dir, branche: br, admin, ecritureGit: [admin, join(c, 'objects'), join(c, 'refs', 'heads', 'chantier'), join(c, 'logs', 'refs', 'heads', 'chantier')].filter(Boolean) };
  }

  // Fiche du 30/11 : à la reprise d'un ancien fil, son chantier restait sur une vieille base de next (le fil travaillait
  // sur du code périmé et sa livraison finissait en conflit). À chaque tour, le serveur (hors bac à sable) remet le
  // chantier à jour : avance rapide s'il n'a rien à livrer, sinon fusion de next (commit de fusion, identité du serveur).
  // Conflit : fusion annulée, chantier intact, et le fil le sait (prendreSynchro → message dans le fil + consigne).
  // Fichiers non commités ou fusion déjà ouverte : on ne touche à rien, on le dit.
  const synchros = new Map(); // fil → dernier résultat à annoncer (pris une fois)
  function resynchroniser(threadId, dir = dirDe(threadId)) {
    const br = brancheDe(threadId), nom = idCourt(threadId);
    if (!existsSync(join(dir, '.git'))) return null;
    const retard = Number(tryGit(['rev-list', '--count', `${br}..${BRANCHE_BASE}`]) || 0);
    if (!retard) return null;
    let aLivrer = Number(tryGit(['rev-list', '--count', `${BRANCHE_BASE}..${br}`]) || 0);
    const base = tryGit(['rev-parse', '--short', BRANCHE_BASE]) || BRANCHE_BASE;
    let r, commitAuto = 0;
    if (existsSync(join(adminDe(dir) || '', 'MERGE_HEAD'))) r = { etat: 'bloque', retard, raison: 'une fusion est déjà ouverte dans ton chantier' };
    else {
      const sales = (tryGit(['status', '--porcelain', '--untracked-files=no'], dir) || '').split('\n').filter(Boolean);
      // Fiche 8eaed0aae8c1c (1/12) : un fil s'était arrêté sans commiter ; son chantier ne suivait plus next. Le serveur (hors bac
      // à sable : état réel) commite d'abord ces fichiers suivis (« travail en cours »), puis remet le chantier à jour. Rien n'est
      // perdu : le commit est dans la branche du fil. S'il échoue, on ne touche à rien, comme avant.
      if (sales.length) {
        const c = spawnSync('git', ['commit', '-am', `Travail en cours du fil (commit automatique avant la remise à jour sur next, ${sales.length} fichier(s))`], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
        if (c.status === 0) { commitAuto = sales.length; aLivrer = Number(tryGit(['rev-list', '--count', `${BRANCHE_BASE}..${br}`]) || 0); }
      }
      if (sales.length && !commitAuto) r = { etat: 'bloque', retard, raison: `${sales.length} fichier(s) modifié(s) non commité(s)`, fichiers: sales.slice(0, 10) };
      else if (!aLivrer) r = tryGit(['merge', '--ff-only', BRANCHE_BASE], dir) != null ? { etat: 'avance', retard, base } : { etat: 'bloque', retard, raison: 'avance rapide impossible' };
      else {
        const m = spawnSync('git', ['merge', '--no-edit', '-m', `Reprise du fil : next (${base}) fusionné dans ${br}`, BRANCHE_BASE], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
        if (m.status === 0) r = { etat: 'fusion', retard, base, a_livrer: aLivrer, ...(commitAuto ? { commit_auto: commitAuto } : {}) };
        else {
          const conflits = (tryGit(['diff', '--name-only', '--diff-filter=U'], dir) || '').split('\n').filter(Boolean);
          tryGit(['merge', '--abort'], dir);
          r = { etat: 'conflit', retard, base, conflits: conflits.slice(0, 20), ...(commitAuto ? { commit_auto: commitAuto } : {}) };
        }
      }
    }
    synchros.set(nom, r);
    return r;
  }
  /** Résultat de la dernière remise à jour du chantier de ce fil, rendu UNE fois (null s'il n'y a rien à dire). */
  function prendreSynchro(threadId) { const k = idCourt(threadId); const r = synchros.get(k) || null; synchros.delete(k); return r; }
  /** Phrase pour le fil et pour l'agent. */
  function phraseSynchro(r) {
    if (!r) return '';
    if (r.etat === 'avance') return `Chantier remis à jour à la reprise : ${r.retard} commit(s) de next (${r.base}) ajoutés par avance rapide.`;
    if (r.etat === 'fusion') return `Chantier remis à jour à la reprise : next (${r.base}, ${r.retard} commit(s) nouveaux) fusionné sans conflit ; tes ${r.a_livrer} commit(s) restent à livrer.${r.commit_auto ? ` Tes ${r.commit_auto} fichier(s) non commité(s) ont d'abord été commités automatiquement (« Travail en cours du fil ») : vérifie-les avant de livrer.` : ''}`;
    if (r.etat === 'conflit') return `ATTENTION : ton chantier a ${r.retard} commit(s) de retard sur next (${r.base}) et la fusion automatique fait des conflits${r.conflits.length ? ` (${r.conflits.join(', ')})` : ''}. Rien n'a été changé. Avant de continuer : dans ton chantier, git merge next, résous ces fichiers, git commit.`;
    return `Chantier NON remis à jour (${r.retard} commit(s) de retard sur next) : ${r.raison}. Commite (ou annule) d'abord, puis git merge next.`;
  }

  function etatUn(dir, nom) {
    const br = tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], dir) || '?';
    const compte = r => Number(tryGit(['rev-list', '--count', r]) || 0);
    const sales = (tryGit(['status', '--porcelain', '--untracked-files=no'], dir) || '').split('\n').filter(Boolean);
    const dernier = tryGit(['log', '-1', '--format=%h %ad %s', '--date=format:%d/%m %H:%M', br], dir);
    return { fil: nom, dossier: dir, branche: br, commits_a_livrer: compte(`${BRANCHE_BASE}..${br}`), retard_sur_next: compte(`${br}..${BRANCHE_BASE}`), non_commite: sales.length, dernier_commit: dernier };
  }

  // Fiche Évolution 8c250a5bd3f6 (30/11) : dans le bac à sable de Bash (bubblewrap), les fichiers interdits en lecture
  // (.env*, *credentials*…) sont remplacés par /dev/null et le bac crée des fichiers vides pour ses points de montage :
  // « git status » y montre de faux changements (« unsupported file type », « cannot hash », non suivis inconnus) et l'agent
  // enquête pour rien. Le serveur, lui, lit le vrai dépôt : c'est cet état qui fait foi.
  function statutReel(dir, max = 40) {
    // Les artefacts du bac (*credentials*, .env*, .claude/…) ne comptent pas : même règle que les preuves (souci 13, 03/12).
    const { gardees: l, masquees } = statutSansBac((tryGit(['status', '--porcelain=v1', '--untracked-files=all'], dir) || '').split('\n'), dir);
    return { propre: l.length === 0, fichiers: l.slice(0, max), ...(l.length > max ? { autres: l.length - max } : {}), ...(masquees.length ? { ignores_bac: masquees.slice(0, 5).map(cheminStatut) } : {}) };
  }
  function tonChantier(threadId) {
    const nom = idCourt(threadId), dir = dirDe(threadId);
    if (!nom || !existsSync(join(dir, '.git'))) return null;
    return { ...etatUn(dir, nom), git_status: statutReel(dir),
      note: "État git lu par Jacquard HORS du bac à sable : il fait foi. Dans ton Bash, git status peut montrer de faux changements (fichiers .env* ou *credentials* illisibles : « unsupported file type », « cannot hash » ; fichiers vides créés par le bac) : ne les commite pas, n'enquête pas dessus." };
  }

  // État RÉEL (git), pas une mémoire : master, next, chantiers. Sert aux statuts donnés à l’utilisateur.
  // fil : le fil qui demande ; son chantier est détaillé (ton_chantier, avec l'état git réel fichier par fichier).
  function etat({ fil = null } = {}) {
    const principale = tryGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'master';
    const compte = r => Number(tryGit(['rev-list', '--count', r]) || 0);
    const nextExiste = actif();
    const chantiers = existsSync(dossier) ? readdirSync(dossier).filter(n => existsSync(join(dossier, n, '.git'))).map(n => etatUn(join(dossier, n), n)) : [];
    return {
      verifie_a: new Date().toISOString(),
      en_service: { branche: principale, commit: tryGit(['log', '-1', '--format=%h %ad %s', '--date=format:%d/%m %H:%M']) },
      next: nextExiste ? {
        commit: tryGit(['log', '-1', '--format=%h %ad %s', '--date=format:%d/%m %H:%M', BRANCHE_BASE]),
        commits_pas_en_service: compte(`${principale}..${BRANCHE_BASE}`), retard_sur_service: compte(`${BRANCHE_BASE}..${principale}`),
        non_commite: (tryGit(['status', '--porcelain'], nextDir) || '').split('\n').filter(Boolean),
        a_appliquer: (tryGit(['log', '--no-merges', '--format=%h %s', `${principale}..${BRANCHE_BASE}`]) || '').split('\n').filter(Boolean).slice(0, 30),
      } : null,
      chantiers,
      ...(fil && tonChantier(fil) ? { ton_chantier: tonChantier(fil) } : {}),
    };
  }

  // Une livraison à la fois (verrou en mémoire : un seul serveur écrit dans next).
  let file = Promise.resolve();
  const enFile = fn => { const p = file.then(fn, fn); file = p.catch(() => {}); return p; };

  function livrerMaintenant(threadId, { note = '', commit = null } = {}) {
    const dir = dirDe(threadId), br = brancheDe(threadId);
    if (!existsSync(join(dir, '.git'))) return { ok: false, erreur: 'ce fil n\'a pas de chantier (aucun commit à livrer)' };
    // Commit figé (carte « noyau », 03/12) : l'accord porte sur ce commit ; si la pointe de la branche a bougé, rien n'est
    // livré, et c'est ce commit précis (pas la pointe) qui est fusionné.
    if (commit && tryGit(['rev-parse', br]) !== commit) return { ok: false, bouge: true, erreur: `la branche ${br} a changé depuis le commit accepté (${String(commit).slice(0, 8)}) : rien n'est livré` };
    const sales = (tryGit(['status', '--porcelain', '--untracked-files=no'], dir) || '').split('\n').filter(Boolean);
    if (sales.length) return { ok: false, erreur: `ton chantier a ${sales.length} fichier(s) modifié(s) non commité(s) : git add puis git commit, puis relivre`, fichiers: sales.slice(0, 20) };
    const n = Number(tryGit(['rev-list', '--count', `${BRANCHE_BASE}..${br}`]) || 0);
    if (!n) return { ok: true, rien: true, message: 'rien à livrer : ton chantier ne contient aucun commit absent de next' };
    const nextSales = (tryGit(['status', '--porcelain', '--untracked-files=no'], nextDir) || '').split('\n').filter(Boolean);
    // Modifications non commitées dans la copie next (faites hors chantier, par ex. à la main ou par Claude Code ; 30/11 : une
    // copie traînante a bloqué la livraison du correctif .claude et l'agent a renvoyé un « git checkout » au PC de l’utilisateur).
    // Le serveur les MET DE CÔTÉ lui-même (git stash, rien n'est perdu : « git stash list » dans next) et livre.
    let misDeCote = null;
    if (nextSales.length) {
      const msg = `mis de côté avant livraison de ${br} (${new Date().toISOString()})`;
      const st = spawnSync('git', ['stash', 'push', '-m', msg], { cwd: nextDir, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
      const encore = (tryGit(['status', '--porcelain', '--untracked-files=no'], nextDir) || '').split('\n').filter(Boolean);
      if (st.status !== 0 || encore.length) return { ok: false, erreur: `la copie next a des modifications non commitées (${nextSales.slice(0, 5).join(', ')}) que le serveur n'a pas pu mettre de côté : livraison suspendue. Signale-le à Jacquard Évolution (signaler_a_evolution), ne demande pas de commande à l’utilisateur.` };
      misDeCote = { fichiers: nextSales.slice(0, 20), stash: msg };
    }
    if (existsSync(join(adminDe(nextDir) || '', 'MERGE_HEAD'))) return { ok: false, erreur: 'une fusion est restée ouverte dans next : livraison suspendue, préviens l’utilisateur' };
    // Contrôle de syntaxe des fichiers JavaScript changés (node --check lit sans exécuter).
    const changes = (tryGit(['diff', '--name-only', '--diff-filter=AM', `${BRANCHE_BASE}...${br}`]) || '').split('\n').filter(f => /\.(mjs|cjs|js)$/.test(f));
    const syntaxe = [];
    for (const f of changes) {
      const p = join(dir, f); if (!existsSync(p)) continue;
      const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8', timeout: 30000, windowsHide: true });
      if (r.status !== 0) syntaxe.push(`${f} : ${String(r.stderr || '').split('\n').find(l => /Error/.test(l)) || 'erreur de syntaxe'}`);
    }
    if (syntaxe.length) return { ok: false, erreur: 'erreur de syntaxe, rien n\'est livré', details: syntaxe.slice(0, 10) };
    // Périmètre strict (#16) : un élément de liste ou un fichier retiré que la demande du fil ne vise pas bloque la livraison.
    const hp = perimetre(threadId, { note });
    if (hp?.hors.length) return { ok: false, hors_perimetre: hp.hors, erreur: `hors périmètre, rien n'est livré : ${hp.resume}. La demande du fil n'en parle pas : remets ces éléments dans ton chantier (git commit), puis relivre. Si la demande les visait vraiment, relivre avec une note qui les nomme.` };
    const avant = git(['rev-parse', 'HEAD'], nextDir);
    const r = spawnSync('git', ['merge', '--no-ff', '--no-edit', '-m', `Livraison du chantier ${br}${note ? ' : ' + String(note).slice(0, 200) : ''}`, commit || br], { cwd: nextDir, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
    if (r.status !== 0) {
      const conflits = (tryGit(['diff', '--name-only', '--diff-filter=U'], nextDir) || '').split('\n').filter(Boolean);
      tryGit(['merge', '--abort'], nextDir);
      const propre = git(['rev-parse', 'HEAD'], nextDir) === avant;
      return { ok: false, conflits, next_intact: propre, erreur: `conflit avec next${conflits.length ? ` (${conflits.join(', ')})` : ''} : rien n'est livré. Dans ton chantier : git merge next, résous, git commit, puis relivre.` };
    }
    const apres = git(['rev-parse', 'HEAD'], nextDir);
    // Le chantier repart de next à jour (avance rapide : il était propre).
    tryGit(['merge', '--ff-only', BRANCHE_BASE], dir);
    const commits = (tryGit(['log', '--no-merges', '--format=%h %s', `${avant}..${apres}`]) || '').split('\n').filter(Boolean);
    return { ok: true, livre: n, next_avant: avant.slice(0, 8), next_apres: apres.slice(0, 8), commits, ...(misDeCote ? { mis_de_cote: misDeCote } : {}), retour: `git -C ${nextDir} reset --hard ${avant.slice(0, 8)} (par l’utilisateur seulement)` };
  }

  /** Périmètre du chantier d'un fil (diff next...chantier, fichiers de données + fichiers supprimés) contre sa demande (+ note). */
  function perimetre(threadId, { note = '', demande = null } = {}) {
    const texte = [demande ?? (demandeDe ? demandeDe(threadId) : null), note].filter(Boolean).join('\n');
    if (!texte.trim()) return null;
    const br = brancheDe(threadId);
    const donnees = changementsDeDiff(tryGit(['diff', '--no-color', '--no-ext-diff', '-M', `${BRANCHE_BASE}...${br}`, '--', '*.yaml', '*.yml', '*.json', '*.txt', '*.csv', '*.tsv', '*.md', '*.toml', '*.ini']) || '');
    const supprimes = (tryGit(['diff', '--name-only', '--diff-filter=D', `${BRANCHE_BASE}...${br}`]) || '').split('\n').filter(f => f && !FICHIER_DONNEES.test(f)).map(fichier => ({ fichier, supprime: true, retraits: [], ajouts: [] }));
    return analyserPerimetre({ demande: texte, changements: [...donnees, ...supprimes] });
  }

  const livrer = (threadId, o) => enFile(() => livrerMaintenant(threadId, o));
  return { actif, assurer, dirDe, etat, tonChantier, livrer, adminDe, resynchroniser, prendreSynchro, phraseSynchro, perimetre };
}
