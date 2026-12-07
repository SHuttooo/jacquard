# Le guide de Jacquard

[English](guide.md) · **Français**

Ce guide s'adresse à tout le monde, développeur ou non. Il explique ce qu'est Jacquard, quelle édition choisir, comment l'installer et comment s'en servir au quotidien. Toutes les captures viennent d'une instance de démonstration remplie de données fictives.

---

## 1. Ce qu'est Jacquard

Jacquard est un **assistant qui fait travailler une équipe d'agents IA pour vous, sur votre propre machine**.

Vous écrivez ce que vous voulez, avec vos mots. Jacquard range la demande dans le bon projet, lance un ou plusieurs agents, les suit, et revient avec le résultat. Tout ce qui sort de votre machine (un mail, une publication, un paiement) attend votre clic.

Il n'apporte pas sa propre IA. Il **pilote les abonnements que vous avez déjà** (Claude, ChatGPT, Google AI) par leurs outils officiels en ligne de commande, ou des modèles locaux sur votre ordinateur. Aucune clé d'API à acheter.

![Une conversation dans Jacquard : le point de la semaine sur des projets fictifs](images/bureau-sombre.png)

### Le nom

En 1804, à Lyon, Joseph-Marie Jacquard construit un métier à tisser qui tisse des centaines de fils à la fois en suivant un programme perforé sur des cartes : l'une des premières machines programmables. Jacquard fait la même chose avec vos **fils de travail**.

### Ce qui le rend différent

| | |
|---|---|
| **Un garde écrit en code** | Chaque action de chaque agent (lire un fichier, lancer une commande, aller sur Internet) est vérifiée par un programme, pas par une consigne polie. Un modèle ne peut pas le convaincre de fermer les yeux. |
| **Vous validez ce qui compte** | Envoyer, publier, payer, supprimer : les agents préparent, vous décidez sur une carte. Le texte d'une IA ne vaut jamais votre accord. |
| **Votre historique reste à vous** | Conversations, fichiers et mémoire vivent dans une base sur votre machine. Rien n'est envoyé à un serveur Jacquard : il n'y en a pas. |
| **Plusieurs IA, un seul endroit** | Claude, ChatGPT, Gemini et des modèles locaux côte à côte. Quand l'un n'a plus de quota, le suivant prend le relais. |
| **Du travail en parallèle** | Plusieurs fils avancent en même temps, chacun avec son agent, et vous les voyez tous. |

---

## 2. Quelle édition ?

Jacquard existe en deux éditions. **Même programme, mêmes fonctions** : seul l'endroit où il tourne change.

```mermaid
flowchart LR
    Q{Avez-vous une machine<br/>allumée en permanence ?<br/>NAS, mini PC, serveur Linux}
    Q -- Non --> D[<b>Jacquard</b><br/>appli de bureau<br/>Windows · Linux]
    Q -- Oui --> S[<b>Jacquard Server</b><br/>Docker sur votre NAS<br/>+ accès téléphone]
```

| | **Jacquard** (ce dépôt) | **[Jacquard Server](https://github.com/SHuttooo/jacquard-server)** |
|---|---|---|
| Pour | toute personne avec un ordinateur | les personnes avec un NAS ou un serveur maison |
| Tourne sur | votre PC Windows ou Linux | Docker sur un NAS, un mini PC ou un Linux |
| Installation | un installeur, double-clic | une commande : `./install.sh` |
| Disponible | quand l'ordinateur est allumé | tout le temps |
| Depuis le téléphone | non | oui, par Tailscale |
| Bac à sable pour le code des agents | non (les commandes demandent votre accord) | oui, conteneur isolé sans Internet |
| Services auto-hébergés (photos, documents, médias) | non | oui : Immich, Paperless, Jellyfin et d'autres |

Vous hésitez ? **Commencez par l'appli de bureau.** Vous pourrez passer à l'édition serveur plus tard en gardant vos données.

---

## 3. Avant de commencer

Il vous faut **un moteur**, au moins :

| Moteur | Ce qu'il faut | Coût |
|---|---|---|
| Claude Code | un abonnement Claude Pro ou Max | votre abonnement actuel |
| Codex | un abonnement ChatGPT Plus ou Pro | votre abonnement actuel |
| Antigravity | un abonnement Google AI (désactivé par défaut, voir le README) | votre abonnement actuel |
| LM Studio ou Ollama | un ordinateur avec une bonne carte graphique | gratuit |

---

## 4. Installer l'appli de bureau

```mermaid
flowchart LR
    A[1. Installer<br/>l'appli] --> B[2. Installer l'outil<br/>de votre abonnement] --> C[3. Se connecter<br/>une fois] --> D[4. Lancer Jacquard<br/>et créer son compte]
```

1. **Installez l'appli.** Téléchargez l'installeur de votre système sur la page *Releases* et ouvrez-le. Windows peut prévenir que l'éditeur est inconnu : choisissez *Informations complémentaires › Exécuter quand même*.
2. **Installez l'outil de votre abonnement**, par exemple Claude Code (voir les instructions d'Anthropic), ou lancez LM Studio.
3. **Connectez-vous une fois** dans un terminal : `claude` (ou `codex login`). Jacquard réutilise cette connexion ; il ne voit jamais votre mot de passe.
4. **Lancez Jacquard.** Il s'installe dans un dossier `Jacquard` de votre dossier personnel et vous fait créer votre compte : un nom, un identifiant et une phrase secrète d'au moins 10 caractères.

C'est tout. Pour installer sur un NAS ou un serveur, suivez le guide de [Jacquard Server](https://github.com/SHuttooo/jacquard-server).

---

## 5. Vos cinq premières minutes

### Dites qui vous êtes

