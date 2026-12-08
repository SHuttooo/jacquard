---
name: jeu-playtest-agent
description: Faire jouer un agent au jeu comme un joueur (entrées simulées, observation de l'écran) pour trouver ce qui bloque, ennuie ou casse, sans lui donner la grille du juge. À utiliser seulement sur une machine de test ou pendant un créneau donné par l’utilisateur, jamais pendant qu'il joue.
roles: testeur-jeu, juge-visuel
mots: playtest, testeur joueur, bot, agent joueur, entrees simulees, pie, partie, exploration, jeu
competences: playtest, unreal-tests
---

# Playtest par un agent

Sources (méthodes réécrites) : Play2Code et PlaytestArena (un agent joue sans connaître la grille, rend un résumé et des corrections ; c'est l'élément qui fait le plus gagner) ; Game-Creation-Agents (agent de jeu qui explore la version en marche) ; serveurs MCP Unreal qui lancent une partie dans l'éditeur avec des entrées simulées et des captures.

## Quand
- Machine de test, ou PC de l’utilisateur pendant un créneau qu'il a donné par écrit. Jamais pendant qu'il joue, jamais une fenêtre surprise.
- Après que le juge visuel a accepté le lot (inutile de jouer une version qui ne s'affiche pas bien).

## Comment jouer
1. Le joueur-agent reçoit seulement : le but du jeu en une phrase, les commandes, et la zone à jouer. PAS le contrat ni la grille (sinon il « joue pour le test »).
2. Il joue par petites séquences : entrée simulée, attente courte, capture, décision suivante. 10 à 20 minutes au plus par passe.
3. Il note ce qu'il vit, au fil de l'eau : où il hésite, ce qu'il n'a pas compris, ce qui le bloque, ce qui casse (tombe dans le décor, reste coincé, rien ne se passe), et ce qui lui a plu.

## Compte rendu
- Résumé de partie en 5 lignes : ce qu'il a essayé, jusqu'où il est allé.
- Problèmes, du plus grave au moins grave, chacun avec sa capture et l'heure de la vidéo.
- Corrections proposées en termes de jeu (« un panneau à l'entrée de la grotte »), pas de code.
- Le constructeur choisit lesquelles appliquer ; l’utilisateur tranche ce qui change le jeu.
