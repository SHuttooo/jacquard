# Journal infalsifiable des actions des agents

Exigence (26/11) : aucun agent ne peut écrire, modifier ni supprimer le journal de ses propres actions ; ce qui enregistre
tout est un système à part.

## Principe

| Pièce | Rôle |
|---|---|
| `server/journal-service.mjs` (conteneur **jacquard-journal**) | Seul à écrire le journal. Utilisateur 1001 (pas celui de Jacquard), système en lecture seule, `cap_drop ALL`, `no-new-privileges`, 256 Mo. Son volume `${DOSSIER_JACQUARD}/journal` n'est monté **que** dans ce conteneur. |
| `server/journal-externe.mjs` (dans jacquard) | Envoie au service ce que le serveur voit dans le flux de la CLI (stream-json, via `runner.bus`) : appels d'outils et résultats (résumés), permissions, débuts et fins de tour, pauses du filet ; suit `garde-refus.jsonl`, `garde-demandes.jsonl`, `garde-decisions.jsonl`. Ne bloque jamais : file en mémoire (20 000 lignes), nouvel essai (1 s → 60 s), indisponibilité et retour notés dans l'activité. |
| `deploy/nas/journal-ancre.sh` (hôte) | Copie `ancres.jsonl` hors des montages de Jacquard, vérifie qu'il ne fait que croître, demande `/verifier`. |

Réseau : `journal` (interne) relie jacquard et jacquard-journal ; le bac à sable (`bac`) n'y est pas. Les commandes Bash des
agents passent par la sandbox (bubblewrap) dont le réseau ne sort que vers npm, PyPI et GitHub : le service est
injoignable depuis un agent.

Jetons : deux fichiers, `${DOSSIER_JACQUARD}/secrets/journal-jeton` (ajout) et `journal-jeton-lecture` (lecture), montés
en `/run/secrets/…` (secrets Compose). Jamais en variable d'environnement : les CLI des agents héritent de l'environnement
du serveur (`proc.mjs`), donc `env` dans une commande d'agent l'afficherait. `/run/secrets`, `/journal` et le fichier du
jeton sont en `denyRead` et `denyWrite` dans la sandbox (`JOURNAL_INTERDIT`, `server/runner.mjs`). Le jeton de lecture
n'est monté que dans jacquard-journal.

Les deux fichiers de code sont montés en lecture seule dans jacquard (comme `garde.mjs`) : un agent ne peut pas les
modifier pour la prochaine mise en route. Ils sont dans `MONTES_LECTURE_SEULE` (`server/mises-a-jour.mjs`) : une mise à jour
qui les touche se fait depuis l'hôte (`deploy/nas/maj.sh`).

## API (port 7791, en-tête `x-journal-jeton`)

- `POST /ajouter` (jeton d'ajout) : `{ source, type, fil, projet, outil, entree, resultat, decision, donnees }` ou
  `{ lignes: [ … ] }` (200 au plus). `source` et `type` obligatoires. `entree` et `resultat` tronqués à 4 Ko, `donnees`
  à 8 Ko. Tout `seq`, `at`, `hash`, `hash_precedent` envoyé est ignoré ; l'heure du client va dans `at_client`.
- `GET /verifier` (jeton d'ajout ou de lecture) : recalcule toute la chaîne et les ancres ;
  `{ ok, lignes, derniere: { seq, hash }, fichiers, cassure: { fichier, ligne, seq, raison } | null, ancres: { total, ok, erreurs } }`.
- `GET /lire?depuis=<seq>&limite=<n>` (jeton de lecture seulement).
- `GET /sante` (sans jeton) : `{ ok: true }`.
- Aucune route ne modifie ni ne supprime (PUT, DELETE, PATCH → 404).

Une ligne : `{ seq, at, source, type, fil, projet, outil, entree, resultat, decision, donnees, at_client, hash_precedent, hash }`,
`hash = sha256(JSON de la ligne sans hash)`. Un fichier par jour (heure de Paris) `AAAA-MM-JJ.jsonl` (droits 600), la
chaîne continue d'un jour à l'autre. `ancres.jsonl` (644, dossier 711 : lisible depuis l'hôte) reçoit `{ at, seq, hash }`
au démarrage, à l'arrêt, toutes les heures et au changement de jour. Au démarrage, le service vérifie tout et écrit une
ligne `demarrage` (`chaine_ok` ou `chaine_cassee` avec la position).

Ce que la chaîne détecte : ligne modifiée (hash), ligne modifiée avec hash recalculé (la suivante ne s'enchaîne plus),
ligne supprimée ou insérée (numéro), fin supprimée (ancres, d'où la copie hors des montages). Ce qu'elle ne peut pas
empêcher : un administrateur du NAS qui réécrit TOUT le journal et les ancres ; la copie des ancres ailleurs (et plus tard
hors du NAS) est là pour ça.

## Mise en service (une fois, sur le NAS, par l’utilisateur)

```sh
cd /volume1/docker/apps/jacquard/code/deploy/nas
J=/volume1/docker/apps/jacquard
# 1. dossier du journal, à l'utilisateur 1001 seulement
docker run --rm --user 0 -v $J:/j --entrypoint sh jacquard:local -c 'mkdir -p /j/journal && chown 1001:1001 /j/journal && chmod 700 /j/journal'
# 2. deux jetons différents, en fichiers (pas dans .env)
mkdir -p $J/secrets && chmod 755 $J/secrets
openssl rand -hex 32 | tr -d '\n' > $J/secrets/journal-jeton
openssl rand -hex 32 | tr -d '\n' > $J/secrets/journal-jeton-lecture
chmod 644 $J/secrets/journal-jeton $J/secrets/journal-jeton-lecture
# 3. démarrer le journal, puis recréer jacquard (réseau, secret, montages en lecture seule)
docker compose up -d jacquard-journal
docker compose up -d jacquard
docker logs jacquard 2>&1 | grep 'journal externe'     # « journal externe : actif (http://jacquard-journal:7791) »
# 4. copie des ancres : Planificateur de tâches du NAS, toutes les heures
bash $J/code/deploy/nas/journal-ancre.sh             # copie dans /volume1/docker/apps/jacquard-journal-ancres
```

Sans fichier de jeton, jacquard démarre normalement et l'écrit dans son journal (« journal externe : désactivé »).

## Tests (26/11, NAS, conteneurs jetables jt-*)

`test/journal/jt-run.sh` (hôte du NAS) : 27/27 ; `test/journal/jt-sandbox.sh` (srt 0.0.83, configuration produite par
`sandboxBash()` du runner, mêmes options de sécurité que jacquard) : 12/12. Voir le rapport du commit.
