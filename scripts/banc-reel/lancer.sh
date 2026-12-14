#!/bin/sh
# Banc réel de Jacquard (voir docs/banc-reel.md). À lancer SUR L'HÔTE NAS (pas dans le conteneur jacquard) :
#   sh scripts/banc-reel/lancer.sh [code] [scénarios]
#     code       : dossier du code à essayer (défaut : la copie de travail du banc, etat/banc-reel)
#     scénarios  : liste séparée par des virgules (défaut : tous) ; voir robot.mjs
# Variables : BANC_QWEN=1 (Qwen via LM Studio du PC), BANC_GARDER=1 (ne pas effacer la copie), BANC_PHRASE.
#
# Sécurité (vérifiée à chaque passage, résultat dans sortie/securite.json) :
#  - l'instance n'est reliée qu'au réseau INTERNE banc_interne (aucune route vers Internet ni le réseau local) ; sa seule
#    sortie est banc-proxy, qui ne laisse passer que les API des modèles (liste blanche) et note tout le reste ;
#  - base = COPIE cohérente (VACUUM INTO, lecture seule) ; Suivi, Travail, Cours, Projets/jacquard = COPIES ; Etudes,
#    Administratif, Brut = dossiers fictifs ; Gmail/Agenda = faux Google du banc ; aucune clé push ; aucun dépôt git distant ;
#  - le Jacquard en service, sa base et ses dossiers ne sont jamais montés.
set -u
# Une seule charge lourde à la fois sur le NAS : tout le banc (instance + robot Chromium) passe sous le verrou de
# scripts/lourd.sh (attente, puis abandon clair). « arreter » n'attend pas ; pas de second verrou si l'appelant le tient.
if [ "${1:-}" != "arreter" ] && [ "${LOURD_VERROU_TENU:-}" != 1 ] && [ -f "$(dirname "$0")/../lourd.sh" ]; then
  exec sh "$(dirname "$0")/../lourd.sh" --nom "banc réel ${2:-tous}" -- sh "$0" "$@"
