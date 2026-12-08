// Méthodes sûres (module « Skills et rôles », 07/12, demande de l’utilisateur) : RÈGLE ABSOLUE pour tout ce qui vient de
// dehors (veille, « Importer une méthode », texte collé, lien) : on n'installe ni n'exécute jamais une skill externe
// telle quelle — les portes dérobées sont fréquentes. Ce qui entre est une MÉTHODE réécrite par nous : du texte, sans
// script, sans lien, sans commande, sans bloc de code. Ce fichier :
//   - nettoyerMethode(texte) : retire blocs de code, liens, adresses, lignes de commande, appels de scripts → { texte, retraits }
//   - resteExecutable(texte) : ce qui ressemble encore à du code ou à une commande → [raisons] (vide = propre)
//   - controlerImport(skill) : contrôles des skills automatiques (controlerSkill) + resteExecutable → { ok, raisons }
// Pur (aucune lecture, aucun réseau). L'entrée importée reste DÉSACTIVÉE (« À relire ») jusqu'à la validation de l’utilisateur.
import { controlerSkill } from './auto-amelioration.mjs';

// Lignes de commande. Les commandes s'écrivent en minuscules (une phrase commence par une majuscule : « Export du
// tableau » reste) ; les mots sans ambiguïté suffisent, les mots courants (go, make, source, rm…) ne comptent que suivis
// d'un argument technique (-option, chemin, nom de fichier, affectation). Cmdlets PowerShell : sans casse.
const FORTS = '(?:sudo|curl|wget|bash|zsh|ksh|powershell|pwsh|cmd\\.exe|npm|npx|pnpm|yarn|pip3?|pipx|apt-get|apt|yum|dnf|apk|pacman|brew|choco|winget|scoop|chmod|chown|chattr|certutil|mshta|regsvr32|rundll32|bitsadmin|wmic|docker|podman|kubectl|helm|terraform|ansible-playbook|ssh|scp|rsync|ncat|netcat|telnet|crontab|schtasks|systemctl|msiexec|openssl|base64|xargs|git|deno|dotnet|cargo|poetry)';
const FAIBLES = '(?:sh|su|py|python3?|node|bun|go|gem|ruby|perl|php|java|nc|rm|rmdir|mv|cp|dd|mkfs|mount|umount|tar|unzip|7z|make|cmake|gcc|clang|eval|exec|source|export|setx|service|reg|uv|cmd)';
const PREFIXE = '^\\s*(?:[$>%]\\s*|PS\\s*[A-Za-z]:\\\\[^>]*>\\s*|[-*+]\\s+|\\d+[.)]\\s+)?';
const RE_CMD_FORT = new RegExp(`${PREFIXE}${FORTS}(?:\\s|$)`);
const RE_CMD_FAIBLE = new RegExp(`${PREFIXE}${FAIBLES}\\s+(?:-{1,2}\\w|\\.{0,2}\\/|~|[\\w.-]+\\.[a-z0-9]{1,5}\\b|\\w+=|[\\w./-]*\\/)`);
const RE_CMDLET = /^\s*(?:[$>%]\s*|PS\s*[A-Za-z]:\\[^>]*>\s*|[-*+]\s+|\d+[.)]\s+)?(?:iex|irm|iwr|invoke-[a-z]+|start-process|set-executionpolicy|new-object|add-type|remove-item|set-itemproperty|new-itemproperty)\b/i;
const RE_INVITE = /^\s*(?:\$|PS\s*[A-Za-z]:\\[^>]*>|C:\\[^>]*>)\s*\S/;
const RE_LIGNE_CMD = { test: l => RE_CMD_FORT.test(l) || RE_CMD_FAIBLE.test(l) || RE_CMDLET.test(l) || RE_INVITE.test(l) };
const RE_SCRIPT = /(?:^|[\s(`'"/\\])[\w./\\-]*\.(?:py|sh|bash|zsh|ps1|psm1|bat|cmd|exe|dll|msi|scr|vbs|vbe|js|mjs|cjs|ts|rb|pl|php|jar|apk|deb|rpm|appimage|dmg|pkg)\b/i;
const RE_URL = /\b(?:https?|ftp|file|ssh|git|data|javascript|vbscript):\/\/?[^\s)>\]"'`]*|\bwww\.[^\s)>\]"'`]+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|app|sh|ru|cn|xyz|top|zip|link|ly|gg|me|co|ai)\/[^\s)>\]"'`]*/gi;
const RE_CLOTURE = /^\s*(`{3,}|~{3,})/;
const RE_HTML_ACTIF = /<\s*\/?\s*(script|iframe|object|embed|form|input|img|svg|link|meta|style|base)\b[^>]*>/gi;
const RE_SUBST = /\$\(|`[^`\n]*\$\(|\|\s*(?:sh|bash|zsh|iex|python3?|node)\b|&&|;\s*(?:rm|curl|wget|sh|bash)\b|>\s*\/dev\/|\bbase64\s+-d\b|\beval\s*\(|\bexec\s*\(|\bFromBase64String\b|\bDownloadString\b|\bNew-Object\s+Net\.WebClient\b/i;

/** Retire tout ce qui pourrait s'exécuter ou mener ailleurs. Pur. → { texte, retraits: [libellés] } */
export function nettoyerMethode(texte) {
  const retraits = new Set();
  let t = String(texte || '').replace(/\r\n?/g, '\n');
  // 1. Blocs de code clôturés (``` ou ~~~), clôture non refermée comprise : tout le bloc part.
  const lignes = t.split('\n'), out = [];
  let dans = null;
  for (const l of lignes) {
    const m = RE_CLOTURE.exec(l);
    if (dans) { if (m && m[1][0] === dans[0] && m[1].length >= dans.length) dans = null; continue; }
    if (m) { dans = m[1]; retraits.add('bloc de code'); continue; }
    out.push(l);
  }
  t = out.join('\n');
  // 2. Balises HTML actives et commentaires HTML (texte caché).
  if (RE_HTML_ACTIF.test(t)) { retraits.add('balise HTML'); t = t.replace(RE_HTML_ACTIF, ''); }
  RE_HTML_ACTIF.lastIndex = 0;
  if (/<!--[\s\S]*?-->/.test(t)) { retraits.add('commentaire caché'); t = t.replace(/<!--[\s\S]*?-->/g, ''); }
  // 3. Images et liens Markdown : on garde le texte du lien, jamais l'adresse.
  if (/!\[[^\]]*\]\([^)]*\)/.test(t)) { retraits.add('image distante'); t = t.replace(/!\[[^\]]*\]\([^)]*\)/g, ''); }
  if (/\[[^\]]+\]\([^)]*\)/.test(t)) { retraits.add('lien'); t = t.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'); }
  if (/^\s*\[[^\]]+\]:\s*\S+/m.test(t)) { retraits.add('lien'); t = t.replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, ''); }
  // 4. Lignes de commande, appels de scripts et substitutions : la ligne entière part.
  t = t.split('\n').filter(l => {
    const sans = l.replace(/`/g, '');
    if (RE_LIGNE_CMD.test(sans)) { retraits.add('ligne de commande'); return false; }
    if (RE_SUBST.test(l)) { retraits.add('commande'); return false; }
    if (RE_SCRIPT.test(l)) { retraits.add('appel de script'); return false; }
    // Code indenté (4 espaces ou tabulation) qui ressemble à une commande.
    if (/^(?: {4}|\t)\S/.test(l) && /[;{}=$|]|\b(?:import|require|function|def|var|let|const)\b/.test(l)) { retraits.add('code indenté'); return false; }
    return true;
  }).join('\n');
  // 5. Code en ligne : la commande part, un simple mot reste (sans les accents graves).
  t = t.replace(/`([^`\n]*)`/g, (_, c) => {
    if (RE_LIGNE_CMD.test(c) || RE_SUBST.test(c) || RE_SCRIPT.test(` ${c}`) || /[|;&<>$]/.test(c)) { retraits.add('commande'); return ''; }
    return c;
  });
  // 6. Adresses restantes (texte brut).
  const avant = t; t = t.replace(RE_URL, ''); if (t !== avant) retraits.add('adresse');
  RE_URL.lastIndex = 0;
  t = t.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return { texte: t, retraits: [...retraits] };
}

/** Ce qui ressemble encore à du code exécutable ou à un lien. Pur. → [raisons] (vide = propre) */
export function resteExecutable(texte) {
  const t = String(texte || ''), r = [];
  if (/^\s*(`{3,}|~{3,})/m.test(t)) r.push('bloc de code');
  if (RE_URL.test(t)) r.push('lien ou adresse'); RE_URL.lastIndex = 0;
  if (RE_HTML_ACTIF.test(t)) r.push('balise HTML active'); RE_HTML_ACTIF.lastIndex = 0;
  if (t.split('\n').some(l => RE_LIGNE_CMD.test(l.replace(/`/g, '')))) r.push('ligne de commande');
  if (RE_SUBST.test(t)) r.push('commande (substitution, tube, enchaînement)');
  if (RE_SCRIPT.test(t)) r.push('appel de script ou de programme');
  return r;
}

/** Contrôles d'une méthode venue de dehors (avant son enregistrement, désactivée). Pur. → { ok, raisons } */
export function controlerImport({ nom, description, corps }) {
  const c = controlerSkill({ nom, description, corps });
  const ex = resteExecutable(`${description || ''}\n${corps || ''}`).map(x => `reste du code ou un lien : ${x}`);
  const raisons = [...c.raisons, ...ex];
  return { ok: !raisons.length, raisons };
}

/** Méthode réécrite + nettoyée + contrôlée, prête à enregistrer DÉSACTIVÉE. → { ok, nom, description, corps, retraits, raisons } */
export function preparerMethode({ nom, description, corps }) {
  const d = nettoyerMethode(description), c = nettoyerMethode(corps);
  const propre = { nom, description: d.texte.replace(/\s+/g, ' ').trim(), corps: c.texte };
  const k = controlerImport(propre);
  return { ...propre, ok: k.ok, raisons: k.raisons, retraits: [...new Set([...d.retraits, ...c.retraits])] };
}
