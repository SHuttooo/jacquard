---
name: animation-ui-sobre
description: Décider si et comment animer une interface (durées, courbes, ressorts, retours au clic, entrées et sorties) pour qu'elle paraisse vive sans être lente. À utiliser pour toute transition, micro-interaction, ouverture de menu ou de fenêtre, avant d'écrire du code d'animation.
roles: designer, codeur
mots: animation, transition, easing, micro-interaction, ressort, spring, css, mouvement, hover, framer motion, motion
---

# Animer une interface avec goût

Sources : skills « emil-design-eng » et « animate » d'Emil Kowalski (dépôt emilkowalski/skills, MIT), « impeccable » (Paul Bakaus, Apache-2.0). Réécrit en français et condensé.

## 1. Faut-il animer ?
Selon la fréquence d'usage :
- Des centaines de fois par jour (raccourcis clavier, palette de commandes) : AUCUNE animation.
- Des dizaines de fois (survols, navigation de liste) : supprimer ou presque.
- De temps en temps (fenêtres, tiroirs, notifications) : animation standard.
- Rare ou première fois (accueil, célébration) : on peut ajouter du plaisir.
Jamais d'animation sur une action déclenchée au clavier.

## 2. Pourquoi ?
Raisons valables : cohérence spatiale (une notification sort du côté d'où elle est entrée), indication d'état, explication, retour d'action (le bouton s'enfonce), éviter un changement brutal. « Ça fait joli » n'en est pas une pour un élément vu souvent.

## 3. Quelle courbe ?
- Entrée ou sortie : ease-out. Déplacement à l'écran : ease-in-out. Survol de couleur : `ease`. Mouvement continu : linéaire.
- JAMAIS ease-in pour une interface : il démarre lentement, donc paraît lent.
- Les courbes natives sont trop molles. Définir des variables :
```css
--ease-out: cubic-bezier(0.23, 1, 0.32, 1);
--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
```
Autre courbe d'arrivée assurée : `cubic-bezier(0.16, 1, 0.3, 1)`. Pas de rebond ni d'élastique par réflexe.

## 4. Quelle durée ?
Retour de bouton 100 à 160 ms ; infobulle 125 à 200 ; menu déroulant 150 à 250 ; fenêtre ou tiroir 200 à 500 ; explication marketing plus long. Une animation d'interface reste sous 300 ms, sauf fenêtres, tiroirs et notifications. Sortie plus rapide que l'entrée. Un menu à 180 ms paraît plus réactif qu'à 400 ms ; une infobulle déjà ouverte rend les suivantes instantanées.

## Règles de finesse
- Rien n'apparaît à partir de rien : partir de `scale(0.95)` + opacité 0, jamais de `scale(0)`.
- Chaque bouton a un état `:active` (par exemple `transform: scale(0.97)`).
- Les menus contextuels et popovers partent de leur déclencheur (`transform-origin`), les fenêtres modales restent centrées.
- Jamais `transition: all` : lister les propriétés exactes.
- Le survol ne déplace pas l'élément lui-même (il glisserait hors du pointeur et clignoterait) : l'enfant bouge, le parent reste fixe. Un aperçu optionnel attend que le pointeur se stabilise (délai seulement à l'entrée).
- Animer `transform` et `opacity` ; flou, `clip-path`, masque, ombre sont permis s'ils restent fluides sur une petite zone.
- Contenu visible par défaut : si le script échoue, rien ne doit rester caché.

## Ressorts
Pour le glisser avec élan, ce qui doit paraître vivant, les gestes interruptibles, les effets de suivi de souris décoratifs. Avec Motion (ex-Framer Motion) : `useSpring` adoucit une valeur liée au pointeur (par exemple raideur 100, amortissement 10). Réserver au décoratif : un graphique fonctionnel ne suit pas la souris avec du ressort.

## Une seule scène marquante
Une page = un moment d'entrée orchestré (chargement ou révélation), pas des entrées « glisse et fond » sur chaque section ni des survols sur chaque carte. Voir `animation-choregraphie-performance` pour coordonner plusieurs éléments, et `gsap-animation` pour des séquences complexes ou liées au défilement.

## Accessibilité
Respecter `prefers-reduced-motion` : remplacer les mouvements par des fondus courts ou aucune animation. Durée de retour d'action trop longue = latence ressentie.
