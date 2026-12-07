<p align="center"><img src="docs/images/logo.png" width="96" alt=""></p>

<h1 align="center">Jacquard</h1>

<p align="center"><b>Claude, ChatGPT et Gemini qui travaillent ensemble, pour vous, chez vous.</b><br>
Votre propre équipe d'IA sur votre PC ou votre NAS : un coordinateur qui range vos demandes en projets,<br>des agents qui avancent en parallèle (même la nuit), et une garde qui ne les laisse jamais agir en votre nom sans votre oui.</p>

<p align="center">
<img alt="Licence : AGPL-3.0" src="https://img.shields.io/badge/licence-AGPL--3.0-blue">
<img alt="Auto-hébergé" src="https://img.shields.io/badge/auto--h%C3%A9berg%C3%A9-NAS%20%C2%B7%20PC-2ea44f">
<img alt="Moteurs" src="https://img.shields.io/badge/moteurs-Claude%20Code%20%C2%B7%20Codex%20%C2%B7%20Gemini%20%C2%B7%20local-8a63d2">
<img alt="Sans clé API" src="https://img.shields.io/badge/cl%C3%A9%20API-inutile-orange">
<img alt="État" src="https://img.shields.io/badge/version-1.0%20d%C3%A9but-lightgrey">
</p>

<p align="center"><a href="README.md">English</a> · <b>Français</b> · <a href="docs/guide.fr.md">Guide</a> · <a href="AGENTS.md">Installer avec une IA</a></p>

![Jacquard sur ordinateur : le point de la semaine, projets et fils](docs/images/bureau-sombre.png)

## À quoi ça ressemble

- *« Fais-moi le point de la semaine sur mes projets. »* Un tableau, tous les projets, ce qui vous attend.
- *« Nettoie le régulateur PID de mon robot et écris le compte rendu. »* Un chef de projet lance deux fils en parallèle : l'un écrit le code, un autre moteur le relit, et vous recevez un vrai `.docx` à la fin.
- *« Réponds au club pour samedi. »* Le mail est **préparé, jamais envoyé** : une carte attend votre clic.
- Vous fermez l'ordinateur. Avec l'édition serveur, les fils continuent, et votre téléphone vous montre ce qui s'est terminé pendant la nuit.

## Télécharger

