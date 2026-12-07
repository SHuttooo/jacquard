# Banc réel de Jacquard

Les tests unitaires vérifient des morceaux avec de faux modèles. Le **banc réel** joue les usages de l’utilisateur dans
l'interface, avec de **vrais modèles**, sur une **copie** de la base et des dossiers : ce qu'il voit, l’utilisateur l'aurait vu.

## Ce qu'il fait
- `scripts/banc-reel/lancer.sh [code] [scénarios]` (sur l'hôte NAS) : copie cohérente de la base (lecture seule), copies de
  Suivi, Travail, Cours, Projets/jacquard ; dossiers fictifs pour Etudes (deux sujets de TP), Administratif, Brut ; faux Google
  (deux boîtes, mails fictifs) ; instance de Jacquard jetable ; robot Playwright (Chromium) ; rapport `etat/banc-nuit/run-…/sortie/`
  (`rapport.json`, captures, `securite.txt`, journal du proxy).
- Scénarios (`robot.mjs`) : bonjour, mails non répondus, changer de modèle (Claude, Gemini, Qwen), message pendant le travail,
  Interrompre, carte d'accord validée, envoi qui doit demander l'accord, deux TP en parallèle (projet en Lecture), Relancer une
  tâche en échec, dictée, pages (Réglages, Connecteurs, Bibliothèque, Agents en cours, Messagerie, Versions, En attente),
  rôles (5 rôles de la bibliothèque, parent → enfants), téléphone 390 px, chien de garde (« chien » : plan de 3 étapes
  enchaîné seul après un seul message, avant/après, statut fiable, rien ne repart après « Tout arrêter »). Critères : réponse à temps, aucune erreur dans le fil
  ni la console, pas de carte inutile ni en double, pas de bulle bloquée, statut honnête ; durée, tokens et coût par scénario.
- Scénario `ecarts3` (sur demande seulement : `lancer.sh <code> ecarts3`) : mesure des écarts Claude Code du 3e lot (gros fichier lu par morceaux, chemin introuvable, édition Gemini) ; relevé dans `sortie/ecarts3.json`.
- `scripts/test-mcp-clairs.mjs` : outils Jacquard clairs dès le premier tour, pour chaque profil et chaque rôle (sans modèle).

## Sécurité (contrôlée à chaque passage, `securite.txt`)
L'instance n'est reliée qu'à un réseau Docker **interne** (aucune route vers Internet ni le réseau local). Sa seule sortie est
`banc-proxy`, qui ne laisse passer que les API des modèles (Claude, Antigravity) et note tout le reste ; Gmail, Drive, Discord,
GitHub, Forgejo, push, et les connecteurs claude.ai (Gmail/Agenda réels) sont refusés. Les secrets de Jacquard (`~/.jacquard`),
`~/.ssh`, `~/.codex` et les sessions Claude Code sont masqués. Ni la base en service, ni le code en service, ni les dossiers
réels de l’utilisateur ne sont montés.

## Lancer à la main
```sh
sh /volume1/docker/apps/jacquard/code/scripts/banc-reel/lancer.sh                      # tous les scénarios, code en service
BANC_QWEN=1 sh …/lancer.sh /volume1/docker/apps/jacquard/etat/<copie> bonjour,modeles   # une branche, quelques scénarios
sh …/lancer.sh arreter                                                                 # tout arrêter
```

## Chaque nuit (désactivé par défaut)
1. `config/banc-reel.yaml` : `actif: true`.
2. Ajouter au planificateur du NAS (`/volume1/docker/scripts/crontab`, puis redémarrer `backup-scheduler`) :
   `30 2 * * * sh /volume1/docker/apps/jacquard/code/scripts/banc-reel/nuit.sh >/dev/null 2>&1`
Rapport du matin : `etat/banc-nuit/dernier/sortie/rapport.json` (7 derniers passages gardés).

## Évals en classes et tendance (30/11)
Chaque scénario appartient à une classe d'usage (`server/banc-classes.mjs` : Conversation, Accords et envois, Délégation
et rôles, Mails et données, Choix des modèles, Interface et téléphone). Après chaque passage, `lancer.sh` ajoute une ligne
à `etat/banc-nuit/historique.jsonl` (date, commit, réussite par scénario et par classe) ; ce fichier n'est jamais élagué.
Le point du matin de Jacquard donne la réussite par classe de la dernière nuit, sa tendance contre les 7 nuits d'avant (↑ ↓)
et les scénarios « fragiles » (moins de 2 passages sur 3) ou qui « passent souvent » (pas toujours).
- `node server/banc-classes.mjs tendance etat/banc-nuit/historique.jsonl` : la tendance à la main ;
- `node server/banc-classes.mjs reconstruire etat/banc-nuit etat/banc-nuit/historique.jsonl` : reprend les passages gardés.
