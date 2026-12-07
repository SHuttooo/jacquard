# Capture des conversations du PC vers Brut (lancé toutes les heures par le Planificateur de tâches, via
# lanceur-cache.vbs : aucune fenêtre). Le script node fait tout (ajout seul, idempotent). Journaux :
# %LOCALAPPDATA%\jacquard\synchro-conversations-pc.log (détail, écrit par node) et synchro-conversations-tache.log
# (lancement, sauts, code de sortie, erreurs de la tâche).
# Allégée le 2026-11-26 : aucun modèle local (les titres à générer sont notés « à faire », voir titres-a-faire.ps1),
# et sortie immédiate si un jeu ou une appli tourne en plein écran, si la RAM libre est sous 15 % ou si le
# processeur est chargé à plus de 85 %. Forcer malgré tout : -Forcer.
param([switch]$Forcer)
$depot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)   # dossier du dépôt Jacquard
$journal = Join-Path $env:LOCALAPPDATA 'jacquard\synchro-conversations-tache.log'
New-Item -ItemType Directory -Force (Split-Path $journal) | Out-Null
function Noter([string]$m) { Add-Content -Path $journal -Value "$(Get-Date -Format s) $m" -Encoding UTF8 }

if (-not $Forcer) {
  # 1. RAM libre sous 15 % : rien.
  try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $libre = [math]::Round(100 * $os.FreePhysicalMemory / $os.TotalVisibleMemorySize, 1)
    if ($libre -lt 15) { Noter "sautée : RAM libre $libre % (< 15 %)"; exit 0 }
  } catch { Noter "contrôle RAM impossible : $($_.Exception.Message)" }
  # 2. Jeu ou appli en plein écran (Direct3D exclusif, plein écran fenêtré, présentation) : rien.
  try {
    if (-not ('Jacquard.Ecran' -as [type])) {
      Add-Type -Namespace Jacquard -Name Ecran -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int etat);'
    }
    $etat = 0
    if ([Jacquard.Ecran]::SHQueryUserNotificationState([ref]$etat) -eq 0 -and $etat -in 2, 3, 4) {
      Noter "sautée : plein écran ou jeu en cours (état $etat)"; exit 0
    }
  } catch { Noter "contrôle plein écran impossible : $($_.Exception.Message)" }
  # 3. Processeur chargé : rien.
  try {
    $cpu = (Get-CimInstance Win32_Processor -ErrorAction Stop | Measure-Object LoadPercentage -Average).Average
    if ($cpu -gt 85) { Noter "sautée : processeur à $cpu % (> 85 %)"; exit 0 }
  } catch { Noter "contrôle processeur impossible : $($_.Exception.Message)" }
}

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
Noter "début ($node, $depot)"
$sortie = & $node --no-warnings (Join-Path $depot 'scripts\synchro-conversations.mjs') --titres-differes --json 2>&1 | Out-String
$code = $LASTEXITCODE
Noter "fin, code $code$(if ($code -ne 0) { ' : ' + $sortie.Substring([Math]::Max(0, $sortie.Length - 800)) })"
exit $code
