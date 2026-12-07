#!/bin/sh
# Essai RÉEL des capacités de Jacquard Évolution (scripts/essai-capacites-evolution.mjs), SUR L'HÔTE NAS :
#   sh scripts/banc-reel/essai-evolution.sh [code]     (code : dossier du code à essayer, défaut etat/evolution-autonome)
# Instance jetable du banc (lancer.sh, BANC_ROBOT=0) : copie de la base, réseau interne + proxy des API de modèles, copies des
# dossiers ; son /app devient un dépôt git JETABLE (master, next, chantiers) pour que les chantiers de jacquard-next existent.
# Un vrai agent (Claude Sonnet) fait 8 étapes ; résultat dans <run>/sortie/essai-capacites.{json,md}. Rien ne touche la
# production ; tout est arrêté à la fin (copies personnelles effacées, code et sortie gardés pour relecture).
set -u
# Une seule charge lourde à la fois sur le NAS : tout l'essai sous le verrou de scripts/lourd.sh (lancer.sh n'en reprend pas).
if [ "${LOURD_VERROU_TENU:-}" != 1 ] && [ -f "$(dirname "$0")/../lourd.sh" ]; then
  exec sh "$(dirname "$0")/../lourd.sh" --nom "essai Évolution" -- sh "$0" "$@"
fi
J=/volume1/docker/apps/jacquard
BASE=$J/etat/banc-nuit
CODE=${1:-$J/etat/evolution-autonome}
IMG=jacquard:local
docker ps --format '{{.Names}}' | grep -q '^banc-jacquard$' && { echo "un banc tourne déjà"; exit 1; }
BANC_ROBOT=0 BANC_GARDER=1 sh $CODE/scripts/banc-reel/lancer.sh $CODE bonjour || exit 1
RUN=$(cat $BASE/en-cours)
echo "[essai] instance prête : $RUN"
docker run --rm --user 1000:10 -e HOME=/tmp -e GIT_AUTHOR_NAME=Jacquard -e GIT_AUTHOR_EMAIL=jacquard@localhost -e GIT_COMMITTER_NAME=Jacquard -e GIT_COMMITTER_EMAIL=jacquard@localhost \
  -v $RUN/code:/app --entrypoint sh $IMG -c 'cd /app && printf "data/\nnode_modules\nconfig/local.yaml*\n" > .gitignore && git init -q -b master && git add -A && git commit -qm "Copie du banc (essai des capacités)" && git branch next && { [ -d /app/data/jacquard-next ] && mv /app/data/jacquard-next /app/data/jacquard-next.avant; true; } && git worktree add -q /app/data/jacquard-next next && { [ -d /app/data/jacquard-next.avant ] && cp -an /app/data/jacquard-next.avant/. /app/data/jacquard-next/ && rm -rf /app/data/jacquard-next.avant; true; } && git log --oneline -1 && git -C /app/data/jacquard-next status --short | head -5'
docker run --rm --name banc-essai --user 1000:10 --network banc_interne --security-opt no-new-privileges:true --cap-drop ALL -e HOME=/tmp $(sh "$(dirname "$0")/../lourd.sh" limites 2>/dev/null) \
  -e BANC_URL=http://banc-jacquard:7799 -e BANC_SORTIE=/sortie -e ESSAI_CODE=/app -e ESSAI_SEL=${ESSAI_SEL:-claude:sonnet} -e ESSAI_DIAG="${ESSAI_DIAG:-}" \
  -v $RUN/code:/app:ro -v $RUN/sortie:/sortie --entrypoint node $IMG /app/scripts/essai-capacites-evolution.mjs
RC=$?
docker logs banc-jacquard > $RUN/sortie/serveur.log 2>&1
sh $CODE/scripts/banc-reel/lancer.sh arreter
rm -rf $RUN/mnt
chown -R 1000:10 $RUN 2>/dev/null
echo "[essai] fini (code $RC) : $RUN/sortie/essai-capacites.md"
exit $RC
