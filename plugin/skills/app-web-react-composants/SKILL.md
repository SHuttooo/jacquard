---
name: app-web-react-composants
description: Construire une application ou un artefact web soigné avec React, Tailwind et une bibliothèque de composants (shadcn/ui, Radix, Magic UI), en évitant le rendu générique. À utiliser pour une interface applicative interactive qui demande de l'état, des composants et une vraie finition.
roles: designer, codeur
mots: react, tailwind, shadcn, radix, magic ui, composants, vite, interface, application web, artefact, typescript
---

# Application web React soignée

Sources : « web-artifacts-builder » d'Anthropic (anthropics/skills, Apache-2.0), bibliothèques shadcn/ui (shadcn-ui/ui, MIT) et Magic UI (magicuidesign/magicui, MIT). Les scripts d'amorçage du skill d'origine ne sont PAS repris ; seules les consignes sont réécrites.

## Pile recommandée
React + TypeScript + Vite, Tailwind CSS, composants shadcn/ui (copiés dans le projet, sur Radix : accessibles par construction), icônes d'une seule bibliothèque SVG. Pour un fichier unique à partager, regrouper en un seul HTML autonome avec le bundler du projet, après accord pour toute installation de paquets.

## Mise en forme : éviter « le rendu IA »
Éviter : mises en page tout centrées, dégradés violets, coins arrondis identiques partout, police Inter par défaut, cartes toutes semblables. Définir d'abord les jetons de design (couleurs sémantiques, échelle typographique, rayons selon la hiérarchie) dans les variables CSS de Tailwind, puis composer. Voir `design-direction-artistique`, `typographie-web`, `palettes-et-themes`.

## Composants
- shadcn/ui pour les briques d'interface (boutons, formulaires, tableaux, dialogues, onglets, commandes) : les personnaliser vraiment (variantes, rayons, ombres, espacement) pour que l'ensemble ait un caractère.
- Magic UI : composants animés prêts à l'emploi (texte qui défile, grilles lumineuses, particules, bordures animées). À doser : un ou deux effets marquants au total, pas une démonstration de tous.
- Radix pour tout ce qui est interactif complexe (menus, popovers, focus) : ne pas le refaire à la main.

## Structure d'état et de code
Composants petits, état au plus près de son usage, formulaires contrôlés, types stricts, pas de dépendance ajoutée pour un effet que le CSS ou le projet exprime déjà.

## États indispensables
Chargement, vide, erreur, succès, désactivé, focus clavier, tout testé avec du contenu réel et adaptatif de 320 px au grand écran. Voir `accessibilite-interface` et `design-controle-qualite`.

## Vérification
Compiler, lancer, capturer le rendu avec un navigateur sans écran (si présent) à plusieurs largeurs, lire la console. Ne tester en profondeur qu'après avoir montré une première version, si la rapidité compte.
