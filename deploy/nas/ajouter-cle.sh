#!/bin/sh
set +x
set -eu
umask 077
case "${1-}" in
  paperless|immich|audiobookshelf|n8n|qbittorrent|radarr|sonarr|prowlarr|bazarr|jellyfin|jellyseerr) ;;
  *) echo "Usage : sh ajouter-cle.sh <service>" >&2; exit 2 ;;
esac
[ "$#" = 1 ] && [ -t 0 ] || { echo "Une session SSH interactive est nécessaire." >&2; exit 2; }
d=/volume1/docker/apps/jacquard/secrets-services
[ -d "$d" ] && [ ! -L "$d" ] || exit 1
ancien=$(stty -g)
trap 'stty "$ancien"; unset identifiant valeur' EXIT
trap 'exit 1' INT TERM HUP
stty -echo
identifiant=
if [ "$1" = qbittorrent ]; then
  printf 'Utilisateur (masqué) : ' >&2
  IFS= read -r identifiant
  [ -n "$identifiant" ] || exit 1
  printf '\nMot de passe (masqué) : ' >&2
else
  printf 'Clé (masquée) : ' >&2
fi
IFS= read -r valeur
printf '\n' >&2
stty "$ancien"
[ -n "$valeur" ] || exit 1
# Entrée standard uniquement. Ni variable Docker ni argument contenant la clé.
printf '%s\n%s\n' "$identifiant" "$valeur" |
docker run --rm -i --network none --log-driver none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user 1000:1000 \
  --mount "type=bind,src=$d,dst=/cles" --entrypoint node jacquard:local -e '
const fs = require("node:fs");
const f = "/cles/services-nas.json", service = process.argv[1];
let verrou;
try {
  process.umask(0o077);
  const [utilisateur, valeur, fin, extra] = fs.readFileSync(0, "utf8").split("\n");
  if (!valeur || fin !== "" || extra !== undefined || (service === "qbittorrent" && !utilisateur)) throw Error();
  verrou = fs.openSync(f + ".lock", "wx", 0o600);
  const st = fs.lstatSync(f, { throwIfNoEntry: false });
  if (st && (!st.isFile() || st.nlink !== 1)) throw Error();
  const avant = st ? fs.readFileSync(f, "utf8") : "{}";
  const contenu = JSON.parse(avant);
  if (!contenu || Array.isArray(contenu) || typeof contenu !== "object") throw Error();
  contenu[service] = service === "qbittorrent" ? { utilisateur, mot_de_passe: valeur } : { cle: valeur };
  const apres = JSON.stringify(contenu, null, 2) + "\n";
  if (st) {
    fs.chmodSync(f, 0o600);
    fs.writeFileSync(f + "." + new Date().toISOString().replace(/:/g, "-") + ".bak", avant, { flag: "wx", mode: 0o600, flush: true });
  }
  // Conserver le même inode pour le secret Compose monté comme fichier.
  const ecrire = texte => fs.writeFileSync(f, texte, { mode: 0o600, flush: true });
  try {
    ecrire(apres);
    if (fs.readFileSync(f, "utf8") !== apres) throw Error();
  } catch {
    ecrire(avant);
    throw Error();
  }
} catch {
  console.error("Échec. Vérifie le JSON, les droits du dossier, le verrou et la copie datée.");
  process.exitCode = 1;
} finally {
  if (verrou !== undefined) { fs.closeSync(verrou); fs.unlinkSync(f + ".lock"); }
}
' "$1"
echo "Jacquard relit le fichier à chaque appel. Si la clé reste absente, redémarre le conteneur jacquard."
