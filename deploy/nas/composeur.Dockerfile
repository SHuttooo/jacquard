# Image du composeur Docker de Jacquard (06/12/2026, server/docker-composeur.mjs) : Node + docker et docker compose STATIQUES
# copiés de l'image docker:cli (celle des sauvegardes, déjà sur le NAS) + le paquet yaml (version figée). Le code est monté
# en lecture seule par deploy/nas/docker-compose.yml (service composeur) ; rien n'est pris dans node_modules du dépôt (que
# Jacquard peut écrire).
FROM docker:cli AS cli
FROM node:24-bookworm-slim
COPY --from=cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
WORKDIR /srv
RUN npm install --no-audit --no-fund --omit=dev yaml@2.9.1 && rm -rf /root/.npm \n && docker --version && docker compose version && command -v flock nice
