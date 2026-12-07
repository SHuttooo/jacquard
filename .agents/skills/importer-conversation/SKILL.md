---
name: importer-conversation
description: Importer un export de conversations de l’utilisateur (ChatGPT, Claude.ai, Claude Code, Gemini/Takeout, Antigravity, Discord) dans l'archive Brut, puis en tirer des propositions pour Suivi. À utiliser quand l’utilisateur donne ou dépose un export (zip, dossier, fichier).
---

# Importer un export de conversations

Tu n'écris jamais dans Brut toi-même : c'est l'outil `importer_conversations` (le serveur) qui le fait. L'original n'est jamais modifié, déplacé ni effacé.

1. **Trouver le chemin** : celui que l’utilisateur donne, ou un fichier de `Brut/_depot/` (son partage réseau). S'il n'a pas encore l'export, renvoie-le à `docs/archives-conversations.md` (« Comment exporter »).
2. **Essai d'abord** : `importer_conversations({ chemin, essai: true })` (source `auto` sauf si la détection se trompe).
3. **Résumer l'essai à l’utilisateur en 2 à 4 lignes** : source reconnue, conversations et messages nouveaux, déjà importé ou non, secrets trouvés (types et nombres seulement, jamais les valeurs ; dire que la copie gardée sera masquée et que l'original, lui, contient toujours ces secrets), fichiers non lus.
4. **Import réel** si l'essai est bon : `importer_conversations({ chemin, essai: false })`. S'il a demandé l'import sans condition, enchaîne ; sinon attends son accord.
5. **Extraction** : s'il y a des conversations nouvelles ou complétées, utilise la skill `extraire-faits-conversation` sur ces conversations (liste dans le rapport : `imports[].export` et l'index `Brut/conversations/_index/conversations.jsonl`, lignes avec cet `export_ref`).
6. **Compte rendu** : ce qui a été importé, où (`Brut/conversations/{source}/…`), et le fichier de propositions créé dans `Suivi/_propositions/`. Rien n'est appliqué au profil sans son accord.

Format non reconnu ou erreur : dis-le tel quel avec le message, sans réessayer en boucle ; propose `source` forcée une fois si la détection est en cause.
