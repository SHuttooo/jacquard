#!/bin/sh
# Lance un test de Jacquard dans le worktree atelier-medias (conteneur jacquard:local, réseau nas_bac pour joindre l atelier).
J=/volume1/docker/apps/jacquard
# Sous le verrou des charges lourdes (scripts/lourd.sh : une à la fois, plafonds, basse priorité).
L=$(dirname "$0")/../../scripts/lourd.sh; [ -f "$L" ] || L=$J/code/scripts/lourd.sh
[ -f "$L" ] || exec docker run --rm --user 1000:10 --network nas_bac -e HOME=/tmp -e ATELIER_JETON_FICHIER=/jeton/atelier-jeton.txt -v $J/comptes/.jacquard/atelier-jeton.txt:/jeton/atelier-jeton.txt:ro -v $J/etat/atelier-medias:/app -v $J/code/node_modules:/app/node_modules:ro -w /app --entrypoint node jacquard:local --no-warnings "$@"
exec sh "$L" docker --nom "test atelier-medias $*" -- --user 1000:10 --network nas_bac -e HOME=/tmp -e ATELIER_JETON_FICHIER=/jeton/atelier-jeton.txt -v $J/comptes/.jacquard/atelier-jeton.txt:/jeton/atelier-jeton.txt:ro -v $J/etat/atelier-medias:/app -v $J/code/node_modules:/app/node_modules:ro -w /app --entrypoint node jacquard:local --no-warnings "$@"
