@echo off
rem Arrete l'instance Jacquard du PC (celle qui tient le verrou data\instance.lock du dossier donne).
rem   scripts\arreter-pc.cmd [dossier de l'instance]     defaut : %USERPROFILE%\Documents\Projets\jacquard-pc-essai
setlocal
set "CIBLE=%~1"
if "%CIBLE%"=="" set "CIBLE=%USERPROFILE%\Documents\Projets\jacquard-pc-essai"
findstr /b /c:"machine: pc-docker" "%CIBLE%\config\local.yaml" >nul 2>nul && ( docker compose -f "%CIBLE%\deploy\pc\docker-compose.yml" down & exit /b )
if not exist "%CIBLE%\data\instance.lock" ( echo Aucune instance en marche dans %CIBLE% & exit /b 0 )
for /f %%p in ('node -p "JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid" "%CIBLE%\data\instance.lock"') do set PID=%%p
echo Arret de Jacquard (pid %PID%)
taskkill /PID %PID% /T /F
