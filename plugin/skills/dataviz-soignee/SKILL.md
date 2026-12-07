---
name: dataviz-soignee
description: Concevoir des graphiques et tableaux de bord lisibles et élégants (choix du type de graphique, SVG sur mesure, couleurs, accessibilité, honnêteté des échelles). À utiliser pour tout graphique, courbe, indicateur ou tableau de bord destiné à être regardé.
roles: designer, analyste-donnees, codeur
mots: graphique, dataviz, visualisation, tableau de bord, dashboard, courbe, barres, svg, d3, chart, indicateur, légende
---

# Visualisation de données soignée

Sources : référence « data-viz » de « hallmark » (Nutlope, MIT) et table de types de graphiques de « ui-ux-pro-max » (nextlevelbuilder, MIT). Réécrit. Pour l'analyse elle-même (calculs, incertitudes), voir `analyse-donnees`.

## 1. Choisir la forme d'abord
- Une valeur : une tuile avec grand chiffre et qualificatif en mots, jamais un graphique à une barre.
- 2 à 5 valeurs à comparer : une rangée de chiffres ou des barres horizontales, triées par valeur.
- Évolution dans le temps : une ligne (jamais pour moins de 4 points : tuile) ; au maximum 6 séries.
- Plus d'environ 7 catégories : un tableau, pas plus de couleurs.
- Parties d'un tout : une barre empilée horizontale ; éviter secteurs, anneaux et jauges (si secteurs : 5 parts maximum, étiquetées en %, la plus grande à midi).
- Grands volumes : moins de 1000 points en SVG, au-delà canevas avec sous-échantillonnage, au-delà de 10 000 agréger.

## 2. Construction (SVG écrit pour les données, sans bibliothèque lourde)
- Barres : épaisseur ≤ 24 px, espaces de 2 à 4 px, base TOUJOURS à zéro, arrondi de 2 px au plus côté valeur seulement.
- Lignes : trait de 2 px ; marqueurs seulement aux points annotés ; un petit dégradé de remplissage vers transparent est toléré sous une ligne simple.
- Grille : 3 à 5 lignes horizontales de 1 px pleines, jamais en pointillé ; l'axe n'est que la première ligne de grille.
- UN seul axe vertical : jamais deux axes (c'est la façon classique de fabriquer une corrélation). Deux unités = deux petits graphiques côte à côte.
- Ni ombres, ni 3D, ni dégradés dans les marques.
- Annoter directement (étiquettes sur les séries) plutôt qu'une légende éloignée ; infobulle au survol et au clavier.

## 3. Couleur
- Une série qui argumente en accent, le reste en neutre : si toutes les séries crient, aucune ne se détache.
- Multi-séries : rampe de clarté sur la teinte d'accent (pas de 12 à 15 % de clarté), dans un ordre fixe ; séries de contexte en gris atténué. Seconde teinte seulement si elle est déclarée dans la palette.
- Le texte ne prend jamais la couleur des données ; l'identification se fait par pastille à côté de l'étiquette.
- Chiffres tabulaires partout (valeurs, axes, tableaux).
- Accessibilité : ne jamais distinguer par la teinte seule ; ajouter styles de trait (plein, tireté, pointillé), motifs ou étiquettes directes. Pour les secteurs ou barres, contours de groupe ou motifs.
- Mode sombre : teintes un peu plus claires et moins saturées, grille depuis la bordure sombre, remplissage dégradé à moitié d'opacité.

## 4. Honnêteté
- Vrais chiffres, ou un emplacement de texte vide plutôt qu'une série inventée. Des données d'exemple sont signalées « exemple » et ne ressemblent jamais à un chiffre réel.
- Axe tronqué = exagération : l'annoncer (« l'axe commence à 94 % ») quand les données vivent vraiment dans une bande étroite.

## 5. Tableau de bord
Moins de chiffres, plus vrais : un chiffre héros (tuile), un graphique d'appui, un tableau. Un mur de six jauges est le signe qu'il faut tout reprendre.

## Outils
Graphiques en SVG codé à la main, ou D3 (bibliothèque libre) pour les cas complexes, ou en Python (matplotlib) quand l'analyse tourne côté PC ; rendre en PNG, regarder l'image, corriger. Si le service Kroki est installé, il rend aussi des diagrammes depuis du texte (organigrammes, séquences).
