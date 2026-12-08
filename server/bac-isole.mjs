// Garde par ISOLEMENT (07/12, « comment faire pour ne pas limiter l'utilisateur ? ») : la commande d'un agent tourne dans
// un bac qui ne VOIT que ce dont elle a besoin. Ce qui n'est pas monté n'existe pas pour elle : aucun texte de commande
// (heredoc, script écrit puis lancé, nom construit, encodage) ne peut l'atteindre, et le garde n'a plus à deviner.
//
// Vu par le bac :
//   - le système en lecture (/usr, /bin, /lib…, /etc sans ses clés) ;
//   - le dossier du projet ou du chantier (écriture) et son TMPDIR (écriture) ;
//   - le code de Jacquard en lecture si le chantier en a besoin (git, node_modules), SANS data/, config/, .env, bases ;
//   - les dossiers donnés au projet (lecture).
// Tout le reste est masqué (dossier vide à la place d'un dossier, fichier vide à la place d'un fichier) : HOME et ses
// clés, /mnt/nas (Suivi, Brut, Cours, Travail…), /run/secrets, le socket Docker, /volume1, les sauvegardes, les autres
// TMPDIR. Les secrets trouvés DANS les dossiers vus (.env, clés, credentials…) sont masqués aussi, et ces dossiers-là ne
// sont jamais visibles, même sous un dossier vu : Suivi/_prive, Brut/corpus/proprio, Brut/conversations, sauvegardes,
// Vaultwarden, Forgejo, corbeilles.
//
// Le même plan sert à la sandbox de Claude Code (filesystem.denyRead / allowWrite) et au lanceur bubblewrap de Jacquard
// (outil « commande » des autres moteurs, bancs) : argsBwrap(). Ce lanceur-là est en LISTE BLANCHE sur les dossiers
// parcourus (relecture Gemini du 07/12) : un dossier traversé pour atteindre un dossier vu (/tmp, /tmp/jacquard, /mnt/nas,
// /app/data…) est remplacé par un dossier vide où seuls les dossiers vus sont remontés ; un fichier créé ensuite à côté
// (autre fil, base SQLite, nouveau projet) n'y apparaît pas.
import { readdirSync, lstatSync, existsSync, realpathSync } from 'node:fs';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';

/** Dossiers du système laissés visibles (lecture seule). */
export const SYSTEME = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/opt', '/dev', '/proc', '/sys'];
/** Dans le système visible, masqués quand même (clés d'hôte, clés privées TLS, réglages qui peuvent porter des secrets). */
export const SYSTEME_MASQUE = ['/etc/ssh', '/etc/ssl/private', '/etc/shadow', '/etc/gshadow', '/etc/sudoers', '/etc/sudoers.d', '/etc/environment', '/etc/docker', '/etc/letsencrypt'];
/** Noms de fichiers ou dossiers secrets masqués même dans un dossier visible. */
export const NOM_SECRET = /^(\.env(?!\.(exemple|example|sample|template)$)(\..*)?|\.envrc|\.ssh|\.gnupg|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.my\.cnf|\.htpasswd|\.git-credentials|\.aws|\.docker|\.kube|\.azure|\.gcloud|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|.*\.(pem|key|p12|pfx|kdbx|ppk|gpg|asc|ovpn|keystore|jks)|.*credentials.*|client_secret.*|auth\.json|token\.json|cookies\.(txt|json|sqlite)|storage-?state\.json|rclone\.conf|forgejo-token.*|secrets?(-services)?(\.(ya?ml|json|txt|env|toml|ini|conf))?|\.claude|\.codex|\.gemini|\.jacquard|\.claude\.json|jacquard\.db.*)$/i;
/** Jamais visibles, même sous un dossier vu (motif sur le chemin réel, avec des « / », terminé par « / »). */
export const JAMAIS = /\/(_prive|vaultwarden|forgejo|restic|backup-scheduler|MobileBackup|@ugvault|RESTORE-DONE|_corbeille|#recycle|#snapshot|@eaDir|\.Trash[^/]*)\/|\/Brut\/(conversations|corpus\/proprio)\/|\/_?(sauvegardes?|backups?)[^/]*\/|\/[^/]*-sauvegardes\/|\/immich\/backups\//i;
/** Chemins « jamais » connus, vérifiés par leur nom (sans dépendre de la fouille, qui est bornée). */
export const CHEMINS_JAMAIS = ['/mnt/nas/Suivi/_prive', '/mnt/nas/Brut/conversations', '/mnt/nas/Brut/corpus/proprio', '/mnt/nas/_corbeille', '/mnt/nas/Suivi/_corbeille'];
/** Variables d'environnement transmises au bac (liste blanche ; tout le reste, clés et jetons compris, reste dehors). */
export const ENV_BAC = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TERM|TMPDIR|NO_COLOR|FORCE_COLOR|CI|GIT_(AUTHOR|COMMITTER)_(NAME|EMAIL)|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|JACQUARD_ISOLEMENT|JACQUARD_FIL|JACQUARD_PROJET_DIR|JACQUARD_TMP_DIR)$/;
export const envBac = (src = process.env, extra = {}) => { const e = {}; for (const [k, v] of Object.entries(src || {})) if (ENV_BAC.test(k) && v != null) e[k] = String(v); return { ...e, ...extra }; };

