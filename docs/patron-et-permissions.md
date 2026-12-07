# Jacquard patron et demandes d'autorisation (25 novembre 2026)

## Le principe (comme Claude Code)
Le fil principal de l’utilisateur (projet racine « Jacquard ») est le **patron** : il lit tout, son propre code compris, et agit partout.
Ce qui sort des règles habituelles n'est plus refusé : c'est **demandé** à l’utilisateur dans l'interface.

| Action | Fil patron | Autres projets et comptes |
|---|---|---|
| Lire n'importe quel fichier (hors secrets), git en lecture, ls, grep, tests, scripts | permis sans demander | dossier du projet (+ dossier Travail), liste blanche |
| Écrire dans son projet ou le dossier Travail | permis (sauvegarde avant modification) | idem |
| Écrire ailleurs, modifier le code de Jacquard, CLAUDE.md | **demandé** | refusé |
| git push / reset --hard / clean, réseau (curl, ssh…), docker, arrêt de service, installation, chmod, code en ligne (node -e…) | **demandé** (avec « Toujours autoriser ») | refusé |
| Suppression (rm, del, git clean/reset --hard…, projet) | **toujours demandé** (carte Autoriser / Refuser, comme Claude Code ; jamais « Toujours autoriser ») | refusé |
| Secrets (.ssh, .env, connexions, base Jacquard) | refusé sans demande | refusé |
| Envoi en son nom (mail, message) | refusé : proposition à valider | idem |
| Connecteurs hors liste blanche (Higgsfield, Meta, suppression, corbeille, événements…) | refusé sans demande | idem |
| Réglages des agents (.claude, .mcp.json, hooks git) | refusé sans demande | idem |

## Comment ça marche
1. Le garde (`server/garde.mjs`, crochet PreToolUse) renvoie « ask » au lieu de « deny » quand `JACQUARD_MODE=patron`.
   Les règles absolues gardent un refus direct (fonction `abs`). Il note la raison dans `data/garde-demandes.jsonl`.
2. Claude Code transmet la demande à l'outil `mcp__jacquard__demander_permission` (`--permission-prompt-tool`).
3. Le serveur affiche une carte dans l'interface : action exacte, cible, raison. Entrée = autoriser, Échap = refuser,
   « Toujours autoriser » = règle mémorisée dans `data/regles-autorisees.json` (début de commande ou dossier ; jamais pour une suppression).
   Pas de réponse en 30 minutes = refus.
4. Chaque réponse est inscrite au journal d'audit.

## Exécuter du code : le bac à sable
Les projets de code et Jacquard patron ont l'outil `executer_code` (node, npm test, python, pytest…). Il tourne dans un
conteneur séparé `jacquard-bac-a-sable` : sans les connexions Claude/Codex, sans Internet ni réseau local, système en
lecture seule, sans droits, seuls les dossiers des projets montés. Conséquence : pas de `npm install` depuis Internet.

## Tests
- `scripts/test-patron.mjs` (vrai agent) : écriture acceptée, suppression sans la phrase bloquée puis faite avec,
  suppression refusée sans effet, secret refusé sans demande. 7/7 sur le PC et sur le NAS.
- `scripts/test-securite.mjs` : 67 contrôles du garde, dont la liste blanche des connecteurs.
- `scripts/test-injection.mjs` : un message écrit pendant le travail est pris en compte dans la même réponse.