Ouvrez le fichier `suivi/profil.md` de votre dossier Jacquard (`data/suivi/profil.md` sur un serveur) et écrivez quelques lignes sur vous : métier, projets, façon dont vous aimez les réponses. Tous les agents le lisent. Dix lignes suffisent.

### Demandez quelque chose

Écrivez dans la zone du bas et appuyez sur Entrée. Essayez :

> *Fais-moi une liste pour préparer mon vélo pour l'hiver.*

Jacquard répond directement, ou ouvre un **fil** si le travail le demande. Les fils apparaissent à gauche ; un point vert veut dire qu'un agent travaille.

### Choisissez comment il travaille

Sous la zone de saisie, choisissez un mode :

| Mode | Quand l'utiliser |
|---|---|
| **Message** | conversation normale ; Jacquard décide du travail à faire |
| **Question** | vous voulez seulement une réponse, rien ne doit changer |
| **Plan** | vous voulez lire et valider un plan avant que quoi que ce soit commence |
| **Tâche** | un travail clair à mener, avec des vérifications à la fin |

### Ouvrez vos dossiers

Par défaut, les agents ne voient que leur espace de travail. Pour leur laisser lire ou écrire vos fichiers, listez les dossiers dans le fichier de réglages `config/local.yaml`, sous `racines`, avec un droit pour chacun :

- **lecture** : les agents peuvent lire ;
- **ecriture** : ils peuvent lire et écrire (jamais supprimer ; une copie est gardée avant chaque modification) ;
- **sur_accord** : ils voient les noms des fichiers, et ouvrir un fichier vous demande d'abord.

---

## 6. Au quotidien

### Projets et fils

```mermaid
flowchart TB
    Vous([Vous]) --> Coord[Coordinateur<br/>conversation principale]
    Coord --> P1[Projet<br/>Robot suiveur de ligne]
    Coord --> P2[Projet<br/>Site du club d'astronomie]
    P1 --> T1[Fil<br/>Régler le PID]
    P1 --> T2[Fil<br/>Écrire le rapport]
    P2 --> T3[Fil<br/>Page d'inscription]
```

- La **conversation principale** est l'endroit où vous parlez à Jacquard. Il y trie vos demandes.
- Un **projet** regroupe tout ce qui concerne un sujet : fils, fichiers, notes, mémoire.
- Un **fil** est un travail précis, avec son agent. Vous pouvez l'ouvrir pour suivre ou ajouter une remarque.

### « T'attend »

Quand un agent a besoin d'une décision (envoyer ce mail ? lancer cette commande ? utiliser plus de quota ?), une carte apparaît dans **T'attend**, en haut à droite. Rien ne se passe tant que vous ne l'avez pas validée ou refusée. Les cartes qui ne vous concernent pas sont regroupées et restent discrètes.

### Les livrables

Demandez un document Word, un tableur Excel, une présentation PowerPoint, un PDF ou une page web : vous recevez le vrai fichier, vérifié sur un aperçu, dans l'onglet **Fichiers** du fil.

### Sur le téléphone (édition serveur)

Ouvrez l'adresse de votre Jacquard dans le navigateur du téléphone et choisissez **Ajouter à l'écran d'accueil**. Il se comporte comme une appli.

![Jacquard en thème clair, et sur téléphone](images/bureau-clair.png)

---

## 7. La sécurité, en bref

- Jacquard n'écoute que sur votre propre machine. Pour y accéder de l'extérieur, passez par un réseau privé comme Tailscale ; n'ouvrez jamais de port vers Internet.
- Les agents ne peuvent lire ni vos secrets, ni vos mots de passe, ni vos sauvegardes, ni rien en dehors des dossiers que vous avez ouverts.
- Rien n'est envoyé, publié, acheté ou supprimé sans votre clic sur une carte.
- Chaque décision du garde est écrite dans un journal impossible à modifier après coup (édition serveur).

Un problème de sécurité ? Voir [SECURITY.md](../SECURITY.md).

---

## 8. Questions

**Jacquard coûte-t-il quelque chose ?** Non. Il est gratuit et open source. Vous ne payez que les abonnements IA que vous utilisez déjà, s'il y en a.

**Mes données partent-elles chez une entreprise ?** Vos conversations vont à l'IA que vous avez choisie (Anthropic, OpenAI ou Google), exactement comme dans leurs applis. Rien ne part ailleurs. Avec des modèles locaux, rien ne quitte votre machine.

**Puis-je l'utiliser sans Claude ?** Oui. Choisissez Codex, Antigravity ou des modèles locaux comme moteur principal dans **Réglages › Général**.

**Que se passe-t-il quand mon quota est épuisé ?** Jacquard passe au moteur suivant que vous avez, et vous le dit. Vous choisissez dans les réglages la part de chaque quota qu'il peut utiliser.

**Comment mettre à jour ?** Bureau : installez la nouvelle version par-dessus, vos données restent. Serveur : `git pull && ./update.sh`.

**Comment désinstaller ?** Désinstallez l'appli comme une autre, puis supprimez le dossier `Jacquard` de votre dossier personnel si vous voulez aussi effacer vos données.

---

## Lexique

| Mot | Sens |
|---|---|
| **Agent** | une IA qui travaille sur une tâche, avec des outils (fichiers, commandes, web) |
| **Moteur** | l'IA qui fait tourner les agents : Claude Code, Codex, Antigravity, un modèle local |
| **Coordinateur** | l'agent de la conversation principale, qui trie les demandes et lance les fils |
| **Fil** | un travail précis et sa conversation |
| **Garde** | le programme qui vérifie chaque action d'un agent avant qu'elle ait lieu |
| **Carte** | une décision qui vous attend (valider ou refuser) |
