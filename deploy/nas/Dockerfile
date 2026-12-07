# Jacquard sur le NAS : l'image ne contient que les outils (Node, Claude Code, Codex, ffmpeg, git).
# Le code est le dépôt Git cloné sur le NAS, monté dans /app : les mises à jour (git pull ou « Appliquer » dans Jacquard)
# ne demandent pas de reconstruire l'image.
FROM node:24-bookworm-slim

# bubblewrap + socat : bac à sable des commandes Bash des agents (sandbox de Claude Code, Linux).
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ffmpeg ca-certificates ripgrep tini curl python3 python3-venv python3-pip bubblewrap socat \
 && rm -rf /var/lib/apt/lists/*

# GitHub en lecture (#36, « ok noyau 3 ») : gh, connecté par l’utilisateur avec un jeton à portée minimale (lecture seule des
# dépôts). Le garde ne permet que auth status, repo view, pr list, pr view ; écrire reste une carte.
RUN apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# Calcul et documents (essai TP4 du 26/11, accord de l’utilisateur) : numpy, scipy, matplotlib pour les TP en Python, poppler
# (pdftotext, pdftoppm) pour lire les sujets PDF, GNU Octave pour lancer les .m sans MATLAB (pas de MATLAB dans l'image).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3-numpy python3-scipy python3-matplotlib poppler-utils octave \
 && rm -rf /var/lib/apt/lists/*

# Les CLI des abonnements (connexion par compte, jamais de clé API).
RUN npm install -g @anthropic-ai/claude-code @openai/codex && npm cache clean --force

# Antigravity CLI (Gemini, abonnement Google AI Pro) : installeur officiel, binaire copié pour tous les utilisateurs.
ARG ANTIGRAVITY=0
RUN if [ "$ANTIGRAVITY" = "1" ]; then curl -fsSL https://antigravity.google/cli/install.sh | bash && cp "$(ls /root/.local/bin/agy 2>/dev/null || command -v agy)" /usr/local/bin/agy && chmod 755 /usr/local/bin/agy; fi

# Dictée de secours (PC éteint) : whisper.cpp compilé pour le processeur du NAS, modèle « small » quantifié (~190 Mo).
ARG WHISPER_VERSION=v1.8.2
ARG DICTEE=0
RUN if [ "$DICTEE" = "1" ]; then apt-get update && apt-get install -y --no-install-recommends build-essential cmake && rm -rf /var/lib/apt/lists/* \
 && git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp /tmp/whisper \
 && cmake -S /tmp/whisper -B /tmp/whisper/build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF \
 && cmake --build /tmp/whisper/build -j --target whisper-server \
 && cp /tmp/whisper/build/bin/whisper-server /usr/local/bin/ && mkdir -p /opt/whisper \
 && curl -fsSL -o /opt/whisper/ggml-small-q5_1.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin \
 && rm -rf /tmp/whisper && apt-get purge -y build-essential cmake && apt-get autoremove -y; fi
ENV JACQUARD_WHISPER_BIN=/usr/local/bin/whisper-server JACQUARD_WHISPER_MODEL=/opt/whisper/ggml-small-q5_1.bin

# Navigateur des agents (connecteur « navigateur », Playwright) : optionnel, ~400 Mo.
ARG NAVIGATEUR=0
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN if [ "$NAVIGATEUR" = "1" ]; then npx -y playwright@1 install --with-deps chromium && chmod -R a+rX /ms-playwright; fi

# Utilisateur sans droits (uid 1000) : ses connexions (Claude, Codex) vivent dans /home/node, gardé dans un volume.
USER node
WORKDIR /app
ENV NODE_ENV=production
EXPOSE 7777
# Santé (fiabilité) : /healthz répond sans connexion (base ouverte = 200). « unhealthy » au bout de 3 échecs ; au démarrage,
# 60 s de grâce (npm ci éventuel). Visible dans « docker ps » ; un gardien peut redémarrer un conteneur « unhealthy ».
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD curl -fsS http://127.0.0.1:7777/healthz || exit 1
ENTRYPOINT ["tini", "--"]
# Dépendances installées au premier démarrage (et après une mise à jour du package-lock).
CMD ["sh", "-c", "if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; fi; exec node --disable-warning=ExperimentalWarning server/index.mjs"]
