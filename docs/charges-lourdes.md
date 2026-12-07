# Charges lourdes sur le NAS : une à la fois

Le 01/12 à 16h47, le NAS s'est figé : plusieurs suites de tests Chromium, des déploiements et ~115 connexions SSH en
même temps. Depuis, toute charge lourde passe par `scripts/lourd.sh`.

## Ce que fait `scripts/lourd.sh`

- **Verrou commun** `etat/lourd.lock` (vu `/app/data/lourd.lock` depuis un conteneur qui monte `etat/` : même fichier,
  même verrou). Une charge lourde attend son tour jusqu'à 30 min (`LOURD_ATTENTE`), puis abandonne avec un message clair
  et le code 75. Rien n'est lancé en cas d'abandon.
- **Qui tient le verrou** : `etat/lourd.lock.qui` (chantier, heure, PID). `sh scripts/lourd.sh qui` l'affiche.
- **Basse priorité** : `nice -n 10 ionice -c3`.
- **Conteneurs de test plafonnés** (`lourd.sh docker`) : `--rm --memory 3g --memory-swap 3g --cpus 2 --pids-limit 512`
  et `--network none` (sauf `--network` donné). Réglable : `LOURD_MEMOIRE`, `LOURD_SWAP`, `LOURD_CPUS`, `LOURD_PIDS`.
- **Pas de double verrou** : les commandes lancées reçoivent `LOURD_VERROU_TENU=1` ; un script lourd appelé par un autre
  (ex. `lancer.sh` depuis `essai-evolution.sh`) ne se bloque pas sur lui-même.

## Usage

```sh
# une commande quelconque (suite de tests, explorateur…)
sh /volume1/docker/apps/jacquard/code/scripts/lourd.sh --nom "mon-chantier tests" -- sh etat/chantiers/x-tests.sh

# un conteneur de test : on donne seulement les arguments de « docker run »
sh /volume1/docker/apps/jacquard/code/scripts/lourd.sh docker --nom "mon-chantier" -- \
  --user 1000:10 -v ...:/app:ro --tmpfs /work:size=1g,exec --entrypoint sh jacquard:local -c "..."
```

## Déjà branché

| Point d'entrée | Comment |
| --- | --- |
| `scripts/banc-reel/suite.sh` | conteneur de la suite via `lourd.sh docker` (mémoire 4g : le tmpfs /work compte dedans) |
| `scripts/banc-reel/lancer.sh` (nuit, demandes, essai) | tout le banc sous le verrou ; robot Chromium plafonné ; instance `--cpus 2` |
| `scripts/banc-reel/essai-evolution.sh` | tout l'essai sous un seul verrou ; conteneur de l'agent plafonné |
| `deploy/atelier-medias/test-jacquard.sh`, `test/journal/jt-run.sh` | sous le verrou |
| `deploy/nas/maj.sh` | reconstruction de l'image sous le verrou ; `auto` ne redémarre pas pendant une charge lourde (repasse la minute suivante) et tient le verrou pendant le redémarrage et le contrôle de santé |
| `server/promotion.mjs` (« Appliquer ») | tests et essai de démarrage sur copie sous le verrou (les 30 s de l'essai comptent une fois le verrou pris) |

## Pas versionné

Les scripts écrits à la main dans `etat/` (`etat/chantiers/*-tests.sh`, `explorateur-*.sh`, `.essais/tous.sh`,
`etat/banc-nuit/*-tests.sh`) ne sont pas dans le dépôt : il faut les **lancer** par `lourd.sh` (première ligne
ci-dessus), ou y remplacer `docker run` par `sh …/scripts/lourd.sh docker --nom … --`.
