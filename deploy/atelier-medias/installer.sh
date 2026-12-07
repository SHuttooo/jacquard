#!/bin/sh
# Installe ou met à jour l'atelier médias de Jacquard sur le NAS (lots B, C, D du 30/11/2026).
# Usage (sur le NAS) : sh deploy/atelier-medias/installer.sh [/volume1/docker/apps/atelier-medias]
# - copie ces fichiers dans le dossier de l'atelier (sans toucher aux jetons existants) ;
# - crée les jetons s'ils manquent : passerelle (.env-passerelle) et Jacquard (comptes/.jacquard/atelier-jeton.txt, 600) ;
# - construit les images (versions épinglées) et démarre les conteneurs.
set -eu
SRC=$(cd "$(dirname "$0")" && pwd)
DEST=${1:-/volume1/docker/apps/atelier-medias}
JETON_JACQUARD=${JETON_JACQUARD:-/volume1/docker/apps/jacquard/comptes/.jacquard/atelier-jeton.txt}
mkdir -p "$DEST"
( cd "$SRC" && tar cf - --exclude=installer.sh . ) | ( cd "$DEST" && tar xf - )
cp "$DEST/commun/ouvrier.py" "$DEST/motion/ouvrier.py"
cp "$DEST/commun/ouvrier.py" "$DEST/3d/ouvrier.py"
cd "$DEST"
if [ ! -f .env-passerelle ]; then
  umask 077
  J1=$(openssl rand -hex 24); J2=$(openssl rand -hex 24)
  printf 'ATELIER_JETON=%s\nATELIER_JETON_OUVRIER=%s\n' "$J1" "$J2" > .env-passerelle
  printf 'ATELIER_JETON_OUVRIER=%s\n' "$J2" > .env-ouvrier
  mkdir -p "$(dirname "$JETON_JACQUARD")"
  printf '%s' "$J1" > "$JETON_JACQUARD"; chmod 600 "$JETON_JACQUARD"
fi
docker compose build
docker compose up -d
docker compose ps
