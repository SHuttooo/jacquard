---
name: atelier-video
description: Monter une vidéo (couper, assembler, convertir en mp4 ou gif, compresser, enlever les silences, musique, texte) et sous-titrer ou transcrire une vidéo ou un audio avec les outils video_monter et sous_titrer de l'atelier du NAS (FFmpeg avec Quick Sync, whisper.cpp, auto-editor). À lire avant tout travail vidéo ou audio.
roles: designer, resumeur, redacteur
mots: video, montage, couper, assembler, gif, mp4, silences, sous-titres, transcription, whisper, srt, audio
---

# Vidéo et sous-titres (atelier du NAS)

## Quel outil
- Montage : `video_monter` avec action = couper, assembler, convertir, redimensionner, compresser, normaliser_son, extraire_audio, vitesse, enlever_silences, incruster_texte, ajouter_musique, vignette, infos.
- Sous-titres ou transcription : `sous_titrer` (srt, vtt, txt ; `incruster: true` grave les sous-titres dans une copie).
Non listés : `chercher_outil` pour le mode d'emploi, `utiliser_outil` pour l'appel.

## Méthode
1. Commence par `infos` si tu ne connais pas la vidéo (durée, taille, son).
2. Enchaîne les étapes sur les fichiers produits (chaque sortie est un nouveau fichier : l'original n'est jamais modifié).
3. Temps en secondes ou HH:MM:SS. Assembler met tout au même format (1920x1080 par défaut, `taille` pour changer).
4. Essai rapide : `qualite: 'legere'`. Vidéo longue (plus de 10 min) : `nuit: true`, ou l'outil rend un `travail` à reprendre plus tard ; fais autre chose en attendant.
5. Transcription : `langue: 'fr'` par défaut ; relis le .txt et corrige les noms propres (Jacquard, Ecole, Brumes…) avant de livrer.
6. Vérifie : regarde la vidéo produite dans l'aperçu (ou au moins `vignette` + `infos`) avant de dire que c'est fait.
