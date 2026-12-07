---
name: animation-choregraphie-performance
description: Coordonner plusieurs éléments qui bougent ensemble (listes décalées, entrée de héros, enchaînements) et diagnostiquer une animation qui saccade. À utiliser pour une séquence multi-éléments ou quand une animation web perd des images.
roles: designer, codeur
mots: chorégraphie, stagger, séquence, saccade, jank, fps, performance, will-change, transform, animation, fluidité
---

# Chorégraphie et fluidité du mouvement

Sources : skills « choreograph » et « animation-performance » d'Emil Kowalski (emilkowalski/skills, MIT), « impeccable » (Paul Bakaus, Apache-2.0). Réécrit et condensé.

## Chorégraphie : surtout retirer des pièces
Les agents ajoutent : chaque enfant reçoit `delay: i * 0.1`, le panneau glisse puis ses éléments défilent, l'ancienne vue attend poliment la nouvelle. Chaque pièce est jolie seule ; ensemble, l'utilisateur attend la fin du spectacle. Retirer des pièces et lancer le reste en parallèle.

Règles :
1. **Une entrée par conteneur** : si le panneau glisse, son contenu est déjà là. Jamais l'entrée du parent ET un décalage des enfants.
2. **Pas de décalage sur ce qui s'ouvre cent fois par jour** (menus, palettes, onglets, lignes de liste) : tout apparaît ensemble, ou sans animation.
3. **Décalage uniforme interdit** : mêmes délais, mêmes distances partout = effet métronome. Varier selon l'importance ; total plafonné (par exemple moins de 400 ms de délai cumulé).
4. **Jamais bloquer l'interaction** : tout ce qui est visible est cliquable tout de suite.
5. **Survivre à l'interruption** : une séquence relancée en plein vol ne se casse pas ni ne rejoue dans le désordre.
6. Séquencer seulement quand l'ordre a un sens (lecture, cause et effet, arrivée physique). Une séquence juste se lit comme un seul geste, une vague.
Méthode : lister les éléments qui bougent à cause de l'événement, donner à chacun un rôle (acteur principal, soutien, immobile), puis décider ordre, recouvrement et ce qui reste fixe.

## Diagnostic de saccade
Lire d'abord le symptôme, nommer la cause, puis corriger. « J'ai ajouté will-change et ça semble mieux » n'est pas un diagnostic.
- Ça saccade : animer `transform` et `opacity`, pas `width`, `height`, `top`, `left`, `margin`. Si une propriété moins chère donne le même visuel, l'utiliser.
- Ombre qui saccade : `filter: drop-shadow()` plutôt que d'animer `box-shadow` (mesurer selon le navigateur).
- Saccade seulement pendant la navigation ou le chargement : fil principal occupé ; passer l'animation en CSS ou Web Animations pour qu'elle tourne hors du fil principal.
- Jamais `transition: all`.
- `will-change` est le DERNIER recours, posé seulement sur ce qui bouge réellement, jamais sur tout « au cas où ».
- Le MacBook du développeur est la machine la moins représentative : viser un téléphone milieu de gamme ; sur un écran 120 Hz, le budget par image est divisé par deux.
- Ne jamais conclure « c'est fluide » depuis une machine rapide : dire ce qui est vérifié dans le code et ce qui demande un enregistrement sur un vrai appareil.
- Beaucoup d'éléments : un seul stagger plutôt que des centaines de tweens ; ne pas animer ce qui est hors écran.

## Mise en pratique
Tester avec le navigateur sans écran (capture à plusieurs instants de la séquence, enregistrement si disponible sur le PC via `executer_sur_pc`) et regarder les images avant d'annoncer « fait ».
