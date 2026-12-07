#!/bin/sh
# Mises à jour de Jacquard côté HÔTE du NAS (pas de git sur l'hôte : tout passe par un conteneur jetable de l'image
# jacquard:local, où le code est inscriptible, y compris server/garde.mjs et config/protege.yaml qui sont en lecture
# seule dans le conteneur jacquard).
#
#   sh maj.sh etat                 ce qui est en service, retour arrière possible, noyau en attente
#   sh maj.sh installer-cle        une fois : demande la phrase de l’utilisateur, garde la clé du noyau hors du conteneur
#   sh maj.sh noyau                applique un changement du noyau validé par la phrase dans Réglages › Versions
#   sh maj.sh surveiller           à lancer chaque minute (planificateur) : noyau validé + filet de santé
#   sh maj.sh revenir [--base]     retour à la version d'avant le dernier déploiement
#   sh maj.sh deployer <ref> --oui déploiement manuel (secours, premier déploiement de cette porte)
#   sh maj.sh auto [--forcer]      à lancer chaque minute : redémarrage automatique HORS NOYAU (regroupé, au calme,
#                                  annoncé 2 min avant, base sauvegardée, santé contrôlée, retour arrière si échec) ;
#                                  --forcer (à la main) : tout de suite, sans regroupement ni annonce
#   sh maj.sh installer            une fois, par l’utilisateur en SSH : clé du noyau (sa phrase) + planification chaque
#                                  minute de « surveiller » et « auto » + redemarrage_auto: actif (sans rien dupliquer)
#
# Couper les redémarrages automatiques : redemarrage_auto: inactif dans config/local.yaml (journal : hote/auto.log).
#
# Redémarre le conteneur jacquard seulement si nécessaire (code de sortie 10 de scripts/maj.mjs), une seule fois.
set -u
J=${DOSSIER_JACQUARD:-/volume1/docker/apps/jacquard}
HOTE=$J/hote                     # hors des montages du conteneur jacquard : les agents ne peuvent ni lire ni écrire ici
CLE=$HOTE/cle-noyau
UGID=${UGID:-1000:10}
# Charges lourdes (reconstruction d'image, redémarrage automatique) : une à la fois sur le NAS, sous le verrou commun de
# scripts/lourd.sh (tests, bancs, explorateurs le prennent aussi). Sans lourd.sh (ancien code), lancement direct.
LOURD=$J/code/scripts/lourd.sh
lourd() { nom=$1; shift; if [ -f "$LOURD" ]; then sh "$LOURD" --nom "$nom" -- "$@"; else "$@"; fi; }
mkdir -p "$HOTE" && chmod 700 "$HOTE"

