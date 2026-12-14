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
#   sh scripts/lourd.sh file         affiche la file d'attente, dans l'ordre (une ligne par charge qui attend)
#
# FILE D'ATTENTE (09/12, fiche 006b7053202e) : les charges qui attendent passent dans l'ORDRE D'ARRIVÉE (flock seul ne
# garantit aucun ordre : une charge pouvait attendre 30 min et abandonner pendant que d'autres passaient devant). Chaque
# charge qui attend dépose un ticket dans <verrou>.file/ et le garde verrouillé tant qu'elle vit ; seule la tête de file
# prend le verrou. Un ticket dont le processus est mort (SIGKILL, redémarrage) n'est plus verrouillé : il est retiré par
# les suivants. L'attente est longue par défaut (4 h) : une charge ne perd plus sa place au bout de 30 min.
#
# Réglages (variables d'environnement) :
#   LOURD_VERROU    fichier verrou (défaut : <jacquard>/etat/lourd.lock sur l'hôte, /app/data/lourd.lock dans un conteneur
#                   qui monte etat/ : c'est le même fichier, donc le même verrou)
#   LOURD_ATTENTE   attente maximale dans la file, en secondes (14400 = 4 h ; au-delà : abandon, message clair, code 75)
#   LOURD_MEMOIRE   --memory (3g)   LOURD_SWAP --memory-swap (= LOURD_MEMOIRE : pas de swap en plus)
#   LOURD_CPUS      --cpus (2)      LOURD_PIDS --pids-limit (512)      LOURD_NICE (10)
#   LOURD_VERROU_TENU=1  le verrou est déjà tenu par l'appelant (posé automatiquement pour les commandes lancées) :
#                   pas de second verrou, donc pas d'attente sur soi-même.
# Codes de sortie : celui de la commande ; 75 si abandon (verrou toujours pris après l'attente) ; 64 si mauvais usage.
set -u

ATTENTE=${LOURD_ATTENTE:-14400}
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
FILE_D=$LOURD_VERROU.file

usage() { sed -n '4,14p' "$0" >&2; exit 64; }
detenteur() { cat "$QUI" 2>/dev/null || echo "détenteur inconnu"; }
limites() { printf -- '--memory %s --memory-swap %s --cpus %s --pids-limit %s' "$MEM" "$SWAP" "$CPUS" "$PIDS"; }

# Tickets de la file, du plus ancien au plus récent (nom : <secondes>-<pid sur 10 chiffres>-<hôte>).
tickets() { ls -1 "$FILE_D" 2>/dev/null | LC_ALL=C sort; }
# Un ticket est vivant tant que son processus le tient verrouillé ; sinon (mort) il est retiré.
vivant() { if flock -n "$1" true 2>/dev/null; then rm -f "$1" 2>/dev/null; return 1; fi; return 0; }

