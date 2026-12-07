# Dictée pour Jacquard sur le NAS : lance whisper-server sur le PC (carte graphique si la version Vulkan est installée),
# à l'écoute de l'adresse Tailscale du PC. Remplacé par scripts\dictee-serveur.cmd (même chose, aussi sous Linux en .sh).
# Usage : powershell -ExecutionPolicy Bypass -File scripts\pc-whisper.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
& node (Join-Path $root 'scripts\dictee-serveur.mjs') @args
