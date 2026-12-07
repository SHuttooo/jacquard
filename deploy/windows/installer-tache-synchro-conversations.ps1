# PRÉPARÉ, NON INSTALLÉ : crée la tâche planifiée « Jacquard - synchro des conversations » (toutes les heures, seulement
# quand l’utilisateur a ouvert sa session, sans aucune fenêtre, sans droits administrateur). À lancer par l’utilisateur, une fois :
#   powershell -ExecutionPolicy Bypass -File deploy\windows\installer-tache-synchro-conversations.ps1
# Tâche allégée : synchro-conversations.ps1 saute si jeu en plein écran, RAM libre < 15 % ou processeur > 85 %, et
# n'appelle aucun modèle local (titres « à faire », générés par titres-a-faire.ps1 à la main).
# Pour la retirer : Unregister-ScheduledTask -TaskName 'Jacquard - synchro des conversations' -Confirm:$false
$nom = 'Jacquard - synchro des conversations'
$script = Join-Path $PSScriptRoot 'synchro-conversations.ps1'
# Lanceur vraiment invisible (wscript + lanceur-cache.vbs, fenêtre 0, code de sortie rendu) : « powershell
# -WindowStyle Hidden » faisait clignoter une console par-dessus les jeux (corrigé le 2026-11-26).
$lanceur = Join-Path $PSScriptRoot 'lanceur-cache.vbs'
$action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\wscript.exe') -Argument "//B //Nologo `"$lanceur`" `"$script`""
$declencheur = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1)
$reglages = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $nom -Action $action -Trigger $declencheur -Settings $reglages -Principal $principal -Description 'Capture des conversations (Claude Code, Codex, Antigravity, titres de l''appli de bureau) vers Brut sur le NAS. Voir docs/archives-conversations.md.' | Out-Null
Write-Host "Tâche « $nom » créée (toutes les heures). Premier passage dans 2 minutes au plus."
