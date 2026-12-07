# Atelier médias de Jacquard (lots B, C, D du 30/11/2026)

Ce que les agents savent faire en plus, sur le NAS, sans Internet et sans abonnement :

| Capacité | Outil Jacquard | Logiciel |
|---|---|---|
| Éditer des PDF (fusion, découpe, pages, compression, filigrane, numéros, OCR, PDF ↔ images) | `pdf_operation` | Stirling-PDF 3.5.0, OCRmyPDF |
| Schémas et diagrammes (Mermaid, D2, Graphviz, PlantUML, C4, BPMN…) | `diagramme` | Kroki 0.37.1 (+ Mermaid) |
| Montage vidéo (couper, assembler, convertir, gif, compresser, silences, texte, musique) | `video_monter` | FFmpeg (Quick Sync), auto-editor 31.11 |
| Sous-titres et transcription (srt, vtt, txt, sous-titres gravés) | `sous_titrer` | whisper.cpp 1.9.6, modèle small |
| Images (détourage, taille, recadrage, formats, compression, filigrane, mosaïque) | `image_traiter` | libvips, ImageMagick, rembg 2.0.88 |
| Motion design (titre animé, animation React, animation explicative) | `animation_rendre` | Remotion 4.0.547, Manim 0.22.1 |
| 3D et CAO (pièces STL/STEP, scène Blender, rendu d'aperçu) | `modele_3d` | build123d 0.13, CadQuery 2.8, OpenSCAD, Blender 4.5.17 LTS |

Conversion de documents (Markdown, Typst, Word, PDF…) : `convertir_document`, lot A (atelier « bureautique »).

## Comment l'agent le sait (catalogue)
- **Socle** : une ligne par capacité dans le prompt système de chaque agent (« tu peux … → outil »), tirée de
  `config/atelier.yaml › capacites` ; le coordinateur reçoit la version « tes fils savent faire, délègue ».
- **À la demande** : les outils sont différés (pas listés en entier) ; `chercher_outil` rend leur mode d'emploi complet
  avec exemples, `utiliser_outil` les appelle ; la méthode est dans les skills `atelier-pdf-diagrammes`, `atelier-video`,
  `atelier-images`, `motion-design`, `blender-3d`.
- **Bibliothèque** : rôle `designer` (images, vidéo, animation, schémas, 3D) ; `bibliotheque` rend aussi les capacités
  par rôle (rédacteur → convertir_document, pdf_operation ; architecte → diagramme…).

## Sécurité
- Conteneurs dans `/volume1/docker/apps/atelier-medias` : passerelle `atelier-medias` sur `nas_bac` (réseau interne de
  Jacquard), tout le reste sur `atelier_interne` (internal) ; aucun port publié ; aucun dossier de projet monté.
- La passerelle exige un jeton que seul le serveur Jacquard lit (`comptes/.jacquard/atelier-jeton.txt`), invisible du bac
  à sable des agents. Stirling, Kroki, motion et 3D sont injoignables depuis le réseau de Jacquard.
- Jacquard fait le passage des fichiers : appel de l'outil relu par le garde, entrées lues seulement dans les dossiers du
  projet (secrets refusés), sorties écrites dans le projet avec un contrôle du garde par écriture (comme un Write),
  jamais d'écrasement. Projets sensibles exclus.
- Le code écrit par un agent (Remotion, Manim, Blender, CAO) tourne dans un conteneur ouvrier, sous un utilisateur sans
  droits, sans réseau sortant, sans accès au jeton.

## Ressources
Limites mémoire : passerelle 3 Go, Stirling 1,2 Go, Kroki et Mermaid 700 Mo chacun, motion 3 Go, 3D 4 Go (plafonds ;
au repos l'ensemble occupe environ 1 Go). Un seul travail lourd à la fois ; `nuit: true` lance un rendu entre 23 h et 7 h,
rangé seul dans le projet à la fin.

Arrêter / relancer : `cd /volume1/docker/apps/atelier-medias && docker compose stop` (puis `up -d`).

## blender-mcp sur le PC (préparé, pas installé)
Pour qu'un agent pilote le Blender ouvert sur le PC (utile seulement pour un travail interactif ; le reste passe par
`modele_3d` sur le NAS) :
1. Télécharger `addon.py` du dépôt github.com/ahujasid/blender-mcp (licence MIT), puis dans Blender : Édition ›
   Préférences › Modules complémentaires › Installer… › `addon.py`, cocher « Interface: Blender MCP ».
2. Dans Blender, panneau latéral (N) › BlenderMCP › « Connect to Claude » (serveur local sur le port 9876, PC seulement).
3. Côté client MCP du PC (Claude Desktop ou Claude Code) : serveur `blender` = `uvx blender-mcp` (demande `uv`).
Jacquard ne l'active pas seul : c'est un geste de l’utilisateur, quand il veut piloter Blender en direct.
