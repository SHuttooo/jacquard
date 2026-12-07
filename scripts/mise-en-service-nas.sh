#!/bin/sh
# Mise en service de next sur le NAS, procédure du coordinateur Claude Code (reprise de deploie-la.sh, 03/12/2026),
# pour qu'Évolution et le secours extérieur suivent EXACTEMENT la même. À lancer SUR L'HÔTE du NAS (docker), jamais
# depuis le conteneur, et seulement sur l'accord écrit de l’utilisateur (« ok next », ou phrase noyau si le noyau change).
#
#   sh scripts/mise-en-service-nas.sh --next <commit attendu> --master <commit attendu> [--port 7794] [--sec]
#
# Étapes (arrêt au premier problème, rien n'est déployé avant l'étape 3) :
#   0. état : next, master et HEAD du dépôt sont ceux annoncés (sinon quelqu'un d'autre a bougé : on s'arrête) ;
#      le commit de retour arrière est affiché AVANT tout.
#   1. essai de démarrage de next (/app/data/jacquard-next) sur une COPIE de la base (scripts/essai-demarrage.mjs,
#      VACUUM INTO, port d'essai), sous scripts/lourd.sh (une charge lourde à la fois) ;
#   2. calme : maj.sh attend lui-même qu'aucun tour ne tourne (attendre_calme) ;
#   3. déploiement par une COPIE de maj.sh (mktemp ; le fichier change pendant le déploiement) du SHA de next ESSAYÉ
#      (next et HEAD recontrôlés juste avant), sortie dans un fichier et code de retour vérifié ;
#   4. commit en service = SHA déployé, conteneur redémarré si annoncé, santé jusqu'à 4 min ; sinon maj.sh revenir
#      automatiquement, commit en service revérifié (= ancien master), puis code 1 (2 si le retour n'a pas pris).
# --sec : s'arrête après l'étape 1 (essai seul, rien n'est déployé).
set -u
J=${JACQUARD_HOTE:-/volume1/docker/apps/jacquard}
NEXT_ATTENDU=''; MASTER_ATTENDU=''; PORT=7794; SEC=0
while [ $# -gt 0 ]; do
  case "$1" in
    --next) NEXT_ATTENDU=$2; shift 2;;
    --master) MASTER_ATTENDU=$2; shift 2;;
    --port) PORT=$2; shift 2;;
    --sec) SEC=1; shift;;
    *) echo "argument inconnu : $1"; exit 2;;
  esac
done
[ -n "$NEXT_ATTENDU" ] && [ -n "$MASTER_ATTENDU" ] || { echo "usage : $0 --next <commit> --master <commit> [--port 7794] [--sec]"; exit 2; }
echo "début : $(date '+%F %T')"

# Réglables pour le test (scripts/test-mise-en-service-nas.mjs) : pause entre deux contrôles de santé, nombre d'essais.
PAUSE=${MES_PAUSE:-10}; ESSAIS=${MES_ESSAIS:-24}; PAUSE_RETOUR=${MES_PAUSE_RETOUR:-40}
MAJ=''
fin() { [ -n "$MAJ" ] && rm -f "$MAJ" "$MAJ.log"; }
trap fin EXIT

# 0. état du dépôt (git du conteneur, sans réseau). SHA COMPLETS : c'est CE commit de next qui sera essayé puis déployé.
G="docker run --rm --user 1000:10 -e HOME=/tmp -v $J/code:/app -v $J/etat:/app/data --network none --entrypoint git jacquard:local"
N=$($G -C /app rev-parse next </dev/null); M=$($G -C /app rev-parse master </dev/null); H=$($G -C /app rev-parse HEAD </dev/null)
[ -n "$N" ] && [ -n "$M" ] && [ -n "$H" ] || { echo "ARRÊT : état du dépôt illisible (next=$N master=$M HEAD=$H)"; exit 1; }
echo "next=$N master=$M HEAD=$H lourd=$(sh $J/code/scripts/lourd.sh qui </dev/null)"
case "$N" in "$NEXT_ATTENDU"*) ;; *) echo "ARRÊT : next est à $N, attendu $NEXT_ATTENDU"; exit 1;; esac
case "$M" in "$MASTER_ATTENDU"*) ;; *) echo "ARRÊT : master est à $M, attendu $MASTER_ATTENDU"; exit 1;; esac
[ "$H" = "$M" ] || { echo "ARRÊT : HEAD ($H) différent de master ($M)"; exit 1; }
echo "RETOUR ARRIÈRE : commit $M (sh $J/code/deploy/nas/maj.sh revenir)"

# Commit en service (git du conteneur jacquard) et heure de démarrage du conteneur.
en_service() { docker exec jacquard git -C /app rev-parse HEAD </dev/null 2>/dev/null; }
demarre_le() { docker inspect -f '{{.State.StartedAt}}' jacquard </dev/null 2>/dev/null; }
sante_ok() { S=$(docker exec jacquard node -e "fetch('http://127.0.0.1:7777/api/sante').then(r=>r.text()).then(t=>console.log(t.slice(0,300))).catch(()=>{})" </dev/null 2>/dev/null); case "$S" in *'"ok":true'*) return 0;; esac; return 1; }

