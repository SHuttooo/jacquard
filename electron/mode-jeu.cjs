// « Mode jeu » de l'appli Jacquard du PC (#121, 30/11) : rien de lourd ni de visible pendant que l’utilisateur joue.
//  - Détecté tout seul : un AUTRE programme est en plein écran (jeu Direct3D, appli plein écran, présentation), lu par
//    l'API Windows SHQueryUserNotificationState (la même que Windows utilise pour couper ses notifications) ;
//  - ou réglé à la main dans le menu de l'icône : automatique (défaut), toujours, jamais. Gardé dans mode-jeu.json.
// Pendant le mode jeu, l'exécuteur PC (electron/executeur-pc.cjs) met en attente les travaux lourds (rendu, compilation,
// installation, entraînement…) et tout ce qui ouvrirait une fenêtre ; les avis du garde et les petites commandes passent.
// Aucune dépendance à Electron : testé par scripts/test-mode-jeu.mjs sans lancer l'appli.
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');

// États rendus par SHQueryUserNotificationState (shellapi.h).
const ETATS = { 1: 'pas_present', 2: 'occupe', 3: 'd3d_plein_ecran', 4: 'presentation', 5: 'accepte', 6: 'heures_calmes', 7: 'appli' };
const ETATS_JEU = { 2: 'un programme en plein écran', 3: 'un jeu en plein écran', 4: 'mode présentation' };
const REGLAGES = ['auto', 'toujours', 'jamais'];

const SCRIPT_PS = "Add-Type -Namespace JacquardJeu -Name N -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern int SHQueryUserNotificationState(out int s);'; $s = 0; [void][JacquardJeu.N]::SHQueryUserNotificationState([ref]$s); $s";

