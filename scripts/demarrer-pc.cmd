@echo off
rem Demarre une instance Jacquard IMPORTEE sur le PC (scripts\importer.mjs) : port de config\local.yaml (8445 par defaut).
rem   scripts\demarrer-pc.cmd [dossier de l'instance]     defaut : %USERPROFILE%\Documents\Projets\jacquard-pc-essai
rem Docker Desktop si l'instance a ete importee avec --machine pc-docker et que docker est la ; sinon node directement.
rem (cmd + npm.cmd : PowerShell bloque npm.ps1.) Arret : Ctrl+C, ou scripts\arreter-pc.cmd.
setlocal
set "CIBLE=%~1"
if "%CIBLE%"=="" set "CIBLE=%USERPROFILE%\Documents\Projets\jacquard-pc-essai"
if not exist "%CIBLE%\server\instance.mjs" ( echo Pas une instance Jacquard portable : %CIBLE% & exit /b 1 )
if not exist "%CIBLE%\data\instance.json" ( echo Pas d'instance importee ici : lance d'abord node scripts\importer.mjs & exit /b 1 )
findstr /b /c:"machine: pc-docker" "%CIBLE%\config\local.yaml" >nul 2>nul
if %errorlevel%==0 (
  where docker >nul 2>nul
  if errorlevel 1 ( echo Instance pour Docker mais docker est absent : reimporte avec --machine pc-essai & exit /b 1 )
  docker compose -f "%CIBLE%\deploy\pc\docker-compose.yml" up -d
  exit /b %errorlevel%
)
cd /d "%CIBLE%"
if not exist "node_modules\yaml\package.json" ( call npm.cmd ci --omit=dev --no-audit --no-fund || exit /b 1 )
set "JACQUARD_SECRETS_DIR=%CIBLE%\comptes\.jacquard"
echo Jacquard (instance importee) : %CIBLE%
node --disable-warning=ExperimentalWarning server\index.mjs
