---
name: atelier-images
description: Retoucher des images existantes (retirer le fond, redimensionner, recadrer, convertir, compresser, filigrane, miniature, mosaïque) avec l'outil image_traiter de l'atelier du NAS (libvips, ImageMagick, rembg). À lire avant de transformer une photo, un logo ou une capture.
roles: designer
mots: image, photo, fond, detourer, detourage, redimensionner, recadrer, webp, png, jpg, logo, filigrane
---

# Images (atelier du NAS)

## Quel outil
- Transformer une image qui existe : `image_traiter` (action = retirer_fond, redimensionner, recadrer, convertir, compresser, pivoter, filigrane, miniature, mosaique, infos, magick).
- Créer une image neuve (illustration, logo) : `generer_image` (skill creation-images).
Non listé : `chercher_outil` pour le mode d'emploi, `utiliser_outil` pour l'appel.

## Méthode
1. `infos` d'abord si la taille ou le format comptent.
2. Retirer le fond rend un PNG transparent (`-detoure.png`) ; pour une personne, `modele: 'u2net_human_seg'` détoure mieux.
3. Pour le web : `compresser` en webp (qualité 80) ; pour un document : png.
4. Plusieurs étapes : enchaîne sur le fichier produit ; l'original n'est jamais écrasé.
5. Regarde le résultat dans l'aperçu (bords du détourage, recadrage, lisibilité du filigrane) avant de livrer.
