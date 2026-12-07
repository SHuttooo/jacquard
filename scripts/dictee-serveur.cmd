@echo off
rem Dictée de Jacquard : lance whisper-server sur la carte graphique (Vulkan). Options : --port N --host ADRESSE --modele F --cpu
cd /d "%~dp0.."
node "%~dp0dictee-serveur.mjs" %*
