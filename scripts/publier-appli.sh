#!/bin/sh
# Publie une version de l'appli PC Jacquard depuis le NAS (03/12, point 11), en charge lourde (scripts/lourd.sh : une
# seule à la fois, plafonds mémoire/CPU). Construit Windows (NSIS, via wine) et Linux (AppImage) dans le conteneur
# electronuserland/builder:wine, puis copie dans le dossier des installeurs avec latest.yml / latest-linux.yml.
#
#   sh scripts/publier-appli.sh [--monter patch|minor|major | --version X.Y.Z] [--plateformes win,linux] [--essai]
#
# À lancer depuis un worktree (next ou chantier), sur l'hôte du NAS. Réglages :
#   INSTALLEURS   dossier des installeurs (défaut Projets/jacquard/installeurs, sinon l'ancien Projets/jacquard/installeurs)
#   CACHES        caches de construction, HORS du projet (défaut <jacquard>/etat/cache-appli : electron, electron-builder, npm)
#   LOURD_MEMOIRE plafond mémoire du conteneur (défaut ici 4g : wine + electron-builder)
# Le changement de version de package.json reste à commiter par l'appelant.
set -eu
ICI=$(cd "$(dirname "$0")/.." && pwd)
INSTALLEURS=${INSTALLEURS:-$( [ -d /volume1/@home/utilisateur/Projets/jacquard/installeurs ] && echo /volume1/@home/utilisateur/Projets/jacquard/installeurs || echo /volume1/@home/utilisateur/Projets/jacquard/installeurs )}
CACHES=${CACHES:-${DOSSIER_JACQUARD:-/volume1/docker/apps/jacquard}/etat/cache-appli}
IMAGE=${IMAGE_BUILDER:-electronuserland/builder:wine}
mkdir -p "$INSTALLEURS" "$CACHES/electron" "$CACHES/electron-builder" "$CACHES/npm"
export LOURD_MEMOIRE=${LOURD_MEMOIRE:-4g}
# Réseau nécessaire (npm ci, téléchargement d'electron) : --network bridge lève le --network none par défaut de lourd.sh.
exec sh "$ICI/scripts/lourd.sh" docker --nom publier-appli -- --network bridge \
  -v "$ICI":/project -v "$INSTALLEURS":/installeurs \
  -v "$CACHES/electron":/root/.cache/electron -v "$CACHES/electron-builder":/root/.cache/electron-builder -v "$CACHES/npm":/root/.npm \
  -e JACQUARD_INSTALLEURS=/installeurs -w /project "$IMAGE" \
  sh -c 'npm ci --no-audit --no-fund --ignore-scripts && npm rebuild electron && node scripts/publier-appli.mjs "$@"' publier-appli "$@"
