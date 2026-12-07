---
name: motion-design
description: Faire une courte animation ou un titre animé (intro de vidéo, générique, carte animée) avec Remotion, ou une animation explicative scientifique (maths, robotique, apprentissage par renforcement) avec Manim, rendue en MP4 ou GIF par l'outil animation_rendre de l'atelier du NAS. À lire avant toute demande d'animation ou de motion design.
roles: designer
mots: animation, motion, motion design, titre anime, intro, generique, remotion, manim, video
---

# Motion design (atelier du NAS)

## Quel moteur
- Titre animé simple : `animation_rendre` SANS code, avec texte, sous_titre, duree_s (4 par défaut), cadre (16:9, 9:16 pour un téléphone, 1:1), style (sombre ou clair), couleurs. Le plus rapide et le plus sûr.
- Animation sur mesure : moteur `remotion`, `code` = un composant React (TSX, `export default`), avec `useCurrentFrame`, `useVideoConfig`, `spring`, `interpolate`, `AbsoluteFill` importés de « remotion ». Il reçoit les props (texte, sous_titre, couleurs…). Aucun import réseau, aucune image externe : formes, texte, SVG en ligne.
- Explication scientifique : moteur `manim`, `code` = un script avec `from manim import *` et une classe `Scene` (Text, MathTex, Axes, Arrow, Transform…).
Non listé : `chercher_outil` pour le mode d'emploi, `utiliser_outil` pour l'appel.

## Méthode
1. Écris d'abord le message de l'animation en une phrase (ce qu'on doit retenir), puis 2 à 4 temps (apparition, mise en valeur, sortie).
2. Premier rendu en `qualite: 'legere'` pour vérifier le mouvement, puis `normale` ou `haute`.
3. Durée courte : 3 à 8 s pour un titre, moins de 60 s pour une explication. Long : `nuit: true`.
4. Erreur de compilation : lis le journal rendu par l'outil, corrige le code, relance.
5. Regarde la vidéo dans l'aperçu avant de dire que c'est fait ; dis l'écart restant avec ce qui était demandé.
6. Garde le code dans le projet (fichier .tsx ou .py) pour pouvoir le retoucher.
