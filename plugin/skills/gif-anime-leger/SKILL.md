---
name: gif-anime-leger
description: Créer un GIF animé léger et réussi (émoji animé, réaction, démonstration courte) à partir d'images dessinées en code, avec les bonnes contraintes de taille et de fluidité. À utiliser pour tout GIF animé, surtout pour une messagerie.
roles: designer, codeur
mots: gif, animation, émoji, slack, pil, pillow, easing, frames, image animée, boucle
---

# GIF animé léger

Source : skill « slack-gif-creator » d'Anthropic (anthropics/skills, Apache-2.0). Réécrit ; les modules Python d'origine ne sont pas repris, seuls les principes et un schéma de code le sont (Pillow, bibliothèque libre).

## Contraintes (messagerie type Slack)
- Émoji animé : 128×128 ; GIF de message : environ 480×480.
- 10 à 30 images par seconde (moins = plus léger), 48 à 128 couleurs, moins de 3 secondes pour un émoji.
- Boucle propre : la dernière image enchaîne sur la première.

## Schéma de fabrication (Python + Pillow sur le PC, via `executer_sur_pc`)
```python
from PIL import Image, ImageDraw
import math
frames = []
N = 20
for i in range(N):
    t = i / (N - 1)
    im = Image.new("RGB", (128, 128), (20, 24, 40))
    d = ImageDraw.Draw(im)
    y = 40 + 40 * (1 - (1 - t) ** 3)             # ease-out cubique
    d.ellipse([44, y - 20, 84, y + 20], fill=(255, 190, 60), outline=(255, 240, 200), width=3)
    frames.append(im)
frames[0].save("sortie.gif", save_all=True, append_images=frames[1:], duration=70, loop=0, optimize=True)
```

## Pour que ça ait de la gueule
- **Traits épais** (largeur ≥ 2, idéalement 3) ; les traits d'un pixel font brouillon.
- **Profondeur** : fond en dégradé, formes superposées, reflets, anneaux, halos plus grands et semi-transparents derrière les étoiles.
- **Formes riches** : pas un simple cercle ; combiner polygones et ellipses, ajouter des détails (reflet sur un coeur, branches d'un flocon).
- **Couleurs** vives et complémentaires, contour sombre sur forme claire et inversement.
- **Mouvement avec courbes** : jamais linéaire. Courbes d'accélération (ease-out, ease-in-out), rebond, ressort élastique, léger dépassement (back-out) ; voir `animation-ui-sobre`. Squash et stretch pour les rebonds.
- **Ne pas** utiliser de polices emoji (rendu différent selon les plateformes) ni supposer des images fournies : dessiner avec les primitives.
- Si l'utilisateur fournit une image : décider avec lui s'il faut l'animer telle quelle ou s'en inspirer.

## Optimisation
Supprimer les images en double, réduire le nombre de couleurs, réduire la taille avant la durée, aplatir les dégradés sur les petits formats. Vérifier la taille du fichier et le résultat en le regardant (extraire quelques images) avant de livrer. Pour une animation plus longue ou plus riche, préférer une vidéo courte (si Remotion ou FFmpeg sont installés).
