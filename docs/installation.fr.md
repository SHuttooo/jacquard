# Installer Jacquard

<sub>[English](installation.md) · **Français**</sub>

Jacquard peut tourner de deux façons. Choisissez celle qui vous va ; on passe de l'une à l'autre plus tard (vos données sont un dossier qui se copie).

| | **Appli de bureau seule** | **Serveur (NAS, Docker)** |
|---|---|---|
| Pour | essayer Jacquard, ou un seul ordinateur utilisé tous les jours | une machine allumée en permanence, joignable de partout |
| Il faut | Windows, macOS ou Linux, et un moteur : abonnement Claude, ChatGPT ou Google AI, ou des modèles locaux | Docker, 4 Go de mémoire libre, un abonnement |
| Installation | un installeur, rien d'autre | `sh scripts/installer.sh` |
| Jacquard travaille | tant que l'ordinateur est allumé | tout le temps ; les agents continuent la nuit |
| Téléphone | non (ou via Tailscale, ordinateur allumé) | oui, via Tailscale |
| Bac à sable sans Internet, journal d'audit séparé | non : les commandes qui y tourneraient demandent votre accord | oui |

## Option A : appli de bureau seule (sans serveur)

L'appli embarque tout le serveur Jacquard et le fait tourner sur votre ordinateur, avec son propre Node.js. Rien d'autre à installer que l'outil en ligne de commande de votre abonnement.

1. **Récupérer l'appli.** Téléchargez l'installeur de votre système sur la page Releases du dépôt (`Jacquard-Setup-x.y.z.exe`, `Jacquard-x.y.z.dmg`, `Jacquard-x.y.z.AppImage` ou `.deb`), ou fabriquez-le :

   ```bash
   git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
   npm install
   npm run dist:win      # ou dist:mac, dist:linux  →  installeur dans dist/
   ```

   La fabrication demande Node 24 ou plus ; l'appli installée, non. Les installeurs ne sont pas encore signés : Windows SmartScreen et macOS Gatekeeper vous préviendront (macOS : clic droit sur l'appli, puis Ouvrir).

