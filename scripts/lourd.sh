#!/bin/sh
# Lanceur commun des CHARGES LOURDES de Jacquard sur le NAS : une seule à la fois.
# (Le 01/12 à 16h47, le NAS s'est figé : plusieurs suites de tests Chromium + déploiements + ~115 connexions SSH ensemble.)
#
#   sh scripts/lourd.sh [--nom <chantier>] -- <commande> [args…]
#       prend le verrou (attente jusqu'à LOURD_ATTENTE s), note qui le tient, puis lance la commande sous
#       nice -n 10 ionice -c3 (la commande remplace le lanceur : même PID, le verrou tombe quand elle finit).
#   sh scripts/lourd.sh docker [--nom <chantier>] -- <arguments de « docker run »…>
#       pareil pour un conteneur de test : docker run --rm + plafonds + --network none (sauf si --network est donné).
#   sh scripts/lourd.sh limites      affiche les plafonds, à glisser dans un « docker run » déjà sous verrou
#   sh scripts/lourd.sh qui          affiche le détenteur du verrou, ou « libre » (et efface alors une étiquette périmée)
#
# Réglages (variables d'environnement) :
#   LOURD_VERROU    fichier verrou (défaut : <jacquard>/etat/lourd.lock sur l'hôte, /app/data/lourd.lock dans un conteneur
#                   qui monte etat/ : c'est le même fichier, donc le même verrou)
#   LOURD_ATTENTE   attente maximale en secondes (1800)
#   LOURD_MEMOIRE   --memory (3g)   LOURD_SWAP --memory-swap (= LOURD_MEMOIRE : pas de swap en plus)
#   LOURD_CPUS      --cpus (2)      LOURD_PIDS --pids-limit (512)      LOURD_NICE (10)
#   LOURD_VERROU_TENU=1  le verrou est déjà tenu par l'appelant (posé automatiquement pour les commandes lancées) :
#                   pas de second verrou, donc pas d'attente sur soi-même.
# Codes de sortie : celui de la commande ; 75 si abandon (verrou toujours pris après l'attente) ; 64 si mauvais usage.
set -u

ATTENTE=${LOURD_ATTENTE:-1800}
MEM=${LOURD_MEMOIRE:-3g}
SWAP=${LOURD_SWAP:-$MEM}
CPUS=${LOURD_CPUS:-2}
PIDS=${LOURD_PIDS:-512}
if [ -z "${LOURD_VERROU:-}" ]; then
  for d in "${DOSSIER_JACQUARD:-/volume1/docker/apps/jacquard}/etat" /app/data; do
    if [ -d "$d" ] && [ -w "$d" ]; then LOURD_VERROU=$d/lourd.lock; break; fi
  done
  : "${LOURD_VERROU:=${TMPDIR:-/tmp}/jacquard-lourd.lock}"
fi
QUI=$LOURD_VERROU.qui

usage() { sed -n '4,13p' "$0" >&2; exit 64; }
detenteur() { cat "$QUI" 2>/dev/null || echo "détenteur inconnu"; }
limites() { printf -- '--memory %s --memory-swap %s --cpus %s --pids-limit %s' "$MEM" "$SWAP" "$CPUS" "$PIDS"; }

prendre() {
  if [ "${LOURD_VERROU_TENU:-}" = 1 ]; then return 0; fi
  if ! command -v flock >/dev/null 2>&1; then echo "lourd.sh : flock absent : « $1 » lancé SANS verrou" >&2; return 0; fi
  [ -e "$LOURD_VERROU" ] || { : > "$LOURD_VERROU" && chmod 666 "$LOURD_VERROU"; } 2>/dev/null
  if ! exec 7>>"$LOURD_VERROU"; then echo "lourd.sh : verrou $LOURD_VERROU inaccessible : « $1 » non lancé" >&2; exit 75; fi
  if ! flock -n 7; then
    echo "lourd.sh : une charge lourde tourne déjà ($(detenteur)) ; « $1 » attend son tour (au plus $ATTENTE s)…" >&2
    if ! flock -w "$ATTENTE" 7; then
      echo "lourd.sh : ABANDON de « $1 » : le NAS est encore occupé après $ATTENTE s ($(detenteur)). Rien n'a été lancé ; relancer plus tard." >&2
      exit 75
    fi
  fi
  printf 'chantier « %s », depuis %s, PID %s sur %s\n' "$1" "$(date '+%F %T')" "$$" "$(hostname 2>/dev/null || echo '?')" > "$QUI" 2>/dev/null
  chmod 666 "$QUI" 2>/dev/null
  LOURD_VERROU_TENU=1; export LOURD_VERROU_TENU
}

# Lance « $@ » en basse priorité processeur et disque ; exec : même PID (le verrou et un éventuel kill visent la commande).
# 06/12 : pas de trap EXIT ici. Un trap obligerait à garder le lanceur en vie, et un SIGKILL du Pilote ou de la promotion
# (délai dépassé) ne tuerait plus que le lanceur, pas la suite de tests. L'étiquette lourd.lock.qui peut donc survivre à la
# commande : « qui » l'efface dès qu'il trouve le verrou libre, et prendre() la réécrit à chaque prise.
lancer() {
  nom=$1; shift
  [ $# -gt 0 ] || usage
  prendre "$nom"
  if command -v ionice >/dev/null 2>&1 && ionice -c3 true 2>/dev/null; then set -- ionice -c3 "$@"; fi
  if command -v nice >/dev/null 2>&1; then set -- nice -n "${LOURD_NICE:-10}" "$@"; fi
  echo "lourd.sh : lancement de « $nom »" >&2
  exec "$@"
}

MODE=commande
case "${1:-}" in
  limites) limites; echo; exit 0 ;;
  qui) if [ ! -e "$LOURD_VERROU" ]; then echo libre
       # Verrou pris ici un instant : personne ne le tient, l'étiquette restante est périmée (effacée avant de le rendre).
       elif command -v flock >/dev/null 2>&1 && exec 7>>"$LOURD_VERROU" && flock -n 7; then rm -f "$QUI" 2>/dev/null; echo libre; else detenteur; fi
       exit 0 ;;
  docker) MODE=docker; shift ;;
  ""|-h|--help|aide) usage ;;
esac
NOM=${LOURD_NOM:-}
while [ $# -gt 0 ]; do
  case "$1" in
    --nom) [ $# -ge 2 ] || usage; NOM=$2; shift 2 ;;
    --) shift; break ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || usage

if [ "$MODE" = docker ]; then
  : "${NOM:=docker run}"
  RESEAU="--network none"
  for a in "$@"; do case "$a" in --network|--network=*|--net|--net=*) RESEAU="" ;; esac; done
  # Plafonds AVANT les arguments de l'appelant : un même drapeau donné ensuite l'emporte (sauf --memory : régler LOURD_MEMOIRE).
  # shellcheck disable=SC2046
  lancer "$NOM" docker run --rm $(limites) $RESEAU "$@"
else
  : "${NOM:=$(basename "$1")}"
  lancer "$NOM" "$@"
fi
