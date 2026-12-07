// Zones du PC TOUJOURS protégées (menu Mode › Accès, 30/11) : même avec « Tout le PC sauf zones dangereuses » ou un dossier
// ajouté à la main, aucune commande ne s'y lance et aucun dossier de ce genre ne peut être permis.
// Une seule liste, lue par l'exécuteur du PC (electron/executeur-pc.cjs, depuis le dossier du code Jacquard du PC : il ne fait pas confiance au NAS pour ça) et
// par le serveur (server/acces.mjs : refus à l'ajout, liste affichée dans le menu, repli « Toujours protégé »).
// Motifs : expressions régulières sans casse sur le chemin avec des « / » (C:/Users/x/.ssh).
'use strict';

const ZONES = [
  { nom: 'Clés et comptes (.ssh, .claude, .codex, .gemini, .jacquard)', motif: /\/\.(ssh|claude|codex|gemini|jacquard|aws|kube|docker|gnupg)(\/|$)|\/\.claude\.json$|\/\.git-credentials$/i, texte: /[\\/]\.(ssh|claude|codex|gemini|jacquard|gnupg)([\\/"'\s]|$)|\.git-credentials/i },
  { nom: 'Identifiants de Windows (AppData › Credentials, Protect, Vault)', motif: /\/appdata\/(roaming|local)\/microsoft\/(credentials|protect|vault)(\/|$)/i, texte: /appdata[\\/]+(roaming|local)[\\/]+microsoft[\\/]+(credentials|protect|vault)/i },
  { nom: 'Navigateurs (profils, mots de passe, cookies)', motif: /\/appdata\/(local|roaming)\/(google\/chrome|microsoft\/edge|bravesoftware|mozilla\/firefox|opera software|vivaldi|chromium)(\/|$)/i, texte: /(google[\\/]+chrome|microsoft[\\/]+edge|bravesoftware|mozilla[\\/]+firefox|opera software|vivaldi)[\\/]+(user data|profiles)|\b(login data|cookies\.sqlite|logins\.json|key4\.db)\b/i },
  { nom: 'Coffre de mots de passe (Vaultwarden, Bitwarden, KeePass)', motif: /\/(vaultwarden|bitwarden|keepass(xc)?)(\/|$)|\.kdbx$/i, texte: /[\\/](vaultwarden|bitwarden)([\\/"'\s]|$)|\.kdbx\b/i },
  { nom: 'Sauvegardes (dossiers de sauvegarde, restic, corbeilles faites à la main)', motif: /\/(_?sauvegardes?[^/]*|backups?|restic|_corbeille[^/]*|[^/]*-sauvegardes)(\/|$)|\/file history(\/|$)/i, texte: null },
  { nom: 'Windows (C:\\Windows)', motif: /^[a-z]:\/windows(\/|$)/i, texte: null },
  { nom: 'Programmes (Program Files, ProgramData)', motif: /^[a-z]:\/(program files( \(x86\))?|programdata)(\/|$)/i, texte: null },
  // PC sous Linux (01/12, appli Jacquard aussi sous Ubuntu) : navigateurs, trousseaux de clés et système.
  { nom: 'Linux : navigateurs et trousseaux (~/.config/google-chrome, ~/.mozilla, keyrings, pass)', motif: /^\/(home\/[^/]+|root)\/(\.config\/(google-chrome|chromium|bravesoftware|microsoft-edge|vivaldi|opera)|\.mozilla|\.local\/share\/keyrings|\.password-store)(\/|$)/i, texte: /\.local[\\/]share[\\/]keyrings|\.password-store/i },
  { nom: 'Linux : système (/etc, /proc, /sys, /boot, /root, /usr, /bin)', motif: /^\/(etc|proc|sys|boot|root|usr|bin|sbin|lib|lib64|dev|run|var\/lib)(\/|$)/i, texte: null },
];

const versSlash = p => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/');
/** Nom de la zone protégée qui contient ce chemin (absolu), ou null. */
function zoneDe(chemin) {
  const c = versSlash(chemin);
  for (const z of ZONES) if (z.motif.test(c)) return z.nom;
  return null;
}
/** Une commande cite-t-elle une zone de secrets (clés, identifiants, navigateurs, coffre) ? Rend le nom de la zone ou null.
 *  Windows et Program Files ne sont pas cherchés dans le texte : lancer « C:\Program Files\Blender…\blender.exe » reste
 *  permis ; seul y lancer une commande (dossier de travail) est refusé. */
function zoneCitee(commande) {
  const s = String(commande || '');
  for (const z of ZONES) if (z.texte && z.texte.test(s)) return z.nom;
  return null;
}

/** Chemins réels de ces zones sur ce PC (Windows), pour le garde (JACQUARD_INTERDITS, proposition noyau N2). */
function cheminsReels(env = process.env, maison = require('node:os').homedir()) {
  const P = require('node:path').win32, L = env.LOCALAPPDATA || P.join(maison, 'AppData', 'Local'), R = env.APPDATA || P.join(maison, 'AppData', 'Roaming');
  const sys = (env.SystemDrive || 'C:') + '\\';
  return [...['.ssh', '.claude', '.codex', '.gemini', '.jacquard', '.aws', '.kube', '.gnupg'].map(d => P.join(maison, d)),
    P.join(R, 'Microsoft', 'Credentials'), P.join(R, 'Microsoft', 'Protect'), P.join(L, 'Microsoft', 'Credentials'), P.join(L, 'Microsoft', 'Vault'),
    P.join(L, 'Google', 'Chrome', 'User Data'), P.join(L, 'Microsoft', 'Edge', 'User Data'), P.join(L, 'BraveSoftware'), P.join(R, 'Mozilla', 'Firefox'), P.join(R, 'Opera Software'), P.join(L, 'Vivaldi'),
    P.join(R, 'Bitwarden'), P.join(sys, 'Windows'), P.join(sys, 'Program Files'), P.join(sys, 'Program Files (x86)'), P.join(sys, 'ProgramData')];
}

module.exports = { ZONES, zoneDe, zoneCitee, versSlash, cheminsReels };
