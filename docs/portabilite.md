# Portabilité de Jacquard (axe A13)

Jacquard tient dans **un seul dossier d'export**, se **réimporte** sur une autre machine avec une nouvelle identité, et
**ne tourne jamais à deux sur les mêmes données**. Les commandes passent par des **exécutants interchangeables**
(bac à sable du NAS, PC sous Windows, PC sous Ubuntu…), et un agent peut être enfermé dans un **sous-harnais** en
lecture seule.

## Racines logiques et profils de machine

Un chemin s'écrit `{racine:Suivi}/profil.md` au lieu de `/mnt/nas/Suivi/profil.md` ou `\\nas\donnees\Suivi\profil.md`.
Racines : `code`, `etat`, `comptes`, `Projets`, `Projets/jacquard`, `Suivi`, `Travail`, `Cours`, `Etudes`, `Brut`, `Administratif`.

`config/machines/<nom>.yaml` dit où est chaque racine :

| profil | machine |
|---|---|
| `nas` | conteneur `jacquard` du NAS (`/app`, `/app/data`, `/mnt/nas/<Racine>`) ; section `hote` = vue de l'hôte |
| `pc-windows` | PC sous Windows, NAS par `\\nas\donnees` |
| `pc-ubuntu` | le même PC sous Ubuntu, NAS monté en SMB sur `/mnt/nas` |
| `pc-essai` | copie locale complète (`{cible}\racines\…`) : essai sans toucher aux vraies données |
| `pc-docker` | essai dans Docker Desktop (non testé : Docker absent du PC) |

`server/chemins.mjs` est la seule traduction : `traduireChemin(root, chemin, 'pc-windows', 'pc-ubuntu')`.

## Exporter

```
node scripts/exporter.mjs --machine nas --sortie <dossier> [--avec-brut] [--avec-secrets] [--tar]
```
Ou dans Jacquard : `POST /api/portabilite/exporter` (compte principal, phrase retapée, sans secrets).

Contenu de `jacquard-export-AAAA-MM-JJ-hhmm/` :
- `manifest.json` (+ `manifest.sha256`) : version, commit, date, machine et racines source, sha256 de chaque fichier,
  compteurs (projets, conversations, messages, tâches, leçons, règles, empreinte de la mémoire) ;
- `code/jacquard.bundle` : le dépôt entier en git bundle ;
- `etat/` : `jacquard.db` copié par **l'API de sauvegarde SQLite** (connexion en lecture seule ; sessions retirées de la
  copie), instantanés, règles autorisées, compétences, versions… (pas `dumps/`, `work/`, ni le verrou) ;
- `config/` : tous les YAML traduits en racines logiques + `effectif.yaml` (tous les chemins de la config effective) ;
- `memoire/` : la racine Suivi entière + les fichiers de profil ; `projets/` + `depots/*.bundle` (historique git) ;
- `skills/` ; `brut/` seulement avec `--avec-brut` (archive des conversations, journaux).

Non exporté : `etat/conversations-recherche.db`, l'index de recherche des conversations. Il se reconstruit sur la
machine d'arrivée par la routine de capture des conversations (et il ne s'ouvre pas en lecture seule pendant que
Jacquard tourne).

**Secrets** : `comptes/` (.claude, .codex, .gemini, .jacquard), `.env`, clés et jetons sont **exclus**. Avec
`--avec-secrets`, ils vont dans `secrets.chiffre` (scrypt N=2^17 + AES-256-GCM), phrase demandée au terminal, jamais
écrite. Un **scanner** (clés sk-, ghp_, xox, AKIA, -----BEGIN … PRIVATE KEY, password=, jetons OAuth Google, JWT,
jetons Jacquard) passe sur tout l'export : s'il trouve du clair, l'export **échoue**, le dossier est retiré et un rapport
sans les valeurs est écrit. Limite : les bundles git sont compressés, leur historique n'est pas scanné.

