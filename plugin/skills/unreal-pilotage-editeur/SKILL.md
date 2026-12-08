---
name: unreal-pilotage-editeur
description: Piloter l'éditeur Unreal par un serveur MCP (EngineWire, MCP officiel d'UE 5.8) ou par le Python de l'éditeur sans fenêtre - trouver la bonne action, écrire puis relire, annuler, et ne jamais prendre la main sur le PC de jeu sans accord. À utiliser pour créer ou modifier niveaux, acteurs, Blueprints, matières, interface ou assets dans Unreal.
roles: dev-unreal, artiste-technique, testeur-jeu
mots: unreal, editeur, mcp, enginewire, blueprint, niveau, map, acteur, umg, niagara, pcg, python unreal, remote control, pie
competences: unreal-editeur-mcp, unreal-blueprint
---

# Piloter l'éditeur Unreal

Sources (méthodes réécrites ; aucun script repris) : documentation d'EngineWire (ChiR24, MIT : un seul outil « unreal » qui cherche ses actions en langage courant, serveur HTTP local avec jeton de capacité, relecture et journal des changements) ; MCP expérimental d'Epic dans UE 5.8 (outils de base, un appel = une annulation) ; serveurs fondés sur Remote Control et le Python de l'éditeur ; pièges vus sur Astro Lab.

## Trois voies, dans cet ordre
1. **Éditeur ouvert avec un serveur MCP** (EngineWire sur le port local 3000, ou le MCP d'Epic) : pour construire et regarder. Seulement si l’utilisateur a ouvert l'éditeur ou l'a permis, et qu'il ne joue pas.
2. **Python de l'éditeur sans fenêtre** (commandlet en ligne de commande, rendu désactivé) : imports, création d'assets en série, tables de données, contrôles. Ne prend pas l'écran ; reste un travail lourd, donc attend la fin d'une partie.
3. **Fichiers texte** (C++, config .ini, CSV de tables) : sans éditeur, puis compilation éditeur fermé.

## Avec un serveur MCP
- Chercher l'action en mots simples avant de l'appeler ; lire sa description et ses paramètres ; ne pas deviner un nom.
- Regrouper : plusieurs créations dans un seul appel (lot ou script), dans une seule transaction quand le serveur le permet.
- Écrire puis RELIRE : après chaque changement, relire l'état (acteur, propriété, graphe du Blueprint) et le comparer à l'attendu. Un « ok » du serveur n'est pas une preuve.
- Une capture de la vue après chaque étape visible (skill jeu-preuves-visuelles).
- Si quelque chose tourne mal : annuler (Ctrl+Z côté éditeur, ou action d'annulation), puis arrêter et le dire.
- Le jeton de capacité reste dans le projet ; ne jamais le recopier dans un message ni un fichier suivi par Git.
- Pas de partie dans l'éditeur (PIE) ni de fenêtre de jeu sur le PC de l’utilisateur sans son accord écrit.

## Blueprints
- Préférer le C++ pour la logique, le Blueprint pour l'assemblage et le réglage. Un Blueprint créé par l'agent se relit : graphe, variables, compilation sans erreur.
- Modifier les valeurs par défaut d'un Blueprint par Python ne tient pas toujours : relire après sauvegarde.

## Niveaux et assets
- Graine de carte et liste des cartes au même endroit pour tous les outils ; jamais de chemin de carte en dur dans un script.
- Rien ne flotte ni ne s'enfonce : vérifier la hauteur du sol sous chaque acteur posé.
- Un script qui modifie des assets les verrouille d'abord (Git LFS) et le dit dans son compte rendu.
