@echo off
rem Installe la dictée rapide sous Windows : compile whisper.cpp pour Vulkan avec MSYS2 (pas de binaire Vulkan officiel).
rem Prérequis : MSYS2 dans C:\msys64  (winget install MSYS2.MSYS2)
setlocal
if not exist C:\msys64\usr\bin\bash.exe (
  echo MSYS2 introuvable. Installer d'abord : winget install MSYS2.MSYS2
  exit /b 1
)
set MSYSTEM=UCRT64
set CHERE_INVOKING=1
cd /d "%~dp0.."
C:\msys64\usr\bin\bash.exe -lc "./scripts/dictee-installer.sh"