| Système | Fichier | Ensuite |
|---|---|---|
| Windows 10/11 | [`Jacquard-Setup-1.0.0.exe`](https://github.com/SHuttooo/jacquard/releases/latest) | Lancez-le. SmartScreen prévient car l'installeur n'est pas encore signé : *Informations complémentaires › Exécuter quand même*. |
| Ubuntu / Debian | [`jacquard_1.0.0_amd64.deb`](https://github.com/SHuttooo/jacquard/releases/latest) | `sudo apt install ./jacquard_1.0.0_amd64.deb` |
| Tout Linux | [`Jacquard-1.0.0.AppImage`](https://github.com/SHuttooo/jacquard/releases/latest) | `chmod +x Jacquard-1.0.0.AppImage` puis lancez-le. |

Connectez-vous ensuite une fois à l'outil en ligne de commande de votre abonnement (`claude`, `codex login` ou `agy`), ouvrez Jacquard et créez votre compte. Tout reste dans `~/Jacquard`.

## Ou l'essayer en 3 commandes (Docker)

```bash
git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
sh scripts/installer.sh            # Docker : dossiers, réglages, votre compte, démarrage
docker exec -it jacquard claude      # connexion unique à votre abonnement (ou : codex login --device-auth, agy)
```

Ouvrez `http://127.0.0.1:7777`. Plutôt l'appli de bureau, un NAS, ou laisser votre assistant IA s'en charger ? Voir [Installation rapide](#installation-rapide), l'[édition serveur maison](https://github.com/SHuttooo/jacquard-server) ou [AGENTS.md](AGENTS.md).

## Pourquoi Jacquard

La plupart des harnais d'agents sont faits pour un seul métier (écrire du code) et un seul fournisseur. Jacquard est fait pour être **votre** assistant : il tourne sur votre machine ou votre serveur maison, utilise les abonnements IA que vous payez déjà, et vous aide de mieux en mieux avec le temps.

- **Un orchestrateur, plusieurs chefs de projet.** Un coordinateur général reçoit chaque demande, confie chaque projet à son propre chef, qui lance des spécialistes. Tous les agents et sous-agents sont visibles dans le panneau Fils.
- **Un seul catalogue d'outils pour tous les moteurs.** Environ 140 outils MCP intégrés (fichiers et commandes, sous-fils, workflows, mémoire, cartes d'accord, Gmail/Agenda/Drive/Sheets, pilotage du PC et du navigateur, services du serveur maison, médias et bureautique), chargés à la demande comme la recherche d'outils de Claude Code. Le même catalogue est donné à Claude, Codex, Gemini et aux modèles locaux, derrière la même garde : un fil Codex ou Gemini a un harnais proche de Claude Code.
- **Moteurs interchangeables.** Claude (Claude Code), ChatGPT (Codex) et Gemini (Antigravity) sont pilotés par leurs outils officiels et vos abonnements, plus des modèles locaux (LM Studio, Ollama). Aucune API payée au jeton. Chaque tâche part vers le moteur adapté à sa taille ; s'il manque une capacité ou un quota, le travail part vers un moteur capable et Jacquard vous le dit.
- **Plusieurs IA sur le même travail.** Les changements importants peuvent être écrits par un moteur et relus par un autre.
- **Des rôles qu'on change projet par projet.** Une bibliothèque de rôles (coordinateur, chef de projet, codeur, planificateur, relecteur, auditeur…) en fichiers YAML ; chaque projet peut les surcharger ou en ajouter, les sous-projets en héritent, et un rôle composé n'a jamais plus de droits que sa base. La couche fournisseurs choisit ensuite le moteur.
- **Votre mémoire reste chez vous.** Un profil global et une mémoire par projet, en fichiers simples sur votre disque. Chaque fait peut porter un niveau de sensibilité ; le plus privé est fermé par défaut et ne s'ouvre que sur votre oui. Les conversations d'autres assistants peuvent être importées et cherchées.
- **Vit sur votre serveur, joignable partout.** Tourne 24 h/24 sur un NAS ou serveur maison (édition serveur) ou sur un seul PC (édition bureau), avec appli web mobile et notifications.
- **Une garde hors du modèle.** Toute action qui sort de votre machine (mail, publication, paiement…) exige votre clic ou votre phrase explicite. La garde et les fichiers protégés sont appliqués par le harnais, pas par le prompt, et l'agent ne peut pas les modifier.
- **De vrais livrables.** Word, Excel, PowerPoint, PDF, LaTeX, pages interactives, schémas, chacun vérifié sur un rendu avant de vous parvenir.
- **Auto-amélioration, en cours.** Chaque erreur ou refus devient une fiche pour *Jacquard Évolution*, qui prépare le correctif sur une branche isolée, lance les tests, le fait relire par un autre moteur et met en service les lots verts avec retour arrière automatique. La boucle fonctionne de bout en bout mais **n'est pas encore autonome** : un humain vérifie encore la plupart des lots.

| | Jacquard | Claude Code | Codex | Antigravity | Hermes Agent | OpenClaw |
|---|---|---|---|---|---|---|
| Modèles de plusieurs fournisseurs, par abonnement | ✅ | — | — | en partie | clés API | clés API |
| Mêmes outils et même garde pour tous les moteurs | ✅ | — | — | en partie | ✅ (API) | ✅ (API) |
| Bascule vers un moteur capable s'il manque un outil | ✅ | — | — | — | — | en partie |
| Coordinateur + chefs par projet | ✅ | en partie | en partie | en partie | en partie | en partie |
| Tourne 24 h/24 sur votre serveur | ✅ | en partie | en partie | en partie | ✅ | ✅ |
| Mémoire longue sur vous, stockée chez vous | ✅ | par dépôt | par machine | non documenté | ✅ | ✅ |
| Améliore son propre code | en cours | — | — | — | skills seulement | — |
| Garde appliquée hors du modèle | ✅ | ✅ | ✅ | en partie | en partie | en partie |

Jacquard ne cherche pas à battre Claude Code ou Codex sur le code brut : il s'en sert. Il veut être la couche qui les fait travailler ensemble, pour une personne, chez elle.

<p align="center"><img src="docs/images/bureau-clair.png" width="62%" alt="Un fil de travail en thème clair, avec un schéma"> <img src="docs/images/telephone.png" width="22%" alt="Jacquard sur téléphone"></p>

<sub>Captures prises sur une instance de démonstration remplie de données fictives (`node scripts/demo-captures.mjs`).</sub>

## Deux éditions, un seul code

| | **Jacquard** (ce dépôt) | **[Jacquard Server](https://github.com/SHuttooo/jacquard-server)** |
|---|---|---|
| Tourne sur | votre PC Windows ou Linux | Docker sur un NAS, un mini PC ou un Linux |
| Installation | un installeur | `./install.sh` |
| Disponible | quand l'ordinateur est allumé | tout le temps, aussi depuis le téléphone |
| En plus | | bac à sable pour le code des agents, services auto-hébergés (Immich, Paperless, Jellyfin…), guides par NAS |

Ce dépôt est aussi le **cœur** : tout le code est ici ; l'édition serveur en installe une version fixée.

## Architecture

```
 Téléphone / navigateur / appli de bureau (Electron)
                │  HTTPS (Tailscale ou réseau local)
                ▼
 ┌──────────── Serveur Jacquard (Node 24, Docker) ─────────────┐
 │  coordinateur · projets · fils · tâches vérifiées          │
 │  garde (crochet avant chaque outil) · journal infalsifiable│
 │  base SQLite + archive JSONL · MCP de Jacquard               │
 └──────┬──────────────┬──────────────┬──────────────┬────────┘
        ▼              ▼              ▼              ▼
   claude -p      codex exec     LM Studio /     bac à sable
   (Claude Code)  (ChatGPT)      Ollama (PC)     (code isolé)
```

Deux façons de le faire tourner :

- **Appli de bureau seule** : un installeur pour Windows, macOS ou Linux. L'appli embarque le serveur et le fait tourner sur votre ordinateur. Rien d'autre à préparer ; Jacquard travaille tant que l'ordinateur est allumé.
- **Serveur** : une machine allumée en permanence (NAS avec Docker, mini-PC, n'importe quel Linux), joignable depuis le téléphone. Le PC est alors optionnel : il apporte la carte graphique pour les modèles locaux et la dictée, et l'appli de bureau pour ouvrir des fichiers ou lancer des commandes sur ce PC, toujours sous le garde.

Détails : [docs/architecture.md](docs/architecture.md) · [docs/comment-ca-marche.md](docs/comment-ca-marche.md) · [docs/garde-v2.md](docs/garde-v2.md)

## Installation rapide

Dans tous les cas : un abonnement Claude (ou ChatGPT, ou des modèles locaux).

**Sur votre ordinateur seul (sans serveur).** Installez l'appli de votre système depuis la page Releases, ou fabriquez-la avec `npm install && npm run dist:win` (`dist:mac`, `dist:linux`). Installez [Claude Code](https://docs.anthropic.com/en/docs/claude-code) et lancez `claude` une fois pour vous connecter. Démarrez Jacquard : il s'installe dans `~/Jacquard` et vous fait créer votre compte.

**Sur un serveur (NAS, Docker).** Prenez l'[édition serveur maison](https://github.com/SHuttooo/jacquard-server) : `git clone` puis `./install.sh`. Pour faire tourner ce cœur seul avec Docker (Compose et 4 Go de mémoire libre) :

```bash
git clone https://github.com/SHuttooo/jacquard.git && cd jacquard
sh scripts/installer.sh                 # dossiers, réglages, jetons, compte administrateur, démarrage
docker exec -it jacquard claude           # connexion à votre compte Claude, une fois
```

L’installeur crée aussi votre compte administrateur. Ouvrez ensuite `http://127.0.0.1:7777` et connectez-vous. Guide complet, Windows et Linux, accès depuis le téléphone : [docs/installation.fr.md](docs/installation.fr.md).

Depuis les sources, sans Docker : `npm install && npm start` (Node 24 ou plus), ou `npm run desktop` pour la fenêtre de bureau.

## Moteurs

Jacquard n'a pas besoin de Claude Code : il marche avec le moteur que vous avez, et vous choisissez celui qu'il prend en premier (le **moteur principal**) à l'installation ou plus tard dans Réglages › Général. « Auto » prend le premier installé. Les autres moteurs installés restent en secours quand un quota est épuisé.

| Moteur | Abonnement | Ce que les agents peuvent faire aujourd'hui |
|---|---|---|
| Claude Code | Claude | tout : outils de Jacquard (fils, fichiers, accords, livrables), chaque action vérifiée par le garde |
| Antigravity | Google AI | outils de Jacquard par son serveur de fichiers, sous le garde. Désactivé tant que vous ne le choisissez pas (voir la remarque sur les conditions de Google plus bas) |
| Codex | ChatGPT | outils de Jacquard par son serveur MCP, sous le garde |
| Mistral Vibe | Le Chat Pro | à venir |
| LM Studio, Ollama | aucun (local) | une partie des outils de Jacquard ; seuls moteurs admis pour les projets sensibles |

Les agents n'ont accès à vos dossiers (`racines`) que par un moteur qui passe par le garde : Claude Code, Antigravity ou un modèle local.

## Configuration

Tout ce qui est propre à une installation est dans des fichiers que git ignore :

| Fichier | Contenu |
|---|---|
| `config/local.yaml` | vos dossiers (« racines ») et leurs droits, chemins de données, adresses des machines, fournisseurs |
| `deploy/nas/.env` | dossier de Jacquard, dossier de vos données, utilisateur, jetons |
| `config/machines/*.yaml` | profils de machines (NAS, PC Windows, PC Linux) et traduction des chemins entre elles |
| `config/fournisseurs.yaml` | les modèles disponibles et comment les lancer |
| `config/regles.yaml` | quel modèle pour quel rôle, et les règles du garde |

## Sécurité

- Le serveur n'écoute que sur `127.0.0.1` ; l'accès à distance passe par Tailscale (ou un autre VPN). Aucun port ouvert sur Internet.
- Conteneurs sans privilèges, profil seccomp, mémoire et processus limités ; le code des agents s'exécute dans un bac à sable sans Internet.
- Le garde (`server/garde.mjs`, `config/protege.yaml`) refuse ce qui sort du périmètre du projet, les commandes dangereuses, la lecture des secrets ; ce qui est sensible devient une carte « En attente de toi ».
- Journal des décisions du garde en ajout seul (service séparé).

Voir [SECURITY.md](SECURITY.md) pour signaler une faille.

## Limites (honnêtement)

- **Projet personnel, jeune et en français.** Conçu et testé par une seule personne sur un NAS et un PC Windows ; Linux est pris en charge mais moins éprouvé.
- **Conditions des fournisseurs.** Utiliser votre abonnement Claude via Claude Code pour vous-même est prévu par Anthropic ; proposer Jacquard à d'autres personnes demande une clé API à leur nom. La connexion Google via Antigravity par un outil tiers est contraire aux conditions de Google : elle reste **désactivée tant que vous ne la choisissez pas vous-même** comme moteur principal (installeur ou Réglages), à vos risques ; une clé AI Studio est la façon sûre d'utiliser Gemini.
- L'auto-amélioration (« Évolution ») est expérimentale : elle propose et teste, la mise en service reste à vous.
- **Le mode appli de bureau seule est neuf.** Essayé sous Linux ; les installeurs Windows et macOS sont fabriqués de la même façon mais pas encore essayés sur de vraies machines, et ils ne sont pas signés (votre système vous préviendra au premier lancement).
- Beaucoup de fonctions (dictée, modèles locaux, atelier médias) demandent du matériel ou des services en plus ; elles se désactivent proprement s'ils manquent.

## Contribuer

Voir [CONTRIBUTING.md](CONTRIBUTING.md). Les tests : `npm test` (serveur) et `npm run test:ui` (interface, Playwright).

## Licence

Double licence :

- **[AGPL-3.0](LICENSE)** pour tout le monde : vous pouvez utiliser, modifier et redistribuer Jacquard, mais une version modifiée proposée à d'autres (même en ligne) doit publier son code sous la même licence.
- **Licence commerciale disponible** pour intégrer Jacquard dans un produit ou un service fermé, ou pour une installation accompagnée : contactez l'auteur (via son profil GitHub).

Bibliothèques tierces incluses : Mermaid (MIT), KaTeX (MIT), voir [THIRD_PARTY.md](THIRD_PARTY.md).
