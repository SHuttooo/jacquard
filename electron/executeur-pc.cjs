// Exécuteur PC de l'appli Jacquard (chargé par electron/main.cjs, de préférence depuis le dossier du code Jacquard du PC :
// une mise à jour de ce fichier ne demande donc pas de réinstaller l'appli).
//
// Jacquard tourne sur le NAS. L'appli du PC va chercher le travail (connexion sortante, aucun port ouvert ici) :
//  - « analyse » : le bouton « Exécuter » d'un bloc de commande. Le garde de Jacquard donne son avis SANS rien lancer ;
//    l’utilisateur voit la commande complète et cet avis, puis confirme ;
//  - « executer » : une commande confirmée (bouton) ou autorisée sur une carte (outil executer_sur_pc d'un agent).
// Toujours sans fenêtre visible (L’utilisateur joue souvent), dans les dossiers que l’utilisateur a permis dans le menu Mode › Accès
// (par défaut Documents\Projets ; sans dossier précis : Documents\Projets\_jacquard, electron/dossier-jacquard-pc.cjs ;
// jamais dans une zone toujours protégée : server/zones-protegees-pc.cjs), arrêtée au
// bout de 10 minutes ou à la demande, avec tous ses processus enfants. Chaque commande est notée dans commandes-pc.jsonl.
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
let TELECH = null; try { TELECH = require('./telechargements-pc.cjs'); } catch {}
// pc_lire (01/12) : lecture seule d'un fichier texte ou d'un membre de zip, sans dossier temporaire ni commande.
let LECT = null; try { LECT = require('./lecture-pc.cjs'); } catch {}
// 07/12 (Astrolab) : fichiers créés par une commande, dossier existant le plus proche d'un chemin introuvable.
let FT = null; try { FT = require(path.join(__dirname, '..', 'server', 'fichiers-touches.cjs')); } catch {}
// Mode jeu (#121) : classement des travaux lourds ou visibles. Absent (appli ancienne) : rien n'est retenu.
let MJ = null; try { MJ = require('./mode-jeu.cjs'); } catch {}
const classer = t => MJ ? MJ.classer(t) : { lourd: false, fenetre: false, raison: null };
// Dossier dédié de Jacquard (#59) : Documents\Projets\_jacquard par défaut, au lieu de la racine (appli ancienne : racine).
let DJ = null; try { DJ = require('./dossier-jacquard-pc.cjs'); } catch {}
const defautJacquard = (racine, plateforme) => (DJ && racine ? DJ.dossierJacquard(racine, { plateforme }) : racine);

// Zones toujours protégées : liste à côté de ce fichier. Absente (appli livrée ancienne) : on garde Documents\Projets seul.
let ZP = null; for (const f of [path.join(__dirname, '..', 'server', 'zones-protegees-pc.cjs'), path.join(__dirname, 'zones-protegees-pc.cjs')]) { try { ZP = require(f); break; } catch {} }
const CAPACITES = ['protocole1', 'analyse', 'langages', 'arret', 'partiel', 'acces', 'telechargement', 'pcoutils', 'modejeu', 'pcoutils2', 'explorateur', 'montrer', ...(process.platform === 'win32' ? ['duree_longue'] : []), ...(LECT ? ['lecture'] : [])];
// Explorateur (01/12) : partage du NAS vu de ce PC (Windows : \\nas\… ; Linux : /mnt/nas/…) et programmes jamais lancés.
const PARTAGE_NAS = { win: /^\\\\nas\\/i, posix: /^\/mnt\/nas\// };
const EXEC = /\.(exe|msi|bat|cmd|com|scr|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|cpl|jar|sh|bash|run|bin|appimage|desktop|deb|rpm|py|pyw|pl|rb|command|app)$/i;
// Contrôle du PC (lot 3, 30/11) : applis que pc_ouvrir peut lancer (liste blanche) ; le reste s'ouvre avec l'appli par défaut.
const APPLIS = { explorateur: { win: 'explorer.exe' }, vscode: { win: 'code', shell: true }, blocnotes: { win: 'notepad.exe' } };
let SHELL = null; try { SHELL = require('electron').shell; } catch {}
const TAILLE_MAX = 50 * 1024 * 1024;
// Qui tient ce fichier ou ce dossier (pc_deplacer en échec). Deux sources, en lecture seule :
//  1. programmes dont l'exécutable est DANS le dossier (le 1/12 : l'appli Jacquard lancée depuis le dossier à déplacer) ;
//  2. programmes qui ont un de ses fichiers ouvert (06/12, fiche d79c51e59a66 : Word, un lecteur, un terminal…), demandés
//     au Gestionnaire de redémarrage de Windows (rstrtmgr.dll, celui qu'utilise l'Explorateur pour « fichier ouvert dans… ») ;
//     pour un dossier, ses 300 premiers fichiers. Rien n'est fermé ni modifié.
// Script passé en -EncodedCommand (pas de guillemets à échapper) ; chemin passé par variable d'environnement.
const SCRIPT_QUI = String.raw`$ErrorActionPreference = 'SilentlyContinue'
$c = $env:JACQUARD_DOSSIER
Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($c, [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { $_.ProcessName }
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class JacquardQuiTient {
  [StructLayout(LayoutKind.Sequential)] struct UP { public int Pid; public System.Runtime.InteropServices.ComTypes.FILETIME Debut; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PI { public UP P; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string Nom; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service; public int Type; public uint Etat; public uint Session; [MarshalAs(UnmanagedType.Bool)] public bool Redemarrable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, string cle);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint nf, string[] f, uint na, UP[] a, uint ns, string[] s);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint besoin, ref uint n, [In, Out] PI[] info, ref uint raisons);
  public static string[] Qui(string[] fichiers) {
    var res = new List<string>(); uint h;
    if (fichiers.Length == 0 || RmStartSession(out h, 0, Guid.NewGuid().ToString()) != 0) return res.ToArray();
    try {
      if (RmRegisterResources(h, (uint)fichiers.Length, fichiers, 0, null, 0, null) != 0) return res.ToArray();
      uint besoin = 0, n = 0, raisons = 0;
      if (RmGetList(h, out besoin, ref n, null, ref raisons) == 234 && besoin > 0) {
        var info = new PI[besoin]; n = besoin;
        if (RmGetList(h, out besoin, ref n, info, ref raisons) == 0) for (int i = 0; i < n; i++) res.Add(info[i].Nom + " (pid " + info[i].P.Pid + ")");
      }
    } finally { RmEndSession(h); }
    return res.ToArray();
  }
}
'@
$f = if (Test-Path -LiteralPath $c -PathType Container) { @(Get-ChildItem -LiteralPath $c -File -Recurse -Force | Select-Object -First 300 -ExpandProperty FullName) } else { @($c) }
[JacquardQuiTient]::Qui([string[]]$f)`;
const ENC_QUI = Buffer.from(SCRIPT_QUI, 'utf16le').toString('base64');
/** Noms des programmes qui tiennent le chemin (10 au plus, sans doublon ; le pid seulement quand le nom manque). */
function qui(chemin, { executer = spawnSync } = {}) {
  const r = executer('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', ENC_QUI], { env: { ...process.env, JACQUARD_DOSSIER: chemin }, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const vus = new Set(), out = [];
  for (const l of String(r?.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    const nom = l.replace(/ \(pid \d+\)$/, '').replace(/\.exe$/i, '').trim() || l;
    const cle = nom.toLowerCase(); if (vus.has(cle)) continue; vus.add(cle); out.push(nom);
  }
  return out.slice(0, 10);
}
// Raccourci du menu Démarrer dont le nom contient le nom demandé (« spotify » → Spotify.lnk), lecture seule.
function trouverRaccourci(nom) {
  const n = String(nom).toLowerCase();
  const racines = [process.env.APPDATA && path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs'), process.env.ProgramData && path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs')].filter(Boolean);
  const trouves = [];
  const parcourir = (d, prof) => { if (prof > 3) return; let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of l) { const f = path.join(d, e.name); if (e.isDirectory()) parcourir(f, prof + 1); else if (/\.(lnk|url)$/i.test(e.name) && e.name.toLowerCase().replace(/\.(lnk|url)$/, '').includes(n) && !/uninstall|désinstall|desinstall/i.test(e.name)) trouves.push(f); } };
  for (const r of racines) parcourir(r, 0);
  return trouves.sort((a, b) => path.basename(a).length - path.basename(b).length)[0] || null;
}
const DUREE_MAX_MS = 10 * 60e3;
const SORTIE_MAX = 200000;
const NOMS = { powershell: 'PowerShell', bash: 'bash', cmd: 'cmd' };

function bashWindows(env = process.env) {
  const bases = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const b of bases) for (const rel of [['Git', 'usr', 'bin', 'bash.exe'], ['Git', 'bin', 'bash.exe']]) {
    const c = path.join(b, ...rel); if (fs.existsSync(c)) return c;
  }
  return null;
}

