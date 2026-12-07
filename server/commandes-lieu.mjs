// Où une commande doit tourner (#83, #79, 30/11).
//  - Le PC de l’utilisateur est sous Windows : executer_sur_pc lance du PowerShell. Une commande en syntaxe bash ou avec des
//    chemins Linux (/mnt/nas, /app, /volume1…) n'a rien à y faire : refusée AVANT la carte, avec quoi faire à la place.
//  - Une commande que le NAS peut faire (dans le conteneur de Jacquard : /app, /mnt/nas, git, node…) ne se demande jamais à
//    l’utilisateur ni au PC : l'agent la lance lui-même (Bash dans son fil, le garde met en attente ce qui demande un accord).
//    Seules les commandes de l'HÔTE (sudo, docker hors « docker exec jacquard », maj.sh, redémarrage) restent à l’utilisateur.
// Module pur, sans dépendance : utilisé par server/routes-agents.mjs (outils pc et demander_a_utilisateur), server/index.mjs
// (exécuteur PC) et server/runner.mjs (avertissement sous une réponse).

// Chemins Linux : en début de mot (pas dans une adresse web « https://x/app/ »), racines usuelles du NAS et d'un Linux.
const RE_CHEMIN_LINUX = /(?:^|[\s'"=(,;|>])(~\/|\/(?:mnt|app|volume\d+|home|tmp|etc|usr|var|opt|root|srv|bin|sbin|dev|proc|data)(?:\/|(?=[\s'"),;|]|$)))/m;
// Syntaxe propre à bash / outils Unix, absente de PowerShell 5.1 (le PC). Chaque motif dit ce qu'il a reconnu.
const MOTIFS_BASH = [
  [/^#!\s*\/(?:usr\/)?bin\/(?:env\s+)?(?:ba|z)?sh/m, 'en-tête #!/bin/bash'],
  [/(?:^|[;&|]\s*|\s)(?:sudo|apt(?:-get)?|chmod|chown|systemctl|journalctl)\s/m, 'commande Linux (sudo, apt, chmod, chown, systemctl…)'],
  [/\b(?:ba|z)?sh\s+-c\s/, 'bash -c / sh -c'],
  [/\|\s*(?:grep|head|tail|xargs|awk|sed|wc|cut|tr|sort\s+-[a-z])\b/, 'tube vers un outil Unix (grep, head, tail, xargs, awk, sed, wc…)'],
  [/(?:^|[;&|]\s*)(?:grep|awk|sed|xargs)\s+-?\S/m, 'outil Unix (grep, awk, sed, xargs)'],
  [/\b(?:ls\s+-[a-zA-Z]*[la]|rm\s+-[a-zA-Z]*[rf]|mkdir\s+-p\s|ln\s+-s|cat\s+<<|tail\s+-f|head\s+-n|chmod\s+\+x)\b/, 'option de commande Unix (ls -la, rm -rf, cp -r, ln -s, cat <<…)'],
  [/<<-?\s*['"]?[A-Z_]+['"]?\s*$/m, 'document intégré bash (<<EOF)'],
  [/(?:2>|>)\s*\/dev\/null|&>\s*\S/, 'redirection Unix (/dev/null, &>)'],
  [/(?:^|;\s*|&&\s*)(?:export\s+[A-Z_][A-Z0-9_]*=|source\s+\S|\.\s+\.?\/\S)/m, 'export / source'],
  [/(?:^|;\s*|&&\s*)[A-Z_][A-Z0-9_]*=\S*\s+(?:node|npm|python3?|bash|sh|git|\.\/)/m, 'variable posée devant une commande (VAR=x cmd)'],
  [/(?:^|;\s*)\s*(?:if\s+\[\[?\s|for\s+\w+\s+in\s[^;]*;\s*do\b|while\s+\[|then\s*$|fi\s*$|done\s*$|esac\s*$)/m, 'structure bash (if [ ], for … do, then, fi, done)'],
  [/\$\{[A-Za-z_][A-Za-z0-9_]*(?::-|#|%|\/)[^}]*\}/, 'expansion bash ${VAR:-…}'],
  [/(?:^|\s)\.\/[\w.-]+\.sh\b|\b[\w./-]+\.sh(?:\s|$)/m, 'script .sh'],
  [/(?:^|\s)(?:apt|yum|dnf|apk|brew)\s+install\b/m, 'gestionnaire de paquets Linux'],
  [/\S\s*&&\s*\S/, 'enchaînement « && » (absent de PowerShell 5.1 : utilise « ; if ($?) { … } »)'],
];

/** Commande destinée au PC (PowerShell) : null si rien d'anormal, sinon { raison, message } (message prêt pour l'agent). */
export function refusCommandePC(commande, dossier = '') {
  const cmd = String(commande || ''), d = String(dossier || '').trim();
  const raisons = [];
  if (d && (d.startsWith('/') || d.startsWith('~'))) raisons.push(`dossier Linux « ${d.slice(0, 80)} »`);
  const ch = cmd.match(RE_CHEMIN_LINUX); if (ch) raisons.push(`chemin Linux « ${ch[1]}… »`);
  for (const [re, quoi] of MOTIFS_BASH) if (re.test(cmd)) { raisons.push(`syntaxe bash : ${quoi}`); break; }
  if (!raisons.length) return null;
  const nas = !!(ch && /\/(?:mnt|app|volume\d+)/.test(ch[1])) || /\/(?:mnt\/nas|app\/|volume1)/.test(`${cmd} ${d}`);
  return {
    raison: raisons.join(' ; '),
    nas,
    message: `refusé avant d'aller au PC : le PC de l’utilisateur est sous Windows et executer_sur_pc lance du PowerShell (5.1), or cette commande contient ${raisons.join(' ; ')}. `
      + (nas
        ? 'Elle vise le NAS : lance-la toi-même sur le NAS (Bash dans ton fil, ou executer_code), jamais via le PC ni l’utilisateur. '
        : 'Réécris-la en PowerShell (Get-ChildItem, Select-String, Remove-Item, $env:VAR, chemins C:\\Users\\Camille\\…) avec un dossier Windows ; ')
      + (nas ? 'Si c\'est vraiment pour le PC, réécris-la en PowerShell avec des chemins Windows (C:\\Users\\Camille\\Documents\\Projets\\…).' : 'si elle concerne en fait le NAS (/mnt/nas, /app, conteneur), lance-la toi-même sur le NAS au lieu du PC.'),
  };
}

// Commandes qui exigent l'HÔTE du NAS ou la main de l’utilisateur : jamais « faisables par l'agent ».
const RE_HOTE = /\b(?:sudo|maj\.sh|maj\.ps1|systemctl|reboot|shutdown|docker\s+(?:compose|restart|stop|start|run|build|pull|rm|kill|logs|ps|cp)|docker-compose|crontab|installer-cle|passwd|ssh-keygen|ssh-copy-id)\b/;
const RE_SSH_NAS = /\bssh\b[^\n]*(?:192\.168\.1\.101|nas|\bnas\b|utilisateur@)/i;
const RE_DOCKER_EXEC_JACQUARD = /docker\s+exec\s+(?:-\w+\s+)*jacquard\b/;
const RE_CHEMIN_CONTENEUR = /(?:^|[\s'"=(])\/(?:app|mnt\/nas)(?:\/|\b)/m;

/**
 * Une commande donnée à l’utilisateur (ou au PC) que le NAS peut faire lui-même ? Rend null ou { raison }.
 * Faisable : ssh vers le NAS pour un « docker exec jacquard … » (c'est le conteneur de Jacquard), ou commande sur /app, /mnt/nas.
 * Jamais faisable : ce qui demande l'hôte (sudo, docker compose/restart, maj.sh, crontab…) ou Windows (C:\…, PowerShell).
 */
export function faisableSurNAS(commande) {
  const c = String(commande || '');
  if (!c.trim()) return null;
  const ssh = RE_SSH_NAS.test(c);
  // On retire l'enveloppe « docker exec jacquard » avant de chercher les gestes de l'hôte.
  const interieur = c.replace(RE_DOCKER_EXEC_JACQUARD, ' ');
  if (RE_HOTE.test(interieur)) return null;
  if (ssh && RE_DOCKER_EXEC_JACQUARD.test(c)) return { raison: 'ssh vers le NAS pour une commande dans le conteneur de Jacquard (docker exec jacquard)' };
  if (ssh) return { raison: 'ssh vers le NAS depuis le PC' };
  if (/[A-Za-z]:\\|\$env:|Get-\w+|Set-\w+|New-Item|Remove-Item|Start-Process/.test(c)) return null; // Windows : à sa place sur le PC
  if (RE_CHEMIN_CONTENEUR.test(c)) return { raison: 'chemin du NAS (/app ou /mnt/nas)' };
  return null;
}

/**
 * Blocs de commande d'un message à l’utilisateur (```powershell, ```bash…) que le NAS peut faire. Rend [{ commande, raison }].
 * Un bloc sans langage ou d'un autre langage (json, yaml, js…) n'est pas une commande à lancer.
 */
export function commandesFaisablesNAS(texte) {
  const out = [];
  const re = /```(powershell|ps1|pwsh|bash|sh|shell|console|cmd|zsh)[^\n]*\n([\s\S]*?)```/gi;
  let m;
  while ((m = re.exec(String(texte || ''))) && out.length < 5) {
    const commande = m[2].trim();
    const f = faisableSurNAS(commande);
    if (f) out.push({ commande: commande.slice(0, 300), raison: f.raison });
  }
  return out;
}

/** Ligne d'avertissement sous une réponse (fil) : courte, lisible par l’utilisateur. */
export function ligneCommandeNAS(liste) {
  if (!liste?.length) return '';
  return `⚠ Jacquard : ${liste.length > 1 ? `${liste.length} commandes de ce message peuvent` : 'la commande de ce message peut'} tourner sur le NAS (${liste[0].raison}) : tu n'as pas à ${liste.length > 1 ? 'les' : 'la'} lancer, l'agent doit le faire lui-même.`;
}

/** Consigne commune (socle des agents, Pilote Évolution). */
export const CONSIGNE_NAS_D_ABORD = "Ne demande jamais à l’utilisateur (ni au PC) de lancer une commande que le NAS peut faire : tout ce qui touche /app, /mnt/nas, git, node, npm ou les fichiers de Jacquard, lance-le toi-même (Bash dans ton fil ; le garde met en attente ce qui demande son accord). Le PC (executer_sur_pc) est sous Windows : PowerShell et chemins C:\\… seulement, jamais de bash ni de chemin Linux. Ne laisse à l’utilisateur que ce qui exige sa main ou l'hôte du NAS (sudo, docker compose, maj.sh, se connecter, cliquer).";
