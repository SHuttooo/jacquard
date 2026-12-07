---
name: design-controle-qualite
description: Contrôler et finir une interface web avant livraison (contraste, espacement, typographie, états, mouvement, détails du navigateur), ou critiquer une interface existante. À utiliser pour une passe de finition, une critique de design ou quand une page « fait IA ».
roles: designer, codeur, relecteur
mots: finition, polish, critique, audit, critique design, qualité, contraste, espacement, ui, états, responsive
---

# Contrôle de qualité d'une interface

Sources : « impeccable » de Paul Bakaus (Apache-2.0, fichiers craft-floor, layout, polish), « hallmark » de Nutlope (MIT). Réécrit pour Jacquard ; aucun script téléchargé.

## Méthode
Regarder le RENDU (capture à la taille réelle de livraison), pas seulement le code. Faire toutes les vérifications ensemble sur la même capture, corriger, puis regarder à nouveau.

## Liste de vérification
- **Contraste** : texte courant et placeholder ≥ 4,5:1, grand texte ≥ 3:1, icônes, contrôles et anneau de focus ≥ 3:1. Sur une surface colorée, teinter le texte secondaire avec la teinte du fond, jamais un gris générique.
- **Profondeur** : une ombre a un décalage et un flou doux ; un halo coloré sans décalage est de la décoration. En sombre, l'élévation vient de la clarté de surface (+3 % par niveau) ou d'un liseré, pas d'ombres.
- **Espacement** : groupes serrés, séparations généreuses, plus d'espace au-dessus d'un titre qu'en dessous. Échelle documentée (base 4) plutôt que valeurs au hasard ; `gap` pour le rythme entre frères.
- **Typographie** : mesure de 45 à 75 caractères, titres équilibrés (`text-wrap: balance`), corps `pretty`, échelle de tailles et de graisses évidente, textes réels testés à chaque largeur (rien ne déborde).
- **Mouvement** : un moment orchestré, courbe exponentielle sortante (`cubic-bezier(0.16, 1, 0.3, 1)`), contenu visible par défaut si le script échoue, `prefers-reduced-motion` respecté.
- **États** : survol, actif, focus clavier, inactif, chargement, erreur, vide, avec du contenu réel et des boutons qui fonctionnent.
- **Surfaces du navigateur** : sélection de texte, curseur de saisie, barres de défilement, anneau de focus, chiffres tabulaires dans les tableaux, tous thématisés avec la palette. C'est le signe le moins cher d'une page construite plutôt qu'assemblée.
- **Textes** : les boutons nomment leur action ; une erreur nomme le problème ET la façon de s'en sortir.
- **Couverture** : chaque exigence du brief est présente et trouvable en quelques secondes.

## À refuser par défaut
Cartes identiques icône + titre + texte comme structure de page (et cartes imbriquées) ; modale pour une tâche qui n'exige ni interruption ni focus protégé ; texte en dégradé ; flou de verre décoratif ; barre colorée sur un seul côté d'une boîte arrondie ; ombres à décalage dur hors d'un univers néo-brutaliste ; jauges et anneaux de progression en guise de contenu ; police monospace comme costume « technique » ; police système comme voix d'affichage d'une page à identité propre.

## Test du plissement d'yeux
Flouter mentalement la page : on doit encore distinguer l'élément principal, le secondaire et les grands groupes dans l'ordre. Sinon, la hiérarchie est à retravailler avant tout détail.

## Adaptation
Vérifier à l'étroit, au moyen, au large, en zoom et avec des textes plus longs (traduction). L'ordre du DOM et du focus clavier doit rester cohérent avec l'ordre visuel. Zones tactiles ≥ 44 px même si le dessin est petit.
