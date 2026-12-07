// NOYAU (config/protege.yaml › noyau) — Accord tiré d'un message de l’utilisateur transmis tel quel par un autre fil (03/12).
//
// Le coordinateur relaie un message de l’utilisateur à un autre fil (lancer_fil / ecrire_a_un_fil avec message_proprio: true) :
// le serveur recopie lui-même le DERNIER message author='proprio' du fil appelant depuis la base. Ce message peut valoir
// accord du garde pour les actions qu'il NOMME, dans le fil qui l'a reçu, si et seulement si :
//   1. preuve de saisie : la route de l'interface (POST /api/threads/:id/messages, session de l’utilisateur) a noté ce texte
//      (table saisies_proprio : fil, empreinte sha256 du texte normalisé, heure). L'auteur 'proprio' en base ne prouve
//      rien (relais et réveils l'utilisent) ; seule cette route écrit une saisie ;
//   2. au relais, le serveur (pas l'agent) a relu le message en base et l'a rapproché d'une saisie : même fil, même
//      empreinte, écart ≤ 15 min → « accord transmis » (table accords_transmis). Jamais d'après un texte fourni par l'agent ;
//   3. décision pure accordParMessageTransmis : message de moins de validite_h heures (24 au plus), action nommée
//      (règle ci-dessous), jamais argent / suppression / demande renforcée / règle absolue / commande illisible
//      (RAISONS_JAMAIS_TRANSMIS de server/accords-exterieurs.mjs), outils d'une liste FERMÉE seulement, une fois par action ;
//   4. interrupteur : config/protege.yaml › accord_transmis: { actif: true, validite_h: 24 }, lu dans la version EN SERVICE.
// La validation suit ensuite le même chemin qu'un clic (accords.repondre : exécution par le serveur, contenu figé, garde
// repassé), avec une ligne dans le fil et une trace au journal du garde.
//
// RÈGLE « ACTION NOMMÉE » (comparaison sans casse ni accents, mot entier : ni lettre ni chiffre collé avant ou après)
//  - Commande (natif:Bash, natif:PowerShell, executer_code, executer_sur_pc) : découpée en parties (&&, ||, ;, |). Pour
//    CHAQUE partie, le message doit contenir le programme (nom de base : « git », « npm », « Copy-Item ») et CHACUN de ses
//    arguments non-option, ainsi que la valeur de chaque --option=valeur (pour un chemin relatif simple : le chemin ou son
//    nom de fichier ; absolu ou avec « .. » : le chemin entier, ou relatif au dossier du fil ; pour une adresse, son hôte ;
//    un argument vide : refus). Une option sensible (--force, -f, --hard, --mirror, --all, --tags, --no-verify…) doit être
//    nommée elle aussi (« force », « hard »…). Refus d'office, quoi que dise le message : substitution ou variable ($, `),
//    redirection (<, >), plusieurs lignes, « & » seul, assignation d'environnement (X=1 cmd), programme enveloppe (bash,
//    sh, eval, xargs, env, sudo, powershell, cmd…), code en ligne PAR PRÉFIXE (-c…, -e…, --eval, --print, -Command,
//    -EncodedCommand, -exec ; -p et grappes contenant c/e/p pour un interprète : node, python, perl…), refspec git forcée
//    (+…) ou renommée (a:b), commande de suppression (rm, del, Remove-Item, git clean, reset --hard, --delete, -d/-D de git,
//    et un verbe destructeur dans N'IMPORTE QUEL argument de docker/npm/pip/kubectl… : rm, prune, down, uninstall…).
//    executer_sur_pc : le message doit aussi dire « pc » (ou « ordinateur »).
//  - Écriture de fichier (natif:Write/Edit/MultiEdit, ecrire_fichier) : le CHEMIN COMPLET du fichier (tel quel, ou relatif au
//    dossier du fil) ET un verbe d'écriture (écris, crée, modifie, édite, corrige, mets à jour, remplace, ajoute…).
//  - Négation : une phrase du message (jusqu'à . ! ? ; ou fin de ligne, « : » ne coupe pas) qui nomme l'action et contient
//    une négation (ne, pas, jamais, sans…), un report (attends, plus tard, refuse, « non, ») ou qui est une question → jamais.
//  - Guillemets retirés de chaque argument avant tout contrôle ; grappes d'options courtes éclatées (-Df = -D -f) ; valeur
//    collée d'une option courte (-C/chemin, -o/fichier) exigée comme un argument. executer_sur_pc : dossier nommé en entier.
//  - Relais : vers un fil du MÊME projet seulement ; une ligne par (message, fil cible) ; « une fois par action » compté
//    par message, tous relais et fils confondus. raisonJamais lit l'entrée complète de la demande.
//  - Outils Jacquard (liste fermée) : docker_nas_agir → « docker » ou « conteneur » + nom du conteneur + verbe de l'action ;
//    service_nas_ecrire → nom du service + verbe de l'action ; projet (hors suppression) → « projet » + verbe de l'action
//    + nom du projet ; evenement_agenda → « agenda » (ou « événement », « rendez-vous », « rdv ») + titre de l'événement ;
//    dossier → « dossier » + nom du dossier. Le nom exact de l'outil vaut libellé. Tout autre outil : jamais.
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import { RAISONS_JAMAIS_TRANSMIS, OUTILS_JAMAIS_TRANSMIS } from './accords-exterieurs.mjs';

