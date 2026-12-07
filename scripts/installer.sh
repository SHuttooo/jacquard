#!/bin/sh
# Installs Jacquard with Docker (Linux, NAS, WSL2 or macOS). Safe to re-run: never replaces anything that exists.
#   sh scripts/installer.sh            prepare, then start
#   sh scripts/installer.sh --preparer prepare only (files, tokens, folders)
set -eu
cd "$(dirname "$0")/.."
RACINE=$(pwd)
D=deploy/docker
# Extra compose layer (e.g. the home-server edition's compose.homelab.yml), added on top of ours when set.
dc() { if [ -n "${JACQUARD_COMPOSE_EXTRA:-}" ]; then docker compose -f "$D/docker-compose.yml" -f "$JACQUARD_COMPOSE_EXTRA" "$@"; else docker compose -f "$D/docker-compose.yml" "$@"; fi; }

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
info() { printf '  · %s\n' "$1"; }
stop() { printf '  \033[31m✗\033[0m %s\n' "$1" >&2; exit 1; }
jeton() { if command -v openssl >/dev/null 2>&1; then openssl rand -hex 24; else head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; fi; }

echo "Jacquard: installing in $RACINE"

# 1. Docker
command -v docker >/dev/null 2>&1 || stop "Docker not found: install Docker Engine (Linux) or Docker Desktop (Windows, macOS)."
docker compose version >/dev/null 2>&1 || stop "\"docker compose\" not found: install the Docker Compose v2 plugin."
ok "Docker and Compose found"

# 2. Folders (state, accounts, log, secrets, your data)
for d in data data/projets data/suivi comptes journal secrets donnees; do mkdir -p "$d"; done
chmod 700 secrets comptes
[ -f data/suivi/profil.md ] || printf '# Who I am\n\nWrite a few lines about yourself here (job, projects, preferences): Jacquard gives them to its agents.\n' > data/suivi/profil.md
ok "folders data/, comptes/, journal/, secrets/, donnees/"

# 3. Settings: deploy/docker/.env and config/local.yaml
if [ ! -f "$D/.env" ]; then
  sed -e "s/^PUID=.*/PUID=$(id -u)/" -e "s/^PGID=.*/PGID=$(id -g)/" -e "s/^BAC_JETON=.*/BAC_JETON=$(jeton)/" "$D/env.exemple" > "$D/.env"
  chmod 600 "$D/.env"
  ok "deploy/docker/.env created (user $(id -u):$(id -g), sandbox token)"
else info "deploy/docker/.env already exists: kept"; fi
if [ ! -f config/local.yaml ]; then cp "$D/local.yaml.exemple" config/local.yaml; ok "config/local.yaml created"; NOUVEAU=1; else info "config/local.yaml already exists: kept"; NOUVEAU=0; fi

# 3b. Main engine: the one Jacquard uses first (any other installed engine stays as a fallback). JACQUARD_MOTEUR=… to skip the question.
MOTEUR="${JACQUARD_MOTEUR:-}"
if [ -z "$MOTEUR" ] && [ "$NOUVEAU" = 1 ] && [ -t 0 ]; then
  echo "Which subscription will Jacquard use first?"
  echo "  1) Claude (Claude Code)      2) ChatGPT (Codex)      3) Google AI (Antigravity)      4) Only local models (LM Studio, Ollama)"
  printf "Your choice [1]: "; read -r R
  case "$R" in 2) MOTEUR=codex ;; 3) MOTEUR=antigravity ;; 4) MOTEUR=lmstudio ;; *) MOTEUR=claude ;; esac
fi
if [ -n "$MOTEUR" ]; then
  sed -i.bak "s/^  moteur_principal: .*/  moteur_principal: $MOTEUR/" config/local.yaml && rm -f config/local.yaml.bak
  if [ "$MOTEUR" = antigravity ]; then
    sed -i.bak "s/^  antigravity: { actif: false }.*/  antigravity: { actif: true }/" config/local.yaml && rm -f config/local.yaml.bak
    sed -i.bak "s/^ANTIGRAVITY=.*/ANTIGRAVITY=1/" "$D/.env" && rm -f "$D/.env.bak"
  fi
  ok "main engine: $MOTEUR (change it any time in Settings › General)"
fi

# 4. Audit log tokens (secret files, never environment variables)
for f in journal-jeton journal-jeton-lecture; do
  [ -s "secrets/$f" ] || { jeton > "secrets/$f"; chmod 600 "secrets/$f"; }
done
ok "audit log tokens in secrets/"

[ "${1:-}" = "--preparer" ] && { echo "Ready. To start: sh scripts/installer.sh"; exit 0; }

# 5. Build and start
info "building the image (a few minutes the first time)…"
dc build
if [ ! -e data/jacquard.db ] && [ ! -e comptes/.jacquard/phrase.hash ]; then
  echo "Your administrator account:"
  dc run --rm --no-deps jacquard node scripts/creer-admin.mjs
fi
dc up -d
PORT=$(sed -n 's/^PORT=//p' "$D/.env"); PORT=${PORT:-7777}
i=0; until curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -gt 90 ] && stop "Jacquard is not answering: see docker logs jacquard"; sleep 2; done
ok "Jacquard is up at http://127.0.0.1:$PORT"

cat <<FIN

Two more steps:
  1. Sign in to your subscription (once), one or several:
       Claude:          docker exec -it jacquard claude
       ChatGPT:         docker exec -it jacquard codex login --device-auth
       Google AI:       docker exec -it jacquard agy        (if you picked Antigravity)
     Local models only: set their address in config/local.yaml › fournisseurs.
  2. Open http://127.0.0.1:$PORT and sign in with the username you chose.

Your folders: put them in donnees/ (or change DOSSIER_DONNEES in $D/.env), then
list the ones agents may see in config/local.yaml › racines.
Full guide: docs/installation.md
FIN
