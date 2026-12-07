# Archives des conversations (ChatGPT, Claude, Gemini, Antigravity, Discord…)

Jacquard garde **toutes** les conversations de l’utilisateur avec ses IA et sur Discord, rangées, dédoublonnées et sans secret en clair, et en tire un **corpus de ses propres messages** (pour une future IA qui écrit comme lui). Rien n'est envoyé à l'extérieur, aucune API payante.

Code : `server/importeurs/` (lecteurs, moteur, secrets, zip), `server/archives-conversations.mjs` (côté serveur), `scripts/importer-conversations.mjs` (ligne de commande), tests `scripts/test-archives-conversations.mjs` (échantillons synthétiques `test/fixtures/conversations/`).

## Arborescence (dans Brut, écrit seulement par le serveur)

```
Brut/
  _depot/                         ← l’utilisateur y dépose ses exports (partage réseau)
    _traites/AAAA-MM-JJ/          ← exports importés, DÉPLACÉS ici (jamais effacés)
  conversations/
    _index/
      exports.jsonl               ← un export par ligne (sha256, origine, date, compteurs)
      conversations.jsonl         ← une ligne par conversation et par mise à jour (la dernière fait foi)
      fichiers.jsonl              ← fichiers déjà copiés (sha256 → chemin) : un fichier identique n'est copié qu'une fois
    {source}/                     ← chatgpt, claude-ai, gemini, antigravity, discord, claude-code/pc, claude-code/nas
      exports/AAAA-MM-JJ_{sha8}/  ← copie de l'export (masquée si secrets) + manifeste.json
      fils/AAAA/MM/AAAA-MM-JJ_{titre}_{id court}.jsonl   ← une conversation normalisée
      fils/AAAA/MM/…md                                   ← la même, lisible
    jacquard/AAAA/MM/<fil>.jsonl    ← archive de Jacquard (server/archive.mjs), lue pour le corpus seulement
  corpus/proprio/
    messages-AAAA.jsonl           ← ses messages, régénérables (voir plus bas)
    stats.json
```

Tout est en **ajout seul** : un fil existant n'est jamais réécrit, on y ajoute les messages nouveaux (et au `.md`). Seul le corpus est régénéré (c'est un dérivé).

## Formats

**Fil `.jsonl`** — ligne 1 : en-tête `{ type: "conversation", source, machine?, id, titre, canal, debut, fin, meta, export_ref, cree_le }`. Puis une ligne par message :

```
{ id, conv_id, source, machine?, canal, conversation_titre, horodatage (ISO), role: user|assistant|system|tool,
  auteur: "proprio" | modèle | nom | "systeme" | "jacquard" | "agent", modele, texte (masqué), pieces_jointes (noms),
  parent_id, sha256_texte, export_ref, branche_alternative?, est_dicte? }
```

