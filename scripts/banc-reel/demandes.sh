#!/bin/sh
# Banc À LA DEMANDE du Pilote Évolution (server/pilote-evolution.mjs, étape 4 de docs/transition-jacquard-evolution.md).
# À lancer SUR L'HÔTE NAS par le planificateur (conteneur backup-scheduler), par exemple toutes les 15 minutes :
#   */15 * * * * sh /volume1/docker/apps/jacquard/code/scripts/banc-reel/demandes.sh >/dev/null 2>&1
# Lit etat/banc-nuit/demandes/lot-<n>.json (déposé par le serveur quand un chantier touche l'interface), joue les scénarios
# demandés avec lancer.sh (même isolement que la nuit : réseau interne, copie de la base, faux Google) sur une copie du
# commit du chantier, puis écrit lot-<n>.resultat.json (rapport + dossier des captures). Une demande à la fois, jamais
# pendant un autre banc (charge du NAS : un seul banc à la fois). « demandes: false » dans config/banc-reel.yaml l'arrête.
set -u
J=/volume1/docker/apps/jacquard
BN=$J/etat/banc-nuit
D=$BN/demandes
CONF=$J/code/config/banc-reel.yaml
grep -Eq '^demandes:[[:space:]]*false' "$CONF" 2>/dev/null && exit 0
[ -d $D ] || exit 0
docker ps --format '{{.Names}}' | grep -q '^banc-jacquard$' && exit 0
# Un seul banc à la fois (verrou, en plus du conteneur banc-jacquard) ; plus d'attente d'une heure entre deux demandes (08/12 soir :
# les lots attendaient leur banc jusqu'à une heure). Après un quota de modèle épuisé pendant un banc, pause jusqu'à .quota.
mkdir $D/.verrou 2>/dev/null || { [ $(( $(date +%s) - $(stat -c %Y $D/.verrou 2>/dev/null || echo 0) )) -gt 7200 ] && rmdir $D/.verrou 2>/dev/null; exit 0; }
trap 'rmdir $D/.verrou 2>/dev/null' EXIT
[ -f $D/.quota ] && [ $(date +%s) -lt $(cat $D/.quota 2>/dev/null || echo 0) ] && exit 0
G="docker run --rm --user 1000:10 -e HOME=/tmp -e GIT_AUTHOR_NAME=Jacquard -e GIT_AUTHOR_EMAIL=jacquard@localhost -e GIT_COMMITTER_NAME=Jacquard -e GIT_COMMITTER_EMAIL=jacquard@localhost -v $J/code:/app -v $J/etat:/app/data --entrypoint git jacquard:local"
for f in $(ls -1 $D/lot-*.json 2>/dev/null | grep -v '\.resultat\.json$' | sort); do
  n=$(basename $f .json)
  [ -f $D/$n.resultat.json ] && continue
  [ -f $D/$n.en-cours ] && continue
  COMMIT=$(sed -n 's/.*"commit": *"\([0-9a-f]\{40\}\)".*/\1/p' $f | head -1)
  SCEN=$(sed -n 's/.*"scenarios_csv": *"\([a-z,]*\)".*/\1/p' $f | head -1)
  if [ -z "$COMMIT" ]; then echo '{"ok":false,"erreur":"demande illisible (commit)"}' > $D/$n.resultat.json; continue; fi
  date +%s > $D/.dernier; touch $D/$n.en-cours
  WT=/app/data/banc-demande-$n
  $G -C /app worktree remove --force $WT >/dev/null 2>&1
  if ! $G -C /app worktree add --detach $WT $COMMIT > $D/$n.log 2>&1; then echo '{"ok":false,"erreur":"commit introuvable"}' > $D/$n.resultat.json; rm -f $D/$n.en-cours; continue; fi
  AVANT=$(ls -1d $BN/run-* 2>/dev/null | sort | tail -1)
  sh $J/code/scripts/banc-reel/lancer.sh $J/etat/banc-demande-$n "${SCEN:-bonjour,pages}" >> $D/$n.log 2>&1
  RUN=$(ls -1d $BN/run-* 2>/dev/null | sort | tail -1)
  if [ -n "$RUN" ] && [ "$RUN" != "$AVANT" ] && [ -f $RUN/sortie/rapport.json ]; then
    docker run --rm --user 1000:10 --network none -v $BN:/bn --entrypoint node jacquard:local -e "
const fs=require('fs');const r=JSON.parse(fs.readFileSync('/bn/$(basename $RUN)/sortie/rapport.json','utf8'));
const ok=(r.scenarios||[]).every(s=>s.ok!==false);
const quota=/hit your .{0,20}limit|usage limit|limite d.usage|Quota .{0,40}épuisé/i.test(JSON.stringify(r));
if(!ok&&quota){fs.writeFileSync('/bn/demandes/$n.quota',JSON.stringify({dossier:'$RUN/sortie',le:new Date().toISOString()}));process.exit(0);}
fs.writeFileSync('/bn/demandes/$n.resultat.json',JSON.stringify({ok,dossier:'$RUN/sortie',rapport:r,fin:new Date().toISOString()},null,1));" >> $D/$n.log 2>&1
    # Quota du modèle épuisé pendant le banc : ce n'est pas un verdict sur le lot. Pas de résultat (la demande reste en
    # attente, le Pilote attend jusqu'à banc_attente_h), nouvel essai dans 30 min au plus tôt.
    if [ -f $D/$n.quota ]; then echo "quota du modèle épuisé pendant le banc : demande gardée, nouvel essai après $(date -d @$(( $(date +%s) + 1800 )) +%H:%M)" >> $D/$n.log; echo $(( $(date +%s) + 1800 )) > $D/.quota; rm -f $D/$n.quota; fi
  else
    echo "{\"ok\":false,\"erreur\":\"le banc n'a pas produit de rapport (voir $n.log)\"}" > $D/$n.resultat.json
  fi
  $G -C /app worktree remove --force $WT >> $D/$n.log 2>&1
  rm -f $D/$n.en-cours; chown -R 1000:10 $D 2>/dev/null
  break # une demande par passage
done
