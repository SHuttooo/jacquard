#!/bin/sh
# Crontab utilisateur : * * * * * /bin/sh /chemin/veille-superviseur.sh
exec >/dev/null 2>&1
umask 077
XDG_RUNTIME_DIR=/run/user/$(id -u)
export XDG_RUNTIME_DIR
unite=superviseur-codex.service
journal=${JACQUARD_JOURNAL_DIR:-/volume1/docker/apps/jacquard/journal}
# Le verrou disparaît aussi au redémarrage, même après une coupure brutale.
etat=${JACQUARD_VEILLE_DIR:-$XDG_RUNTIME_DIR}
maintenance=$etat/.veille-superviseur.maintenance
[ ! -f "$maintenance" ] || exit 0
verrou=$etat/.veille-superviseur.lock
if command -v flock >/dev/null 2>&1; then
    [ ! -d "$verrou" ] || exit 0
    exec 9>"$verrou.flock"
    flock -n 9 || exit 0
else
    # Sans flock, seul le propriétaire retire le répertoire, jamais en fonction de son âge.
    mkdir "$verrou" || exit 0
    trap 'rmdir "$verrou"' 0
    trap 'exit 0' HUP INT TERM
fi

ctl() {
    if command -v timeout >/dev/null 2>&1; then
        timeout -s KILL 10 systemctl --user "$@"
        return
    fi
    systemctl --user "$@" &
    pid=$!
    reste=10
    while kill -0 "$pid"; do
        if [ "$reste" -eq 0 ]; then
            kill -s KILL "$pid"
            wait "$pid"
            return 124
        fi
        sleep 1
        reste=$((reste - 1))
    done
    wait "$pid"
}

date_etat=$etat/.veille-superviseur.date
charge=$(ctl show -p LoadState --value "$unite") || exit 0
if [ "$charge" = loaded ]; then
    ctl is-active --quiet "$unite"
    case $? in
        0) rm -f "$date_etat"; exit 0 ;;
        1|3|4) ;; # inactif ou inconnu
        *) exit 0 ;; # état indéterminé, notamment après expiration
    esac
fi

maintenant=$(date +%s) || exit 0
delai=120
if [ -f "$date_etat" ]; then
    read -r dernier delai < "$date_etat"
    case "$dernier" in ''|*[!0-9]*) dernier=0 ;; esac
    case "$delai" in 120|240|480|960|1800) ;; *) delai=120 ;; esac
    if [ "$maintenant" -ge "$dernier" ] && [ "$((maintenant - dernier))" -lt "$delai" ]; then
        exit 0
    fi
    # Même un start réussi peut être suivi d'un arrêt immédiat.
    delai=$((delai * 2))
    if [ "$delai" -gt 1800 ]; then delai=1800; fi
fi

[ ! -f "$maintenance" ] || exit 0
mkdir -p "$journal" || exit 0
printf '%s %s\n' "$maintenant" "$delai" > "$date_etat" || exit 0
ctl daemon-reload
reload=$?
[ ! -f "$maintenance" ] || exit 0
ctl start "$unite"
start=$?
resultat=ok
if [ "$reload" -ne 0 ] || [ "$start" -ne 0 ]; then resultat=échec; fi
printf '%s %s %s (daemon-reload=%s start=%s)\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$unite" "$resultat" "$reload" "$start" >> "$journal/veille-superviseur.log"