2. **Installer au moins un moteur et vous connecter, une fois**, dans un terminal. Un seul suffit ; Jacquard prend ceux qu'il trouve :
   - Claude : installez [Claude Code](https://docs.anthropic.com/en/docs/claude-code) selon son guide officiel, puis lancez `claude` et connectez-vous à votre compte Claude.
   - ChatGPT : installez Codex CLI, puis `codex login`.
   - Google AI : installez Antigravity CLI, lancez `agy` et connectez-vous, puis choisissez-le comme moteur principal dans Réglages › Général (lisez d'abord la remarque sur les conditions de Google dans le README).
   - Modèles locaux : LM Studio ou Ollama sur le même ordinateur sont trouvés tout seuls.

   Le **moteur principal** (celui utilisé en premier) est « Auto » par défaut : Claude Code s'il est installé, sinon Codex, sinon les modèles locaux. Antigravity n'est utilisé que si vous le choisissez. À changer dans Réglages › Général.

3. **Lancer Jacquard.** Au premier lancement, l'appli installe Jacquard dans un dossier `Jacquard` de votre dossier personnel (`C:\Users\vous\Jacquard`, `/Users/vous/Jacquard`, `/home/vous/Jacquard`), le démarre et ouvre la fenêtre. Créez votre compte administrateur (nom, identifiant, phrase de passe d'au moins 10 caractères) et c'est parti.

Où sont les choses :

- `~/Jacquard/data/` : base, archive des conversations, projets. C'est ce dossier qu'il faut sauvegarder.
- `~/Jacquard/config/local.yaml` : vos réglages (langue, dossiers visibles par les agents, fournisseurs). Les mises à jour n'y touchent jamais.
- L'appli vit dans la zone de notification (barre des menus sur macOS) : fermer la fenêtre laisse Jacquard tourner ; **Quit** l'arrête.
- Pour un autre dossier, définissez la variable d'environnement `JACQUARD_HOME` avant de lancer l'appli.

Mettre à jour : installez la nouvelle version par-dessus. Au démarrage suivant, l'appli remplace le code dans `~/Jacquard` et garde `data/`, `comptes/` et `config/local.yaml`.

Jacquard tourne déjà sur un serveur ? Mettez `url_bureau: https://votre-serveur.votre-tailnet.ts.net:8444` dans `~/Jacquard/config/local.yaml` (ou la variable `JACQUARD_URL`) : l'appli devient une fenêtre vers ce serveur et ne lance rien sur l'ordinateur.

## Option B : serveur (NAS, mini-PC, machine Linux)

Jacquard tourne comme un petit serveur sur une machine allumée en permanence, et on l'utilise depuis un navigateur, son téléphone ou l'appli de bureau.

### Ce qu'il faut

- **Docker** avec Compose v2 (Docker Engine sous Linux, Docker Desktop sous Windows ou macOS, ou l'application Docker de votre NAS).
- **Un moteur** au moins : un abonnement Claude (Claude Code), ChatGPT (Codex) ou Google AI (Antigravity), ou des modèles locaux (LM Studio, Ollama). L'installeur demande lequel Jacquard prend en premier ; Claude Code et Codex sont dans l'image, Antigravity est ajouté si vous le choisissez.
- 4 Go de mémoire libre et environ 3 Go de disque pour l'image.

### 1. Installer (Linux, NAS, WSL2, macOS)

```bash
git clone https://github.com/SHuttooo/jacquard.git
cd jacquard
sh scripts/installer.sh
```

L'installeur ne remplace jamais un fichier existant ; on peut le relancer sans risque. Il :

1. vérifie Docker et Compose ;
2. crée les dossiers `data/` (base, archive, projets), `comptes/` (connexions aux abonnements), `journal/`, `secrets/` et `donnees/` (vos fichiers) ;
3. écrit `deploy/docker/.env` (votre utilisateur, un jeton au hasard pour le bac à sable) et `config/local.yaml` ;
4. crée les jetons du journal du garde dans `secrets/` ;
5. construit l'image et démarre trois conteneurs : `jacquard`, `jacquard-bac-a-sable` (exécution de code sans Internet) et `jacquard-journal` (journal en ajout seul).

Pour préparer sans démarrer : `sh scripts/installer.sh --preparer`.

#### Sous Windows

Installez Docker Desktop (moteur WSL2), puis dans un terminal **WSL** (Ubuntu) : mêmes commandes que ci-dessus. Clonez le dépôt dans le système de fichiers Linux (`~/jacquard`), pas dans `C:\`, pour de bonnes performances.

### 2. Connecter vos abonnements (une fois)

```bash
docker exec -it jacquard claude                      # Claude
docker exec -it jacquard codex login --device-auth   # ChatGPT
docker exec -it jacquard agy                         # Google AI (si vous avez choisi Antigravity)
```

Un seul suffit. Le moteur principal se change à tout moment dans Réglages › Général (ou `config/local.yaml › jacquard › moteur_principal`).

Les connexions sont gardées dans `comptes/`, hors du dépôt. Jacquard lance ces outils tels quels, avec votre compte : il n'utilise aucune clé API payante.

### 3. Premier lancement

L’installeur vous a demandé votre nom, un identifiant et une phrase de passe (10 caractères au moins) : c’est votre compte administrateur. Ouvrez `http://127.0.0.1:7777` et connectez-vous. Ensuite :

- **Qui vous êtes** : écrivez quelques lignes dans `data/suivi/profil.md` ; elles sont données aux agents (sauf dans un fil incognito).
- **Vos dossiers** : mettez-les dans `donnees/` (ou pointez `DOSSIER_DONNEES` de `deploy/docker/.env` vers un dossier existant), puis listez dans `config/local.yaml › racines` ceux que les agents peuvent voir, avec leur droit :
  - `lecture` : les agents lisent ;
  - `ecriture` : ils lisent et écrivent (jamais de suppression, une copie est gardée avant chaque modification) ;
  - `sur_accord` : ils voient les noms ; lire un fichier vous demande votre accord.
- Redémarrez après un changement de `.env` : `docker compose -f deploy/docker/docker-compose.yml up -d`. `config/local.yaml` est relu à chaud pour la plupart des réglages.

### 4. Depuis le téléphone (facultatif)

Jacquard n'écoute que sur `127.0.0.1` : rien n'est ouvert sur le réseau. Pour y accéder depuis ailleurs, le plus simple est [Tailscale](https://tailscale.com) sur le serveur :

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:7777
```

Ajoutez l'adresse obtenue (`mon-serveur.mon-tailnet.ts.net:8444`) à `config/local.yaml › jacquard › hotes_autorises`, puis ouvrez-la sur le téléphone et « Ajouter à l'écran d'accueil ».

N'exposez pas Jacquard directement sur Internet.

### 5. Le PC (facultatif)

Un PC (Windows ou Linux) du réseau peut apporter :

- **des modèles locaux** : LM Studio ou Ollama, à déclarer dans `config/local.yaml › fournisseurs` (adresse du PC) ;
- **la dictée** rapide sur sa carte graphique (`scripts/pc-whisper.ps1`, puis `WHISPER_URL` dans `.env`) ;
- **l'appli de bureau** (Electron) : `npm install` puis `npm run desktop`, ou un installeur Windows avec `npm run dist`. Elle permet à Jacquard d'ouvrir un fichier ou de lancer une commande sur ce PC, toujours sous le garde et à votre demande.

Les profils de machines et la traduction des chemins entre elles sont dans `config/machines/` (`pc-windows.yaml`, `pc-ubuntu.yaml`, `nas.yaml`).

### Depuis les sources, sans Docker

Node 24 ou plus :

```bash
npm install
npm start          # http://127.0.0.1:7777
```

Sans Docker, il n'y a ni bac à sable ni journal séparé (comme avec l'appli de bureau). `npm run desktop` ouvre la même chose dans la fenêtre de bureau.

## Mettre à jour

Appli de bureau : installez la nouvelle version par-dessus (voir Option A). Serveur :

```bash
git pull
docker compose -f deploy/docker/docker-compose.yml up -d --build
```

## Désinstaller

Appli de bureau : désinstallez-la comme toute appli, puis supprimez `~/Jacquard` pour effacer vos données. Serveur :

```bash
docker compose -f deploy/docker/docker-compose.yml down
```

Vos données restent dans `data/`, `comptes/`, `journal/` et `donnees/` ; supprimez ces dossiers vous-même si vous voulez tout effacer.

## En cas de souci

- L'appli de bureau ne démarre pas : la fenêtre d'erreur donne la raison et le dossier de Jacquard. Lancez-la depuis un terminal pour voir le journal du serveur (`Jacquard.exe`, `/Applications/Jacquard.app/Contents/MacOS/Jacquard`, `./Jacquard-x.y.z.AppImage`). Le port 7777 doit être libre.
- Un moteur affiché « non connecté » : lancez sa connexion une fois dans un terminal (`claude`, `codex login`, `agy`), puis redémarrez le serveur depuis le menu de la zone de notification.
- « Aucun moteur installé » dans Réglages › Général : installez un des moteurs ci-dessus, ou lancez LM Studio.

- `docker logs jacquard` : journal du serveur.
- `curl http://127.0.0.1:7777/healthz` : santé.
- Un fournisseur grisé dans le sélecteur de modèle : il n'est pas connecté (étape 2) ou son quota est atteint ; Jacquard bascule seul sur un autre.