const posix = p => String(p).split(sep).join('/');
const sous = (p, base) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
const ls = d => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const estDossier = p => { try { return lstatSync(p).isDirectory(); } catch { return false; } };
const estLien = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const reel = p => { const r = resolve(p); try { return realpathSync(r); } catch { return r; } };
export const jamais = p => JAMAIS.test(posix(p) + '/');

/**
 * Plan du bac. racine : '/' en vrai (un dossier de test dans les bancs). Rend { allowWrite, denyRead, denyWrite,
 * visibles, ancetres, incomplets } :
 *   denyRead  = tout ce qui n'est ni du système ni sur le chemin d'un dossier visible, plus les secrets des dossiers vus ;
 *   denyWrite = dans les dossiers en écriture, ce qui reste en lecture seule (.git/config, .git/hooks, protégés) ;
 *   ancetres  = dossiers traversés pour atteindre un dossier vu (vidés par argsBwrap, liste blanche).
 * depotMasque : morceaux du dépôt en lecture à cacher (data/, config/…), sauf le chemin vers un dossier d'écriture.
 * La fouille des secrets a un budget PAR dossier vu (un dossier rempli par l'agent n'épuise pas celui des autres) ; un
 * dossier en lecture trop grand pour être fouillé est masqué en entier (fermé par défaut).
 */
export function planIsolement({ racine = '/', ecriture = [], lecture = [], tmp = null, depot = null, depotMasque = [], denyWrite = [], cheminsJamais = CHEMINS_JAMAIS, systeme = SYSTEME, profondeurSecrets = 12, maxEntrees = 50000 } = {}) {
  const R = resolve(racine);
  const abs = p => resolve(R, String(p).replace(/^\/+/, ''));
  const allowWrite = [...new Set([...ecriture, tmp].filter(Boolean).map(reel))].filter(p => !jamais(p));
  const lectureV = [...new Set([...lecture, ...(depot ? [depot] : [])].filter(Boolean).map(reel))].filter(p => !jamais(p));
  const visibles = [...allowWrite, ...lectureV];
  const sys = systeme.map(abs);
  const deny = new Set(), ancetres = new Set(), incomplets = [];
  // Masque « base » sauf les chemins qui mènent à « garder » : on descend seulement le long de ces chemins.
  const masquerSauf = (base, garder) => {
    if (garder.some(v => sous(base, v))) return;                 // dans un dossier gardé : visible
    // Un lien n'est jamais masqué lui-même (point 21 Astrolab, 07/12) : la sandbox de Claude Code suit le lien et masquait
    // sa CIBLE (data/jacquard-next/node_modules → /app/node_modules vide dans le bac des chantiers : « yaml manque », tests
    // demandés à l’utilisateur). Les montages sont posés sur les chemins réels : la cible garde ses propres règles (tout le
    // disque est couvert par ce plan), comme dans argsBwrap. Les liens à nom de secret restent masqués (fouille plus bas).
    if (!garder.some(v => sous(v, base))) { if (!estLien(base)) deny.add(base); return; }
    if (base !== R) ancetres.add(base);
    for (const n of ls(base)) masquerSauf(join(base, n.name), garder);
  };
  masquerSauf(R, [...visibles, ...sys]);
  for (const m of SYSTEME_MASQUE.map(abs)) if (existsSync(m)) deny.add(m);
  for (const m of depotMasque) if (m && existsSync(m)) masquerSauf(resolve(m), allowWrite);
  // Secrets et dossiers « jamais » sous les dossiers visibles (profondeur bornée, sans node_modules ni objets git).
  const fouiller = (racineV, enEcriture) => {
    let vus = 0, deborde = false;
    const tour = (d, prof) => {
      if (deborde) return;
      if (prof > profondeurSecrets) return;
      for (const n of ls(d)) {
        if (++vus > maxEntrees) { deborde = true; return; }
        const p = join(d, n.name);
        if (deny.has(p)) continue;                                  // déjà masqué (data/, config/…) : rien à fouiller dessous
        if (NOM_SECRET.test(n.name) || jamais(p)) { deny.add(p); continue; }
        if (n.name === 'node_modules' || (n.name === 'objects' && /[\\/]\.git$/.test(d))) continue;
        if (n.isDirectory()) tour(p, prof + 1);
      }
    };
    tour(racineV, 0);
    if (deborde) { incomplets.push(racineV); if (!enEcriture) deny.add(racineV); }
  };
  for (const v of allowWrite) if (estDossier(v)) fouiller(v, true);
  for (const v of lectureV) if (estDossier(v)) fouiller(v, false);
  for (const c of cheminsJamais.map(abs)) if (existsSync(c) && visibles.some(v => sous(c, v))) deny.add(c);
  // Lecture seule dans les dossiers en écriture : ce qui s'exécuterait hors du bac (.git/config, .git/hooks) et les protégés.
  const dw = new Set();
  for (const w of allowWrite) {
    for (const g of [join(w, '.git'), w]) if (existsSync(join(g, 'HEAD')) && existsSync(join(g, 'config'))) for (const x of ['config', 'hooks', 'config.worktree']) if (existsSync(join(g, x))) dw.add(join(g, x));
  }
  for (const p of denyWrite) if (p) dw.add(resolve(p));
  return { allowWrite, denyRead: [...deny].sort(), denyWrite: [...dw].sort(), visibles, ancetres: [...ancetres].sort(), incomplets };
}

