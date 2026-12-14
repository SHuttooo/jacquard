// Chantier Git d'un tour Codex sur le NAS (11/12). Le superviseur hôte reçoit seulement l'identifiant court du chantier.
// Ici, côté hôte et sans git : on retrouve le worktree dans une racine déclarée par la configuration de l'hôte, on vérifie
// que son dossier d'administration Git lui correspond, puis on calcule les montages du conteneur du tour.
//   - le worktree en écriture, son fichier .git en lecture seule ;
//   - le dépôt commun en lecture seule, sauf objects/, worktrees/<nom>/ et refs/heads/chantier/<id>/ (et leurs journaux) ;
//   - les fichiers de secrets du worktree masqués par un fichier vide ;
//   - rien d'autre : ni base, ni autres chantiers, ni comptes.
// Les chemins sont montés à leur emplacement vu par le service, pour que les liens absolus de Git restent valides.
import { lstatSync, readFileSync, readdirSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { join, relative, isAbsolute, posix } from 'node:path';

export const RE_ID_CHANTIER = /^[A-Za-z0-9_-]{1,8}$/;
const SECRETS = /^(\.env(\..*)?|\.npmrc|\.netrc|\.pgpass|id_(rsa|ed25519|ecdsa)(\.pub)?|.*\.(pem|key|p12|pfx)|credentials.*\.json|secrets?\.(json|ya?ml|toml))$/i;
const IGNORES = new Set(['.git', 'node_modules']);

const dedans = (base, p) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };

/** Configuration hôte : { racines: [{ service, hote }], correspondances: [{ service, hote }] } (chemins absolus). */
export function lireConfigChantiers(fichier) {
  const c = JSON.parse(readFileSync(fichier, 'utf8'));
  for (const l of [...(c.racines || []), ...(c.correspondances || [])]) {
    if (!posix.isAbsolute(l.service) || !isAbsolute(l.hote) || realpathSync(l.hote) !== l.hote) throw Error('Configuration des chantiers invalide.');
  }
  if (!c.racines?.length) throw Error('Aucune racine de chantiers déclarée.');
  return c;
}

/** Chemin vu par le service → chemin hôte, par le préfixe le plus long. */
export function versHote(config, chemin) {
  const l = [...config.correspondances].sort((a, b) => b.service.length - a.service.length)
    .find(x => chemin === x.service || chemin.startsWith(x.service + '/'));
  if (!l) throw Error('Chemin hors des correspondances de l’hôte.');
  return join(l.hote, chemin.slice(l.service.length));
}

function repertoire(p, uid) {
  const s = lstatSync(p);
  if (!s.isDirectory() || s.isSymbolicLink() || (uid != null && s.uid !== uid)) throw Error('Dossier de chantier non conforme.');
  return s;
}

function secrets(dir, base, profondeur = 0, sortie = []) {
  if (profondeur > 6 || sortie.length > 200) return sortie;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORES.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) secrets(p, base, profondeur + 1, sortie);
    else if (e.isFile() && SECRETS.test(e.name)) sortie.push(relative(base, p));
  }
  return sortie;
}

/** node_modules du dépôt principal (dossier réel, non redirigé), ou null. */
export function dependancesDepot(communHote, communService) {
  if (posix.basename(communService) !== '.git') return null;
  const h = join(communHote, '..', 'node_modules');
  const st = lstatSync(h, { throwIfNoEntry: false });
  if (!st?.isDirectory() || st.isSymbolicLink() || realpathSync(h) !== h) return null;
  return { hote: h, service: posix.join(posix.dirname(communService), 'node_modules') };
}

/**
 * Plan du conteneur d'un chantier. id : identifiant court (8 caractères au plus). uid : propriétaire attendu (hôte).
 * Rend { cwd, montages: [{ source, target, readonly }], masques, admin } ou lève une erreur sans détail du fil.
 */
