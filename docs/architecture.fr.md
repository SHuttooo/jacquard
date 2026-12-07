# Architecture de Jacquard

<sub>[English](architecture.md) · **Français**</sub>

```mermaid
flowchart TB
  subgraph Clients
    W[Navigateur / téléphone<br/>appli web installable]
    E[Appli de bureau<br/>Electron, Windows, macOS ou Linux]
  end
  subgraph Serveur["Serveur Jacquard (Docker, 127.0.0.1)"]
    S[server/index.mjs<br/>HTTP + flux en direct]
    C[Coordinateur et Pilotes<br/>projets, fils, tâches vérifiées]
    G[Garde<br/>crochet avant chaque outil]
    M[MCP de Jacquard<br/>archive, attente, fils, livrables…]
    DB[(SQLite + archive JSONL)]
  end
  subgraph Agents["Agents (vos abonnements, lancés tels quels)"]
    CC[claude -p<br/>Claude Code]
    CX[codex exec<br/>ChatGPT]
    LO[LM Studio / Ollama<br/>modèles locaux]
  end
  B[Bac à sable<br/>code sans Internet]
  J[Journal du garde<br/>ajout seul]
  W & E -->|HTTPS via VPN| S
  S --> C --> CC & CX & LO
  CC & CX -->|chaque outil| G
  CC & CX --> M --> DB
  C --> DB
  M --> B
  G --> J
  E -.->|commandes du PC, sous garde| S
```

## Les briques

| Brique | Rôle | Code |
|---|---|---|
| Serveur | HTTP, comptes, sessions, flux en direct vers l'interface | `server/index.mjs`, `server/securite.mjs` |
| Coordinateur | Range chaque demande dans un projet, lance et suit des fils, rend compte | `server/orchestration.mjs`, `server/delegation.mjs`, `prompts/jacquard.md` |
| Fournisseurs | Lance Claude Code, Codex, LM Studio, Ollama ; secours automatique sur panne ou quota | `server/providers/`, `config/fournisseurs.yaml`, `config/regles.yaml` |
| Garde | Refuse ou met en attente toute action hors périmètre ; noyau en lecture seule pour Jacquard | `server/garde.mjs`, `config/protege.yaml`, `docs/garde-v2.md` |
| Cartes « En attente de toi » | Ce qui demande votre accord ou votre geste, sans bloquer le reste | `server/attente.mjs`, `server/accords.mjs` |
| Mémoire | Base SQLite, archive brute, recherche plein texte, import d'autres IA | `server/db.mjs`, `server/archive.mjs`, `server/importeurs/` |
| Évolution | Améliore le code de Jacquard dans des chantiers git, teste, propose la mise en service | `server/auto-amelioration.mjs`, `server/pilote-evolution.mjs`, `server/chantiers.mjs` |
| Livrables | Office, PDF, pages interactives, images, schémas, vidéo | `server/bureautique*.mjs`, `server/atelier*.mjs`, `plugin/skills/` |
| Interface | HTML/JS sans étape de construction | `web/` |
| Appli de bureau | Fenêtre Jacquard + exécutant du PC (ouvrir, déposer, lancer sous garde) | `electron/` |

## Le chemin d'une demande

1. Vous écrivez (ou dictez) dans un fil.
2. Le coordinateur choisit le modèle selon le rôle et la difficulté, et lui donne le contexte : qui vous êtes, le `CONTEXTE.md` du projet, les leçons apprises.
3. Chaque action de l'agent passe par le garde : dossier du projet seulement, commandes dangereuses refusées, rien n'est envoyé en votre nom.
4. Un travail long devient un fil ou une tâche vérifiée : un second agent contrôle le résultat dans les fichiers, et Jacquard relance si ce n'est pas fini.
5. Tout est archivé et cherchable par les agents.

## Appli de bureau seule (sans serveur)

Le même serveur peut tourner dans l'appli de bureau au lieu de Docker. L'installeur emporte le code du serveur et ses dépendances (`scripts/preparer-bureau.mjs`) ; au premier lancement, `electron/bureau-seul.cjs` les copie dans `~/Jacquard` et démarre `server/index.mjs` avec le Node.js d'Electron. Tout ce qui précède reste vrai, sauf :

- le navigateur et la fenêtre parlent à `127.0.0.1` sur le même ordinateur, sans VPN ;
- pas de conteneur bac à sable : le code qui y tournerait passe par une carte d'accord ;
- le journal du garde est un fichier local, sans le service séparé en ajout seul.

Les mises à jour remplacent le code dans `~/Jacquard` et gardent `data/`, `comptes/` et `config/local.yaml`. Avec `url_bureau` (ou `JACQUARD_URL`), l'appli n'est qu'une fenêtre vers un serveur distant.

## Où vivent les données

| Dossier | Contenu | Dans git ? |
|---|---|---|
| `data/` | base, archive, projets, versions, état | non |
| `comptes/` | connexions Claude / Codex, secrets de Jacquard | non |
| `journal/` | journal du garde (ajout seul) | non |
| `secrets/` | jetons entre conteneurs | non |
| `donnees/` | vos dossiers, ouverts aux agents selon `racines` | non |
| `config/local.yaml` | réglages de votre installation | non |

Plus de détails : [comment-ca-marche.md](comment-ca-marche.md), [orchestration.md](orchestration.md), [garde-v2.md](garde-v2.md), [portabilite.md](portabilite.md).
