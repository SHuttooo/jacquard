---
name: jeu-assets-ia
description: Fabriquer et contrôler les assets d'un jeu avec des IA (modèles 3D type Tripo, textures, sons, images) - brief en trois vues, contrôle dans Blender, import dans Unreal, attribution. À utiliser pour demander, préparer ou importer un modèle, une texture, un son ou une image de jeu.
roles: artiste-technique, designer, directeur-jeu
mots: asset, modele 3d, tripo, meshy, blender, texture, son, sprite, import, fbx, glb, uv, collision, attribution, jeu
competences: assets-3d, level-design
---

# Assets de jeu faits avec des IA

Sources (méthodes réécrites) : chaîne Tripo → Blender → Unreal d'Astro Lab (briefs trois vues, zips ramassés et renommés, contrôle Blender, fiche d'attribution) ; GameDevBench (les agents choisissent souvent la mauvaise image ou la mauvaise animation : toujours regarder l'asset) ; Game-Creation-Agents (assets par lots en parallèle, puis intégration vérifiée).

## Demander
- Un brief par asset : rôle dans le jeu, taille réelle en mètres, style de la direction artistique, trois vues (face, profil, dos) quand c'est un modèle, ce qu'il ne doit PAS avoir (texte, logo, anachronisme).
- Un modèle = un objet = un usage : on ne réutilise ni n'étire un ancien modèle pour un nouvel usage.
- Les générateurs passent par les abonnements de l’utilisateur ; jamais une API payante. Le téléchargement depuis un site est fait par l’utilisateur ou par son navigateur avec son accord.

## Contrôler (Blender sans fenêtre, de préférence sur le NAS)
- Échelle en mètres, pivot au bon endroit (au sol pour un objet posé), axe vers le haut.
- Nombre de triangles dans le budget de l'objet ; pas de trou, pas de face inversée, UV présentes, matières en nombre raisonnable.
- Collisions simples préparées à part (enveloppes), car l'import automatisé peut les ignorer.
- Un rendu d'aperçu sous trois angles, regardé avant l'import.

## Importer dans Unreal
- Nommage commun (préfixe par type), dossier par zone ; verrouiller les fichiers suivis par Git LFS ; nouvelle extension binaire déclarée avant le premier envoi.
- Après l'import : relire collisions, matières et taille dans l'éditeur, puis une capture en situation (skill jeu-preuves-visuelles).

## Attribution
Chaque asset tiers ou généré ouvre une ligne dans le fichier d'attributions du projet : outil, date, auteur du brief, licence connue. Un asset sans fiche n'entre pas dans le jeu.

## Zone de transit
Un asset généré n'entre jamais directement dans le projet. Il passe d'abord par un dossier de transit (donnees/assets-transit/), où l'on vérifie :
- les droits d'usage (licence du générateur ou de la source, usage commercial permis pour une vente Steam) notés dans un fichier à côté ;
- la compatibilité : échelle, axe, unités, nombre de triangles et taille des textures dans le budget du projet ;
- selon le type : collisions et UV pour un modèle, squelette pour un personnage, boucle sans clic pour un son.
Seul un asset qui passe ces contrôles et les règles de validation de données du projet est importé. Source : audit Codex 07/12, validation de données d'Unreal.
