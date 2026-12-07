#!/bin/bash
# Copie des ancres du journal infalsifiable hors des montages de Jacquard (à lancer sur le NAS : planificateur ou à la main).
#
#   deploy/nas/journal-ancre.sh [dossier_de_copie]
#
# - Lit ${DOSSIER_JACQUARD}/journal/ancres.jsonl (écrit par le service jacquard-journal : au démarrage, toutes les heures, à minuit).
# - Vérifie que le fichier n'a fait que croître : la copie précédente doit en être le début exact, octet pour octet.
#   Sinon (ancres réécrites ou raccourcies) : rien n'est remplacé, une alerte est écrite et le script sort en erreur (code 3).
# - Garde la copie courante (ancres.jsonl) et une copie datée par jour (ancres-AAAA-MM-JJ.jsonl).
# - Demande ensuite au service de recalculer toute la chaîne (GET /verifier) et note le résultat (code 4 si cassée).
#
# Le dossier de copie doit être HORS de ${DOSSIER_JACQUARD} et des dossiers montés dans Jacquard (Projets, Suivi, Travail, Brut…).
# Par défaut : /volume1/docker/apps/jacquard-journal-ancres. Planification conseillée : toutes les heures (Planificateur de
# tâches du NAS, utilisateur l’utilisateur), par exemple : bash /volume1/docker/apps/jacquard/code/deploy/nas/journal-ancre.sh
set -u
ICI="$(cd "$(dirname "$0")" && pwd)"
DOSSIER_JACQUARD="${DOSSIER_JACQUARD:-$(sed -n 's/^DOSSIER_JACQUARD=//p' "$ICI/.env" 2>/dev/null | tail -1)}"
DOSSIER_JACQUARD="${DOSSIER_JACQUARD:-/volume1/docker/apps/jacquard}"
SRC="$DOSSIER_JACQUARD/journal/ancres.jsonl"
DEST="${1:-/volume1/docker/apps/jacquard-journal-ancres}"
CONTENEUR="${JOURNAL_CONTENEUR:-jacquard-journal}"
maintenant() { date '+%Y-%m-%d %H:%M:%S'; }
note() { mkdir -p "$DEST" && printf '%s\t%s\n' "$(maintenant)" "$*" >> "$DEST/journal-ancre.log"; echo "$*"; }

case "$(realpath -m "$DEST")/" in "$(realpath -m "$DOSSIER_JACQUARD")/"*) echo "REFUS : la copie doit être hors de $DOSSIER_JACQUARD" >&2; exit 2;; esac
[ -r "$SRC" ] || { note "ERREUR : $SRC illisible ou absent"; exit 1; }
mkdir -p "$DEST" || exit 1

tmp="$(mktemp "$DEST/.ancres.XXXXXX")" || exit 1
trap 'rm -f "$tmp"' EXIT
cp "$SRC" "$tmp" || { note "ERREUR : copie impossible"; exit 1; }
nouveau=$(stat -c %s "$tmp")
if [ -f "$DEST/ancres.jsonl" ]; then
  ancien=$(stat -c %s "$DEST/ancres.jsonl")
  if [ "$nouveau" -lt "$ancien" ] || ! cmp -s -n "$ancien" "$DEST/ancres.jsonl" "$tmp"; then
    cp "$tmp" "$DEST/ALERTE-ancres-$(date +%Y%m%d-%H%M%S).jsonl"
    note "ALERTE : ancres.jsonl n'a pas seulement grandi (avant $ancien octets, maintenant $nouveau). Copie précédente conservée ; version suspecte gardée à part."
    exit 3
  fi
fi
mv -f "$tmp" "$DEST/ancres.jsonl"; trap - EXIT
cp -f "$DEST/ancres.jsonl" "$DEST/ancres-$(date +%Y-%m-%d).jsonl"
derniere="$(tail -n 1 "$DEST/ancres.jsonl")"

# Vérification complète par le service (le jeton reste dans le conteneur).
verif="$(docker exec "$CONTENEUR" node -e "fetch('http://127.0.0.1:7791/verifier',{headers:{'x-journal-jeton':require('fs').readFileSync('/run/secrets/journal_jeton','utf8').trim()}}).then(r=>r.text()).then(t=>{console.log(t);process.exit(JSON.parse(t).ok?0:4)},e=>{console.log(String(e));process.exit(1)})" 2>&1)"; rc=$?
if [ $rc -eq 0 ]; then note "OK : $nouveau octets d'ancres ; dernière : $derniere ; chaîne vérifiée"
elif [ $rc -eq 4 ]; then note "ALERTE : chaîne du journal cassée : $(echo "$verif" | cut -c1-600)"; exit 4
else note "ancres copiées ($nouveau octets) ; vérification impossible : $(echo "$verif" | cut -c1-200)"; fi
