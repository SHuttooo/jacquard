---
name: jeu-preuves-visuelles
description: Produire les preuves visuelles d'un lot de jeu Unreal sans prendre l'écran du joueur - captures aux caméras fixes, avant et après, courte vidéo, rangement et nommage. À utiliser après une compilation verte, avant de passer la main au juge visuel.
roles: testeur-jeu, dev-unreal, artiste-technique
mots: capture, screenshot, video, preuve, camera, highresshot, rendu hors ecran, avant apres, jeu, unreal
competences: playtest, juge-visuel
---

# Preuves visuelles d'un lot

Sources (méthodes réécrites) : GameDevBench (captures de l'éditeur et vidéo de partie : la vidéo aide souvent plus que les captures) ; workflow v4 d'Astro Lab (une capture par point de todo, avec la commande pour le revoir) ; tests de comparaison de captures d'Unreal (automatisation, Horde).

## Où et quand
- Jamais sur l'écran de l’utilisateur ni pendant qu'il joue. Les captures se font éditeur ouvert à sa demande, ou en rendu hors écran (option de rendu hors écran d'Unreal), ou sur une machine de test.
- Si le PC est en mode jeu, le travail attend : dis-le dans le compte rendu au lieu d'insister.

- Le mode sans rendu (null RHI) sert aux tests de logique seulement : il donne des images noires. Pour des captures, il faut le rendu hors écran avec la carte graphique.

## Résumé texte de l'état du jeu
À chaque capture ou image clé, écrire à côté un court état lisible (position du joueur, vie, objectif en cours, ennemis proches, menu ouvert). Le juge croise ce qu'il voit avec cet état : une barre de vie pleine à l'image et « vie 20 % » dans l'état, c'est un bug d'interface. Source : game-creator d'opusgamelabs (rendu du jeu en texte).

## Caméras fixes
- Chaque zone du jeu a une liste de caméras nommées (position, rotation, heure du jeu, graine de carte), rangée dans donnees/cameras.yaml du projet. Une nouvelle zone ajoute ses caméras ; on ne les déplace pas d'un lot à l'autre, sinon la comparaison ne veut plus rien dire.
- Deux vues par critère au moins : une large (contexte), une proche (détail). Interface affichée ET masquée quand le critère touche l'interface.

## Vidéo
- Pour un critère qui bouge (animation, réaction, effet, rythme) : 10 à 20 secondes, images à taux fixe, même trajet de caméra ou même entrée simulée à chaque lot.
- Le juge reçoit aussi 6 à 12 images clés tirées de la vidéo (l'atelier sait extraire des images d'une vidéo).

## Rangement
donnees/lots/<numéro>/preuves/ : <camera>-avant.png, <camera>-apres.png, <critere>-video.mp4, et un index.md qui dit pour chaque fichier le critère qu'il prouve et la commande pour le refaire. Images en PNG, largeur 1600 au plus pour le juge (garder l'original à part si besoin).

## Contrôles avant de passer au juge
- Pas d'image noire, de chargement, de damier de texture manquante non voulu, de texte de débogage à l'écran (sinon refaire la capture, ce n'est pas au juge de trier).
- Les captures avant et après ont bien la même caméra et la même heure de jeu.
