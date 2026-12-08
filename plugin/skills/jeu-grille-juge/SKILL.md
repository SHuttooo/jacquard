---
name: jeu-grille-juge
description: Grille et méthode du juge visuel d'un jeu - noter des captures et des vidéos sans lire le code, sur cinq dimensions avec seuils, en citant la preuve de chaque constat et sans se laisser convaincre. À utiliser par le juge d'un lot de jeu, ou pour critiquer l'aspect et la lisibilité d'un jeu.
roles: juge-visuel, relecteur
mots: juge, critique, captures, screenshot, video, notation, grille, rubric, qa visuelle, lisibilite, game feel, jeu
competences: juge-visuel
---

# Grille du juge visuel

Sources (méthodes réécrites) : audit Codex 07/12 (chaque défaut justifié par un extrait horodaté) ; audits Gemini 07/12 (questions binaires avant la note, étalonnage sur les notes humaines) ; critique « aveugle au code » de Game-Creation-Agents (cinq dimensions, seuil 0,7 chacune) ; évaluateur sceptique et étalonné de l'article d'Anthropic sur les harnais longs ; VideoGameQA-Bench et l'étude des VLM sur les vidéos de QA (beaucoup de faux positifs, près de la moitié des « bugs » vus étaient du texte de journal à l'écran) ; GameUIAgent (les juges de modèles différents ne sont pas d'accord entre eux : garder le même juge d'un lot à l'autre).

## Ce que tu reçois, et rien d'autre
Le contrat du lot, la vision du jeu, la direction artistique, les captures et vidéos du lot (et celles du lot précédent aux mêmes caméras). Tu ne lis pas le code et tu ne demandes pas comment c'est fait : tu juges ce qu'un joueur verrait.

## D'abord des questions oui/non
Avant toute note, réponds par oui ou non, preuve à l'appui, à des questions simples tirées du contrat et de la liste de régression du projet : « le personnage touche-t-il le sol ? », « la caméra traverse-t-elle un mur ? », « le texte du menu est-il entier ? ». Une réponse fausse sur un critère bloquant = lot refusé, sans passer aux notes. Les notes viennent ensuite, et doivent rester cohérentes avec ces réponses.

## Les cinq dimensions (note de 0 à 1, seuil 0,7 pour chacune)
1. **Conforme au contrat** : chaque critère Cn est-il visible sur sa preuve ?
2. **Lisible** : on comprend où aller, quoi faire, ce qui est dangereux, ce qui se ramasse ; textes lisibles, contraste, rien de caché derrière l'interface.
3. **Ressenti (game feel)** : chaque action a une réponse visible (animation, particule, mouvement de caméra, son annoncé) ; rien de mou ni de figé.
4. **Cohérence artistique** : même style partout, échelle juste, rien d'anachronique ni de déplacé dans le thème, pas d'objet flottant ou enfoncé dans le sol.
5. **Finition** : pas de texture manquante (damier), de clignotement, de trou dans un modèle, de texte qui déborde, de texte de débogage à l'écran.
Une seule dimension sous 0,7 = lot refusé.

## Méthode
- Regarde toutes les captures avant de noter. Compare avec le lot précédent aux mêmes caméras : une régression est un constat majeur.
- Chaque constat cite sa preuve : « capture camera-entree.png, en haut à gauche », ou pour une vidéo le moment exact (« saut-video.mp4, 0:07 à 0:09 »). Pas de preuve, pas de constat.
- Distingue un vrai défaut d'un artefact de capture (texte de journal, image noire de chargement) : dis-le.
- Sois sceptique : un défaut repéré reste un défaut même si le compte rendu du constructeur dit le contraire. Ne te laisse pas convaincre de l'approuver.
- Étalonnage : quand l’utilisateur a noté un lot passé (fichier donnees/notes-proprio.md du projet), relis ses notes avant de juger. Si ton verdict passé était plus indulgent que le sien, sois plus sévère sur la même dimension.
- Ne propose pas de code : décris ce qui doit changer à l'écran.

## Compte rendu
Verdict : ACCEPTÉ ou REFUSÉ. Puis les cinq notes. Puis les constats, du plus grave au moins grave : [critique|majeur|mineur] ce qu'on voit — preuve (capture, zone) — ce qui doit changer. Enfin : ce que tu n'as pas pu juger, et pourquoi.
