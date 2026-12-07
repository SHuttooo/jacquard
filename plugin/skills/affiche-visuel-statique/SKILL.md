---
name: affiche-visuel-statique
description: Créer une affiche, un visuel ou une oeuvre statique soignée (PNG, PDF, SVG) à partir d'une philosophie visuelle, avec très peu de texte. À utiliser pour affiches, couvertures, visuels de présentation, pièces d'art ou illustrations en code (SVG, canevas).
roles: designer, redacteur
mots: affiche, poster, visuel, art, svg, png, pdf, composition, illustration, cover, canevas, esthétique
---

# Affiche et visuel statique de qualité « musée »

Source : skill « canvas-design » d'Anthropic (anthropics/skills, Apache-2.0). Réécrit et adapté à Jacquard (outils locaux, polices libres). Toujours créer des oeuvres originales, jamais copier le style ou l'oeuvre d'un artiste vivant.

## Deux étapes
1. **Philosophie visuelle** (fichier .md, 4 à 6 paragraphes) : nommer un mouvement esthétique en 1 à 2 mots (« Silence géométrique », « Poésie du béton », « Méditation analogique ») et dire comment il s'exprime par l'espace, la forme, la couleur, la matière, l'échelle, le rythme, l'équilibre et la hiérarchie. Éviter les redites ; laisser de la liberté d'interprétation ; souligner que le résultat doit paraître longuement travaillé par un maître du métier.
2. **Expression** sur la toile : 90 % de design visuel, 10 % de texte essentiel.

## Le fil conceptuel discret
Déduire du sujet demandé une référence subtile, niche, jamais littérale, tissée dans les formes et les couleurs, comme un musicien de jazz qui cite un autre morceau : l'initié la reconnaît, les autres voient une composition abstraite maîtrisée.

## Principes de réalisation
- Une seule page très visuelle, sauf demande contraire. Motifs répétés, formes parfaites, accumulation de marques ou de couches qui récompensent l'attention.
- **Le texte est minimal et visuel** : étiquettes discrètes ou geste typographique fort selon le contexte (affiche de concert punk plus agressive qu'une identité de céramiste minimaliste). Le plus souvent, graisse fine. Jamais de paragraphes ; l'information vit dans le dessin.
- **Rien ne déborde, rien ne se chevauche** : marges réelles, respirations nettes entre tous les éléments. C'est non négociable.
- Palette limitée et cohérente (3 à 5 teintes), intentionnelle ; voir `palettes-et-themes`. Typographie choisie avec soin (voir `typographie-web`), et si l'oeuvre est abstraite, intégrer la lettre à l'image au lieu de la plaquer.
- Langage visuel « scientifique » possible : repères systématiques, annotations cliniques, comme un schéma d'une discipline imaginaire.
- Même pour un film, un jeu ou un livre, rester sophistiqué : de l'art, pas du cartoon ni de l'amateur.

## Fabrication avec les outils de Jacquard
- Dessiner en **SVG** (texte, formes, dégradés, filtres) ou sur un canevas, puis exporter en PNG/PDF avec les outils disponibles sur le PC (`executer_sur_pc`) ; contrôler la netteté à plusieurs zooms. Format et résolution annoncés d'avance (A4/A3 à 300 dpi, 16:9 à l'écran…).
- Utiliser des polices libres installées ; si une police manque, la dire et proposer un remplacement plutôt que de substituer en silence.
- Un schéma technique ou un diagramme peut se faire en texte puis être rendu par Kroki si le service est installé.
- Pour une 3D rendue, passer par `blender-3d` ; pour du génératif animé, `art-generatif-p5`.

## Passe finale
Ne PAS ajouter de graphiques en plus. Au contraire, affiner l'existant : plus net, plus cohérent avec la philosophie, plus minimal. Si l'envie est d'ajouter une forme, se demander plutôt : « comment faire de ce qui est déjà là davantage une oeuvre ? ». Regarder l'image finale et la comparer à la philosophie avant de la livrer, avec la philosophie en .md à côté.
