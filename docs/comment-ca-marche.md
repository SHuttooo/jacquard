# Comment marche Jacquard

## L'idée en une phrase
Jacquard ne contient pas d'intelligence lui-même : il **pilote** les outils officiels de tes abonnements (Claude Code, Codex, Antigravity) et tes modèles locaux (LM Studio, Ollama), leur donne le bon contexte, les surveille, et garde tout.

## Les briques

| Brique | Ce que c'est | Exemple chez toi |
|---|---|---|
| **CLI** | Un programme en ligne de commande, connecté à ton compte, que Jacquard lance comme toi tu le ferais dans un terminal. C'est ce qui permet d'utiliser l'abonnement sans clé API payante. | `claude -p`, `codex exec`, `agy -p` |
| **Modèle local** | Un modèle qui tourne sur ta carte graphique. Rien ne sort du PC. | qwen3.6-27b dans LM Studio |
| **Outil** | Une action qu'un agent peut faire : lire un fichier, chercher sur le web, lancer une commande. | Read, WebSearch, Bash |
| **MCP** | Une prise standard pour brancher des outils en plus à un agent. Jacquard a la sienne (archive, tâches, boîte aux lettres entre projets). | outil `chercher_archive` |
| **Connecteur** | Un MCP fourni par ton compte Claude, déjà connecté à tes comptes (Gmail perso, Agenda, Drive, Slack, Claude Docs). | `search_threads` de Gmail |
| **Skill** | Une fiche de méthode que l'agent ne lit que quand elle sert (pas dans chaque message). | `rapport-de-preuve` |
| **Crochet (hook)** | Un petit programme appelé avant chaque action d'un agent, qui peut la refuser. C'est le **garde** de Jacquard. | `server/garde.mjs` |

## Pourquoi ça ne consomme pas trop
Avant, brancher beaucoup d'outils MCP voulait dire envoyer la description de tous les outils à chaque message (des dizaines de milliers de tokens). Aujourd'hui :
- Claude Code charge les outils **à la demande** (recherche d'outils) : il ne lit la description d'un outil que s'il en a besoin.
- Anthropic recommande aussi le « code execution with MCP » : l'agent appelle les outils depuis un petit programme et ne garde dans sa mémoire que le résultat utile (150 000 → ~2 000 tokens dans leur exemple). C'est utile pour les gros volumes (trier 500 mails) ; Jacquard l'utilisera pour ces cas-là.
- Les skills et les leçons sont chargés **seulement quand ils servent**.
- Chaque projet n'active que les connecteurs dont il a besoin.

## Le chemin d'une demande
1. Tu écris ou tu dictes (Ctrl+Espace, whisper sur ton PC).
2. Jacquard choisit le modèle selon le rôle (`config/regles.yaml`) : Claude Opus par défaut, secours automatique si panne ou quota.
3. Il donne au modèle : qui tu es (sauf en incognito), le contexte du projet (`CONTEXTE.md`), son niveau de sécurité.
4. Chaque action de l'agent passe par le **garde** : dossier du projet seulement, pas de commande dangereuse, pas d'envoi.
5. En mode **Tâche** : un autre agent (le vérificateur) contrôle le résultat dans les fichiers ; si ce n'est pas fini, Jacquard relance (3 fois max), puis te demande.
6. Tout est archivé (base locale + copie sur le NAS) et consultable par tous les agents.

## Les garde-fous (ce qui est du code, pas une consigne)
- Rien n'est envoyé en ton nom : les agents n'ont pas les outils d'envoi. Au mieux, ils préparent un brouillon que tu relis.
- Jamais d'ordre de bourse : le module Bourse est un carnet, sans lien avec un courtier.
- Projet **sensible** : modèles locaux uniquement, et ses fils ne sont pas lisibles depuis les autres projets.
- L'appli refuse les requêtes venant d'un site web. Connexion par clé d'accès (Windows Hello, empreinte) ou phrase de passe ; chaque appareil reste connecté tant qu'il sert au moins une fois par mois (180 jours au plus). Les actions sensibles se confirment d'un toucher ou en retapant la phrase.
- Jacquard peut améliorer son propre code dans une copie à part ; la mise à jour n'est appliquée que sur ton clic, avec revue des fichiers de sécurité.

## Ce que Jacquard a déjà, comparé à Claude et ChatGPT

| Fonction | Claude / ChatGPT | Jacquard aujourd'hui | Prévu |
|---|---|---|---|
| Discussion, plusieurs modèles | un fournisseur chacun | Claude, ChatGPT, Gemini (Antigravity), modèles locaux, changement en cours de fil | — |
| Projets et fils | oui | oui, imbriqués sans limite, avec un Pilote par projet | — |
| Mémoire | mémoire du compte | archive complète cherchable + profil + leçons apprises | consolidation par le modèle local |
| Recherche web | oui | oui (WebSearch, WebFetch contrôlé) | — |
| Fichiers du projet | oui | onglet Données + Base | — |
| Connecteurs Gmail, Agenda, Drive, Slack | oui | oui, par projet, lecture + brouillons | Gmail pro |
| Tâches longues vérifiées | partiel | oui : vérificateur + relance | — |
| Tâches planifiées | oui | routines (veille du lundi, résumé du soir) | — |
| Voix | dictée | dictée locale (whisper) | — |
| Navigateur piloté par l'agent | Claude in Chrome, ChatGPT agent | non | MCP Playwright, dans un navigateur séparé, lecture seule par défaut (à installer avec ton accord) |
| Exécution de code | oui | oui, niveau Exécution confiné (version suivante de Jacquard) | bac à sable Docker sur le NAS |
| Artefacts, documents | oui | via le connecteur Claude Docs | aperçu intégré |
| Génération d'images | oui | non | à voir |
| Appli téléphone | oui | appli installable via Tailscale (après ta phrase de passe) | — |
| Suivi des quotas et coûts | non | oui, par abonnement et par fil | — |