// Script écrit dans un fichier temporaire : aucun souci de guillemets, d'accents ni de longueur de ligne de commande.
// Renvoie { exe, args, env, fichier } ; lève une erreur lisible si l'interpréteur manque.
function preparer(langage, commande, { plateforme = process.platform, dossierTmp = path.join(os.tmpdir(), 'jacquard-commandes'), env = process.env } = {}) {
  fs.mkdirSync(dossierTmp, { recursive: true });
  const base = path.join(dossierTmp, `cmd-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  const win = plateforme === 'win32';
  if (langage === 'powershell') {
    // $? et $LASTEXITCODE donnent le vrai code de sortie (sinon une commande native en échec renverrait 0).
    const script = `$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\n$global:LASTEXITCODE = 0\n${commande}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }\nexit $LASTEXITCODE\n`;
    const fichier = base + '.ps1';
    fs.writeFileSync(fichier, '﻿' + script.replace(/\r?\n/g, win ? '\r\n' : '\n'), 'utf8'); // BOM : PowerShell 5.1 lit alors bien les accents
    const exe = win ? 'powershell.exe' : 'pwsh';
    if (!win && spawnSync('which', ['pwsh']).status !== 0) { fs.rmSync(fichier, { force: true }); throw new Error('PowerShell (pwsh) n’est pas installé sur ce système'); }
    return { exe, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', fichier], env, fichier };
  }
  if (langage === 'bash') {
    const exe = win ? bashWindows(env) : '/bin/bash';
    if (!exe) throw new Error('bash introuvable : installe Git pour Windows (Git Bash)');
    const fichier = base + '.sh';
    // Sous Windows, Git Bash (MSYS) gère ses propres processus : taskkill /T ne voit pas toujours ses enfants. Le script
    // note donc son numéro MSYS, et « Arrêter » tue tout son groupe de processus depuis MSYS (voir tuerArbre).
    // Arrêt demandé avant que le script ne démarre (bash -l met ~0,5 s à lire son profil, et taskkill ne l'arrête pas
    // toujours) : tuerArbre pose d'abord le fichier .stop, puis lit le .pid ; le script note son .pid, puis regarde le
    // .stop. Quel que soit l'ordre, soit tuerArbre voit le .pid et tue le groupe, soit le script voit le .stop et sort.
    const pidfile = win ? base + '.pid' : null;
    const stopfile = win ? base + '.stop' : null;
    const debut = win ? 'echo $$ > "$JACQUARD_PIDFILE"\n[ -e "$JACQUARD_STOPFILE" ] && exit 130\n' : '';
    fs.writeFileSync(fichier, debut + commande.replace(/\r\n?/g, '\n') + '\n', 'utf8');
    // -l : le PATH habituel de Git Bash (ssh, git…) ; CHERE_INVOKING : reste dans le dossier de travail.
    return { exe, args: win ? ['-l', fichier.replace(/\\/g, '/')] : [fichier], env: win ? { ...env, CHERE_INVOKING: '1', MSYSTEM: env.MSYSTEM || 'MINGW64', JACQUARD_PIDFILE: pidfile.replace(/\\/g, '/'), JACQUARD_STOPFILE: stopfile.replace(/\\/g, '/') } : env, fichier, pidfile, stopfile };
  }
  if (langage === 'cmd') {
    if (!win) throw new Error('cmd n’existe que sous Windows');
    const fichier = base + '.cmd';
    fs.writeFileSync(fichier, `@echo off\r\nchcp 65001 >nul\r\n${commande.replace(/\r?\n/g, '\r\n')}\r\n`, 'utf8');
    return { exe: 'cmd.exe', args: ['/d', '/c', fichier], env, fichier };
  }
  throw new Error(`langage inconnu : ${langage}`);
}

// Arrête la commande ET tout ce qu'elle a lancé (rien ne reste derrière).
function tuerArbre(p, plateforme = process.platform, prep = null) {
  if (!p || p.exitCode !== null) return;
  try {
    if (plateforme === 'win32') {
      // Git Bash : d'abord tout le groupe MSYS du script (enfants, tâches en arrière-plan), vu depuis MSYS lui-même.
      if (prep?.pidfile) {
        try { fs.writeFileSync(prep.stopfile, ''); } catch {}
        let pid = ''; try { pid = fs.readFileSync(prep.pidfile, 'utf8').trim(); } catch {}
        if (/^\d+$/.test(pid)) spawnSync(prep.exe, ['-c', `kill -9 -- -${pid} 2>/dev/null; kill -9 ${pid} 2>/dev/null; true`], { windowsHide: true, stdio: 'ignore', timeout: 10000 });
      }
      spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 10000 });
    } else process.kill(-p.pid, 'SIGKILL');
  } catch { try { p.kill('SIGKILL'); } catch {} }
}

/** Lance une commande, sans fenêtre. surSortie(texte cumulé) est appelé au fil de l'eau. Renvoie { code, sortie, duree_ms, arrete }. */
function executer({ langage, commande, dossier, surSortie = () => {}, signal = null, dureeMax = DUREE_MAX_MS, duree_longue = false, plateforme = process.platform, env = process.env }) {
  return new Promise(resolve => {
    const t0 = Date.now();
    if (signal?.aborted) return resolve({ code: null, sortie: '(arrêtée à ta demande)', duree_ms: 0, arrete: 'arrêtée à ta demande' });
    if (duree_longue === true && plateforme !== 'win32') return resolve({ code: null, sortie: 'Durée longue indisponible : supervision Windows requise.', duree_ms: 0, arrete: null });
    let prep;
    try { prep = preparer(langage, commande, { plateforme, env }); }
    catch (e) { return resolve({ code: null, sortie: `Impossible de lancer : ${e.message}`, duree_ms: 0, arrete: null }); }
    let lance;
    try { lance = duree_longue === true && plateforme === 'win32' ? require('./processus-longue-duree.cjs').superviser(prep) : prep; }
    catch (e) { fs.rmSync(prep.fichier, { force: true }); return resolve({ code: null, sortie: `Supervision impossible : ${e.message}`, duree_ms: 0, arrete: null }); }
    const p = spawn(lance.exe, lance.args, { cwd: dossier, env: lance.env, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'], detached: plateforme !== 'win32' });
    let sortie = '', arrete = null, fini = false;
    let debutSortie = '', finSortie = '', sortieTronquee = false;
    const marqueTroncature = '\n(sortie coupée : journal intermédiaire retiré ; derniers logs ci-dessous)\n';
    const ajoute = d => {
      const texte = d.toString('utf8');
      if (duree_longue === true) {
        // Garder les URL du démarrage et les logs les plus récents, même après
        // plusieurs heures. La mémoire et les envois restent bornés à 200 k.
        if (debutSortie.length < 2000) debutSortie += texte.slice(0, 2000 - debutSortie.length);
        finSortie += texte;
        if (finSortie.length > SORTIE_MAX) sortieTronquee = true;
        if (sortieTronquee) finSortie = finSortie.slice(-(SORTIE_MAX - debutSortie.length - marqueTroncature.length));
        sortie = sortieTronquee ? debutSortie + marqueTroncature + finSortie : finSortie;
        surSortie(sortie);
      } else if (sortie.length < SORTIE_MAX) {
        sortie += texte;
        if (sortie.length >= SORTIE_MAX) sortie = sortie.slice(0, SORTIE_MAX) + '\n(sortie coupée : trop longue)';
        surSortie(sortie);
      }
    };
    p.stdout.on('data', ajoute); p.stderr.on('data', ajoute);
    const stop = raison => { if (fini) return; arrete = raison; tuerArbre(p, plateforme, prep); };
    // Uniquement le booléen explicite lève la limite. Le garde et l'accord sont
    // toujours traités par l'appelant, avant d'atteindre ce lanceur.
    const minuteur = duree_longue === true ? null : setTimeout(() => stop('plus de 10 minutes'), dureeMax);
    const surSignal = () => stop('arrêtée à ta demande');
    if (signal) { if (signal.aborted) surSignal(); else signal.addEventListener('abort', surSignal, { once: true }); }
    const finir = code => {
      if (fini) return; fini = true;
      clearTimeout(minuteur); signal?.removeEventListener?.('abort', surSignal);
      try { fs.rmSync(prep.fichier, { force: true }); if (prep.pidfile) fs.rmSync(prep.pidfile, { force: true }); if (prep.stopfile) fs.rmSync(prep.stopfile, { force: true }); } catch {}
      if (arrete) sortie = sortie.slice(0, SORTIE_MAX) + `\n(${arrete})`;
      resolve({ code: Number.isInteger(code) ? code : null, sortie, duree_ms: Date.now() - t0, arrete });
    };
    p.on('error', e => { sortie += `Impossible de lancer ${prep.exe} : ${e.message}`; finir(null); });
    p.on('close', finir);
  });
}

/** Avis du garde de Jacquard (mode classique) sur une commande, sans rien lancer. */
function avisGarde({ commande, langage, dossier, root, node }) {
  return new Promise(resolve => {
    const outil = langage === 'bash' ? 'Bash' : 'PowerShell';
    let out = '', fini = false;
    const fin = v => { if (!fini) { fini = true; resolve(v); } };
    let p;
    try {
      p = spawn(node, [path.join(root, 'server', 'garde.mjs')], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, JACQUARD_DIRS: dossier, JACQUARD_RULES: path.join(root, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', JACQUARD_SNAP: '', JACQUARD_SHELL: 'large',
          // Fil principal de l’utilisateur, mode « classique » (le garde d'avant le mode classique retombe sur « demander »).
          JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'classique', JACQUARD_ALLOW: '',
          // Zones toujours protégées du PC : lues par le garde une fois la proposition noyau N2 acceptée (ignorées avant).
          ...(ZP && process.platform === 'win32' ? { JACQUARD_INTERDITS: (ZP.cheminsSecrets || ZP.cheminsReels)().join(';') } : {}) } });
    } catch (e) { return fin({ decision: 'deny', raison: `garde indisponible (${e.message}) : prudence` }); }
    const t = setTimeout(() => { tuerArbre(p); fin({ decision: 'deny', raison: 'le garde n’a pas répondu à temps : prudence' }); }, 60000);
    p.stdout.on('data', d => { out += d; });
    p.on('error', e => { clearTimeout(t); fin({ decision: 'deny', raison: `garde indisponible (${e.message}) : prudence` }); });
    p.on('close', () => {
      clearTimeout(t);
      let o = {}; try { o = JSON.parse(out || '{}').hookSpecificOutput || {}; } catch { return fin({ decision: 'deny', raison: 'réponse du garde illisible : prudence' }); }
      const raison = String(o.permissionDecisionReason || '').replace(/^Garde Jacquard : /, '').replace(/\. N'essaie pas de contourner.*$/s, '').replace(/^À confirmer par l’utilisateur : /, '');
      fin({ decision: o.permissionDecision === 'deny' ? 'deny' : o.permissionDecision === 'ask' ? 'ask' : 'allow', raison });
    });
    p.stdin.end(JSON.stringify({ tool_name: outil, tool_input: { command: commande }, cwd: dossier }));
  });
}

/**
 * Dossier de travail d'un travail, selon les accès choisis par l’utilisateur (t.acces, envoyé par le NAS avec chaque travail :
 * { preset: aucun | projets | tout | perso, dossiers, defaut }). Rend { dossier } ou { raison } (refus).
 * Le PC ne fait pas confiance au NAS pour les zones protégées : elles sont refusées ici quoi qu'il envoie.
 * « projets » utilise le Documents\Projets de CE PC (o.racine), pas un chemin venu du NAS.
 */
function choisirDossier(t, { racine, plateforme = process.platform, zones = ZP } = {}) {
  const P = plateforme === 'win32' ? path.win32 : path.posix;
  const sous = (d, r) => { const rel = P.relative(r, d); return !rel.startsWith('..') && !P.isAbsolute(rel); };
  const a = t.acces && typeof t.acces === 'object' ? t.acces : null;
  if (!a || !zones) {
    // Serveur ancien, ou liste des zones absente : comportement d'avant, Documents\Projets seulement.
    if (!t.dossier) return { dossier: defautJacquard(racine, plateforme) };
    return sous(P.resolve(t.dossier), racine) || (DJ && DJ.dansDossierJacquard(P.resolve(t.dossier), racine, { plateforme })) ? { dossier: P.resolve(t.dossier) } : { raison: `dossier non permis (seulement sous ${racine})` };
  }
  if (a.preset === 'aucun') return { raison: 'accès au PC coupé par l’utilisateur (menu Mode › Accès : Aucun accès au PC)' };
  const liste = a.preset === 'projets' ? [racine] : a.preset === 'perso' ? (Array.isArray(a.dossiers) ? a.dossiers.map(String).filter(Boolean) : []) : a.preset === 'tout' ? [] : null;
  if (!liste) return { raison: `réglage d'accès inconnu : ${a.preset}` };
  // Sans dossier précis : Documents\Projets\_jacquard (#59), jamais la racine de Documents\Projets ; « perso » : le premier choisi.
  const brut = t.dossier || (a.preset === 'perso' ? liste[0] : defautJacquard(racine, plateforme));
  if (!brut) return { raison: 'aucun dossier permis (menu Mode › Accès)' };
  const d = P.resolve(brut);
  const z = zones.zoneDe(d);
  if (z) return { raison: `zone toujours protégée : ${z}` };
  // Dossier de Jacquard (%USERPROFILE%\Jacquard\pc, 1/12) : toujours permis, c'est le sien (zones protégées vérifiées au-dessus).
  if (a.preset === 'tout' || liste.some(r => sous(d, P.resolve(r))) || (DJ && DJ.dansDossierJacquard(d, racine, { plateforme }))) return { dossier: d };
  return { raison: a.preset === 'projets' ? `dossier non permis (seulement sous ${racine})` : 'dossier non permis : hors des dossiers choisis dans le menu Mode › Accès' };
}

