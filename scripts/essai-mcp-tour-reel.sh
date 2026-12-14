#!/bin/sh
set -eu
umask 077
T=$(realpath "${1:?racine recette}")
sha=${2:?SHA candidat coordonné}
case "$T" in /tmp/jacquard-mcp-recette.*) ;; *) exit 2;; esac
case "$sha" in *[!0-9a-f]*|'') exit 2;; esac
test "${#sha}" = 40
test "$(cat "$T/code/CANDIDATE_SHA")" = "$sha"
test -f "$T/compte-prive/auth.json"
test ! -e "$T/ticket.json.consomme"
chmod 700 "$T/compte-prive"
chmod 600 "$T/compte-prive/auth.json"
# Ce fichier est uniquement celui du checkout de recette copié, jamais le service.
cat > "$T/code/config/local.yaml" <<'YAML'
fournisseurs:
  codex:
    superviseur_tour:
      racine: /recette/ipc
      socket: /recette/ipc/superviseur.sock
      mode: app-server-plan
YAML
image=$(docker image inspect jacquard:local --format '{{.Id}}')
nom=jacquard-mcp-reel-$(cat /proc/sys/kernel/random/uuid)
fin(){ if test -n "${superviseur:-}";then kill "$superviseur" 2>/dev/null || :;fi;docker rm -f "$nom" >/dev/null 2>&1 || :;rm -rf "$T/compte-prive"; }
trap fin EXIT
trap 'exit 1' INT TERM HUP
node "$T/code/scripts/superviseur-tour-recette.mjs" "$T/ipc" "$image" "$T/code" /volume1/docker/apps/jacquard/code/node_modules "$T/seccomp.json" "$T/ticket.json" > "$T/superviseur-reel.log" 2>&1 &
superviseur=$!
n=0
until test -S "$T/ipc/superviseur.sock";do n=$((n+1));test "$n" -le 30;sleep 1;done
docker run -d --name "$nom" --init --read-only --network none --user 1000:10 --cap-drop ALL --pids-limit 256 --memory 768m --ipc private --cgroupns private --security-opt no-new-privileges --security-opt "seccomp=$T/seccomp.json" --security-opt apparmor=unconfined --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 --tmpfs /essai/data:rw,nosuid,nodev,size=64m,mode=1777 -v "$T/code:/essai:ro" -v /volume1/docker/apps/jacquard/code/node_modules:/essai/node_modules:ro -v "$T/ipc:/recette/ipc" -e JACQUARD_TEST_DIR=/tmp/instance -e JACQUARD_RECETTE_CONTENEUR=1 -e JACQUARD_RECETTE_REELLE=1 --entrypoint node "$image" --no-warnings /essai/scripts/recette-mcp-conteneur.mjs >/dev/null
n=0
until test -s "$T/ipc/fil-cible.json";do n=$((n+1));test "$n" -le 30;sleep 1;done
node - "$T" "$sha" <<'JS'
const fs=require('fs');const [t,sha]=process.argv.slice(2);const cible=JSON.parse(fs.readFileSync(t+'/ipc/fil-cible.json','utf8'));if(typeof cible.fil!=='string')throw Error('Fil absent');fs.writeFileSync(t+'/ticket.json',JSON.stringify({sha,fil:cible.fil,modele:'gpt-6.2-sol',effort:'low',maximum:1}),{flag:'wx',mode:0o600});fs.writeFileSync(t+'/ipc/go.json','{}',{flag:'wx',mode:0o600});
JS
code=$(docker wait "$nom")
docker logs "$nom"
cat "$T/superviseur-reel.log"
test "$code" = 0
test -f "$T/ticket.json.consomme"
