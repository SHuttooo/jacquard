---
name: blender-3d
description: Modéliser ou rendre en 3D - pièces par le code (build123d, CadQuery, OpenSCAD vers STL et STEP) et petites scènes Blender sans écran avec l'outil modele_3d de l'atelier du NAS ; gros rendus avec Blender sur le PC de l’utilisateur (robot URDF/MJCF, export .glb). À utiliser pour toute demande de 3D, de CAO, de rendu ou de visualisation de robot.
roles: designer, architecte
mots: 3d, cao, stl, step, blender, piece, impression 3d, rendu, openscad, build123d, cadquery, robot
---

# Blender et 3D

## D'abord sur le NAS : outil modele_3d (atelier)
- Pièce mécanique (support, boîtier, adaptateur, pièce de robot) : moteur `build123d` (défaut) ou `cadquery` ; le script définit `resultat` ; unités en mm ; sorties STL + STEP + GLB et un aperçu PNG.
- Modèle décrit en CSG simple : moteur `openscad`.
- Petite scène (objets, matériaux, rendu d'aperçu) : moteur `blender`, script `bpy` ; export glb, rendu Cycles sur processeur (32 échantillons par défaut).
- Non listé : `chercher_outil({ noms: ['modele_3d'] })` puis `utiliser_outil`. Regarde l'aperçu PNG, vérifie les dimensions annoncées dans le journal, corrige et relance.
- Rendu lourd ou long : `nuit: true`, ou le PC ci-dessous.

## Sur le PC (gros rendus, carte graphique)
1. **Sur le PC** : Blender tourne sur le PC (`executer_sur_pc`), dans `Documents\Projets\3d\<projet>` ; jamais ailleurs.
2. **Par script** : écrire un script Python Blender dans le dossier du projet, puis le lancer en arrière-plan (`blender -b -P script.py`) ; l’utilisateur voit la commande et l'autorise.
3. **Itérer petit** : d'abord un rendu basse résolution (aperçu), puis le rendu final quand le cadrage est validé.
4. **Robots** : partir des fichiers URDF/MJCF du projet (MuJoCo, humanoïdes) ; garder les unités en mètres et l'axe Z vers le haut.
5. **Sorties** : rendus PNG et export `.glb` dans `rendus/` du projet ; les montrer dans le fil.
6. **Piloter le Blender ouvert de l’utilisateur** (blender-mcp) : seulement s'il l'a installé et lancé lui-même ; sinon, script comme ci-dessus.