# 1. essai de démarrage de next sur une copie de la base. Le dossier DOIT exister (sinon arrêt, jamais l'essai dans le
#    dossier courant = code en service) et son HEAD DOIT être le commit contrôlé ci-dessus.
docker exec jacquard sh -c "cd /app/data/jacquard-next || exit 3; [ \"\$(git rev-parse HEAD)\" = '$N' ] || { echo \"jacquard-next est à \$(git rev-parse HEAD), attendu $N\"; exit 4; }; [ -e node_modules ] || ln -s /app/node_modules node_modules || exit 5; sh /app/scripts/lourd.sh --nom 'essai de démarrage avant mise en service' -- node --no-warnings scripts/essai-demarrage.mjs --port $PORT --base /app/data/jacquard.db --delai 120" </dev/null
RC=$?
[ $RC = 0 ] || { echo "ARRÊT : essai de démarrage KO (code $RC : 3 = pas de dossier jacquard-next, 4 = mauvais commit), rien déployé"; exit 1; }
[ $SEC = 1 ] && { echo "FIN (--sec) : essai OK, rien déployé"; exit 0; }

# 2 et 3. déploiement (maj.sh attend le calme) par une copie de maj.sh (mktemp), du SHA ESSAYÉ (pas de la branche next,
#    qui a pu avancer pendant l'essai). next et master sont recontrôlés juste avant.
N2=$($G -C /app rev-parse next </dev/null); H2=$($G -C /app rev-parse HEAD </dev/null)
[ "$N2" = "$N" ] || { echo "ARRÊT : next a bougé pendant l'essai ($N → $N2) : rien déployé, relancer la procédure"; exit 1; }
[ "$H2" = "$M" ] || { echo "ARRÊT : le commit en service a bougé pendant l'essai ($M → $H2) : rien déployé"; exit 1; }
D0=$(demarre_le)
MAJ=$(mktemp /tmp/maj-mes.XXXXXX) || { echo "ARRÊT : mktemp impossible"; exit 1; }
cp "$J/code/deploy/nas/maj.sh" "$MAJ" || { echo "ARRÊT : copie de maj.sh impossible"; exit 1; }
( cd "$J/code/deploy/nas" && sh "$MAJ" deployer "$N" --oui ) </dev/null >"$MAJ.log" 2>&1
RC=$?
tail -20 "$MAJ.log"
echo "maj.sh deployer : code $RC"

# Retour arrière (depuis deploy/nas), puis contrôle que le commit en service est bien revenu à $M.
# Si le commit en service est encore l'ancien master et que la santé est bonne, rien n'a été déployé : on ne lance PAS
# maj.sh revenir (il reviendrait à la sauvegarde PRÉCÉDENTE, plus ancienne que master), code 1 (défaut 9, audit du 03/12).
revenir() {
  R0=$(en_service)
  if [ -n "$R0" ] && [ "$R0" = "$M" ] && sante_ok; then
    echo "RIEN DÉPLOYÉ : $1 ; en service = $M (ancien master), santé bonne : pas de retour arrière"
    exit 1
  fi
  echo "RETOUR ARRIÈRE : $1"
  ( cd "$J/code/deploy/nas" && sh "$MAJ" revenir ) </dev/null >"$MAJ.log" 2>&1; echo "maj.sh revenir : code $?"; tail -8 "$MAJ.log"
  sleep "$PAUSE_RETOUR"
  R=$(en_service)
  if [ "$R" = "$M" ]; then echo "retour arrière vérifié : en service = $M"; else echo "ALERTE : après retour arrière, en service = $R (attendu $M) : intervention de l’utilisateur nécessaire"; exit 2; fi
  sante_ok && echo "santé après retour : $S" || echo "ALERTE : santé KO après retour arrière : $S"
  exit 1
}

# Le commit en service doit être le SHA déployé (fusion rapide) ou le contenir (fusion), et plus l'ancien master.
deploye() {
  R=$(en_service)
  [ -n "$R" ] && [ "$R" != "$M" ] || return 1
  [ "$R" = "$N" ] || docker exec jacquard git -C /app merge-base --is-ancestor "$N" "$R" </dev/null 2>/dev/null
}
[ $RC = 0 ] || revenir "maj.sh deployer a échoué (code $RC)"
deploye || revenir "le commit en service ($(en_service)) n'est pas $N : rien n'a été déployé"
# Redémarrage annoncé par maj.sh : le conteneur doit avoir redémarré (sinon la santé serait celle de l'ancienne instance).
if grep -q 'jacquard redémarré' "$MAJ.log" 2>/dev/null || grep -q 'redemarrage' "$MAJ.log" 2>/dev/null; then
  [ "$(demarre_le)" != "$D0" ] || revenir "redémarrage attendu mais le conteneur jacquard n'a pas redémarré"
fi

# 4. santé de la NOUVELLE instance (commit vérifié avant et après) ; retour arrière si muette ou KO.
OK=0; S=''
i=0
while [ $i -lt "$ESSAIS" ]; do
  i=$((i + 1))
  sleep "$PAUSE"
  if sante_ok && deploye; then OK=1; break; fi
done
echo "santé : $S"
[ $OK = 1 ] || revenir "santé KO ou muette (ou commit en service différent de $N)"
echo "EN SERVICE : $(en_service) (next essayé : $N)"
docker ps --format '{{.Names}} {{.Status}}' </dev/null | grep -E '^jacquard '
docker exec jacquard sh -c "cd /app && git log --oneline -5 master && git rev-parse --short HEAD" </dev/null
docker logs --since 6m jacquard 2>&1 </dev/null | grep -i -E "erreur|error|interrompu|écoute|listening" | tail -15 | cut -c1-220
echo "FIN : $(date '+%F %T')"