/** Sonde Windows : rend l'état (nombre) ou null. Un seul petit PowerShell caché, borné à 8 s. */
function sonderWindows({ lancer = spawn } = {}) {
  return new Promise(resolve => {
    let out = '', fini = false; const fin = v => { if (!fini) { fini = true; resolve(v); } };
    let p; try { p = lancer('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT_PS], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return fin(null); }
    const t = setTimeout(() => { try { p.kill(); } catch {} fin(null); }, 8000);
    p.stdout?.on('data', d => { out += d; });
    p.on('error', () => { clearTimeout(t); fin(null); });
    p.on('close', () => { clearTimeout(t); const n = Number(String(out).trim()); fin(Number.isInteger(n) && n > 0 ? n : null); });
  });
}

// Travaux lourds : ils prennent la carte graphique, le processeur ou le disque pendant des minutes.
const LOURDS = [
  [/\bblender(?:\.exe)?\b/i, 'rendu Blender'],
  [/\bffmpeg\b|\bhandbrake/i, 'encodage vidéo'],
  [/\b(?:npm|pnpm|yarn)\s+(?:install|ci|i)\b|\b(?:npm|pnpm|yarn)\s+run\s+(?:build|dist|package)\b|\belectron-builder\b/i, 'installation ou compilation (npm)'],
  [/\b(?:cargo\s+build|dotnet\s+(?:build|publish)|msbuild|cmake\s+--build|make\s+-j)\b/i, 'compilation'],
  [/\bpip3?\s+install\b|\bconda\s+(?:install|create)\b|\bwinget\s+(?:install|upgrade)\b|\bchoco\s+install\b/i, 'installation de logiciels'],
  [/\b(?:python3?|py)\b[^\n]*\b(?:train|entrain|fine.?tun|torch|tensorflow|diffusers|comfyui)/i, 'calcul ou entraînement (Python)'],
  [/\bollama\s+(?:run|pull|create)\b|\blms\s+(?:load|get)\b|\bwhisper\b|\bllama[-_.]?(?:cpp|server|cli)\b/i, 'modèle local'],
  [/\bdocker\s+(?:build|run|compose)\b|\bwsl\b/i, 'conteneur ou WSL'],
  [/\b(?:7z|7za|Compress-Archive|Expand-Archive|robocopy)\b/i, 'archive ou copie de masse'],
  [/\bgit\s+clone\b|\bgit\s+lfs\b/i, 'téléchargement de dépôt'],
  [/\b(?:UnrealEditor|UE4Editor|Unity|godot)\b/i, 'moteur de jeu'],
];
// Ce qui ouvrirait une fenêtre devant le jeu.
const FENETRES = [
  [/\bStart-Process\b(?![^\n;|]*-(?:WindowStyle\s+Hidden|NoNewWindow))/i, 'Start-Process sans fenêtre cachée'],
  [/(?:^|[;&|]\s*|\bcmd\s+\/c\s+)start\s+(?!-)/im, 'start (ouvre une fenêtre)'],
  [/(?:^|[;&|]\s*|&\s*['"]?)(?:explorer|notepad|mspaint|calc|code|msedge|chrome|firefox|winword|excel|powerpnt)(?:\.exe)?['"]?(?:\s|$)/im, 'ouverture d’une application'],
  [/\b(?:Invoke-Item|ii)\s+\S/i, 'ouverture d’un fichier'],
  [/\b(?:Out-GridView|Show-Command)\b|\[System\.Windows\.Forms|MessageBox\]::Show/i, 'fenêtre PowerShell'],
];

/** Un travail du PC : { lourd, fenetre, raison }. Les avis du garde et les téléchargements (lecture d'un fichier) passent. */
function classer(t) {
  if (!t || t.mode === 'analyse' || t.action === 'telechargement') return { lourd: false, fenetre: false, raison: null };
  const c = String(t.commande || '');
  // Blender en arrière-plan (-b) reste lourd mais n'ouvre pas de fenêtre ; sans -b il ouvrirait l'interface.
  const blenderFenetre = /\bblender(?:\.exe)?\b/i.test(c) && !/\s(?:-b|--background)\b/.test(c);
  const l = LOURDS.find(([re]) => re.test(c));
  const f = blenderFenetre ? [null, 'interface de Blender'] : FENETRES.find(([re]) => re.test(c));
  return { lourd: !!l, fenetre: !!f, raison: [l?.[1], f?.[1]].filter(Boolean).join(', ') || null };
}

/**
 * Mode jeu. o = { sonder: () => Promise<etat|null>, propreFenetre: () => bool (Jacquard lui-même en plein écran : pas un jeu),
 * fichier: chemin du réglage, intervalle_ms (15 s), maintenant }. Rend { actif, etat, regler, reglage, sonder, demarrer, arreter, surChangement }.
 */
function creerModeJeu(o = {}) {
  let reglage = 'auto';
  try { const r = JSON.parse(fs.readFileSync(o.fichier, 'utf8')).reglage; if (REGLAGES.includes(r)) reglage = r; } catch {}
  let detecte = false, cause = null, vu = 0, minuteur = null;
  const abonnes = new Set();
  const actif = () => reglage === 'toujours' || (reglage === 'auto' && detecte);
  const prevenir = avant => { const a = actif(); if (a !== avant) for (const f of abonnes) { try { f(a); } catch {} } };
  async function sonder() {
    if (!o.sonder) return actif();
    const avant = actif();
    let n = null; try { n = await o.sonder(); } catch {}
    const nous = (() => { try { return !!o.propreFenetre?.(); } catch { return false; } })();
    detecte = !!(n && ETATS_JEU[n]) && !nous;
    cause = detecte ? ETATS_JEU[n] : null; vu = (o.maintenant || Date.now)();
    prevenir(avant);
    return actif();
  }
  return {
    actif,
    etat: () => ({ actif: actif(), reglage, detecte, cause: reglage === 'toujours' ? 'réglé à la main' : cause, vu }),
    reglage: () => reglage,
    regler(r) {
      if (!REGLAGES.includes(r)) throw new Error(`réglage : ${REGLAGES.join(', ')}`);
      const avant = actif(); reglage = r;
      try { if (o.fichier) fs.writeFileSync(o.fichier, JSON.stringify({ reglage: r, le: new Date().toISOString() })); } catch {}
      prevenir(avant); return actif();
    },
    sonder,
    surChangement(f) { abonnes.add(f); return () => abonnes.delete(f); },
    demarrer() { if (minuteur || !o.sonder) return; const tour = () => { sonder().finally(() => { minuteur = setTimeout(tour, o.intervalle_ms || 15000); minuteur.unref?.(); }); }; tour(); },
    arreter() { clearTimeout(minuteur); minuteur = null; },
  };
}

module.exports = { creerModeJeu, classer, sonderWindows, ETATS, ETATS_JEU, REGLAGES, SCRIPT_PS };
