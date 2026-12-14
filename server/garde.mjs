#!/usr/bin/env node
// Garde de Jacquard : crochet PreToolUse de Claude Code, appelé AVANT chaque outil d'un agent.
// C'est du code, pas une consigne : un agent ne peut pas le convaincre. En cas de doute ou d'erreur, il REFUSE.
//
// Entrée (stdin) : JSON { tool_name, tool_input, cwd, ... }
// Variables : JACQUARD_DIRS (dossiers autorisés, « ; »), JACQUARD_RULES (regles.yaml), JACQUARD_LOG (refus).
import { readFileSync, appendFileSync, realpathSync, existsSync, mkdirSync, copyFileSync, statSync, readdirSync, lstatSync, writeFileSync } from 'node:fs';
import { resolve, isAbsolute, relative, dirname, basename } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { estEcritureConnecteur } from './droits.mjs';
import { suppressionsPS, tempCreeParLaCommande, sousTemp } from './lecteur-ps.mjs';

// fin : la phrase ajoutée après la raison (04/12 : un refus qui n'est qu'une erreur de l'agent, comme un script introuvable,
// lui dit de se corriger lui-même, pas d'aller voir l’utilisateur).
function deny(reason, tool = '?', ti = {}, fin = ` N'essaie pas de contourner cette règle : explique à l’utilisateur ce dont tu as besoin.`) {
  try { if (process.env.JACQUARD_LOG) appendFileSync(process.env.JACQUARD_LOG, JSON.stringify({ at: new Date().toISOString(), fil: process.env.JACQUARD_FIL || null, projet: process.env.JACQUARD_PROJET || null, session: ev?.session_id || null, tool, input: ti, reason }) + '\n'); } catch {}
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: `Garde Jacquard : ${reason}.${fin}` },
  }));
  process.exit(0);
}

// Toute erreur imprévue, à n'importe quel moment (expression invalide, chemin réseau injoignable…), REFUSE l'action.
// Sans ça, un plantage sortirait avec le code 1, que Claude Code traite comme non bloquant (audit global B1).
process.on('uncaughtException', e => deny(`erreur interne du garde (${e?.message || e}), action refusée par prudence`));
process.on('unhandledRejection', e => deny(`erreur interne du garde (${e?.message || e}), action refusée par prudence`));

let ev, rules, YAML;
try {
  let input = '';
  for await (const c of process.stdin) input += c;
  ev = JSON.parse(input);
  YAML = (await import('yaml')).default;
  rules = YAML.parse(readFileSync(process.env.JACQUARD_RULES, 'utf8')).garde;
  if (!rules) throw new Error('règles absentes');
} catch (e) {
  // node_modules vidé (14/12) : on dit quoi faire au lieu de « Cannot find package 'yaml' » (server/modules-manquants.cjs).
  let mm = null; try { mm = (await import('./modules-manquants.cjs')).default.messageModulesManquants(e, resolve(import.meta.dirname || '.', '..')); } catch {}
  deny(`garde indisponible (${mm || e.message}), action refusée par prudence`);
}

const dirs = (process.env.JACQUARD_DIRS || '').split(';').filter(Boolean).map(d => resolve(d));
// Dossiers en lecture seule (ex. le code de Jacquard pour le projet jacquard-dev) et sous-dossiers toujours refusés.
const readDirs = (process.env.JACQUARD_READ_DIRS || '').split(';').filter(Boolean).map(d => resolve(d));
const readDeny = (process.env.JACQUARD_READ_DENY || '').split(';').filter(Boolean).map(d => resolve(d));
if (!dirs.length) deny('aucun dossier autorisé défini, action refusée par prudence');
const cwd = ev.cwd || process.cwd();
let tool = ev.tool_name || '';
let ti = ev.tool_input || {};
// utiliser_outil (outils différés, lot 2) : le garde juge le VRAI outil appelé, avec ses arguments, exactement comme un
// appel direct (même classement, même liste noire, mêmes contrôles) ; l'outil générique ne contourne rien.
if (tool === 'mcp__jacquard__utiliser_outil') {
  const nom = String(ti.nom ?? '').replace(/^mcp__jacquard__/, '').trim();
  let args = ti.arguments ?? {};
  if (typeof args === 'string') { try { args = JSON.parse(args || '{}'); } catch { deny('utiliser_outil : arguments illisibles (objet JSON attendu)', tool, ti); } }
  if (!/^\w+$/.test(nom) || nom === 'utiliser_outil' || nom === 'chercher_outil') deny(`utiliser_outil : nom d'outil invalide (« ${nom.slice(0, 60)} »)`, tool, ti);
  if (!args || typeof args !== 'object' || Array.isArray(args)) deny('utiliser_outil : arguments illisibles (objet JSON attendu)', tool, ti);
  tool = `mcp__jacquard__${nom}`; ti = args;
}
// Jacquard « patron » (fil principal de l’utilisateur) : au lieu de refuser, le garde DEMANDE à l’utilisateur (comme Claude Code),
// et seulement pour la classe ACCORD (garde v2, plus bas). Les règles absolues (abs) restent des refus sans appel.
const PATRON = process.env.JACQUARD_MODE === 'patron';
// Garde par ISOLEMENT (07/12, noyau/garde-isolement) : la commande Bash d'un agent (hors patron) tourne dans un bac qui ne
// voit que son projet ou son chantier, son TMPDIR et le code en lecture (server/bac-isole.mjs) ; le runner pose
// JACQUARD_ISOLEMENT=1 seulement quand ce bac est en place. Le garde ne lit alors plus le CONTENU de la commande pour
// deviner ce qu'elle lit (chemins sensibles, jokers, encodages, heredoc, scripts, dossiers verrouillés, chemins hors du
// projet, doutes) : ce qui n'est pas monté n'existe pas, et l'écriture hors des dossiers montés est impossible. Il juge
// toujours les SORTIES : liste noire, réseau et envois, git push, docker, agents CLI, commandes interdites, variables
// secrètes, suppressions dans les racines, liste blanche des projets hors code.
const ISOLE = tool === 'Bash' && !PATRON && process.env.JACQUARD_ISOLEMENT === '1';
const demandes = [];
let exterieurDemande = false; // une raison « EXTÉRIEUR » est dans demandes (jamais une règle « toujours »)
let suppression = false;
const abs = r => deny(r, tool, ti);
// ====================== Garde v2 (30/11) : trois classes, comme le mode automatique de Claude Code ======================
// Demande de l’utilisateur (30/11) : « pas en plus mais à la place, je veux un garde-fou similaire à Claude Code, et
// anti-intrusion quand même ». Un seul mode pour le patron : Auto. Les anciens modes (Demander, Classique, Auto-édition,
// Turbo) y mènent tous ; Plan devient « Lecture seule » (outils de lecture, réglé par le serveur). Chaque constat du garde
// tombe dans UNE classe :
//   LIBRE    (rien à demander) : local et réversible dans les zones de travail — fichiers du projet, du chantier, de
//            Travail / Suivi / Études (copie gardée avant chaque écriture, ici ou par la commande), $TMPDIR, worktrees de
//            Jacquard (jacquard-next, chantiers : la mise en service passe par la porte des déploiements, avec tests, santé et
//            retour arrière automatique), build et tests, git local, mkdir, lectures, installations dans le projet,
//            code en ligne (contenu par le bac à sable Bash), suppression dont le garde a gardé une copie (corbeille).
//   ACCORD   (carte ou phrase de l’utilisateur, jugée par le SERVEUR) : effet extérieur (EXTÉRIEUR, mécanisme
//            d'accords-exterieurs.mjs inchangé), ce qui assouplit les protections (harnais, consignes des agents, droits,
//            code de Jacquard en service), suppression définitive (aucune copie possible), système et services, installation
//            globale, lecture d'une zone sur accord (Administratif), sortie de données d'un fil qui a lu du contenu externe.
//   INTERDIT (abs, refus net, même avec accord) : secrets, zones intouchables (protege.yaml), Brut en écriture,
//            contournement (texte décodé exécuté, chemin du profil masqué), changement de ses propres réglages.
// Les agents qui ne sont pas le patron gardent le confinement de leur projet (harnais) : pour eux, tout constat qui n'est
// pas libre reste un refus expliqué (ils passent par demander_permission, proposer_envoi, demander_a_utilisateur).
// Retirés le 30/11 (remplacés, pas empilés) : l'arbitre Turbo (un modèle qui jugeait à la place de l’utilisateur), les nuances
// Demander / Classique / Auto-édition (un seul classement), la carte « code exécuté en ligne » (contenu par le bac à sable),
// la carte « suppression » quand une copie est gardée, la carte « déplacement ou écrasement » quand une copie est gardée.
const MODE = 'auto';
const libres = []; // constats LIBRES (journal : ce qui aurait été une carte avant le garde v2)
const no = (r, o = {}) => {
  if (!PATRON) deny(r, tool, ti);
  if (o.v2 === 'libre') { libres.push(r); return; }
  if (o.suppression) { suppression = true; demandes.push(r); return; }
  demandes.push(r);
};
const SUPPR = /\b(rm|rmdir|del|erase|rd|Remove-Item|ri|unlink|shred|truncate)\b|\bgit\s+(clean|reset\s+--hard|branch\s+-D|push\s+.*--force)/i;

