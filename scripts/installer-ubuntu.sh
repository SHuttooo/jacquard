#!/usr/bin/env bash
# Installer Jacquard sur le PC sous UBUNTU (double démarrage) : l'équivalent de scripts\demarrer-pc.cmd côté Linux.
#
#   bash scripts/installer-ubuntu.sh agent      # le PC Ubuntu devient un exécutant du Jacquard du NAS (pc-ubuntu)
#   bash scripts/installer-ubuntu.sh instance <export>   # importe un export et démarre une instance d'essai (port 8445)
#
# Étapes : 1) monte le NAS en SMB sur /mnt/nas (mêmes racines que sous Windows : Projets, Suivi, Travail…),
# 2) installe Node 24 si besoin, 3) clone Jacquard depuis Forgejo, 4) profil pc-ubuntu, 5) démarre l'agent ou l'instance.
# Le mot de passe SMB est demandé une fois et rangé dans /etc/jacquard/smb-nas (600, root) : jamais dans ce script.
# Rien n'est supprimé ; une étape déjà faite est sautée.
set -euo pipefail

MODE="${1:-agent}"
NAS_PARTAGE="${NAS_PARTAGE:-//nas/donnees}"
MONTAGE="${MONTAGE:-/mnt/nas}"
DEPOT="${DEPOT:-https://git.example.org/proprio/jacquard.git}"
BRANCHE="${BRANCHE:-master}"
CODE="${CODE:-$HOME/jacquard}"
JACQUARD_URL="${JACQUARD_URL:-https://nas.exemple.ts.net:8444}"

dire() { printf '\n== %s\n' "$*"; }

# 1. Montage du NAS (SMB/CIFS), en lecture-écriture pour l'utilisateur courant seulement.
dire "Montage du NAS sur $MONTAGE"
if mountpoint -q "$MONTAGE"; then
  echo "déjà monté"
else
  command -v mount.cifs >/dev/null || sudo apt-get install -y cifs-utils
  sudo mkdir -p "$MONTAGE" /etc/jacquard
  if [ ! -f /etc/jacquard/smb-nas ]; then
    read -r -p "Utilisateur SMB du NAS : " SMB_USER
    read -r -s -p "Mot de passe SMB (non affiché, non écrit dans ce script) : " SMB_PASS; echo
    printf 'username=%s\npassword=%s\n' "$SMB_USER" "$SMB_PASS" | sudo tee /etc/jacquard/smb-nas >/dev/null
    sudo chmod 600 /etc/jacquard/smb-nas
    unset SMB_PASS
  fi
  OPTIONS="credentials=/etc/jacquard/smb-nas,uid=$(id -u),gid=$(id -g),file_mode=0640,dir_mode=0750,iocharset=utf8,vers=3.0,_netdev,nofail"
  if ! grep -q " $MONTAGE cifs " /etc/fstab; then
    echo "$NAS_PARTAGE $MONTAGE cifs $OPTIONS 0 0" | sudo tee -a /etc/fstab >/dev/null
  fi
  sudo mount "$MONTAGE"
fi
for r in Projets Suivi Travail Cours Etudes Brut Administratif; do
  [ -d "$MONTAGE/$r" ] && echo "  $r : ok" || echo "  $r : absent (vérifier le partage)"
done

# 2. Node 24 (le même que sur le NAS et sous Windows).
dire "Node"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs git
fi
node --version

# 3. Code de Jacquard depuis Forgejo.
dire "Code ($DEPOT, branche $BRANCHE) dans $CODE"
if [ -d "$CODE/.git" ]; then
  git -C "$CODE" fetch --quiet origin && echo "dépôt présent (pas de mise à jour forcée)"
else
  git clone --quiet --branch "$BRANCHE" "$DEPOT" "$CODE"
fi
cd "$CODE"
[ -f node_modules/yaml/package.json ] || npm ci --omit=dev --no-audit --no-fund

# 4. Profil de machine.
dire "Profil pc-ubuntu"
mkdir -p config
if [ ! -f config/local.yaml ]; then
  printf '# Réglages propres au PC sous Ubuntu (hors git).\nmachine: pc-ubuntu\n' > config/local.yaml
fi
grep -q '^machine:' config/local.yaml || printf 'machine: pc-ubuntu\n' >> config/local.yaml

# 5. Démarrage.
case "$MODE" in
  agent)
    dire "Agent exécutant (pc-ubuntu) vers $JACQUARD_URL"
    mkdir -p "$HOME/.config/jacquard" "$HOME/Projets"
    if [ ! -f "$HOME/.config/jacquard/pc-jeton.txt" ]; then
      echo "Dans Jacquard : Réglages › PC › Associer, puis colle le jeton ici."
      read -r -s -p "Jeton du PC : " JETON; echo
      ( umask 077; printf '%s\n' "$JETON" > "$HOME/.config/jacquard/pc-jeton.txt" ); unset JETON
    fi
    chmod 600 "$HOME/.config/jacquard/pc-jeton.txt"
    JACQUARD_URL="$JACQUARD_URL" exec node scripts/agent-pc.mjs
    ;;
  instance)
    EXPORT="${2:-}"
    [ -n "$EXPORT" ] || { echo "donne le dossier d'export : installer-ubuntu.sh instance <export>"; exit 64; }
    CIBLE="${CIBLE:-$HOME/jacquard-ubuntu-essai}"
    dire "Import de $EXPORT dans $CIBLE (routines et messagerie désactivées)"
    [ -e "$CIBLE" ] && { echo "$CIBLE existe déjà : je n'écrase rien"; exit 1; }
    node scripts/importer.mjs "$EXPORT" --machine pc-ubuntu --cible "$CIBLE" --code "$CODE@$BRANCHE" --port 8445
    cd "$CIBLE"
    [ -f node_modules/yaml/package.json ] || npm ci --omit=dev --no-audit --no-fund
    JACQUARD_SECRETS_DIR="$CIBLE/comptes/.jacquard" exec node --disable-warning=ExperimentalWarning server/index.mjs
    ;;
  *) echo "mode inconnu : $MODE (agent | instance)"; exit 64 ;;
esac