export function planChantier(config, id, { uid = process.getuid?.() } = {}) {
  if (!RE_ID_CHANTIER.test(String(id))) throw Error('Identifiant de chantier invalide.');
  for (const racine of config.racines) {
    const hote = join(racine.hote, id);
    if (!existsSync(hote)) continue;
    repertoire(hote, uid);
    if (realpathSync(hote) !== hote || !dedans(racine.hote, hote)) throw Error('Chantier hors de sa racine.');
    const service = posix.join(racine.service, id);
    const lien = join(hote, '.git');
    const sl = lstatSync(lien);
    if (!sl.isFile() || sl.size > 512) throw Error('Le chantier n’est pas un worktree Git.');
    const gitdir = /^gitdir: (\/[^\n]+)\n?$/.exec(readFileSync(lien, 'utf8'))?.[1];
    if (!gitdir || !/\/worktrees\/[A-Za-z0-9_.-]+$/.test(gitdir)) throw Error('Lien Git du chantier non conforme.');
    const adminHote = versHote(config, gitdir);
    repertoire(adminHote, uid);
    // Le dossier d'administration doit désigner ce même worktree : on ne monte jamais un autre dépôt.
    const retour = readFileSync(join(adminHote, 'gitdir'), 'utf8').trim();
    if (retour !== posix.join(service, '.git')) throw Error('Dossier d’administration Git d’un autre worktree.');
    const commun = readFileSync(join(adminHote, 'commondir'), 'utf8').trim();
    const communService = posix.resolve(gitdir, commun);
    const communHote = versHote(config, communService);
    repertoire(communHote, uid);
    if (adminHote !== join(communHote, 'worktrees', posix.basename(gitdir))) throw Error('Dépôt commun incohérent.');
    const branche = readFileSync(join(adminHote, 'HEAD'), 'utf8').trim();
    if (branche !== `ref: refs/heads/chantier/${id}/travail`) throw Error('Le chantier n’est pas sur sa branche.');
    const refs = join(communHote, 'refs', 'heads', 'chantier', id);
    const journal = join(communHote, 'logs', 'refs', 'heads', 'chantier', id);
    for (const dir of [communHote, adminHote, refs, journal, join(communHote,'objects')]) {
      repertoire(dir, uid);
      if (realpathSync(dir) !== dir) throw Error('Montage Git redirigé.');
    }
    const m = (source, target, readonly) => ({ source, target, readonly });
    const montages = [
      m(communHote, communService, true),
      m(join(communHote, 'objects'), posix.join(communService, 'objects'), false),
      m(adminHote, gitdir, false),
      m(refs, posix.join(communService, 'refs/heads/chantier', id), false),
      m(journal, posix.join(communService, 'logs/refs/heads/chantier', id), false),
      m(hote, service, false),
      m(lien, posix.join(service, '.git'), true),
    ];
    // Les paquets et les alternates restent en lecture : un tour ajoute des objets, il ne peut pas retirer un paquet.
    for (const sous of ['pack', 'info']) if (existsSync(join(communHote, 'objects', sous)))
      montages.splice(2, 0, m(join(communHote, 'objects', sous), posix.join(communService, 'objects', sous), true));
    // Dépendances (13/12) : le chantier n'a pas de node_modules ; sans eux, chaque test échoue sur la résolution des
    // modules. Celles du dépôt principal sont montées en lecture seule là où Node les cherche en remontant les dossiers.
    const deps = dependancesDepot(communHote, communService);
    if (deps && !existsSync(join(hote, 'node_modules'))) montages.push(m(deps.hote, deps.service, true));
    const masques = secrets(hote, hote);
    for (const s of masques) montages.push(m('/dev/null', posix.join(service, ...s.split(/[\\/]/)), true));
    return { cwd: service, montages, masques, admin: adminHote, commun: communHote, branche: `chantier/${id}/travail` };
  }
  throw Error('Chantier introuvable.');
}

/**
 * Arguments --mount de docker create pour ce plan. Aucune virgule ni retour à la ligne dans un chemin. vide : fichier
 * ordinaire vide, en lecture seule, qui remplace /dev/null pour les masques (écrire dans /dev/null réussirait sans erreur).
 */
export function argumentsMontage(plan, { vide = '/dev/null' } = {}) {
  return plan.montages.map(m => m.source === '/dev/null' ? { ...m, source: vide } : m).flatMap(({ source, target, readonly }) => {
    if (/[,\r\n]/.test(source + target)) throw Error('Chemin de montage refusé.');
    return ['--mount', `type=bind,source=${source},target=${target}${readonly ? ',readonly' : ''}`];
  });
}

// Liste fermée. Les refs des autres branches et les verrous inconnus restent intacts.
function verrousDuTour(plan) {
  const id = /^chantier[/]([A-Za-z0-9_-]{1,8})(?:[/]travail)?$/.exec(plan.branche)?.[1];
  if (!id || !dedans(join(plan.commun, 'worktrees'), plan.admin)) throw Error('Plan Git invalide.');
  const refs = join(plan.commun, 'refs', 'heads', 'chantier');
  for (const dir of [plan.admin, plan.branche.endsWith('/travail') ? join(refs,id) : refs]) {
    if (realpathSync(dir) !== dir) throw Error('Dossier Git redirigé.');
  }
  return [join(plan.admin, 'index.lock'), join(plan.admin, 'HEAD.lock'), plan.branche.endsWith('/travail') ? join(refs,id,'travail.lock') : join(refs, id + '.lock')]
    .filter(p => {
      const stat = lstatSync(p, { throwIfNoEntry: false });
      if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Verrou Git non conforme.');
      return !!stat;
    });
}

export function verifierVerrous(plan) {
  if (verrousDuTour(plan).length) throw Error('Verrou Git préexistant. Vérifier le chantier avant reprise.');
}

export function nettoyerVerrous(plan) {
  return verrousDuTour(plan).map(p => {
    rmSync(p);
    return relative(plan.commun, p);
  });
}

export async function arreterTourGit(plan, lance, supprimerConteneur) {
  await supprimerConteneur();
  return plan && lance ? nettoyerVerrous(plan) : [];
}

/**
 * Options de docker create d'un tour (sans image ni commande), communes à la conversation et au chantier. Le recette du
 * chantier les reprend telles quelles : ce qu'elle vérifie est ce que le superviseur lance.
 */
export function argumentsTour({ nom, label, seccomp, source, auth, worker, plan = null, vide = '/dev/null' }) {
  return ['--name', nom, '--label', label, '--init', '--read-only', '--no-healthcheck',
    '--network', 'none', '--ipc', 'private', '--cgroupns', 'private', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--security-opt', 'apparmor=unconfined', '--security-opt', 'seccomp=' + seccomp,
    '--user', '1000:10', '--pids-limit', '256', '--memory', plan ? '2g' : '1g', '--cpus', '1.5',
    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=256m,mode=1777',
    '--mount', 'type=bind,source=' + source + ',target=/tour,readonly',
    '--mount', 'type=bind,source=' + auth + ',target=/identite/auth.json,readonly',
    '--mount', 'type=bind,source=' + worker + ',target=/worker.mjs,readonly',
    ...(plan ? [...argumentsMontage(plan, { vide }), '-e', 'JACQUARD_CHANTIER_CWD=' + plan.cwd] : []),
    '--log-driver', 'none', '-i'];
}
