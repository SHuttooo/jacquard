import { pruneSur } from './git-prune-sur.mjs';
import { defaireLiens } from './retrait-chantier.mjs';
// Chantiers de « Jacquard — évolution » (projet jacquard-next) : UNE copie git par fil (worktree data/chantiers/<fil>, branche
// chantier/<fil>/travail, partie de next). Audit du 26/11 (blocage des mises à jour) : les fils ne pouvaient pas commiter (git en
// lecture seule dans leur bac à sable) et cinq fils écrivaient en même temps dans la même copie next ; tout finissait en
// patchs et en clics « Exécuter ». Désormais :
//   - chaque fil commite lui-même dans SON chantier (le bac à sable n'ouvre que ce chantier, son dossier d'administration
//     git, les objets et refs/heads/chantier/<fil>/ : ni next, ni master, ni une autre branche) ;
//   - livrer_chantier fusionne le chantier dans next côté serveur, UNE livraison à la fois (verrou), sans clic : next n'est
//     pas en service. La mise en service (next → master) reste le bouton « Appliquer » de l’utilisateur.
//   - en cas de conflit, rien n'est laissé à moitié : la fusion est annulée et le fil reçoit la liste des fichiers.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import { analyserPerimetre, changementsDeDiff, FICHIER_DONNEES } from './perimetre.mjs';
import { statutSansBac, cheminStatut } from './preuve.mjs';
import { createIntegrationNext } from './integration-next.mjs';
import { createChargeNas } from './charge-nas.mjs';

export const PROJET_CHANTIERS = 'jacquard-next';
export const BRANCHE_BASE = 'next';
// Identité git des agents (sans « git -c », refusé par le garde) et pas de ménage automatique (gc écrirait hors du chantier).
export const ENV_GIT_AGENT = {
  GIT_AUTHOR_NAME: 'Jacquard (agent)', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost',
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'gc.auto', GIT_CONFIG_VALUE_0: '0',
};
const ID_SERVEUR = { GIT_AUTHOR_NAME: 'Jacquard', GIT_AUTHOR_EMAIL: 'jacquard@localhost', GIT_COMMITTER_NAME: 'Jacquard', GIT_COMMITTER_EMAIL: 'jacquard@localhost' };

export const idCourt = threadId => String(threadId || '').replace(/[^\w-]/g, '').slice(0, 8);
const historique = threadId => `chantier/${idCourt(threadId)}`;
export const brancheDe = threadId => historique(threadId) + '/travail';