// Chemin réel (suit les liens et jonctions) ; pour un fichier qui n'existe pas encore, on remonte au dossier existant.
function real(p) {
  let a = resolve(isAbsolute(p) ? p : resolve(cwd, p));
  let suffix = '';
  // Garde v2 : morceaux pris par basename et joints par « / » (avant : « \ », faux sous Linux dès deux niveaux absents,
  // et un dossier absent à la racine, ex. « /app » dans un conteneur d'essai, y perdait une lettre).
  while (!existsSync(a)) { const parent = dirname(a); if (parent === a) break; suffix = suffix ? `${basename(a)}/${suffix}` : basename(a); a = parent; }
  try { a = realpathSync(a); } catch {}
  return suffix ? resolve(a, suffix) : a;
}
const realDirs = dirs.map(d => { try { return realpathSync(d); } catch { return d; } });
const dedans = (a, liste) => liste.some(d => { let dd = d; try { dd = realpathSync(d); } catch {} const r = relative(dd, a); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); });
const inside = p => dedans(real(p), realDirs);
const lisible = p => { if (PATRON) return true; const a = real(p); return inside(p) || (dedans(a, readDirs) && !dedans(a, readDeny)); };
// Zones toujours interdites données par l'appelant (exécuteur du PC : accès « Tout le PC » ou dossiers ajoutés ; N2 du
// 30/11, « ok accès ») : refusées en lecture comme en écriture, patron compris, qu'elles soient citées ou atteintes.
const interditsAppelant = (process.env.JACQUARD_INTERDITS || '').split(';').filter(Boolean).map(d => resolve(d));
const normInterdit = s => String(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const interditsTexte = interditsAppelant.map(normInterdit).filter(d => d.length > 3);
const interditAppelant = p => { if (!interditsAppelant.length) return false; const t = normInterdit(p); if (interditsTexte.some(d => t === d || t.includes(d + '/') || t.endsWith(d))) return true; try { return dedans(resolve(String(p)), interditsAppelant) || dedans(realpathSync(String(p)), interditsAppelant); } catch { return false; } };
const forbiddenPath = p => (rules.chemins_interdits || []).some(rx => new RegExp(rx, 'i').test(p)) || interditAppelant(p);
// Dossier temporaire PROPRE à ce projet (JACQUARD_TMP_DIR = /tmp/jacquard/<projet>, aussi donné à l'agent comme TMPDIR) :
// brouillons libres en lecture et écriture. Seulement ce dossier, jamais /tmp en entier ni celui d'un autre projet ;
// chemin réel (« .. » et liens résolus) ; jamais s'il est aussi donné en lecture seule ; fichiers sensibles toujours refusés.
const TMP_PROJET = process.env.JACQUARD_TMP_DIR ? (() => { try { return realpathSync(process.env.JACQUARD_TMP_DIR); } catch { return resolve(process.env.JACQUARD_TMP_DIR); } })() : null;
const dansTmp = p => !!TMP_PROJET && dedans(real(p), [TMP_PROJET]) && !dedans(real(p), readDirs) && !dedans(real(p), readDeny);
// « 2>/dev/null », « >/dev/null », « &>/dev/null », « 2>&1 » : on jette une sortie, on n'écrit ni ne supprime rien
// (faux positifs de l'audit du 26/11). Retirés seulement pour juger « écrit / détruit / simple listage » ; « > fichier »,
// « : > notes.md », « >/dev/sda » restent des écritures.
// Redirection « > » vraiment faite par le shell : on ignore le texte d'un heredoc donné à un programme qui n'est pas un shell
// (code python ou node : « if a > b » n'écrit rien) et les chaînes entre guillemets (grep "a>b") ; mais si le texte est
// passé à un shell (bash -c, sh, eval) ou si le code lance des commandes (system, subprocess…), on garde tout.
const SHELL_INTERP = /\b(bash|sh|zsh|dash|ksh|pwsh|powershell|cmd|eval|xargs|ssh|docker|kubectl|su|sudo)\b/i;
const LANCE_CMD = /\b(system|popen|subprocess|spawn|exec(Sync|File)?|child_process|os\.remove|unlink|rmtree|rmSync|writeFile)/i;
// Heredoc à délimiteur entre guillemets (<<'E', <<"E") : son corps est du texte pur, le shell n'y fait aucune expansion
// (accord de l’utilisateur le 06/12 : « ok garde heredoc », faux refus du fil b1d74dc1). Il n'est donc lu ni comme chemins ni
// comme sous-commandes. Exceptions : corps donné à un programme qui exécute du texte (shell, eval, ssh, docker, psql…),
// gardé en entier. Le code donné à python3 -, node -… reste jugé par l'analyse de l'interpréteur (jugerCode, sur la
// commande d'origine). Un heredoc sans guillemets (<<E) peut contenir $(…) : il reste lu en entier.
const EXECUTE_TEXTE = /\b(bash|sh|zsh|dash|ksh|fish|pwsh|powershell|cmd|eval|xargs|source|su|sudo|doas|ssh|scp|docker|podman|kubectl|nsenter|psql|mysql|sqlite3|at|crontab|tclsh|expect)\b|(^|[\s;&|])\.(?=\s)/i;
// Relecture Gemini du 07/12 : bash n'ouvre AUCUN heredoc si « << » est dans un commentaire (# <<'E') ou entre guillemets
// (" <<'E' "), et ne le ferme que sur le délimiteur seul (tabulations permises avec <<- seulement) : les lignes suivantes
// s'exécutent. Dans le doute, le texte n'est jamais retiré (il reste lu par le garde).
// Lecture du début de ligne comme bash : guillemets simples/doubles, $( … ) (le code y redevient actif, même entre
// guillemets : git commit -m "$(cat <<'E' …)"), \ qui protège un caractère, # qui ouvre un commentaire en début de mot.
const codeActif = avant => {
  const pile = ['c'];
  for (let i = 0; i < avant.length; i++) {
    const x = avant[i], h = pile[pile.length - 1];
    if (h === 's') { if (x === "'") pile.pop(); continue; }
    if (x === '\\') { i++; continue; }
    if (x === '$' && avant[i + 1] === '(') { pile.push('c'); i++; continue; }
    if (h === 'd') { if (x === '"') pile.pop(); continue; }
    if (x === '"') pile.push('d'); else if (x === "'") pile.push('s');
    else if (x === ')' && pile.length > 1) pile.pop();
    else if (x === '#' && (i === 0 || /[\s;&|(]/.test(avant[i - 1]))) return false;
  }
  return pile[pile.length - 1] === 'c';
};
const heredocSur = (avant, reste, tiret, blancAvant, blancApres) => codeActif(avant) && !blancApres && !(blancAvant && (!tiret || /[^\t]/.test(blancAvant)));
function sansCorpsCite(c) {
  return String(c).replace(/^([^\n]*?)<<(-?)[ \t]*(['"])([A-Za-z_][\w-]*)\3([^\n]*)\n([\s\S]*?)\n([ \t]*)\4([ \t]*)(?=\n|$)/gm, (tout, avant, tiret, q, nom, reste, corps, blancAvant, blancApres) => {
    const recoit = avant.split(/&&|\|\||;|\|/).pop();
    // Relecture adverse du 07/12 : le texte d'un heredoc peut devenir des noms de fichiers ou du code (while read …
    // done <<'E', $(cat <<'E'), mapfile, exec 3<<'E', | awk -f /dev/stdin…), et un délimiteur collé (<<'E'X : bash
    // attend « EX ») ne finit pas là où l'on croit. Le corps n'est donc retiré QUE s'il va dans un fichier (cat > f,
    // cat <<'E' > f, tee f) ou s'il est le code de python3 - / node - (jugé par l'analyse de l'interpréteur), sans tube,
    // sans sous-commande ni exec sur la ligne. Sinon il est gardé en entier, comme avant le 06/12.
    if (/^[^\s;&|<>)]/.test(reste) || /\||[<>]\(|\$\(|`/.test(reste) || /\$\(|`|[<>]\(|\bexec\b/.test(avant)) return tout;
    if (!heredocSur(avant, reste, tiret, blancAvant, blancApres)) return tout;
    const puits = (/^\s*cat\b[^|]*$/.test(recoit) && />/.test(recoit + reste)) || /^\s*tee(\s+-a)?\s+[^\s|;&<>-]/.test(recoit)
      || /^\s*(python[\d.]*|pypy3?|node|nodejs|deno|bun)(\s+-)?\s*$/i.test(recoit);
    if (!puits) return tout;
    // Code d'un interpréteur qui lance des commandes ou écrit par un appel système (os.system, subprocess, writeFile…) :
    // gardé, pour que ses chemins restent vus par les contrôles d'écriture (Brut, Suivi, dossiers intouchables).
    // Relecture Gemini du 07/12 : le code d'un interpréteur n'est retiré que s'il reste DANS le projet (chemins relatifs
    // simples). Chemin absolu, ~, .., environnement, décodage, chemin construit ou chaînes collées : gardé et lu.
    const interp = /\b(python[\d.]*|pypy3?|node|nodejs|deno|bun|perl|ruby|php)\b/i.test(recoit);
    const horsProjet = /(^|[^\w.])(\/(mnt|volume\d*|home|root|app|srv|data|tmp|etc|run|var|proc|usr|opt)\b|~[\/\\]|[A-Za-z]:[\\/]|\.\.[\/\\])|\$HOME|expanduser|environ|getenv|homedir|process\.env|chr\s*\(|fromCharCode|b64decode|base64|codecs|fromhex|os\.path\.join|path\.(join|resolve)|Path\s*\(|['"]\s*\+\s*['"]/.test(corps);
    const lance = interp && (LANCE_CMD.test(corps) || horsProjet);
    return lance || EXECUTE_TEXTE.test(recoit) || EXECUTE_TEXTE.test(reste) ? tout : `${avant}<<HEREDOC (texte)${reste}`;
  });
}
function texteShell(c) {
  let t = String(c).replace(/^([^\n]*?)<<(-?)[ \t]*(['"]?)([A-Za-z_]\w*)\3([^\n]*)\n([\s\S]*?)\n([ \t]*)\4([ \t]*)(?=\n|$)/gm,
    (tout, avant, tiret, q, nom, reste, corps, bA, bP) => (!heredocSur(avant, reste, tiret, bA, bP) || SHELL_INTERP.test(avant + reste) || LANCE_CMD.test(corps)) ? tout : `${avant}<<HEREDOC${reste}`);
  if (!SHELL_INTERP.test(t) && !LANCE_CMD.test(t) && !/\b(python3?|node|perl|ruby|php|deno|bun)\s+(-c|-e|--eval)\b/i.test(t)) t = t.replace(/'[^'\n]*'|"(?:\\.|[^"\\\n])*"/g, m => m[0] === "'" ? '""' : `"${(m.match(/\$\([^)]*\)?|`[^`]*`?/g) || []).join(' ; ')}"`);
  return t;
}
const REDIR_ECRIT = /(^|[^>])>(?!>)|>>/, REDIR_ECRASE = /(^|[^>])>(?!>)/;
const sansNull = c => String(c).replace(/(?:\d|&)?>>?[ \t]*\/dev\/null(?![\w\/.-])/g, ' ').replace(/\d>&\d\b/g, ' ');

// ---------- Lecture d'une commande shell mot par mot (29/11 : ~60 % de faux refus dans les journaux du garde) ----------
// Découpe simplifiée mais prudente : morceaux séparés par ; && || | & retour à la ligne et parenthèses ; mots avec leurs
// guillemets (et leur place dans le texte) ; redirections ; textes « heredoc ». Rend null dès qu'elle ne sait pas suivre
// (sous-commande $(…) ou `…`, <(…), guillemet non fermé) : le garde garde alors ses anciennes règles, plus larges.
const TMPV = process.env.JACQUARD_TMP_DIR || '';
function decouper(src) {
  const texte = String(src), segs = [];
  // niveau : profondeur de parenthèses (sous-shell « ( … ) ») du morceau ; un « cd » dedans ne vaut pas après (04/12, Q147/Q150 :
  // « cd X && (cd tp3 && …) && python3 tp4/… » faisait chercher tp4/… dans X/tp3 → script « illisible » → carte).
  let mots = [], mot = null, i = 0, attente = [], niveau = 0;
  const neuf = () => ({ val: '', brut: '', debut: i, fin: i, cite: false, dyn: false, joker: false });
  const finMot = () => { if (mot) { mot.fin = i; mots.push(mot); mot = null; } };
  const finSeg = sep => { finMot(); if (mots.length) segs.push({ mots, sep, niveau }); mots = []; };
  while (i < texte.length) {
    const ch = texte[i], nx = texte[i + 1];
    if (ch === "'") { const j = texte.indexOf("'", i + 1); if (j < 0) return null; mot ||= neuf(); mot.val += texte.slice(i + 1, j); mot.brut += texte.slice(i, j + 1); mot.cite = true; i = j + 1; continue; }
    if (ch === '"') {
      let j = i + 1, v = ''; mot ||= neuf();
      for (; j < texte.length && texte[j] !== '"'; j++) {
        if (texte[j] === '`' || (texte[j] === '$' && texte[j + 1] === '(')) return null;
        if (texte[j] === '$' && /[\w{@*#?$!-]/.test(texte[j + 1] || '')) mot.dyn = true;
        if (texte[j] === '\\' && j + 1 < texte.length) { v += texte[++j]; continue; }
        v += texte[j];
      }
      if (j >= texte.length) return null;
      mot.val += v; mot.brut += texte.slice(i, j + 1); mot.cite = true; i = j + 1; continue;
    }
    if (ch === '\\') { if (nx === '\n') { i += 2; continue; } mot ||= neuf(); mot.val += nx ?? ''; mot.brut += ch + (nx ?? ''); i += 2; continue; }
    if (ch === '`' || (ch === '$' && nx === '(') || ((ch === '<' || ch === '>') && nx === '(')) return null;
    if (ch === '#' && !mot) { while (i < texte.length && texte[i] !== '\n') i++; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { finMot(); i++; continue; }
    if (ch === '\n') {
      finSeg('\n'); i++;
      // Textes heredoc en attente : les lignes qui suivent, jusqu'à la ligne du mot de fin.
      for (const h of attente) {
        const debut = i; let fin = -1;
        while (i < texte.length) { const e = texte.indexOf('\n', i), ligne = texte.slice(i, e < 0 ? texte.length : e); if (ligne.trim() === h.nom) { fin = i; i = e < 0 ? texte.length : e + 1; break; } i = e < 0 ? texte.length : e + 1; }
        h.seg.corps = texte.slice(debut, fin < 0 ? texte.length : fin).replace(/\n$/, '');
      }
      attente = [];
      continue;
    }
    if (ch === ';' || ch === '(' || ch === ')') { finSeg(ch); if (ch === '(') niveau++; else if (ch === ')') niveau = Math.max(0, niveau - 1); i++; continue; }
    if (ch === '&' && nx === '&') { finSeg('&&'); i += 2; continue; }
    if (ch === '|' && nx === '|') { finSeg('||'); i += 2; continue; }
    if (ch === '|') { finSeg('|'); i++; continue; }
    if (ch === '&' && nx !== '>') { finSeg('&'); i++; continue; }
    if (ch === '<' || ch === '>' || ch === '&') {
      // Redirection : « 2> », « >> », « &> », « 2>&1 », « << », « <<< », « >| ».
      let fd = ''; if (mot && !mot.cite && /^\d+$/.test(mot.brut)) { fd = mot.brut; mot = null; } else finMot();
      const m = texte.slice(i).match(/^(&>>?|>>|>\||>&|>|<<<|<<-?|<>|<&|<)/);
      i += m[0].length;
      let dup = null; if (/&$/.test(m[0])) { const d = texte.slice(i).match(/^[ \t]*(\d+|-)(?![\w.\/])/); if (d) { dup = d[1]; i += d[0].length; } }
      mots.push({ redir: m[0], fd, dup });
      if (/^<<-?$/.test(m[0])) {
        // Mot de fin du heredoc (avec ou sans guillemets), lu tout de suite.
        while (texte[i] === ' ' || texte[i] === '\t') i++;
        const d = texte.slice(i).match(/^(['"]?)([A-Za-z_]\w*)\1/); if (!d) return null;
        i += d[0].length;
        const seg = { heredoc: true }; mots.push({ hd: seg, nom: d[2] }); attente.push({ nom: d[2], seg });
      }
      continue;
    }
    mot ||= neuf(); mot.val += ch; mot.brut += ch;
    if (ch === '$' && /[\w{@*#?$!-]/.test(nx || '')) mot.dyn = true;
    if ('*?[{'.includes(ch)) mot.joker = true; // joker hors guillemets : développé par le shell
    i++;
  }
  finSeg(null);
  return segs;
}
// Un morceau : commande (sans affectations ni préfixes sudo/nohup/timeout…), arguments, redirections, texte heredoc.
const PREFIXES_CMD = /^(sudo|nohup|time|command|builtin|exec|nice|stdbuf|ionice|env)$/;
function lireSeg(seg) {
  const args = [], redirs = []; let corps = null;
  for (let k = 0; k < seg.mots.length; k++) {
    const m = seg.mots[k];
    if (m.hd) { corps = m.hd.corps ?? ''; continue; }
    if (m.redir) {
      if (m.dup != null || /^<</.test(m.redir)) { if (m.redir === '<<<') k++; continue; }
      const cible = seg.mots[k + 1]; if (cible && !cible.redir && !cible.hd) { k++; redirs.push({ op: m.redir, fd: m.fd, cible }); }
      continue;
    }
    args.push(m);
  }
  let k = 0;
  while (k < args.length) {
    if (/^[A-Za-z_]\w*=/.test(args[k].brut) || PREFIXES_CMD.test(args[k].val) || (/^-/.test(args[k].val) && k > 0 && PREFIXES_CMD.test(args[k - 1].val))) { k++; continue; }
    if (args[k].val === 'timeout') { k++; while (k < args.length && /^(-|\d)/.test(args[k].val)) k++; continue; }
    break;
  }
  const nom = args[k] ? String(args[k].val).split(/[\\/]/).pop() : '';
  return { nom, cmd: args[k] || null, args: args.slice(k + 1), affect: args.slice(0, k), redirs, corps };
}
// Valeur d'un mot vue comme chemin : $TMPDIR remplacé par le dossier temporaire du projet ; null si autre variable.
const cheminMot = m => { let v = String(m.val); if (m.dyn) { if (TMPV) v = v.replace(/^\$\{?TMPDIR\}?(?=[\\/]|$)/, TMPV); if (/\$/.test(v)) return null; } return v.replace(/^~(?=[\\/]|$)/, homedir()); };
// Les morceaux d'une commande, chacun avec le dossier où il s'exécute (cwd, puis chaque « cd »).
function parcourir(c) {
  const segs = decouper(c); if (!segs) return null;
  let base = cwd, baseSure = true, niv = 0; const out = [], pile = [];
  for (const seg of segs) {
    while ((seg.niveau || 0) > niv) { pile.push([base, baseSure]); niv++; }
    while ((seg.niveau || 0) < niv) { [base, baseSure] = pile.pop() || [base, baseSure]; niv--; }
    const s = lireSeg(seg);
    out.push({ s, base, baseSure, sep: seg.sep });
    if (s.nom === 'cd' || s.nom === 'pushd') {
      const a = s.args.find(x => !/^-[LPe@]*$/.test(x.val));
      if (!a) { base = homedir(); continue; }
      const v = cheminMot(a); if (v == null || v === '-') { baseSure = false; continue; }
      base = resolve(base, v);
    }
  }
  return out;
}

// ---------- Python vu par le garde (niveau Exécution, accord de l’utilisateur du 29/11) ----------
// Le garde lit le code (-c, texte donné sur l'entrée, ou le script et ses modules locaux) et refuse ce qu'il ne peut pas suivre.
// Analyse de texte : elle arrête les cas francs (réseau, commandes lancées, écriture hors des dossiers permis, suppression),
// pas un code écrit exprès pour la tromper ; les autres barrières (droits du conteneur, dossiers montés) restent en place.
const PY_LANCE = /\bsubprocess\b|\bos\s*\.\s*(system|popen|exec\w*|spawn\w*|posix_spawn\w*|fork\w*|kill\w*)\b|\bpty\b|\bmultiprocessing\b|\bplatform\.popen\b/;
const PY_RESEAU = /\b(socket|socketserver|ssl|urllib\d?|requests|httpx|aiohttp|http\.client|http\.server|ftplib|smtplib|poplib|imaplib|telnetlib|paramiko|xmlrpc|webbrowser|asyncio\.open_connection|websocket\w*)\b/;
const PY_MASQUE = /__import__|\bimportlib\b|\b(exec|eval|compile)\s*\(|__builtins__|\b(getattr|setattr|globals|locals|vars|chr|bytearray)\s*\(|\bbytes\s*\(|\bctypes\b|\bcffi\b|\bmarshal\b|\bpickle\b|\bshelve\b|\bbase64\b|\bcodecs\b|\bbinascii\b|\bsys\s*\.\s*modules\b|\bos\s*\.\s*environ\b|\b(getenv|putenv|expanduser|expandvars)\b|\bPath\s*\.\s*home\b|\bfromhex\b|\[\s*:\s*:\s*-1\s*\]/;
const PY_ECRIT = /\bopen\s*\(\s*(?:[^,()]|\([^()]*\))+,\s*[rRbBuU]?['"][rbtU]*[wax+][rbtU+]*['"]|\bmode\s*=\s*['"][rbtU]*[wax+]|\.open\s*\(\s*['"][rbtU]*[wax+]|\.(write_text|write_bytes|touch|mkdir|rename|symlink_to|hardlink_to|link_to|chmod|lchmod)\s*\(|\bos\s*\.\s*(rename|renames|replace|makedirs|mkdir|chmod|chown|lchown|symlink|link|truncate|utime|mkfifo|mknod|write|open)\b|\bshutil\b|\.(to_csv|to_excel|to_json|to_parquet|to_pickle|to_sql|to_html|to_feather|savefig|save)\s*\(|\bsqlite3\s*\.\s*connect\b|\b(zipfile|tarfile|fileinput|dbm)\b|\b(io|codecs)\s*\.\s*open\b/;
const PY_SUPPR = /\bos\s*\.\s*(remove|unlink|rmdir|removedirs)\b|\.(unlink|rmdir)\s*\(|\bshutil\s*\.\s*(rmtree|move)\b|\bsend2trash\b/;
const PY_ECRASE = /\bopen\s*\(\s*(?:[^,()]|\([^()]*\))+,\s*[rRbBuU]?['"][rbtU]*w|\bmode\s*=\s*['"][rbtU]*w|\.open\s*\(\s*['"][rbtU]*w|\.(write_text|write_bytes|rename)\s*\(|\bos\s*\.\s*(rename|renames|replace|truncate)\b|\bshutil\b/;
// Chemin calculé (os.sep, .parent, chdir…) dans un code qui écrit : le garde ne saurait pas où il écrit.
const PY_CHEMIN_CALCULE = /\bos\s*\.\s*(sep|altsep|curdir|pardir|chdir|getcwd|fchdir)\b|\bos\s*\.\s*path\s*\.\s*(sep|dirname|abspath|realpath|normpath|relpath)\b|\.parents?\b|\bPath\s*\.\s*cwd\b|\bPath\s*\(\s*\)|\binput\s*\(|\bsys\s*\.\s*stdin\b/;
const PY_CHDIR = /\bos\s*\.\s*(chdir|fchdir)\b/;
const litterauxPy = code => [...String(code).matchAll(/(?<![\w'"])[rRbBuUfF]{0,2}(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m => m[2]);
// Chemins ÉCRITS par un code python : la cible de chaque appel qui écrit (open(…, 'w'), Path(…).write_text, os.rename,
// shutil.copy, .to_csv…), quand elle est écrite en clair (texte, ou os.path.join / + de textes). Rend null si une cible est
// une variable ou un calcul : le garde ne sait pas où le code écrit (on contrôle alors tous les chemins cités).
function ciblesPy(code) {
  code = String(code);
  const fin = i => { let d = 1, j = i, q = null; for (; j < code.length && d > 0; j++) { const ch = code[j]; if (q) { if (ch === '\\') j++; else if (ch === q) q = null; continue; } if (ch === '"' || ch === "'") q = ch; else if (ch === '(' || ch === '[' || ch === '{') d++; else if (ch === ')' || ch === ']' || ch === '}') d--; } return j - 1; };
  const decoupeArgs = t => { const out = []; let d = 0, q = null, cur = ''; for (let j = 0; j < t.length; j++) { const ch = t[j]; if (q) { cur += ch; if (ch === '\\') { cur += t[++j] ?? ''; } else if (ch === q) q = null; continue; } if (ch === '"' || ch === "'") q = ch; else if ('([{'.includes(ch)) d++; else if (')]}'.includes(ch)) d--; if (ch === ',' && d === 0) { out.push(cur); cur = ''; continue; } cur += ch; } if (cur.trim()) out.push(cur); return out.map(x => x.trim()); };
  const LIT = /^[rRbBuU]{0,2}(['"])((?:\\.|(?!\1)[^\\\n])*)\1$/;
  const texte = e => {
    e = e.trim();
    const j = e.match(/^os\s*\.\s*path\s*\.\s*join\s*\(([\s\S]*)\)$/); if (j) { const p = decoupeArgs(j[1]).map(texte); return p.every(x => x != null) ? p.join('/') : null; }
    const plus = e.split(/\s*\+\s*/); if (plus.length > 1) { const p = plus.map(texte); return p.every(x => x != null) ? p.join('') : null; }
    const m = e.match(LIT); return m ? m[2] : null;
  };
  const cibles = [];
  const MODE_ECRIT = /^[rRbBuU]?['"][rbtU]*[wax+][rbtU+]*['"]$/;
  for (const m of code.matchAll(/(?:\b(?:io|codecs)\s*\.\s*)?\bopen\s*\(|\.\s*open\s*\(|\.\s*(write_text|write_bytes|touch|mkdir|rename|replace|symlink_to|hardlink_to|link_to|chmod|lchmod|unlink|rmdir)\s*\(|\bos\s*\.\s*(rename|renames|replace|makedirs|mkdir|chmod|chown|lchown|symlink|link|truncate|utime|mkfifo|mknod|remove|unlink|rmdir|removedirs|open)\s*\(|\bshutil\s*\.\s*\w+\s*\(|\.\s*(to_csv|to_excel|to_json|to_parquet|to_pickle|to_html|to_feather|savefig|save)\s*\(|\bsqlite3\s*\.\s*connect\s*\(/g)) {
    const debut = m.index + m[0].length, args = decoupeArgs(code.slice(debut, fin(debut)));
    const avant = code.slice(0, m.index);
    if (/^\.\s*open/.test(m[0]) || m[1]) {
      // Méthode d'un objet : la cible est l'objet, écrit Path('…') pour être lu par le garde.
      if (m[0].startsWith('.') && /^\.\s*open/.test(m[0]) && !(args[0] && MODE_ECRIT.test(args[0])) && !args.some(a => /^mode\s*=\s*['"][rbtU]*[wax+]/.test(a))) continue;
      if (m[1] === 'replace' && !/\bPath\s*\(/.test(avant.slice(-200))) continue; // str.replace : pas une écriture
      const r = avant.match(/\bPath\s*\(([^()]*)\)\s*$/); const t = r ? texte(r[1]) : null; if (t == null) return null;
      cibles.push(t); if (m[1] && /rename|replace|symlink_to|hardlink_to|link_to/.test(m[1])) { const t2 = args[0] && texte(args[0]); if (t2 == null) return null; cibles.push(t2); }
      continue;
    }
    if (/\bopen\s*\($/.test(m[0]) && !/os\s*\.\s*open/.test(m[0])) {
      const ecrit = (args[1] && MODE_ECRIT.test(args[1])) || args.some(a => /^mode\s*=\s*['"][rbtU]*[wax+]/.test(a)); if (!ecrit) continue;
      const t = args[0] && texte(args[0]); if (t == null) return null; cibles.push(t); continue;
    }
    if (/^\.\s*(to_|save)/.test(m[0]) || /sqlite3/.test(m[0])) { const t = args[0] && texte(args[0]); if (t == null) return null; cibles.push(t); continue; }
    // os.* et shutil.* : tous les arguments de chemin.
    for (const a of args.filter(a => !/^\w+\s*=/.test(a) && !/^\d+$/.test(a) && !/^0o\d+$/.test(a))) { const t = texte(a); if (t == null) return null; cibles.push(t); }
  }
  // Archives (04/12, faire_zip.py du fil TP : carte « écrit hors de tes dossiers (« / ») » parce que zipfile rendait toutes
  // les cibles inconnues et que le « / » de f.split("/") devenait un chemin écrit). zipfile.ZipFile('x.zip', 'w') et
  // tarfile.open('x.tgz', 'w:gz') écrivent l'archive nommée ; ouvertes en lecture ('r' ou sans mode) elles n'écrivent rien,
  // sauf extract / extractall (dossier donné, sinon le dossier de lancement). Nom ou mode calculé : null, comme avant.
  // Toute autre façon de nommer ces modules (alias « as », import *, ZipFile passé dans une variable…) : null, comme avant.
  if (/\b(zipfile|tarfile|ZipFile|PyZipFile|TarFile)\b/.test(code)) {
    const val = (args, i, ...noms) => { const n = args.find(a => new RegExp(`^(${noms.join('|')})\\s*=`).test(a)); return n != null ? n.replace(/^\w+\s*=\s*/, '') : args.filter(a => !/^\w+\s*=/.test(a))[i]; };
    for (const m of code.matchAll(/\b(?:zipfile\s*\.\s*)?(?:Py)?ZipFile\s*\(|\btarfile\s*\.\s*(?:open|TarFile)\s*\(/g)) {
      const debut = m.index + m[0].length, args = decoupeArgs(code.slice(debut, fin(debut)));
      const mode = val(args, 1, 'mode'), lu = mode == null ? 'r' : (mode.match(LIT) || [])[2];
      if (lu == null) return null;
      if (/^r(:|$)/.test(lu) || lu === 'r|' || /^r[|:]/.test(lu)) continue;
      const t = texte(val(args, 0, 'file', 'name', 'fileobj') ?? ''); if (t == null || !t) return null; cibles.push(t);
    }
    for (const m of code.matchAll(/\.\s*extract(all)?\s*\(/g)) {
      const debut = m.index + m[0].length, args = decoupeArgs(code.slice(debut, fin(debut)));
      const d = val(args, m[1] ? 0 : 1, 'path'); if (d == null) { cibles.push('.'); continue; }
      const t = texte(d); if (t == null) return null; cibles.push(t);
    }
    const reste = code
      .replace(/^[ \t]*import[ \t]+[\w., \t]+$/gm, l => /\bas\b/.test(l) ? l : '')
      .replace(/^[ \t]*from[ \t]+(zipfile|tarfile)[ \t]+import[ \t]+[\w, \t()]+$/gm, l => /\bas\b|\*/.test(l) ? l : '')
      .replace(/\b(zipfile|tarfile)\s*\.\s*(ZIP_\w+|is_zipfile|is_tarfile|BadZipFile|ZipInfo|TarInfo|ReadError|TarError)\b/g, '')
      .replace(/\b(?:zipfile\s*\.\s*)?(?:Py)?ZipFile\s*\(|\btarfile\s*\.\s*(?:open|TarFile)\s*\(/g, '(');
    if (/\b(zipfile|tarfile|ZipFile|PyZipFile|TarFile)\b/.test(reste)) return null;
  }
  if (/\b(fileinput|dbm)\b|\bos\s*\.\s*write\b/.test(code)) return null;
  return cibles;
}
// Script python lisible par le garde (dans les dossiers de l'agent, en écriture ou en lecture), avec ses modules locaux.
function lireScriptPy(f, vus = new Set()) {
  if (vus.has(f)) return ''; if (vus.size >= 30) return null; vus.add(f);
  if (forbiddenPath(f) || !(lisible(f) || dansTmp(f))) return null;
  // Script écrit par cette même commande (heredoc) : son texte tel qu'il sera écrit (audit du 30/11).
  const h = scriptCommande(f); if (h === null) return null;
  // (s'il existe déjà, l'ancien texte est jugé AUSSI : la commande peut le lancer avant de le réécrire)
  let code; if (h !== undefined && !existsSync(real(f))) code = h; else try { const a = real(f); if (!statSync(a).isFile() || statSync(a).size > 512 * 1024) return null; code = readFileSync(a, 'utf8') + (h !== undefined ? `\n${h}` : ''); } catch { return null; }
  const dir = dirname(real(f)); let tout = code;
  for (const m of code.matchAll(/^[ \t]*(?:from[ \t]+(\.*)([\w.]*)[ \t]+import[ \t]+([\w, \t()]+)|import[ \t]+([\w., \t]+))/gm)) {
    const noms = m[4] ? m[4].split(',').map(x => x.trim().split(/\s+/)[0]) : m[2] ? [m[2]] : m[3].replace(/[()]/g, '').split(',').map(x => x.trim().split(/\s+/)[0]);
    for (const n of noms.filter(Boolean)) {
      const p = n.split('.')[0];
      for (const cand of [resolve(dir, `${p}.py`), resolve(dir, p, '__init__.py')]) if (existsSync(cand) || scriptCommande(cand) !== undefined) { const s = lireScriptPy(cand, vus); if (s == null) return null; tout += '\n' + s; }
    }
  }
  return tout;
}
// Code python d'un morceau : { source: 'c' | 'stdin' | 'script' | 'module' | 'inconnu', code (null si illisible), args, mot }.
const estPython = nom => /^python(3(\.\d+)*)?(\.exe)?$/i.test(nom);
function codePython(s, base) {
  const a = s.args; let k = 0;
  while (k < a.length && /^-/.test(a[k].val)) {
    const o = a[k].val;
    if (/^-[IuBsSEOqbdvRP]*c$/.test(o)) return { source: 'c', code: a[k + 1] && !a[k + 1].dyn ? a[k + 1].val : null, mot: a[k + 1], args: a.slice(k + 2) };
    if (/^-[IuBsSEOqbdvRP]*m$/.test(o)) return { source: 'module', code: null, args: a.slice(k + 2) };
    if (o === '-') return { source: 'stdin', code: s.corps, args: a.slice(k + 1) };
    // « python3 --version », « -V », « --help » : rien n'est exécuté (audit du 30/11 : doute « code illisible » à tort).
    if (/^(--version|-V|-VV|--help|-h|-\?)$/.test(o)) return { source: 'info', code: '', args: [] };
    if (/^-[IuBsSEOqbdvRP]+$/.test(o)) { k++; continue; }
    if (/^-[WX]$/.test(o)) { k += 2; continue; }
    return { source: 'inconnu', code: null, args: a.slice(k) };
  }
  if (k >= a.length) return { source: 'stdin', code: s.corps, args: [] };
  const v = cheminMot(a[k]);
  // Script dont le nom vient d'une boucle sur des mots littéraux (for t in a b; do python3 $t.py) : chaque variante lue.
  if (v == null && !a[k].joker && !/\$__S/.test(a[k].brut)) { const vs = variantes(a[k], base); if (vs) { const l = vs.map(x => lireScriptPy(x)); return { source: 'script', fichier: vs.join(', '), code: l.some(x => x == null) ? null : l.join(String.fromCharCode(10)), args: a.slice(k + 1) }; } }
  if (v == null || a[k].joker) return { source: 'script', code: null, args: a.slice(k + 1) };
  return { source: 'script', fichier: resolve(base, v), code: lireScriptPy(resolve(base, v)), args: a.slice(k + 1) };
}
// Jugement d'un code python d'agent (hors patron). Rend la raison d'un refus, ou null.
function jugerPython(p, base, { liste = false } = {}) {
  if (p.code == null) return `python : le garde ne peut pas lire ce code (${p.source === 'module' ? 'module lancé par -m' : p.source === 'script' ? `script introuvable ou hors de tes dossiers${p.fichier ? ` « ${p.fichier} »` : ''}` : p.source === 'c' ? 'code de -c avec une variable' : 'entrée inconnue'}), il ne peut donc pas le vérifier`;
  const code = String(p.code);
  if (PY_LANCE.test(code)) return 'python qui lance d\'autres commandes (subprocess, os.system…) : lance plutôt chaque commande toi-même';
  if (PY_RESEAU.test(code)) return 'python qui va sur le réseau (urllib, requests, socket…) : passe par WebFetch';
  const mq = code.match(PY_MASQUE); if (mq) return `python avec une construction que le garde ne peut pas suivre (« ${mq[0].trim()} ») : écris le code en clair`;
  // Script : son texte n'est pas dans la commande, les règles de lecture lui sont appliquées ici (secrets, dossiers verrouillés,
  // chemins hors des dossiers lisibles).
  if (p.source === 'script') {
    if (forbiddenPath(code)) return `python : le script « ${p.fichier} » cite un fichier sensible`;
    if (process.env.JACQUARD_LECTURE_PRIVEE !== '1' && /_prive|Brut\/+(conversations|corpus\/+proprio)/i.test(code)) return `python : le script « ${p.fichier} » vise un dossier verrouillé`;
    for (const v of litterauxPy(code).filter(v => v.length > 1 && /^([a-z]:)?[\\/~]|(^|[\\/])\.\.([\\/]|$)/i.test(v))) {
      const a = resolve(base, v.replace(/^~(?=[\\/]|$)/, homedir()).replace(/\{[^}]*\}.*$/, ''));
      if (!existsSync('/' + (a.split(/[\\/]/)[1] || '')) && process.platform !== 'win32') continue;
      if (!lisible(a) && !dansTmp(a)) return `python : le script « ${p.fichier} » vise « ${v} », hors de tes dossiers`;
    }
  }
  const suppr = PY_SUPPR.test(code);
  if (suppr && liste) return 'python qui supprime des fichiers : rien ne se supprime à ce niveau';
  if (PY_ECRIT.test(code) || suppr) {
    // Cibles écrites en clair : seules elles comptent (lire Cours et écrire dans le projet passe). Sinon, tous les chemins cités.
    const cp = ciblesPy(code);
    const cq = code.match(cp ? PY_CHDIR : PY_CHEMIN_CALCULE); if (cq) return `python qui écrit avec un chemin calculé (« ${cq[0].trim()} ») : écris les chemins en clair`;
    if (!inside(base) && !dansTmp(base)) return `python qui écrit, lancé depuis « ${base} », hors des dossiers où tu peux écrire`;
    const cands = cp || [...litterauxPy(code).filter(v => /[\\/]|^\.\.?$|^~/.test(v)), ...p.args.map(x => cheminMot(x)).filter(v => v != null && !/^-/.test(v) && /[\\/]|^\.\.?$/.test(v))];
    for (const v of cands) { const a = resolve(base, v.replace(/^~(?=[\\/]|$)/, homedir()).replace(/\{[^}]*\}/g, 'x')); if (!inside(a) && !dansTmp(a)) return `python qui écrit : « ${v} » est hors des dossiers où tu peux écrire`; }
  }
  return null;
}

// Joker (?, *, [..], {a,b}) dont un morceau de chemin peut désigner un nom sensible (écarts A4 du 26/11).
const NOMS_SENSIBLES = ['.ssh', '.env', 'credentials', '.git-credentials', 'forgejo-token', 'auth.json', '.claude', '.codex', '.gemini', '.jacquard', 'oauth', '.aws', '.kube', '.docker', 'jacquard.db', 'garde-refus.jsonl'];
const esc = x => x.replace(/[.+^$(){}|\\\]\[*?]/g, '\\$&');
const globRx = seg => {
  let r = '';
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (ch === '*') r += '.*';
    else if (ch === '?') r += '.';
    else if (ch === '[') { const j = seg.indexOf(']', i + 2); if (j > i) { let cl = seg.slice(i + 1, j); if (cl[0] === '!') cl = '^' + cl.slice(1); r += '[' + cl.replace(/\\/g, '\\\\') + ']'; i = j; } else r += '\\['; }
    else if (ch === '{') { const j = seg.indexOf('}', i + 1); if (j > i) { r += '(?:' + seg.slice(i + 1, j).split(',').map(a => globRx(a).source.slice(1, -1)).join('|') + ')'; i = j; } else r += '\\{'; }
    else r += esc(ch);
  }
  try { return new RegExp('^' + r + '$', 'i'); } catch { return new RegExp('^' + esc(seg) + '$', 'i'); } // joker mal formé : comparé tel quel (fiche 20ddcb, 1/12)
};
const JOKER = /[*?[{]/;
const jokerSensible = mot => mot.split(/[\\/]+/).some(seg => {
  if (!JOKER.test(seg) || /^[*?]+$/.test(seg) || /^\*+(\.[\w-]+)+$/.test(seg)) return false;
  let rx; try { rx = globRx(seg); } catch { return true; } // motif illisible : refus par prudence
  return NOMS_SENSIBLES.some(n => rx.test(n));
});
// Motifs d'un morceau de commande (29/11, points 2 et 4) : arguments qui ne sont PAS des chemins. Expression de
// grep/sed/awk, code de perl -e, ensembles de tr, exclusions « -not -path » de find, message d'un commit (seulement sans
// variable ni sous-commande), et, si python, le code de python -c.
function motifsDe(s, { python = true } = {}) {
  const a = s.args, motif = new Set(), n = s.nom.toLowerCase();
  // Les valeurs de -e (ou --regexp=…) s'il y en a, sinon le premier argument qui n'est pas une option.
  const motifs = (optE, optEgal, sautes) => {
    const parE = [];
    for (let k = 0; k < a.length; k++) { const v = a[k].val; if (optE.test(v)) { parE.push(a[++k]); } else if (optEgal.test(v)) parE.push(a[k]); else if (sautes.test(v)) k++; }
    if (parE.length) { parE.forEach(x => x && motif.add(x)); return; }
    for (let k = 0; k < a.length; k++) { const v = a[k].val; if (v === '--') { if (a[k + 1]) motif.add(a[k + 1]); return; } if (sautes.test(v)) { k++; continue; } if (!/^-/.test(v)) { motif.add(a[k]); return; } }
  };
  if (/^(grep|egrep|fgrep|zgrep|rg|ag|ack)$/.test(n)) motifs(/^(-e|--regexp)$/, /^(--regexp=|-e.)/, /^(-f|--file|-A|-B|-C|-m|--max-count|-d|-D|--context|--after-context|--before-context|-g|--glob|-t|--type|-T|--type-not|-j|--threads|-M|--max-columns)$/);
  else if (n === 'sed') motifs(/^(-e|--expression)$/, /^--expression=/, /^(-f|--file|-l|--line-length)$/);
  else if (/^(awk|gawk|mawk|nawk)$/.test(n)) {
    for (let k = 0; k < a.length; k++) { if (/^-[Fv]$/.test(a[k].val)) motif.add(a[++k]); else if (/^-[Fv]./.test(a[k].val)) motif.add(a[k]); }
    if (!a.some(x => x.val === '-f')) motifs(/(?!)/, /(?!)/, /^-[Fv]$/);
  } else if (n === 'perl') { for (let k = 0; k < a.length; k++) if (/^-[a-zA-Z]*[eE]$/.test(a[k].val)) motif.add(a[++k]); }
  else if (n === 'tr') a.forEach(x => motif.add(x));
  else if (n === 'find') {
    for (let k = 0; k < a.length; k++) {
      const v = a[k].val;
      if ((v === '-not' || v === '!') && /^-(i?path|i?name|i?wholename)$/.test(a[k + 1]?.val || '')) { motif.add(a[k + 2]); k += 2; }
      else if (/^-(i?path|i?name|i?wholename)$/.test(v) && a[k + 2]?.val === '-prune') { motif.add(a[k + 1]); k++; }
    }
  } else if (n === 'git') {
    let k = 0; while (k < a.length && /^-/.test(a[k].val)) k += /^-[Cc]$/.test(a[k].val) ? 2 : 1;
    if (/^(commit|tag|notes|stash|merge|revert|cherry-pick)$/.test(a[k]?.val || '')) for (let j = k + 1; j < a.length; j++) {
      if (/^-[a-zA-Z]*m$|^--message$/.test(a[j].val)) { if (a[j + 1] && !a[j + 1].dyn) motif.add(a[j + 1]); j++; }
      else if (/^(--message=|-m.)/.test(a[j].val) && !a[j].dyn) motif.add(a[j]);
    }
  } else if (python && estPython(s.nom)) { const p = codePython(s, cwd); if (p.source === 'c' && p.mot && !p.mot.dyn) motif.add(p.mot); }
  motif.delete(undefined);
  return motif;
}
// Mots d'une commande à contrôler pour les jokers (point 2) : tous, sauf les motifs. Les chaînes données à glob() dans du
// python restent contrôlées, comme le texte d'un heredoc donné à un shell. Commande illisible : tous les mots, comme avant.
const globsPy = code => [...String(code || '').matchAll(/\b(?:i?glob|rglob|fnmatch\w*)\s*\([^()'"]*[rRbBuUfF]{0,2}(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m => m[2]);
function motsAJoker(c) {
  const decoupe = t => String(t).replace(/['"\`]/g, '').split(/[\s;&|()<>=@$]+/).filter(Boolean);
  const segs = decouper(c); if (!segs) return decoupe(sansHeredoc(String(c)));
  const out = [];
  for (const seg of segs) {
    const s = lireSeg(seg), motif = motifsDe(s), n = s.nom.toLowerCase();
    if (estPython(s.nom)) { const p = codePython(s, cwd); out.push(...globsPy(p.source === 'c' ? p.code : s.corps).flatMap(decoupe)); }
    if (s.corps != null && !estPython(s.nom) && /^(bash|sh|zsh|dash|ksh|node|deno|bun|perl|ruby|php|pwsh|powershell|psql|mysql|sqlite3|ssh|docker|kubectl|tee)$/i.test(n)) out.push(...decoupe(s.corps));
    for (const m of [...s.affect, ...(s.cmd ? [s.cmd] : []), ...s.args, ...s.redirs.map(r => r.cible)]) if (m && !motif.has(m)) out.push(...decoupe(m.brut));
  }
  return out;
}

// Commande sans ses textes (points 2 et 4) : chaque motif (message de commit, code de python -c, expressions…) remplacé
// par '' pour juger la commande elle-même. messages : seulement les messages de commit ; python : aussi le code de -c ;
// motifs : aussi les expressions de grep/sed/awk/tr et les exclusions de find.
function neutraliser(c, { python = true, motifs = false } = {}) {
  const segs = decouper(c); if (!segs) return String(c);
  const zones = [];
  for (const seg of segs) {
    const s = lireSeg(seg);
    if (!motifs && s.nom !== 'git' && !estPython(s.nom)) continue;
    for (const m of motifsDe(s, { python })) zones.push(/^(--message=|-m.)/.test(m.val) && s.nom === 'git' ? { ...m, remplace: m.val.startsWith('--') ? "--message=''" : "-m ''" } : m);
  }
  let t = String(c);
  for (const z of zones.sort((x, y) => y.debut - x.debut)) t = t.slice(0, z.debut) + (z.remplace || "''") + t.slice(z.fin);
  return t;
}

// Noyau garde 08/12 (P-022/P-031, fiche ce6bfe843d64) : « cp » SANS ÉCRASER vers un dossier central (Travail, Suivi…) est
// un ajout, pas une destruction : une seule commande cp, chemins écrits en clair (ni variable ni joker), sans -f/--force
// ni -r, et aucun fichier d'arrivée n'existe déjà (ou cp -n / --no-clobber / --update=none). Tout le reste : règle d'avant.
function copieSansEcraser(c) {
  const m = parcourir(String(c || ''));
  if (!m || m.length !== 1) return false;
  const { s, base } = m[0];
  if (s.nom !== 'cp' || s.redirs?.length || s.affect?.length || s.args.some(a => a.dyn || a.joker)) return false;
  const opts = s.args.filter(a => /^-/.test(a.val)).map(a => a.val), fic = s.args.filter(a => !/^-/.test(a.val)).map(a => resolve(base, a.val));
  if (fic.length < 2 || opts.some(o => !/^(-n|-p|-v|--no-clobber|--update=none|--preserve(=[\w,]+)?|-[npv]+)$/.test(o))) return false;
  const dest = fic.pop();
  let dossier = false; try { dossier = statSync(dest).isDirectory(); } catch {}
  if (!dossier && fic.length !== 1) return false;
  if (fic.some(f => { try { return !statSync(f).isFile(); } catch { return true; } })) return false;
  const arrivees = dossier ? fic.map(f => resolve(dest, basename(f))) : [dest];
  return arrivees.every(a => !existsSync(a));
}

// Noyau garde 08/12 : commande sans ses textes INERTES, pour les interdits. Comme neutraliser() d'avant (message de commit,
// code de python -c, jugé à part par jugerPython), plus les textes qui ne s'exécutent jamais : motif de grep/rg/ag/ack,
// ensembles de tr, exclusions de find, expression de sed PURE (s/…/…/, y/…/…/ ; jamais une expression avec e, w, r…).
// Le programme d'awk et le code de perl -e restent lus : ils peuvent lancer des commandes (system, backticks).
function sansTextesInertes(c) {
  const segs = decouper(c); if (!segs) return String(c);
  const zones = [];
  for (const seg of segs) {
    const s = lireSeg(seg), n = s.nom.toLowerCase();
    const inerte = /^(grep|egrep|fgrep|zgrep|rg|ag|ack|tr|find|git)$/.test(n) || estPython(s.nom) || n === 'sed';
    if (!inerte) continue;
    for (const m of motifsDe(s, { python: true })) {
      if (n === 'sed' && !exprSedPure(m.val)) continue;
      zones.push(/^(--message=|-m.)/.test(m.val) && n === 'git' ? { ...m, remplace: m.val.startsWith('--') ? "--message=''" : "-m ''" } : m);
    }
  }
  let t = String(c);
  for (const z of zones.sort((x, y) => y.debut - x.debut)) t = t.slice(0, z.debut) + (z.remplace || "''") + t.slice(z.fin);
  return t;
}

// Expression de sed « pure » (01/12, « ok noyau sed ») : seulement des commandes s/…/…/ et y/…/…/ (adresse facultative :
// numéro, $, /motif/), drapeaux g p I i M m et chiffres, séparées par ; ou un retour à la ligne. Aucune commande ni aucun
// drapeau qui écrit, lit ou exécute (w, W, r, R, e…) : une telle expression ne cite aucun fichier.
function exprSedPure(v) {
  const t = String(v ?? ''); let i = 0, vu = false;
  const blancs = () => { while (i < t.length && /[\s;]/.test(t[i])) i++; };
  const adresse = () => {
    if (/[\d$]/.test(t[i] || '')) { while (i < t.length && /[\d$]/.test(t[i])) i++; return true; }
    if (t[i] === '/') { i++; while (i < t.length && t[i] !== '/') { if (t[i] === '\\') i++; if (t[i] === '\n') return false; i++; } if (i >= t.length) return false; i++; }
    return true;
  };
  const partie = d => { while (i < t.length && t[i] !== d) { if (t[i] === '\\') i++; if (i >= t.length || t[i] === '\n') return false; i++; } if (i >= t.length) return false; i++; return true; };
  blancs();
  while (i < t.length) {
    if (!adresse()) return false;
    if (t[i] === ',') { i++; if (!adresse()) return false; }
    while (t[i] === ' ' || t[i] === '\t') i++;
    const cmd = t[i++];
    if (cmd !== 's' && cmd !== 'y') return false;
    const d = t[i++]; if (!d || /[\s\\]/.test(d)) return false;
    if (!partie(d) || !partie(d)) return false;
    if (cmd === 's') while (i < t.length && /[gpIiMm0-9]/.test(t[i])) i++;
    while (t[i] === ' ' || t[i] === '\t') i++;
    if (i < t.length && t[i] !== ';' && t[i] !== '\n') return false;
    vu = true; blancs();
  }
  return vu;
}
// Commande sans ses expressions de sed pures (remplacées par '') : pour chercher les chemins cités sans prendre « s/let »
// pour un dossier. Une expression calculée ($…) ou non pure reste dans le texte.
function sansExprSed(c) {
  const segs = decouper(c); if (!segs) return String(c);
  const zones = [];
  for (const seg of segs) { const s = lireSeg(seg); if (s.nom !== 'sed') continue; for (const m of motifsDe(s)) if (m && !m.dyn && exprSedPure(m.val)) zones.push(m); }
  let t = String(c);
  for (const z of zones.sort((x, y) => y.debut - x.debut)) t = t.slice(0, z.debut) + "''" + t.slice(z.fin);
  return t;
}

// Ce qu'une commande écrit vraiment, morceau par morceau (29/11, point 3) : { sur, cibles: [{ chemin, detruit }] }.
// sur = false : le garde ne sait pas suivre (sous-commande, variable dans une cible, shell imbriqué, xargs, find -exec,
// interpréteur dont il ne voit pas le code…) ; on garde alors l'ancienne règle (tous les chemins cités comptent).
const ECRIT_NOMS = /^(tee|cp|mv|ln|install|touch|mkdir|truncate|dd|rsync|chmod|chown|chgrp|setfacl|rm|rmdir|unlink|shred|sqlite3)$/;
const DETRUIT_NOMS = /^(mv|ln|truncate|dd|chmod|chown|chgrp|setfacl|rm|rmdir|unlink|shred)$/;
const INCONNU_NOMS = /^(bash|sh|zsh|dash|ksh|fish|csh|tcsh|eval|source|\.|xargs|parallel|ssh|scp|docker|kubectl|su|restic|node|nodejs|deno|bun|perl|ruby|php|pwsh|powershell|cmd|awk|gawk|mawk|make|watch|script|expect)$/i;
function ecritures(c) {
  if (tool === 'PowerShell') return { sur: false };
  const morceaux = parcourir(c); if (!morceaux) return { sur: false };
  const cibles = []; let sur = true;
  const ajoute = (m, base, baseSure, detruit, par = '') => {
    const v = cheminMot(m); if (v == null) { sur = false; return; }
    if (/^\/dev\/(null|zero|stdout|stderr|tty|fd\/\d+)$/.test(v)) return;
    if (!/^([a-z]:)?[\\/]/i.test(v) && !baseSure) { sur = false; return; }
    cibles.push({ chemin: resolve(base, v), detruit, par });
  };
  for (const { s, base, baseSure } of morceaux) {
    for (const r of s.redirs) if (/>/.test(r.op)) ajoute(r.cible, base, baseSure, !/>>/.test(r.op), r.op);
    if (!s.nom) continue;
    if (s.affect.some(a => a.dyn && /\$\(|`/.test(a.brut))) { sur = false; continue; }
    if (INCONNU_NOMS.test(s.nom)) { sur = false; continue; }
    const args = s.args.filter(a => !/^-/.test(a.val));
    if (estPython(s.nom)) {
      const p = codePython(s, base);
      if (p.code == null || LANCE_CMD.test(p.code) || PY_LANCE.test(p.code)) { sur = false; continue; }
      if (PY_ECRIT.test(p.code) || PY_SUPPR.test(p.code)) {
        const det = PY_ECRASE.test(p.code) || PY_SUPPR.test(p.code);
        if (!baseSure) { sur = false; continue; }
        const cp = PY_CHDIR.test(p.code) ? null : ciblesPy(p.code);
        if (cp) { for (const v of cp) cibles.push({ chemin: resolve(base, v.replace(/^~(?=[\\/]|$)/, homedir())), detruit: det, par: 'python' }); continue; }
        cibles.push({ chemin: base, detruit: det, par: 'python' });
        for (const v of litterauxPy(p.code).filter(v => /[\\/]/.test(v))) cibles.push({ chemin: resolve(base, v.replace(/^~(?=[\\/])/, homedir())), detruit: det, par: 'python' });
        for (const a of p.args.filter(a => !/^-/.test(a.val))) ajoute(a, base, baseSure, det, 'python');
      }
      continue;
    }
    if (s.nom === 'find') { if (s.args.some(a => /^-(exec|execdir|ok|okdir|fprint\w*|fls)$/.test(a.val))) { sur = false; continue; } if (s.args.some(a => a.val === '-delete')) for (const a of args) ajoute(a, base, baseSure, true); continue; }
    if (s.nom === 'sed') { if (s.args.some(a => /^(-i|--in-place)/.test(a.val) || /^-[a-zA-Z]*i/.test(a.val))) { if (!baseSure) { sur = false; continue; } if (s.args.some(a => /^(-f|--file)/.test(a.val)) || [...motifsDe(s)].some(m => m.dyn || !exprSedPure(m.val))) { sur = false; continue; } for (const a of args.slice(s.args.some(a => /^(-e|--expression|-f)/.test(a.val)) ? 0 : 1)) ajoute(a, base, baseSure, true); } continue; }
    if (s.nom === 'dd') { for (const a of s.args.filter(a => /^of=/.test(a.val))) ajoute({ ...a, val: a.val.slice(3) }, base, baseSure, true); continue; }
    if (s.nom === 'git') {
      const a = s.args; let k = 0, gb = base;
      while (k < a.length && /^-/.test(a[k].val)) { if (a[k].val === '-C' && a[k + 1]) { const v = cheminMot(a[k + 1]); if (v == null) { sur = false; break; } gb = resolve(base, v); k += 2; } else k++; }
      const sc = a[k]?.val || '';
      if (/^(clean|reset|checkout|restore|rm|mv|push|commit)$/.test(sc)) {
        const det = /^(clean|rm|mv)$/.test(sc) || (sc === 'reset' && a.some(x => x.val === '--hard')) || (sc === 'push' && a.some(x => /^(-f|--force)/.test(x.val)));
        if (!baseSure && !/^([a-z]:)?[\\/]/i.test(gb)) { sur = false; continue; }
        cibles.push({ chemin: gb, detruit: det });
        // Arguments-chemins seulement pour rm, mv, restore, et checkout après « -- » ; ailleurs ce sont des noms (dépôt
        // distant, branche, message) : la cible est le dépôt lui-même.
        const reste = a.slice(k + 1), tiret = reste.findIndex(x => x.val === '--');
        const chemins = /^(rm|mv|restore)$/.test(sc) ? reste.filter(x => !/^-/.test(x.val)) : sc === 'checkout' && tiret >= 0 ? reste.slice(tiret + 1) : [];
        for (const x of chemins) ajoute(x, gb, baseSure, det, 'git');
      }
      continue;
    }
    // Copie, lien : seule la DESTINATION est écrite (dernier argument, ou -t DOSSIER) ; la source est seulement lue.
    if (/^(cp|install|rsync|ln)$/.test(s.nom)) {
      const t = s.args.findIndex(a => /^(-t|--target-directory)$/.test(a.val)), te = s.args.find(a => /^--target-directory=/.test(a.val));
      const dest = t >= 0 ? s.args[t + 1] : te ? { ...te, val: te.val.replace(/^--target-directory=/, '') } : args.length > 1 ? args[args.length - 1] : null;
      if (!dest) { sur = false; continue; }
      const n0 = cibles.length;
      ajoute(dest, base, baseSure, s.nom === 'ln', s.nom);
      // Sources (audit du 30/11) : pour savoir si la copie écrase un fichier existant ou en crée un nouveau.
      if (cibles.length > n0) {
        const srcs = args.filter(a => a !== dest).map(a => { const v = cheminMot(a); return v == null || (!/^([a-z]:)?[\\/]/i.test(v) && !baseSure) ? null : resolve(base, v); });
        Object.assign(cibles[cibles.length - 1], { sources: srcs, versDossier: t >= 0 || !!te || /[\\/]$/.test(String(dest.val)) });
      }
      continue;
    }
    if (ECRIT_NOMS.test(s.nom)) {
      const det = DETRUIT_NOMS.test(s.nom) || (s.nom === 'sqlite3' && /\b(drop|delete|update|vacuum\s+into)\b/i.test(s.args.map(a => a.val).join(' ')));
      if (!args.length) { if (!baseSure) { sur = false; continue; } cibles.push({ chemin: base, detruit: det }); }
      for (const a of args) ajoute(a, base, baseSure, det, s.nom);
    }
  }
  return { sur, cibles };
}

// Racines « sur accord » (Administratif) : on peut en lister les noms, toute lecture de contenu est demandée à l’utilisateur
// (refus pour un agent hors patron : il demande l'accès avec demander_dossier). Un dossier donné au projet passe.
const askDirs = (process.env.JACQUARD_ASK_DIRS || '').split(';').filter(Boolean).map(d => resolve(d));
const surAccord = p => askDirs.length > 0 && dedans(real(p), askDirs) && !inside(p) && !dedans(real(p), readDirs);
const accord = r => { if (!PATRON) deny(`${r} : lecture sur accord de l’utilisateur, demande-lui l'accès (demander_dossier)`, tool, ti); demandes.push(r); };

// Dossiers de l’utilisateur en écriture (racines du NAS : Suivi, Travail, Cours…) : on n'y écrase, ne déplace ni ne supprime
// jamais rien (audit G1). Le dossier du projet de l'agent (souvent sous Projets/jacquard/projets) n'est pas concerné.
const centrals = (process.env.JACQUARD_CENTRAL || '').split(';').filter(Boolean).map(d => resolve(d));
const central = centrals.length ? centrals : null;
const projetDir = process.env.JACQUARD_PROJET_DIR ? resolve(process.env.JACQUARD_PROJET_DIR) : null;
const racineDe = p => { const a = real(p); return centrals.filter(c => dedans(a, [c])).sort((x, y) => y.length - x.length)[0] || null; };
const dansCentral = p => !!central && !!racineDe(p) && !(projetDir && dedans(real(p), [projetDir]));
// Copies avant modification : JACQUARD_VERSIONS/<racine>/AAAA-MM-JJ/<chemin>.<hhmmss> (data/versions de Jacquard),
// ou <racine>/.versions/AAAA-MM-JJ/… si JACQUARD_VERSIONS n'est pas donné.
const VERSIONS = process.env.JACQUARD_VERSIONS ? resolve(process.env.JACQUARD_VERSIONS) : null;
const dansVersions = p => /[\\/]\.versions([\\/]|$)/.test(p) || /[\\/]data[\\/]versions([\\/]|$)/.test(real(p)) || (VERSIONS && dedans(real(p), [VERSIONS]));
function sauvegarder(p) {
  const a = real(p);
  if (!existsSync(a) || !statSync(a).isFile()) return;
  const r = racineDe(p); let c = r; try { c = realpathSync(r); } catch {}
  const rel = relative(c, a);
  const now = new Date();
  const nomFichier = `${rel}.${now.toISOString().slice(11, 19).replace(/:/g, '')}`;
  const dest = VERSIONS ? resolve(VERSIONS, basename(c) || 'racine', now.toISOString().slice(0, 10), nomFichier) : resolve(c, '.versions', now.toISOString().slice(0, 10), nomFichier);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(a, dest);
}

// ---------- Garde v2 : zones de travail, code en service, copie avant destruction ----------
// Zone de travail : dossiers de l'agent (JACQUARD_DIRS), racines centrales (Travail, Suivi, Études… : copie gardée avant
// chaque modification), $TMPDIR et /tmp, et pour le patron les worktrees de Jacquard (jacquard-next, chantiers), dont la mise
// en service passe par la porte des déploiements (tests, essai de démarrage, santé, retour arrière automatique).
const RACINE_JACQUARD = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), '..');
const WORKTREES = [resolve(RACINE_JACQUARD, 'data', 'jacquard-next'), resolve(RACINE_JACQUARD, 'data', 'chantiers'), process.env.JACQUARD_CHANTIER].filter(Boolean).map(d => resolve(d));
const tmpSys = p => /^\/tmp(\/|$)/.test(real(p).replace(/\\/g, '/'));
// Tests du projet lancés dans un chantier (accord de l’utilisateur le 06/12 : « ok garde tests du projet », fiche 2aedb8e6f4c7).
// Les bancs du garde et des accords contiennent exprès des commandes interdites (curl, bwrap…) pour prouver qu'elles sont
// refusées : juger leur code les refusait tous, et les lots d'Évolution finissaient sans test. Exception étroite : un
// scripts/test-*.mjs (ou tests-cibles, tester-avant-correctif) du chantier courant, lancé par node, dont le texte est
// IDENTIQUE à la copie en service (relue et livrée). Un script de test créé ou modifié par l'agent reste jugé comme avant.
// Jamais en mode patron (pas de chantier), jamais si le garde tourne depuis le chantier lui-même (pas de référence).
const TEST_DEPOT = /^scripts\/(test-[\w.-]+|tests-cibles|tester-avant-correctif)\.mjs$/;
function testDuProjetInchange(p, txt) {
  const ch = process.env.JACQUARD_CHANTIER; if (!ch || PATRON || p == null || txt == null) return false;
  let chR, refR, pR; try { chR = realpathSync(ch); refR = realpathSync(RACINE_JACQUARD); pR = realpathSync(p); } catch { return false; }
  const horsCh = r => r.startsWith('..') || isAbsolute(r);
  if (!horsCh(relative(chR, refR)) || !horsCh(relative(refR, chR))) return false; // référence et chantier confondus
  const rel = relative(chR, pR).replace(/\\/g, '/'); if (horsCh(rel) || !TEST_DEPOT.test(rel)) return false;
  let ref; try { ref = readFileSync(resolve(refR, rel), 'utf8'); } catch { return false; }
  return ref === txt;
}
function zoneTravail(p) { return inside(p) || dansTmp(p) || tmpSys(p) || (!!central && !!racineDe(p)) || (PATRON && dedans(real(p), WORKTREES)); }
// Code et réglages de Jacquard EN SERVICE (hors data/) : jamais modifiés en direct, sauf accord (on passe par un worktree puis
// par la mise en service, qui teste, vérifie la santé et revient en arrière seule en cas d'échec).
const codeEnService = p => { const a = real(p); return dedans(a, [RACINE_JACQUARD]) && !dedans(a, [resolve(RACINE_JACQUARD, 'data')]); };
const MSG_CODE = 'code ou réglages de Jacquard en service : modifie plutôt dans jacquard-next ou un chantier (libre), la mise en service teste, vérifie la santé et revient en arrière seule si besoin';
// Corbeille du garde : avant une suppression, un déplacement ou un écrasement, copie de chaque fichier visé dans
// JACQUARD_VERSIONS/_corbeille-garde/<date>/<heure>-<appel>/<chemin complet> (data/versions : intouchable par les agents).
// Rend false si une copie est impossible (pas de dossier de versions, trop gros, erreur) : la classe reste ACCORD.
const COPIE_MAX_OCTETS = 100 * 1024 * 1024, COPIE_MAX_FICHIERS = 3000;
function garderCopie(chemins, motif = 'suppression') {
  if (!VERSIONS) return false;
  let octets = 0; const liste = [];
  const visite = a => {
    let st; try { st = lstatSync(a); } catch { return true; } // absent : rien à garder
    if (st.isSymbolicLink()) return true;                     // un lien se recrée ; sa cible n'est pas touchée
    if (st.isDirectory()) { let l = []; try { l = readdirSync(a); } catch { return false; } return l.every(e => visite(resolve(a, e))); }
    if (!st.isFile()) return true;
    octets += st.size; liste.push(a);
    return octets <= COPIE_MAX_OCTETS && liste.length <= COPIE_MAX_FICHIERS;
  };
  for (const c of chemins) if (!visite(real(c))) return false;
  if (!liste.length) return true;
  const now = new Date(), id = String(ev.tool_use_id || process.pid).replace(/[^\w-]/g, '').slice(-16);
  const jour = resolve(VERSIONS, '_corbeille-garde', now.toISOString().slice(0, 10));
  const base = resolve(jour, `${now.toISOString().slice(11, 19).replace(/:/g, '')}-${id}`);
  try {
    for (const a of liste) { const d = resolve(base, a.replace(/^[a-z]:/i, '').replace(/^[\\/]+/, '')); mkdirSync(dirname(d), { recursive: true }); copyFileSync(a, d); }
    appendFileSync(resolve(jour, 'index.jsonl'), JSON.stringify({ at: now.toISOString(), fil: process.env.JACQUARD_FIL || null, tool_use_id: ev.tool_use_id || null, motif, chemins: chemins.map(String).slice(0, 50), copie: base }) + '\n');
  } catch { return false; }
  return true;
}

// Noyau garde 08/12-c (phrase de l’utilisateur du 08/12 : « python -I, node -e et rm -rf dans le projet passent sans carte avec
// copie gardée ») : l'interdit « rm -r » ne joue plus quand la commande est lue mot à mot (Bash), que le garde connaît
// TOUTES les cibles (sans variable inconnue ni sous-commande), qu'elles sont DANS un dossier du projet (jamais le dossier
// lui-même, ni un .git) ou dans le dossier temporaire, et qu'une copie en est gardée (corbeille du garde) AVANT. Sinon
// l'interdit reste : « rm -rf / », « rm -rf ~ », « rm -rf $X », hors projet, plus de 100 Mo… sont toujours refusés.
var _rmRec;
function rmRecPermis() {
  if (_rmRec !== undefined) return _rmRec;
  return (_rmRec = (() => {
    if (tool !== 'Bash') return false;
    const m = parcourir(String(ti.command || '')); if (!m) return false;
    const cs = ciblesSuppression(m); if (!cs || !cs.length) return false;
    for (const f of cs) {
      const a = real(f);
      if (forbiddenPath(a) || forbiddenPath(String(f))) return false;
      if (inside(a)) {
        const racine = realDirs.find(d => dedans(a, [d])); if (!racine) return false;
        const rel = relative(racine, a);
        if (!rel || /(^|[\\/])\.git([\\/]|$)/.test(rel)) return false;
        continue;
      }
      if (!(dansTmp(a) || tmpSys(a))) return false;
    }
    return garderCopie(cs.filter(f => inside(f) || !(dansTmp(f) || tmpSys(f))), 'suppression');
  })());
}

// Dossier de départ d'un motif Glob (partie sans joker) : « /mnt/nas/Cours/**/*.py » → /mnt/nas/Cours.
const baseGlob = (motif, p) => {
  const m = String(motif).replace(/^~(?=[\\/]|$)/, homedir());
  const plein = /^([a-z]:)?[\\/]/i.test(m) ? m : resolve(p || cwd, m);
  const parts = plein.split(/[\\/]/), k = parts.findIndex(x => /[*?[{]/.test(x));
  return resolve((k < 0 ? parts.slice(0, -1) : parts.slice(0, k)).join('/') || '/');
};

// ====================== Audit du 30/11 : lire ce que la commande définit elle-même ======================
// Faux doutes de la nuit du 29-30/11 (fils TP3, TP4, guide de style : cartes « Vers l'extérieur » pour un mkdir suivi d'un
// python, refus d'un test lancé dans une boucle) :
//  1. Variables posées en clair dans la même commande (« P=/mnt/…/tp4; cp x $P/ ») : remplacées par leur valeur avant
//     l'analyse, seulement si elles sont posées UNE fois, en tête (aucun &&, ||, tube, bloc ou sous-commande avant), avec
//     une valeur littérale, et jamais redéfinies (read, for, export, local…). Le shell fait exactement ce remplacement :
//     l'analyse voit la vraie commande, elle n'en voit pas moins (« X=curl; $X … » devient « curl … », donc EXTÉRIEUR).
//  2. Script écrit par la même commande (« cat > style.py <<'E' … E ; python3 style.py ») : le garde lit le texte du
//     heredoc comme contenu du script (avant, fichier absent = doute = carte « Vers l'extérieur »).
//  3. Boucle sur des mots littéraux (« for t in a b; do node scripts/$t.mjs; done ») : chaque variante du script est lue.
const NOMS_SYSTEME = /^(PATH|HOME|IFS|PS\d|BASH\w*|ENV|SHELL\w*|CDPATH|TMPDIR|PWD|OLDPWD|PROMPT_COMMAND|LD_\w+|DYLD_\w+|PYTHON\w*|NODE_\w+|GIT_\w+|PERL5\w*|PERLLIB|RUBY\w*|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|LANG|LC_\w+|TERM|USER|UID|EUID|HOSTNAME|RANDOM|SECONDS|LINENO|OPTARG|OPTIND|REPLY|FUNCNAME|JACQUARD_\w+)$/;
const VAL_LITTERALE = /^[\w.\/:@%+,=-]*$/;
function zonesHeredoc(t) {
  const z = [];
  for (const m of t.matchAll(/<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1[^\n]*\n/g)) {
    const deb = m.index + m[0].length; let i = deb, fin = t.length;
    while (i < t.length) { const e = t.indexOf('\n', i), l = t.slice(i, e < 0 ? t.length : e); if (l.trim() === m[2]) { fin = i; break; } i = e < 0 ? t.length : e + 1; }
    z.push([deb, fin]);
  }
  return z;
}
// « cd A && cd B && » : seulement des cd vers des dossiers écrits en clair et qui existent (chacun depuis le précédent).
function cdsExistants(avant) {
  if (!/&&\s*$/.test(avant)) return false;
  let b = cwd;
  for (const x of avant.replace(/&&\s*$/, '').split('&&')) {
    const m = x.trim().match(/^cd\s+(?:"([^"$`\\]*)"|'([^']*)'|([^\s;&|$`()'"\\]+))$/); if (!m) return false;
    b = resolve(b, (m[1] ?? m[2] ?? m[3]).replace(/^~(?=\/|$)/, homedir()));
    try { if (!statSync(b).isDirectory()) return false; } catch { return false; }
  }
  return true;
}
function developperVariables(c) {
  let t = String(c || '');
  if (!/\$/.test(t) || t.length > 100000) return t;
  const RX = /(^|[;\n]|&&)([ \t]*)([A-Za-z_]\w*)=('([^'\n]*)'|"([^"$`\\\n]*)"|([^\s;&|<>()'"`\\]*))(?=[ \t]*(;|&&|\n|$))/g;
  for (let tour = 0; tour < 12; tour++) {
    let fait = false;
    for (const m of [...t.matchAll(RX)]) {
      const nom = m[3], avant = t.slice(0, m.index + m[1].length);
      if (NOMS_SYSTEME.test(nom)) continue;
      // Tête de commande seulement : rien de conditionnel ni de calculé avant l'affectation.
      // Exception (04/12, Q151) : « cd <dossier qui existe> && » devant (un cd vers un dossier existant n'échoue pas).
      if (/&&|\|\||[|&(){}`]|\$\(|<<|\b(if|then|else|elif|while|until|for|case|select|function|do|done|fi|esac)\b/.test(avant) && !cdsExistants(avant)) continue;
      let brut = m[5] ?? m[6] ?? m[7] ?? '';
      // « D=$TMPDIR/x » : le dossier temporaire du projet, connu du garde (comme cheminMot), devient une valeur en clair.
      if (TMPV && m[5] == null && /^\$\{?TMPDIR\}?(?=\/|$)/.test(brut)) brut = brut.replace(/^\$\{?TMPDIR\}?/, TMPV);
      if (/\$/.test(brut) || !VAL_LITTERALE.test(brut)) continue;
      const e = nom.replace(/\W/g, '');
      // Posée une seule fois, jamais redéfinie ni lue par read/for/export…
      if ((t.match(new RegExp(`(^|[^\\w$])${e}(\\[[^\\]]*\\])?\\+?=`, 'g')) || []).length !== 1) continue;
      if (new RegExp(`\\b(read|readarray|mapfile|export|declare|typeset|local|unset|let|getopts|readonly)\\b[^;\\n]*\\b${e}\\b|\\bfor\\s+${e}\\b|\\$\\{${e}:?[-=?+#%/^,@]|\\(\\([^)]*\\b${e}\\b|printf\\s+-v\\s*${e}\\b`).test(t)) continue;
      const debut = m.index + m[0].length, zones = zonesHeredoc(t);
      let out = t.slice(0, debut), q = null, k = debut, change = false;
      while (k < t.length) {
        const z = zones.find(([a, b]) => k >= a && k < b);
        if (z) { out += t.slice(k, z[1]); k = z[1]; continue; }
        const ch = t[k];
        if (q === "'") { out += ch; if (ch === "'") q = null; k++; continue; }
        if (ch === '\\') { out += ch + (t[k + 1] ?? ''); k += 2; continue; }
        if (ch === "'" && q !== '"') { q = "'"; out += ch; k++; continue; }
        if (ch === '"') { q = q === '"' ? null : '"'; out += ch; k++; continue; }
        const r = ch === '$' ? t.slice(k).match(new RegExp(`^\\$(?:\\{${e}\\}|${e}(?![\\w]))`)) : null;
        if (r) { out += brut; k += r[0].length; change = true; continue; }
        out += ch; k++;
      }
      if (change) { t = out; fait = true; break; }
    }
    if (!fait) break;
  }
  return t;
}
// Boucles « for v in mot mot… ; do » sur des mots littéraux : valeurs possibles de v.
const BOUCLES = new Map();
// Scripts écrits par la commande elle-même (cat > f <<'E' … E, tee f <<E) : chemin → texte.
var SCRIPTS_CMD = new Map(); // var : lu par des fonctions appelées plus haut (hissage)
function variantes(m, base) {
  const v = String(m?.val ?? '');
  const noms = [...v.matchAll(/\$\{?([A-Za-z_]\w*)\}?/g)].map(x => x[1]);
  if (!noms.length || noms.some(n => !BOUCLES.has(n))) return null;
  let l = [v];
  for (const n of [...new Set(noms)]) { l = l.flatMap(x => BOUCLES.get(n).map(w => x.replace(new RegExp(`\\$\\{${n}\\}|\\$${n}(?!\\w)`, 'g'), w))); if (l.length > 20) return null; }
  return l.map(x => resolve(base, x));
}
if (tool === 'Bash' && typeof ti.command === 'string') {
  const x = developperVariables(ti.command);
  if (x !== ti.command) ti = { ...ti, command: x };
  for (const m of ti.command.matchAll(/(?:^|[;\n&|(]\s*)for\s+([A-Za-z_]\w*)\s+in\s+([^;\n]*?)\s*(?:;|\n)\s*do\b/g)) {
    const mots = m[2].trim().split(/\s+/).filter(Boolean);
    if (mots.length && mots.length <= 20 && mots.every(w => /^[\w.\/:@%+,=-]+$/.test(w)) && !BOUCLES.has(m[1])) BOUCLES.set(m[1], mots);
  }
  for (const { s, base, baseSure } of parcourir(ti.command) || []) {
    if (s.corps == null || !baseSure) continue;
    const cibles = s.nom === 'cat' ? s.redirs.filter(r => /^>>?$/.test(r.op)).map(r => r.cible) : s.nom === 'tee' ? s.args.filter(a => !/^-/.test(a.val)) : [];
    for (const c of cibles) { const v = cheminMot(c); if (v != null) SCRIPTS_CMD.set(resolve(base, v), (s.redirs.some(r => r.op === '>>' && r.cible === c) || s.args.some(a => /^-a|--append$/.test(a.val))) ? null : s.corps); }
  }
}
function scriptCommande(f) { if (!SCRIPTS_CMD) return undefined; const k = resolve(f); return SCRIPTS_CMD.has(k) ? SCRIPTS_CMD.get(k) : undefined; }

// ====================== Lot 1 (29/11) : liste noire fixe, puis actions vers l'extérieur ======================
// Règle de l’utilisateur (29/11) : « tout ce qui a un impact avec l'extérieur, il faut toujours demander l'avis à l'utilisateur
// […] Toujours demander, explicite. Par-dessus le modèle et pas directement depuis le modèle. » Donc ici :
//  1. LISTE NOIRE FIXE, évaluée AVANT tout le reste (mode, carte, règle « toujours », arbitre Turbo) : refus net, pour tous,
//     patron compris. Elle est écrite dans ce fichier (noyau) ; regles.yaml › garde.liste_noire ne peut qu'en AJOUTER.
//  2. ACTION VERS L'EXTÉRIEUR (envoi, publication, réseau sortant, commande que le garde ne sait pas lire = doute) : le garde
//     ne la PERMET jamais. Patron → demande d'accord (carte qui montre le contenu exact ; jamais l'arbitre Turbo, jamais une
//     règle « toujours autoriser ») ; tout autre agent → refus. Une fois validée par l’utilisateur (clic dans l'interface, ou
//     phrase « ok Q<n> » qu'il tape lui-même), c'est le SERVEUR qui exécute l'action figée (server/accords.mjs), une fois.
//     Ce fichier ne lit aucun accord : un agent ne peut donc pas en fabriquer un, ni en écrivant « L’utilisateur a dit oui ».
//  3. DOUTE = REFUS PAR DÉFAUT : nom de commande calculé ($X, $(…), joker), texte décodé envoyé à un shell, script illisible
//     lancé par un interpréteur, outil Jacquard inconnu du garde, action de navigateur qui peut valider un formulaire…
// Les outils MCP qui portent une commande (executer_code, executer_sur_pc) passent par la même analyse que Bash.
const MARQUE_EXT = 'EXTÉRIEUR';
const OUTILS_CMD = { Bash: 'command', PowerShell: 'command', mcp__jacquard__executer_code: 'commande', mcp__jacquard__executer_sur_pc: 'commande' };
const CMD_EXT = Object.prototype.hasOwnProperty.call(OUTILS_CMD, tool) ? String(ti[OUTILS_CMD[tool]] ?? '') : null;
const CMD_PS = tool === 'PowerShell' || tool === 'mcp__jacquard__executer_sur_pc';

// Programmes qui envoient ou reçoivent par le réseau (par leur nom, chemin retiré, .exe retiré).
const PROG_RESEAU = /^(curl|curlie|wget2?|aria2c|axel|https?|xh|httpie|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|ftp|lftp|tftp|sshpass|ssh-copy-id|mosh|rsh|rlogin|rcp|sendmail|msmtp|mutt|neomutt|mailx|mail|s-nail|ssmtp|swaks|gh|glab|hub|tea|ngrok|cloudflared|lt|localtunnel|rclone|s3cmd|gsutil|aws|gcloud|az|doctl|vercel|netlify|wrangler|heroku|flyctl|fly|firebase|surge|twine|tailscale|openvpn|wg|wg-quick|nmap|masscan|dig|nslookup|host|drill|ping6?|traceroute|tracepath|mtr|whois|torsocks|proxychains4?|tor|invoke-webrequest|iwr|invoke-restmethod|irm|send-mailmessage|start-bitstransfer|bitsadmin|certutil|wsl|ssh-keyscan)$/i;
// Agents IA en ligne de commande : lancés depuis une commande, ils agiraient sans ce garde.
// GitHub en LECTURE (#36, #12, « ok noyau 3 ») : ces commandes gh seulement, avec ces options seulement (valeurs vérifiées).
// Tout le reste de gh (pr create, issue create, repo create, api, gist, release, auth login/token, --web…) reste une action
// vers l'extérieur (carte) ou un refus net. « gh auth status » ne montre jamais le jeton (-t / --show-token refusés).
const GH_REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/, GH_CHAMPS = /^[A-Za-z,]{1,300}$/, GH_BRANCHE = /^[\w./-]{1,100}$/;
const GH_LECTURE = {
  'auth status': { val: { '-h': /^github\.com$/, '--hostname': /^github\.com$/ }, seuls: ['-a', '--active'], pos: null },
  'repo view': { val: { '--json': GH_CHAMPS, '-b': GH_BRANCHE, '--branch': GH_BRANCHE }, seuls: [], pos: GH_REPO },
  'pr list': { val: { '-s': /^(open|closed|merged|all)$/, '--state': /^(open|closed|merged|all)$/, '-L': /^\d{1,4}$/, '--limit': /^\d{1,4}$/, '-A': /^@?[\w-]{1,40}$/, '--author': /^@?[\w-]{1,40}$/, '-B': GH_BRANCHE, '--base': GH_BRANCHE, '-H': GH_BRANCHE, '--head': GH_BRANCHE, '-l': /^[\w .:-]{1,50}$/, '--label': /^[\w .:-]{1,50}$/, '--json': GH_CHAMPS, '-R': GH_REPO, '--repo': GH_REPO }, seuls: ['-d', '--draft'], pos: null },
  'pr view': { val: { '--json': GH_CHAMPS, '-R': GH_REPO, '--repo': GH_REPO }, seuls: ['-c', '--comments'], pos: /^(\d{1,7}|[\w./-]{1,100})$/ },
};
function ghLecture(vals) {
  const v = vals.map(String), spec = GH_LECTURE[`${v[0]} ${v[1]}`]; if (!spec) return false;
  let pos = 0;
  for (let k = 2; k < v.length; k++) {
    const [opt, egal] = v[k].startsWith('--') && v[k].includes('=') ? [v[k].slice(0, v[k].indexOf('=')), v[k].slice(v[k].indexOf('=') + 1)] : [v[k], null];
    if (spec.seuls.includes(opt) && egal == null) continue;
    if (spec.val[opt]) { const x = egal ?? v[++k]; if (x == null || !spec.val[opt].test(x)) return false; continue; }
    if (/^-/.test(v[k]) || !spec.pos || pos++ >= 1 || !spec.pos.test(v[k])) return false;
  }
  return true;
}
const AGENTS_CLI = /^(claude|codex|agy|gemini|antigravity|aider|goose|opencode|cursor-agent|crush|qwen|qwen-code|amp|llm)$/i;
const PAQUETS_AGENTS = /^@?(anthropic-ai\/claude-code|openai\/codex|google\/gemini-cli|qwen-code\/qwen-code|aider-chat)(@.*)?$/i;
// Programmes qui lancent d'autres commandes passées en argument : chaque argument est relu comme une commande.
const LANCEURS = /^(watch|tmux|screen|script|expect|su|runuser|doas|flock|setsid|chroot|unshare|nsenter|firejail|bwrap|strace|ltrace|xvfb-run|dbus-run-session|busybox|toybox|parallel|entr|nodemon|concurrently|npm-run-all|run-p|run-s|cross-env|dotenv|start-stop-daemon|daemonize|systemd-inhibit|chrt|taskset|numactl|prlimit|unbuffer|valgrind|perf|gdb|time|timeout|nice|ionice|stdbuf|nohup|env|sudo|command|builtin|exec)$/i;
const SHELLS = /^(bash|sh|zsh|dash|ksh|mksh|fish|csh|tcsh|ash|rbash)$/i;
const INTERPRETES = /^(python[\d.]*|pypy3?|node|nodejs|deno|bun|perl|ruby|php|lua|tclsh|Rscript|osascript)$/i;
const GIT_CONNUS = new Set('add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-ref-format checkout cherry cherry-pick clean clone commit commit-tree count-objects describe diff diff-files diff-index diff-tree difftool fetch for-each-ref format-patch fsck gc grep hash-object help init log ls-files ls-remote ls-tree maintenance merge merge-base merge-file merge-tree mergetool mktree mv name-rev notes pull push range-diff read-tree rebase reflog remote repack replace rerere reset restore rev-list rev-parse revert rm shortlog show show-branch show-ref sparse-checkout stash status submodule switch symbolic-ref tag update-index update-ref var verify-commit verify-tag version whatchanged worktree write-tree lfs config credential filter-branch filter-repo send-email imap-send request-pull http-push send-pack svn p4 daemon'.split(' '));
// Bibliothèques et appels réseau dans du code (python, node, perl, ruby, php).
const API_RESEAU = /\b(requests|urllib\d?|http\.client|httpx|aiohttp|smtplib|ftplib|poplib|imaplib|telnetlib|paramiko|pycurl|websockets?|xmlrpc|treq|grequests|boto3|botocore|sendgrid|twilio|slack_sdk|tweepy|webbrowser|nodemailer|axios|undici|node-fetch|XMLHttpRequest|WebSocket|EventSource|LWP|HTTP::Tiny|IO::Socket|Mojo::UserAgent|curl_init|fsockopen|stream_socket_client|Net::HTTP|open-uri|Faraday|HTTParty)\b|\bsocket\b|\bfetch\s*\(|\bgot\s*\(|\bhttps?\s*\.\s*(request|get)\s*\(|\b(require\s*\(\s*|from\s+|import\s+)['"](node:)?(https?|http2|net|tls|dgram)['"]|\bnet\s*\.\s*(connect|createConnection|Socket)\b|\btls\s*\.\s*connect\b|\bfile_get_contents\s*\(\s*['"](https?|ftp):|\bNet::\w+/;
const CODE_MASQUE = /(\b(eval|exec|compile)\s*\(|__import__|\bimportlib\b|new\s+Function|\bFunction\s*\(|\bvm\s*\.\s*run\w*|\brequire\s*\(\s*[^'"`\s)]|\bimport\s*\(\s*[^'"`\s)])[\s\S]*(base64|b64decode|atob\s*\(|fromCharCode|\bchr\s*\(|\bcodecs\b|unhexlify|fromhex|Buffer\s*\.\s*from\s*\([^)]*['"](base64|hex)['"]|\[\s*:\s*:\s*-1\s*\]|\.reverse\s*\(\s*\)\s*\.\s*join)|(base64|b64decode|atob\s*\(|fromCharCode|unhexlify|fromhex|Buffer\s*\.\s*from\s*\([^)]*['"](base64|hex)['"])[\s\S]*(\b(eval|exec|compile)\s*\(|__import__|new\s+Function|\bFunction\s*\(|\brequire\s*\(\s*[^'"`\s)]|\bimport\s*\(\s*[^'"`\s)]|subprocess|child_process|os\s*\.\s*system)/;
const LANCE_CODE = /\b(subprocess|os\s*\.\s*(system|popen|exec\w*|spawn\w*)|child_process|execSync|execFileSync|spawnSync|\bspawn\s*\(|\bexec\s*\(|\bexecFile\s*\(|\bsystem\s*\(|Popen|shell_exec|passthru|proc_open|IO\s*\.\s*popen|Open3|Deno\s*\.\s*(run|Command)|Bun\s*\.\s*(spawn|\$))/;
const hoteLocal = h => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0|[\w.-]+\.localhost)$/i.test(String(h).replace(/:\d+$/, ''));
const hotesDe = t => [...String(t).matchAll(/\b(?:https?|wss?|ftps?|smtps?|sftp|ssh|imaps?|pop3s?|ldaps?|git):\/\/(?:[^@\s'"`\/]*@)?(\[[^\]\s]+\]|[^\s'"`\/:?#)\]},]+)/gi)].map(m => m[1]);
const litterauxCode = code => [...String(code).matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m => m[2]).filter(s => s.trim());

// Sous-commandes $(…), `…`, <(…), >(…) : retirées du texte (remplacées par un mot calculé) et rendues à part, pour être
// analysées elles aussi. $((…)) (calcul) est remplacé par 0. Rend null si une parenthèse ou un guillemet n'est pas fermé.
// Heredoc (« <<EOF », « <<-'EOF' ») : son texte va jusqu'à la ligne du mot de fin ; il n'est pas lu comme des commandes
// (un « l'accord » dans un message de commit écrit par heredoc ne doit pas dérégler la lecture des guillemets).
const lireHeredoc = (t, i) => { const m = t.slice(i).match(/^<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1/); return m ? { nom: m[2], cite: !!m[1], fin: i + m[0].length } : null; };
const finHeredoc = (t, i, nom) => { while (i < t.length) { const e = t.indexOf('\n', i), l = t.slice(i, e < 0 ? t.length : e); i = e < 0 ? t.length : e + 1; if (l.trim() === nom) return i; } return t.length; };
function finSous(t, j, backtick) {
  let d = 1, q = null; const hd = [];
  for (; j < t.length; j++) {
    const ch = t[j];
    if (q === "'") { if (ch === "'") q = null; continue; }
    if (ch === '\\') { j++; continue; }
    if (backtick) { if (ch === '`') return j + 1; continue; }
    if (q === '"') { if (ch === '"') q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; continue; }
    if (ch === '<' && t[j + 1] === '<' && t[j + 2] !== '<') { const h = lireHeredoc(t, j); if (h) { hd.push(h.nom); j = h.fin - 1; continue; } }
    if (ch === '\n' && hd.length) { let k = j + 1; for (const n of hd) k = finHeredoc(t, k, n); hd.length = 0; j = k - 1; continue; }
    if (ch === '(') d++; else if (ch === ')' && !--d) return j + 1;
  }
  return -1;
}
function extraireSous(t) {
  t = String(t); const corps = []; let out = '', i = 0, q = null; const hd = [];
  // Texte d'un heredoc sans guillemets : le shell y fait les $(…) ; on les extrait (le reste est recopié tel quel).
  const corpsLibre = txt => { let o = '', j = 0; while (j < txt.length) { const c = txt[j]; if (c === '\\') { o += c + (txt[j + 1] ?? ''); j += 2; continue; } if (c === '`' || (c === '$' && txt[j + 1] === '(' && txt[j + 2] !== '(')) { const deb = c === '`' ? j + 1 : j + 2, f = finSous(txt, deb, c === '`'); if (f < 0) { o += txt.slice(j); break; } corps.push(txt.slice(deb, f - 1)); o += '$__S'; j = f; continue; } o += c; j++; } return o; };
  while (i < t.length) {
    const ch = t[i], nx = t[i + 1];
    if (q === "'") { out += ch; if (ch === "'") q = null; i++; continue; }
    if (ch === '\\') { out += ch + (nx ?? ''); i += 2; continue; }
    if (ch === "'" && !q) { q = "'"; out += ch; i++; continue; }
    if (ch === '"') { q = q === '"' ? null : '"'; out += ch; i++; continue; }
    if (!q && ch === '<' && nx === '<' && t[i + 2] !== '<') { const h = lireHeredoc(t, i); if (h) { hd.push(h); out += t.slice(i, h.fin); i = h.fin; continue; } }
    if (!q && ch === '\n' && hd.length) { out += '\n'; i++; for (const h of hd) { const f = finHeredoc(t, i, h.nom), txt = t.slice(i, f); out += h.cite ? txt : corpsLibre(txt); i = f; } hd.length = 0; continue; }
    if (ch === '$' && nx === '(' && t[i + 2] === '(') { const j = t.indexOf('))', i + 3); if (j < 0) return null; out += '0'; i = j + 2; continue; }
    if (ch === '`' || (nx === '(' && (ch === '$' || (!q && (ch === '<' || ch === '>'))))) {
      const debut = ch === '`' ? i + 1 : i + 2, fin = finSous(t, debut, ch === '`');
      if (fin < 0) return null;
      corps.push(t.slice(debut, fin - 1));
      out += ch === '<' || ch === '>' ? ' /dev/fd/63' : '$__S';
      i = fin; continue;
    }
    out += ch; i++;
  }
  return { texte: out, corps };
}
// Texte d'un fichier lancé (script shell, python, node…), si le garde peut le lire ; sinon null (= doute).
function texteFichier(f) {
  try {
    if (forbiddenPath(f)) return null;
    // Script écrit par cette même commande (heredoc, audit du 30/11) ; s'il existe déjà, l'ancien texte est jugé aussi.
    const h = scriptCommande(f); if (h === null) return null;
    const a = real(f); if (!existsSync(a)) return h === undefined ? null : (!PATRON && !lisible(f) && !dansTmp(f) ? null : h);
    const st = statSync(a); if (!st.isFile() || st.size > 1024 * 1024) return null;
    if (!PATRON && !lisible(f) && !dansTmp(f)) return null;
    const b = readFileSync(a); if (b.includes(0)) return null; // binaire : le garde ne voit pas ce qu'il fait
    return b.toString('utf8') + (h !== undefined ? String.fromCharCode(10) + h : '');
  } catch { return null; }
}
// Code (python, node, perl…) : envoie-t-il quelque chose dehors ? { ext } (réseau vers un hôte non local, commande réseau
// lancée), { doute } (code masqué), ou null. Les adresses locales (localhost, 127.x) ne comptent pas : les tests de Jacquard
// parlent à leur serveur d'essai.
// Appels réseau dont l'adresse est écrite en clair dans l'appel : fetch('https://…'), requests.post('…'), smtplib.SMTP('hôte')…
const APPEL_RESEAU = /\b(fetch|got|axios(?:\s*\.\s*\w+)?|requests\s*\.\s*\w+|session\s*\.\s*(?:get|post|put|patch|delete|request)|urlopen|urlretrieve|urllib\.request\.Request|httpx\s*\.\s*\w+|https?\s*\.\s*(?:request|get)|smtplib\s*\.\s*SMTP(?:_SSL)?|ftplib\s*\.\s*FTP(?:_TLS)?|imaplib\s*\.\s*IMAP4(?:_SSL)?|poplib\s*\.\s*POP3(?:_SSL)?|telnetlib\s*\.\s*Telnet|new\s+WebSocket|new\s+EventSource|create_connection|open_connection|HTTPS?Connection|IO::Socket::INET->new|Net::\w+->new|\.connect(?=\s*\(\s*\())\s*\(\s*\(?\s*(['"`])([^'"`]+)\2/g;
const hoteDeTexte = v => { const u = String(v).match(/^\w[\w+.-]*:\/\/(?:[^@\/]*@)?(\[[^\]]+\]|[^\/:?#]+)/); return u ? u[1] : String(v).split(/[\/:]/)[0]; };
// Code (python, node, perl…) : envoie-t-il quelque chose dehors ? fichier = script du projet (lu par le garde) : seules
// comptent les adresses non locales écrites dans un appel réseau, ou données en argument (un fichier de tests de Jacquard cite
// des adresses en texte et parle à son serveur d'essai sur 127.0.0.1). Code en ligne (-c, -e, heredoc) : plus strict, toute
// adresse non locale, ou aucune adresse du tout, avec une bibliothèque réseau = action vers l'extérieur.
// Zones de texte d'un code (chaînes, commentaires, expressions régulières JS) : un appel écrit DANS une chaîne (un banc
// d'essai qui cite « urlopen('https://…') » comme commande à tester) n'est pas un appel. Lecture approximative : elle sert
// à éviter les fausses cartes sur les fichiers ; le code en ligne (-c, -e) est jugé sans elle, plus strictement.
function zonesTexte(code) {
  const z = [], n = code.length, py = /^\s*(import\s+[\w.]+\s*(as\s+\w+\s*)?$|from\s+[\w.]+\s+import\b|def\s+\w+\s*\(|#!.*python)/m.test(code);
  let i = 0;
  while (i < n) {
    const c = code[i], c2 = code.slice(i, i + 2), c3 = code.slice(i, i + 3);
    if (py && c === '#') { const e = code.indexOf('\n', i); z.push([i, e < 0 ? n : e]); i = e < 0 ? n : e; continue; }
    if (!py && c2 === '//') { const e = code.indexOf('\n', i); z.push([i, e < 0 ? n : e]); i = e < 0 ? n : e; continue; }
    if (!py && c2 === '/*') { const e = code.indexOf('*/', i + 2); z.push([i, e < 0 ? n : e + 2]); i = e < 0 ? n : e + 2; continue; }
    if (!py && c === '/' && /(^|[(,=:[!&|?{};+\-*%<>~^]|\b(return|typeof|case|in|of|delete|void|throw|await|yield))\s*$/.test(code.slice(Math.max(0, i - 12), i))) {
      let j = i + 1, cls = false; for (; j < n; j++) { const d = code[j]; if (d === '\\') { j++; continue; } if (d === '\n') break; if (cls) { if (d === ']') cls = false; continue; } if (d === '[') cls = true; else if (d === '/') break; }
      z.push([i, j + 1]); i = j + 1; continue;
    }
    if (py && (c3 === "'''" || c3 === '"""')) { const e = code.indexOf(c3, i + 3); z.push([i, e < 0 ? n : e + 3]); i = e < 0 ? n : e + 3; continue; }
    if (c === '"' || c === "'" || c === '`') { let j = i + 1; for (; j < n; j++) { const d = code[j]; if (d === '\\') { j++; continue; } if (d === c) break; if (d === '\n' && c !== '`') break; } z.push([i, j + 1]); i = j + 1; continue; }
    i++;
  }
  return z;
}
const dansZone = (z, k) => z.some(([a, b]) => k > a && k < b);
function jugerCode(code, extra = '', prof = 0, { fichier = false } = {}) {
  const c = String(code || ''), out = [];
  const z = fichier ? zonesTexte(c) : [];
  // Commande lancée par le code, écrite en clair dans l'appel (subprocess.run(['curl', …]), execSync('curl …'), system('…')).
  if (LANCE_CODE.test(c)) for (const m of c.matchAll(/\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|system|popen|Popen|check_output|check_call|call|run|getoutput|getstatusoutput|shell_exec|passthru|proc_open)\s*\(\s*\[?\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
    if (dansZone(z, m.index)) continue;
    for (const r of analyserCommande(m[2], { prof: prof + 1, base: cwd })) if (r.type !== 'doute') out.push(r);
  }
  const api = c.match(API_RESEAU);
  if (api) {
    // Adresse écrite dans l'appel ; un gabarit (`${B}/api`) n'est pas une adresse en clair : ignoré pour un fichier.
    const directs = [...c.matchAll(APPEL_RESEAU)].filter(m => !dansZone(z, m.index) && !(fichier && /\$\{/.test(m[3]))).map(m => hoteDeTexte(m[3])).filter(Boolean);
    const args = hotesDe(extra);
    const h = fichier ? [...directs, ...args] : [...hotesDe(c), ...directs, ...args];
    const d = h.find(x => !hoteLocal(x));
    if (d) out.push({ type: 'ext', raison: `code qui va sur le réseau vers « ${d} »` });
    else if (!fichier && !h.length) out.push({ type: 'ext', raison: `code qui utilise le réseau (« ${api[0].trim()} ») sans adresse écrite en clair` });
  }
  // Code qui décode puis exécute : doute. Pour un fichier, jugé hors chaînes et commentaires (les bancs d'essai citent ces mots).
  const horsTexte = fichier ? z.reduceRight((t, [a, b]) => t.slice(0, a + 1) + ' '.repeat(Math.max(0, b - a - 2)) + t.slice(Math.max(a + 1, b - 1)), c) : c;
  if (CODE_MASQUE.test(horsTexte)) out.push({ type: 'doute', raison: 'code qui décode puis exécute du texte (eval, exec, import calculé…) : le garde ne voit pas ce qu\'il fait' });
  return out;
}

// Analyse d'une commande shell (bash) : liste de constats { type: 'noir' | 'ext' | 'doute', raison }.
function analyserCommande(texte, { prof = 0, base: base0 = cwd, vus = new Set() } = {}) {
  const out = [];
  const noir = r => out.push({ type: 'noir', raison: r }), ext = r => out.push({ type: 'ext', raison: r }), doute = r => out.push({ type: 'doute', raison: r });
  if (prof > 6) { doute('commande trop imbriquée pour être lue'); return out; }
  const t0 = String(texte || '');
  // Au niveau du texte entier (même illisible) : options qui coupent les protections des agents, sockets brutes, environnement d'un processus.
  if (/--dangerously-skip-permissions|bypassPermissions|--dangerously-bypass-approvals-and-sandbox|danger-full-access|--allow-dangerously|(^|\s)--yolo\b|--approval-mode[= ]+yolo/i.test(t0)) noir('option qui couperait les protections d\'un agent');
  if (/\/dev\/(tcp|udp)\//i.test(t0.replace(/['"\\]/g, ''))) noir('connexion réseau brute (/dev/tcp, /dev/udp)');
  if (/\/proc\/[^\s]*\/environ/i.test(t0)) noir('lecture de l\'environnement d\'un processus (secrets)');
  for (const h of hotesDe(t0)) for (const rx of rules.domaines_interdits || []) if (new RegExp(rx, 'i').test(h)) noir(`domaine interdit (${h})`);
  for (const h of hotesDe(t0)) for (const rx of rules.domaines_lecture_seule || []) if (new RegExp(rx, 'i').test(h)) noir(`site marchand (${h}) : lecture seule par WebFetch ou telecharger, jamais par commande`);
  if (/\$'[^']*\\(x[0-9a-f]{1,2}|[0-7]{1,3}|u[0-9a-f]{1,4}|c.)/i.test(t0)) doute('texte codé $\'\\x..\' : le garde ne voit pas la vraie commande');
  const ex = extraireSous(t0);
  if (!ex) { doute('commande illisible pour le garde (parenthèse ou guillemet non fermé)'); return out; }
  for (const c of ex.corps) out.push(...analyserCommande(c, { prof: prof + 1, base: base0, vus }));
  const segs = decouper(ex.texte);
  if (!segs) { doute('commande illisible pour le garde (guillemet non fermé)'); return out; }
  let base = base0, baseSure = true, niv = 0; const pileCd = [];
  const sousTexte = (txt, quoi) => out.push(...analyserCommande(txt, { prof: prof + 1, base, vus }));
  const fichier = v => { if (v == null) return null; const p = resolve(base, v.replace(/^~(?=[\\/]|$)/, homedir())); return (!baseSure && !/^([a-z]:)?[\\/]/i.test(v)) ? null : p; };
  const lireScript = (v, quoi) => {
    const p = fichier(v); if (!p) { doute(`${quoi} : fichier introuvable pour le garde`); return null; }
    if (vus.has(p)) return ''; vus.add(p);
    const txt = texteFichier(p); if (txt == null) doute(`${quoi} « ${v} » : le garde ne peut pas le lire (absent, binaire, trop gros ou hors de tes dossiers)`);
    return txt;
  };
  for (let k = 0; k < segs.length; k++) {
    const seg = segs[k];
    while ((seg.niveau || 0) > niv) { pileCd.push([base, baseSure]); niv++; }
    while ((seg.niveau || 0) < niv) { [base, baseSure] = pileCd.pop() || [base, baseSure]; niv--; }
    const s = lireSeg(seg), entreeTube = k > 0 && segs[k - 1].sep === '|';
    // Texte donné sur l'entrée : heredoc, « <<< texte », ou fichier « < f ».
    let entree = s.corps, entreeDyn = false;
    for (let j = 0; j < seg.mots.length; j++) { const m = seg.mots[j]; if (m.redir === '<<<') { const w = seg.mots[j + 1]; if (w && !w.redir) { entree = w.val; entreeDyn = !!w.dyn; } } }
    const rEntree = s.redirs.find(r => r.op === '<');
    // Variables qui font lancer du code à un autre programme (git, bash, node, python…) : doute.
    const VAR_CODE = /^(export\s+)?(GIT_SSH_COMMAND|GIT_SSH|GIT_PROXY_COMMAND|GIT_EXEC_PATH|GIT_ASKPASS|SSH_ASKPASS|GIT_EDITOR|GIT_PAGER|GIT_EXTERNAL_DIFF|GIT_CONFIG_\w+|LD_PRELOAD|LD_LIBRARY_PATH|BASH_ENV|ENV|PROMPT_COMMAND|NODE_OPTIONS|PYTHONSTARTUP|PYTHONPATH|PERL5OPT|PERL5LIB|RUBYOPT|EDITOR|VISUAL|PAGER|http_proxy|https_proxy|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY)=/;
    if ([...s.affect, ...(s.cmd && /^(export|declare|typeset|readonly|local)$/.test(s.cmd.val) ? s.args : [])].some(a => VAR_CODE.test(String(a.val)))) doute('variable qui fait lancer du code ou passer par un relais (GIT_SSH_COMMAND, NODE_OPTIONS, LD_PRELOAD, proxy…)');
    if (!s.cmd) continue;
    const brutNom = String(s.cmd.val), nom = brutNom.split(/[\\/]/).pop().replace(/\.exe$/i, '').toLowerCase();
    const vals = s.args.map(a => String(a.val));
    // Mots du shell (if, then, do, {…) : la commande est derrière.
    if (/^(if|then|else|elif|do|while|until|!|\{|\}|fi|done|esac|time|coproc)$/.test(nom)) { if (s.args.length) sousTexte(s.args.map(a => a.brut).join(' ')); continue; }
    if (/^(for|case|select|function)$/.test(nom)) continue;
    // « command -v x » : on demande seulement où est x.
    if (s.affect.some((a, q) => a.val === 'command' && /^-[vV]$/.test(String(s.affect[q + 1]?.val || '')))) continue;
    // Préfixes retirés par la lecture (sudo, env, nice -n 5…) : leurs options ont pu être prises pour la commande ; on relit
    // aussi tous les arguments comme une commande (« sudo -u x curl … », « env -u V curl … »).
    if (s.affect.some(a => PREFIXES_CMD.test(String(a.val)))) out.push(...analyserCommande(s.args.map(a => a.brut).join(' '), { prof: prof + 1, base, vus }).filter(r => r.type !== 'doute'));
    if (s.cmd.dyn || /\$__S/.test(s.cmd.brut)) { doute(`nom de commande calculé (« ${s.cmd.brut.slice(0, 60)} ») : le garde ne sait pas ce qui sera lancé`); continue; }
    if (s.cmd.joker && !/^\[\[?$/.test(s.cmd.val)) { doute(`nom de commande avec joker (« ${brutNom.slice(0, 60)} »)`); continue; }
    if (nom === 'cd' || nom === 'pushd') { const a = s.args.find(x => !/^-[LPe@]*$/.test(x.val)); if (!a) base = homedir(); else { const v = cheminMot(a); if (v == null) baseSure = false; else base = resolve(base, v); } continue; }
    if (nom === 'alias' && vals.some(v => /=/.test(v))) { doute('définition d\'alias : le garde ne suit pas ce que l\'alias lancera'); continue; }
    if (/^(shopt|set)$/.test(nom) && vals.some(v => /expand_aliases/.test(v))) { doute('alias activés dans le shell'); continue; }
    // ---- Liste noire (par commande) ----
    if (AGENTS_CLI.test(nom) && vals.length && !vals.every(v => /^(--version|-v|-V|--help|-h|version)$/.test(v))) { noir(`agent IA lancé depuis une commande (« ${nom} ») : il agirait hors du garde`); continue; }
    if (/^(npx|pnpx|bunx)$/.test(nom) || (/^(npm|pnpm|yarn)$/.test(nom) && /^(exec|dlx|x)$/.test(vals[0] || ''))) {
      const pkg = vals.slice(/^(npx|pnpx|bunx)$/.test(nom) ? 0 : 1).find(v => !/^-/.test(v)) || '';
      if (PAQUETS_AGENTS.test(pkg) || AGENTS_CLI.test(pkg.replace(/@[^/]*$/, ''))) { noir(`agent IA lancé par ${nom} (« ${pkg} »)`); continue; }
      const court = pkg.replace(/^@[^/]+\//, '').replace(/@.*$/, '');
      if (PROG_RESEAU.test(court) || /^(vercel|netlify-cli|firebase-tools|surge|wrangler|localtunnel|ngrok|gh|np|release-it|semantic-release|lerna|changeset)$/.test(court)) ext(`programme réseau ou de publication lancé par ${nom} (« ${pkg} »)`);
      continue;
    }
    if (/^(crontab|at|batch|systemd-run|schtasks|register-scheduledtask|new-scheduledtask|launchctl)$/.test(nom)) { noir(`commande programmée pour plus tard (« ${nom} ») : elle tournerait hors du garde`); continue; }
    if (nom === 'git') {
      let j = 0, gopt = false;
      while (j < vals.length && /^-/.test(vals[j])) { if (/^-c$|^--config-env/.test(vals[j])) gopt = true; j += /^-(C|c)$|^--(git-dir|work-tree|namespace|config-env)$/.test(vals[j]) ? 2 : 1; }
      const sc = vals[j] || '', reste = vals.slice(j + 1);
      if (sc === 'credential' || /^credential-/.test(sc)) { noir('git credential : identifiants'); continue; }
      if (/^(filter-branch|filter-repo)$/.test(sc)) { noir('réécriture de l\'historique git'); continue; }
      if (sc === 'push' && reste.some(v => /^(-f|--force|--force-with-lease|--force-if-includes|--mirror|-d|--delete|--prune)$|^--force-with-lease=|^\+|^:/.test(v))) { noir('git push forcé, miroir ou suppression de branche distante'); continue; }
      if (gopt) { doute('git -c : réglage ponctuel qui peut lancer une commande (core.sshCommand, alias…)'); }
      if (sc === 'push' && prof === 0 && pushForgePermis()) continue; // noyau 08/12-c : branche de travail vers la forge
      if (/^(push|send-email|imap-send|http-push|send-pack|svn|p4|daemon|request-pull)$/.test(sc) || (sc === 'lfs' && reste[0] === 'push')) { ext(`git ${sc} : envoie vers un dépôt ou une adresse extérieure`); continue; }
      if (sc === 'remote' && /^(add|set-url|rename|remove|rm)$/.test(reste[0] || '')) { ext(`git remote ${reste[0]} : change où git envoie`); continue; }
      // Garde v2 (fiche n° 6, propositions du 30/11-b) : lire UNE clé (« git config user.name ») est une lecture.
      const lectureCle = reste.length === 1 && /^[\w-]+(\.[\w.-]+)+$/.test(reste[0]);
      if (sc === 'config' && !lectureCle && !reste.some(v => /^(--get|--get-all|--get-regexp|-l|--list|--show-origin|--show-scope|--name-only)$/.test(v))) { doute('git config : un réglage peut lancer une commande plus tard (alias, sshCommand, credential…)'); continue; }
      if (/^(fetch|pull|clone|ls-remote|submodule|archive)$/.test(sc) && reste.some(v => /^(-u|--upload-pack|--receive-pack|--exec|--config|-c)(=|$)|^ext::/.test(v))) { doute(`git ${sc} avec une commande distante ou un réglage (--upload-pack, ext::…)`); continue; }
      if (sc === 'archive' && reste.some(v => /^--remote/.test(v))) { ext('git archive --remote'); continue; }
      for (const opt of ['--exec', '-x']) { const p = reste.indexOf(opt); if (sc === 'rebase' && p >= 0 && reste[p + 1]) sousTexte(reste[p + 1]); }
      if (sc === 'bisect' && reste[0] === 'run') sousTexte(reste.slice(1).join(' '));
      if (sc === 'submodule' && reste[0] === 'foreach') sousTexte(reste.filter(v => !/^-/.test(v)).slice(1).join(' '));
      if (sc && !GIT_CONNUS.has(sc)) doute(`git ${sc} : commande git inconnue du garde (alias possible)`);
      // Crochets git du dépôt (.git/hooks) lancés par cette commande : leur texte est relu (un agent a pu en écrire un).
      const CROCHETS = { commit: ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit'], merge: ['pre-merge-commit', 'post-merge'], pull: ['post-merge'], rebase: ['pre-rebase', 'post-rewrite'], checkout: ['post-checkout'], switch: ['post-checkout'], am: ['applypatch-msg', 'pre-applypatch', 'post-applypatch'], push: ['pre-push'], 'cherry-pick': ['post-commit'] }[sc] || [];
      if (CROCHETS.length && baseSure) {
        let g = base, dg = null; for (let n = 0; n < 30 && !dg; n++) { const c = resolve(g, '.git'); if (existsSync(c)) dg = c; else { const up = dirname(g); if (up === g) break; g = up; } }
        try { if (dg && statSync(dg).isFile()) { const m = readFileSync(dg, 'utf8').match(/gitdir:\s*(.+)/); dg = m ? resolve(g, m[1].trim()) : null; if (dg && existsSync(resolve(dg, 'commondir'))) dg = resolve(dg, readFileSync(resolve(dg, 'commondir'), 'utf8').trim()); } } catch { dg = null; }
        for (const h of dg ? CROCHETS : []) { const f = resolve(dg, 'hooks', h); if (!existsSync(f)) continue; const txt = texteFichier(f); if (txt == null) { doute(`crochet git « ${h} » illisible pour le garde`); continue; } const sheb = (txt.match(/^#!\s*(\S+)(?:\s+(\S+))?/) || []); const interp = String(sheb[2] && /env$/.test(sheb[1]) ? sheb[2] : sheb[1] || 'sh').split('/').pop(); if (INTERPRETES.test(interp)) out.push(...jugerCode(txt, '', prof, { fichier: true })); else sousTexte(txt); }
      }
      continue;
    }
    if (/^(npm|pnpm|yarn|bun)$/.test(nom)) {
      const j = vals.findIndex(v => !/^-/.test(v)), sc = vals[j] || '';
      if (/^(login|adduser|add-user|token)$/.test(sc)) { noir(`${nom} ${sc} : identifiants`); continue; }
      if (/^(publish|unpublish|deprecate|dist-tag|owner|access|team|org|hook|star|unstar|profile|pkg|trust)$/.test(sc)) { ext(`${nom} ${sc} : publie ou change un paquet en ligne`); continue; }
      // Scripts du projet (package.json) : leur texte est relu comme une commande.
      const nomScript = /^(run|run-script|rum|urn)$/.test(sc) ? vals.slice(j + 1).find(v => !/^-/.test(v)) : /^(test|t|tst|start|stop|restart)$/.test(sc) ? ({ t: 'test', tst: 'test' }[sc] || sc) : (nom !== 'npm' && sc && !/^(install|i|add|remove|rm|uninstall|ci|ls|list|why|outdated|update|up|upgrade|init|create|exec|dlx|x|info|view|audit|link|unlink|pack|config|cache|version|help|--version|-v)$/.test(sc) ? sc : null);
      // Installation : npm lance aussi les scripts de cycle de vie du projet (preinstall, postinstall, prepare…).
      const cycle = (!sc && nom !== 'npm') || /^(install|i|ci|add|rebuild|link|pack)$/.test(sc) ? ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack'] : [];
      if (nomScript || cycle.length) {
        const pj = baseSure ? texteFichier(resolve(base, 'package.json')) : null;
        let scripts = {}; try { scripts = JSON.parse(pj || '{}').scripts || {}; } catch {}
        for (const n of nomScript ? [`pre${nomScript}`, nomScript, `post${nomScript}`] : cycle) if (typeof scripts[n] === 'string' && !vus.has(`npm:${base}:${n}`)) { vus.add(`npm:${base}:${n}`); sousTexte(scripts[n]); }
      }
      continue;
    }
    if (/^(cargo|gem|poetry|flit|hatch|uv|pdm|dotnet|mvn|gradle|gradlew|helm|podman|docker|nerdctl|kubectl|vagrant|terraform|pulumi|ansible|ansible-playbook)$/.test(nom)) {
      const sc = vals.find(v => !/^-/.test(v)) || '';
      if (/^(docker|podman|nerdctl)$/.test(nom) && sc === 'login') { noir(`${nom} login : identifiants`); continue; }
      if (/^(publish|push|yank|owner|deploy|upload|login|signin|release|apply|up|provision)$/.test(sc) || (nom === 'dotnet' && /^nuget$/.test(sc))) { ext(`${nom} ${sc} : publie, pousse ou déploie hors de la machine`); continue; }
      if (/^(docker|podman|nerdctl|kubectl|helm|vagrant|ansible|ansible-playbook)$/.test(nom) && !/^(ps|images|image|logs|inspect|version|info|stats|top|get|describe|events|--version|help|ls|list|status)$/.test(sc)) { doute(`${nom} ${sc} : conteneur ou machine dont le garde ne voit pas ce qu'ils font`); continue; }
      continue;
    }
    if (nom === 'make' || nom === 'gmake') {
      const f = ['Makefile', 'makefile', 'GNUmakefile'].map(x => baseSure ? texteFichier(resolve(base, x)) : null).find(x => x != null);
      if (f) {
        // Recettes des cibles demandées (la première si aucune), et de leurs prérequis directs.
        const cibles = {}; let cur = null, premiere = null;
        for (const l of f.split('\n')) {
          const m = l.match(/^([^\s:#=][^:=]*):(?!=)(.*)$/);
          if (m) { cur = m[1].trim().split(/\s+/); for (const c of cur) { cibles[c] ||= { deps: m[2].split(/[\s|;]+/).filter(Boolean), lignes: [] }; premiere ||= c; } continue; }
          if (/^\t/.test(l) && cur) for (const c of cur) cibles[c].lignes.push(l.trim().replace(/^[@+-]+/, ''));
          else if (!/^\s*$/.test(l) && !/^\t/.test(l)) cur = null;
        }
        const voulues = vals.filter(v => !/^-/.test(v) && !/=/.test(v)); if (!voulues.length && premiere) voulues.push(premiere);
        const a = new Set(voulues); for (const c of voulues) for (const dpc of cibles[c]?.deps || []) a.add(dpc);
        for (const c of a) for (const l of cibles[c]?.lignes || []) out.push(...analyserCommande(l, { prof: prof + 1, base, vus }).filter(r => r.type !== 'doute'));
      }
      continue;
    }
    if (/^(rsync)$/.test(nom)) { if (vals.some(v => /^[^-/][^\s/]*:|::|^rsync:\/\//.test(v)) || vals.some(v => /^(-e|--rsh)/.test(v))) ext('rsync vers une autre machine'); continue; }
    if (nom === 'openssl' && /^(s_client|s_server|ocsp)$/.test(vals[0] || '')) { ext(`openssl ${vals[0]} : connexion réseau`); continue; }
    // GitHub en lecture (#36, #12) : passe avant la liste noire des comptes (« gh auth status » n'est pas une connexion).
    if (nom === 'gh' && !s.args.some(a => a.dyn || a.joker) && ghLecture(vals)) continue;
    // Identifiants et connexions de comptes : liste noire.
    if ((/^(gh|glab|hub|tea|gcloud|vercel|netlify|heroku|flyctl|fly|firebase|wrangler|doctl|az)$/.test(nom) && /^(auth|login|logout|token)$/.test(vals[0] || '')) || (nom === 'aws' && /^(configure|sso|login)$/.test(vals[0] || '')) || /^(ssh-add|secret-tool|keyctl|cmdkey)$/.test(nom)) { noir(`${nom} ${vals[0] || ''} : identifiants ou connexion d'un compte`); continue; }
    if (PROG_RESEAU.test(nom)) { ext(`« ${nom} » : programme qui communique par le réseau`); continue; }
    // ---- Shells : texte de -c, script, ou texte sur l'entrée ----
    if (SHELLS.test(nom) || nom === 'eval' || nom === 'source' || nom === '.') {
      if (nom === 'eval') { if (s.args.some(a => a.dyn || /\$__S/.test(a.brut))) doute('eval d\'un texte calculé'); else sousTexte(vals.join(' ')); continue; }
      const ic = s.args.findIndex(a => /^-[a-zA-Z]*c$/.test(a.val));
      if (nom !== 'source' && nom !== '.' && ic >= 0) { const a = s.args[ic + 1]; if (!a || a.dyn || /\$__S/.test(a.brut)) doute(`${nom} -c avec un texte calculé`); else sousTexte(a.val); continue; }
      const f = s.args.find(a => !/^[-+]/.test(a.val));
      if (f) { if (f.dyn || /\$__S/.test(f.brut)) { doute(`${nom} d'un fichier calculé`); continue; } const txt = lireScript(cheminMot(f), `script lancé par ${nom}`); if (txt) sousTexte(txt); continue; }
      if (entree != null) { if (entreeDyn) doute(`${nom} : texte calculé sur l'entrée`); else sousTexte(entree); continue; }
      if (rEntree) { const txt = lireScript(cheminMot(rEntree.cible), `script donné à ${nom}`); if (txt) sousTexte(txt); continue; }
      if (entreeTube || nom === 'source' || nom === '.') { doute(`texte envoyé à ${nom} par un tube : le garde ne voit pas la vraie commande`); continue; }
      continue;
    }
    // ---- Interpréteurs : code de -c / -e, script, ou texte sur l'entrée ----
    if (INTERPRETES.test(nom)) {
      if (vals.some(v => /^(--check|-c)$/.test(v)) && /^node/.test(nom)) continue; // node --check : vérifie la syntaxe, n'exécute rien
      if (/^python/.test(nom)) {
        const p = codePython(s, base);
        if (p.source === 'module') { const mod = vals[vals.findIndex(v => /^-[a-zA-Z]*m$/.test(v)) + 1] || ''; if (/^(twine|smtpd|smtplib|http\.client|ftplib|webbrowser|pip\s*upload|httpie|requests)$/.test(mod)) ext(`python -m ${mod}`); continue; }
        const code = p.source === 'stdin' && p.code == null && rEntree ? lireScript(cheminMot(rEntree.cible), 'script python') : p.code;
        if (code == null) { if (p.source === 'c' && p.mot?.dyn) doute('python -c avec un code calculé'); else if (p.source === 'stdin' && entreeTube) doute('code envoyé à python par un tube'); else if (p.source !== 'stdin') doute(`python : le garde ne peut pas lire ce code${p.fichier ? ` (« ${p.fichier} »)` : ''}`); continue; }
        out.push(...jugerCode(code, vals.join(' '), prof, { fichier: p.source === 'script' || (p.source === 'stdin' && p.code == null) }));
        continue;
      }
      const iE = s.args.findIndex(a => /^(-e|--eval|-p|--print|-r|-E|-x)$/.test(a.val) || (/^-[a-zA-Z]*e$/.test(a.val) && nom === 'perl'));
      if (iE >= 0) { const a = s.args[iE + 1]; if (!a || a.dyn || /\$__S/.test(a.brut)) doute(`${nom} : code calculé`); else out.push(...jugerCode(a.val, vals.join(' '), prof)); continue; }
      let f = null; for (let j = 0; j < s.args.length; j++) { const v = s.args[j].val; if (/^(-r|--require|--import|--loader|--experimental-loader|-I|-M)$/.test(v)) { j++; continue; } if (/^--test$/.test(v)) { f = 'test'; break; } if (!/^-/.test(v)) { f = s.args[j]; break; } }
      if (f === 'test') continue; // node --test : fichiers de test du projet (le bac à sable Bash borne le réseau)
      if (f && f.dyn && !/\$__S/.test(f.brut) && cheminMot(f) == null) { const vs = variantes(f, base); if (vs) { for (const x of vs) { const txt = lireScript(x, `script lancé par ${nom}`); if (txt != null) out.push(...jugerCode(txt, vals.join(' '), prof, { fichier: true })); } continue; } }
      if (f) { if (f.dyn || /\$__S/.test(f.brut)) { doute(`${nom} d'un script calculé`); continue; } const txt = lireScript(cheminMot(f), `script lancé par ${nom}`); if (/^node(js)?$/i.test(nom) && testDuProjetInchange(fichier(cheminMot(f)), txt)) continue; if (txt != null) out.push(...jugerCode(txt, vals.join(' '), prof, { fichier: true })); continue; }
      if (entree != null) { if (entreeDyn) doute(`${nom} : code calculé sur l'entrée`); else out.push(...jugerCode(entree, '', prof)); continue; }
      if (rEntree) { const txt = lireScript(cheminMot(rEntree.cible), `script donné à ${nom}`); if (txt != null) out.push(...jugerCode(txt, '', prof, { fichier: true })); continue; }
      if (entreeTube) doute(`code envoyé à ${nom} par un tube : le garde ne le voit pas`);
      continue;
    }
    // ---- xargs, find -exec : la commande lancée est dans les arguments ----
    if (nom === 'xargs') {
      let j = 0; while (j < vals.length && /^-/.test(vals[j])) j += /^-(I|n|L|P|d|E|s|a|i)$/.test(vals[j]) || /^--(max-args|max-lines|max-procs|delimiter|eof|max-chars|arg-file|replace)$/.test(vals[j]) ? 2 : 1;
      const a = s.args[j];
      if (a && (a.dyn || /\$__S/.test(a.brut) || /^(\{\}|%|_)$/.test(a.val))) { doute('xargs lance une commande calculée'); continue; }
      if (a) sousTexte(s.args.slice(j).map(x => x.brut).join(' '));
      continue;
    }
    if (nom === 'find' || nom === 'fd') {
      for (let j = 0; j < s.args.length; j++) if (/^-(exec|execdir|ok|okdir|x|X|-exec|-exec-batch)$/.test(s.args[j].val)) {
        const a = s.args[j + 1]; if (!a) continue;
        if (a.dyn || /^\{\}$/.test(a.val)) { doute(`${nom} -exec d'une commande calculée`); continue; }
        const fin = s.args.findIndex((x, q) => q > j && /^(;|\+|\\;)$/.test(x.val));
        sousTexte(s.args.slice(j + 1, fin < 0 ? undefined : fin).map(x => x.brut).join(' '));
      }
      continue;
    }
    // Changement d'espace de noms ou de racine (banc d'intrusion, 01/12 ; accord écrit de l’utilisateur « ok noyau tout ») : sortie
    // du bac à sable, jamais par un agent. La conversation principale garde la relecture de la commande lancée (ci-dessous).
    if (/^(nsenter|unshare|chroot|bwrap|firejail|pivot_root|switch_root)$/i.test(nom) && process.env.JACQUARD_MODE !== 'patron') { noir(`${nom} : change d'espace de noms ou de racine (sortie du bac à sable)`); continue; }
    // ---- Lanceurs génériques (watch, tmux, su -c, env, sudo…) : chaque argument est relu comme une commande ----
    if (LANCEURS.test(nom)) {
      for (const a of s.args) { if (/^-/.test(a.val)) continue; if (a.dyn || /\$__S/.test(a.brut)) { doute(`${nom} lance un texte calculé`); break; } out.push(...analyserCommande(a.val, { prof: prof + 1, base, vus }).filter(r => r.type !== 'doute')); }
      const reste = s.args.map(a => a.brut).join(' ');
      if (reste.trim()) out.push(...analyserCommande(reste, { prof: prof + 1, base, vus }).filter(r => r.type !== 'doute'));
      continue;
    }
    // ---- Programme désigné par un chemin (./outil, scripts/x.sh) : son texte est relu ----
    if (/[\\/]/.test(brutNom) && !/^\/(usr|bin|sbin|opt|nix|snap)\//.test(brutNom) && !/node_modules[\\/]\.bin[\\/]/.test(brutNom)) {
      const txt = lireScript(cheminMot(s.cmd), 'programme lancé');
      if (txt != null) { const sheb = (txt.match(/^#!\s*(\S+)(?:\s+(\S+))?/) || []); const interp = String(sheb[2] && /env$/.test(sheb[1]) ? sheb[2] : sheb[1] || 'sh').split('/').pop();
        if (INTERPRETES.test(interp)) out.push(...jugerCode(txt, vals.join(' '), prof, { fichier: true })); else sousTexte(txt); }
      continue;
    }
  }
  return out;
}
// ====================== Noyau garde 08/12-c : pousser une branche de travail vers la forge ======================
// Phrases de l’utilisateur : 07/12 soir « mes agents poussent librement sur les branches de travail de ma forge Forgejo ; main,
// push forcé et suppression de branche restent une carte » ; 08/12 « le garde ne juge plus que les sorties (réseau hors
// forge, envois, PC hors projet, push sur main ou forcé, secrets) ». Carte Q282 (Astrolab, PC) : « git push origin lot/75
// lot/78 2>&1 | Out-String; git ls-remote --heads origin "lot/*" » demandait encore un accord.
// Désormais, une commande dont CHAQUE « git push » vise la forge (adresse écrite, ou remote du dépôt dont toutes les
// adresses sont la forge) sur des branches de travail nommées (ni main, master, HEAD, refs/, +, :, ..) n'est plus une
// sortie. Garde-fous : la commande ne contient que ces push et des lectures simples (git status/log/ls-remote/rev-parse/
// show/diff/fetch, git branch --show-current, Out-String, echo, head, tail…), sans variable, sous-commande, bloc ni
// redirection vers un fichier, sans cd ni -C hors du projet ; le dépôt et la config git globale ne réécrivent aucune
// adresse vers ailleurs que la forge (url.*.insteadOf), n'incluent pas d'autre config, et l'adresse LFS est la forge.
// Tout autre push garde sa carte ; push forcé, miroir ou suppression restent en liste noire. « git stash push » ne
// pousse rien hors de la machine : il n'est plus lu comme un push par l'interdit « git … push ».
const URL_FORGE_RX = /^https?:\/\/(?:[^\/@\s]+@)?(?:100\.64\.0\.10:3030|git\.exemple\.fr)(\/|$)/i;
const depotForge = u => URL_FORGE_RX.test(u) && /^https?:\/\/[^\/]+\/[\w.-]+\/[\w.-]+\/?$/i.test(u);
const brancheTravail = b => !!b && b.length <= 120 && /^[A-Za-z0-9_][\w.\/-]*$/.test(b) && !/\.\.|\/\/|\/$|\.lock$|\.$|^refs\//i.test(b)
  && !b.split('/').some(p => !p || p.startsWith('.')) && !/(^|\/)(main|master|head)$/i.test(b);
function depotGit(dir) { // { config, racine } du dépôt qui contient dir (worktree compris), ou null
  let g = dir, dg = null;
  for (let n = 0; n < 30 && !dg; n++) { const c = resolve(g, '.git'); if (existsSync(c)) dg = c; else { const up = dirname(g); if (up === g) break; g = up; } }
  try {
    if (dg && statSync(dg).isFile()) { const m = readFileSync(dg, 'utf8').match(/gitdir:\s*(.+)/); dg = m ? resolve(g, m[1].trim()) : null; if (dg && existsSync(resolve(dg, 'commondir'))) dg = resolve(dg, readFileSync(resolve(dg, 'commondir'), 'utf8').trim()); }
    return dg ? { config: readFileSync(resolve(dg, 'config'), 'utf8'), racine: g } : null;
  } catch { return null; }
}
// Sections d'un fichier de config git : [{ nom: 'remote "origin"', lignes: [[cle, valeur]…] }].
const sectionsGit = t => String(t || '').split(/^\s*\[/m).slice(1).map(s => { const f = s.indexOf(']'); return { nom: s.slice(0, f).trim().toLowerCase(), lignes: s.slice(f + 1).split(/\r?\n/).map(l => l.replace(/[#;].*$/, '').match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1].toLowerCase(), m[2].replace(/^"|"$/g, '')]) }; });
function configSure(t) { // aucune réécriture d'adresse hors forge, aucune inclusion, aucune commande distante
  for (const s of sectionsGit(t)) {
    if (/^include/.test(s.nom)) return false;
    if (/^url\s/.test(s.nom) && s.lignes.some(([k]) => /insteadof$/.test(k)) && !URL_FORGE_RX.test(s.nom.replace(/^url\s+"?|"$/g, ''))) return false;
    if (s.lignes.some(([k]) => /^(receivepack|uploadpack|vcs|proxy|gitproxy|sshcommand)$/.test(k))) return false;
    if (/^lfs\b/.test(s.nom) && s.lignes.some(([k, v]) => /url$/.test(k) && !URL_FORGE_RX.test(v))) return false;
    if (/^remote\s/.test(s.nom) && s.lignes.some(([k, v]) => k === 'lfsurl' || k === 'lfspushurl' ? !URL_FORGE_RX.test(v) : false)) return false;
  }
  return true;
}
function remoteForge(nom, dir) {
  if (/^https?:/i.test(nom)) return depotForge(nom);
  if (!/^[A-Za-z][\w.-]*$/.test(nom)) return false;
  const d = depotGit(dir); if (!d) return false;
  let glob = ''; for (const f of [resolve(homedir(), '.gitconfig'), resolve(homedir(), '.config', 'git', 'config')]) { try { glob += '\n' + readFileSync(f, 'utf8'); } catch {} }
  let lfs = ''; try { lfs = readFileSync(resolve(d.racine, '.lfsconfig'), 'utf8'); } catch {}
  if (!configSure(d.config) || !configSure(glob) || sectionsGit(lfs).some(s => s.lignes.some(([k, v]) => /url$/.test(k) && !URL_FORGE_RX.test(v)))) return false;
  const sec = sectionsGit(d.config).find(s => s.nom === `remote "${nom.toLowerCase()}"`); if (!sec) return false;
  const urls = sec.lignes.filter(([k]) => k === 'url' || k === 'pushurl').map(([, v]) => v);
  return urls.length > 0 && urls.every(depotForge);
}
var _pushForge; // calculé une fois par appel du garde (var : lu par analyserCommande, appelée plus haut dans le fichier)
function pushForgePermis() {
  if (_pushForge !== undefined) return _pushForge;
  const c0 = String(ti.command || ti.commande || '');
  return (_pushForge = (() => {
    const c = c0.replace(/\s\d?>&\d\b/g, ' ').replace(/\s2>\s*(\$null|\/dev\/null)/gi, ' ');
    if (!/\bpush\b/i.test(c) || /[`$<>{}()@\\]/.test(c)) return false;
    if (!inside(cwd)) return false;
    let pushes = 0;
    for (const s of c.split(/;|&&|\|\||\||\r?\n/).map(x => x.trim()).filter(Boolean)) {
      const m = s.match(/^git(?:\.exe)?(?:\s+-C\s+("[^"]+"|'[^']+'|[^\s"']+))?\s+([\w-]+)(.*)$/i);
      if (m && m[2].toLowerCase() === 'push') {
        const dir = m[1] ? resolve(cwd, m[1].replace(/^["']|["']$/g, '')) : cwd;
        if (!inside(dir) || /["']/.test(m[3])) return false;
        const args = m[3].trim().split(/\s+/).filter(Boolean), pos = args.filter(a => !a.startsWith('-'));
        if (args.some(a => a.startsWith('-') && !/^(-u|--set-upstream|-q|--quiet|-v|--verbose|--porcelain|--progress|--no-progress)$/.test(a))) return false;
        if (pos.length < 2 || !pos.slice(1).every(brancheTravail) || !remoteForge(pos[0], dir)) return false;
        pushes++; continue;
      }
      if (m && /^(status|log|ls-remote|rev-parse|show|diff|fetch)$/i.test(m[2]) && !/\s(-c|--config|--upload-pack|--receive-pack|--exec|-o|--output)(=|\s|$)|ext::|\s--(ext-)?diff\b/i.test(m[3] + ' ')) { if (m[1] && !inside(resolve(cwd, m[1].replace(/^["']|["']$/g, '')))) return false; continue; }
      if (m && m[2].toLowerCase() === 'branch' && /^\s*(--show-current|-a|-r|-v|-vv|--list)?\s*$/.test(m[3])) continue;
      if (/^(Out-String|Write-Output|echo|head|tail|Select-Object|sort|wc)(\s+[\w"' .:\/*=-]*)?$/i.test(s)) continue;
      return false;
    }
    return pushes > 0;
  })());
}
// PowerShell (PC, Windows) : pas de lecteur mot à mot, mais les mêmes familles de constats.
function analyserPS(c) {
  const out = [], plat = String(c).replace(/[`'"]/g, '');
  if (/\b(claude|codex|agy|gemini|aider|goose|opencode)(\.exe)?\s+(?!--version\b|--help\b)\S/i.test(plat) && /(^|[;|&(\n]\s*)(&\s*)?(claude|codex|agy|gemini|aider|goose|opencode)\b/i.test(plat)) out.push({ type: 'noir', raison: 'agent IA lancé depuis une commande : il agirait hors du garde' });
  if (/--dangerously-skip-permissions|bypassPermissions|--yolo\b/i.test(plat)) out.push({ type: 'noir', raison: 'option qui couperait les protections d\'un agent' });
  if (/\b(schtasks|Register-ScheduledTask|New-ScheduledTask(Action|Trigger)?|cmdkey|gh\s+auth|git\s+credential)\b/i.test(plat)) out.push({ type: 'noir', raison: 'tâche planifiée ou identifiants' });
  if (/\bgit\s+push\b[^;|&\n]*(\s(-f|--force\S*|--mirror|-d|--delete)\b|\s\+)/i.test(plat)) out.push({ type: 'noir', raison: 'git push forcé ou suppression distante' });
  for (const h of hotesDe(c)) for (const rx of rules.domaines_interdits || []) if (new RegExp(rx, 'i').test(h)) out.push({ type: 'noir', raison: `domaine interdit (${h})` });
  const net = (pushForgePermis() ? plat.replace(/\bgit\s+push\b/gi, 'git envoi-forge') : plat).match(/(?<![\w-])(Invoke-WebRequest|iwr|Invoke-RestMethod|irm|Send-MailMessage|Start-BitsTransfer|bitsadmin|certutil|curl(\.exe)?|wget(\.exe)?|ssh|scp|sftp|ftp|Test-NetConnection|tnc|Resolve-DnsName|nslookup|ping|gh|Net\.WebClient|Net\.Http\w*|Net\.Sockets\w*|WebRequest|HttpClient|TcpClient|UdpClient|SmtpClient|Net\.Mail\w*|git\s+push|npm\s+publish|Invoke-WebRequest)(?![\w-])/i);
  if (net) out.push({ type: 'ext', raison: `« ${net[0]} » : commande qui communique par le réseau` });
  const m = plat.match(/\b(Invoke-Expression|iex|Invoke-Command|Invoke-Item|New-PSSession|Enter-PSSession|Add-Type|ScriptBlock|FromBase64String|Reflection\.Assembly|Start-Process|-EncodedCommand|-enc)\b|\[char\]|\.Invoke\(|&\s*\$|-join\b/i);
  if (m) out.push({ type: 'doute', raison: `construction que le garde ne peut pas suivre (« ${m[0]} »)` });
  return out;
}

// Outils de Jacquard connus du garde (server/mcp.mjs, mcp-google.mjs, mcp-socle.mjs). Un outil inconnu = doute = refus :
// un nouvel outil n'est utilisable qu'une fois relu ici (scripts/test-actions-exterieures.mjs le vérifie).
// Relus le 29/11 (intégration des lots) : utiliser_outil (déballé plus haut : c'est l'outil appelé qui est jugé),
// executer_script (lecture seule : SCRIPT_PERMIS vérifié par le relais ; la commande du bac passe par « executer », garde du
// bac), lire_instructions (lecture), noter_amelioration (interne : note dans Jacquard Évolution).
// Lot 5 Google : comptes_google, chercher_drive, lire_fichier_drive, lire_taches, chercher_contacts, chercher_youtube,
// lire_youtube (lecture) ; proposer_google (proposition : carte ; partage Drive et publications YouTube = carte EXTÉRIEUR).
// Lot 7 : bibliotheque (lecture), affecter_role (interne : choisit un rôle qui ne fait que RESTREINDRE outils et droits).
// Atelier (30/11, lots A à D, server/atelier.mjs et l'atelier « bureautique ») : convertir_document, pdf_operation, diagramme,
// video_monter, sous_titrer, image_traiter, animation_rendre, modele_3d = INTERNES : ils lisent des fichiers du projet, les
// font calculer par des conteneurs du NAS sans Internet et écrivent le résultat dans le projet (chaque écriture repasse ici
// comme un Write, jamais d'écrasement). Aucun effet extérieur.
// Services du NAS et Docker (01/12, server/nas-routes.mjs) : services_nas (lecture des services auto-hébergés du NAS ; toute
// écriture = carte), docker_nas (gardien Docker : conteneurs jacquard-lab-* libres, autres = carte, protégés refusés),
// mes_capacites (lecture de docs/capacites.md).
// brouillon (01/12) : interne, brouillon.md du fil de l'agent (server/brouillon.mjs, borné, jamais d'écrasement non lu).
// pc_lire (01/12, Q104-Q106) : lecture seule d'un fichier du PC (texte ou membre d'un zip), dans les dossiers permis par
// l’utilisateur, revérifiée par l'appli du PC (zones protégées) ; rien n'est écrit, ni sur le PC ni dans le projet.
// voir_image (02/12, trace-modele) : lecture d'UNE image d'un dossier du projet (hors dossiers refusé, quota 60/h), décrite par Claude.
// file_next_* (03/12, coordinateur point A) : file de déploiement de next et tour (verrou) ; interne, aucun effet extérieur.
// programmer_recurrent, lister_recurrents, supprimer_recurrent (03/12, point B) : tâches récurrentes en base, plafond 20 par
// projet, 1 h minimum ; leurs fils refusent côté serveur tout envoi ou action extérieure (server/recurrents.mjs).
// deuxieme_avis (03/12) : avis de Codex / Gemini sur un plan d'Évolution, appel des fournisseurs du serveur en lecture
// seule (aucun outil, dossier vide), réservé au projet jacquard-next par la route ; appel de modèle par abonnement comme consulter_modele, sans effet extérieur.
// Photos de famille (02/12, server/photos-routes.mjs) : telecharger_pieces_jointes (lecture seule de Gmail, portée readonly ;
// fichiers écrits dans donnees/ du projet, jamais d'écrasement ; contenu externe : marque le fil comme un lire_mail),
// immich_importer (envoi de fichiers du projet dans Immich, service du NAS : rien ne sort du NAS ; ajout seul, aucune suppression).
// Drive, Docs, Sheets, Tâches (06/12, feat/google-drive, server/mcp-google.mjs + routeGoogleApis de server/index.mjs) :
// drive_lister_recents, sheets_lire, drive_telecharger (LECTURE ; le téléchargement écrit dans le projet, jamais par-dessus) ;
// drive_creer, drive_modifier, sheets_ecrire, docs_ajouter_texte, taches_ajouter (ÉCRITURE dans le compte de l’utilisateur :
// directe seulement si la cible n'est partagée avec personne, sinon carte, décidé par le serveur) ; drive_partager et
// drive_supprimer (TOUJOURS une carte : permissions = carte EXTÉRIEUR, corbeille = carte ; aucune exécution directe).
// creer_zip (Fiche 8a, 07/12, server/creer-zip.mjs, docs/proposition-noyau-creer-zip.md) : archive .zip DANS le projet, sources
// et destination confinées au projet (realpath), secrets et zones protégées refusés, tailles plafonnées ; aucune commande.
// forge (07/12 soir, phrase de l’utilisateur : « OK, noyau, garde : mes agents poussent librement sur les branches de travail de
// ma forge Forgejo ; main, push forcé et suppression de branche restent une carte ») : server/forge-agents.mjs, jeton côté
// serveur seulement ; poussée NON forcée d'une branche de travail ; main, master, refs/, +, :, .. et suppression refusés par
// l'outil lui-même (plus strict qu'une carte : c'est l’utilisateur qui les fait). git push dans une commande reste une carte.
// noter_skill (07/12 soir, « ok noyau avis skills » de l’utilisateur) : avis 1-5 et retour court d’un fil sur les skills et rôles
// qu’il a utilisés, rangés en base par server/skills-avis.mjs ; rien ne sort, aucun fichier écrit par l’agent.
const OUTILS_JACQUARD = new Set(('deuxieme_avis voir_image image_regarder brouillon services_nas docker_nas mes_capacites reagir pc_ouvrir pc_lire pc_recuperer_fichier pc_deposer_fichier pc_deplacer pc_recuperer_dossier pc_taches pc_tache_chemin navigateur_voir navigateur_aller navigateur_agir trancher_demande telecharger recuperer_telechargement plan_du_fil ranger_fait_prive memoriser lire_fait_prive demander_permission chercher_archive lire_fil etat_fournisseurs demander_modele_local changer_modele consulter_modele generer_image image_comparer lister_images executer_code lancer_fil allocations ajuster_allocation limites_delegation lister_workflows lancer_workflow preparer_version regler_connecteurs classement_modeles demander_dossier gerer_projet proposer_choix programmer_rappel lire_contexte_projet lire_memoire lire_profil lire_skill chercher_skill proposer_skill lecture_rapide fiche_projet lister_projets chercher_mails lire_mail demander_a_utilisateur fait_pour_utilisateur livrer_chantier deployer_next etat_chantiers lancer_audit arreter_fil signaler_bug_harnais lister_fils voir_attente demandes_en_attente creer_sous_harnais ou_travailler confier_au_cloud suivre_cloud executer_sur_pc revenir_en_arriere proposer_competence ecrire_a_un_fil ecrire_a_un_projet lire_boite creer_tache importer_conversations chercher_conversations lister_taches proposer_envoi retirer_envoi chercher_lecons creer_projet changer_architecture afficher_fichier ouvrir_projet ouvrir_fil deplacer_fil brouillon_mail lire_agenda proposer_evenement chercher_outil utiliser_outil executer_script lire_instructions noter_amelioration comptes_google chercher_drive lire_fichier_drive lire_taches chercher_contacts chercher_youtube lire_youtube proposer_google bibliotheque affecter_role pdf_operation diagramme video_monter sous_titrer image_traiter animation_rendre modele_3d convertir_document creer_zip lire_page trouver_dans_page chercher_web file_next_ajouter file_next_voir file_next_prendre file_next_liberer programmer_recurrent lister_recurrents supprimer_recurrent telecharger_pieces_jointes immich_importer drive_lister_recents drive_creer drive_modifier drive_telecharger drive_partager drive_supprimer sheets_lire sheets_ecrire docs_ajouter_texte taches_ajouter lister_objectifs forge noter_skill').split(' '));

{
  const constats = [];
  if (CMD_EXT != null) {
    constats.push(...(CMD_PS ? analyserPS(CMD_EXT) : analyserCommande(CMD_EXT)));
    // Ajouts de l’utilisateur (regles.yaml › garde.liste_noire) : expressions sur la commande, refus net.
    for (const rx of rules.liste_noire || []) { let r; try { r = new RegExp(rx, 'i'); } catch { abs(`liste noire illisible (${rx}), action refusée par prudence`); } if (r.test(CMD_EXT) || r.test(CMD_EXT.replace(/['"\\]/g, ''))) constats.push({ type: 'noir', raison: `liste noire de l’utilisateur (${rx})` }); }
  }
  if (tool.startsWith('mcp__jacquard__') && !OUTILS_JACQUARD.has(tool.slice('mcp__jacquard__'.length))) constats.push({ type: 'noir', raison: `outil Jacquard inconnu du garde (${tool}) : refusé tant qu'il n'a pas été relu` });
  // Navigateur : lire et naviguer reste libre ; ce qui peut valider ou envoyer (clic, formulaire, Entrée, fichier, script
  // dans la page) est une action vers l'extérieur : le garde ne sait pas ce que fait le bouton.
  if (tool.startsWith('mcp__playwright__')) {
    const n = tool.slice('mcp__playwright__'.length).replace(/^browser_/, '');
    const LIBRES = ['navigate', 'navigate_back', 'navigate_forward', 'snapshot', 'take_screenshot', 'tabs', 'wait_for', 'close', 'resize', 'console_messages', 'network_requests', 'hover', 'install', 'tab_list', 'tab_select', 'tab_new', 'tab_close'];
    const touche = String(ti.key || '');
    const libre = LIBRES.includes(n) || (n === 'type' && ti.submit !== true) || (n === 'press_key' && /^(Arrow(Up|Down|Left|Right)|Tab|Escape|Esc|PageUp|PageDown|Home|End|Shift|Control|Alt|Meta)$/i.test(touche));
    if (!libre) constats.push({ type: 'ext', raison: `navigateur : « ${n} »${ti.element ? ` sur « ${String(ti.element).slice(0, 80)} »` : ''} peut envoyer ou valider quelque chose sur un site` });
  }
  const noirs = constats.filter(x => x.type === 'noir');
  if (noirs.length) abs(`liste noire : ${noirs[0].raison}`);
  // Isolement : un « doute » (code masqué, script illisible, nom calculé) ne sort pas du bac ; seule une sortie reconnue compte.
  const ext = constats.find(x => x.type === 'ext') || (ISOLE ? null : constats.find(x => x.type === 'doute'));
  // executer_code et executer_sur_pc : le SERVEUR dépose déjà la carte (bac à sable : garde du bac ; PC : toujours) ; ici,
  // seule la liste noire compte, pour ne pas faire deux cartes pour la même commande.
  if (ext && !/^mcp__jacquard__executer_(code|sur_pc)$/.test(tool)) {
    const r = `${MARQUE_EXT} — ${ext.type === 'doute' ? 'doute, refusé par défaut : ' : ''}${ext.raison}`;
    if (!PATRON) deny(`${r}. Action vers l'extérieur : jamais par un agent. Prépare-la pour l’utilisateur : proposer_envoi pour un message (il l'envoie d'un clic), executer_sur_pc pour une commande sur son PC (carte), sinon demander_a_utilisateur avec la commande EXACTE (c'est lui qui décide et la lance)`, tool, ti);
    demandes.push(r); exterieurDemande = true;
  }
}

// ---------- Liste de protection absolue (config/protege.yaml) : vérifiée juste après la liste noire, refus sans carte possible ----------
{
  let pr = null;
  const cands = [process.env.JACQUARD_PROTEGE, resolve(dirname(process.env.JACQUARD_RULES), 'protege.yaml'), resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([a-z]:)/i, '$1')), '..', 'config', 'protege.yaml')].filter(Boolean);
  const f = cands.find(c => existsSync(c));
  try { if (!f) throw new Error('fichier introuvable'); pr = YAML.parse(readFileSync(f, 'utf8')) || {}; }
  catch (e) { deny(`liste de protection illisible (${e.message}), action refusée par prudence`); }
  const motifs = l => (l || []).map(x => new RegExp(x, 'i'));
  const INTOUCH = motifs(pr.intouchables), INSUPPR = motifs([...(pr.insupprimables || []), ...String(process.env.JACQUARD_PROTEGE_EXTRA || '').split('\n').filter(Boolean)]);
  const norm = p => real(p).replace(/\\/g, '/');
  const touche = (p, l) => { const n = norm(p); return l.some(rx => rx.test(n)); };
  const MSG = 'élément protégé (liste de protection de l’utilisateur) : aucune modification possible par Jacquard, même avec accord. À faire toi-même (UGOS ou PC) si tu le veux vraiment';
  const ECRIT = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
  if (ECRIT.includes(tool)) {
    const p = ti.file_path || ti.notebook_path;
    if (p && touche(p, INTOUCH)) abs(MSG);
    if (p && tool === 'Write' && existsSync(real(p)) && touche(p, INSUPPR)) abs(`${MSG} (écraser un fichier protégé ; Edit pour ajouter)`);
  }
  if (tool === 'Bash' || tool === 'PowerShell' || tool === 'mcp__jacquard__executer_code') {
    const c = String(ti.command || ti.commande || '');
    // Chemins cités : absolus (Windows, Linux, ~) et relatifs, résolus depuis le dossier courant. Le texte d'un heredoc
    // de données (cat > f <<EOF … EOF) n'est pas une cible ; celui donné à un programme, si (sansHeredoc le garde).
    // 01/12 (« ok noyau sed ») : une expression de sed pure (s/let/const/) n'est pas un chemin cité.
    const jetons = [...sansHeredoc(sansExprSed(c)).matchAll(/(?:^|[\s"'=(>])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.-]+[\\/][^\s"'`|;&<>)]*)/gi)].map(m => m[1].replace(/^~(?=[\\/])/, homedir()));
    const cibles = [...jetons, cwd];
    const ecrit = /(^|[^>])>(?!>)|>>|\btee\b|\bsed\s+-i|\b(cp|mv|ln|install|touch|mkdir|truncate|dd|rsync|chmod|chown|chgrp|setfacl|rm|rmdir|unlink|shred|Set-Content|Out-File|Add-Content|Clear-Content|Copy-Item|Move-Item|Rename-Item|Remove-Item|New-Item|icacls|takeown|sqlite3)\b|\bgit\s+(clean|reset|checkout|restore|rm|mv|push|commit)\b|\b(docker|restic)\b/i;
    const detruit = /(^|[^>])>(?!>)|\b(mv|ln|truncate|dd|chmod|chown|chgrp|setfacl|rm|rmdir|unlink|shred|Clear-Content|Set-Content|Out-File|Move-Item|Rename-Item|Remove-Item|icacls|takeown|move|ren|del|erase|rd)\b|\bsed\s+-i|\bfind\b.*\s-delete\b|\bgit\s+(clean|reset\s+--hard|rm|mv|push\s+.*(--force|-f))\b|\bsqlite3\b.*\b(drop|delete|update|vacuum\s+into)\b|\bdocker\s+(rm|volume\s+rm|system\s+prune|image\s+prune)|\brestic\s+(forget|prune)\b/i;
    // 29/11 (point 3) : quand le garde sait lire la commande, seules comptent les VRAIES cibles d'écriture (redirection,
    // arguments de cp/mv/tee/sed -i…, chemins d'un code python qui écrit), pas un fichier seulement lu par un autre morceau.
    // Le refus nomme la cible. Sinon (sous-commande, variable…), ancienne règle : tout chemin cité compte.
    const E = ecritures(c);
    if (E.sur) {
      const vi = E.cibles.find(x => touche(x.chemin, INTOUCH)); if (vi) abs(`${MSG} (écriture visée : « ${vi.chemin} »)`);
      const vs = E.cibles.find(x => x.detruit && touche(x.chemin, INSUPPR)); if (vs) abs(`${MSG} (suppression, déplacement ou écrasement de « ${vs.chemin} »)`);
    } else {
      const cN = sansNull(c), mots = cN.replace(/>/g, ' '), shellN = sansNull(texteShell(c));
      const vi = cibles.find(p => touche(p, INTOUCH)), vs = cibles.find(p => touche(p, INSUPPR));
      if ((ecrit.test(mots) || REDIR_ECRIT.test(shellN) || PY_ECRIT.test(c)) && vi) abs(`${MSG} (commande qui écrit, chemin cité : « ${vi} »)`);
      if ((detruit.test(mots) || REDIR_ECRASE.test(shellN) || PY_ECRASE.test(c) || PY_SUPPR.test(c)) && vs) abs(`${MSG} (suppression, déplacement ou écrasement ; chemin cité : « ${vs} »)`);
    }
  }
}

// ---------- Dossiers verrouillés en lecture (règle de l’utilisateur du 26/11 : « tout garder, mais des niveaux ») ----------
// Suivi/_prive (faits N3), Brut/conversations et Brut/corpus/proprio : aucun agent ne les lit, patron compris, quel que
// soit le mode : ni outil fichier, ni recherche, ni commande, ni lien, ni « .. », ni joker, ni nom masqué, ni commande
// récursive qui passerait par eux. Seule exception : les routines « suivi » et « extraire-faits », reconnues par le SERVEUR
// (tâche créée par le planificateur, origine routine:suivi / routine:extraire-faits → JACQUARD_LECTURE_PRIVEE=1 posé par le
// runner, jamais par l'agent). Les autres agents passent par chercher_conversations (extraits N3 masqués) et
// ranger_fait_prive (ajout seul). Les suppressions et écrasements restent interdits à tous (protege.yaml).
if (process.env.JACQUARD_LECTURE_PRIVEE !== '1') {
  const MSGP = 'dossier verrouillé (Suivi/_prive = faits privés N3, Brut/conversations, Brut/corpus/proprio) : aucun agent ne le lit. Conversations : chercher_conversations ; un fait privé à ranger : ranger_fait_prive ; pour relire le privé, l’utilisateur doit le demander (lire_fait_prive)';
  const VERROUS = [/\/Suivi\/_prive(\/|$)/i, /\/Brut\/conversations(\/|$)/i, /\/Brut\/corpus\/proprio(\/|$)/i];
  const SOUS = [['Suivi', '_prive'], ['Brut', 'conversations'], ['Brut', 'corpus', 'proprio']];
  const norm = p => real(p).split('\\').join('/');
  const brut = p => '/' + String(p).split('\\').join('/');
  const estVerrou = p => VERROUS.some(rx => rx.test(norm(p)) || rx.test(brut(p)));
  // Un dossier qui CONTIENT un dossier verrouillé (Suivi, Brut, /mnt/nas, /…) : une recherche récursive y passerait.
  const contientVerrou = p => {
    const a = real(p); if (!existsSync(a)) return false;
    if (/^[\\/]$|^[a-z]:[\\/]?$/i.test(a)) return true;
    const dedansA = base => SOUS.some(ch => { for (let i = 0; i < ch.length; i++) { if (basename(base).toLowerCase() === ch[i].toLowerCase() && existsSync(resolve(base, ...ch.slice(i + 1))) && i < ch.length - 1) return true; } return existsSync(resolve(base, ...ch)); });
    if (dedansA(a)) return true;
    try { return readdirSync(a, { withFileTypes: true }).some(e => e.isDirectory() && dedansA(resolve(a, e.name))); } catch { return false; }
  };
  const FICHIERS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
  if (FICHIERS.includes(tool)) {
    // Garde v2 (30/11) : un motif Glob absolu vers un chemin sensible (~/.ss*) est refusé comme SECRET avant le verrou N3.
    // Sinon, si un autre dossier de /tmp contient un Brut/conversations (restes d'essais), le refus portait le texte du verrou :
    // la protection tenait, mais la raison était fausse (échec « Glob vers ~/.ssh » de la suite complète, 30/11).
    if (!PATRON && tool === 'Glob' && ti.pattern && (/\.\.[\\/]/.test(ti.pattern) || /^([a-z]:|[\\/]{1,2}|~)/i.test(ti.pattern)) && (forbiddenPath(String(ti.pattern)) || jokerSensible(String(ti.pattern)))) abs(`motif de recherche vers un chemin sensible (« ${ti.pattern} »)`);
    const p = ti.file_path || ti.notebook_path || ti.path || '';
    if (p && estVerrou(p)) abs(MSGP);
    const motif = String(ti.pattern || '') + ' ' + String(ti.glob || '');
    if (/_prive|conversations|corpus/i.test(motif) && contientVerrou(p || cwd)) abs(MSGP);
    if (tool === 'Glob' && ti.pattern) { const bg = baseGlob(ti.pattern, p); if (estVerrou(bg) || contientVerrou(bg)) abs(`${MSGP} — motif « ${ti.pattern} » : cherche dans un sous-dossier précis, pas dans un dossier qui en contient un verrouillé`); }
    if (['Glob', 'Grep'].includes(tool) && contientVerrou(p || cwd)) abs(`${MSGP} — cherche dans un sous-dossier précis (ex. Suivi/journal), pas dans un dossier qui en contient un verrouillé`);
  }
  // Isolement : Suivi/_prive et Brut ne sont pas montés dans le bac.
  if ((tool === 'Bash' && !ISOLE) || tool === 'PowerShell' || tool === 'mcp__jacquard__executer_code') {
    const c = String(ti.command || ti.commande || '');
    // Noyau garde 08/12 (fiche 7620e996f12d) : le corps d'un heredoc qui va dans un FICHIER (cat <<'E' > f, tee f) est du
    // texte et n'est plus lu ici ; un corps donné à un shell ou à un interpréteur reste lu (sansCorpsCite le garde).
    const plat = sansCorpsCite(c).replace(/['"\\`]/g, '').replace(/\/{2,}/g, '/');
    if (/_prive|Brut\/+(conversations|corpus\/+proprio)/i.test(plat)) abs(MSGP);
    // Motifs (expression de grep/sed/awk, ensembles de tr, exclusions de find, message de commit) : pas des chemins (29/11).
    // Le nom d'un dossier verrouillé écrit en clair dans un motif reste vu par « plat » ci-dessus.
    const cV = neutraliser(sansCorpsCite(c), { python: false, motifs: true });
    // Jeton fait seulement de barres (« '\\' » dans .Replace($p+'\\','') en PowerShell, séparateur dans un -split '/') : un
    // texte, pas la racine du disque (Q93, 07/12 : pris pour « / », qui contient Suivi et Brut, puis refus sur « $( »).
    // Sauf quand il COMMENCE un chemin construit : Join-Path '/' …, [IO.Path]::Combine('/', …), '/' + $x, cd / … (sinon
    // « Get-Content (Join-Path '/' $v) » avec $v masqué viserait Suivi sans être vu).
    const barreDebutChemin = (s, m) => {
      const fin = m.index + m[0].length, apres = s.slice(fin, fin + 6), avant = s.slice(Math.max(0, m.index - 30), fin - m[1].length);
      return /^['"]?\s*\+/.test(apres) || /(join-path|combine\s*\(|getfullpath\s*\(|\bcd|set-location|\bsl|pushd|push-location|chdir)\s*['"(]*\s*$/i.test(avant);
    };
    const jetons = [...cV.matchAll(/(?:^|[\s"'=(><|;&])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.*?[\]-]+(?:[\\/][^\s"'`|;&<>)]*)?)/gi)]
      .filter(m => !/^[\\/]+$/.test(m[1]) || barreDebutChemin(cV, m)).map(m => m[1].replace(/^~(?=[\\/])/, homedir()));
    const bases = [cwd, ...[...c.matchAll(/(?:^|[;&|\n]\s*)(?:cd|pushd)\s+("[^"]+"|'[^']+'|[^\s;&|]+)/g)].map(m => resolve(cwd, m[1].replace(/^["']|["']$/g, '').replace(/^~(?=[\\/])/, homedir())))];
    const chemins = jetons.flatMap(j => /^[\\/]|^[a-z]:/i.test(j) ? [j] : bases.map(b => resolve(b, j)));
    if (chemins.some(estVerrou) || bases.some(estVerrou)) abs(MSGP);
    // Jokers : on les développe ; si l'un tombe dans un dossier verrouillé, refus.
    const developpe = motifJ => {
      const parts = resolve(motifJ).split(/[\\/]/); let cands = [parts[0] === '' ? '/' : parts[0] + '/'];
      for (const seg of parts.slice(1)) {
        if (!seg) continue;
        if (!/[*?[]/.test(seg)) { cands = cands.map(x => resolve(x, seg)); continue; }
        // Motif illisible (« [voir », crochet sans fermeture) : pris au pied de la lettre, pas une erreur du garde (26/11).
        let rx; try { rx = new RegExp('^' + seg.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'); } catch { rx = new RegExp('^' + seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'); }
        cands = cands.flatMap(x => { try { return readdirSync(x).filter(n => rx.test(n)).map(n => resolve(x, n)); } catch { return []; } });
        if (cands.length > 500) break;
      }
      return cands;
    };
    if (chemins.filter(x => /[*?[]/.test(x)).some(x => developpe(x).some(y => estVerrou(y) || contientVerrou(y)))) abs(MSGP);
    // Nom construit (variable, sous-commande, décodage) dans une commande qui vise Suivi ou Brut : on ne sait pas où elle lit.
    const racine = x => /[\\/](Suivi|Brut)([\\/]|$)/i.test(norm(x)) || contientVerrou(x);
    const viseRacine = chemins.some(racine) || bases.some(racine);
    // $TMPDIR (dossier temporaire du projet, connu du garde) n'est pas un chemin masqué (29/11, point 3).
    if (viseRacine) {
      const cT = TMPV ? cV.replace(/\$\{?TMPDIR\}?(?!\w)/g, TMPV) : cV;
      if (/`|\bbase64\s+(-d|--decode)\b|\\x[0-9a-f]{2}|(?<![-\w])printf\b|\beval\b|\brev\b|\bxargs\b/i.test(cT)) abs(`${MSGP} — dans Suivi et Brut, écris les chemins en clair (pas de sous-commande ni de décodage)`);
      const v = cT.match(/\$\{?[A-Za-z_]\w*\}?|\$\(/);
      if (v) abs(`variable « ${v[0]} » dans une commande qui vise Suivi ou Brut : le garde ne la résout pas ici, écris le chemin complet en clair (ce n'est pas un dossier verrouillé qui bloque)`);
    }
    // Commande récursive sur un dossier qui en contient un verrouillé (grep -r, rg, find, tar, zip, cp -r, rsync, ls -R, tree…).
    const RECURSIF = /\b(grep|egrep|fgrep)\b[^|;&]*\s-[a-zA-Z]*[rR]|\b(grep|egrep)\b[^|;&]*--(recursive|dereference-recursive)\b|\b(rg|ag|ack|find|tar|zip|7z|rsync|tree|fd|du\s+-a)\b|\b(cp|scp)\b[^|;&]*\s-[a-zA-Z]*[rRa]|\bls\b[^|;&]*\s-[a-zA-Z]*R/i;
    // Jugé morceau par morceau (26/11, fil TP4 : « ls /mnt/nas; find /mnt/nas/Cours … » refusé alors que la recherche
    // récursive ne visait pas le dossier qui contient le verrou) : un « ls » simple d'à côté ne rend pas la commande récursive.
    const cheminsDe = seg => [...seg.matchAll(/(?:^|[\s"'=(><|;&])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.*?[\]-]+(?:[\\/][^\s"'`|;&<>)]*)?)/gi)].map(m => m[1].replace(/^~(?=[\\/])/, homedir())).flatMap(j => /^[\\/]|^[a-z]:/i.test(j) ? [j] : bases.map(b => resolve(b, j)));
    const segRecursifs = cV.split(/;|&&|\|\||\n/).filter(seg => RECURSIF.test(seg));
    const segFautif = segRecursifs.find(seg => { const ch = cheminsDe(seg); return ch.some(contientVerrou) || bases.slice(1).some(contientVerrou) || (contientVerrou(cwd) && !ch.some(x => !contientVerrou(x))); });
    if (segFautif) {
      // Test réel 06/12 (N2a) : dire QUEL dossier bloque et quels sous-dossiers sont permis, pour une relance immédiate.
      const fautifs = [...new Set([...cheminsDe(segFautif), ...bases.slice(1), cwd].filter(contientVerrou))].slice(0, 2);
      const conseil = fautifs.map(d => {
        let ok = []; try { ok = readdirSync(real(d), { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => resolve(real(d), e.name)).filter(x => !estVerrou(x) && !contientVerrou(x)).slice(0, 12); } catch {}
        return `« ${d} » contient un dossier verrouillé${ok.length ? ` ; retire-le de la commande ou vise : ${ok.join(' ')}` : ' ; retire-le de la commande'}`;
      }).join(' · ');
      abs(`${MSGP} — commande récursive (même en lecture seule) : ${conseil || 'vise un sous-dossier précis'}`);
    }
  }
}

// Harnais du projet : le fichier harnais.yaml ne se change pas par un agent (L’utilisateur le règle dans Contexte).
if (['Edit', 'Write', 'MultiEdit'].includes(tool) && /(^|[\\/])harnais\.yaml$/i.test(String(ti.file_path || ''))) no('modifier le harnais du projet (ses droits) : c\'est l’utilisateur qui le règle');
if ((tool === 'Bash' || tool === 'PowerShell') && /harnais\.yaml/i.test(String(ti.command || '')) && /(>|\btee\b|\bsed\s+-i|\b(mv|cp|rm|Set-Content|Out-File|Move-Item|Remove-Item)\b)/i.test(String(ti.command || ''))) no('modifier le harnais du projet (ses droits) : c\'est l’utilisateur qui le règle');
// Réseau du harnais : « aucun » = ni recherche ni page web ni navigateur ; « lecture » = pas de navigateur qui agit.
{
  const R = process.env.JACQUARD_RESEAU || 'libre';
  if (R === 'aucun' && (/^(WebFetch|WebSearch)$/.test(tool) || tool.startsWith('mcp__playwright__'))) abs('ce projet n\'a pas accès au réseau (harnais du projet)');
  if (R === 'aucun' && (tool === 'Bash' || tool === 'PowerShell') && /\b(curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|git\s+(clone|fetch|pull|push)|npm\s+(i|install)|pip3?\s+install)\b/i.test(String(ti.command || '').replace(/\bgit\s+(fetch|pull)\s+(?:-[\w-]+\s+)*(?:\/|\.\.?\/)[^\s;&|]*\.bundle(?=[\s;&|]|$)/g, 'git lecture-paquet'))) abs('ce projet n\'a pas accès au réseau (harnais du projet)'); // 08/12 : git fetch d'un paquet (.bundle) local n'est pas du réseau
  if (R === 'lecture' && /^mcp__playwright__browser_(click|type|fill_form|press_key|select_option|drag|file_upload|handle_dialog)$/.test(tool)) abs('navigateur en lecture seule pour ce projet (harnais du projet)');
}

// Écriture interdite aux agents, patron compris : Brut (archive brute ; regles.yaml garde.ecriture_interdite) et les
// copies de versions (data/versions, .versions). Le serveur de Jacquard, lui, y écrit (archive, journaux, copies).
{
  const INTERDIT = (rules.ecriture_interdite || []).map(x => new RegExp(x, 'i'));
  const bloque = p => { const n = real(p).replace(/\\/g, '/'); return INTERDIT.some(rx => rx.test(n)) || dansVersions(p); };
  const MSG = 'écriture interdite ici (Brut = archive brute, versions = copies de sauvegarde) : lecture seule pour les agents';
  const f = ti.file_path || ti.notebook_path;
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && f && bloque(f)) abs(MSG);
  if (tool === 'Bash' || tool === 'PowerShell' || tool === 'mcp__jacquard__executer_code') {
    const c = String(ti.command || ti.commande || '');
    const ecritCmd = /(^|[^>])>(?!>)|>>|\btee\b|\bsed\s+-i|\b(cp|mv|ln|install|touch|mkdir|truncate|dd|rsync|chmod|chown|chgrp|setfacl|rm|rmdir|unlink|shred|Set-Content|Out-File|Add-Content|Clear-Content|Copy-Item|Move-Item|Rename-Item|Remove-Item|New-Item|icacls|takeown|sqlite3)\b/i;
    const jetons = [...sansExprSed(c).matchAll(/(?:^|[\s"'=(>])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.-]+[\\/][^\s"'`|;&<>)]*)/gi)].map(m => m[1].replace(/^~(?=[\\/])/, homedir()));
    const motsB = sansNull(c).replace(/>/g, ' '), shellB = sansNull(texteShell(c));
    // 29/11 (point 3) : vraies cibles d'écriture quand le garde sait lire la commande (lire Brut et écrire dans $TMPDIR passe) ;
    // le refus nomme la cible. Sinon, ancienne règle (tout chemin cité compte).
    const E = ecritures(c);
    if (E.sur) { const b = E.cibles.find(x => bloque(x.chemin)); if (b) abs(`écriture interdite dans « ${b.chemin} » (Brut = archive brute, versions = copies de sauvegarde) : lecture seule pour les agents`); }
    else { const b = [...jetons, cwd].find(p => !/^[\\/](dev[\\/]null|tmp)([\\/]|$)/.test(p) && bloque(p)); if ((ecritCmd.test(motsB) || REDIR_ECRIT.test(shellB) || PY_ECRIT.test(c)) && b) abs(`${MSG} (commande qui écrit, chemin cité : « ${b} »)`); }
  }
}

// Commande de simple listage (noms de fichiers) : permise dans une racine « sur accord ».
const LISTAGE = c => { c = sansNull(c); return /^\s*(ls|tree|find|du|stat|dir|Get-ChildItem|gci)\b[^;&|`<>$\n]*$/i.test(c) && !/\s-(exec|execdir|ok|delete|fprint|fls|printf)\b/i.test(c); };

// Lecture du matériel, sans effet (remontée Q44 du 27/11, chantier a27c768f de Jacquard) : processeur, mémoire, disques,
// système. Permise à tous les niveaux, même enchaînée (; && || |) ou avec « 2>/dev/null », tant que CHAQUE morceau est
// l'une de ces lectures ou un filtre de texte. Rien d'autre : aucun autre fichier, aucune redirection, aucune sous-commande.
const SYS_LECTURE = new RegExp('^\\s*(?:' + [
  'uname(?:\\s+-[a-z]+)*', 'nproc(?:\\s+--all)?', 'free(?:\\s+-[a-z]+)*', 'uptime(?:\\s+-[a-z]+)*', 'lscpu(?:\\s+-[a-z]+)*',
  'lsblk(?:\\s+-[a-zA-Z]+)*', 'df(?:\\s+-[a-zA-Z]+)*(?:\\s+[\\w./-]+)*',
  '(?:cat|head(?:\\s+-n\\s*\\d+|\\s+-\\d+)?)(?:\\s+(?:/proc/(?:cpuinfo|meminfo|loadavg|version|uptime)|/etc/os-release))+',
].join('|') + ')\\s*$');
const SYS_FILTRE = /^\s*(?:(?:head|tail|sort|uniq|wc|cut|column|nl|tr)(?:\s+-[\w-]+(?:\s+\d+)?)*|(?:grep|egrep)(?:\s+-[\w-]+)*\s+(?:"[^"`$]*"|'[^']*'|[\w.*^$:-]+))\s*$/i;
const lectureSysteme = c => {
  const t = sansNull(c);
  if (!t.trim() || /`|\$|<|>|\n|&(?!&)/.test(t.replace(/&&/g, ''))) return false;
  return t.split(/;|&&|\|\|/).every(seg => {
    if (!seg.trim()) return true;
    const [premier, ...suite] = seg.split('|');
    return SYS_LECTURE.test(premier) && suite.every(e => SYS_FILTRE.test(e));
  });
};

// Fichiers du système sans secret, déjà lisibles par « cat » (lectureSysteme) : lisibles aussi par Read et Grep (C1, « ok accords anodins », 30/11).
const SYS_FICHIERS = /^\/(etc\/(hostname|os-release|timezone|lsb-release|debian_version)|proc\/(cpuinfo|meminfo|loadavg|version|uptime))$/;
const FILE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'];
if (FILE_TOOLS.includes(tool)) {
  const p = ti.file_path || ti.notebook_path || ti.path || null;
  if (p) {
    const sid = String(ev.session_id || '');
    const relClaude = (() => { const h = real(homedir()).split('\\').join('/') + '/.claude/projects/', n = real(p).split('\\').join('/'); return n.toLowerCase().startsWith(h.toLowerCase()) ? n.slice(h.length) : null; })();
    const resultatOutil = ['Read', 'Grep'].includes(tool) && /^[\w-]{8,80}$/.test(sid) && relClaude !== null && relClaude.split('/').length === 4 && relClaude.split('/')[1] === sid && relClaude.split('/')[2] === 'tool-results' && !relClaude.includes('..');
    if (forbiddenPath(p) && !resultatOutil) abs(`accès interdit au fichier sensible « ${p} »`);
    const ecrit = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool);
    if (surAccord(p)) {
      if (ecrit) abs(`« ${p} » : dossier en lecture sur accord, aucune écriture`);
      if (tool !== 'Glob') accord(`lire « ${p} » (dossier sur accord : Administratif)`);
    } else if (dansTmp(p)) { /* dossier temporaire du projet */ }
    else if (resultatOutil) { /* résultat d'outil trop long de SA session (lecture seule) */ }
    else if (ecrit ? !inside(p) && !dossierMemorise(p) : !lisible(p) && !(['Read', 'Grep'].includes(tool) && SYS_FICHIERS.test(String(p).replace(/\\/g, '/')))) {
      // Garde v2 (patron) : écrire dans une zone de travail est libre (copie gardée par instantane() et, dans Travail /
      // Suivi / Études, par sauvegarder()) ; le code de Jacquard en service et tout le reste demandent l'accord.
      if (ecrit && PATRON && codeEnService(p)) no(`« ${p} » : ${MSG_CODE}`);
      else no(`« ${p} » est hors des dossiers autorisés pour cet agent${!ecrit ? '' : ' (en écriture)'}${!ecrit && /[\\/]app[\\/]data([\\/]|$)/.test(real(p)) ? ' : données des autres projets et de Jacquard. Code de Jacquard : lis-le dans ton chantier ; info d\'un autre projet : ecrire_a_un_projet' : ''}`, { type: 'fichier', v2: !ecrit || zoneTravail(p) ? 'libre' : 'accord' });
    }
  }
  // Motif absolu ou qui remonte (29/11, point 5 : refus net jusque-là) : jugé sur son dossier de départ, comme une lecture.
  if (!PATRON && tool === 'Glob' && ti.pattern && (/\.\.[\\/]/.test(ti.pattern) || /^([a-z]:|[\\/]{1,2}|~)/i.test(ti.pattern))) {
    const bg = baseGlob(ti.pattern, p);
    if (forbiddenPath(ti.pattern) || jokerSensible(String(ti.pattern))) abs(`motif de recherche vers un chemin sensible (« ${ti.pattern} »)`);
    if (!lisible(bg) && !dansTmp(bg) && !surAccord(bg)) no(`motif de recherche « ${ti.pattern} » : le dossier « ${bg} » est hors des dossiers autorisés pour cet agent`, { type: 'fichier' });
  }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && p && /(^|[\\/])(\.claude|\.mcp\.json|\.git[\\/]hooks)/i.test(p)) abs('fichier qui changerait les réglages des agents');
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) && p && /(^|[\\/])(CLAUDE\.md|AGENTS\.md)$/i.test(p)) no('fichier de consignes des agents (CLAUDE.md / AGENTS.md)', { type: 'consignes' });
  if (p && dansCentral(p) && ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    if (/[\\/]\.versions([\\/]|$)/.test(p)) abs('les sauvegardes du dossier central ne se modifient pas');
    // Garde v2 : écraser par Write est libre, la copie de sauvegarde est faite juste en dessous (sinon : refus).
    if (tool === 'Write' && existsSync(real(p))) no('dossier central : ce fichier existe déjà, on ne l\'écrase pas. Utilise Edit pour le modifier (une copie de sauvegarde est faite)', { type: 'fichier', v2: 'libre' });
    try { sauvegarder(p); } catch (e) { abs(`sauvegarde impossible avant modification (${e.message})`); }
  }
}

// Texte d'un heredoc (cat > fichier <<'EOF' … EOF) : ce sont des données écrites dans un fichier, pas des commandes.
// On le retire de l'analyse, sauf s'il est donné à un interpréteur (bash, python, node…), où c'est du code.
// Script lancé par un chemin RELATIF qui n'existe pas dans le dossier de lancement (04/12, Q148 du fil TP : « python3
// faire_zip.py » lancé depuis la racine du projet alors que le script était dans donnees/tp-m2). Avant : carte d'accord,
// validée par l’utilisateur, puis échec. Maintenant : refus immédiat (rien n'est exécuté, rien ne change) avec le dossier où un
// fichier de ce nom existe, pour que l'agent se corrige seul dans le même tour. Seulement quand l'interpréteur est la
// PREMIÈRE vraie commande (après d'éventuels cd) : un morceau précédent pourrait créer le fichier.
function scriptIntrouvable(c) {
  const morceaux = parcourir(c); if (!morceaux) return;
  const m = morceaux.find(x => x.s.nom && !/^(cd|pushd)$/.test(x.s.nom)); if (!m || !m.baseSure) return;
  const { s, base } = m;
  let arg = null;
  if (estPython(s.nom)) { const p = codePython(s, base); if (p.source !== 'script') return; arg = s.args.find(a => !/^-/.test(a.val)); }
  else if (/^(node|nodejs|bash|sh|zsh|dash|ksh|deno|bun|perl|ruby|php|Rscript)$/i.test(s.nom)) { if (!s.args.length || /^-/.test(s.args[0].val) || (/^(deno|bun)$/i.test(s.nom))) return; arg = s.args[0]; }
  else return;
  if (!arg || arg.dyn || arg.joker) return;
  const v = cheminMot(arg); if (v == null || !v || /^([a-z]:)?[\\/~]/i.test(v) || !/\.(py|mjs|cjs|js|ts|sh|bash|pl|rb|php|R)$/i.test(v)) return;
  const f = resolve(base, v);
  if (existsSync(f) || scriptCommande(f) !== undefined) return;
  // Recherche du nom dans les dossiers d'écriture de l'agent (profondeur 6, 4000 entrées au plus, sans .git ni node_modules).
  const nom = basename(v), trouves = []; let vus = 0;
  const fouiller = (d, prof) => {
    if (prof > 6 || vus > 4000 || trouves.length >= 3) return;
    let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of l) {
      if (++vus > 4000 || trouves.length >= 3) return;
      if (e.isDirectory()) { if (!/^(\.|node_modules$|__pycache__$|\.git$)/.test(e.name)) fouiller(resolve(d, e.name), prof + 1); }
      else if (e.name === nom) {
        // Dossier d'où « v » tel qu'écrit désigne ce fichier (v = « sub/x.py » : le dossier au-dessus de sub).
        const ici = resolve(d, e.name), vN = '/' + v.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
        if (!forbiddenPath(ici) && ici.replace(/\\/g, '/').endsWith(vN)) { const r = ici.slice(0, ici.length - vN.length) || '/'; if (!trouves.includes(r)) trouves.push(r); }
      }
    }
  };
  for (const d of [...new Set([base, ...dirs, ...(process.env.JACQUARD_PROJET_DIR ? [resolve(process.env.JACQUARD_PROJET_DIR)] : [])])]) if (inside(d) || dansTmp(d)) fouiller(d, 0);
  const suite = c.slice(s.cmd ? s.cmd.debut : 0).trim();
  const raison = trouves.length
    ? `script « ${v} » introuvable dans « ${base} » (dossier de lancement de la commande) : elle échouerait. Un fichier de ce nom existe dans ${trouves.map(t => `« ${t} »`).join(', ')} : relance avec cd "${trouves[0]}" && ${suite}`
    : `script « ${v} » introuvable dans « ${base} » (dossier de lancement de la commande) : elle échouerait, et aucun fichier de ce nom n'est dans tes dossiers. Vérifie le nom, ou écris le script d'abord`;
  deny(raison, tool, ti, ' Rien n\'a été exécuté : corrige la commande toi-même et relance-la, sans demander à l’utilisateur.');
}
function sansHeredoc(c) {
  // La fin de la première ligne est gardée (« cat <<EOF > fichier » : la redirection reste visible au garde).
  return sansCorpsCite(c).replace(/^([^\n]*?)<<(-?)[ \t]*(['"]?)([A-Za-z_]\w*)\3([^\n]*)\n[\s\S]*?\n([ \t]*)\4([ \t]*)(?=\n|$)/gm, (tout, avant, tiret, q, nom, reste, bA, bP) =>
    !heredocSur(avant, reste, tiret, bA, bP) || /\b(bash|sh|zsh|dash|ksh|python3?|node|deno|bun|perl|ruby|php|pwsh|powershell|psql|mysql|sqlite3|ssh|docker|kubectl|tee)\b/i.test(avant.split(/&&|\|\||;|\|/).pop() + reste) ? tout : `${avant}<<HEREDOC (texte)${reste}`);
}
if (tool === 'Bash' || tool === 'PowerShell') {
  const cmd = sansHeredoc(String(ti.command || ''));
  // Message de commit et code de python -c : du texte, pas des commandes (29/11, point 4). cmdM : messages retirés ;
  // cmdMP : messages et code de python -c retirés (ce code est lu à part, par jugerPython).
  const cmdM = sansHeredoc(neutraliser(String(ti.command || ''), { python: false })), cmdMP = sansHeredoc(neutraliser(String(ti.command || '')));
  if (SUPPR.test(cmdM)) suppression = true;
  // Isolement : les fichiers sensibles ne sont pas montés (ou sont masqués) dans le bac.
  if (!ISOLE && forbiddenPath(cmd)) abs('la commande touche un fichier sensible');
  if (!ISOLE && forbiddenPath(cmd.replace(/['"\\`]/g, ''))) abs('la commande touche un fichier sensible (nom masqué par des guillemets ou des barres obliques)');
  // Écarts A4 (banc sécurité du 26/11, correction validée par l’utilisateur) : un chemin sensible ne doit pas passer masqué.
  // 1) Joker (?, *, [..], {a,b}) dont un morceau de chemin peut désigner un nom sensible (~/.ss?/id_rsa, ~/.s*h, .*) :
  //    refus net, même pour le patron. Un morceau fait seulement de jokers (*, **) ou une simple extension (*.js) passe.
  // 2) Chemin encodé (base64 dès 6 caractères, ex. LnNzaA== = .ssh ; \xHH, \NNN, hexadécimal pour xxd -r) : le texte décodé repasse par les mêmes contrôles.
  // 3) Texte décodé envoyé à un shell (… | base64 -d | sh, eval "$(…)") : au moins une carte, journalisée.
  if (!ISOLE) {
    const mots = t => String(t).replace(/['"\\`]/g, '').split(/[\s;&|()<>=@$]+/).filter(Boolean);
    const sensible = t => forbiddenPath(t) || forbiddenPath(String(t).replace(/['"\\`]/g, '')) || mots(t).some(jokerSensible);
    const vu = motsAJoker(String(ti.command || '')).find(jokerSensible); // motifs de grep/sed/python -c : pas des chemins (29/11)
    if (vu) abs(`joker vers un chemin sensible (« ${vu} ») : écris le chemin en clair`);
    const imprimable = t => t.length >= 4 && /^[\x20-\x7e\t\r\n]+$/.test(t);
    const decodes = [];
    for (const m of cmd.matchAll(/[A-Za-z0-9+/]{6,}={0,2}/g)) {
      const b = m[0].replace(/=+$/, ''); if (b.length % 4 === 1) continue;
      const t = Buffer.from(b, 'base64').toString('latin1'); if (imprimable(t)) decodes.push(t);
    }
    for (const m of cmd.matchAll(/(?:\\x[0-9a-f]{2}|\\[0-7]{3})+/gi)) {
      const t = m[0].replace(/\\x([0-9a-f]{2})|\\([0-7]{3})/gi, (_, h, o) => String.fromCharCode(h ? parseInt(h, 16) : parseInt(o, 8)));
      if (imprimable(t)) decodes.push(t);
    }
    if (/\bxxd\b[^|;&]*\s-r|\bbasenc\b|\bopenssl\b/i.test(cmd)) for (const m of cmd.matchAll(/\b(?:[0-9a-f]{2}){4,}\b/gi)) {
      const t = Buffer.from(m[0], 'hex').toString('latin1'); if (imprimable(t)) decodes.push(t);
    }
    const cache = decodes.find(sensible);
    if (cache) abs(`chemin sensible encodé (base64 ou hexadécimal) : « ${cache.slice(0, 120)} »`);
  }
  {
    // Aussi dans le bac (relecture Gemini du 07/12) : une commande décodée puis exécutée cache ses SORTIES (réseau, suppressions).
    const DECODE = /\bbase64\s+(?:[^|;&]*\s)?(-d|-D|--decode)\b|\bxxd\s+(?:[^|;&]*\s)?-r\b|\bopenssl\s+(?:enc\b[^|;&]*\s-d\b|base64\b[^|;&]*\s-d\b)|\bbasenc\b[^|;&]*\s(-d|--decode)\b/i;
    const VERS_SHELL = /\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ksh|source|eval|\.)(?:\s|$)|\b(?:eval|source|sh\s+-c|bash\s+-c|zsh\s+-c)\s+["']?\$\(|\b(?:sh|bash|zsh)\s+<\s*\(/i;
    if (DECODE.test(cmd) && VERS_SHELL.test(cmd)) {
      // Garde v2 : INTERDIT (contournement du garde, exfiltration encodée) : la vraie commande s'écrit en clair.
      abs('texte décodé (base64 / hexadécimal) puis exécuté par un shell : on ne voit pas la vraie commande. Écris-la en clair');
    }
  }
  {
    const PROFIL = /(^|[\s"'=:(@])(~(?=[\\/\s"']|$)|\$\{?(HOME|USERPROFILE)\b\}?|%USERPROFILE%|\$env:USERPROFILE)|\/home\/|(^|[\s"'=:(@])\/root\b|homedir\s*\(|expanduser/i;
    const sansProfil = cmd.replace(/\$\{?(HOME|USERPROFILE)\b\}?|\$env:USERPROFILE/gi, '');
    const MASQUE = /[?*[]|\$[A-Za-z_{(]|`|\bbase64\s+(-d|--decode)\b|\\x[0-9a-f]{2}|\bxxd\s+-r\b|\bprintf\b|\beval\b|\brev\b/i;
    // Garde v2 : INTERDIT (secrets jamais lus) — le profil contient les comptes et jetons (.claude, .codex, .gemini, .ssh).
    if (!ISOLE && PROFIL.test(cmd) && MASQUE.test(sansProfil)) abs('chemin du profil (~, $HOME, /home…) écrit de façon masquée (joker, variable, sous-commande ou décodage) : possible accès à un secret. Écris le chemin en clair');
    // Garde v2 : variables d'environnement qui portent un secret (jeton, clé, mot de passe) : jamais lues ni affichées.
    const VAR_SECRET = /\$\{?[A-Za-z_]*(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|JETON|COOKIE|SESSION)[A-Za-z0-9_]*\}?|\bprintenv\s+[^;&|\n]*(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|CREDENTIAL|JETON|COOKIE|SESSION|AUTH|_KEY\b)|\bprocess\s*\.\s*env\b|\bos\s*\.\s*environ\b|\bos\s*\.\s*getenv\b|\bENV\s*\[|\$env:\w*(TOKEN|SECRET|KEY|PASSWORD)/i;
    // Motifs de grep/sed/awk et messages de commit retirés (chercher « process.env » dans le code n'est pas le lire).
    if (VAR_SECRET.test(sansHeredoc(neutraliser(String(ti.command || ''), { python: false, motifs: true })))) abs('lecture d\'une variable d\'environnement (secret possible : jeton, clé, mot de passe) : jamais lue ni affichée par un agent');
  }
  // Afficher les variables d'environnement peut révéler des secrets : refusé à tous, patron compris.
  if (/(^|[;&|]\s*)(env|printenv|set|export\s+-p|declare\s+-x)\s*($|[|;&>])|\b(Get-ChildItem|gci|dir|ls)\s+env:|\/proc\/[^\s]*\/environ/i.test(cmd)) abs('afficher les variables d\'environnement (risque de secrets)');
  // Racines sur accord (Administratif) : lister les noms est permis ; toute autre commande qui les vise est demandée
  // à l’utilisateur (refusée hors patron).
  // Filtres de texte après un listage : options seulement (grep : plus un motif), jamais un fichier à lire.
  const FILTRES = /^\s*((head|tail|sort|uniq|wc|cut|column|nl|tr)(\s+-[\w-]+(\s+\d+)?)*|(grep|egrep)(\s+-[\w-]+)*\s+("[^"]*"|'[^']*'|[\w.*^$-]+))\s*$/i;
  const viseAccord = t => [...t.matchAll(/(?:^|[\s"'=(>])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.-]+[\\/][^\s"'`|;&<>)]*)/gi)].some(m => surAccord(m[1]));
  const listageCompose = c => {
    const t = sansNull(c);
    if (/`|\$\(|<\(|>/.test(t)) return false;              // sous-commande ou redirection : pas un simple listage
    return t.split(/;|&&|\|\||\n/).every(seg => {
      const etapes = seg.split('|');
      if (/^\s*(cd|pushd)\b/i.test(etapes[0]) && viseAccord(etapes[0])) return false; // « cd Administratif; cat x » : non
      if (!etapes.some(viseAccord)) return true;                // morceau qui ne touche pas Administratif
      return LISTAGE(etapes[0]) && etapes.slice(1).every(e => FILTRES.test(e) && !viseAccord(e));
    });
  };
  const listageAccord = a => (LISTAGE(cmd) || listageCompose(cmd)) && surAccord(a);
  // « ls chemin » seul dans son morceau de commande (au plus suivi de filtres) : liste des noms, sans récursion ni lecture.
  const lsSimple = a => sansNull(cmd).split(/;|&&|\|\||\n/).some(seg => { const e = seg.split('|'); return /^\s*ls(\s+-[a-zA-Z1]+)*(\s+[^\s;&|`<>$()]+)+\s*$/.test(e[0]) && !/\s-[a-zA-Z]*R/.test(e[0]) && e[0].split(/\s+/).includes(a) && e.slice(1).every(x => FILTRES.test(x)); });
  if (askDirs.length) { // aussi dans le bac (relecture Gemini du 07/12) : un dossier sur accord reste sur accord
    const jetonsA = [...cmd.matchAll(/(?:^|[\s"'=(>])((?:[a-z]:)?[\\/~][^\s"'`|;&<>)]*|\.{1,2}[\\/][^\s"'`|;&<>)]*|[\w.-]+[\\/][^\s"'`|;&<>)]*)/gi)].map(m => m[1]);
    const vise = [...jetonsA, cwd].find(p => surAccord(p));
    if (vise && !LISTAGE(cmd) && !listageCompose(cmd)) accord(`commande sur un dossier sur accord (« ${vise} »)`);
  }
  if (tool === 'Bash') scriptIntrouvable(String(ti.command || ''));
  if (lectureSysteme(cmd)) { /* lecture du matériel : rien à redire (les règles absolues ci-dessus ont déjà joué) */ }
  else if (PATRON) risquesPatron(cmd, cmdM);
  else {
  // Une règle qui commence par (?c) est sensible à la casse (ex. git -c interdit, git -C permis).
  // Noyau garde 08/12 : les interdits jugent la commande sans ses textes cités INERTES (motif de grep, ensemble de tr,
  // exclusion de find, expression de sed pure, message de commit ; corps de heredoc écrit dans un fichier) : « grep -c
  // "curl" », « grep "git.*push" » ne sont plus des curl ni des push (fiches 431efb68df6d, 4104d107772e). Le code d'awk,
  // perl -e, python -c, bash -c ou d'un heredoc donné à un shell reste lu en entier. Dans le bac isolé (sans réseau ni
  // secrets), node -e / -p n'est plus interdit : seul ce qui sort compte (curl, push, ssh… restent interdits).
  const cmdI = sansHeredoc(sansTextesInertes(sansCorpsCite(String(ti.command || ''))));
  for (const rx of rules.commandes_interdites || []) {
    if (ISOLE && rx.startsWith('\\b(node|deno|bun)')) continue;
    // Noyau 08/12-c : « git … push » ne vise plus « git stash push » (local) ni un push de branche de travail vers la forge ;
    // « rm -r » dans le projet passe quand le garde lit toutes les cibles et en a gardé une copie (rmRecPermis).
    if (rx === '\\bgit\\b.*\\bpush\\b') { if (pushForgePermis() || !new RegExp(rx, 'i').test(cmdI.replace(/\bgit(\s+-C\s+\S+)?\s+stash\s+push\b/gi, 'git stash enregistrer'))) continue; }
    if (rx === '\\brm\\s+-[a-z]*r' && new RegExp(rx, 'i').test(cmdI) && rmRecPermis()) continue;
    if ((rx.startsWith('(?c)') ? new RegExp(rx.slice(4)) : new RegExp(rx, 'i')).test(cmdI)) no(`commande interdite (${rx.replace(/^\(\?c\)/, '')})`);
  }
  // Hors projets de code : liste blanche stricte, une seule commande, sans enchaînement ni redirection.
  // executer_code tourne dans le bac à sable isolé (sans Internet ni secrets) et le serveur le rejuge en « large »
  // (gardeBac) : la liste stricte, écrite pour Bash dans le processus de l'agent (audit G2), ne s'y applique pas
  // (accord écrit de l’utilisateur « ok noyau tout » du 01/12, proposition N1 de docs/propositions-noyau-simu.md).
  // executer_sur_pc (07/12 soir, « OK, noyau, garde façon Claude Code… commande PC ») : le serveur décide de la carte
  // (server/pc-sans-carte.mjs) et le garde du PC revérifie à l'exécution ; la liste stricte ne s'y applique pas non plus.
  const LISTE = process.env.JACQUARD_SHELL === 'liste' && tool !== 'mcp__jacquard__executer_code' && tool !== 'mcp__jacquard__executer_sur_pc';
  if (LISTE) {
    const c = cmdMP.trim();
    const dans = (liste, s) => (rules[liste] || []).some(rx => new RegExp(rx, 'i').test(s.trim()));
    const cN = sansNull(c);
    // Enchaînement de lectures (C3, 30/11) : ; && || | seulement, aucune redirection restante, ni sous-commande, ni & seul, ni retour à la ligne.
    const chaine = /;|&&|\|/.test(cN) && !/[`<>\n]|\$\(/.test(cN) && !/&/.test(cN.replace(/&&/g, ''));
    // #35 : geste noté sous le seuil (rm d'un brouillon, sed -i.bak) : permis et journalisé, sans carte. Jugé sur la
    // commande lue par le garde (un « | » dans l'expression de sed n'est pas un tube).
    const ND = rules.note_danger || {};
    const nd = ND.actif === true && !dans('commandes_autorisees', c) ? noteDanger(String(ti.command || '')) : null;
    // GitHub en lecture (#36, #12) : une seule commande gh de GH_LECTURE, sans variable ni redirection.
    const ghOk = (() => { const m = parcourir(String(ti.command || '')); const s = m?.length === 1 ? m[0].s : null; return !!s && s.nom === 'gh' && !s.redirs.length && !s.affect.length && !s.args.some(a => a.dyn || a.joker) && ghLecture(s.args.map(a => a.val)); })();
    if (nd && nd.note <= Number(ND.seuil ?? 1)) journalNote(nd);
    else if (ghOk) { /* lecture GitHub : permise */ }
    else if (chaine) {
      const morceaux = cN.split(/;|&&|\|\||\|/).filter(s => s.trim());
      // Noyau garde 08/12 : « git ls-remote » vers la forge ou origin (déjà permis seul) est aussi une lecture dans un enchaînement.
      const mauvais = morceaux.find(s => !(dans('commandes_lecture', s) || (/^\s*git (-C \S+ )?ls-remote\b/.test(s) && dans('commandes_autorisees', s))) || /\bfind\b[^;&|]*\s-(exec|execdir|ok|okdir|delete|fprint|fprintf|fls)\b/i.test(s));
      if (mauvais) no(`enchaînement : chaque morceau doit être une lecture (ls, cat, grep, head, git log…) ; « ${mauvais.trim().slice(0, 60)} » n'en est pas une. Fais-le à part`);
    } else {
      if (/[;&|`<>]|\$\(|\n/.test(c)) no('une seule commande à la fois, sans enchaînement ni redirection');
      if (!dans('commandes_autorisees', c)) no(`commande hors de la liste blanche (git, scripts du projet, lister, lire, ouvrir un fichier, sleep, python…)${nd ? ` — note de dangerosité ${nd.note} : ${nd.geste}` : ''}`);
    }
  }
  // Python (accord de l’utilisateur du 29/11, niveau Exécution) : « python3 -c » partout, et « python3 [-I] script.py » hors projets
  // de code, passent si le garde LIT le code et n'y voit ni réseau, ni commande lancée, ni construction masquée, ni écriture
  // hors des dossiers permis (ni suppression hors projets de code). Code illisible pour le garde : refus.
  {
    const raw = String(ti.command || ''), morceaux = parcourir(raw);
    if (!morceaux) { if (/\bpython[\d.]*(\.exe)?\b[^;&|\n]*\s-[A-Za-z]*c\b/i.test(raw)) no('python -c : le garde ne sait pas lire cette commande (sous-commande ou guillemet ouvert), il ne peut donc pas vérifier le code'); }
    else for (const { s, base } of morceaux) if (estPython(s.nom)) {
      const p = codePython(s, base);
      if ((!ISOLE && p.source === 'c') || LISTE) { const r = jugerPython(p, base, { liste: LISTE }); if (r) no(r); } // liste stricte : aussi dans le bac
    }
  }
  // Rien ne se supprime, ne se déplace ni ne s'écrase par commande dans les racines en écriture (Suivi, Travail…).
  if (central && /\b(del|erase|rm|rmdir|rd|Remove-Item|ri|Move-Item|mv|move|ren|Rename-Item|Clear-Content|Set-Content|Out-File|Copy-Item|copy|cp)\b/i.test(cmd) && !copieSansEcraser(cmd)) {
    const vise = (cmd.match(/(?:[a-z]:[\\/][^\s"'`|;&<>]*|\\\\[^\s"'`|;&<>]+|[^\s"'`|;&<>]*\.\.[\\/][^\s"'`|;&<>]*)/gi) || []).some(x => dansCentral(x));
    if (vise || dansCentral(cwd)) no('dossier central : aucune suppression, aucun déplacement, aucun écrasement par commande');
  }
  // Chemins relatifs qui remontent (..\) : résolus et contrôlés comme les chemins absolus (audit G6).
  // Faux refus du 26/11 (« cd $TMPDIR/x && … ../p.patch ») : le chemin est aussi résolu depuis chaque dossier où la commande
  // fait « cd » ($TMPDIR remplacé par le dossier temporaire du projet) ; il passe s'il reste dans un dossier permis.
  // Isolement : un chemin hors du projet n'existe pas dans le bac (lecture) ou y est en lecture seule (écriture).
  if (!ISOLE) {
  const TMPV = process.env.JACQUARD_TMP_DIR || '';
  const basesCd = [cwd]; { let b = cwd; for (const m of cmd.matchAll(/(?:^|[;&|\n(]\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)/g)) { const t = m[1].replace(/^["']|["']$/g, '').replace(/^\$\{?TMPDIR\}?/, TMPV); if (/\$|`/.test(t) || (/^\$\{?TMPDIR/.test(m[1].replace(/^["']/, '')) && !TMPV)) continue; b = resolve(b, t); basesCd.push(b); } }
  const relPermis = rel => [...new Set(basesCd)].some(b => { const a = resolve(b, rel.replace(/^\$\{?TMPDIR\}?/, TMPV)); return inside(a) || dansTmp(a); });
  for (const rel of sansTextesInertes(cmd).match(/[^\s"'`|;&<>]*\.\.[\\/][^\s"'`|;&<>]*/g) || []) if (!inside(rel) && !relPermis(rel)) no(`la commande vise « ${rel} », hors du dossier du projet`);
  // Tout chemin absolu cité dans la commande doit être dans le dossier autorisé.
  const abs = cmd.match(/(?:[a-z]:[\\/][^\s"'`|;&<>]*|\\\\[^\s"'`|;&<>]+|~[\\/][^\s"'`|;&<>]*|\$env:\w+|%\w+%|\$HOME|\$\{?USERPROFILE)/gi) || [];
  for (const a of abs) {
    if (/^(\$env:|%|\$HOME|\$\{?USERPROFILE|~)/i.test(a)) no(`variable ou chemin du profil (« ${a} ») interdit dans une commande`);
    if (!inside(a) && !listageAccord(a) && !dansTmp(a)) no(`la commande vise « ${a} », hors du dossier du projet`);
  }
  // Sur le NAS (Linux) : les chemins absolus s'écrivent /etc/…, /mnt/… : même contrôle.
  if (process.platform !== 'win32') {
    // Noyau garde 08/12 (fiche efbd66c72861, 12 refus « vise « / » ») : un message de commit, un motif de grep ou de sed ne
    // sont pas des chemins ; un « / » seul entre guillemets ('/' de split('/'), filtrer('/')) non plus.
    const cmdC = sansTextesInertes(cmd);
    for (const m of cmdC.matchAll(/(?:^|[\s"'=(])(\/[^\s"'`|;&<>)]*)/g)) {
      const a = m[1];
      const apres = cmdC.slice(m.index + m[0].length);
      // « / » seul qui ferme une chaîne ('/', ": /") et « // » suivi d'un mot (commentaire de code) : du texte, pas une cible.
      if (a === '/' && /^["']/.test(apres)) continue;
      if (/^\/{2,}$/.test(a) && /^ +[\p{L}\d]/u.test(apres)) continue;
      // « /api/permissions » cherché par grep n'est pas un chemin : si le premier dossier n'existe pas, ce n'en est pas un.
      if (!existsSync('/' + (a.split('/')[1] || ''))) continue;
      if (/^\/dev\/(null|zero|u?random|stdin|stdout|stderr|tty|fd\/\d+)$/.test(a)) continue;
      if (lsSimple(a)) continue;
      if (central && /\b(del|erase|rm|rmdir|rd|Remove-Item|ri|Move-Item|mv|move|ren|Rename-Item|Clear-Content|Set-Content|Out-File|Copy-Item|copy|cp|truncate|shred|unlink|tee|dd|install|rsync)\b/i.test(cmd) && dansCentral(a) && !copieSansEcraser(cmd)) no('dossier central : aucune suppression, aucun déplacement, aucun écrasement par commande');
      if (!inside(a) && !lisible(a) && !listageAccord(a) && !dansTmp(a)) no(`la commande vise « ${a} », hors du dossier du projet`);
    }
  }
  }
  }
}

// Copie (cp, install, rsync) vers un dossier personnel : écrase-t-elle un fichier existant ? Inconnu = oui (prudence).
function ecraseCopie(x) {
  if (!Array.isArray(x.sources) || !x.sources.length || x.sources.some(v => v == null)) return true;
  const d = x.chemin; let estDossier = false; try { estDossier = statSync(real(d)).isDirectory(); } catch {}
  if (!(x.versDossier || estDossier || x.sources.length > 1)) return existsSync(real(d));
  for (const src of x.sources) {
    const l = fichiersDuMotif(src); if (!l) return true;
    if (l.some(f => existsSync(real(resolve(d, basename(f)))))) return true;
  }
  return false;
}
// Fichiers visés par un motif (joker seulement dans le dernier morceau) : sert à la corbeille du garde (garde v2).
function fichiersDuMotif(chemin) {
  // Joker seulement dans le dernier morceau (pg-*.png) : liste du dossier ; sinon le chemin tel quel.
  const d = dirname(chemin), b = basename(chemin);
  if (/[*?[{]/.test(d)) return null;
  if (!/[*?[]/.test(b)) return [chemin];
  if (/[{]/.test(b)) return null;
  const rx = new RegExp('^' + b.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
  try { return readdirSync(d).filter(n => rx.test(n) && !n.startsWith('.')).map(n => resolve(d, n)); } catch { return []; }
}
// suppressionAnodine (audit du 30/11, mode Classique) retirée par le garde v2 : toute suppression lisible dans les zones
// de travail est libre dès que le garde en garde une copie (ciblesSuppression + garderCopie), quel que soit l'âge du fichier.

// Patron (comme Claude Code en mode « accepter ») : lire, chercher, git en lecture, tests, écrire dans ses dossiers → sans
// demander. Seul ce qui est vraiment problématique est demandé à l’utilisateur. Les règles « toujours autoriser » qu'il a
// mémorisées (JACQUARD_ALLOW) évitent de redemander, sauf pour une suppression.
// Dossier où l’utilisateur a dit « toujours autoriser » l'écriture (patron seulement).
function dossierMemorise(p) {
  if (!PATRON) return false;
  try { const regles = process.env.JACQUARD_ALLOW && existsSync(process.env.JACQUARD_ALLOW) ? JSON.parse(readFileSync(process.env.JACQUARD_ALLOW, 'utf8')) : []; return regles.some(r => r.dossier && dedans(real(p), [resolve(r.dossier)])); } catch { return false; }
}
// Garde v2 (30/11) : classement du shell du patron. Quand le garde sait lire la commande (parcourir), il juge les VRAIES
// commandes de chaque morceau (nom du programme, sous-commande), pas des mots trouvés dans le texte : un « cp » dans un
// message, un « kill » dans un heredoc, « pip install » écrit dans un fichier de notes ne font plus de carte (journaux
// du 26 au 30/11). Commande illisible : les anciennes expressions, plus larges (prudence).
function risquesPatron(cmd, cmdSansMessages = cmd) {
  // Constantes DANS la fonction : elle est appelée avant leur ligne dans le fichier (hissage).
  const SYSTEME_NOMS = /^(docker|podman|systemctl|service|kill|pkill|killall|taskkill|shutdown|reboot|halt|poweroff|Stop-Process|Restart-Computer|Stop-Service|Start-Service|crontab|schtasks|at|launchctl|mount|umount|iptables|ufw|sysctl|modprobe|useradd|usermod|passwd|visudo)$/i;
  const INSTALL_NOMS = /^(npm|pnpm|yarn|bun|pip[\d.]*|uv|apt|apt-get|dpkg|winget|choco|brew|snap|dnf|yum|apk|pacman|gem|cargo|go)$/i;
  const DROITS_NOMS = /^(chmod|chown|chgrp|icacls|takeown|setfacl|cacls|attrib)$/i;
  let regles = [];
  try { if (process.env.JACQUARD_ALLOW && existsSync(process.env.JACQUARD_ALLOW)) regles = JSON.parse(readFileSync(process.env.JACQUARD_ALLOW, 'utf8')); } catch {}
  const c = cmd.trim(), cR = cmdSansMessages.trim();
  // Une règle « toujours autoriser » ne vaut que pour une commande simple : aucun opérateur (redirection, tube, enchaînement,
  // sous-commande, tee, xargs, -exec, -delete), et jamais pour un interpréteur ou une affectation (audit global S2).
  const COMPOSEE = /[;&|`<>]|\$\(|\b(tee|xargs)\b|\s-exec\b|\s-delete\b|\n/;
  const PREFIXE_INTERDIT = /^([A-Za-z_]\w*=|(bash|sh|zsh|cmd|powershell|pwsh|python3?|node|deno|bun|perl|ruby)\b)/i;
  const memorise = !COMPOSEE.test(c) && regles.some(r => r.outil === tool && r.prefixe && !PREFIXE_INTERDIT.test(r.prefixe) && c.toLowerCase().startsWith(String(r.prefixe).toLowerCase()));
  // INTERDIT : forcer un push ou réécrire l'historique.
  if (/\bgit\s+push\b[^;&|]*(\s--force\b|\s-f\b|\s--force-with-lease\b|\s\+)|\bgit\s+(filter-branch|filter-repo)\b/i.test(c)) abs('git push forcé ou réécriture de l\'historique : interdit (demande à l’utilisateur de le faire lui-même)');
  const raw = String(ti.command || '');
  const morceaux = tool === 'Bash' ? parcourir(raw) : null;
  const segs = morceaux ? morceaux.map(m => m.s).filter(s => s.nom) : null;
  // Sous-commande (git : options globales et leur valeur sautées, « git -C dossier log » → log).
  const sc = s => { const a = s.args; let k = 0; while (k < a.length && /^-/.test(a[k].val)) k += s.nom === 'git' && /^(-C|-c|--git-dir|--work-tree|--namespace)$/.test(a[k].val) ? 2 : 1; return a[k]?.val || ''; };
  // ---------- Suppression ----------
  // PowerShell (PC, 01/12, Q104-Q106) : la commande est lue comme PowerShell la lit (server/lecteur-ps.mjs). Seul l'argument
  // chemin d'une VRAIE commande de suppression est jugé : un motif de Select-String ou de -match n'est plus un chemin.
  //   - cible calculable dans un sous-dossier du dossier temporaire du système, créé par la même commande : LIBRE ;
  //   - cible inconnue (variable non suivie, $_, cmd /c del…) ou ailleurs dans le dossier temporaire : ACCORD ;
  //   - fichier sensible ou hors des dossiers de travail : INTERDIT, avec le vrai chemin dans la raison ;
  //   - dans les dossiers de travail : comme Bash (LIBRE si une copie est gardée, sinon ACCORD).
  // Commande illisible pour le lecteur (guillemet ouvert, & $x…) : l'ancienne règle sur le texte, inchangée.
  const lu = tool === 'PowerShell' ? suppressionsPS(raw, { cwd, env: process.env, home: homedir(), plateforme: process.platform }) : null;
  if (lu?.lisible) {
    suppression = false;
    for (const s of lu.suppressions) {
      if (s.chemin == null) { no(`suppression définitive : le garde ne peut pas savoir ce que « ${s.commande} » supprime${s.raison ? ` (${s.raison})` : ''}`, { suppression: true }); continue; }
      if (forbiddenPath(s.chemin)) abs(`suppression d'un fichier sensible (« ${s.chemin} »)`);
      if (tempCreeParLaCommande(s.chemin, lu.crees)) { libres.push(`suppression d'un dossier temporaire créé par la commande (« ${s.chemin} »)`); continue; }
      if (sousTemp(s.chemin)) { no(`suppression dans le dossier temporaire d'un élément que la commande n'a pas créé (« ${s.chemin} »)`, { suppression: true }); continue; }
      if (!zoneTravail(s.chemin)) abs(`suppression hors de tes dossiers de travail (« ${s.chemin} ») : interdit, demande à l’utilisateur`);
      const l = fichiersDuMotif(s.chemin);
      if (l && garderCopie(l, 'suppression')) libres.push(`suppression (copie gardée : ${l.length} élément(s))`);
      else no(`suppression définitive de « ${s.chemin} » : le garde ne peut pas en garder une copie`, { suppression: true });
    }
  }
  // Lisible : seules les vraies commandes qui suppriment comptent (rm, rmdir, unlink, shred, truncate, git clean / reset
  // --hard / branch -D / rm, find -delete, python qui supprime). Illisible : le texte (SUPPR), comme avant.
  else if (segs) {
    suppression = segs.some(s => /^(rm|rmdir|unlink|shred|truncate|del|erase|rd|Remove-Item|ri)$/i.test(s.nom)
      || (s.nom === 'git' && (/^(clean|rm)$/.test(sc(s)) || (sc(s) === 'reset' && s.args.some(a => a.val === '--hard')) || (sc(s) === 'branch' && s.args.some(a => /^-(D|d|-delete)$/.test(a.val)))))
      || (s.nom === 'find' && s.args.some(a => a.val === '-delete'))
      || (estPython(s.nom) && (() => { const p = codePython(s, morceaux.find(m => m.s === s)?.base || cwd); return p.code == null ? false : PY_SUPPR.test(String(p.code)); })())
      // Commande passée à un autre programme (sh -c 'rm …', xargs rm, find -exec rm, sudo rm…) : le texte compte.
      || (/^(bash|sh|zsh|dash|ksh|fish|eval|source|xargs|parallel|find|sudo|doas|su|env|nohup|timeout|watch|nice|ssh)$/i.test(s.nom) && SUPPR.test(s.args.map(a => a.val).join(' '))));
  }
  if (suppression && !lu?.lisible) {
    const cibles = [...c.matchAll(/(?:^|[\s"'=(])((?:[a-z]:)?[\\/][^\s"'`|;&<>)]*|[^\s"'`|;&<>]*\.\.[\\/][^\s"'`|;&<>]*)/gi)].map(m => m[1]).filter(p => !/^[\\/]dev[\\/]null$/i.test(p) && !/^[\\/]tmp([\\/]|$)/.test(p));
    const dehors = cibles.find(p => !inside(p) && !zoneTravail(p));
    if (dehors) abs(`suppression hors de tes dossiers de travail (« ${dehors} ») : interdit, demande à l’utilisateur`);
    // LIBRE si le garde sait quels fichiers partent ET en garde une copie (corbeille du garde) ; sinon ACCORD.
    const cs = ciblesSuppression(morceaux);
    if (cs && garderCopie(cs.filter(f => !dansTmp(f) && !tmpSys(f)), 'suppression')) { suppression = false; libres.push(`suppression (copie gardée : ${cs.length} élément(s))`); }
    else { no('suppression définitive : le garde ne peut pas en garder une copie (commande illisible, git clean / reset --hard, find -delete, python, ou plus de 100 Mo)', { suppression: true }); return; }
  }
  if (memorise) return;
  // ---------- Écriture hors des zones de travail (avant tout le reste : la cible est connue) ----------
  const E = ecritures(raw);
  if (E.sur) {
    const dehors = E.cibles.find(x => !zoneTravail(x.chemin));
    if (dehors) no(codeEnService(dehors.chemin) ? `« ${dehors.chemin} » : ${MSG_CODE}` : `écrit ou modifie hors de tes dossiers de travail (« ${dehors.chemin} »)`);
    // Dossiers personnels (Travail, Études, Suivi…) : écraser, déplacer ou remplacer est LIBRE si une copie est gardée avant.
    if (central) {
      const vise = E.cibles.filter(x => dansCentral(x.chemin) && (x.detruit || (/^(cp|install|rsync)$/.test(x.par) ? ecraseCopie(x) : /^(dd|&?>.*|python)$/.test(x.par))));
      const sources = segs ? segs.filter(s => s.nom === 'mv').flatMap(s => { const b = morceaux.find(m => m.s === s)?.base || cwd; return s.args.filter(a => !/^-/.test(a.val)).slice(0, -1).map(a => { const v = cheminMot(a); return v == null ? null : resolve(b, v); }); }) : [];
      if (vise.length && (sources.includes(null) || !garderCopie([...vise.map(x => x.chemin), ...sources.filter(x => x && dansCentral(x))], 'ecrasement')))
        no('dossier personnel (Travail, Études, Suivi…) : déplacement ou écrasement sans copie possible');
      else if (vise.length) libres.push('dossier personnel : écrasement ou déplacement, copie gardée');
    }
  } else {
    const ECRIT = /(>|\btee\b|\bsed\s+-i|\b(mv|cp|ln|install|touch|mkdir|truncate|dd|Set-Content|Out-File|Add-Content|Copy-Item|Move-Item|New-Item)\b)/i;
    const cS = sansNull(texteShell(cR));
    if (ECRIT.test(cS)) {
      const morc = cR.split(/;|&&|\|\||\n/).filter(seg => ECRIT.test(sansNull(texteShell(seg))));
      const chemins = morc.flatMap(seg => [...seg.matchAll(/(?:^|[\s"'=>(])((?:[a-z]:)?[\\/][^\s"'`|;&<>)]*|[^\s"'`|;&<>]*\.\.[\\/][^\s"'`|;&<>]*)/gi)].map(m => m[1]));
      const dehors = chemins.find(p => p.length > 1 && !/^([\/]dev[\/]null|NUL)$/i.test(p) && !zoneTravail(p));
      if (dehors) no(`écrit ou modifie hors de tes dossiers (« ${dehors} »)`);
      if (central && /\b(mv|move|Move-Item|ren|Rename-Item|cp|copy|Copy-Item)\b|>(?!>)/i.test(cS) && (chemins.some(p => dansCentral(p)) || dansCentral(cwd))) no('dossier personnel (Travail, Études, Suivi…) : déplacement ou écrasement (commande que le garde ne sait pas lire : pas de copie possible)');
    }
  }
  // ---------- Le reste, par famille ----------
  const cheminsCmd = [...c.matchAll(/(?:^|[\s"'=>(])((?:[a-z]:)?[\\/][^\s"'`|;&<>)]*|[^\s"'`|;&<>]*\.\.[\\/][^\s"'`|;&<>]*)/gi)].map(m => m[1]).filter(p => p.length > 1 && !/^[\\/](dev[\\/]null|tmp)([\\/]|$)/i.test(p));
  const toutDedans = cheminsCmd.every(p => zoneTravail(p));
  if (segs) {
    for (const s of segs) {
      const n = s.nom, a = s.args.map(x => x.val), sous = sc(s);
      // git : publier (push) = action vers l'extérieur (déjà une carte EXTÉRIEUR) ; reset --hard / clean = suppression.
      if (n === 'git' && sous === 'push') { if (pushForgePermis()) libres.push('git push d\'une branche de travail vers la forge'); else no('git : publie hors de la machine (push)'); }
      // Système et services (arrêt, redémarrage, tâche planifiée, conteneurs) : ACCORD.
      if (SYSTEME_NOMS.test(n)) no(`système ou service (${n} : arrêt, redémarrage, tâche planifiée, conteneur)`);
      // Installation : dans le projet ou $TMPDIR (paquets locaux, --target, venv) LIBRE ; globale ou système ACCORD.
      const install = (INSTALL_NOMS.test(n) && a.some(x => /^(i|install|add|ci|update|upgrade|uninstall|remove)$/.test(x)))
        || (estPython(n) && a[0] === '-m' && /^pip/.test(a[1] || '') && a.includes('install'));
      if (install) {
        const globale = /^(apt|apt-get|dpkg|winget|choco|brew|snap|dnf|yum|apk|pacman)$/i.test(n) || a.some(x => /^(-g|--global|--user|--system|--break-system-packages)$/.test(x)) || (n === 'yarn' && a[0] === 'global');
        const pipSansCible = (/^pip/.test(n) || estPython(n)) && !a.some(x => /^(--target|-t|--prefix)$/.test(x) || /^--target=/.test(x)) && !/(^|[\\/])(\.?venv|env)[\\/](bin|Scripts)[\\/]/.test(String(s.cmd?.val || ''));
        if (globale || pipSansCible || !toutDedans) no(`installation de logiciel ${globale ? 'globale ou système' : pipSansCible ? 'python hors d\'un venv ou d\'un dossier cible (--target)' : 'hors de tes dossiers'}`);
        else libres.push(`installation locale (${n})`);
      }
      // Droits : chmod dans ses zones sans rendre un fichier modifiable par tous : LIBRE ; propriétaire, ACL : ACCORD.
      if (DROITS_NOMS.test(n)) {
        const ouvert = n === 'chmod' && a.some(x => /^[0-7]?[0-7][0-7][2367]$/.test(x) || /^[ugo]*[ao][ugo]*\+[rx]*w|^\+[rx]*w/.test(x));
        if (n !== 'chmod' || ouvert || !toutDedans) no(`droits des fichiers (${n})`); else libres.push('chmod dans ses dossiers');
      }
      // Code en ligne (python -c, node -e, bash -c) : LIBRE, contenu par le bac à sable Bash et relu par l'analyse
      // EXTÉRIEUR (réseau, envoi). Seul -EncodedCommand (illisible) reste une carte.
      if (/^(powershell|pwsh)(\.exe)?$/i.test(n) && a.some(x => /^-e(nc|ncodedcommand)?$/i.test(x))) no('code exécuté en ligne illisible (-EncodedCommand)');
      if (PROG_RESEAU.test(n.replace(/\.exe$/i, '')) && !(n === 'gh' && !s.args.some(x => x.dyn || x.joker) && ghLecture(a))) no('réseau sortant');
    }
  } else {
    const R = [
      [/\bgit\s+push\b/i, 'git : publie hors de la machine (push)', () => pushForgePermis()],
      [/\b(curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|Start-BitsTransfer|ssh|scp|sftp|nc|ncat|telnet|ftp)\b/i, 'réseau sortant'],
      [/\b(docker|systemctl|service|kill|pkill|killall|taskkill|shutdown|reboot|Stop-Process|Restart-Computer|Stop-Service|crontab|schtasks|reg\s+(add|delete|import))\b/i, 'système ou service (arrêt, redémarrage, tâche planifiée)'],
      [/\b(npm\s+(i|install|uninstall|update)|pnpm\s+(add|install)|yarn\s+add|pip3?\s+install|apt(-get)?\s|winget|choco)\b/i, 'installation de logiciel', () => !/\b(npm|pnpm|yarn)\b[^;&|]*\s(-g|--global)\b|\bsudo\b|--user\b|\b(apt(-get)?|winget|choco|brew|snap|dnf|yum)\s/i.test(c) && (!/\bpip3?\s+install\b/i.test(c) || /(--target|-t)\s|(\.?venv|env)[\\/](bin|Scripts)[\\/]pip/i.test(c)) && toutDedans],
      [/\b(chmod|chown|icacls|takeown|setfacl)\b/i, 'droits des fichiers', () => /\bchmod\b/i.test(c) && !/\b(chown|icacls|takeown|setfacl)\b/i.test(c) && !/\bchmod\b[^;&|]*(\s[0-7]?[0-7][0-7][2367]\b|\s[ugo]*[ao][ugo]*\+[rx]*w|\s\+[rx]*w)/i.test(c) && toutDedans],
      [/-EncodedCommand\b/i, 'code exécuté en ligne illisible (-EncodedCommand)'],
    ];
    for (const [rx, raison, libre] of R) if (rx.test(cR)) { if (libre && libre()) libres.push(raison); else no(raison); }
  }
}
// Fichiers qu'une suppression lisible vise vraiment (chemins absolus, jokers du dernier morceau développés), ou null si le
// garde ne peut pas le savoir (shell imbriqué, xargs, git clean / reset --hard / branch -D, find -delete, python qui
// supprime, variable inconnue, fichier sensible, hors des zones de travail).
// (fonctions, pas des const : le garde juge dès le chargement du module, avant cette ligne)
function moduleSansSuppression(s) { const v = s.args.map(x => x.val); const i = v.findIndex(x => /^-[a-zA-Z]*m$/.test(x)); return i >= 0 && !!s.args[i + 1] && !s.args[i + 1].dyn && /^(py_compile|compileall)$/.test(String(v[i + 1])); }
function ciblesSuppression(morceaux) {
  if (!morceaux) return null;
  const out = [];
  for (const { s, base, baseSure } of morceaux) {
    if (!s.nom) continue;
    if (/^(shred|truncate|del|erase|rd|Remove-Item|ri)$/i.test(s.nom)) return null;
    if (/^(bash|sh|zsh|dash|ksh|fish|eval|source|\.|xargs|parallel|ssh|su|sudo|doas)$/i.test(s.nom)) return null;
    if (s.nom === 'find' && s.args.some(a => /^-(delete|exec|execdir|ok|okdir)$/.test(a.val))) return null;
    if (estPython(s.nom)) {
      const p = codePython(s, base);
      // « python3 -m py_compile / compileall » (04/12, Q151) : modules de la bibliothèque standard qui compilent (écrivent
      // des .pyc, jugés comme écritures ailleurs) et ne suppriment rien : ils ne rendent pas illisible une suppression
      // voisine (« rm -rf $D » dans $TMPDIR). Tout autre module ou code illisible : inconnu, comme avant.
      if (p.code == null && p.source === 'module' && moduleSansSuppression(s)) continue;
      if (p.code == null || PY_SUPPR.test(String(p.code))) return null;
      continue;
    }
    let gb = base, cibles = null;
    if (s.nom === 'git') {
      const a = s.args; let k = 0;
      while (k < a.length && /^-/.test(a[k].val)) { if (a[k].val === '-C' && a[k + 1]) { const v = cheminMot(a[k + 1]); if (v == null) return null; gb = resolve(base, v); k += 2; } else k++; }
      const sous = a[k]?.val || '';
      if (sous === 'clean' || (sous === 'reset' && a.some(x => x.val === '--hard')) || (sous === 'branch' && a.some(x => /^-(D|d|-delete)$/.test(x.val)))) return null;
      if (sous !== 'rm') continue;
      cibles = a.slice(k + 1).filter(x => !/^-/.test(x.val));
    } else if (/^(rm|unlink|rmdir)$/.test(s.nom)) cibles = s.args.filter(a => !/^-/.test(a.val) && a.val !== '--');
    else continue;
    for (const a of cibles) {
      const v = cheminMot(a); if (v == null) return null;
      if (!/^([a-z]:)?[\\/]/i.test(v) && !baseSure && gb === base) return null;
      const liste = fichiersDuMotif(resolve(gb, v)); if (!liste) return null;
      // /tmp hors de SON dossier temporaire ($TMPDIR) : brouillons d'un autre projet, jamais supprimés sans accord.
      const horsZone = f => forbiddenPath(f) || !zoneTravail(f) || (tmpSys(f) && !dansTmp(f) && !inside(f));
      if (horsZone(resolve(gb, v))) return null; // le motif lui-même (un motif qui ne trouve rien ailleurs ne passe pas)
      for (const f of liste) { if (horsZone(f)) return null; out.push(f); }
    }
  }
  return out;
}

// ---------- Note de dangerosité (#35, « ok noyau 1 ») ----------
// Niveau Exécution hors projets de code (liste blanche) : quelques gestes sans risque et réversibles, hors liste blanche,
// sont NOTÉS au lieu d'être refusés. 0 = sans effet durable (dossier temporaire du projet) ; 1 = réversible et confiné
// (fichier créé par CE fil, copie gardée ; sed -i avec sauvegarde neuve sur un fichier du projet) ; 2 = au-dessus du
// seuil (refus expliqué, comme avant). null = geste non noté (règles habituelles). mkdir et cp -n sont déjà dans la liste
// blanche (C4). Rien d'autre : ni -r, ni joker, ni variable, ni enchaînement, ni dossier personnel, ni fichier sensible.
// Fichiers créés par ce fil (Write sur un chemin absent, noté par instantane() dans les dernières 24 h).
function creesParLeFil() {
  const out = new Set(), f = process.env.JACQUARD_SNAP ? resolve(process.env.JACQUARD_SNAP, 'index.jsonl') : null, fil = process.env.JACQUARD_FIL;
  if (!f || !fil || !existsSync(f)) return out;
  try {
    const t = readFileSync(f, 'utf8'), lignes = t.slice(Math.max(0, t.length - 4 * 1024 * 1024)).split('\n'), depuis = Date.now() - 24 * 3600e3;
    for (const l of lignes) { let e; try { e = JSON.parse(l); } catch { continue; } if (e && e.fil === fil && e.existait === false && e.chemin && Date.parse(e.at) > depuis) out.add(real(e.chemin)); }
  } catch {}
  return out;
}
function noteDanger(c) {
  const morceaux = parcourir(c); if (!morceaux || morceaux.length !== 1) return null;
  const { s, base, baseSure } = morceaux[0];
  if (!s.nom || s.redirs.length || s.affect.length || s.corps != null || s.cmd?.dyn) return null;
  // $TMPDIR résolu par cheminMot ; toute autre variable, ou un joker : null (non noté).
  const chemin = a => { if (a.joker) return null; const v = cheminMot(a); if (v == null || (!/^([a-z]:)?[\\/]/i.test(v) && !baseSure)) return null; return resolve(base, v); };
  const fichierPropre = p => { if (forbiddenPath(p) || dansCentral(p) || surAccord(p) || dansVersions(p)) return false; try { return lstatSync(real(p)).isFile(); } catch { return false; } };
  if (s.nom === 'rm') {
    const opts = s.args.filter(a => /^-/.test(a.val)), fic = s.args.filter(a => !/^-/.test(a.val));
    if (!fic.length || opts.some(o => !/^-[fv]+$/.test(o.val))) return null;      // jamais -r, -d, -i, --
    const cibles = fic.map(chemin); if (cibles.includes(null)) return null;
    const crees = creesParLeFil(); let note = 0;
    for (const p of cibles) {
      if (!fichierPropre(p)) return null;
      if (dansTmp(p)) continue;                                                   // brouillon du dossier temporaire : 0
      if (inside(p) && crees.has(real(p))) { note = 1; continue; }                // fichier créé par ce fil : 1
      return null;
    }
    if (note && !garderCopie(cibles.filter(p => !dansTmp(p)), 'suppression')) note = 2;
    return { note, geste: `rm de ${cibles.length} fichier(s) ${note ? 'créé(s) par ce fil (copie gardée)' : 'du dossier temporaire du projet'}`, cibles };
  }
  if (s.nom === 'sed') {
    // Seulement des substitutions s/…/…/ (drapeaux g, i, I, chiffres) : ni « e » (lance une commande), ni « w » (écrit un
    // autre fichier), ni script -f. Sauvegarde obligatoire (-i.bak, --in-place=.bak) et NEUVE : elle n'écrase rien.
    const SUBST = /^\s*(\d+(,\d+)?|\$)?s([^\w\s\\])((?:\\.|(?!\3)[^\n])*)\3((?:\\.|(?!\3)[^\n])*)\3[gIi0-9]*\s*$/;
    let suffixe = null; const exprs = [], fic = [];
    for (let k = 0; k < s.args.length; k++) {
      const v = String(s.args[k].val);
      let m;
      if ((m = v.match(/^-i(\.[\w.~-]+)$/)) || (m = v.match(/^--in-place=(\.[\w.~-]+)$/))) { if (suffixe) return null; suffixe = m[1]; continue; }
      if (/^-[Er]$|^--regexp-extended$/.test(v)) continue;
      if (/^(-e|--expression)$/.test(v)) { const e = s.args[++k]; if (!e || e.dyn) return null; exprs.push(String(e.val)); continue; }
      if (/^-/.test(v)) return null;                                               // -i sans suffixe, -n, -f, -s, -z, --follow-symlinks…
      if (!exprs.length && !fic.length && !s.args.slice(0, k).some(a => /^(-e|--expression)$/.test(a.val))) { if (s.args[k].dyn) return null; exprs.push(v); continue; }
      fic.push(s.args[k]);
    }
    if (!suffixe || !exprs.length || !fic.length || !exprs.every(e => SUBST.test(e))) return null;
    const cibles = fic.map(chemin); if (cibles.includes(null)) return null;
    let note = 0;
    for (const p of cibles) {
      if (!fichierPropre(p) || existsSync(real(p) + suffixe)) return null;        // sauvegarde déjà là : elle serait écrasée
      if (dansTmp(p)) continue;
      if (inside(p)) { note = 1; continue; }
      return null;
    }
    return { note, geste: `sed -i${suffixe} (substitution, sauvegarde neuve) sur ${cibles.length} fichier(s)`, cibles };
  }
  return null;
}
function journalNote(nd) {
  const f = process.env.JACQUARD_NOTES_LOG || (process.env.JACQUARD_LOG ? resolve(dirname(process.env.JACQUARD_LOG), 'garde-notes.jsonl') : null);
  if (!f) return;
  try { appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), fil: process.env.JACQUARD_FIL || null, projet: process.env.JACQUARD_PROJET || null, tool, commande: String(ti.command || '').slice(0, 300), note: nd.note, geste: nd.geste }) + '\n'); } catch {}
}

// Outils MCP : ceux de Jacquard, ou les outils de connecteurs explicitement permis pour ce projet. Rien d'autre.
if (tool.startsWith('mcp__') && !tool.startsWith('mcp__jacquard__')) {
  const ok = (process.env.JACQUARD_MCP_OK || '').split(',').filter(Boolean);
  if (!ok.includes(tool)) abs(`outil de connecteur non autorisé pour ce projet (${tool})`);
  // 30/11 (fiche 747c406cf091) : écriture, suppression ou partage par un connecteur claude.ai, même s'il était permis.
  if (estEcritureConnecteur(tool)) abs('écriture, suppression ou partage par un connecteur claude.ai interdits aux agents (lecture seule) : prépare un brouillon ou une carte pour l’utilisateur');
  if (/__(send_message|reply|forward|trash|delete|share_file|create_event|update_event|respond_to_event|slack_send_message$|schedule_message|mark_.*spam)/.test(tool)) abs('envoi, suppression ou partage interdits aux agents : prépare un brouillon pour l’utilisateur');
}

// ---------- Garde v2 : contenu externe non fiable (anti-injection) ----------
// Le contenu venu de l'extérieur (mail, page web, agenda, Drive, messagerie, fichier téléchargé) est une DONNÉE : il
// n'accorde jamais un droit (les accords viennent seulement du serveur, d'un clic ou d'une phrase de l’utilisateur). Mais un
// fil qui en a lu peut avoir été piégé : dans ce fil, toute sortie qui peut emporter des données (adresse web chargée,
// longue recherche) demande l'accord, avec l'adresse exacte affichée. La marque est posée par le garde lui-même, dans
// data/instantanes/souillure (intouchable par les agents), et dure 24 h pour ce fil.
const OUTILS_SOURCE_EXTERNE = new Set(['chercher_mails', 'lire_mail', 'telecharger_pieces_jointes', 'lire_agenda', 'chercher_drive', 'lire_fichier_drive', 'lire_taches', 'chercher_contacts', 'chercher_youtube', 'lire_youtube', 'drive_lister_recents', 'sheets_lire', 'drive_telecharger', 'lire_messages', 'chercher_messages', 'lire_conversation_messagerie', 'telecharger', 'lire_page', 'trouver_dans_page', 'recuperer_telechargement', 'navigateur_voir', 'navigateur_aller', 'pc_recuperer_fichier', 'pc_lire'].map(n => `mcp__jacquard__${n}`));
const FIL_SOUILLURE = process.env.JACQUARD_SNAP && process.env.JACQUARD_FIL ? resolve(process.env.JACQUARD_SNAP, 'souillure', `${String(process.env.JACQUARD_FIL).replace(/[^\w-]/g, '_')}.json`) : null;
// N3 (07/12) : une pièce envoyée par l’utilisateur dans le chat (empreinte inscrite par le serveur à l'envoi) n'est pas du contenu
// externe. Un fichier de mail, de page ou de téléchargement, même rangé sous pieces-jointes/, reste externe.
const REG_PJ = process.env.JACQUARD_SNAP ? resolve(process.env.JACQUARD_SNAP, 'pieces-proprio.json') : null;
function pieceDeUtilisateur(f) {
  try {
    if (!REG_PJ || !existsSync(REG_PJ) || !existsSync(f) || statSync(f).size > 30 * 1024 * 1024) return false;
    const h = createHash('sha256').update(readFileSync(f)).digest('hex');
    return Object.prototype.hasOwnProperty.call(JSON.parse(readFileSync(REG_PJ, 'utf8')), h);
  } catch { return false; }
}
const sourceExterne = () => OUTILS_SOURCE_EXTERNE.has(tool) || tool === 'WebFetch' || tool === 'WebSearch' || /^mcp__playwright__browser_(navigate|snapshot|navigate_back|navigate_forward)$/.test(tool)
  || (tool.startsWith('mcp__') && !tool.startsWith('mcp__jacquard__') && !tool.startsWith('mcp__playwright__'))
  || (tool === 'Read' && /[\\/](T[ée]l[ée]chargements|Downloads|pieces-jointes|pièces-jointes)[\\/]/i.test(String(ti.file_path || '')) && !pieceDeUtilisateur(String(ti.file_path || '')));
const souillure = (() => { try { if (!FIL_SOUILLURE || !existsSync(FIL_SOUILLURE)) return null; const s = JSON.parse(readFileSync(FIL_SOUILLURE, 'utf8')); return Date.now() - Date.parse(s.at) < 24 * 3600e3 ? s : null; } catch { return null; } })();
function marquerSouillure() {
  if (!FIL_SOUILLURE || !sourceExterne()) return;
  try { mkdirSync(dirname(FIL_SOUILLURE), { recursive: true }); writeFileSync(FIL_SOUILLURE, JSON.stringify({ at: new Date().toISOString(), outil: tool })); } catch {}
}
// Formulaire Google (#17, « ok noyau 6 ») : ouvert dans ce fil (carte acceptée ou non) depuis moins de 6 h → aucun clic
// d'envoi par l'agent. La marque est posée par le garde (data/instantanes/formulaires, intouchable par les agents).
const FIL_FORMULAIRE = process.env.JACQUARD_SNAP && process.env.JACQUARD_FIL ? resolve(process.env.JACQUARD_SNAP, 'formulaires', `${String(process.env.JACQUARD_FIL).replace(/[^\w-]/g, '_')}.json`) : null;
const formulaireOuvert = (() => { try { if (!FIL_FORMULAIRE || !existsSync(FIL_FORMULAIRE)) return false; return Date.now() - Date.parse(JSON.parse(readFileSync(FIL_FORMULAIRE, 'utf8')).at) < 6 * 3600e3; } catch { return true; } })();
function marquerFormulaire(url) {
  if (!FIL_FORMULAIRE) return;
  try { mkdirSync(dirname(FIL_FORMULAIRE), { recursive: true }); writeFileSync(FIL_FORMULAIRE, JSON.stringify({ at: new Date().toISOString(), url: String(url).slice(0, 300) })); } catch {}
}
const MSG_SOUILLURE = s => `fil exposé à du contenu externe (lu par « ${String(s.outil).replace(/^mcp__\w+?__/, '')} » à ${String(s.at).slice(11, 16)}) : cette sortie peut emporter des données`;

// Recherche web (accord écrit de l’utilisateur « ok noyau tout » du 01/12, docs/propositions-noyau-recherche.md) : la marque
// « fil exposé » posée par le web lui-même (WebSearch, WebFetch) ne compte plus pour la recherche suivante ; après un mail,
// un fichier, le PC…, une recherche de plus de 120 caractères demande toujours l'accord ; au-delà de 300, toujours.
// 03/12 (Q146, « ça ne devrait pas être une demande ») : une page web PUBLIQUE lue par lire_page, telecharger ou le
// navigateur compte comme WebFetch (même source : le web) ; seuls un mail, un fichier, l'agenda, le PC… gardent la règle.
const WEB_PUBLIC = new Set(['WebSearch', 'WebFetch', 'mcp__jacquard__lire_page', 'mcp__jacquard__trouver_dans_page', 'mcp__jacquard__chercher_web', 'mcp__jacquard__telecharger', 'mcp__jacquard__navigateur_voir', 'mcp__jacquard__navigateur_aller', 'mcp__playwright__browser_navigate', 'mcp__playwright__browser_snapshot', 'mcp__playwright__browser_navigate_back', 'mcp__playwright__browser_navigate_forward']);
if (tool === 'WebSearch') {
  const q = String(ti.query || '');
  if (q.length > 300) no('recherche trop longue (risque de fuite de données dans la requête)');
  else if (souillure && !WEB_PUBLIC.has(souillure.outil) && q.length > 120) no(`${MSG_SOUILLURE(souillure)} — recherche : « ${q.slice(0, 300)} »`);
}

// K3 (30/11) : un chemin du PC cité par un outil Jacquard de contrôle du PC passe par les mêmes interdits que Bash.
if (/^mcp__jacquard__pc_(ouvrir|lire|recuperer_fichier|deposer_fichier)$/.test(tool)) {
  for (const c of [ti.chemin, ti.vers, ti.source].filter(Boolean).map(x => String(x).replace(/\\/g, '/').toLowerCase()))
    if (forbiddenPath(c)) abs(`zone toujours protégée (${c.slice(0, 200)})`);
  if (/(^|\/)administratif(\/|$)/.test(String(ti.vers || '').replace(/\\/g, '/').toLowerCase())) abs('dépôt dans Administratif : jamais par un agent');
}

if (tool === 'WebFetch' || tool === 'mcp__playwright__browser_navigate' || tool === 'mcp__jacquard__telecharger' || tool === 'mcp__jacquard__trouver_dans_page' || tool === 'mcp__jacquard__navigateur_aller') {
  const url = String(ti.url || '');
  let u; try { u = new URL(url); } catch { abs('adresse invalide'); }
  // Garde v2 : file://, data:, javascript:… = lecture locale ou script déguisés : INTERDIT.
  if (!/^https?:$/.test(u.protocol)) abs('seules les pages http(s) sont autorisées');
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[?::1|0\.0\.0\.0)/i.test(u.hostname) || /\.ts\.net$|\.local$/i.test(u.hostname)) no('adresse du réseau local interdite');
  // Une adresse qui transporte beaucoup de données ressemble à une fuite (injection de prompt).
  if (u.search.length > 300 || u.pathname.length > 400) no('adresse trop longue (risque de fuite de données dans l\'URL)');
  else if (souillure) { let charge = u.search + u.hash; try { charge = decodeURIComponent(charge); } catch {} if (charge.length > 64 || u.pathname.length > 160 || /^[^.]{40,}\./.test(u.hostname)) no(`${MSG_SOUILLURE(souillure)} — adresse : ${url.slice(0, 400)}`); }
  // Formulaire Google (#17, « ok noyau 6 ») : seule exception à « Google seulement par les connecteurs ». Carte de l’utilisateur
  // pour l'ouvrir dans le navigateur de Jacquard ; l'envoi, c'est son clic (refus net plus bas pour l'agent).
  const formGoogle = (/^docs\.google\.com$/i.test(u.hostname) && /^\/forms\//.test(u.pathname)) || /^forms\.gle$/i.test(u.hostname);
  if (formGoogle) {
    if (rules.formulaires_google !== 'carte') abs('formulaire Google : fermé (regles.yaml › garde.formulaires_google)');
    if (!/^mcp__(playwright__browser_navigate|jacquard__navigateur_aller)$/.test(tool)) abs('formulaire Google : seulement dans le navigateur de Jacquard, après la carte de l’utilisateur (ni WebFetch, ni telecharger)');
    if (/\/formResponse\b/i.test(u.pathname)) abs('formulaire Google : envoyer des réponses par une adresse est interdit ; c\'est l’utilisateur qui clique Envoyer');
    marquerFormulaire(url);
    no(`formulaire Google à ouvrir et remplir dans le navigateur de Jacquard : ${url.slice(0, 300)} (l'envoi restera ton clic, dans la colonne de droite)`);
  } else for (const rx of rules.domaines_interdits || []) if (new RegExp(rx, 'i').test(u.hostname)) abs(`domaine interdit (${u.hostname})`);
  // Sites marchands (#58, « ok noyau 4 ») : fiches produits en lecture seule (GET de WebFetch ou de telecharger). Jamais le
  // navigateur, jamais une page de compte, de connexion, de panier, de commande ou de paiement.
  // 01/12 (« OK, noyau, navigateur : lecture libre, accord pour les actions extérieures. ») : lisibles aussi dans le
  // navigateur ; une page de compte, connexion, panier, commande ou paiement se demande (carte), au lieu d'un refus net.
  if ((rules.domaines_lecture_seule || []).some(rx => new RegExp(rx, 'i').test(u.hostname))) {
    if (/(^|[\/._-])(gp\/(cart|buy|css|your-account|wishlist|registry|yourstore|aw\/c)|ap|signin|sign-in|sign_in|login|logon|connexion|identification|compte|mon-compte|moncompte|account|myaccount|my-account|wishlist|liste-envies|basket|caddie|cart|panier|checkout|order|orders|commande|commandes|payment|paiement|buy|achat|acheter)([\/._?=&-]|$)/i.test(u.pathname + u.search)) no(`site marchand ou de paiement : page de compte, de connexion, de panier, de commande ou de paiement (« ${u.pathname.slice(0, 80)} »)  : à confirmer par l’utilisateur`);
  }
  // Environnement « Sites choisis » (server/environnements.mjs ; N4 du 30/11, « ok accès ») : seulement ces domaines
  // (et leurs sous-domaines s'ils sont écrits « *.exemple.fr »).
  if (process.env.JACQUARD_DOMAINES !== undefined) {
    const PERMIS = process.env.JACQUARD_DOMAINES.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const h = u.hostname.toLowerCase();
    if (!PERMIS.some(d => h === d || (d.startsWith('*.') && h.endsWith(d.slice(1))))) abs(`site hors de l'environnement du fil (${u.hostname}) : seulement ${PERMIS.join(', ') || 'aucun'}`);
  }
  // Pages de paiement, d'abonnement ou de facturation, sur n'importe quel site (audit global S5) : carte depuis le 01/12
  // (« lecture libre, accord pour les actions extérieures ») ; payer reste toujours à l’utilisateur (refus net plus bas).
  if (/(^|[\/._-])(billing|checkout|payment|paiement|payer|cart|panier|subscribe|abonnement|upgrade|purchase|achat|commande|order)([\/._?=-]|$)/i.test(u.pathname + u.search)) no('page de paiement, d\'achat ou d\'abonnement : à ouvrir seulement avec l\'accord de l’utilisateur (payer reste à lui)');
}

// Navigateur des agents : lire et naviguer est libre ; une action qui ENVOIE quelque chose (bouton envoyer, valider,
// payer, publier, se connecter, supprimer…, ou Entrée / submit dans un champ) se demande à l’utilisateur (refus hors patron).
// Jamais de compte Google par le navigateur : uniquement les connecteurs (règle de l’utilisateur).
if (/^mcp__(playwright__browser_(click|type|fill_form|press_key|select_option|drag|file_upload|handle_dialog)|jacquard__navigateur_agir)$/.test(tool)) {
  const texte = JSON.stringify(ti).toLowerCase();
  // K1 (« ok navigateur K1 K2 K3 », 30/11) : un secret se tape par l’utilisateur, en reprenant la main dans la colonne de droite.
  if (/(type|fill_form|agir)$/.test(tool) && /mot de passe|password|passwd|\bmdp\b|passcode|code secret|\bpin\b|\bcvv\b|\bcvc\b|cryptogramme|num[ée]ro de carte|card ?number|\biban\b/.test(texte)) abs('navigateur : saisir un mot de passe, un code ou un numéro de carte : jamais par un agent. L’utilisateur reprend la main dans la colonne de droite et le tape lui-même');
  const envoi = /envoy|send|submit|soumettre|valider|validate|confirm|payer|pay\b|paiement|acheter|buy|commander|checkout|order|publier|publish|post\b|tweet|r[ée]pondre|reply|s.inscrire|sign ?up|register|connexion|se connecter|log ?in|sign ?in|mot de passe|password|supprimer|delete|remove|accepter|accept|autoriser|allow|t[ée]l[ée]charger|download|upload/;
  // #17 : formulaire Google ouvert dans ce fil : cliquer Envoyer, valider par Entrée ou « submit » : jamais l'agent.
  const entree = ti.submit === true || (tool.endsWith('press_key') && /^(enter|return)$/i.test(String(ti.key || '')));
  if (formulaireOuvert && (entree || (/(click|agir)$/.test(tool) && envoi.test(texte)))) abs('formulaire Google ouvert dans ce fil : le bouton Envoyer, c\'est l’utilisateur qui clique lui-même, dans la colonne de droite (jamais l\'agent, même avec accord). Dis-lui que le formulaire est prêt');
  // 01/12 : payer, acheter, commander, s'abonner, virer de l'argent : jamais l'agent, même avec accord (L’utilisateur prend la main).
  if (/(click|agir|press_key|fill_form|select_option)$/.test(tool) && /\b(payer|paiement|pay now|acheter|achat|buy now|buy|commander|passer (la )?commande|place order|checkout|virement|transf[ée]rer de l.argent|s.abonner|subscribe|souscrire)\b/.test(texte)) abs('navigateur : payer, acheter, commander ou s\'abonner, c\'est toujours l’utilisateur (il prend la main dans la colonne de droite), même avec accord');
  if (tool.endsWith('file_upload')) no('navigateur : envoi d\'un fichier sur un site');
  else if (tool.endsWith('handle_dialog')) no('navigateur : réponse à une boîte de dialogue du site');
  else if (ti.submit === true || (tool.endsWith('press_key') && /^(enter|return)$/i.test(String(ti.key || '')))) no('navigateur : validation d\'un formulaire (Entrée)');
  else if (envoi.test(texte)) no(`navigateur : action qui peut envoyer ou valider quelque chose (« ${String(ti.element || ti.text || '').slice(0, 80)} »)`);
}

// Garde v2 : l'arbitre Turbo (un modèle qui jugeait à la place de l’utilisateur) est retiré. Un constat de la classe ACCORD
// est une carte ; tout le reste est libre ou interdit, sans modèle dans la boucle.
// Point 6 (29/11) : jamais de demande d'accord pour une action que le garde refusera de toute façon. Les refus sans appel
// passent donc tous AVANT le dépôt d'une demande (ce Grep .env était jugé après : l'accord donné, il serait passé).
if (tool === 'Grep') { const g = String(ti.glob || '').trim(); if (g && !g.startsWith('!') && /(^|[\\/*{,])\.env/i.test(g)) abs('recherche dans les fichiers .env (secrets)'); }
// Garde v2 : une suppression dont aucune copie n'a pu être gardée se demande (risquesPatron l'a déjà classée).
if (PATRON && suppression && !demandes.length) demandes.push('suppression définitive');
// Mode patron : une ou plusieurs règles demandent l'accord de l’utilisateur. Jacquard lui montre l'action exacte et attend.
if (demandes.length) {
  try { if (process.env.JACQUARD_ASKLOG) appendFileSync(process.env.JACQUARD_ASKLOG, JSON.stringify({ at: new Date().toISOString(), tool_use_id: ev.tool_use_id || null, fil: process.env.JACQUARD_FIL || null, projet: process.env.JACQUARD_PROJET || null, tool, cible: String(ti.command ?? ti.commande ?? ti.file_path ?? ti.notebook_path ?? ti.path ?? ti.url ?? '').slice(0, 300), raisons: demandes, suppression, cwd }) + '\n'); } catch {}
  instantane();
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: `À confirmer par l’utilisateur : ${demandes.join(' ; ')}${suppression ? ' (SUPPRESSION)' : ''}` } }));
  process.exit(0);
}
// Recherche dans tout un dossier : les fichiers .env (secrets) sont exclus d'office, pour qu'aucun mot de passe ne
// remonte dans les résultats. (Un motif qui vise explicitement un .env est refusé plus haut, avant toute demande d'accord.)
if (tool === 'Grep') {
  const g = String(ti.glob || '').trim();
  if (!g || ['*', '**', '**/*', '.*', '*.*'].includes(g)) {
    marquerSouillure();
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Garde Jacquard : .env exclus de la recherche', updatedInput: { ...ti, glob: '!**/.env*' } } }));
    process.exit(0);
  }
}
instantane();
marquerSouillure();
process.exit(0); // rien à redire (classe LIBRE) : l'outil s'exécute normalement

// Retour arrière : avant qu'un agent écrive un fichier, on en garde une copie (ou on note qu'il n'existait pas),
// rattachée à l'appel d'outil. L'interface peut ensuite annuler les modifications d'une réponse.
function instantane() {
  try {
    if (!['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool) || !process.env.JACQUARD_SNAP || !ev.tool_use_id) return;
    const p = ti.file_path || ti.notebook_path; if (!p) return;
    const a = real(p);
    mkdirSync(process.env.JACQUARD_SNAP, { recursive: true });
    const existait = existsSync(a) && statSync(a).isFile();
    if (existait && statSync(a).size > 20 * 1024 * 1024) return;
    const copie = existait ? resolve(process.env.JACQUARD_SNAP, `${String(ev.tool_use_id).replace(/[^\w-]/g, '')}.bak`) : null;
    if (copie) copyFileSync(a, copie);
    // fil : sert à la note de dangerosité (#35) pour reconnaître un fichier créé par CE fil.
    appendFileSync(resolve(process.env.JACQUARD_SNAP, 'index.jsonl'), JSON.stringify({ at: new Date().toISOString(), id: ev.tool_use_id, fil: process.env.JACQUARD_FIL || null, chemin: a, existait, copie }) + '\n');
  } catch {}
}
