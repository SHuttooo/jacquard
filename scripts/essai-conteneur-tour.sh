#!/bin/sh
# Recette NAS, sans compte, sans modèle. Arguments locaux : dossier server, profil seccomp du service.
set -eu
server=$(realpath "${1:?dossier server de la candidate}")
seccomp=$(realpath "${2:?profil seccomp}")
sonde=$(realpath "$(dirname "$0")/essai-conteneur-tour.mjs")
test -f "$server/providers/codex-cli.mjs" && test -s "$seccomp"
image=$(docker image inspect jacquard:local --format '{{.Id}}')
id=$(cat /proc/sys/kernel/random/uuid)
a=jacquard-essai-a-$id
b=jacquard-essai-b-$id
fin() { docker rm -f "$a" "$b" >/dev/null 2>&1 || :; }
trap fin EXIT
trap 'exit 1' INT TERM
lancer() {
  docker run -d --name "$1" --init --read-only --network none --user 1000:10 --cap-drop ALL \
    --pids-limit 512 --memory 512m --ipc private --cgroupns private \
    --security-opt no-new-privileges --security-opt "seccomp=$seccomp" --security-opt apparmor=unconfined \
    --tmpfs /tmp:rw,nosuid,nodev,size=96m,mode=1777 \
    -v "$server:/essai/server:ro" -v "$sonde:/essai/scripts/essai-conteneur-tour.mjs:ro" \
    -e JACQUARD_ESSAI_TOUR=1 --entrypoint node "$image" /essai/scripts/essai-conteneur-tour.mjs "$2" "$3" >/dev/null
}
pret() {
  n=0
  until docker logs "$1" 2>&1 | grep -qx PRET; do
    n=$((n+1))
    if [ "$n" -gt 30 ] || [ "$(docker inspect -f '{{.State.Running}}' "$1")" != true ]; then docker logs "$1"; return 1; fi
    sleep 1
  done
}
echo "image=$image"
lancer "$a" read-only attendre
pret "$a"
lancer "$b" workspace-write court
pret "$b"
test "$(docker wait "$b")" = 0
docker logs "$b"
nsb=$(docker logs "$b" | sed -n 's/^Espace du conteneur \([^ ]*\).*/\1/p')
nsa=$(docker logs "$a" | sed -n 's/^Espace du conteneur \([^ ]*\).*/\1/p')
test -n "$nsa" && test -n "$nsb" && test "$nsa" != "$nsb"
echo "Deux espaces PID distincts : $nsa $nsb. Écriture terminée, lecture toujours active."
# PID hôte et date de naissance empêchent de confondre un PID recyclé après l'arrêt.
pid=$(docker top "$a" -eo pid,comm,args | awk '$2=="sleep" && $NF=="280" {print $1; exit}')
test -n "$pid"
debut=$(awk '{print $22}' "/proc/$pid/stat")
docker stop -t 3 "$a" >/dev/null
test "$(docker inspect -f '{{.State.Running}}' "$a")" = false
test ! -e "/proc/$pid/stat" || test "$(awk '{print $22}' "/proc/$pid/stat")" != "$debut"
echo "Arrêt du tour confirmé, descendant de session séparée terminé (PID $pid)."
docker rm "$a" "$b" >/dev/null
test -z "$(docker ps -aq --filter "name=$id")"
echo 'Deux conteneurs supprimés.'
