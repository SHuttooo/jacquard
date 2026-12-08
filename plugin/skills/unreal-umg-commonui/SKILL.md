---
name: unreal-umg-commonui
description: Méthode pour l'interface d'un jeu Unreal Engine 5 (UMG, CommonUI) - séparer logique et affichage, mettre à jour sans Tick, gérer manette et clavier, vérifier la lisibilité en jeu. À utiliser pour créer, relire ou tester des menus, un HUD ou des écrans.
roles: dev-unreal, artiste-technique, relecteur, testeur-jeu
mots: umg, commonui, interface, ui, hud, menu, widget, blueprint, manette, focus, lisibilite, texte, localisation
competences: unreal-umg, unreal-blueprint
---

# Interface du jeu (UMG et CommonUI)

Sources (méthodes réécrites) : documentation d'Epic sur UMG et CommonUI ; guide de style Unreal d'Allar (nommage, rangement) ; GameUIAgent (les défauts d'interface se voient mieux sur capture que dans le code) ; audits du 07/12.

## Partage C++ et Blueprint
- Les règles (prix, inventaire, conditions) restent en C++ ou dans des données, testables. Le widget ne fait qu'afficher et transmettre les clics.
- Le Blueprint sert à assembler et régler : mise en page, animations, couleurs.

## Mettre à jour sans Tick
- Pas de liaison de propriété évaluée à chaque image. Le widget s'abonne à un événement (« vie changée ») et se met à jour à ce moment-là.
- Les listes longues utilisent une vue de liste qui recycle ses lignes.

## Manette, clavier, souris
- Avec CommonUI : une pile d'écrans actifs, un seul écran a le focus. Chaque écran dit quelles touches il affiche en bas.
- Tester chaque menu à la manette seule : on doit pouvoir tout atteindre et revenir en arrière sans souris.

## Lisibilité (ce que voit le juge)
- Texte lisible à 1080p et en 4K, contraste suffisant sur le fond le plus clair du jeu.
- Aucun texte coupé dans la langue la plus longue (faire une passe avec des textes allongés de 30 %).
- Captures interface affichée et masquée, à une résolution basse et une haute.

## Nommage et rangement
Préfixe WBP_ pour les widgets, un dossier par écran, styles communs dans un seul endroit (couleurs, polices) au lieu de valeurs recopiées.
