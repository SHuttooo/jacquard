#!/bin/sh
# Hôte NAS, recette éphémère. Aucun conteneur ne reçoit le socket Docker.
set -eu
umask 077
T=$(realpath "${1:?racine mktemp de recette}")
case "$T" in /tmp/jacquard-mcp-recette.*) ;; *) exit 2;; esac
mkdir -p "$T/code" "$T/ipc"
chmod 700 "$T/ipc"
tar -xf "$T/code.tar" -C "$T/code"
mkdir -p "$T/code/node_modules" "$T/code/data"
docker inspect jacquard --format '{{range .HostConfig.SecurityOpt}}{{println .}}{{end}}' | sed -n 's/^seccomp=//p' > "$T/seccomp.json"
test -s "$T/seccomp.json"
image=$(docker image inspect jacquard:local --format '{{.Id}}')
nom=jacquard-mcp-controle-$(cat /proc/sys/kernel/random/uuid)
fin() { if test -n "${superviseur:-}"; then kill "$superviseur" 2>/dev/null || :; fi; docker rm -f "$nom" >/dev/null 2>&1 || :; }
trap fin EXIT
trap 'exit 1' INT TERM HUP
node "$T/code/scripts/superviseur-tour-recette.mjs" "$T/ipc" "$image" "$T/code" /volume1/docker/apps/jacquard/code/node_modules "$T/seccomp.json" > "$T/superviseur.log" 2>&1 &
superviseur=$!
n=0
until test -S "$T/ipc/superviseur.sock"; do n=$((n+1));test "$n" -le 30;sleep 1;done
if ! docker run --rm --name "$nom" --init --read-only --network none --user 1000:10 --cap-drop ALL --pids-limit 256 --memory 768m --ipc private --cgroupns private --security-opt no-new-privileges --security-opt "seccomp=$T/seccomp.json" --security-opt apparmor=unconfined --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 --tmpfs /essai/data:rw,nosuid,nodev,size=64m,mode=1777 -v "$T/code:/essai:ro" -v /volume1/docker/apps/jacquard/code/node_modules:/essai/node_modules:ro -v "$T/ipc:/recette/ipc" -e JACQUARD_TEST_DIR=/tmp/instance -e JACQUARD_RECETTE_CONTENEUR=1 --entrypoint node "$image" --no-warnings /essai/scripts/recette-mcp-conteneur.mjs > "$T/controle.log" 2>&1; then cat "$T/controle.log"; exit 1; fi
cat "$T/controle.log"
cat "$T/superviseur.log"

n=0
until test -z "$(docker ps -aq --filter "label=jacquard.recette=$(basename "$T")")"; do n=$((n+1));test "$n" -le 10;sleep 1;done
echo NETTOYAGE_WORKERS_CONFIRME