// demandeDe(threadId) → texte de la demande du fil (périmètre strict à la livraison, #16) ; null = pas de contrôle.
// sansResynchro(threadId) → true : chantier jamais remis à jour sur next à la reprise (chantiers du Pilote Évolution, 07/12).
export function createChantiers({ root, nextDir = join(root, 'data', 'jacquard-next'), dossier = join(root, 'data', 'chantiers'), demandeDe = null, sansResynchro = () => false, repriseLivraisonMs = 5000 }) {
  const env = { ...process.env, ...ID_SERVEUR, GIT_TERMINAL_PROMPT: '0' };
  const git = (args, cwd = root) => execFileSync('git', args, { cwd, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 }).trim();
  const tryGit = (args, cwd) => { try { return git(args, cwd); } catch { return null; } };
  // Les références plates des anciens lots restent valides jusqu'à leur livraison.
  const branchePour = id => tryGit(['show-ref', '--verify', '--hash', 'refs/heads/' + historique(id)]) ? historique(id) : brancheDe(id);
  const proprietaires = join(dossier, '.proprietaires');
  function dirDe(threadId, reserver = false) {
    const court = idCourt(threadId);
    if (!court) throw Error('Identifiant de fil vide.');
    const marque = join(proprietaires, court);
    const empreinte = createHash('sha256').update(String(threadId)).digest('hex');
    if (reserver) {
      mkdirSync(proprietaires, {recursive:true});
      try { writeFileSync(marque, empreinte, {flag:'wx', mode:0o600}); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
    if (existsSync(marque) && readFileSync(marque,'utf8') !== empreinte) throw Error('Chantier réservé à un autre fil.');
    return join(dossier, court);
  }
  const actif = () => existsSync(join(nextDir, '.git')) && !!tryGit(['rev-parse', '--verify', '--quiet', BRANCHE_BASE]);
  // Dossier d'administration git du worktree (…/.git/worktrees/<nom>), lu dans son fichier .git.
  const adminDe = dir => {
    try { const m = readFileSync(join(dir, '.git'), 'utf8').match(/^gitdir:\s*(.+)$/m); if (!m) return null; const p = m[1].trim(); return isAbsolute(p) ? p : resolve(dir, p); } catch { return null; }
  };
  const commun = () => { const c = tryGit(['rev-parse', '--git-common-dir']); return c ? resolve(root, c) : join(root, '.git'); };

  // Crée le chantier du fil au besoin (à partir de next), et rend ce qu'il faut au bac à sable pour y commiter.
  function assurer(threadId, { fige = false } = {}) {
    if (!idCourt(threadId) || !actif()) return null;
    const dir = dirDe(threadId, true), br = branchePour(threadId);
    if (!existsSync(join(dir, '.git'))) {
      mkdirSync(dossier, { recursive: true });
      pruneSur({ cwd: root, env, journal: m => console.error('chantiers :', m) });
      if (tryGit(['rev-parse', '--verify', '--quiet', br])) git(['worktree', 'add', dir, br]);
      else git(['worktree', 'add', '-b', br, dir, fige ? git(['rev-parse', '--verify', BRANCHE_BASE]) : BRANCHE_BASE]);
    }
    if (tryGit(['symbolic-ref', '--quiet', 'HEAD'], dir) !== 'refs/heads/' + br)
      throw Error('Chantier sur une autre branche. Reprise suspendue.');
    // Chantier d'un lot du Pilote (07/12, lot 12) : PAS de remise à jour sur next. Fusionner next à la reprise embarquait des
    // commits pas encore en service (groupe en test) : le lot semblait « toucher le noyau », la relecture lisait le mauvais
    // périmètre, et sa livraison aurait emporté ces commits. Le Pilote le vérifie sur sa base et le recale lui-même.
    try { fige ||= !!sansResynchro(threadId); } catch {}
    if (!fige) resynchroniser(threadId, dir);
    const admin = adminDe(dir), c = commun();
    // Un ancien nom plat reste livrable, mais ne justifie jamais l'ouverture du répertoire des voisins.
    const chemins = br === brancheDe(threadId) ? [join(c,'refs','heads','chantier',idCourt(threadId)),
      join(c,'logs','refs','heads','chantier',idCourt(threadId))] : [];
    for (const chemin of chemins) mkdirSync(chemin, {recursive:true});
    return { dir, branche: br, admin, ...(fige ? { base: git(['rev-parse', br]) } : {}),
      ecritureGit: [admin, join(c, 'objects'), ...chemins].filter(Boolean) };
  }

  // Fiche du 30/11 : à la reprise d'un ancien fil, son chantier restait sur une vieille base de next (le fil travaillait
  // sur du code périmé et sa livraison finissait en conflit). À chaque tour, le serveur (hors bac à sable) remet le
  // chantier à jour : avance rapide s'il n'a rien à livrer, sinon fusion de next (commit de fusion, identité du serveur).
  // Conflit : fusion annulée, chantier intact, et le fil le sait (prendreSynchro → message dans le fil + consigne).
  // Fichiers non commités ou fusion déjà ouverte : on ne touche à rien, on le dit.
  const synchros = new Map(); // fil → dernier résultat à annoncer (pris une fois)
  function resynchroniser(threadId, dir = dirDe(threadId)) {
    const br = branchePour(threadId), nom = idCourt(threadId);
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
    const etat = tryGit(['status', '--porcelain=v1', '--untracked-files=all'], dir);
    if (etat === null) return { propre:false, fichiers:[], erreur:'État Git illisible.' };
    const { gardees: l, masquees } = statutSansBac(etat.split('\n'), dir);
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
  const integration = createIntegrationNext({ root, lireNext: () => null });
  const charge = createChargeNas({ root });
  const lourd = join(root, 'scripts', 'lourd.sh');
  const stdio = ['ignore', 'pipe', 'pipe'];
  const reportVerrou = erreur => ({ ok: false, reporte: true, verrouille: true, erreur });
  const raisonVerrou = () => {
    const e = integration.etat();
    if (e.en_cours) return e.raison;
    const c = charge.etat({ frais: true });
    return c.lourd ? c.raison : null;
  };

  function sousVerrouLourd(ecrire) {
    if (process.platform === 'win32' || !existsSync(lourd)) return ecrire();
    let fd;
    try {
      const chemin = execFileSync('sh', [lourd, 'chemin-verrou'], { stdio, encoding: 'utf8', timeout: 5000 }).trim();
      const outil = spawnSync('flock', ['--version'], { stdio: 'ignore', timeout: 5000 });
      if (outil.error?.code === 'ENOENT') return ecrire(); // comme lourd.sh sur un poste sans flock
      fd = openSync(chemin, 'a', 0o666);
      // flock verrouille la description ouverte, conservée par ce processus jusqu'au closeSync.
      const r = spawnSync('flock', ['-n', '-E', '75', '3'], { stdio: ['ignore', 'pipe', 'pipe', fd], timeout: 5000 });
      if (r.status === 75) return reportVerrou('une charge lourde détient le verrou');
      if (r.status !== 0 || r.error) return { ok: false, erreur: 'impossible de prendre le verrou des charges lourdes' };
      return ecrire();
    } finally { if (fd !== undefined) closeSync(fd); }
  }

  async function livrerMaintenant(threadId, { note = '', commit = null, base = null, attendreIntegration = () => null, verifierRecalage = null } = {}) {
    const verrou = raisonVerrou();
    if (verrou) return reportVerrou(verrou);
    const attente = attendreIntegration();
    if (attente) return { ok: false, reporte: true, erreur: attente };
    const dir = dirDe(threadId), br = branchePour(threadId);
    if (!existsSync(join(dir, '.git'))) return { ok: false, erreur: 'ce fil n\'a pas de chantier (aucun commit à livrer)' };
    if (tryGit(['symbolic-ref', '--quiet', 'HEAD'], dir) !== 'refs/heads/' + br ||
        tryGit(['symbolic-ref', '--quiet', 'HEAD'], nextDir) !== 'refs/heads/next')
      return { ok:false, erreur:'Branche du chantier ou de next inattendue. Livraison suspendue.' };
    // Commit figé (carte « noyau », 03/12) : l'accord porte sur ce commit ; si la pointe de la branche a bougé, rien n'est
    // livré, et c'est ce commit précis (pas la pointe) qui est fusionné.
    if (commit && tryGit(['rev-parse', br]) !== commit) return { ok: false, bouge: true, erreur: `la branche ${br} a changé depuis le commit accepté (${String(commit).slice(0, 8)}) : rien n'est livré` };
    const statut = tryGit(['status', '--porcelain', '--untracked-files=no'], dir);
    if (statut === null) return {ok:false, erreur:'Index Git illisible. Livraison suspendue.'};
    const sales = statut.split('\n').filter(Boolean);
    if (sales.length) return { ok: false, erreur: `ton chantier a ${sales.length} fichier(s) modifié(s) non commité(s) : git add puis git commit, puis relivre`, fichiers: sales.slice(0, 20) };
    const pointe = commit || git(['rev-parse', br]);
    if (base && tryGit(['merge-base', '--is-ancestor', base, pointe]) === null)
      return { ok: false, erreur: 'la branche ne descend pas de sa base figée' };
    const plage = base ? `${base}..${pointe}` : `${BRANCHE_BASE}..${pointe}`;
    const compte = tryGit(['rev-list', '--count', plage]);
    if (compte === null || !/^\d+$/.test(compte)) return {ok:false, erreur:'Historique Git illisible. Livraison suspendue.'};
    const n = Number(compte);
    if (!n) return { ok: true, rien: true, message: 'rien à livrer : ton chantier ne contient aucun commit absent de next' };
    if (existsSync(join(adminDe(nextDir) || '', 'MERGE_HEAD'))) return { ok: false, erreur: 'une fusion est restée ouverte dans next : livraison suspendue, préviens l’utilisateur' };
    // Contrôle de syntaxe des fichiers JavaScript changés (node --check lit sans exécuter).
    const diff = tryGit(['diff', '--name-only', '--diff-filter=AM', BRANCHE_BASE + '...' + pointe]);
    if (diff === null) return { ok:false, erreur:'Diff Git illisible. Livraison suspendue.' };
    const changes = diff.split('\n').filter(f => /\.(mjs|cjs|js)$/.test(f));
    const syntaxe = [];
    for (const f of changes) {
      const p = join(dir, f); if (!existsSync(p)) continue;
      const r = spawnSync(process.execPath, ['--check', p], { encoding: 'utf8', timeout: 30000, windowsHide: true });
      if (r.status !== 0) syntaxe.push(`${f} : ${String(r.stderr || '').split('\n').find(l => /Error/.test(l)) || 'erreur de syntaxe'}`);
    }
    if (syntaxe.length) return { ok: false, erreur: 'erreur de syntaxe, rien n\'est livré', details: syntaxe.slice(0, 10) };
    // Périmètre strict (#16) : un élément de liste ou un fichier retiré que la demande du fil ne vise pas bloque la livraison.
    const hp = perimetre(threadId, { note, base });
    if (hp?.hors.length) return { ok: false, hors_perimetre: hp.hors, erreur: `hors périmètre, rien n'est livré : ${hp.resume}. La demande du fil n'en parle pas : remets ces éléments dans ton chantier (git commit), puis relivre. Si la demande les visait vraiment, relivre avec une note qui les nomme.` };
    const avant = git(['rev-parse', 'HEAD'], nextDir);
    let cible = pointe, recalage = null, brancheLivree = br;
    if (base && base !== avant) {
      if (tryGit(['status', '--porcelain', '--untracked-files=no'], nextDir))
        return { ok: false, reporte: true, erreur: 'copie next en cours de modification' };
      const temporaire = mkdtempSync(join(tmpdir(), 'jacquard-integration-'));
      const copie = join(temporaire, 'worktree');
      try {
        git(['worktree', 'add', '--detach', copie, pointe]);
        const rejeu = spawnSync('git', ['rebase', '--no-update-refs', '--no-autostash', '--onto', avant, base], { cwd: copie, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
        if (rejeu.status !== 0) {
          const conflits = (tryGit(['diff', '--name-only', '--diff-filter=U'], copie) || '').split('\n').filter(Boolean);
          return { ok: false, conflits, recalage: { de: base, a: avant, pointe }, erreur: conflits.length ? `conflit au recalage : ${conflits.join(', ')}` : `rejeu impossible : ${String(rejeu.stderr || rejeu.error || '').trim().slice(0, 400)}` };
        }
        cible = git(['rev-parse', 'HEAD'], copie);
        recalage = { de: base, a: avant, pointe, commit: cible };
        if (cible !== avant && verifierRecalage) {
          const tests = await verifierRecalage({ dir: copie, base: avant, branche: cible });
          if (tests?.occupe) return { ok: false, reporte: true, erreur: 'tests du recalage reportés (NAS occupé)' };
          if (!tests?.ok) return { ok: false, recalage, tests, erreur: 'tests rouges après recalage' };
        }
        const attente = attendreIntegration();
        if (attente || git(['rev-parse', 'HEAD'], nextDir) !== avant || git(['rev-parse', br]) !== pointe
          || git(['status', '--porcelain', '--untracked-files=no'], nextDir) || existsSync(join(adminDe(nextDir) || '', 'MERGE_HEAD')))
          return { ok: false, reporte: true, erreur: attente || 'next ou le chantier a bougé pendant le recalage' };
        brancheLivree = `${br}-recalage-${cible.slice(0, 12)}`;
        git(['update-ref', `refs/heads/${brancheLivree}`, cible]);
      } finally {
        // Liens défaits d'abord (server/retrait-chantier.mjs) : git pour Windows viderait la cible d'une jonction.
        if (!existsSync(join(copie, '.git')) || (!defaireLiens(copie).length && tryGit(['worktree', 'remove', '--force', copie]) !== null))
          rmSync(temporaire, { recursive: true, force: true });
      }
    }
    return sousVerrouLourd(() => {
      const e = integration.etat();
      if (e.en_cours) return reportVerrou(e.raison);
      const attente = attendreIntegration();
      if (attente) return { ok: false, reporte: true, erreur: attente };
      if (git(['rev-parse', 'HEAD'], nextDir) !== avant)
        return { ok: false, reporte: true, erreur: 'next a bougé avant la fusion' };
      if (tryGit(['rev-parse', br]) !== pointe || tryGit(['symbolic-ref','--quiet','HEAD'], nextDir) !== 'refs/heads/next')
        return {ok:false, reporte:true, erreur:'Branche modifiée avant livraison.'};
      const etatNext = tryGit(['status', '--porcelain', '--untracked-files=no'], nextDir);
      if (etatNext === null) return {ok:false, erreur:'Index de next illisible. Livraison suspendue.'};
      const nextSales = etatNext.split('\n').filter(Boolean);
      // Modifications non commitées dans la copie next (faites hors chantier, par ex. à la main ou par Claude Code ; 30/11 : une
      // copie traînante a bloqué la livraison du correctif .claude et l'agent a renvoyé un « git checkout » au PC de l’utilisateur).
      // Le serveur les MET DE CÔTÉ lui-même (git stash, rien n'est perdu : « git stash list » dans next) et livre.
      let misDeCote = null;
      if (base && nextSales.length) return { ok: false, reporte: true, erreur: 'copie next en cours de modification' };
      if (nextSales.length) {
        const msg = `mis de côté avant livraison de ${br} (${new Date().toISOString()})`;
        const st = spawnSync('git', ['stash', 'push', '-m', msg], { cwd: nextDir, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
        const encore = (tryGit(['status', '--porcelain', '--untracked-files=no'], nextDir) || '').split('\n').filter(Boolean);
        if (st.status !== 0 || encore.length) return { ok: false, erreur: `la copie next a des modifications non commitées (${nextSales.slice(0, 5).join(', ')}) que le serveur n'a pas pu mettre de côté : livraison suspendue. Signale-le à Jacquard Évolution (signaler_a_evolution), ne demande pas de commande à l’utilisateur.` };
        misDeCote = { fichiers: nextSales.slice(0, 20), stash: msg };
      }
      const r = spawnSync('git', ['merge', '--no-ff', '--no-edit', '-m', `Livraison du chantier ${br}${note ? ' : ' + String(note).slice(0, 200) : ''}`, cible], { cwd: nextDir, env, encoding: 'utf8', windowsHide: true, timeout: 120000 });
      if (r.status !== 0) {
        const conflits = (tryGit(['diff', '--name-only', '--diff-filter=U'], nextDir) || '').split('\n').filter(Boolean);
        tryGit(['merge', '--abort'], nextDir);
        const propre = git(['rev-parse', 'HEAD'], nextDir) === avant;
        return { ok: false, conflits, next_intact: propre, erreur: `conflit avec next${conflits.length ? ` (${conflits.join(', ')})` : ''} : rien n'est livré. Dans ton chantier : git merge next, résous, git commit, puis relivre.` };
      }
      const apres = git(['rev-parse', 'HEAD'], nextDir);
      // Seuls les chantiers ordinaires repartent de next à jour.
      if (!base) tryGit(['merge', '--ff-only', BRANCHE_BASE], dir);
      const commits = (tryGit(['log', '--no-merges', '--format=%h %s', `${avant}..${apres}`]) || '').split('\n').filter(Boolean);
      return { ok: true, livre: n, ...(recalage ? { recalage, branche: brancheLivree } : {}), next_avant: avant.slice(0, 8), next_apres: apres.slice(0, 8), commits, ...(misDeCote ? { mis_de_cote: misDeCote } : {}), retour: `git -C ${nextDir} reset --hard ${avant.slice(0, 8)} (par l’utilisateur seulement)` };
    });
  }

  /** Périmètre du chantier d'un fil (diff next...chantier, fichiers de données + fichiers supprimés) contre sa demande (+ note). */
  function perimetre(threadId, { note = '', demande = null, base = null } = {}) {
    const texte = [demande ?? (demandeDe ? demandeDe(threadId) : null), note].filter(Boolean).join('\n');
    if (!texte.trim()) return null;
    const br = branchePour(threadId);
    const plage = base ? `${base}..${br}` : `${BRANCHE_BASE}...${br}`;
    const donnees = changementsDeDiff(tryGit(['diff', '--no-color', '--no-ext-diff', '-M', plage, '--', '*.yaml', '*.yml', '*.json', '*.txt', '*.csv', '*.tsv', '*.md', '*.toml', '*.ini']) || '');
    const supprimes = (tryGit(['diff', '--name-only', '--diff-filter=D', plage]) || '').split('\n').filter(f => f && !FICHIER_DONNEES.test(f)).map(fichier => ({ fichier, supprime: true, retraits: [], ajouts: [] }));
    return analyserPerimetre({ demande: texte, changements: [...donnees, ...supprimes] });
  }

  // Le Pilote garde ses lots verts et les représente à son prochain passage.
  // La route manuelle a déjà rendu sa réponse quand le verrou se libère.
  const livraisonsReportees = new Map();
  let minuteur;
  function programmerReprise() {
    if (minuteur || !livraisonsReportees.size) return;
    minuteur = setTimeout(() => {
      enFile(async () => {
        for (const [threadId, options] of livraisonsReportees) {
          let r;
          try { r = await livrerMaintenant(threadId, options); }
          catch (e) { r = { ok: false, erreur: e.message }; }
          if (r.verrouille) break;
          livraisonsReportees.delete(threadId);
          try { options.apresReport(r); }
          catch (e) { console.error('notification de livraison différée', e.message); }
        }
      }).finally(() => { minuteur = null; programmerReprise(); });
    }, repriseLivraisonMs);
    minuteur.unref();
  }

  const livrer = (threadId, options = {}) => enFile(async () => {
    const enFileDeja = livraisonsReportees.get(threadId);
    if (enFileDeja && options.apresReport) return enFileDeja.report;
    const r = await livrerMaintenant(threadId, options);
    if (!r.verrouille || !options.apresReport) return r;
    const commit = options.commit || tryGit(['rev-parse', '--verify', branchePour(threadId)]);
    if (!commit) return { ok: false, erreur: "ce fil n'a pas de chantier (aucun commit à livrer)" };
    const report = { ...r, en_file: true, message: 'livraison en file, reprise automatique à la libération du verrou' };
    livraisonsReportees.set(threadId, { ...options, commit, report });
    programmerReprise();
    return report;
  });
  return { actif, assurer, branchePour, dirDe, etat, tonChantier, livrer, adminDe, resynchroniser, prendreSynchro, phraseSynchro, perimetre };
}
