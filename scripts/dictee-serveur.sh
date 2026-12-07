#!/bin/sh
# Dictée de Jacquard : lance whisper-server sur la carte graphique (Vulkan). Options : --port N --host ADRESSE --modele F --cpu
cd "$(dirname "$0")/.." || exit 1
exec node scripts/dictee-serveur.mjs "$@"