/**
 * Boucle de l'exécuteur. o = { origin, jetonFichier, racine, root, node, journal, plateforme? , fetch? }
 * Renvoie { demarrer, arreter, etat, reveiller }.
 */
function creerExecuteur(o) {
  const plateforme = o.plateforme || process.platform;
  const f = o.fetch || fetch;
  let etat = { actif: false, dernier: null, erreur: null, en_cours: 0 };
  let tourne = false, attente = null;
  const enCours = new Map(); // id → AbortController
  const jeton = () => fs.readFileSync(o.jetonFichier, 'utf8').trim();
  // x-pc-jeu (03/12) : le serveur ne rejoue pas les gestes PC mis en attente pendant un jeu en plein écran.
  const jeu = () => { try { return o.modeJeu?.actif?.() ? '1' : '0'; } catch { return '0'; } };
  // Empreinte du garde qui juge les commandes de ce PC (07/12 soir : Documents\Projets\jacquard était resté 560 commits
  // derrière le NAS, d'où de faux refus). Le NAS la compare à la sienne et prévient l’utilisateur ; relue au plus une fois par minute.
  let gardeEmp = { t: 0, v: '' };
  const empreinteGarde = () => { if (Date.now() - gardeEmp.t > 60000) { let v = ''; try { v = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(o.root || '', 'server', 'garde.mjs'))).update(fs.readFileSync(path.join(o.root || '', 'config', 'regles.yaml'))).digest('hex').slice(0, 16); } catch {} gardeEmp = { t: Date.now(), v }; } return gardeEmp.v; };
  const h = () => ({ 'x-pc-jeton': jeton(), 'x-pc-nom': encodeURIComponent(os.hostname()), 'x-pc-os': plateforme === 'win32' ? 'windows' : 'ubuntu', 'x-pc-capacites': CAPACITES.join(','), 'x-pc-jeu': jeu(), 'x-pc-garde': empreinteGarde(), 'x-jacquard-client': '1', 'content-type': 'application/json' });
  const poster = (id, corps) => f(`${o.origin}/api/pc/travail/${id}`, { method: 'POST', headers: h(), body: JSON.stringify(corps), signal: AbortSignal.timeout(15000) }).then(r => r.json()).catch(() => ({}));
  const { creerProtocolePC, dossierActions } = require('./protocole-pc.cjs');
  const protocole = creerProtocolePC({
    // Un journal appartient au couple NAS/association. Sa sortie ne part jamais vers un autre NAS.
    dossier: () => dossierActions(o.jetonFichier, o.origin, jeton()),
    poster,
  });
  const envoyer = protocole.envoyer;

  const noter = l => { try { fs.appendFileSync(o.journal, JSON.stringify({ at: new Date().toISOString(), ...l }) + '\n'); } catch {} };

  // « Récupère X dans Téléchargements » (accord B) : lecture seule de la racine Téléchargements DE CE PC ; chaque fichier part au NAS
  // en octets bruts (route /fichier), puis le résultat. Le NAS ne dicte que le nom ; tout le reste est contrôlé ici.
  async function traiterTelechargement(t) {
    const fin = (sortie, code) => envoyer(t.id, { sortie: JSON.stringify(sortie), code });
    if (t.acces && typeof t.acces === 'object' && t.acces.preset === 'aucun') return fin({ erreur: 'accès au PC coupé par l’utilisateur (menu Mode › Accès)' }, 1);
    if (!TELECH) return fin({ erreur: 'appli du PC trop ancienne pour cette fonction' }, 1);
    const racine = o.telechargements || path.join(os.homedir(), 'Downloads');
    const c = TELECH.choisir({ racine, nom: t.nom, zones: ZP, plateforme });
    noter({ id: t.id, etape: 'telechargement', nom: t.nom, fichiers: c.fichiers.map(x => x.nom), refuses: c.refuses, erreur: c.erreur || null });
    if (c.erreur) return fin({ erreur: c.erreur }, 1);
    const envoyes = [];
    for (const x of c.fichiers) {
      try {
        const r = await f(`${o.origin}/api/pc/travail/${t.id}/fichier?nom=${encodeURIComponent(x.nom)}`, { method: 'POST', headers: { ...h(), 'content-type': 'application/octet-stream' }, body: fs.readFileSync(x.chemin), signal: AbortSignal.timeout(120000) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.ok) envoyes.push({ nom: x.nom, taille: x.taille }); else c.refuses.push({ nom: x.nom, raison: j.error || `NAS : HTTP ${r.status}` });
      } catch (e) { c.refuses.push({ nom: x.nom, raison: `envoi impossible : ${e.message}` }); }
    }
    await fin({ envoyes, refuses: c.refuses }, envoyes.length ? 0 : 1);
  }

  // Contrôle du PC (lot 3) : ouvrir, récupérer, déposer — SEULEMENT dans les dossiers permis par l’utilisateur (menu Mode ›
  // Accès, vérifié ici par choisirDossier), jamais dans une zone toujours protégée, jamais d'écrasement, jamais Administratif.
  async function traiterOutil(t) {
    const fin = (sortie, code) => envoyer(t.id, { sortie: JSON.stringify(sortie), code });
    const P = plateforme === 'win32' ? path.win32 : path.posix;
    const p = t.params || {};
    const permis = chemin => {
      if (!chemin || typeof chemin !== 'string') return { raison: 'chemin manquant' };
      let c = P.resolve(chemin); try { c = fs.realpathSync.native(c); } catch {}  // lien ou jonction vers une zone : jugé sur le vrai chemin
      const z = ZP ? ZP.zoneDe(c) : null; if (z) return { raison: `zone toujours protégée : ${z}` };
      let estDossier = false; try { estDossier = fs.statSync(c).isDirectory(); } catch {}
      const ch = choisirDossier({ acces: t.acces, dossier: estDossier ? c : P.dirname(c) }, { racine: o.racine, plateforme });
      return ch.dossier ? { chemin: c, estDossier } : { raison: ch.raison };
    };
    try {
      if (t.outil === 'ouvrir') {
        // Appli citée par l’utilisateur (appli_libre, vérifiée par le serveur dans SON dernier message) : raccourci du menu Démarrer,
        // sinon Start-Process (aucune fenêtre d'erreur si elle n'existe pas).
        if (p.appli_libre) {
          const nom = String(p.appli_libre);
          if (!/^[\w .+'-]{1,60}$/.test(nom)) return fin({ erreur: 'nom d’appli refusé' }, 1);
          let cibleL = null;
          if (p.chemin) { const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1); cibleL = v.chemin; }
          const lnk = trouverRaccourci(nom);
          if (lnk && !cibleL && SHELL) { const e = await SHELL.openPath(lnk); if (e) return fin({ erreur: e }, 1); noter({ id: t.id, etape: 'pc_ouvrir', appli: nom, raccourci: lnk }); return fin({ ouvert: nom, via: 'menu Démarrer' }, 0); }
          // Essai réel (1/12) : Start-Process depuis un PowerShell caché n'ouvre pas les applis du Store ; « cmd /c start » oui,
          // mais start affiche une fenêtre d'erreur si l'appli n'existe pas : on vérifie d'abord qu'elle existe, sans fenêtre.
          const existe = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'if (Get-Command $env:JACQUARD_APPLI -ErrorAction SilentlyContinue) { "ok" } elseif ((Test-Path ("HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + $env:JACQUARD_APPLI + ".exe")) -or (Test-Path ("HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + $env:JACQUARD_APPLI + ".exe"))) { "ok" }'],
            { env: { ...process.env, JACQUARD_APPLI: nom }, encoding: 'utf8', windowsHide: true, timeout: 20000 });
          const r = String(existe.stdout || '').trim() === 'ok' ? spawnSync('cmd.exe', ['/d', '/c', 'start', '""', nom, ...(cibleL ? [cibleL] : [])], { encoding: 'utf8', windowsHide: true, timeout: 20000 }) : { status: 1 };
          noter({ id: t.id, etape: 'pc_ouvrir', appli: nom, chemin: cibleL, code: r.status });
          return r.status === 0 ? fin({ ouvert: nom, chemin: cibleL || undefined }, 0) : fin({ erreur: `« ${nom} » introuvable sur le PC (ni raccourci du menu Démarrer ni programme de ce nom)` }, 1);
        }
        const ap = p.appli ? APPLIS[p.appli] : null;
        if (p.appli && !ap) return fin({ erreur: `appli hors de la liste : ${Object.keys(APPLIS).join(', ')}` }, 1);
        let cible = null;
        if (p.chemin) { const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1); if (!fs.existsSync(v.chemin)) return fin({ erreur: 'introuvable sur le PC' }, 1); cible = v.chemin; }
        if (!ap && !cible) return fin({ erreur: 'chemin ou appli à ouvrir' }, 1);
        if (ap) { const c = spawn(ap.win, cible ? [cible] : [], { detached: true, stdio: 'ignore', shell: !!ap.shell, windowsHide: false }); c.unref(); }
        else if (SHELL) { const e = await SHELL.openPath(cible); if (e) return fin({ erreur: e }, 1); }
        else return fin({ erreur: 'ouverture impossible hors de l’appli de bureau' }, 1);
        noter({ id: t.id, etape: 'pc_ouvrir', chemin: cible, appli: p.appli || null });
        return fin({ ouvert: cible || p.appli, appli: p.appli || 'par défaut' }, 0);
      }
      if (t.outil === 'lire') {
        // Lecture seule (pc_lire) : rien n'est écrit, aucun programme lancé ; le contenu ne va qu'au fil qui l'a demandé.
        if (!LECT) return fin({ erreur: 'appli du PC trop ancienne pour pc_lire' }, 1);
        const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (v.estDossier) return fin({ erreur: 'c’est un dossier : donne un fichier' }, 1);
        const r = LECT.lireFichier({ ...p, chemin: v.chemin });
        if (r.erreur && FT && !fs.existsSync(v.chemin)) { try { const n = FT.parentExistant(v.chemin, { P, permis: d => !permis(d).raison }); if (n) r.erreur = `${r.erreur}. ${n}`; } catch {} }
        // Journal du PC : quoi et combien, jamais le contenu lu.
        noter({ id: t.id, etape: 'pc_lire', chemin: v.chemin, membre: r.membre || null, chercher: p.chercher ? String(p.chercher).slice(0, 200) : null, lignes: r.resultats?.length ?? 0, erreur: r.erreur || null });
        return fin(r, r.erreur ? 1 : 0);
      }
      if (t.outil === 'recuperer') {
        const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (v.estDossier) return fin({ erreur: 'c’est un dossier : donne un fichier' }, 1);
        let st; try { st = fs.statSync(v.chemin); } catch { return fin({ erreur: 'fichier introuvable sur le PC' }, 1); }
        if (st.size > TAILLE_MAX) return fin({ erreur: 'fichier de plus de 50 Mo' }, 1);
        const nom = P.basename(v.chemin);
        const r = await f(`${o.origin}/api/pc/travail/${t.id}/fichier?nom=${encodeURIComponent(nom)}`, { method: 'POST', headers: { ...h(), 'content-type': 'application/octet-stream' }, body: fs.readFileSync(v.chemin), signal: AbortSignal.timeout(120000) });
        const j = await r.json().catch(() => ({}));
        noter({ id: t.id, etape: 'pc_recuperer', chemin: v.chemin, taille: st.size, ok: !!j.ok });
        return j.ok ? fin({ envoyes: [{ nom, taille: st.size }] }, 0) : fin({ erreur: j.error || `NAS : HTTP ${r.status}` }, 1);
      }
      if (t.outil === 'deposer') {
        const v = permis(p.vers); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (!v.estDossier) return fin({ erreur: 'vers : un dossier existant du PC' }, 1);
        if (/(^|[\\/])administratif([\\/]|$)/i.test(v.chemin)) return fin({ erreur: 'dépôt dans Administratif : jamais par un agent' }, 1);
        const nom = String(p.nom || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 200);
        if (!nom || nom.startsWith('.')) return fin({ erreur: 'nom de fichier refusé' }, 1);
        const r = await f(`${o.origin}/api/pc/travail/${t.id}/depot`, { headers: h(), signal: AbortSignal.timeout(120000) });
        if (!r.ok) return fin({ erreur: `NAS : HTTP ${r.status}` }, 1);
        const octets = Buffer.from(await r.arrayBuffer());
        if (octets.length > TAILLE_MAX) return fin({ erreur: 'fichier de plus de 50 Mo' }, 1);
        const ext = P.extname(nom), base = nom.slice(0, nom.length - ext.length);
        let dest = P.join(v.chemin, nom);
        for (let i = 2; fs.existsSync(dest) && i < 1000; i++) dest = P.join(v.chemin, `${base}-${i}${ext}`);
        fs.writeFileSync(dest, octets, { flag: 'wx' }); // jamais d'écrasement
        noter({ id: t.id, etape: 'pc_deposer', chemin: dest, taille: octets.length });
        return fin({ depose: dest, taille: octets.length }, 0);
      }
      // Déplacer (rangement) : source et destination dans les dossiers permis, jamais d'écrasement, journal CSV dans le dossier
      // de Jacquard (avant ; après ; résultat) pour revenir en arrière. Échec « fichier ouvert » : on dit quel programme le tient.
      if (t.outil === 'deplacer') {
        const vs = permis(p.source); if (vs.raison) return fin({ erreur: `source : ${vs.raison}` }, 1);
        if (!fs.existsSync(vs.chemin)) return fin({ erreur: 'source introuvable sur le PC' }, 1);
        const dest = P.resolve(String(p.vers || ''));
        const vd = permis(P.dirname(dest)); if (vd.raison) return fin({ erreur: `destination : ${vd.raison}` }, 1);
        if (!fs.existsSync(P.dirname(dest))) fs.mkdirSync(P.dirname(dest), { recursive: true });
        if (fs.existsSync(dest)) return fin({ erreur: 'la destination existe déjà : rien n’est écrasé (choisis un autre nom)' }, 1);
        const journalD = P.join(DJ ? DJ.dossierJacquard(o.racine, { plateforme }) : P.dirname(o.racine), 'deplacements.csv');
        const noterD = r => { try { fs.mkdirSync(P.dirname(journalD), { recursive: true }); if (!fs.existsSync(journalD)) fs.writeFileSync(journalD, 'date;avant;apres;resultat\n'); fs.appendFileSync(journalD, `${new Date().toISOString()};${vs.chemin};${dest};${r}\n`); } catch {} };
        try { fs.renameSync(vs.chemin, dest); }
        catch (e) {
          const bloqueurs = plateforme === 'win32' ? qui(vs.chemin) : [];
          noterD(`echec: ${e.code || e.message}`);
          return fin({ erreur: `déplacement impossible (${e.code || e.message})${bloqueurs.length ? ` : fichier ouvert par ${bloqueurs.join(', ')} ; à quitter d'abord` : ''}`, bloqueurs }, 1);
        }
        noterD('ok'); noter({ id: t.id, etape: 'pc_deplacer', avant: vs.chemin, apres: dest });
        return fin({ deplace: { avant: vs.chemin, apres: dest }, journal: journalD, retour: { source: dest, vers: vs.chemin } }, 0);
      }
      // Récupérer un dossier entier (zip côté PC, 200 Mo au plus) : même chemin d'envoi que pc_recuperer_fichier.
      if (t.outil === 'recuperer_dossier') {
        const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (!v.estDossier) return fin({ erreur: 'ce n’est pas un dossier' }, 1);
        const zip = P.join(os.tmpdir(), `jacquard-dossier-${t.id}.zip`);
        try { fs.rmSync(zip, { force: true }); } catch {}
        const r = plateforme === 'win32'
          ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Compress-Archive -Path (Join-Path $env:JACQUARD_SRC "*") -DestinationPath $env:JACQUARD_ZIP -Force'], { env: { ...process.env, JACQUARD_SRC: v.chemin, JACQUARD_ZIP: zip }, encoding: 'utf8', windowsHide: true, timeout: 300000 })
          : spawnSync('zip', ['-qr', zip, '.'], { cwd: v.chemin, encoding: 'utf8', timeout: 300000 });
        if (r.status !== 0 || !fs.existsSync(zip)) return fin({ erreur: `compression impossible : ${String(r.stderr || r.error?.message || '').slice(0, 200)}` }, 1);
        const taille = fs.statSync(zip).size;
        if (taille > 200 * 1024 * 1024) { fs.rmSync(zip, { force: true }); return fin({ erreur: 'dossier de plus de 200 Mo une fois compressé' }, 1); }
        const nom = `${P.basename(v.chemin).replace(/[^\w .-]/g, '_')}.zip`;
        const rr = await f(`${o.origin}/api/pc/travail/${t.id}/fichier?nom=${encodeURIComponent(nom)}`, { method: 'POST', headers: { ...h(), 'content-type': 'application/octet-stream' }, body: fs.readFileSync(zip), signal: AbortSignal.timeout(300000) });
        fs.rmSync(zip, { force: true });
        const j = await rr.json().catch(() => ({}));
        noter({ id: t.id, etape: 'pc_recuperer_dossier', chemin: v.chemin, taille, ok: !!j.ok });
        return j.ok ? fin({ envoyes: [{ nom, taille }] }, 0) : fin({ erreur: j.error || `NAS : HTTP ${rr.status}` }, 1);
      }
      // Tâches planifiées de l’utilisateur (hors \Microsoft\) : lister ; remplacer un chemin dans l'action d'une tâche.
      if (t.outil === 'taches' || t.outil === 'tache_chemin') {
        if (plateforme !== 'win32') return fin({ erreur: 'tâches planifiées : Windows seulement' }, 1);
        const script = t.outil === 'taches'
          ? '$l = Get-ScheduledTask | Where-Object { $_.TaskPath -notlike "\\Microsoft\\*" } | ForEach-Object { [pscustomobject]@{ nom = $_.TaskName; chemin = $_.TaskPath; etat = [string]$_.State; actions = @($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)".Trim() }) } }; ConvertTo-Json -Depth 4 -InputObject @($l)'
          : '$t = Get-ScheduledTask -TaskName $env:JACQUARD_TACHE -ErrorAction Stop; $a = $t.Actions[0]; $n = New-ScheduledTaskAction -Execute $a.Execute.Replace($env:JACQUARD_ANCIEN, $env:JACQUARD_NOUVEAU) -Argument ([string]$a.Arguments).Replace($env:JACQUARD_ANCIEN, $env:JACQUARD_NOUVEAU) -WorkingDirectory ([string]$a.WorkingDirectory).Replace($env:JACQUARD_ANCIEN, $env:JACQUARD_NOUVEAU); Set-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -Action $n | Out-Null; $b = (Get-ScheduledTask -TaskName $t.TaskName).Actions[0]; ConvertTo-Json -InputObject @{ avant = "$($a.Execute) $($a.Arguments)"; apres = "$($b.Execute) $($b.Arguments)" }';
        if (t.outil === 'tache_chemin') { const vn = permis(p.nouveau); if (vn.raison) return fin({ erreur: `nouveau chemin : ${vn.raison}` }, 1); if (!fs.existsSync(vn.chemin)) return fin({ erreur: 'nouveau chemin introuvable : déplace d’abord le dossier' }, 1); }
        const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, JACQUARD_TACHE: String(p.nom || ''), JACQUARD_ANCIEN: String(p.ancien || ''), JACQUARD_NOUVEAU: String(p.nouveau || '') }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
        if (r.status !== 0) return fin({ erreur: String(r.stderr || 'échec PowerShell').split('\n')[0].slice(0, 300) }, 1);
        let out = null; try { out = JSON.parse(r.stdout || 'null'); } catch {}
        noter({ id: t.id, etape: `pc_${t.outil}`, nom: p.nom || null });
        return fin(t.outil === 'taches' ? { taches: out || [] } : { modifiee: p.nom, ...out }, 0);
      }
      // Explorateur de fichiers (01/12) : lister, chercher, ouvrir — Windows comme Linux (même code, chemins de ce PC).
      // Toujours dans les dossiers permis (Mode › Accès) ; jamais une zone protégée ni un fichier caché ; aucun programme lancé.
      if (t.outil === 'lieux') {
        const a = t.acces && typeof t.acces === 'object' ? t.acces : {};
        if (a.preset === 'aucun') return fin({ lieux: [], info: 'accès au PC coupé (menu Mode › Accès)' }, 0);
        const maison = os.homedir(), cands = [];
        const ajouter = (nom, chemin) => { if (chemin && !cands.some(c => c.chemin.toLowerCase() === P.resolve(chemin).toLowerCase())) cands.push({ nom, chemin: P.resolve(chemin) }); };
        if (a.preset === 'perso') for (const d0 of (Array.isArray(a.dossiers) ? a.dossiers : [])) ajouter(P.basename(String(d0)) || String(d0), String(d0));
        if (a.preset === 'projets' || !a.preset) ajouter('Projets', o.racine);
        if (a.preset === 'tout') {
          ajouter('Dossier personnel', maison); ajouter('Documents', P.join(maison, 'Documents')); ajouter('Bureau', P.join(maison, plateforme === 'win32' ? 'Desktop' : 'Bureau')); ajouter('Projets', o.racine);
          if (plateforme === 'win32') for (const l of 'CDEFGHIJ') { const r = `${l}:\\`; try { if (fs.existsSync(r)) ajouter(`Disque ${l}:`, r); } catch {} }
          else for (const r of ['/media', '/mnt']) { try { if (fs.existsSync(r)) ajouter(r, r); } catch {} }
        }
        ajouter('Téléchargements', o.telechargements || P.join(maison, 'Downloads'));
        if (DJ && o.racine) ajouter('Dossier de Jacquard', DJ.dossierJacquard(o.racine, { plateforme }));
        const lieux = cands.filter(c => { try { return fs.statSync(c.chemin).isDirectory() && !permis(c.chemin).raison; } catch { return false; } });
        return fin({ lieux, os: plateforme === 'win32' ? 'windows' : 'linux' }, 0);
      }
      const cache = n => n.startsWith('.') || /^(desktop\.ini|thumbs\.db|\$recycle\.bin|system volume information)$/i.test(n);
      if (t.outil === 'lister') {
        const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (!v.estDossier) return fin({ erreur: 'ce n’est pas un dossier (ou il n’existe plus)' }, 1);
        const items = [];
        for (const e of fs.readdirSync(v.chemin, { withFileTypes: true })) {
          if (cache(e.name)) continue;
          const c = P.join(v.chemin, e.name);
          if (ZP && ZP.zoneDe(c)) continue;
          let st = null; try { st = fs.statSync(c); } catch {}
          items.push({ nom: e.name, dossier: st ? st.isDirectory() : e.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() || null });
          if (items.length >= 5000) break;
        }
        items.sort((x, y) => (y.dossier - x.dossier) || x.nom.localeCompare(y.nom, 'fr', { numeric: true }));
        const parent = P.dirname(v.chemin);
        return fin({ chemin: v.chemin, parent: parent !== v.chemin && !permis(parent).raison ? parent : null, items, tronque: items.length >= 5000 }, 0);
      }
      if (t.outil === 'chercher') {
        const v = permis(p.chemin); if (v.raison) return fin({ erreur: v.raison }, 1);
        if (!v.estDossier) return fin({ erreur: 'chercher : dans un dossier' }, 1);
        const sansAcc = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        const mots = sansAcc(p.q || '').split(/\s+/).filter(Boolean);
        if (!mots.length) return fin({ erreur: 'que chercher ?' }, 1);
        const limite = Date.now() + 8000, resultats = []; let vus = 0, tronque = false, file = [v.chemin];
        // Largeur d'abord, bornée (8 s, 40 000 entrées, 200 résultats, 8 niveaux) : rien de lourd sur le PC.
        for (let prof = 0; file.length && prof <= 8 && !tronque; prof++) {
          const suite = [];
          for (const d0 of file) {
            if (Date.now() > limite || vus > 40000) { tronque = true; break; }
            let es = []; try { es = fs.readdirSync(d0, { withFileTypes: true }); } catch { continue; }
            for (const e of es) {
              vus++;
              if (cache(e.name)) continue;
              const c = P.join(d0, e.name);
              if (ZP && ZP.zoneDe(c)) continue;
              if (mots.every(m => sansAcc(e.name).includes(m))) { let st = null; try { st = fs.statSync(c); } catch {} resultats.push({ chemin: c, nom: e.name, dossier: e.isDirectory(), taille: st?.size || 0, modifie: st?.mtime?.toISOString() || null }); if (resultats.length >= 200) { tronque = true; break; } }
              if (e.isDirectory() && !e.isSymbolicLink()) suite.push(c);
            }
            if (tronque) break;
            await new Promise(ok => setImmediate(ok));
          }
          file = suite;
        }
        noter({ id: t.id, etape: 'explorateur_chercher', chemin: v.chemin, q: String(p.q).slice(0, 100), trouves: resultats.length });
        return fin({ resultats, tronque }, 0);
      }
      if (t.outil === 'ouvrir_fichier') {
        // Demandé par l’utilisateur depuis l'explorateur (bouton « Ouvrir sur le PC »). Fichier du NAS (partage réseau) ou des
        // dossiers permis ; ouvert avec l'appli par défaut du système ; jamais un programme ni un script.
        if (!p.chemin) return fin({ erreur: 'chemin manquant' }, 1);
        const c = P.resolve(String(p.chemin));
        // montrer (04/12) : ouvre l'Explorateur sur le dossier, ce fichier sélectionné ; rien n'est lancé (même un programme).
        if (EXEC.test(c) && !p.montrer) return fin({ erreur: 'programme ou script : jamais lancé depuis l’explorateur' }, 1);
        const z = ZP ? ZP.zoneDe(c) : null; if (z) return fin({ erreur: `zone toujours protégée : ${z}` }, 1);
        const nas = !!p.nas && PARTAGE_NAS[plateforme === 'win32' ? 'win' : 'posix'].test(c);
        if (!nas) { const v = permis(c); if (v.raison) return fin({ erreur: v.raison }, 1); }
        if (!fs.existsSync(c)) return fin({ erreur: nas ? 'introuvable depuis le PC : le partage du NAS est-il monté ?' : 'introuvable sur le PC' }, 1);
        const sh = o.shell || SHELL; // o.shell : bancs d'essai (aucune appli lancée)
        if (!sh) return fin({ erreur: 'ouverture impossible hors de l’appli de bureau' }, 1);
        if (p.montrer && typeof sh.showItemInFolder === 'function') { sh.showItemInFolder(c); noter({ id: t.id, etape: 'explorateur_montrer', chemin: c }); return fin({ ouvert: c, montre: true }, 0); }
        const e = await sh.openPath(c); if (e) return fin({ erreur: e }, 1);
        noter({ id: t.id, etape: 'explorateur_ouvrir', chemin: c });
        return fin({ ouvert: c }, 0);
      }
      return fin({ erreur: `outil PC inconnu : ${t.outil}` }, 1);
    } catch (e) { noter({ id: t.id, etape: 'pc_outil', erreur: e.message }); return fin({ erreur: e.message }, 1); }
  }

  async function traiter(t) {
    if (t.action === 'telechargement') return traiterTelechargement(t);
    if (t.action === 'pcoutil') return traiterOutil(t);
    const v2 = !!t.mode;                              // serveur récent : avis du garde, langages, sortie au fil de l'eau
    const langage = v2 ? (NOMS[t.langage] ? t.langage : null) : 'powershell';
    const choix = choisirDossier(t, { racine: o.racine, plateforme });
    const dossier = choix.dossier || null;
    // Une commande qui cite une zone de secrets (clés, identifiants Windows, navigateurs, coffre) est refusée ici, avant le garde.
    const zone = ZP ? (ZP.zoneCitee(t.commande) || (ZP.claudeRelatif && ZP.claudeRelatif(t.commande, dossier) ? `${ZP.claudeRelatif(t.commande, dossier)} (.claude cité de façon relative : donne le chemin absolu du dépôt)` : null)) : null;
    const refusAcces = !dossier ? choix.raison : zone ? `zone toujours protégée : ${zone}` : null;
    if (t.mode === 'analyse') {
      const avis = !langage ? { decision: 'deny', raison: `langage inconnu : ${t.langage}` }
        : refusAcces ? { decision: 'deny', raison: refusAcces }
        : await avisGarde({ commande: t.commande, langage, dossier, root: o.root, node: o.node });
      noter({ id: t.id, etape: 'avis', langage, commande: t.commande, dossier, garde: avis.decision, raison: avis.raison });
      await envoyer(t.id, { analyse: { ...avis, dossier, os: plateforme === 'win32' ? 'windows' : 'ubuntu', mode_garde: 'classique' } });
      return;
    }
    // Exécution : le garde du PC revérifie. Un refus bloque, sauf si l’utilisateur l'a vu et a coché « je comprends ».
    // Dossier dédié de Jacquard (#59) : créé au besoin (seulement s'il est sous Documents\Projets\_jacquard).
    if (dossier && !refusAcces && DJ && !fs.existsSync(dossier)) DJ.assurerDossierJacquard(dossier, o.racine, { plateforme });
    const refusPrealable = !langage ? `langage inconnu : ${t.langage}` : refusAcces ? refusAcces : !fs.existsSync(dossier) ? 'dossier introuvable' : null;
    const avis = refusPrealable ? { decision: 'deny', raison: refusPrealable } : await avisGarde({ commande: t.commande, langage, dossier, root: o.root, node: o.node });
    const force = v2 && t.origine === 'bouton' && t.force === true && !refusPrealable;
    if (avis.decision === 'deny' && !force) {
      noter({ id: t.id, etape: 'refus', origine: t.origine || 'agent', langage, commande: t.commande, dossier, garde: 'deny', raison: avis.raison });
      await envoyer(t.id, { refus: true, sortie: `Refusé sur le PC : ${avis.raison}` });
      return;
    }
    if (!tourne) return envoyer(t.id, { sortie: 'Pas lancée : exécuteur arrêté.', code: null });
    const ctrl = new AbortController(); enCours.set(t.id, ctrl); etat.en_cours = enCours.size;
    // Mode jeu (#121) : un travail lourd ou qui ouvrirait une fenêtre attend la fin du jeu (Arrêter reste possible).
    const jeu = await attendreFinDuJeu(t, ctrl);
    if (jeu) {
      enCours.delete(t.id); etat.en_cours = enCours.size;
      noter({ id: t.id, etape: 'mode_jeu', origine: t.origine || 'agent', commande: t.commande, issue: jeu });
      await envoyer(t.id, { sortie: jeu === 'arrete' ? 'Pas lancée : arrêtée à ta demande pendant le mode jeu.' : `Pas lancée : l’utilisateur joue encore (mode jeu, ${classer(t).raison}). Relance-la plus tard.`, code: null });
      return;
    }
    etat.dernier = { id: t.id, commande: t.commande, duree_longue: t.duree_longue === true, debut: new Date().toISOString() };
    // Toutes les 1,5 s : la sortie déjà produite, et la question « L’utilisateur a-t-il cliqué sur Arrêter ? ».
    let envoiPartiel = null, cumul = '';
    const partiel = v2 ? setInterval(async () => {
      if (envoiPartiel) return;
      envoiPartiel = envoyer(t.id, { partiel: true, sortie: cumul });
      const r = await envoiPartiel; envoiPartiel = null;
      if (r?.arreter) ctrl.abort();
    }, 1500) : null;
    const depuis = Date.now();
    const r = await executer({ langage, commande: t.commande, dossier, signal: ctrl.signal, plateforme, duree_longue: t.duree_longue === true, surSortie: s => { cumul = s; } });
    if (FT && dossier) { try { const tx = FT.texteFichiersTouches(FT.fichiersTouches(dossier, { depuis })); if (tx) r.sortie = `${r.sortie}\n\n${tx}`; } catch {} }
    if (r.sortie.length > SORTIE_MAX + 100) r.sortie = r.sortie.slice(0, SORTIE_MAX) + '\n(sortie coupée : trop longue)';
    if (partiel) clearInterval(partiel);
    enCours.delete(t.id); etat.en_cours = enCours.size;
    noter({ id: t.id, etape: 'fin', origine: t.origine || 'agent', langage, commande: t.commande, dossier, duree_longue: t.duree_longue === true, garde: avis.decision, force, code: r.code, duree_ms: r.duree_ms, arrete: r.arrete, sortie: t.duree_longue === true ? r.sortie.slice(-2000) : r.sortie.slice(0, 2000) });
    await envoyer(t.id, { sortie: r.sortie, code: r.code, duree_ms: r.duree_ms });
  }

  // Mode jeu : rend null (on peut lancer), 'arrete' (L’utilisateur a cliqué Arrêter) ou 'jeu' (toujours en jeu au bout du délai).
  // Pendant l'attente, la sortie partielle dit pourquoi le travail attend ; il démarre seul dès la fin du jeu.
  async function attendreFinDuJeu(t, ctrl) {
    const mj = o.modeJeu; if (!mj?.actif?.()) return null;
    const c = classer(t); if (!c.lourd && !c.fenetre) return null;
    const fin = Date.now() + (o.attenteJeuMax ?? 9 * 60e3);
    etat.en_attente_jeu = (etat.en_attente_jeu || 0) + 1;
    try {
      while (mj.actif() && Date.now() < fin) {
        const r = await envoyer(t.id, { partiel: true, sortie: `En attente : l’utilisateur joue (mode jeu) — ${c.raison}. La commande partira seule à la fin du jeu.` });
        if (r?.arreter || ctrl.signal.aborted) return 'arrete';
        await new Promise(ok => { const x = setTimeout(ok, o.pasJeu ?? 5000); ctrl.signal.addEventListener('abort', () => { clearTimeout(x); ok(); }, { once: true }); });
        if (ctrl.signal.aborted) return 'arrete';
      }
      return mj.actif() ? 'jeu' : null;
    } finally { etat.en_attente_jeu = Math.max(0, (etat.en_attente_jeu || 1) - 1); }
  }

  async function boucle() {
    while (tourne) {
      const t0 = Date.now();
      let t = null;
      try {
        if (enCours.size >= 3) { await pause(1000); continue; }
        await protocole.retransmettre();
        const r = await f(`${o.origin}/api/pc/travail?attente=15`, { headers: h(), signal: AbortSignal.timeout(25000) });
        if (r.status === 403) { etat = { ...etat, actif: false, erreur: 'jeton refusé : réassocie le PC' }; await pause(30000); continue; }
        t = await r.json(); etat = { ...etat, actif: true, erreur: null };
      } catch (e) { etat = { ...etat, actif: false, erreur: e.message }; await pause(5000); continue; }
      if (t && t.id) {
        // Les avis du garde passent tout de suite ; une exécution tourne à côté (la boucle reste disponible).
        const lancer = () => traiter(t).catch(e => {
          noter({ id: t.id, erreur: e.message });
          return envoyer(t.id, t.mode === 'analyse' ? { analyse: { decision: 'deny', raison: e.message } }
            : { sortie: `Erreur sur le PC : ${e.message}`, code: null });
        });
        if (t.protocole != null || t.action_id != null) {
          try { await protocole.recevoir(t, lancer); } catch (e) { noter({ id: t.id, erreur: e.message }); await pause(1000); }
        } else if (t.mode === 'analyse') await lancer();
        else lancer().catch(e => noter({ id: t.id, erreur: e.message }));
      } else if (Date.now() - t0 < 1000) await pause(3000); // serveur ancien (pas d'attente longue) : on ne martèle pas le NAS
    }
  }
  function pause(ms) { return new Promise(ok => { attente = setTimeout(() => { attente = null; ok(); }, ms); }); }

  return {
    demarrer() { if (tourne || !fs.existsSync(o.jetonFichier)) return false; tourne = true; boucle(); return true; },
    arreter() { tourne = false; if (attente) clearTimeout(attente); for (const c of enCours.values()) c.abort(); },
    etat: () => ({ ...etat, ...(o.modeJeu?.etat ? { mode_jeu: o.modeJeu.etat() } : {}) }),
    capacites: CAPACITES,
  };
}

module.exports = { creerExecuteur, executer, preparer, avisGarde, tuerArbre, bashWindows, choisirDossier, classer, CAPACITES, qui };
