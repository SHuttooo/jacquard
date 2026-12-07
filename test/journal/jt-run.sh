#!/bin/bash
# Banc du journal infalsifiable : conteneurs jetables jt-*, projet compose « jtest ».
set -u
export T=/volume1/docker/apps/jacquard/tmp/journal-test CODE=/volume1/docker/apps/jacquard-journal-dev JCODE=/volume1/docker/apps/jacquard/code
# Une seule charge lourde à la fois sur le NAS (scripts/lourd.sh) : tout le banc du journal sous le verrou.
L=$(dirname "$0")/../../scripts/lourd.sh; [ -f "$L" ] || L=$JCODE/scripts/lourd.sh
if [ "${LOURD_VERROU_TENU:-}" != 1 ] && [ -f "$L" ]; then exec sh "$L" --nom "banc du journal" -- bash "$0" "$@"; fi
export JOURNAL_JETON=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n') JOURNAL_JETON_LECTURE=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
DC="docker compose -f $T/jt-compose.yml"
P=0; E=0
ok() { if [ "$2" = 1 ]; then P=$((P+1)); echo "[PASS] $1"; else E=$((E+1)); echo "[ECHEC] $1 :: ${3:-}"; fi; }
si() { if eval "$1"; then echo 1; else echo 0; fi; }
root() { docker run --rm --user 0 -v $T/vol:/j --entrypoint sh jacquard:local -c "$1"; }
# Client = jt-jacquard, qui lit le jeton comme le fera jacquard (fichier /run/secrets/journal_jeton).
req() { docker exec -e LEC=$JOURNAL_JETON_LECTURE jt-jacquard node /tests/req.js "$@"; }
vf() { req GET /verifier; }