/** Réglage « sandbox » de Claude Code pour ce plan (bubblewrap ; Claude Code pose --unshare-net + mandataire). */
export function sandboxIsole(plan, { domaines = [], denyWrite = [] } = {}) {
  return {
    enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false, enableWeakerNestedSandbox: true, autoAllowBashIfSandboxed: false,
    network: { allowedDomains: domaines },
    filesystem: { allowWrite: plan.allowWrite, denyWrite: [...new Set([...(plan.denyWrite || []), ...denyWrite])], denyRead: plan.denyRead },
  };
}

/**
 * Arguments de bubblewrap pour lancer « commande » dans le bac (lanceur de Jacquard : outil « commande », bancs).
 *   1. tout en lecture seule ; les dossiers traversés (fs.ancetres) vidés, puis les dossiers vus remontés (lecture) et
 *      les dossiers d'écriture remontés en écriture, du moins profond au plus profond ;
 *   2. fs.denyWrite remonté en lecture seule ; 3. masques (dossier vide en lecture seule, ou /dev/null) ;
 *   4. environnement vidé (--clearenv) sauf la liste blanche ENV_BAC ; réseau, IPC et nom d'hôte à part.
 * Les liens symboliques ne sont jamais pris comme point de montage (leur cible a ses propres règles). Pas de
 * --unshare-pid : dans le conteneur de Jacquard, monter un /proc neuf est refusé (essai du 07/12) ; depuis le bac, aucun
 * /proc/<pid>/environ ni /proc/<pid>/root d'un processus de Jacquard ne s'ouvre (essai du 07/12, jacquard réel).
 */
export function argsBwrap(fs, { dossier, commande, reseau = false, env = null } = {}) {
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-ipc', '--unshare-uts', ...(reseau ? [] : ['--unshare-net']), '--proc', '/proc', '--die-with-parent', '--new-session'];
  const lien = p => { try { return lstatSync(p).isSymbolicLink(); } catch { return true; } };
  const prof = p => resolve(p).split('/').filter(Boolean).length;
  const anc = (fs.ancetres || []).filter(p => existsSync(p) && !lien(p));
  const ecr = (fs.allowWrite || []).filter(p => existsSync(p) && !lien(p));
  const lec = (fs.visibles || []).filter(p => !ecr.includes(p) && existsSync(p) && !lien(p) && anc.some(x => sous(p, x)));
  const ops = [...anc.map(p => ['--tmpfs', p]), ...lec.map(p => ['--ro-bind', p]), ...ecr.map(p => ['--bind', p])].sort((x, y) => prof(x[1]) - prof(y[1]) || (x[0] === '--tmpfs' ? -1 : 1));
  for (const [o, p] of ops) a.push(...(o === '--tmpfs' ? [o, p] : [o, p, p]));
  // Un chemin sous un dossier vidé et hors des dossiers remontés n'existe plus : rien à masquer.
  const existe = p => existsSync(p) && !(anc.some(x => sous(p, x)) && ![...ecr, ...lec].some(v => sous(p, v)));
  for (const p of fs.denyWrite || []) if (existe(p) && !lien(p)) a.push('--ro-bind', p, p);
  for (const p of fs.denyRead || []) {
    if (!existe(p) || lien(p)) continue;
    if (lstatSync(p).isDirectory()) a.push('--tmpfs', p, '--remount-ro', p); else a.push('--ro-bind', '/dev/null', p);
  }
  for (const p of anc) a.push('--remount-ro', p);
  a.push('--clearenv'); for (const [k, v] of Object.entries(env || envBac())) if (v != null) a.push('--setenv', k, String(v));
  a.push('--chdir', dossier, '--', 'bash', '-c', commande);
  return a;
}
