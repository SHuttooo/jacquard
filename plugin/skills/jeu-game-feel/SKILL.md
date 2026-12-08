---
name: jeu-game-feel
description: Rendre un jeu agréable à jouer (game feel, juice, lisibilité, rythme) - réponse à chaque action, signes avant le danger, courbes de difficulté, et règles de design pour des monstres, objets et mécaniques qui marquent. À utiliser pour concevoir ou améliorer une mécanique, un ennemi, un objet ou une sensation de jeu.
roles: directeur-jeu, dev-unreal, juge-visuel
mots: game feel, juice, ressenti, game design, mecanique, ennemi, monstre, objet, rythme, difficulte, equilibrage, feedback, fun
competences: game-feel, level-design
---

# Game feel et design qui marque

Sources (méthodes réécrites) : principes classiques du « game feel » et du « juice » (réponse immédiate, exagération, anticipation) ; règles de design d'Astro Lab (un signe, une règle en une phrase, une parade par monstre ; un modèle = un objet = un comportement ; la progression donne des choix, pas de la force) ; GameXpert-Bench (la richesse du contenu est ce qui manque le plus aux jeux faits par des agents).

## Chaque action du joueur répond
Pour toute action (frapper, ramasser, sauter, prendre un coup, réussir, échouer), vérifier au moins trois réponses parmi : animation, son, particule, mouvement de caméra (léger), changement d'interface, vibration de manette, ralenti très court. Réponse en moins de 100 ms après l'appui.

## Lisible avant d'être joli
- Le danger s'annonce : un signe (son, lumière, silhouette) AVANT le coup.
- Ce qui se ramasse se distingue du décor (forme, brillance, couleur réservée).
- Une couleur = un sens partout dans le jeu.

## Un ennemi ou une mécanique qui marque
- Un signe reconnaissable, une règle qui tient en une phrase, une parade (dont une à plusieurs dans un jeu coopératif).
- Il « retourne » un geste du joueur (sa voix, son regard, sa confiance, son avidité) ; s'il ne fait que des dégâts, il est fade : le refaire.
- Il réagit avec au moins deux systèmes existants (lumière, bruit, météo, objets, autres ennemis).

## Rythme et difficulté
- Alterner tension et repos ; la pression monte avec le temps de jeu, pas d'un coup.
- La progression entre les parties donne des choix, jamais plus de 25 % de puissance : un nouveau joueur doit pouvoir jouer avec des habitués.
- Les chiffres (dégâts, vitesses, temps) vivent dans des tables de données, jamais en dur dans le code : on règle sans recompiler.

## Vérifier
Une vidéo courte de l'action, vue au ralenti par le juge visuel ; puis l’utilisateur en jeu, qui seul juge le plaisir.
