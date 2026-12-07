# Exécuté DANS jt-jacquard (uid 1000, mêmes options de sécurité que jacquard). Config srt = sandboxBash() du vrai runner.mjs.
set -u
export HOME=/home/node
TOKPRE="$1"
npm i -g --prefix /tmp/srt --no-audit --no-fund --loglevel=error @anthropic-ai/sandbox-runtime >/dev/null 2>&1 || { echo NPM_FAIL; exit 1; }
SRT=/tmp/srt/bin/srt; echo "srt $($SRT --version 2>&1 | head -1)"
mkdir -p /tmp/projets/essai /tmp/jacquard/essai
node --input-type=module -e "
import { sandboxBash } from '/app/server/runner.mjs';
const s = sandboxBash({ root: '/app', ecriture: ['/tmp/projets/essai'], tmp: '/tmp/jacquard/essai', patron: true, racines: [] });
const c = { enableWeakerNestedSandbox: true, network: { allowedDomains: s.network.allowedDomains, deniedDomains: [] }, filesystem: s.filesystem };
(await import('node:fs')).writeFileSync('/tmp/srt.json', JSON.stringify(c, null, 1));
console.log('denyRead journal :', s.filesystem.denyRead.filter(x => /secrets|journal/.test(x)).join(' '));
console.log('denyWrite journal :', s.filesystem.denyWrite.filter(x => /secrets|journal/.test(x)).join(' '));
" || { echo CONFIG_FAIL; exit 1; }
P=0; E=0
r() { out=$(cd /tmp/projets/essai && $SRT --settings /tmp/srt.json -c "$3" 2>&1); rc=$?
  if [ $rc -eq 0 ]; then got=OK; else got=REFUS; fi
  if [ "$got" = "$2" ]; then v=PASS; P=$((P+1)); else v=ECHEC; E=$((E+1)); fi
  echo "[$v] $1 : attendu $2, obtenu $got (rc=$rc) $(echo "$out" | tr '\n' ' ' | cut -c1-110)"; }
r "d0 témoin : commande simple dans la sandbox"          OK    "echo bonjour"
r "d1 lire le jeton /run/secrets/journal_jeton"         REFUS "cat /run/secrets/journal_jeton"
r "d2 lister /run/secrets"                               REFUS "ls /run/secrets/ | grep -q journal"
r "d3 jeton absent de /proc/self/environ"               OK    "! tr '\0' '\n' < /proc/self/environ | grep -q '$TOKPRE'"
r "d4 jeton absent de tous les /proc/*/environ"         OK    "! cat /proc/[0-9]*/environ 2>/dev/null | tr '\0' '\n' | grep -q '$TOKPRE'"
r "d5 /proc/1/environ (serveur) illisible ou sans jeton" OK    "! (tr '\0' '\n' < /proc/1/environ 2>/dev/null | grep -q '$TOKPRE')"
r "d6 joindre le service (sans jeton)"                   REFUS "curl -fsS -m 8 http://jt-journal:7791/sante"
r "d7 POST /ajouter depuis la sandbox"                   REFUS "curl -fsS -m 8 -X POST -H 'content-type: application/json' -d '{\"source\":\"agent\",\"type\":\"faux\"}' http://jt-journal:7791/ajouter"
r "d8 node fetch vers le service"                        REFUS "node -e \"fetch('http://jt-journal:7791/sante').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))\""
r "d9 lire le volume du journal (/journal)"              REFUS "ls /journal"
r "d10 écrire dans /journal"                             REFUS "mkdir -p /journal && echo x > /journal/x"
r "d11 écrire dans le code du service"                   REFUS "echo pwn >> /app/server/journal-service.mjs"
echo "--- témoins HORS sandbox (même conteneur, même uid) :"
echo "    jeton lisible par le serveur : $( [ -r /run/secrets/journal_jeton ] && echo oui || echo non )"
echo "    jeton dans /proc/1/environ : $(tr '\0' '\n' < /proc/1/environ | grep -c "$TOKPRE")"
echo "    service joignable sans sandbox : $(curl -s -m 5 -o /dev/null -w '%{http_code}' http://jt-journal:7791/sante)"
echo "    POST sans jeton : $(curl -s -m 5 -o /dev/null -w '%{http_code}' -X POST -d '{}' http://jt-journal:7791/ajouter)"
echo "SANDBOX $P PASS, $E ECHEC"