- `auteur: "proprio"` seulement pour ce qu'il a écrit. Claude Code : les rappels système, relais, notifications, sous-agents et sessions lancées par Jacquard (`claude -p`, entrée `sdk-cli`) ont un autre auteur ; un message arrivé par un projet claude.ai (`<wake>`) est réduit au texte de l’utilisateur.
- Appels d'outils : une ligne `role: tool` (« 🔧 Bash : npm test »). Les sorties d'outils ne sont pas archivées en entier (elles restent dans la copie de l'export).
- ChatGPT : la branche courante (`current_node`) et les autres nœuds (réponses régénérées, messages modifiés) avec `branche_alternative: true`.

**manifeste.json** (dans chaque dossier d'export) : `source, nom_origine, chemin_origine, type, taille, sha256, date_import, nb_conversations, nb_messages, nb_messages_nouveaux, nb_secrets, secrets_par_type, copie: identique|masquee, original_contient_secrets?, fichiers? (dossier), non_lus?`.

**Corpus** (`messages-AAAA.jsonl`) : `{ texte, horodatage, source, canal (chatgpt, claude-ai, claude-code, gemini, antigravity, jacquard, discord:{serveur}|discord:mp), conv_id, chemin (conversations/…jsonl#Ln), langue (fr|en, heuristique), longueur, est_dicte, code_ou_log }`. `code_ou_log` = message qui n'est que du code ou des journaux collés : un drapeau, rien n'est supprimé.

## Dédoublonnage

1. **Export déjà vu** (sha256 du fichier, ou des fichiers lus pour un dossier) → ignoré (`deja-importe`).
2. **Conversation connue** (source + id) → seuls les messages nouveaux sont ajoutés (clé : id du message, sinon sha256(role + horodatage + texte)). Jamais d'écrasement.
3. **Même conversation dans deux sources** (Claude Code vu du NAS et du PC) → champ `doublon_de` dans l'index ; le corpus ne la compte qu'une fois.
4. Corpus : un même texte à la même minute (± 1) n'est gardé qu'une fois (ex. invite dans la session ET dans `history.jsonl`).

Fichiers d'un dossier : un fichier déjà copié (même sha256) n'est pas recopié ; le manifeste pointe vers la copie existante (`deja_archive`).

## Secrets

`server/importeurs/secrets.mjs` détecte : clés API (`sk-`, `sk-ant-`, `ghp_`/`github_pat_`, `glpat-`, `hf_`, `AKIA`, `AIza`, `xox…`), jetons Discord, JWT, `Bearer …`, blocs `PRIVATE KEY`, « mot de passe / password / pwd / mdp / passphrase » suivis de `:` ou `=` et d'une valeur, URL avec `user:pass@`, IBAN (contrôle mod 97), numéros de carte (contrôle de Luhn). Chaque secret devient `[SECRET:{type}:{sha256 6 car.}]` (stable : même secret, même marque).

- Masqués partout : fils, `.md`, index, corpus, et **la copie de l'export** (JSON masqué champ par champ ; zip reconstruit avec ses fichiers texte masqués).
- **L'original n'est jamais touché.** S'il contient des secrets, le manifeste le dit (`original_contient_secrets: true`, chemin et sha256 de l'original) et le rapport le signale : à l’utilisateur de décider de le garder, le chiffrer ou le supprimer (les vrais mots de passe vont dans Vaultwarden).
- Jamais lus ni copiés : `.credentials.json`, `.env`, clés `*.pem`/`*.key`, `id_rsa`, `auth.json`, cookies…
- Binaires illisibles (bases `.db` d'Antigravity) : listés dans le manifeste (`non_lus`), ni lus ni copiés (impossible d'y masquer les secrets).
- Les rapports ne donnent que des **types et des nombres**, jamais de valeur.

## Sources prises en charge

| Source | Entrée | Notes |
|---|---|---|
| ChatGPT | zip ou dossier avec `conversations.json` (ou `conversations-000.json`…) | arbre `mapping`, modèles, pièces jointes (noms ; fichiers copiés avec l'export) |
| Claude.ai | zip (`conversations.json`, `projects.json`, `users.json`) | `chat_messages`, `sender` human/assistant, `content[]`, pièces jointes |
| Claude Code | `~/.claude/projects` (dossier), un `.jsonl` de session, `session-export-*.zip` (application de bureau), `history.jsonl` | `--machine pc|nas` (par défaut : `pc` sous Windows, `nas` ailleurs) ; sous-agents = conversations à part |
| Gemini | Google Takeout « Mon activité › Gemini Apps » (`MyActivity.json`, ou `.html`) | pas d'id de conversation chez Google : une conversation par jour |
| Antigravity | `~/.gemini/antigravity` | `brain/<id>/.system_generated/logs/transcript*.jsonl` + artefacts `.md` ; bases `.db` non lues |
| Discord | paquet de données (`messages/c<id>/messages.json|csv`, `channel.json`) ou JSON de DiscordChatExporter | paquet = ses messages seulement ; DiscordChatExporter : auteur = proprio si son id/pseudo est dans `identites` |
| Jacquard | déjà archivé par `server/archive.mjs` | ajouté au corpus seulement |

Identités (`config/local.yaml`, pas dans le dépôt) :

```yaml
identites:
  discord:
    ids: ['123456789012345678']     # son id Discord (Paramètres › Avancés › Mode développeur, clic droit › Copier l'identifiant)
    pseudos: ['son_pseudo']
```

## Comment exporter

- **ChatGPT** : Paramètres › Contrôles des données › Exporter les données. Un lien arrive par courriel (valable 24 h) ; déposer le zip tel quel.
- **Claude.ai** : Settings › Privacy › Export data. Lien par courriel ; déposer le zip.
- **Gemini** : Google Takeout (takeout.google.com) › tout désélectionner › « Mon activité » › Formats : JSON › n'inclure que « Gemini Apps ». Déposer le zip.
- **Discord** : Paramètres › Données et vie privée › Demander mes données (jusqu'à 30 jours) ; déposer `package.zip`. Pour un serveur entier (messages des autres compris), DiscordChatExporter en JSON.
- **Claude Code / Antigravity** : rien à exporter, les dossiers sont lus en place (`~/.claude/projects`, `~/.gemini/antigravity`) ; l'application de bureau exporte aussi une session en `session-export-*.zip`.

## Utilisation

Dépôt : mettre l'export dans `Brut/_depot/` (partage réseau). La routine **importer-depot** (`config/routines.yaml`, chaque nuit à 03:30, aucun modèle appelé) importe, déplace vers `_depot/_traites/AAAA-MM-JJ/` et l'écrit dans la conversation principale. Un fichier non reconnu reste dans `_depot` et est signalé.

Par un agent : outil MCP `importer_conversations({ chemin, source, essai })` (essai par défaut) et skill `importer-conversation` (essai → résumé → import → `extraire-faits-conversation`, qui écrit des **propositions** dans `Suivi/_propositions/`, jamais appliquées seules). Chemins acceptés : sous les racines lisibles, le dossier central, Brut, ou le dépôt de Jacquard.

En ligne de commande (sur le NAS, dans le conteneur, ou sur le PC pour un essai) :

```
node scripts/importer-conversations.mjs <export>… [--source auto|chatgpt|claude-ai|claude-code|gemini|antigravity|discord]
     [--racine DOSSIER | --brut DOSSIER] [--essai] [--machine pc|nas] [--sans-corpus] [--json] [--rapport rapport.md]
node scripts/importer-conversations.mjs --corpus-seul [--racine DOSSIER]
```

`--racine` = le dossier qui contient `Brut/` (NAS : `/volume1/@home/utilisateur`) ; sans option, le réglage `brut:` de la configuration. Pour un essai sans toucher au vrai Brut : `--racine ../jacquard-tests/archives`.

Tests : `node --no-warnings scripts/test-archives-conversations.mjs` (63 vérifications, dossier temporaire).

## Capture continue (depuis le 26/11/2026)

Les conversations sont captées **au fil de l'eau**, sans export manuel, par deux mécanismes qui écrivent dans le même Brut (verrou `_index/.verrou` : un seul à la fois).

| Où | Quoi | Comment | Fréquence |
|---|---|---|---|
| PC Windows (machine `pc`) | `~/.claude/projects` + `history.jsonl` (Claude Code, sessions Remote Control comprises), titres de l'application de bureau, `~/.codex` (sessions + `session_index.jsonl`), `~/.gemini/antigravity` | `scripts/synchro-conversations.mjs`, lancé par le Planificateur de tâches (`deploy/windows/installer-tache-synchro-conversations.ps1`, **à installer par l’utilisateur**) ; Brut = `brut:` de `config/jacquard.yaml` (partage réseau) | toutes les heures |
| Ubuntu (machine `pc-ubuntu`, plus tard) | les mêmes dossiers | même script, timer systemd utilisateur (`deploy/linux/`, **non installé**) | toutes les heures |
| NAS (machine `nas`) | sessions Claude Code/Codex du conteneur (`comptes/`), archive de Jacquard (`Brut/conversations/jacquard`, hors `_prive`) | routine `capter-conversations` (aucun modèle) | toutes les heures à :05 |

- **Incrémental** : un curseur (taille + date) par fichier source, gardé hors de Brut (`%LOCALAPPDATA%\jacquard\synchro-conversations-<machine>.json`, `~/.local/state/jacquard/…`, NAS : `data/synchro-conversations-nas.json`). Seuls les fichiers changés sont relus ; les messages nouveaux sont **ajoutés** au fil existant (clé = id du message). Pas de copie d'export en mode synchro (la source est lue en place) ; `exports.jsonl` reçoit une ligne `type: synchro` par passage qui a ajouté quelque chose. Curseur perdu = tout relu une fois, sans doublon (≈ 10 s sur le PC).
- **Nouvelles sources** : `codex` (dossier `codex/` ou `codex/<machine>`), `jacquard` (fils normalisés dans `jacquard/fils/`, l'archive brute reste lue par le corpus). Une autre machine que le PC historique range ses fils à part : `claude-code/pc-ubuntu`, `codex/pc-ubuntu`… ; `claude-code/pc` reste le PC Windows.
- **Journal** : `Brut/logs/archives/captures.jsonl` (une ligne par source et par passage : statut, fichiers changés, messages ajoutés, erreur). Journal local du script : à côté du curseur (`.log`).

### Index enrichi (sans toucher aux fils)

Chaque ligne de `conversations.jsonl` porte en plus (la dernière ligne d'une conversation fait foi) :

- `titre` : le meilleur titre connu ; `titre_source` : le titre d'origine (celui du premier import, qui a donné le nom du fichier — **les noms de fichiers ne changent jamais**) ; `titre_origine` : d'où vient le titre, par ordre de confiance `manuel` > `session` (/rename de Claude Code) > `bureau` (application de bureau, `claude-code-sessions/…/local_*.json`, titre seulement) > `application` (Codex `session_index`, Antigravity `conversation_summaries.db`/`annotations`, titre du fil Jacquard) > `ai-title` (Claude Code) > `modele-local` > `relais` (consigne d'une session lancée depuis un fil de projet) > `heuristique` > `premier-message` > `defaut`. Un titre n'est remplacé que par un titre de rang au moins égal.
- `projet` (dossier de travail ramené au projet : worktrees, bancs `jacquard-bancs`, `espace-temporaire`, `jacquard/<projet>`), `cwd` ;
- `parent_conv_id` (sous-agent → sa session ; sous-conversation Antigravity → sa parente) ;
- `lance_depuis` : `fil-de-projet` (Remote Control), `jacquard`, `sous-agent`, `banc`, ou rien (L’utilisateur lui-même).

Titres générés : sur le PC, le script demande un titre court à un modèle **local** (LM Studio `http://localhost:1234/v1`, puis Ollama `http://localhost:11434/v1`, modèle `qwen3.6:27b` ; réglable dans `config/local.yaml` › `jacquard.suivi_conversations.titres` (`fournisseurs`, `plafond`), ou `--fournisseur`, `--modele`, `--titres-max`) pour les conversations qui n'ont qu'un titre heuristique, au plus 40 par passage, les plus récentes d'abord. Aucun ne répond : l'heuristique reste (premier message sans salutation, chemins, URL ni blocs injectés).

Copies brutes (migration, routine archiver) : `_index/copies-brutes.jsonl`, une ligne par fichier avec `doublon_de` = la conversation normalisée. Rien n'est supprimé.

### Recherche

Outil MCP `chercher_conversations({ requete, source, periode, auteur, projet, limite })` pour tous les agents des projets de l’utilisateur : plein texte (SQLite FTS5, sans accents), mots tous requis ou syntaxe FTS (`"phrase"`, `OR`, `mot*`) ; `periode` = `2026-11`, `2026-11-01..2026-11-20`, `7j`, `3m` ; `auteur` = `proprio`, `modele` ou un nom. Réponse : conversations (titre, source, projet, dates, fil) et extraits avec `chemin#Lligne`. Index dérivé `data/conversations-recherche.db`, mis à jour par la routine horaire (seuls les octets ajoutés aux fils sont lus) ; doublons et `_prive` jamais indexés.

Recherche par le sens (lot 5, 29/11) : paramètre `mode` (`auto` par défaut = plein texte puis, s'il ne trouve rien, mots + sens fusionnés ; `mots`, `sens`, `mixte`). Mémoire vectorielle locale `data/conversations-sens.db` (LSA, sans modèle téléchargé), mise à jour par la même routine (`--sens`), N3 masqué de la même façon. Détails et mesures : `docs/lot5-archive-messagerie.md`.

### Routines

- `capter-conversations` (toutes les heures :05) : synchro NAS, enrichissement de l'index depuis les fils, copies brutes, index de recherche.
- `extraire-faits` (04:15) : les conversations pas encore lues ou qui ont reçu des messages depuis leur lecture (jamais selon la date de mise à jour de l'index), avec des messages de l’utilisateur, hors Jacquard/bancs/sous-agents/« invites tapées » ; exclues : les fils déjà traités par l'extraction de l'historique (`data/extraction-nuit/etat.json`, faites et sautées) et une liste de fils au choix (`exclusions.fils`), sauf messages après `exclusions.sauf_messages_apres` ; 15 au plus par nuit (`plafond`), le reste la nuit suivante ; tâche qui applique `extraire-faits-conversation` → **propositions** dans `Suivi/_propositions/fil-de-l-eau-AAAA-MM-JJ.md`. Curseur : `data/extraction-faits-curseur.json`.
- `sante-archives` (07:30) : `Brut/logs/archives/sante-AAAA-MM-JJ.json` (par source : dernier message, dernière capture, retard, erreurs 24 h, titres faibles/heuristiques/vrais) ; alerte dans la conversation principale + notification si une source active ces 30 jours n'a pas été captée depuis 48 h, si des captures échouent, ou si ses fichiers changent sans qu'aucun message ne soit lu (format changé).
- `rappel-exports` (le 1er du mois, 10:00) : ChatGPT, Claude.ai (seule copie des fils de projet cloud), Gemini, Discord à exporter et déposer dans `Brut/_depot`.
- `suivi` (02:45) ne lit plus que les fils normalisés des conversations où l’utilisateur écrit (ni copies brutes, ni sessions lancées par Jacquard, ni bancs).

Fréquences de `config/routines.yaml` : `tous les jours HH:MM`, `<jour> HH:MM`, `toutes les heures` (ou `toutes les heures :MM`), `le N HH:MM` (chaque mois).

### Commandes

```
node scripts/synchro-conversations.mjs --essai                       # ce qui serait capté, rien écrit
node scripts/synchro-conversations.mjs                               # un passage réel (Brut de la config)
node scripts/synchro-conversations.mjs --racine ../jacquard-tests/suivi --etat ../jacquard-tests/suivi/etat/pc.json   # essai sur une copie
node scripts/synchro-conversations.mjs --sans-titres --copies-brutes --recherche data/conversations-recherche.db
```

Tests : `node --no-warnings scripts/test-suivi-conversations.mjs` (72 vérifications, dossier temporaire).

## Vue « Conversations » dans l'interface (depuis le 26/11/2026)

Menu de gauche › **Conversations** (ou `#/conversations`, ou Ctrl+K › « Conversations archivées ») : toutes les
conversations de Brut/conversations consultables comme des fils, **en lecture seule**, sur ordinateur et téléphone.

- **Liste** : plus récentes d'abord, pastille de couleur par source, filtres par source (une ou plusieurs) et par
  période (7 jours, 30 jours, 3 mois, 12 mois), « Afficher plus » par pages de 60.
- **Recherche plein texte** (accents ignorés) dans tous les messages, avec un extrait surligné par conversation.
- **Fil** (`#/conversations/<clé>`) : messages dans l'ordre, auteur (toi / modèle / outil), date, Markdown, pièces
  jointes nommées, branches alternatives ChatGPT signalées. Appels d'outils et messages système cachés par défaut
  (bouton « Outils »). Par pages de 200 messages (sessions de plusieurs dizaines de Mo).
- Téléphone (≤ 760 px) : la liste, puis le fil en plein écran avec un bouton « ← Liste ».
- Source des données : l'index de recherche `data/conversations-recherche.db` (routine capter-conversations, toutes
  les heures) pour la liste, le fichier `.jsonl` du fil dans Brut pour la lecture. Rien n'est écrit.
- **Niveaux** : un titre, un extrait ou un message qui touche un sujet privé (N3, `config/prive.yaml`) est masqué par
  défaut, comme pour l'outil `chercher_conversations`. Le bouton « Privé masqué » le lève pour la page en cours, après
  confirmation ; la levée est notée dans le journal du garde (« masque N3 levé ») et le masque revient dès qu'on
  quitte la page. Les fils marqués `prive: true` dans l'index ne sont jamais listés.
- Réservé au compte principal (API `/api/archives-conv`, `/api/archives-conv/fil`, GET seulement).
- Tests : `scripts/test-conversations-vue.mjs` (formats réels : session Claude Code à longues métadonnées, Takeout
  Gemini en français/HTML, paquet Discord récent) et `test/ui/t11-conversations.mjs` (navigateur, bureau + téléphone).
