---
name: accessibilite-interface
description: Rendre une interface web accessible et agréable au toucher (clavier, lecteur d'écran, contraste, cibles tactiles, formulaires, mouvement réduit). À utiliser en fin de tout travail d'interface, ou pour auditer une page existante.
roles: designer, codeur, relecteur
mots: accessibilité, a11y, clavier, focus, aria, contraste, tactile, formulaire, wcag, mobile, responsive
---

# Accessibilité et ergonomie d'une interface

Sources : priorités d'accessibilité et d'interaction de « ui-ux-pro-max » (nextlevelbuilder, MIT), « impeccable » (Paul Bakaus, Apache-2.0), « frontend-design » (Anthropic, Apache-2.0). Réécrit. (Le skill d'audit de Vercel, sans licence déclarée, n'a pas été repris.)

## Par ordre de priorité
1. **Accessibilité (critique)** : contraste 4,5:1 ; texte alternatif des images utiles (vide pour les décoratives) ; tout au clavier avec un ordre logique ; boutons-icônes avec nom accessible (`aria-label`) ; jamais retirer l'anneau de focus (le remplacer par un meilleur).
2. **Toucher et interaction (critique)** : cibles ≥ 44×44 px, espacées d'au moins 8 px ; rien qui dépende du seul survol ; retour visible dès l'action (chargement, état en cours) ; pas de changement d'état instantané à 0 ms quand une transition aide à comprendre.
3. **Performance** : images WebP ou AVIF, chargement différé, espace réservé pour éviter le décalage de mise en page (CLS < 0,1) ; éviter de lire et d'écrire le DOM en alternance.
4. **Cohérence de style** : une seule famille d'icônes SVG (jamais d'emojis), un seul langage visuel, pas de mélange plat/skeuomorphe.
5. **Mise en page responsive** : mobile d'abord, balise viewport, pas de défilement horizontal, largeurs fluides, zoom autorisé.
6. **Typographie et couleur** : corps ≥ 16 px, interligne ≈ 1,5, jetons de couleur sémantiques plutôt que hex dans les composants ; jamais gris sur gris.
7. **Animation** : durées adaptées au contexte, mouvement qui signifie quelque chose, jamais `width`/`height` animés, `prefers-reduced-motion` géré.
8. **Formulaires** : étiquette visible (jamais le seul placeholder), erreur à côté du champ avec la solution, aide sous le champ, découverte progressive pour ne pas submerger.
9. **Navigation** : retour prévisible, barre du bas ≤ 5 entrées, liens profonds, pas de menu surchargé.
10. **Graphiques** : légende, infobulle, couleurs accessibles, jamais la couleur seule (voir `dataviz-soignee`).

## Vérifications rapides
- Parcourir toute la page avec Tab : chaque contrôle est atteint, l'ordre est logique, le focus est visible et jamais masqué par un bandeau fixe.
- Les messages dynamiques (erreurs, compteurs) sont annoncés (`role="status"` ou `aria-live`).
- Les glisser-déposer ont une alternative simple (clic, boutons).
- Les erreurs de saisie disent quoi corriger ; aucune authentification qui oblige à retenir ou recopier un code sans possibilité de coller.
- Les étiquettes de badge et de pastille ne se tronquent pas ; les titres ne laissent pas un mot orphelin (`text-wrap: balance`).
- Écriture de droite à gauche : mirrorer la mise en page et relire icônes et animations directionnelles.
- Contrôle visuel : capture à 320, 768 et 1280 px de large, avec zoom 200 %.
