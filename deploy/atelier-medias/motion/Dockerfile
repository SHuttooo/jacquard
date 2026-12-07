# Atelier motion : Manim Community (image officielle épinglée) + Remotion (paquets épinglés, navigateur sans écran
# téléchargé à la construction). Ouvrier sans réseau sortant.
FROM node:24-bookworm-slim AS noeud
FROM manimcommunity/manim:v0.22.1
USER root
COPY --from=noeud /usr/local/bin/node /usr/local/bin/node
COPY --from=noeud /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && apt-get update && apt-get install -y --no-install-recommends libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libgbm1 libasound2 \
    libxrandr2 libxkbcommon0 libxfixes3 libxcomposite1 libxdamage1 libpango-1.0-0 libcairo2 fonts-dejavu-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*
COPY remotion/package.json remotion/tsconfig.json /remotion/
RUN cd /remotion && npm install --no-audit --no-fund && npx remotion browser ensure && chmod -R a+rX /remotion /root 2>/dev/null; true
COPY remotion/src /remotion/src
COPY remotion/rendre.mjs /remotion/rendre.mjs
RUN (id -u 1000 >/dev/null 2>&1 || useradd -u 1000 -m atelier) && mkdir -p /travail
COPY ouvrier.py /srv/ouvrier.py
ENV OUVRIER_PERMIS=manim,node,sh REMOTION_DISABLE_TELEMETRY=1 NODE_PATH=/remotion/node_modules
WORKDIR /travail
CMD ["python3", "/srv/ouvrier.py"]