Garde-fou : si un chemin de la config effective sort des racines du profil (ex. un vrai partage alors qu'on exporte
une instance d'essai), l'export est refusé.

### Export depuis le NAS sans arrêter Jacquard
Conteneur à part, tout en lecture seule, sans réseau ni comptes (ce qui a été fait pour E15) :
```
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges:true --user 1000:10 -e HOME=/tmp \
  --tmpfs /tmp:rw,size=2g \
  -v /volume1/docker/apps/jacquard/code:/app:ro -v /volume1/docker/apps/jacquard/etat:/app/data:ro \
  -v /volume1/@home/utilisateur/Projets/jacquard:/mnt/nas/Projets/jacquard:ro -v /volume1/@home/utilisateur/Suivi:/mnt/nas/Suivi:ro \
  -v <outil>:/outil:ro -v /volume1/docker/apps/jacquard/code/node_modules:/outil/node_modules:ro \
  --entrypoint sh jacquard:local -c 'node /outil/scripts/exporter.mjs --instance /app --machine nas --sortie /tmp/exp && tar -C /tmp/exp -cf - .' \
  | tar -x -C <dossier sur le PC>
```
(`<outil>` = copie de `scripts/exporter.mjs`, `server/portabilite.mjs`, `config/machines/`, `package.json` tant que
la branche n'est pas déployée ; ensuite, `node scripts/exporter.mjs` directement dans le conteneur.)

## Importer

```
node scripts/importer.mjs <export> --machine pc-essai --cible <dossier vide> [--code <dépôt>@<branche>] [--port 8445] [--avec-secrets]
```
1. vérifie `manifest.json` et le sha256 de **chaque** fichier (un seul octet changé → refus) ;
2. clone le code (bundle au commit exact, ou `--code`), restaure état, projets (+ historique git), mémoire à sa place ;
3. écrit `config/local.yaml` traduit pour la machine (et des `chemins` qui renvoient les anciens chemins enregistrés en
   base vers la destination) ; **refuse** si la config résultante pointe hors des racines de la destination (une valeur
   par défaut de `jacquard.yaml` ne peut pas faire écrire dans les vraies données) ;
4. nouvelle identité `etat/instance.json`, **routines et messagerie désactivées** (`fonctions`) ;
5. rapport `rapport-import.json` : mêmes projets, conversations, messages, tâches, mêmes empreintes de la mémoire.

## Une seule instance à la fois

`etat/instance.lock` : instance, hôte, pid, bail de 2 min renouvelé toutes les 30 s. Au démarrage, un bail valide d'un
autre processus fait **refuser** le démarrage (code 75). Un bail expiré (machine éteinte) ou un processus mort sur la
même machine est repris. Si une autre instance prend le verrou, celle-ci s'arrête.

Instance importée : `GET /api/instance` ; activer routines ou messagerie : `POST /api/instance/fonctions`
`{fonction: 'routines'|'messagerie', actif: true}` (compte principal, phrase retapée). Tant que c'est coupé : pas de
routines ni de réveils, pas de reprise des tâches ni des conversations d'avant, pas de Gmail ni de notifications.

Contrôle entre deux instances : `GET /api/portabilite/compteurs` (session, ou en local l'en-tête
`x-jacquard-controle` = `jeton_controle` de `instance.json`) ; compteurs et empreintes seulement, aucun contenu.

## Déplacer Jacquard

**NAS → PC (essai)** : export depuis le NAS (ci-dessus) → `importer.mjs … --machine pc-essai --cible Projets\jacquard-pc-essai`
→ `scripts\demarrer-pc.cmd` (port 8445, cmd + npm.cmd) → `scripts\arreter-pc.cmd`.

**NAS → PC (pour de bon)** : arrêter Jacquard sur le NAS (le verrou le garantit de toute façon), exporter, importer avec
`--machine pc-windows` (données sur le partage), activer routines et messagerie, pointer l'appli de bureau sur le PC.

**PC → NAS / retour** : même chemin à l'envers : `exporter.mjs --machine pc-windows`, copier l'export sur le NAS,
`importer.mjs … --machine nas --cible <nouveau dossier>` dans un conteneur, puis bascule des montages (à faire avec
L’utilisateur : jamais de remplacement à chaud du dossier en service).

## Exécutants interchangeables

`config/executeurs.yaml` : `nas-docker` (bac à sable), `pc-windows`, `pc-ubuntu`, `local` (désactivé pour les agents),
`cloud-claude` (plus tard). Capacités : gpu, cuda, rocm, ros2, blender, docker, internet, donnees_sensibles,
isolation. `server/executeurs.mjs` : une interface `lancer / etat / arreter / journal` (+ `executer`), choix par
capacités, par système (fiche du projet) et par priorité, avec repli si un exécutant ne répond pas. `executer_code`
passe par là ; hors bac à sable, **toujours une carte** d'accord. Le rôle → fournisseur (modèle) ne change pas.

## Sous-harnais

Plafond : `config/harnais.yaml`. Droits = intersection(parent, demande) ; **toute demande au-delà est refusée**, avec
toutes les raisons. Noyau figé dans le code : pas de docker.sock, pas de root, pas de privilèges ni de capacités, aucun
secret, aucun outil d'ordre de bourse, d'envoi ou de suppression. Exemple : `config/sous-harnais/bourse.yaml`.

```
node scripts/sous-harnais.mjs creer bourse --manifeste config/sous-harnais/bourse.yaml
node scripts/sous-harnais.mjs lancer bourse --hote-dir <dossier hôte> --racine "Projets/jacquard=/volume1/@home/utilisateur/Projets/jacquard" --ssh "utilisateur@nas.local -p 22 -i ~/.ssh/nas"
node scripts/sous-harnais.mjs verifier bourse --ssh …
node scripts/sous-harnais.mjs arreter bourse --ssh … --hote-dir <dossier hôte>
```
Conteneur `jacquard-sous-bourse` : `--read-only`, montages `:ro`, `--cap-drop ALL`, `no-new-privileges`, uid 1000,
`--network none`, mémoire/CPU/pids bornés, aucune variable d'environnement. Les agents ont l'outil
`creer_sous_harnais` (manifeste vérifié et écrit dans le projet) ; le lancement demande un exécutant avec docker, donc
L’utilisateur (Jacquard n'a pas docker.sock).

Sous Git Bash, mettre `MSYS_NO_PATHCONV=1` avant `--hote-dir` / `--racine` (sinon `/volume1/…` devient `C:/Program Files/Git/volume1/…`).

## Windows ↔ Ubuntu (robotique, double démarrage)

**Fait**
- Profils `pc-windows` et `pc-ubuntu` (même `machine_physique`, `os`, `shell`, `outils`) ; traduction unique
  `server/chemins.mjs`, testée (`scripts/test-chemins.mjs` : espaces, accents, séparateurs mélangés, casse Windows,
  préfixes trompeurs, aller-retour).
- Exécutants `pc-windows` et `pc-ubuntu` : l'appli (ou `scripts/agent-pc.mjs`, sans interface) annonce son système
  (`x-pc-os`) ; seul le système démarré est disponible, jamais les deux. Le choix tient compte de l'OS du projet.
- Fiche `environnement.yaml` par projet (`os` exigé ou `os_prefere`, ROS, outils, `installer/compiler/tester/lancer`
  par système, variables) : lue pour choisir l'exécutant et résumée à l'agent au début de chaque fil. Modèle :
  `docs/exemples/environnement-robotique.yaml` (ROS 2 Jazzy, colcon, CUDA).
- `scripts/installer-ubuntu.sh agent|instance` : montage SMB du NAS sur `/mnt/nas` (mot de passe demandé une fois,
  rangé en 600 dans `/etc/jacquard`), Node 24, clone Forgejo, profil `pc-ubuntu`, puis agent exécutant ou instance
  importée. Vérifié avec `bash -n` seulement (pas d'Ubuntu démarré ; shellcheck absent).

**Plus tard (décrit, pas fait)**
- Bouton « Déplacer vers… » (Windows ↔ Ubuntu ↔ NAS) sur un fil : commit + push du travail, fiche de passation
  (où on en est, commandes de la fiche d'environnement pour l'autre système), puis reprise sur l'autre OS.
- Choix appareil + dossier par fil (aujourd'hui : par capacités et par la fiche du projet).
- Synchronisation des réglages utilisateur (éditeur, raccourcis) entre les deux systèmes.
- Environnements identiques des deux côtés : devcontainer / conda / ROS en conteneur, dossiers de build locaux à
  chaque système (jamais de `build/` partagé sur le NAS).
- Lancer réellement `installer-ubuntu.sh` sur l'Ubuntu du PC et y faire tourner `test-chemins` et `agent-pc`.

## Tests

`node scripts/test-portabilite.mjs` (ne relance que ce qui a échoué ; `--tout` pour tout) : unitaires (scanner,
coffre, racines, verrou), aller-retour sur une instance factice (export → import → démarrage → mêmes compteurs par
l'API → 2e instance refusée), secrets (secret planté refusé, coffre), chemins, exécutants, sous-harnais, et les tests
existants `test-securite` et `test-capacites`.