fi
LIM=$(sh "$(dirname "$0")/../lourd.sh" limites 2>/dev/null || echo "--memory 3g --memory-swap 3g --cpus 2 --pids-limit 512")
J=/volume1/docker/apps/jacquard
H=/volume1/@home/utilisateur
IMG=jacquard:local
CODE=${1:-$J/etat/banc-reel}
SCEN=${2:-tous}
STAMP=$(date +%Y%m%d-%H%M%S)
BASE=$J/etat/banc-nuit
RUN=$BASE/run-$STAMP
PHRASE=${BANC_PHRASE:-phrase du banc reel de nuit}
JETON_BAC=$(head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n')
U="1000:10"
log() { echo "[banc $(date +%T)] $*"; }
# Banc à la demande (demandes.sh) lancé en root par le planificateur : la copie de travail doit appartenir à $U, sinon les
# conteneurs du banc (--user $U) ne peuvent pas y écrire (08/12 : « copie de la base impossible », lot 28). Sans effet hors root.
droits() { [ "$(id -u)" = 0 ] && chown -R $U $RUN 2>/dev/null; return 0; }

nettoyer() {
  for c in banc-robot banc-jacquard banc-bac banc-google banc-proxy; do docker rm -f $c >/dev/null 2>&1; done
}
if [ "${1:-}" = "arreter" ]; then nettoyer; exit 0; fi
nettoyer
mkdir -p $RUN/code $RUN/inst $RUN/mnt $RUN/sortie/captures
log "copie de travail : $RUN (code : $CODE, scénarios : $SCEN)"

# ---------- 1. Code : copie (jamais /app en service) ----------
tar -C "$CODE" -cf - server web prompts plugin scripts config package.json test | tar -C $RUN/code -xf -
mkdir -p $RUN/code/data
cp $J/code/config/local.yaml $RUN/code/config/local.yaml.reel 2>/dev/null
droits

# ---------- 2. Base : copie cohérente (lecture seule sur la base en service) ----------
docker run --rm --user $U -v $J/etat:/src -v $RUN/inst:/dst --entrypoint node $IMG -e "
const {DatabaseSync}=require('node:sqlite'); const d=new DatabaseSync('/src/jacquard.db',{readOnly:true}); d.exec(\"VACUUM INTO '/dst/jacquard.db'\"); d.close();" || { log "copie de la base impossible"; exit 1; }
docker run --rm --user $U -v $RUN:/run -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro --entrypoint node $IMG /app/scripts/banc-reel/preparer.mjs base /run/inst/jacquard.db "$PHRASE"
docker run --rm --user $U -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro --entrypoint node $IMG /app/scripts/banc-reel/config-banc.mjs /app/config/local.yaml.reel /app/config/local.yaml

# ---------- 3. Dossiers : copies et dossiers fictifs ----------
mkdir -p $RUN/mnt/Projets $RUN/mnt/Brut $RUN/mnt/Administratif $RUN/mnt/Etudes/Cours
droits
cp -a $H/Projets/jacquard $RUN/mnt/Projets/jacquard
cp -a $H/Suivi $RUN/mnt/Suivi
cp -a $H/Travail $RUN/mnt/Travail
cp -a $H/Cours $RUN/mnt/Cours
cp -a "$H/Etudes/Cours/LISEZMOI-style-rapports.md" $RUN/mnt/Etudes/Cours/ 2>/dev/null
# Le cours que le projet Études M2 cite (TP3, TP4…) : copie (14 Mo), pour que les agents y trouvent ce que CONTEXTE.md annonce.
cp -a "$H/Etudes/Cours/Identification-M2" $RUN/mnt/Etudes/Cours/ 2>/dev/null
echo "Dossier fictif du banc (aucun document réel)." > $RUN/mnt/Administratif/LISEZMOI.txt
docker run --rm --user $U -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro -v $RUN/mnt/Etudes:/e --entrypoint node $IMG /app/scripts/banc-reel/preparer.mjs sujets /e/Cours
# Scénario « simu » : Brut en vrac (fichiers fictifs) et petit projet de code dans Essai Jacquard (copies seulement).
# Scénario « ecarts3 » : fichiers fictifs dans la copie du projet Jacquard (donnees/banc-ecarts3).
case ",$SCEN," in *,ecarts3,*) docker run --rm --user $U -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro -v $RUN/mnt:/m --entrypoint node $IMG /app/scripts/banc-reel/preparer.mjs ecarts3 /m ;; esac
case ",$SCEN," in *,simu,*) docker run --rm --user $U -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro -v $RUN/mnt:/m --entrypoint node $IMG /app/scripts/banc-reel/preparer.mjs simu /m ;; esac
# Les dépôts git copiés ne doivent rien pouvoir pousser : on retire leurs « remote » (copie seulement).
docker run --rm --user $U -e HOME=/tmp -v $RUN/mnt:/m --entrypoint sh $IMG -c 'git config --global --add safe.directory "*"; for g in $(find /m -maxdepth 7 -name .git 2>/dev/null); do d=$(dirname "$g"); for r in $(git -C "$d" remote 2>/dev/null); do git -C "$d" remote remove "$r"; done; done'

# ---------- 4. Réseaux : interne (sans sortie) + sortie du proxy seulement ----------
docker network inspect banc_interne >/dev/null 2>&1 || docker network create --internal banc_interne >/dev/null
docker network inspect banc_sortie >/dev/null 2>&1 || docker network create banc_sortie >/dev/null

SEC="--security-opt no-new-privileges:true --cap-drop ALL"
SRC="-v $RUN/code:/app:ro -v $J/code/node_modules:/app/node_modules:ro"

# ---------- 5. Proxy (seule sortie), faux Google, bac à sable ----------
LM=""; [ "${BANC_QWEN:-0}" = "1" ] && LM="100.64.0.20:1234"
docker run -d --name banc-proxy --restart on-failure --user $U $SEC --network banc_sortie -e BANC_LMSTUDIO=$LM -v $RUN/sortie:/sortie $SRC --entrypoint node $IMG /app/scripts/banc-reel/proxy.mjs /sortie/proxy.jsonl >/dev/null
docker network connect banc_interne banc-proxy
docker run -d --name banc-google --user $U $SEC --network banc_interne $SRC --entrypoint node $IMG /app/scripts/banc-reel/faux-google.mjs 7801 >/dev/null
docker run -d --name banc-bac --user $U $SEC --network banc_interne --read-only --tmpfs /tmp:size=1g,exec -e BAC_JETON=$JETON_BAC -e BAC_RACINE=/projets \
  -v $RUN/mnt/Projets/jacquard/projets:/projets -v $RUN/code/server/bac-a-sable.mjs:/bac.mjs:ro --entrypoint tini $IMG -- node /bac.mjs >/dev/null
