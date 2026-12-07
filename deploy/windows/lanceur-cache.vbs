' lanceur-cache.vbs : lance un script PowerShell SANS AUCUNE FENETRE (pas de console, pas de clignotement).
' Utilise par les taches planifiees Jacquard a la place de "powershell.exe -WindowStyle Hidden" (qui fait flasher
' une console par-dessus les jeux). La console est creee cachee des le depart (fenetre 0), le script attend la fin
' et rend le code de sortie du .ps1 au Planificateur de taches.
' Usage : wscript.exe //B //Nologo lanceur-cache.vbs "C:\chemin\script.ps1" [arguments...]
Option Explicit
Dim sh, i, cmd
If WScript.Arguments.Count < 1 Then WScript.Quit 2
Set sh = CreateObject("WScript.Shell")
cmd = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File """ & WScript.Arguments(0) & """"
For i = 1 To WScript.Arguments.Count - 1
  cmd = cmd & " """ & WScript.Arguments(i) & """"
Next
WScript.Quit sh.Run(cmd, 0, True)
