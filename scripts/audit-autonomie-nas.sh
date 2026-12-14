#!/bin/sh
# Sonde externe en lecture seule. Aucune requ?te au mod?le ou ? la sant? profonde.
# 0 = pr?requis pr?sents, 1 = d?gradation, 2 = service ou diagnostic indisponible.
set -u
base=/volume1/docker/apps/jacquard
ipc=$base/etat/superviseur-codex
niveau=0
etat() {
  printf '%s=%s\n' "$1" "$2"
  if [ "$3" -gt "$niveau" ]; then niveau=$3; fi
}
date -u '+utc=%Y-%m-%dT%H:%M:%SZ'
if sha=$(timeout 8 git -C "$base/code" rev-parse --verify HEAD 2>/dev/null) || sha=$(timeout 8 docker exec --user 1000:10 jacquard git -C /app rev-parse --verify HEAD 2>/dev/null); then
  etat revision_disque "$sha" 0
else etat revision_disque inconnue 1; fi
if sante=$(timeout 8 docker inspect --format '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}unknown{{end}}' jacquard 2>/dev/null); then
  case "$sante" in
    running/healthy) etat docker "$sante" 0 ;;
    running/*) etat docker "$sante" 1 ;;
    *) etat docker "$sante" 2 ;;
  esac
else etat docker inconnu 2; fi
if timeout 8 systemctl --user is-active --quiet superviseur-codex.service; then
  etat superviseur actif 0
else etat superviseur indisponible 1; fi
if [ -S "$ipc/socket" ] && [ ! -L "$ipc/socket" ]; then etat socket present 0
else etat socket absent 1; fi
if [ -f "$ipc/conversation" ] && [ ! -L "$ipc/conversation" ] && [ "$(wc -c < "$ipc/conversation")" -lt 64 ] && grep -qx actif "$ipc/conversation"; then
  etat indicateur_conversation actif 0
else etat indicateur_conversation absent_ou_invalide 1; fi
if cmd=$(timeout 8 systemctl --user show superviseur-codex.service -p ExecStart --value 2>/dev/null) && [ -n "$cmd" ]; then
  case "$cmd" in
    *chantiers.json*) etat configuration_chantiers declaree_non_testee 0 ;;
    *) etat configuration_chantiers non_detectee 1 ;;
  esac
else etat configuration_chantiers inconnue 1; fi
# Compteurs anonymes uniquement. Ne pas confondre Docker sain et fonctions disponibles.
if bilan=$(timeout 10 docker exec -i --user 1000:10 jacquard node --no-warnings - 2>/dev/null <<'JS'
const db = new (require('node:sqlite').DatabaseSync)('/app/data/jacquard.db', {readOnly:true, timeout:2000});
db.exec('PRAGMA query_only=ON; BEGIN');
const debut = new Date(Date.now() - 86400000).toISOString();
const fin = new Date().toISOString();
const req = db.prepare(`SELECT count(*) n, count(*) FILTER(WHERE ok=1) succes,
  count(*) FILTER(WHERE ok=0 AND erreur LIKE '%bwrap%') bac
  FROM runs WHERE provider='codex' AND kind=? AND started_at BETWEEN ? AND ?`);
for (const k of ['chat','tache','verification','contexte_projet']) {
  const {n, succes, bac} = req.get(k, debut, fin);
  const etat = succes === n ? 'succes' : succes === 0 ? 'aucun_succes' : 'succes_partiel';
  console.log('codex_24h_'+k+'='+(n ? etat+' '+succes+'/'+n+' bwrap='+bac : 'non_observe'));
}
db.close();
JS
); then
  printf '%s\n' "$bilan"
  case "$bilan" in
    *aucun_succes*|*succes_partiel*) etat historique_codex degrade 1 ;;
    *non_observe*) etat historique_codex partiel 0 ;;
    *) etat historique_codex observe 0 ;;
  esac
else etat historique_codex inconnu 1; fi
printf 'tour_reel=non_teste\ncode=%s\n' "$niveau"
exit "$niveau"