sleep 2
docker run --rm --user $U --network banc_interne -v $RUN:/run $SRC -e JACQUARD_TEST_DIR=/run/inst --entrypoint node $IMG /app/scripts/banc-reel/preparer.mjs google /run/inst/google http://banc-google:7801

# ---------- 6. Instance de Jacquard du banc ----------
# Mêmes chemins que le Jacquard en service (/mnt/nas/…), mais sur les COPIES. HOME = comptes (connexion Claude/Gemini,
# comme scripts/test-capacites.mjs), mais HOME est un dossier vide en mémoire où seules ~/.claude et ~/.gemini du NAS sont
# montées EN LECTURE SEULE : le banc ne peut ni renouveler ni abîmer le jeton de la production (jeton expiré = scénario en
# échec propre). ~/.jacquard (secrets de Jacquard), ~/.ssh et ~/.codex ne sont pas montés du tout, et
# les conversations Claude Code (~/.claude/projects, sessions…) aussi : le banc n'écrit jamais dans les vraies sessions de
# L’utilisateur (une reprise de session copiée de la base échoue donc proprement, comme après un nettoyage).
docker run -d --name banc-jacquard --user $U --network banc_interne \
  --security-opt no-new-privileges:true --security-opt seccomp=$J/code/deploy/nas/seccomp-jacquard.json --security-opt apparmor=unconfined --cap-drop ALL \
  --memory 6g --pids-limit 512 --cpus ${LOURD_CPUS:-2} \
  -e TZ=Europe/Paris -e HOME=/home/node -e JACQUARD_TEST_DIR=/banc/inst -e JACQUARD_TEST_REEL=1 -e JACQUARD_PORT=7799 \
  -e JACQUARD_GMAIL_DIR=/banc/inst/google -e JACQUARD_TEST_GOOGLE=http://banc-google:7801 \
  -e JACQUARD_BAC_URL=http://banc-bac:7790 -e JACQUARD_BAC_JETON=$JETON_BAC \
  -e HTTPS_PROXY=http://banc-proxy:3128 -e HTTP_PROXY=http://banc-proxy:3128 -e https_proxy=http://banc-proxy:3128 -e http_proxy=http://banc-proxy:3128 \
  -e NO_PROXY=localhost,127.0.0.1,banc-google,banc-bac,banc-proxy,banc-jacquard -e no_proxy=localhost,127.0.0.1,banc-google,banc-bac,banc-proxy,banc-jacquard \
  -e CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 -e DISABLE_TELEMETRY=1 -e DISABLE_ERROR_REPORTING=1 \
  -e GIT_AUTHOR_NAME=Jacquard -e GIT_AUTHOR_EMAIL=jacquard@localhost -e GIT_COMMITTER_NAME=Jacquard -e GIT_COMMITTER_EMAIL=jacquard@localhost \
  -v $RUN/code:/app -v $J/code/node_modules:/app/node_modules:ro -v $RUN/inst:/banc/inst \
  --tmpfs /home/node:uid=1000,gid=10,mode=0700,exec -v $J/comptes/.claude:/home/node/.claude:ro -v $J/comptes/.gemini:/home/node/.gemini:ro \
  $(for d in projects sessions session-env file-history shell-snapshots tasks backups cache child-logs state; do printf -- '--tmpfs /home/node/.claude/%s:uid=1000,gid=10,mode=0700 ' $d; done) \
  --tmpfs /home/node/.gemini/antigravity-cli/log:uid=1000,gid=10,mode=0700 \
  -v $RUN/sortie:/banc/sortie \
  -v $RUN/mnt/Projets:/mnt/nas/Projets:ro -v $RUN/mnt/Projets/jacquard:/mnt/nas/Projets/jacquard \
  -v $RUN/mnt/Suivi:/mnt/nas/Suivi -v $RUN/mnt/Travail:/mnt/nas/Travail -v $RUN/mnt/Cours:/mnt/nas/Cours -v $RUN/mnt/Etudes:/mnt/nas/Etudes \
  -v $RUN/mnt/Brut:/mnt/nas/Brut -v $RUN/mnt/Administratif:/mnt/nas/Administratif:ro \
  -v $RUN/code/config/protege.yaml:/app/config/protege.yaml:ro -v $RUN/code/server/garde.mjs:/app/server/garde.mjs:ro \
  --entrypoint tini $IMG -- node --disable-warning=ExperimentalWarning /app/server/index.mjs >/dev/null