prendre() {
  if [ "${LOURD_VERROU_TENU:-}" = 1 ]; then return 0; fi
  if ! command -v flock >/dev/null 2>&1; then echo "lourd.sh : flock absent : « $1 » lancé SANS verrou" >&2; return 0; fi
  [ -e "$LOURD_VERROU" ] || { : > "$LOURD_VERROU" && chmod 666 "$LOURD_VERROU"; } 2>/dev/null
  if ! exec 7>>"$LOURD_VERROU"; then echo "lourd.sh : verrou $LOURD_VERROU inaccessible : « $1 » non lancé" >&2; exit 75; fi
  [ -d "$FILE_D" ] || { mkdir -p "$FILE_D" && chmod 777 "$FILE_D"; } 2>/dev/null
  if [ ! -d "$FILE_D" ] || [ ! -w "$FILE_D" ]; then
    # Repli (dossier de file impossible) : l'ancien verrou seul, sans ordre garanti.
    if ! flock -n 7; then
      echo "lourd.sh : une charge lourde tourne déjà ($(detenteur)) ; « $1 » attend son tour (au plus $ATTENTE s, file indisponible)…" >&2
      if ! flock -w "$ATTENTE" 7; then
        echo "lourd.sh : ABANDON de « $1 » : le NAS est encore occupé après $ATTENTE s ($(detenteur)). Rien n'a été lancé ; relancer plus tard." >&2
        exit 75
      fi
    fi
  else
    # Ticket créé sous un nom caché, verrouillé, PUIS renommé : jamais visible sans être tenu (sinon pris pour mort).
    tmp="$FILE_D/.nouveau-$$"
    ticket="$FILE_D/$(date +%s)-$(printf '%010d' "$$")-$(hostname 2>/dev/null | tr -cd 'A-Za-z0-9.-' || echo hote)"
    printf '%s (depuis %s)\n' "$1" "$(date '+%F %T')" > "$tmp" 2>/dev/null && chmod 666 "$tmp" 2>/dev/null
    exec 8>>"$tmp" && flock -n 8 && mv -f "$tmp" "$ticket"
    if [ ! -e "$ticket" ]; then  # ticket impossible : l'ancien verrou seul plutôt que d'attendre une tête de file absente
      rm -f "$tmp" 2>/dev/null
      echo "lourd.sh : ticket de file impossible dans $FILE_D : attente sans ordre garanti" >&2
    fi
    debut=$(date +%s); annonce=0; tenu=0
    while [ -e "$ticket" ]; do
      tete=""; pos=0
      for n in $(tickets); do
        t="$FILE_D/$n"
        if [ "$t" = "$ticket" ]; then tete=${tete:-$t}; break; fi
        if vivant "$t"; then tete=${tete:-$t}; pos=$((pos + 1)); fi
      done
      # Tête de file : attente du verrou par tranches de 5 s au plus, jamais au-delà de l'attente restante.
      reste=$(( ATTENTE - ($(date +%s) - debut) )); [ "$reste" -gt 5 ] && reste=5; [ "$reste" -lt 1 ] && reste=1
      if [ "$tete" = "$ticket" ] && flock -w "$reste" 7; then tenu=1; break; fi
      [ "$tete" = "$ticket" ] || sleep 2
      if [ "$annonce" = 0 ]; then
        echo "lourd.sh : une charge lourde tourne déjà ($(detenteur)) ; « $1 » attend son tour dans la file ($pos devant, au plus $ATTENTE s)…" >&2
        annonce=1
      fi
      if [ $(( $(date +%s) - debut )) -ge "$ATTENTE" ]; then
        rm -f "$ticket" 2>/dev/null
        echo "lourd.sh : ABANDON de « $1 » : toujours dans la file après $ATTENTE s ($(detenteur) ; $pos devant). Rien n'a été lancé ; relancer plus tard (LOURD_ATTENTE pour attendre plus)." >&2
        exit 75
      fi
    done
    rm -f "$ticket" 2>/dev/null; exec 8>&-
    # Ticket disparu (effacé à la main) ou impossible : le verrou reste la vraie barrière, jamais de lancement sans lui.
    if [ "$tenu" = 0 ] && ! flock -w "$ATTENTE" 7; then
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
  chemin-verrou) printf '%s\n' "$LOURD_VERROU"; exit 0 ;;
  limites) limites; echo; exit 0 ;;
  qui) if [ ! -e "$LOURD_VERROU" ]; then echo libre
       # Verrou pris ici un instant : personne ne le tient, l'étiquette restante est périmée (effacée avant de le rendre).
       elif command -v flock >/dev/null 2>&1 && exec 7>>"$LOURD_VERROU" && flock -n 7; then rm -f "$QUI" 2>/dev/null; echo libre; else detenteur; fi
       exit 0 ;;
  file) command -v flock >/dev/null 2>&1 || { echo "flock absent"; exit 0; }
        for n in $(tickets); do t="$FILE_D/$n"; if vivant "$t"; then cat "$t" 2>/dev/null || echo "$n"; fi; done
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
