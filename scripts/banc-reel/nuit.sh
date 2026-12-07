#!/bin/sh
# Routine de nuit du banc réel (DÉSACTIVÉE par défaut). Lancée par le planificateur du NAS (conteneur backup-scheduler) :
#   30 2 * * * sh /volume1/docker/apps/jacquard/code/scripts/banc-reel/nuit.sh >/dev/null 2>&1
# Ne fait rien tant que config/banc-reel.yaml (du code en service) ne contient pas « actif: true ».
# Joue tous les scénarios sur une copie de la base et du code EN SERVICE, garde les 7 derniers passages.
J=/volume1/docker/apps/jacquard
CONF=$J/code/config/banc-reel.yaml
# ---------- EN PRIORITÉ : erreurs et refus évitables (server/feedback-erreurs.mjs, 30/11) ----------
# Tourne même quand les scénarios sont désactivés (aucun modèle, aucun réseau, quelques secondes) ; « feedback: false » dans
# banc-reel.yaml l'arrête. Rejoue les refus et cartes les plus fréquents dans le garde du code next (jacquard-next) ; si la
# cause est le garde (noyau), la proposition est commitée dans la branche nuit/feedback-<date> partie de next (rien déployé).
if ! grep -Eq '^feedback:[[:space:]]*false' "$CONF" 2>/dev/null; then
  BN=$J/etat/banc-nuit; D=$(date +%F); mkdir -p $BN; chown 1000:10 $BN 2>/dev/null
  G="docker run --rm --user 1000:10 -e HOME=/tmp -e GIT_AUTHOR_NAME=Jacquard -e GIT_AUTHOR_EMAIL=jacquard@localhost -e GIT_COMMITTER_NAME=Jacquard -e GIT_COMMITTER_EMAIL=jacquard@localhost -v $J/code:/app -v $J/etat:/app/data --entrypoint git jacquard:local"
  rm -f $BN/feedback-nuit-branche.txt
  if [ -d $J/etat/jacquard-next/scripts/banc-reel ] && [ -f $J/etat/jacquard-next/scripts/banc-reel/feedback-nuit.mjs ]; then
    timeout 600 docker run --rm --user 1000:10 --network none -e HOME=/tmp -v $J/etat/jacquard-next:/w:ro -v $J/code/node_modules:/w/node_modules:ro -v $BN:/bn \
      --entrypoint node jacquard:local /w/scripts/banc-reel/feedback-nuit.mjs /bn/feedback-erreurs.json /bn/feedback-nuit.json /bn/propositions-noyau-feedback-$D.md $D > $BN/feedback-nuit.log 2>&1
    if [ -s $BN/propositions-noyau-feedback-$D.md ]; then
      WT=/app/data/feedback-nuit-wt; $G -C /app worktree remove --force $WT >/dev/null 2>&1
      if $G -C /app worktree add -B nuit/feedback-$D $WT next >> $BN/feedback-nuit.log 2>&1; then
        cp $BN/propositions-noyau-feedback-$D.md $J/etat/feedback-nuit-wt/docs/ && chown 1000:10 $J/etat/feedback-nuit-wt/docs/propositions-noyau-feedback-$D.md
        $G -C $WT add docs/propositions-noyau-feedback-$D.md >> $BN/feedback-nuit.log 2>&1 && \
          $G -C $WT commit -q -m "Banc de nuit : propositions noyau pour les refus et cartes évitables du $D" >> $BN/feedback-nuit.log 2>&1 && echo "nuit/feedback-$D" > $BN/feedback-nuit-branche.txt
        $G -C /app worktree remove --force $WT >> $BN/feedback-nuit.log 2>&1
      fi
    fi
    chown 1000:10 $BN/feedback-* $BN/propositions-noyau-feedback-* 2>/dev/null
  fi
fi
grep -Eq '^actif:[[:space:]]*true' "$CONF" 2>/dev/null || exit 0
SCEN=$(sed -n 's/^scenarios:[[:space:]]*//p' "$CONF" | tr -d ' ')
QWEN=$(grep -Eq '^qwen:[[:space:]]*true' "$CONF" && echo 1 || echo 0)
# Un seul passage à la fois ; jamais pendant un autre banc.
docker ps --format '{{.Names}}' | grep -q '^banc-jacquard$' && exit 0
mkdir -p $J/etat/banc-nuit
BANC_QWEN=$QWEN sh $J/code/scripts/banc-reel/lancer.sh $J/code "${SCEN:-tous}" > $J/etat/banc-nuit/derniere-nuit.log 2>&1
chown -R 1000:10 $J/etat/banc-nuit 2>/dev/null
# Garder les 7 derniers passages.
ls -1d $J/etat/banc-nuit/run-* 2>/dev/null | sort | head -n -7 | while read d; do rm -rf "$d"; done