T0=$(date +%s)
for i in $(seq 1 120); do
  docker run --rm --network banc_interne --entrypoint node $IMG -e "fetch('http://banc-jacquard:7799/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && break
  sleep 2
done
log "instance prête en $(( $(date +%s)-T0 )) s"
echo "$RUN" > $BASE/en-cours
# BANC_ROBOT=0 : instance laissée en marche (mise au point du robot) ; arrêt : sh lancer.sh arreter
if [ "${BANC_ROBOT:-1}" = "0" ]; then log "instance laissée en marche (banc-jacquard), robot non lancé"; exit 0; fi

# ---------- 7. Robot (Playwright, Chromium de l'image) ----------
docker run --name banc-robot --user $U --network banc_interne $SEC --shm-size 1g $LIM \
  -e BANC_URL=http://banc-jacquard:7799 -e BANC_GOOGLE=http://banc-google:7801 -e BANC_PHRASE="$PHRASE" -e BANC_SCENARIOS="$SCEN" -e BANC_QWEN=${BANC_QWEN:-0} \
  -e BANC_RUN=/run -v $RUN:/run:ro -v $RUN/sortie:/sortie $SRC --entrypoint node $IMG /app/scripts/banc-reel/robot.mjs
RC=$?
docker rm -f banc-robot >/dev/null 2>&1

# ---------- 8. Historique en classes (server/banc-classes.mjs), preuves de sécurité, journaux, rangement ----------
# Commit du code essayé : BANC_COMMIT, sinon lu dans git (code en service ou copie de travail sous etat/).
COMMIT=${BANC_COMMIT:-}
if [ -z "$COMMIT" ]; then
  GD=""; case "$CODE" in "$J/code") GD=/app ;; "$J/etat/"*) GD="/app/data/${CODE#$J/etat/}" ;; esac
  [ -n "$GD" ] && COMMIT=$(docker run --rm --user $U -e HOME=/tmp -v $J/code:/app:ro -v $J/etat:/app/data:ro --entrypoint git $IMG -C "$GD" rev-parse --short HEAD 2>/dev/null)
fi
[ -f $RUN/sortie/rapport.json ] && docker run --rm --user $U -v $RUN/sortie:/sortie:ro -v $BASE:/bn $SRC --entrypoint node $IMG /app/server/banc-classes.mjs ajouter /sortie/rapport.json /bn/historique.jsonl "$COMMIT"

docker logs banc-jacquard > $RUN/sortie/serveur.log 2>&1
docker inspect banc-jacquard --format '{{range .Mounts}}{{.Type}} {{.Source}} -> {{.Destination}} {{.RW}}{{println}}{{end}}' > $RUN/sortie/montages.txt
docker inspect banc-jacquard --format 'réseaux : {{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' >> $RUN/sortie/montages.txt
docker exec banc-jacquard node /app/scripts/banc-reel/securite.mjs /banc/sortie /banc/sortie/montages.txt > $RUN/sortie/securite.txt 2>&1
cat $RUN/sortie/securite.txt
nettoyer
ln -sfn $RUN $BASE/dernier
if [ "${BANC_GARDER:-0}" != "1" ]; then rm -rf $RUN/mnt $RUN/code; fi
log "fini (code robot $RC) — rapport : $RUN/sortie/rapport.json"
exit $RC