export const VALIDITE_MAX_H = 24;
export const ECART_SAISIE_MS = 15 * 60e3;

// Texte normalisé pour l'empreinte : fins de ligne, Unicode NFC, espaces de fin de ligne, bords.
export const normaliserTexte = s => String(s ?? '').replace(/\r\n?/g, '\n').normalize('NFC').split('\n').map(l => l.replace(/\s+$/, '')).join('\n').trim();
export const empreinteTexte = s => createHash('sha256').update(normaliserTexte(s)).digest('hex');
const plat = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’‘]/g, "'").toLowerCase();

/** Réglages lus dans config/protege.yaml (noyau) : coupé sauf `accord_transmis.actif: true` ; validité bornée à 24 h. */
export function reglagesTransmis(protegeYaml) {
  let a = null;
  try { a = (YAML.parse(String(protegeYaml || '')) || {}).accord_transmis; } catch {}
  const h = Number(a?.validite_h);
  return { actif: a?.actif === true, validite_h: h > 0 && h <= VALIDITE_MAX_H ? h : VALIDITE_MAX_H };
}

// Le message contient-il ce mot (mot entier, sans casse ni accents) ? debut : seul le début du mot est imposé (radical).
export function contientMot(message, mot, { debut = false } = {}) {
  const m = plat(message), w = plat(mot).trim();
  if (!w) return false;
  const bord = c => !c || !/[a-z0-9]/.test(c);
  for (let i = m.indexOf(w); i >= 0; i = m.indexOf(w, i + 1)) {
    if (bord(m[i - 1]) && (debut || bord(m[i + w.length]))) return true;
  }
  return false;
}
// Chemin nommé EN ENTIER : tel quel, ou relatif au dossier du fil s'il est dedans (séparateurs / et \ confondus). Jamais par
// son seul nom de fichier (audit du 03/12 : « corrige index.mjs » ne vaut pas pour n'importe quel index.mjs).
const normChemin = s => plat(s).replace(/\\/g, '/').replace(/\/+$/, '');
function cheminNomme(message, chemin, dossier) {
  const m = plat(message).replace(/\\/g, '/'), c = normChemin(chemin);
  if (!c) return false;
  const cands = [c];
  const d = dossier ? normChemin(dossier) : '';
  if (d && c.startsWith(d + '/')) cands.push(c.slice(d.length + 1));
  return cands.some(x => x && contientMot(m, x));
}
const estChemin = c => /[\\/]/.test(c);
// Chemin absolu (/…, C:\…, ~…) ou qui remonte (..) : il doit être nommé en entier.
const cheminRisque = c => /^([a-z]:)?[\\/~]/i.test(c) || /(^|[\\/])\.\.([\\/]|$)/.test(c);
// Une cible (chemin, adresse, nom) est-elle nommée : en entier, ou par l'hôte d'une adresse ; un chemin RELATIF simple
// (dans le dossier du fil, sans « .. ») peut l'être par son nom de fichier ; absolu ou avec « .. » : en entier. Vide : non.
function cibleNommee(message, cible, dossier = null) {
  const c = String(cible ?? '').replace(/^['"]|['"]$/g, '');
  if (!c.trim()) return false;
  if (contientMot(message, c)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(c)) { try { const h = new URL(c).hostname.replace(/^www\./, ''); return !!h && contientMot(message, h); } catch { return false; } }
  if (estChemin(c)) {
    if (cheminNomme(message, c, dossier)) return true;
    if (cheminRisque(c)) return false;
    const b = c.replace(/[\\/]+$/, '').split(/[\\/]/).pop(); return b.length >= 3 && contientMot(message, b);
  }
  return false;
}

// Négation près de l'action (audit du 03/12 : « ne redémarre pas le conteneur immich » ne vaut pas accord) : une phrase du
// message qui nomme un des mots exigés ET contient une négation → refus (côté sûr : la carte reste à l’utilisateur).
// Second audit du 03/12 (défaut 11) : la phrase va jusqu'à « . ! ? ; » ou une fin de ligne, JAMAIS jusqu'à « : » (« Ne fais
// surtout pas ça : git push… ») ; une QUESTION (phrase finie par « ? ») et un REPORT (« attends », « plus tard », « pas
// encore », « refuse », « non, »…) valent refus comme une négation.
const NEGATION = /(^|[^a-z0-9])(ne|pas|jamais|sans|aucun|aucune|nullement|rien|evite|eviter|interdit|don't|not|never)(?=[^a-z0-9]|$)|(^|[^a-z0-9])n'/;
const REPORT = /(^|[^a-z0-9])(attends|attendez|attendre|attend|patiente|patientez|plus tard|ulterieurement|refuse|refuses|refuser|refusez|wait|later)(?=[^a-z0-9]|$)|(^|[^a-z0-9])non\s*[,!]/;
export function negationProche(message, mots) {
  const phrases = [...plat(message).matchAll(/[^.!?;\n]+(?:[.!?;]+(?=\s|$)|[.!;]*)/g)].map(m => m[0]);
  for (const p of phrases) {
    if (!NEGATION.test(p) && !REPORT.test(p) && !/\?\s*$/.test(p)) continue;
    const pp = p.replace(/\\/g, '/');
    for (const m of mots || []) {
      const w = String(m ?? ''); if (!w.trim()) continue;
      const b = w.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      if (contientMot(p, w) || contientMot(pp, w.replace(/\\/g, '/')) || (b.length >= 3 && contientMot(p, b))) return true;
    }
  }
  return false;
}

const ENVELOPPES = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'exec', 'source', '.', 'xargs', 'env', 'sudo', 'su', 'doas', 'nohup', 'timeout', 'watch', 'time', 'nice', 'command', 'builtin', 'busybox', 'powershell', 'pwsh', 'cmd', 'iex', 'invoke-expression', 'start-process', 'invoke-command', 'start-job', 'parallel']);
// Code en ligne : refusé PAR PRÉFIXE (audit du 03/12 : `node -e"…"`, `python -c"…"` collés passaient), ainsi que -p/--print
// des interprètes (`node -p …`) et toute grappe d'options courtes d'un interprète qui contient c, e ou p (`perl -ne`).
const CODE_EN_LIGNE_LONG = /^--?(eval|print|exec|execdir|command|encodedcommand|enc|ec)(?=$|[=:"'])/i;
const INTERPRETES = new Set(['node', 'nodejs', 'deno', 'bun', 'python', 'python2', 'python3', 'py', 'pypy', 'perl', 'ruby', 'php', 'lua', 'luajit', 'r', 'rscript', 'osascript', 'tclsh', 'awk', 'gawk', 'sed', 'jq']);
const codeEnLigne = (prog, o) => /^-[ce]/.test(o) || CODE_EN_LIGNE_LONG.test(o) || (INTERPRETES.has(prog) && /^-[a-zA-Z]*[cepE]/.test(o));
// Verbes destructeurs cherchés dans TOUS les arguments (audit du 03/12 : `docker compose down`, `docker system prune`).
const VERBES_SUPPR = /^(rm|rmi|prune|delete|uninstall|remove|purge|autoremove|unpublish|down|destroy|clean|erase|wipe)$/;
const PROGS_SUPPR = ['docker', 'docker-compose', 'podman', 'kubectl', 'helm', 'npm', 'pnpm', 'yarn', 'pip', 'pip3', 'apt', 'apt-get', 'brew', 'winget', 'choco'];
const SUPPR_PROG = new Set(['rm', 'rmdir', 'unlink', 'shred', 'truncate', 'del', 'erase', 'rd', 'remove-item', 'ri', 'clear-content', 'wipefs', 'mkfs', 'dd', 'srm']);
const OPTIONS_SENSIBLES = { '-f': 'force', '--force': 'force', '--force-with-lease': 'force', '--hard': 'hard', '--mirror': 'mirror', '--all': 'all', '--tags': 'tags', '--no-verify': 'no-verify', '-y': 'yes', '--yes': 'yes', '-r': 'recursi', '-R': 'recursi', '--recursive': 'recursi' };

// Jetons comme bash les lit (second audit du 03/12, défaut 10) : un jeton = morceaux collés, entre guillemets ou non ; les
// guillemets sont retirés AVANT tout contrôle (`git push --"delete"`, `git reset "--hard"`, `"+main"` = leurs formes nues).
function decouper(segment) {
  const t = [];
  for (const m of segment.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"']+)+/g)) t.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b ?? ''));
  return t;
}
// Options courtes : grappe (`-Df` → `-D`, `-f`) et valeur collée (`-C/autre`, `-o/tmp/x` : la valeur est à nommer). Une
// cmdlet PowerShell (nom Verbe-Nom) a des options longues à un tiret (-Recurse, -Force) : jamais éclatées. → { opts, valeurs }.
function eclaterOptions(prog, bruts) {
  const opts = [], valeurs = [];
  for (const o of bruts) {
    opts.push(o);
    if (/^--/.test(o) || prog.includes('-')) continue;
    const m = /^-([a-zA-Z]+)(.*)$/.exec(o);
    if (!m) continue;
    // Lettres suivies d'autre chose (`-C/autre`, `-xvf/tmp/a.tar`) : lettres = options, le reste = valeur de la dernière.
    if (m[2]) valeurs.push(m[2].replace(/^[=:]/, ''));
    if (m[1].length > 1 || m[2]) for (const l of m[1]) if (!opts.includes('-' + l)) opts.push('-' + l);
  }
  return { opts, valeurs };
}
/** Commande nommée dans le message ? Rend { ok, raison, mots }. */
export function commandeNommee(cmd, message, { dossier = null } = {}) {
  const c = String(cmd || '').trim();
  if (!c) return { ok: false, raison: 'commande vide' };
  if (/[\n\r]/.test(c)) return { ok: false, raison: 'commande sur plusieurs lignes' };
  if (/[`$]/.test(c)) return { ok: false, raison: 'commande avec substitution ou variable ($, `) : son effet n\'est pas lisible dans le message' };
  if (/[<>]/.test(c)) return { ok: false, raison: 'commande avec redirection (<, >)' };
  if ((c.match(/"/g) || []).length % 2 || (c.match(/'/g) || []).length % 2) return { ok: false, raison: 'guillemets non fermés' };
  const parties = c.split(/&&|\|\||;|\|/).map(s => s.trim()).filter(Boolean);
  if (parties.some(p => /&/.test(p))) return { ok: false, raison: 'commande lancée en arrière-plan (&)' };
  const mots = [];
  for (const p of parties) {
    const t = decouper(p);
    if (!t.length) continue;
    if (/^[A-Za-z_][\w]*=/.test(t[0])) return { ok: false, raison: 'assignation d\'environnement en tête de commande' };
    const prog = t[0].split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|com)$/, '');
    if (ENVELOPPES.has(prog)) return { ok: false, raison: `programme enveloppe « ${prog} » : il cache la vraie commande` };
    if (SUPPR_PROG.has(prog)) return { ok: false, raison: `suppression (« ${prog} ») : jamais par un message transmis` };
    const bruts = t.slice(1).filter(x => /^-./.test(x)), args = t.slice(1).filter(x => !/^-./.test(x));
    if (bruts.some(o => codeEnLigne(prog, o))) return { ok: false, raison: 'code en ligne (-c, -e, -p, --eval, -Command…) : son effet n\'est pas lisible dans le message' };
    if (args.some(a => !String(a).trim())) return { ok: false, raison: 'argument vide dans la commande' };
    const { opts, valeurs } = eclaterOptions(prog, bruts);
    if (valeurs.some(v => !String(v).trim())) return { ok: false, raison: 'option courte à valeur vide' };
    const sub = (args[0] || '').toLowerCase();
    if ((prog === 'git' && (['clean', 'prune', 'gc', 'filter-branch', 'filter-repo', 'rm'].includes(sub) || (sub === 'reset' && opts.includes('--hard')) || opts.some(o => /^(--delete|-d|-D|--prune)$/.test(o.split('=')[0])) || args.slice(1).some(a => /^:/.test(a))))
      || (PROGS_SUPPR.includes(prog) && args.some(a => VERBES_SUPPR.test(String(a).toLowerCase())))
      || (prog === 'find' && opts.includes('-delete')) || opts.some(o => /^--(delete|purge|remove)/.test(o)))
      return { ok: false, raison: `suppression (« ${prog} ${args.join(' ').slice(0, 60)} ») : jamais par un message transmis` };
    // Refspec forcée (+…) ou renommée (source:destination) : jamais (audit du 03/12 : `git push forgejo +HEAD:main feat/a`).
    // args.slice(1) : avec --repo=… la refspec est en 2e place ; une adresse (https://…, user@hote:…) n'est pas une refspec.
    const adresse = a => /^[a-z][a-z0-9+.-]*:\/\//i.test(a) || /^[\w.-]+@[\w.-]+:/.test(a);
    if (prog === 'git' && (args.some(a => /^\+/.test(a)) || (['push', 'fetch', 'pull'].includes(sub) && args.slice(1).some(a => /:/.test(a) && !adresse(a)))))
      return { ok: false, raison: 'refspec forcée (+…) ou renommée (source:destination) : jamais par un message transmis' };
    // CHAQUE argument non-option est exigé (audit du 03/12 : `npm install malveillant lodash`), et la valeur de --opt=val.
    const requis = [{ mot: prog, cible: false }];
    for (const a of args) requis.push({ mot: a, cible: true });
    for (const v of valeurs) requis.push({ mot: v, cible: true });
    for (const o of bruts) {
      if (!/^--/.test(o) || !o.includes('=')) continue;
      const v = o.slice(o.indexOf('=') + 1).replace(/^['"]|['"]$/g, '');
      if (!v.trim()) return { ok: false, raison: `option « ${o} » à valeur vide` };
      requis.push({ mot: v, cible: true });
    }
    for (const o of opts) { const s = OPTIONS_SENSIBLES[o.split('=')[0]]; if (s) requis.push({ mot: s, radical: true }); }
    for (const r of requis) {
      const vu = r.radical ? contientMot(message, r.mot, { debut: true }) : r.cible ? cibleNommee(message, r.mot, dossier) : contientMot(message, r.mot);
      if (!vu) return { ok: false, raison: `« ${r.mot} » (de « ${p.slice(0, 120)} ») n'est pas nommé dans le message de l’utilisateur` };
      mots.push(r.mot);
    }
  }
  return mots.length ? { ok: true, mots } : { ok: false, raison: 'commande vide' };
}

const VERBES_ECRITURE = ['ecri', 'ecrire', 'cree', 'creer', 'crée', 'modifi', 'edit', 'corrig', 'mets a jour', 'mettre a jour', 'mise a jour', 'remplac', 'ajout', 'enregistr', 'change', 'reecri'];
const radical = (message, l) => l.some(v => contientMot(message, v, { debut: true }));

// Outils Jacquard admis (liste FERMÉE) : libellés fixés + ce qui doit être nommé.
const OUTILS = {
  docker_nas_agir: i => ({ libelles: ['docker', 'conteneur', 'image', 'compose'], cibles: [i.nom ?? i.image], verbe: i.action }),
  service_nas_ecrire: i => ({ libelles: [i.service], cibles: [], verbe: i.action }),
  projet: (i, d) => ({ libelles: ['projet'], cibles: [d.cible], verbe: i.action }),
  evenement_agenda: i => ({ libelles: ['agenda', 'evenement', 'rendez-vous', 'rdv'], cibles: [i.titre] }),
  dossier: i => ({ libelles: ['dossier'], cibles: [i.chemin] }),
};
const RADICAUX_ACTION = { demarrer: ['demarr', 'lance', 'start'], arreter: ['arret', 'stop', 'coupe'], redemarrer: ['redemarr', 'relance', 'restart'], renommer: ['renomm'], archiver: ['archiv'], desarchiver: ['desarchiv', 'restaur'], deplacer: ['deplac', 'range'], supprimer: ['supprim', 'efface'], supprimer_image: ['supprim', 'efface'], mettre_a_jour: ['mets a jour', 'mettre a jour', 'mise a jour', 'actualis'], modifier_compose: ['modifi', 'change'] };

/** L'action de la demande est-elle nommée dans le message ? Rend { ok, raison, mots }. */
export function actionNommee(demande, message) {
  const outil = String(demande?.outil || ''), i = demande?.input || {};
  if (OUTILS_JAMAIS_TRANSMIS.test(outil)) return { ok: false, raison: `outil « ${outil} » : jamais par un message transmis (sa carte montre ce que l’utilisateur valide)` };
  // Dossier du fil (cwd du garde, donné par accords.deposer) : un chemin dedans peut être nommé relativement à lui.
  const dossier = demande?.dossier || null;
  if (/^natif:(Bash|PowerShell)$/.test(outil)) return commandeNommee(i.command, message, { dossier });
  if (outil === 'executer_code') return commandeNommee(i.commande, message, { dossier });
  if (outil === 'executer_sur_pc') {
    if (!radical(message, ['pc', 'ordinateur'])) return { ok: false, raison: 'commande sur le PC : le message ne dit pas « PC »' };
    // Le dossier (cwd) est choisi par l'agent : il doit être nommé EN ENTIER dans le message (second audit du 03/12,
    // défaut 12) ; alors seulement il sert de base aux chemins relatifs de la commande.
    if (i.dossier != null && String(i.dossier).trim() && !cheminNomme(message, String(i.dossier), null))
      return { ok: false, raison: `le dossier « ${i.dossier} » sur le PC n'est pas nommé en entier dans le message de l’utilisateur` };
    const r = commandeNommee(i.commande, message, { dossier: i.dossier || null });
    return r.ok && i.dossier ? { ...r, mots: [...r.mots, String(i.dossier)] } : r;
  }
  if (/^natif:(Write|Edit|MultiEdit)$/.test(outil) || outil === 'ecrire_fichier') {
    const f = i.file_path ?? i.chemin ?? i.path;
    if (!f) return { ok: false, raison: 'fichier inconnu' };
    if (!cheminNomme(message, f, dossier)) return { ok: false, raison: `le fichier « ${f} » n'est pas nommé par son chemin complet dans le message de l’utilisateur (le nom de fichier seul ne suffit pas)` };
    if (!radical(message, VERBES_ECRITURE)) return { ok: false, raison: 'le message ne demande pas d\'écrire ou de modifier ce fichier' };
    return { ok: true, mots: [f] };
  }
  const def = OUTILS[outil];
  if (!def) return { ok: false, raison: `outil « ${outil} » hors de la liste fermée des actions validables par un message transmis` };
  if (outil === 'projet' && /supprim/.test(plat(i.action))) return { ok: false, raison: 'suppression d\'un projet : jamais par un message transmis' };
  const d = def(i, demande);
  const libelles = [...d.libelles, outil].filter(Boolean);
  if (!libelles.some(l => contientMot(message, l))) return { ok: false, raison: `ni « ${outil} » ni ${d.libelles.filter(Boolean).map(l => `« ${l} »`).join(', ')} dans le message de l’utilisateur` };
  for (const c of d.cibles) { if (!c || !cibleNommee(message, c, dossier)) return { ok: false, raison: `« ${c || '?'} » n'est pas nommé dans le message de l’utilisateur` }; }
  if (d.verbe != null) {
    const v = plat(d.verbe);
    if (!radical(message, RADICAUX_ACTION[v] || [v.slice(0, 5) || '?'])) return { ok: false, raison: `l'action « ${d.verbe} » n'est pas nommée dans le message de l’utilisateur` };
  }
  return { ok: true, mots: [...libelles.filter(l => contientMot(message, l)).slice(0, 1), ...d.cibles, ...(d.verbe ? [d.verbe] : [])] };
}

/** Motif pour lequel ce canal ne vaut JAMAIS pour cette demande (null : rien d'interdit). */
export function raisonJamais(demande) {
  if (!demande) return 'demande inconnue';
  if (demande.suppression) return 'suppression : jamais par un message transmis';
  if (demande.renforce) return 'demande renforcée (portée importante) : seulement depuis sa carte';
  // L'entrée COMPLÈTE est lue (audit du 03/12 : phrase et cible sont tronquées à 300-400 caractères).
  let entree = ''; try { entree = JSON.stringify(demande.input ?? null) || ''; } catch { entree = String(demande.input ?? ''); }
  const brut = [demande.phrase, demande.cible, ...[].concat(demande.raisons || []), demande.outil, entree].map(x => String(x ?? '')).join(' \n ');
  for (const r of RAISONS_JAMAIS_TRANSMIS) {
    if (r.brut ? r.brut.test(brut) : r.motif.test(plat(brut))) return `${r.nom} : jamais par un message transmis`;
  }
  return null;
}

const utilisesDe = t => { try { return Array.isArray(t?.utilises) ? t.utilises : JSON.parse(t?.utilises || '[]'); } catch { return []; } };

/**
 * Décision PURE : ce message transmis vaut-il accord pour cette demande ?
 * demande : { outil, input, raisons, phrase, cible, suppression?, renforce?, empreinte?, fil? }
 * transmis : ligne de accords_transmis (fil_cible, fil_source, message_id, texte, message_cree_le, origine, utilises)
 * saisie : ligne de saisies_proprio correspondante (thread_id, empreinte, le) ou null.
 * Rend { ok, raison }.
 */
export function accordParMessageTransmis({ demande, transmis, saisie, maintenant = Date.now(), reglages } = {}) {
  const non = raison => ({ ok: false, raison });
  if (!reglages?.actif) return non('accord par message transmis coupé (config/protege.yaml › accord_transmis.actif)');
  if (!demande || !transmis) return non('aucun message transmis');
  if (transmis.origine !== 'base' || !(Number(transmis.message_id) > 0)) return non('message pas recopié par le serveur depuis la base');
  if (!saisie) return non('aucune saisie de l’utilisateur pour ce message (message d\'agent, relais ou réveil)');
  if (saisie.thread_id !== transmis.fil_source) return non('la saisie de l’utilisateur n\'est pas dans le fil qui a transmis');
  if (saisie.empreinte !== empreinteTexte(transmis.texte)) return non('texte différent de ce que l’utilisateur a tapé');
  const cree = new Date(transmis.message_cree_le).getTime(), tape = new Date(saisie.le).getTime();
  if (!Number.isFinite(cree) || !Number.isFinite(tape) || Math.abs(cree - tape) > ECART_SAISIE_MS) return non('message et saisie de l’utilisateur trop éloignés dans le temps');
  const h = Math.min(Number(reglages.validite_h) || VALIDITE_MAX_H, VALIDITE_MAX_H);
  const age = maintenant - cree;
  if (!(age >= -60e3 && age < h * 3600e3)) return non(`message de l’utilisateur de plus de ${h} h`);
  if (demande.fil && demande.fil !== transmis.fil_cible) return non('message transmis à un autre fil');
  if (demande.empreinte && utilisesDe(transmis).some(u => u.empreinte === demande.empreinte)) return non('cette action a déjà été faite une fois sur ce message');
  const jamais = raisonJamais(demande);
  if (jamais) return non(jamais);
  const n = actionNommee(demande, transmis.texte);
  if (n.ok && negationProche(transmis.texte, n.mots)) return non('le message de l’utilisateur contient une négation près de cette action (« ne … pas », « jamais », « sans »…) : ce n\'est pas un accord');
  return n.ok ? { ok: true, raison: `action nommée dans le message de l’utilisateur (${n.mots.map(m => `« ${String(m).slice(0, 60)} »`).join(', ')})` } : non(n.raison);
}

/**
 * Tables et accès en base. raw : base node:sqlite. reglages() : { actif, validite_h } (protege.yaml EN SERVICE).
 * - noterSaisie : appelée SEULEMENT par la route de l'interface, session de l’utilisateur ;
 * - noterTransmis : appelée au relais ; relit elle-même le dernier message de l’utilisateur du fil source ;
 * - chercher : premier accord transmis vivant du fil qui satisfait la décision ; consommer : une fois par action.
 */
export function createAccordsTransmis({ raw, reglages = () => ({ actif: false, validite_h: VALIDITE_MAX_H }), maintenant = () => Date.now(), cacheMs = 60e3 }) {
  raw.exec(`CREATE TABLE IF NOT EXISTS saisies_proprio (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, empreinte TEXT NOT NULL, le TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS saisies_proprio_fil ON saisies_proprio(thread_id, empreinte);
    CREATE TABLE IF NOT EXISTS accords_transmis (id INTEGER PRIMARY KEY AUTOINCREMENT, fil_cible TEXT NOT NULL, fil_source TEXT NOT NULL,
      message_id INTEGER NOT NULL, texte TEXT NOT NULL, message_cree_le TEXT NOT NULL, transmis_le TEXT NOT NULL, saisie_id INTEGER NOT NULL,
      origine TEXT NOT NULL DEFAULT 'base', utilises TEXT NOT NULL DEFAULT '[]');
    CREATE INDEX IF NOT EXISTS accords_transmis_cible ON accords_transmis(fil_cible, id);`);
  // Une seule ligne par (message, fil cible) : un nouveau relais du même message ne redonne pas un accord neuf (audit du
  // 03/12). Base plus ancienne avec des doublons : ils sont fusionnés (utilisations réunies) avant de poser l'index.
  try { raw.exec(`CREATE UNIQUE INDEX IF NOT EXISTS accords_transmis_unique ON accords_transmis(message_id, fil_cible)`); }
  catch {
    for (const g of raw.prepare(`SELECT message_id, fil_cible, MIN(id) garde FROM accords_transmis GROUP BY message_id, fil_cible HAVING COUNT(*) > 1`).all()) {
      const lignes = raw.prepare(`SELECT utilises FROM accords_transmis WHERE message_id = ? AND fil_cible = ?`).all(g.message_id, g.fil_cible);
      raw.prepare(`UPDATE accords_transmis SET utilises = ? WHERE id = ?`).run(JSON.stringify(lignes.flatMap(utilisesDe)), g.garde);
      raw.prepare(`DELETE FROM accords_transmis WHERE message_id = ? AND fil_cible = ? AND id <> ?`).run(g.message_id, g.fil_cible, g.garde);
    }
    raw.exec(`CREATE UNIQUE INDEX IF NOT EXISTS accords_transmis_unique ON accords_transmis(message_id, fil_cible)`);
  }
  // « Une fois par action » compté par MESSAGE, tous relais et tous fils confondus.
  const utilisesMessage = messageId => raw.prepare(`SELECT utilises FROM accords_transmis WHERE message_id = ?`).all(Number(messageId)).flatMap(utilisesDe);
  let cache = null, cacheLe = 0;
  const regl = () => { if (!cache || cacheMs <= 0 || Date.now() - cacheLe > cacheMs) { try { cache = reglages() || { actif: false }; } catch { cache = { actif: false }; } cacheLe = Date.now(); } return cache; };
  const iso = () => new Date(maintenant()).toISOString();

  function noterSaisie({ thread_id, user, texte }) {
    if (user !== 'proprio' || !thread_id || !normaliserTexte(texte)) return null;
    const le = iso();
    const id = Number(raw.prepare(`INSERT INTO saisies_proprio(thread_id, empreinte, le) VALUES (?, ?, ?)`).run(String(thread_id), empreinteTexte(texte), le).lastInsertRowid);
    // Ménage : les saisies de plus de 3 jours ne servent plus (validité ≤ 24 h).
    if (id % 50 === 0) try { raw.prepare(`DELETE FROM saisies_proprio WHERE le < ?`).run(new Date(maintenant() - 72 * 3600e3).toISOString()); } catch {}
    return id;
  }
  const saisiePour = (fil, texte, creeLe) => {
    const t = new Date(creeLe).getTime();
    if (!Number.isFinite(t)) return null;
    return raw.prepare(`SELECT * FROM saisies_proprio WHERE thread_id = ? AND empreinte = ? AND le >= ? AND le <= ? ORDER BY id DESC LIMIT 1`)
      .get(String(fil), empreinteTexte(texte), new Date(t - ECART_SAISIE_MS).toISOString(), new Date(t + ECART_SAISIE_MS).toISOString()) || null;
  };
  function noterTransmis({ filCible, filSource }) {
    if (!regl().actif || !filCible || !filSource || filCible === filSource) return null;
    // Même requête que le relais : le DERNIER message author='proprio' du fil appelant, relu ici depuis la base.
    const mm = raw.prepare(`SELECT id, content, created_at FROM messages WHERE thread_id = ? AND author = 'proprio' ORDER BY id DESC LIMIT 1`).get(String(filSource));
    if (!mm) return null;
    const s = saisiePour(filSource, mm.content, mm.created_at);
    if (!s) return null;
    // Même projet obligatoire (audit du 03/12) : un message tapé dans un projet ne vaut pas pour un fil d'un autre projet.
    const proj = id => raw.prepare(`SELECT project_id FROM threads WHERE id = ?`).get(String(id))?.project_id ?? null;
    const ps = proj(filSource), pc = proj(filCible);
    if (!ps || !pc || ps !== pc) return null;
    // Un relais répété du même message à ce fil réutilise la ligne existante (et ses utilisations).
    raw.prepare(`INSERT OR IGNORE INTO accords_transmis(fil_cible, fil_source, message_id, texte, message_cree_le, transmis_le, saisie_id, origine) VALUES (?, ?, ?, ?, ?, ?, ?, 'base')`)
      .run(String(filCible), String(filSource), Number(mm.id), String(mm.content), String(mm.created_at), iso(), Number(s.id));
    return raw.prepare(`SELECT * FROM accords_transmis WHERE message_id = ? AND fil_cible = ?`).get(Number(mm.id), String(filCible));
  }
  function chercher(demande, fil) {
    const r = regl();
    if (!r.actif || !fil) return null;
    const depuis = new Date(maintenant() - Math.min(Number(r.validite_h) || VALIDITE_MAX_H, VALIDITE_MAX_H) * 3600e3).toISOString();
    const l = raw.prepare(`SELECT * FROM accords_transmis WHERE fil_cible = ? AND message_cree_le >= ? ORDER BY id DESC LIMIT 20`).all(String(fil), depuis);
    let derniere = null;
    for (const t of l) {
      const saisie = raw.prepare(`SELECT * FROM saisies_proprio WHERE id = ?`).get(Number(t.saisie_id)) || null;
      const d = accordParMessageTransmis({ demande: { ...demande, fil }, transmis: { ...t, utilises: utilisesMessage(t.message_id) }, saisie, maintenant: maintenant(), reglages: r });
      if (d.ok) return { ok: true, transmis: t, raison: d.raison };
      derniere = d.raison;
    }
    return derniere ? { ok: false, raison: derniere } : null;
  }
  // Une fois par action : l'empreinte de l'action est ajoutée à la liste du message (mise à jour conditionnelle).
  function consommer(transmisId, empreinte, demandeId) {
    const t = raw.prepare(`SELECT utilises, message_id FROM accords_transmis WHERE id = ?`).get(Number(transmisId));
    if (!t) return false;
    const u = utilisesDe(t);
    if (utilisesMessage(t.message_id).some(x => x.empreinte === empreinte)) return false;
    const nv = JSON.stringify([...u, { empreinte, demande: demandeId, le: iso() }]);
    return raw.prepare(`UPDATE accords_transmis SET utilises = ? WHERE id = ? AND utilises = ?`).run(nv, Number(transmisId), t.utilises).changes > 0;
  }
  return { noterSaisie, noterTransmis, chercher, consommer, reglages: regl };
}
