#!/bin/sh
# Suite complète des tests (scripts/test-*.mjs) d'une branche, dans un conteneur jetable (clone en mémoire), sur l'hôte NAS.
#   sh scripts/banc-reel/suite.sh <branche> [tests…]   → etat/banc-nuit/suite-<branche>-<commit>/_resume.txt
# Les tests qui demandent un vrai agent (connexion Claude) passent par le banc réel, pas par ici.
J=/volume1/docker/apps/jacquard
B=${1:-nuit/banc-reel}; shift
C=$(docker run --rm --user 1000:10 -e HOME=/tmp -v $J/code:/app -v $J/etat:/app/data --entrypoint git jacquard:local -C /app rev-parse --short "$B")
OUT=$J/etat/banc-nuit/suite-$(echo $B | tr / -)-$C
mkdir -p $OUT
# Une seule charge lourde à la fois sur le NAS (scripts/lourd.sh : verrou, plafonds, basse priorité). Mémoire 4g ici :
# le tmpfs /work (3g au plus) est compté dans la mémoire du conteneur.
LOURD_MEMOIRE=${LOURD_MEMOIRE:-4g} sh "$(dirname "$0")/../lourd.sh" docker --nom "suite de tests $B" -- \
  --name banc-suite --user 1000:10 -e HOME=/tmp -e JACQUARD_TEST_DEMARRAGE_S=90 --tmpfs /work:size=3g,exec \
  -v $J/code:/app:ro -v $OUT:/out -v $J/etat/tests-garde-suite/run-tests.sh:/run-tests.sh:ro --network none \
  --entrypoint sh jacquard:local -c "cd /tmp && W=/work/w sh /run-tests.sh $B /out $*"
echo "$OUT"
grep -c 'rc=0' $OUT/_resume.txt; grep -v 'rc=0' $OUT/_resume.txt