lancer() {
  docker run --rm -i --user "$UGID" --network none \
    -v "$J/code":/app -v "$J/etat":/app/data -v "$HOTE":/hote:ro \
    -w /app --entrypoint node jacquard:local --no-warnings scripts/maj.mjs "$@"
}
AUTO=$HOTE/auto                  # état des redémarrages automatiques (hôte seulement)
lancer_auto() {
  docker run --rm --user "$UGID" --network none \
    -v "$J/code":/app -v "$J/etat":/app/data -v "$AUTO":/hote-auto \
    -w /app --entrypoint node jacquard:local --no-warnings scripts/maj.mjs "$@"
}
journal_auto() { echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*" >> "$HOTE/auto.log"; }
# Santé : /api/sante/profonde répond 200 depuis l'intérieur du conteneur, dans le délai donné (secondes) : base, config,
# serveur MCP, file des tours, Pilote, chien de garde et un vrai mini-tour d'agent (01/12). Version sans cette route
# (404) : repli sur /api/sante. SANTE_PORT : pour les tests seulement.
sante_ok() {
  fin=$(( $(date +%s) + $1 ))
  while [ "$(date +%s)" -lt "$fin" ]; do
    if docker exec jacquard node -e "const b='http://127.0.0.1:${SANTE_PORT:-7777}/api/sante';fetch(b+'/profonde').then(r=>r.status===404?fetch(b):r).then(r=>process.exit(r.status===200?0:1),()=>process.exit(1))" >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  return 1
}
# Attendre qu'aucun tour ne tourne avant de redémarrer (02/12, audit « imprimante » : le déploiement du noyau de 17:00
# a coupé un tour de 13 min en plein travail). activite.json est écrit toutes les 30 s par Jacquard (server/redemarrage-auto.mjs) :
# « occupe » = travaux en cours. Au plus ATTENTE_CALME_S secondes (300 par défaut), puis on redémarre quand même, en le
# disant : les tours coupés sont repris au démarrage (server/runner.mjs, recupererTours). ATTENTE_CALME_S=0 : pas d'attente.
attendre_calme() {
  max=${ATTENTE_CALME_S:-300}; act=$J/etat/deploiements/activite.json; t0=$(date +%s)
  while [ $(( $(date +%s) - t0 )) -lt "$max" ]; do
    if [ -f "$act" ]; then
      age=$(( $(date +%s) - $(stat -c %Y "$act" 2>/dev/null || echo 0) ))
      n=$(sed -n 's/.*"occupe" *: *\([0-9][0-9]*\).*/\1/p' "$act" | head -1)
      if [ "$age" -le 180 ] && [ "${n:-x}" = 0 ]; then return 0; fi
      [ "$age" -le 180 ] && [ -n "$n" ] && echo "[$(date '+%F %T')] $n travail(s) en cours dans Jacquard : redémarrage retardé (au plus ${max} s)"
    else
      return 0 # pas d'information (ancien Jacquard) : comportement d'avant
    fi
    sleep 15
  done
  echo "[$(date '+%F %T')] ATTENTION : Jacquard encore occupé après ${max} s : redémarrage quand même (tours repris au démarrage)"
}
redemarrer_si() {
  if [ "$1" -eq 10 ]; then
    attendre_calme
    echo "[$(date '+%F %T')] redémarrage du conteneur jacquard"
    docker restart jacquard >/dev/null && echo "jacquard redémarré"
  fi
}
# Après « noyau » / « surveiller » : code 11 = noyau appliqué sur l'accord écrit de l’utilisateur et image à reconstruire
# (Dockerfile ou docker-compose.yml) ; les demandes sont sur la ligne « RECONSTRUIRE … » de la sortie ($2).
apres_noyau() {
  if [ "$1" -eq 11 ]; then
    IDS=$(sed -n 's/^RECONSTRUIRE //p' "$2" | tail -1)
    echo "[$(date '+%F %T')] reconstruction de l'image jacquard (accord écrit, demandes $IDS)"
    if (cd "$J/code/deploy/nas" && lourd "reconstruction de l'image jacquard" docker compose build jacquard && attendre_calme && docker compose up -d jacquard); then
      lancer reconstruit $IDS
      if sante_ok 240; then echo "jacquard reconstruit et sain"; else echo "ATTENTION : jacquard ne répond pas après la reconstruction"; fi
    else
      echo "ATTENTION : reconstruction de l'image échouée : redémarrage sur l'image actuelle"
      docker restart jacquard >/dev/null
    fi
  else
    redemarrer_si "$1"
  fi
}

case "${1:-etat}" in
  installer-cle)
    printf 'Phrase de l’utilisateur (rien ne s affiche) : '
    stty -echo 2>/dev/null; read -r PHRASE; stty echo 2>/dev/null; echo
    printf '%s' "$PHRASE" | lancer cle > "$CLE.tmp" && mv "$CLE.tmp" "$CLE" && chmod 600 "$CLE" && echo "Clé du noyau enregistrée dans $CLE"
    PHRASE=
    ;;
  noyau)
    SORTIE=$(mktemp); lancer noyau --cle /hote/cle-noyau > "$SORTIE" 2>&1; R=$?; cat "$SORTIE"
    apres_noyau "$R" "$SORTIE"; rm -f "$SORTIE"
    ;;
  surveiller)
    # Verrou : jamais deux surveillances en même temps.
    exec 9>"$HOTE/.surveiller.lock"; flock -n 9 || exit 0
    SANTE=""
    if [ -f "$J/etat/deploiements/en_essai.json" ]; then
      curl -fsS -m 5 http://127.0.0.1:7777/api/sante >/dev/null 2>&1 || SANTE="--sante-ko"
    fi
    if ls "$J"/etat/deploiements/demandes/*.json >/dev/null 2>&1 && grep -lE '"statut": "(signee|accord_fil)"' "$J"/etat/deploiements/demandes/*.json >/dev/null 2>&1 || [ -n "$SANTE" ]; then
      SORTIE=$(mktemp); lancer surveiller --cle /hote/cle-noyau $SANTE > "$SORTIE" 2>&1; R=$?; cat "$SORTIE" >> "$HOTE/surveiller.log"
      apres_noyau "$R" "$SORTIE" >> "$HOTE/surveiller.log" 2>&1; rm -f "$SORTIE"
    fi
    ;;
  auto)
    # Verrou : jamais deux passes en même temps (l'état côté hôte en garde aussi un : phase « redemarrage »).
    exec 8>"$HOTE/.auto.lock"; flock -n 8 || exit 0
    # Charge lourde en cours (tests, banc, reconstruction…) : ni annonce ni redémarrage maintenant ; on repasse dans une
    # minute. Le verrou commun reste tenu jusqu'à la fin de la passe (redémarrage et contrôle de santé compris).
    LV=${LOURD_VERROU:-$J/etat/lourd.lock}
    if [ "${LOURD_VERROU_TENU:-}" != 1 ] && [ -d "$J/etat" ]; then
      [ -e "$LV" ] || { : > "$LV" && chmod 666 "$LV"; } 2>/dev/null
      exec 6>>"$LV" && { flock -n 6 || exit 0; }
      LOURD_VERROU_TENU=1; export LOURD_VERROU_TENU
    fi
    mkdir -p "$AUTO"; chown "$UGID" "$AUTO" 2>/dev/null; chmod 700 "$AUTO"
    DEMARRE=$(docker inspect -f '{{.State.StartedAt}}' jacquard 2>/dev/null || echo "")
    shift
    lancer_auto auto-plan --demarre "$DEMARRE" "$@" >> "$HOTE/auto.log" 2>&1
    R=$?
    [ "$R" -eq 20 ] || exit 0
    TS=$(date -u +%Y%m%d-%H%M%SZ); T0=$(date +%s)
    printf 'chantier « redémarrage automatique (maj.sh auto) », depuis %s, PID %s sur %s\n' "$(date '+%F %T')" "$$" "$(hostname)" > "$LV.qui" 2>/dev/null
    SV=$(lancer_auto auto-sauvegarde "$TS" 2>>"$HOTE/auto.log" | tail -1)
    if [ -z "$SV" ]; then
      lancer_auto auto-fin --abandon --raison "sauvegarde de la base impossible" --ts "$TS" >> "$HOTE/auto.log" 2>&1
      exit 1
    fi
    journal_auto "sauvegarde $SV ; redémarrage du conteneur jacquard"
    docker restart jacquard >/dev/null 2>&1
    if sante_ok 240; then
      lancer_auto auto-fin --ok --ts "$TS" --sauvegarde "$SV" --duree $(( $(date +%s) - T0 )) >> "$HOTE/auto.log" 2>&1
      exit 0
    fi
    journal_auto "santé KO après 240 s : retour au commit d'avant + base sauvegardée"
    docker stop jacquard >/dev/null 2>&1
    lancer_auto auto-fin --echec --ts "$TS" --sauvegarde "$SV" >> "$HOTE/auto.log" 2>&1
    docker start jacquard >/dev/null 2>&1
    if sante_ok 240; then journal_auto "version d'avant revenue en service"; else journal_auto "ATTENTION : Jacquard ne répond toujours pas après le retour arrière"; fi
    exit 1
    ;;
  installer)
    # 1) clé du noyau (la phrase de l’utilisateur, tapée ici, jamais écrite ailleurs)
    if [ -s "$CLE" ]; then echo "Clé du noyau déjà en place ($CLE)"; else sh "$0" installer-cle || exit 1; fi
    # 2) planification chaque minute dans le planificateur (backup-scheduler), sans doublon
    CT=${CRONTAB_PLANIF:-/volume1/docker/scripts/crontab}
    MAJ="$J/code/deploy/nas/maj.sh"
    for c in surveiller auto; do
      grep -q "maj.sh $c" "$CT" 2>/dev/null || { echo "* * * * * sh $MAJ $c >/dev/null 2>&1" >> "$CT"; echo "Planifié chaque minute : maj.sh $c"; }
    done
    docker exec backup-scheduler install -o root -g root -m 600 "$CT" /etc/crontabs/root && echo "Planificateur rechargé"
    # 3) interrupteur
    LY="$J/code/config/local.yaml"
    if grep -q '^redemarrage_auto:' "$LY" 2>/dev/null; then echo "redemarrage_auto déjà présent dans local.yaml : $(grep '^redemarrage_auto:' "$LY")"
    else cp "$LY" "$LY.avant-auto-$(date +%Y%m%d)" 2>/dev/null; printf '\n# Redémarrages automatiques hors noyau (maj.sh auto) : actif | inactif\nredemarrage_auto: actif\n' >> "$LY"; echo "redemarrage_auto: actif ajouté à local.yaml"; fi
    mkdir -p "$AUTO" && chmod 700 "$AUTO"
    echo "Fini. Journal : $HOTE/auto.log ; Réglages › Versions montre le dernier redémarrage automatique."
    ;;
  revenir|deployer)
    lancer "$@"; redemarrer_si $?
    ;;
  etat|*)
    lancer etat
    ;;
esac
