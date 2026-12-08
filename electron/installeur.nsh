;; Installeur Windows de Jacquard (07/12) : dossier d'installation « Jacquard ».
;; electron-builder réutilise le dossier de la version précédente (clé InstallLocation) : l'ancienne appli s'était
;; installée dans « Jacquard ». On réécrit cette clé AVANT l'installation pour installer dans %LOCALAPPDATA%\Programs\Jacquard ;
;; l'ancienne version est désinstallée par son propre désinstalleur (réglages gardés : /KEEP_APP_DATA).
!macro preInit
  SetRegView 64
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Jacquard"
  SetRegView 32
  WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\Jacquard"
!macroend
