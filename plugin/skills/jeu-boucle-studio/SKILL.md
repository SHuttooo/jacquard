---
name: jeu-boucle-studio
description: La boucle complète pour faire avancer un jeu vidéo (Unreal ou autre moteur) avec plusieurs agents - cadrer, écrire le contrat du lot, construire, vérifier par les tests, capturer des preuves, faire juger par un juge qui ne voit pas le code, corriger, puis faire tester l’utilisateur. À utiliser dès qu'un travail touche un jeu, avant de lancer des fils.
roles: pilote-projet, orchestrateur, directeur-jeu, dev-unreal, testeur-jeu, juge-visuel
mots: jeu, jeu video, unreal, unreal engine, ue5, game, gamedev, studio, boucle, lot, playtest, juge, captures
competences: game-design, juge-visuel, playtest
---

# La boucle du studio de jeu

Sources (méthodes réécrites pour Jacquard, rien de copié) : RSIGame (garder le meilleur état obtenu, liste de contrôle qui grandit) ; article d'Anthropic sur les harnais longs (planificateur, constructeur, évaluateur séparé, contrat de sprint) ; Game-Creation-Agents de Tencent (critique « aveugle au code », seuils par dimension, réparation bornée) ; Play2Code (un agent qui JOUE et rend des corrections) ; GameXpert-Bench et GameDevBench (les agents réussissent le cœur jouable mais ratent les défauts à l'exécution et les régressions ; les captures et la vidéo font gagner 5 à 11 points) ; la méthode d'Astro Lab (todo d'abord, lots figés, « à tester » puis « fait » par l’utilisateur seul).

## Pourquoi cette boucle
Un agent qui note son propre travail le surnote. Un jeu qui compile peut être injouable. Il faut donc : un contrat écrit avant de coder, des preuves à l'écran, et un juge séparé qui ne lit pas le code.

## Les étapes (une passe = un lot)
1. **Cadrer** (directeur-jeu) : relire la vision du jeu et le CONTEXTE.md du projet. Une demande nouvelle reçoit une fiche : pilier servi, où, avec quoi elle réagit, ce qu'il faut autour (modèle, son, texte, interface), comment le joueur la comprend.
2. **Contrat du lot** (skill jeu-contrat-de-lot) : 3 à 12 critères OBSERVABLES, chacun avec la preuve attendue (capture, vidéo, test, journal). Le juge relit le contrat avant le début : un critère qu'il ne pourra pas juger est réécrit.
3. **Construire** (dev-unreal, artiste-technique) : petits pas, compilation éditeur fermé, une branche par domaine. Règles du moteur : skills unreal-cpp-regles et unreal-pilotage-editeur.
4. **Vérifier sans écran** (testeur-jeu) : compilation, tests automatiques sans rendu, journaux sans erreur de matière ni d'assertion (skill unreal-tests-auto). Rouge : retour au constructeur, pas au juge.
5. **Capturer** (testeur-jeu) : captures aux caméras fixes du lot, avant et après, plus une courte vidéo si le critère bouge (skill jeu-preuves-visuelles). Jamais l'écran de l’utilisateur.
6. **Juger** (juge-visuel, un AUTRE modèle que le constructeur) : il ne voit que le contrat, la vision du jeu et les preuves. Il note avec la grille (skill jeu-grille-juge) et cite la capture de chaque constat.
7. **Jouer** (facultatif, playtest par agent, skill jeu-playtest-agent) : quand une machine de test ou un créneau PC est donné, un agent joue sans connaître la grille et rend ce qu'il a vécu.
8. **Corriger** : au plus 3 tours constructeur → juge. Au 3e échec, s'arrêter et poser la question à l’utilisateur avec les captures et une recommandation.
9. **Faire tester l’utilisateur** : le lot passe « à tester » avec où regarder et quoi faire (au plus 10 points par séance). Lui seul met « fait ».

## Règles
- **Le PC de l’utilisateur sert à jouer** : compiler et ouvrir l'éditeur seulement quand il l'a permis et qu'il ne joue pas ; jamais lancer le jeu ni une fenêtre qui prend l'écran sans son accord écrit. Le travail lourd attend la fin de sa partie.
- **Modèles différents** : le juge n'est jamais le modèle qui a construit. Gemini est fort sur l'image, Codex sur le code, Claude sur la conception : les faire tourner.
- **Rien de plus que le contrat** : une idée en plus va dans le carnet d'idées du projet, pas dans le lot.
- **Le code fait foi, la doc peut mentir** : chercher dans le code avant d'affirmer qu'un système existe.
- **Trace** : chaque lot laisse son contrat, ses preuves et le verdict du juge dans donnees/lots/<numéro>/ du projet.

## Garder le meilleur, ne jamais reculer
- Après chaque jugement, note le score du lot dans donnees/lots/index.md. Si un nouvel essai fait moins bien que le meilleur, on repart du meilleur (instantané Git), pas du dernier.
- Chaque défaut corrigé ajoute une ligne à donnees/regression.md du projet (question oui/non + caméra ou vidéo qui la prouve). Le juge repose toutes ces questions à chaque lot : la liste ne fait que grandir.
- L’utilisateur ne joue qu'en fin de jalon, 2 minutes, quand le juge n'a plus rien de grossier à signaler. Ses notes vont dans donnees/notes-proprio.md et servent à étalonner le juge.