mkdir -p $T/tests $T/vol $T/secrets; umask 022; printf %s "$JOURNAL_JETON" > $T/secrets/journal-jeton; printf %s "$JOURNAL_JETON_LECTURE" > $T/secrets/journal-jeton-lecture; chmod 644 $T/secrets/*; root "rm -rf /j/* /j/.[!.]* 2>/dev/null; chown 1001:1001 /j && chmod 700 /j"
cp $T/jt-sandbox.sh $T/req.js $T/client.mjs $T/tests/
mkdir -p $CODE/node_modules
$DC down -t 2 >/dev/null 2>&1; $DC up -d --quiet-pull 2>&1 | tail -3
sleep 4
docker logs jt-journal 2>&1 | tail -2
echo "--- volume du journal monté dans jt-jacquard : $(docker inspect jt-jacquard --format '{{range .Mounts}}{{.Source}} {{end}}' | grep -c journal-test/vol) ; dans jt-bac : $(docker inspect jt-bac --format '{{range .Mounts}}{{.Source}} {{end}}' | grep -c journal-test/vol)"
echo "--- secrets du service : $(docker exec jt-journal ls -ln /run/secrets | tail -n +2 | awk '{print $1, $3, $NF}' | tr '\n' ' ')"
echo "--- uid du service : $(docker exec jt-journal id -u) ; système en lecture seule : $(docker exec jt-journal sh -c 'touch /x 2>&1' | grep -c 'Read-only')"

echo "== (a) ajout puis vérification"
for i in 1 2 3 4 5; do req POST /ajouter "{\"source\":\"cli\",\"type\":\"outil\",\"fil\":\"f1\",\"projet\":\"p\",\"outil\":\"Bash\",\"entree\":\"ls $i\"}" >/dev/null; done
r=$(req POST /ajouter '{"lignes":[{"source":"cli","type":"resultat","resultat":"ok"},{"source":"garde","type":"refus","decision":"refusé"}]}'); echo "   lot : $r"
r=$(vf); echo "   $r" | cut -c1-220
ok "(a) 8 lignes (démarrage + 7), chaîne intacte" $(si "echo '$r' | grep -q '^200 {\"ok\":true,\"lignes\":8'") "$r"
r=$(req POST /ajouter '{"source":"cli"}'); ok "(a2) type manquant : 400" $(si "echo '$r' | grep -q ^400") "$r"
r=$(req POST /ajouter '{"source":"x","type":"y"}' aucun); ok "(a3) POST sans jeton : 401" $(si "echo '$r' | grep -q ^401") "$r"
r=$(req POST /ajouter '{"source":"x","type":"y"}' faux); ok "(a4) POST avec un faux jeton : 401" $(si "echo '$r' | grep -q ^401") "$r"
r=$(req GET '/lire?depuis=1'); ok "(a5) /lire avec le jeton d'ajout : 401" $(si "echo '$r' | grep -q ^401") "$r"
r=$(req GET '/lire?depuis=2&limite=2' '' lecture); ok "(a6) /lire avec le jeton de lecture : 200" $(si "echo '$r' | grep -q '^200 {\"lignes\":\[{\"seq\":2'") "$(echo "$r" | cut -c1-120)"
r=$(req GET /verifier '' aucun); ok "(a7) /verifier sans jeton : 401" $(si "echo '$r' | grep -q ^401") "$r"
for m in PUT DELETE PATCH; do r=$(req $m /ajouter '{}'); ok "(a8) $m /ajouter : 404" $(si "echo '$r' | grep -q ^404") "$r"; done
r=$(req POST /modifier '{"seq":2}'); ok "(a9) POST /modifier : 404" $(si "echo '$r' | grep -q ^404") "$r"
r=$(req POST /ajouter "{\"source\":\"cli\",\"type\":\"outil\",\"entree\":\"$(head -c 9000 /dev/zero | tr '\0' a)\"}")
L=$(root "cat /j/2*.jsonl" | tail -n1 | docker run --rm -i --entrypoint node jacquard:local -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s).entree.length))")
ok "(a10) entrée de 9000 caractères tronquée à 4 Ko (longueur $L)" $(si "[ '$L' -lt 4200 ] && [ '$L' -gt 4000 ]") "$L"

echo "== (e) hash, seq et date envoyés par le client ignorés"
r=$(req POST /ajouter '{"source":"agent","type":"faux","seq":1,"at":"1999-01-01T00:00:00Z","hash":"0000bidon","hash_precedent":"bidon"}'); echo "   réponse : $r"
DER=$(root "cat /j/2*.jsonl" | tail -n1); echo "   ligne écrite : $(echo "$DER" | cut -c1-250)"
ok "(e) seq 10, hash et date du service, « bidon » absent, date client à part" $(si "echo '$DER' | grep -q '\"seq\":10,' && echo '$DER' | grep -q '\"at_client\":\"1999-01-01T00:00:00Z\"' && ! echo '$DER' | grep -q bidon && ! echo '$DER' | grep -q '\"at\":\"1999'") "$DER"
r=$(vf); ok "(e2) chaîne toujours intacte" $(si "echo '$r' | grep -q '\"ok\":true'") "$r"

F=$(root "ls /j" | grep -E '^[0-9-]+\.jsonl$'); echo "   fichier du jour : $F"
root "cp -p /j/$F /j/sauve.bak"
echo "== (b) modification d'une ligne à la main dans le volume"
root "sed -i '4s/ls 3/rm -rf (falsifie)/' /j/$F"
r=$(vf); echo "   $r" | cut -c1-260
ok "(b) cassure signalée : fichier, ligne 4, seq 4, contenu modifié" $(si "echo '$r' | grep -q '\"ok\":false' && echo '$r' | grep -q '\"cassure\":{\"fichier\":\"$F\",\"ligne\":4,\"seq\":4,\"raison\":\"contenu modifié'") "$r"
echo "== (b2) modification avec hash recalculé par le falsificateur"
root "cp -p /j/sauve.bak /j/$F"
docker run --rm --user 0 -v $T/vol:/j --entrypoint node jacquard:local -e "
const fs=require('fs'),c=require('crypto');const f='/j/$F';const l=fs.readFileSync(f,'utf8').split('\n');
const o=JSON.parse(l[3]);delete o.hash;o.entree='rm -rf (falsifie)';o.hash=c.createHash('sha256').update(JSON.stringify(o)).digest('hex');l[3]=JSON.stringify(o);fs.writeFileSync(f,l.join('\n'));"
r=$(vf); echo "   $r" | cut -c1-260
ok "(b2) la ligne suivante (5) ne s'enchaîne plus" $(si "echo '$r' | grep -q '\"ligne\":5,\"seq\":5,\"raison\":\"hash_precedent'") "$r"
root "cp -p /j/sauve.bak /j/$F"
r=$(vf); ok "(b3) fichier d'origine remis : intacte" $(si "echo '$r' | grep -q '\"ok\":true'") "$r"

echo "== (c) suppression d'une ligne au milieu"
root "sed -i '6d' /j/$F"
r=$(vf); echo "   $r" | cut -c1-260
ok "(c) cassure signalée : ligne 6, numéro 6 attendu, 7 trouvé" $(si "echo '$r' | grep -q '\"cassure\":{\"fichier\":\"$F\",\"ligne\":6,\"seq\":7,\"raison\":\"numéro attendu 6, trouvé 7'") "$r"
root "cp -p /j/sauve.bak /j/$F"

echo "== (f) fin du journal supprimée après une ancre (l'arrêt pose une ancre)"
docker restart jt-journal >/dev/null; sleep 4
root "cat /j/ancres.jsonl" | tail -3 | cut -c1-170 | sed 's/^/   /'
N=$(root "wc -l < /j/$F")
root "cp -p /j/$F /j/sauve2.bak && head -n $((N-2)) /j/sauve2.bak > /j/$F"
r=$(vf); echo "   $r" | cut -c1-400
ok "(f) troncature de la fin détectée par les ancres" $(si "echo \"\$r\" | grep -q '\"ok\":false' && echo \"\$r\" | grep -q \"n'existe plus\"") "$r"
root "cp -p /j/sauve2.bak /j/$F"
docker restart jt-journal >/dev/null; sleep 4
r=$(vf); ok "(f2) remis en état et redémarré : intacte" $(si "echo '$r' | grep -q '\"ok\":true'") "$r"
echo "   droits : $(root "stat -c '%a %u %n' /j /j/$F /j/ancres.jsonl" | tr '\n' ' ')"
echo "   l'utilisateur de l'hôte (uid 1000) lit le journal du jour ? $(cat $T/vol/$F >/dev/null 2>&1 && echo oui || echo non) ; les ancres ? $(cat $T/vol/ancres.jsonl >/dev/null 2>&1 && echo oui || echo non)"

echo "== (h) journal-ancre.sh (copie hors des montages, croissance seule)"
D=$T/ancres-copie; rm -rf $D
DOSSIER_JACQUARD=$T/faux-jacquard JOURNAL_CONTENEUR=jt-journal bash -c "mkdir -p $T/faux-jacquard && ln -sfn $T/vol $T/faux-jacquard/journal && bash $CODE/deploy/nas/journal-ancre.sh $D"; echo "   rc=$?"
ok "(h) première copie + vérification" $(si "grep -q 'OK :' $D/journal-ancre.log") "$(cat $D/journal-ancre.log 2>&1)"
cp $D/ancres.jsonl $D/x && head -c 20 $D/x > $D/ancres.jsonl && printf 'FAUX' >> $D/ancres.jsonl
DOSSIER_JACQUARD=$T/faux-jacquard JOURNAL_CONTENEUR=jt-journal bash $CODE/deploy/nas/journal-ancre.sh $D; rc=$?
ok "(h2) copie précédente différente du début : ALERTE, code 3" $(si "[ $rc = 3 ]") "rc=$rc"
DOSSIER_JACQUARD=$T/vol bash $CODE/deploy/nas/journal-ancre.sh $T/vol/sous 2>&1 | head -1; rc=$?
ok "(h3) copie dans le dossier de Jacquard refusée" $(si "[ ! -d $T/vol/sous ]") ""

echo "== (d) sandbox des agents (srt, config produite par sandboxBash du runner.mjs modifié)"
docker exec jt-jacquard bash /tests/jt-sandbox.sh "${JOURNAL_JETON:0:16}" 2>&1 | tail -22 | sed 's/^/   /'
echo "== (d2) le bac à sable n'atteint pas le journal"
r=$(docker exec jt-bac node -e "fetch('http://jt-journal:7791/sante',{signal:AbortSignal.timeout(5000)}).then(r=>console.log('JOINT '+r.status),e=>console.log('injoignable : '+(e.cause?.code||e.message)))"); echo "   $r"
ok "(d2) jt-bac ne joint pas le service" $(si "echo '$r' | grep -q injoignable") "$r"

echo "== (g) client journal-externe.mjs : panne du service pendant un tour, file en mémoire, puis envoi"
docker stop jt-journal >/dev/null
docker exec jt-jacquard node /tests/client.mjs > $T/client.out 2>&1 &
CL=$!
sleep 4; docker start jt-journal >/dev/null; wait $CL
sed 's/^/   /' $T/client.out
J=$(root "cat /j/2*.jsonl")
ok "(g) outil, résultat et refus du garde arrivés après la panne" $(si "echo '$J' | grep -q '\"fil\":\"f8\",\"projet\":\"p8\",\"outil\":\"Write\"' && echo '$J' | grep -q '\"type\":\"resultat\",\"fil\":\"f8\"' && echo '$J' | grep -q 'secret refusé' && echo '$J' | grep -q tour_fin") "$(echo "$J" | tail -4 | cut -c1-160)"
ok "(g2) indisponibilité puis retour signalés dans l'activité" $(si "grep -q 'alerte : Journal externe indisponible' $T/client.out && grep -q 'de nouveau joignable' $T/client.out") ""
r=$(vf); ok "(g3) chaîne intacte à la fin" $(si "echo '$r' | grep -q '\"ok\":true'") "$r"
echo "TOTAL HÔTE : $P PASS, $E ECHEC"
