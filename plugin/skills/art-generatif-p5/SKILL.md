---
name: art-generatif-p5
description: Créer de l'art génératif interactif en code (p5.js) : champs de flux, particules, bruit, systèmes émergents, avec graine reproductible et paramètres réglables. À utiliser quand on demande de l'art algorithmique, un fond génératif, des motifs, une visualisation artistique.
roles: designer, codeur
mots: art génératif, p5.js, p5, algorithmique, particules, flow field, bruit, perlin, graine, seed, creative coding, svg
---

# Art génératif avec p5.js

Source : skill « algorithmic-art » d'Anthropic (anthropics/skills, Apache-2.0). Réécrit en français, sans le gabarit HTML de marque d'origine. p5.js est chargé depuis un CDN (bibliothèque sous licence LGPL, non copiée).

## Démarche en deux temps
1. **Philosophie algorithmique** (fichier .md court, 4 à 6 paragraphes) : nommer le mouvement (1 à 2 mots : « Turbulence organique », « Cristallisation stochastique »), décrire comment il s'exprime par le calcul : processus, bruit, particules, champs, évolution dans le temps, variation paramétrique. Elle part d'une idée précise, laisse de la place à l'implémentation et insiste sur la maîtrise : algorithme affiné par d'innombrables essais, chaque paramètre réglé avec soin.
2. **Expression en code** : la philosophie dicte l'algorithme, pas une liste de motifs. Ne pas se demander « quel motif ? » mais « comment exprimer cette idée par un calcul ? ».
Glisser une référence conceptuelle subtile (un clin d'oeil au sujet demandé, jamais littéral) dans les paramètres et comportements : celui qui connaît la sent, les autres voient une belle composition.

## Techniques de fond
- **Reproductibilité** : toujours une graine. `randomSeed(seed); noiseSeed(seed);` ; la même graine redonne exactement la même image. Offrir : graine précédente/suivante, aléatoire, saisie directe.
- **Objet de paramètres** (`params = { seed, … }`) : quantités, échelles, probabilités, proportions, angles, seuils. Concevoir ce qui doit être réglable plutôt que des « types de motifs ».
- Familles qui marchent : champs de flux (bruit de Perlin à plusieurs octaves, milliers de particules dont les traînées s'accumulent), interférences d'ondes entre points sur grille, récursion et L-systèmes (branches avec rapport doré, légère asymétrie), empaquetage de cercles ou Voronoï relaxé, attracteurs, automates.
- Couleur : palettes pensées (voir `palettes-et-themes`), dérivées de la vitesse, de la densité ou de la distance plutôt que du hasard RVB ; fond travaillé (grain, dégradé discret).
- Composition : même dans le hasard, une hiérarchie visuelle (zones denses et calmes, un point d'équilibre).
- Performance : `noLoop()` pour une image fixe ; en animation, limiter les particules, éviter les allocations par image ; `pixelDensity(1)` si la charge est lourde ; calcul des positions séparé du dessin.

## Squelette
```html
<script src="https://cdn.jsdelivr.net/npm/p5@1.9.4/lib/p5.min.js"></script>
<script>
const params = { seed: 12345, n: 2500, echelle: 0.004, pas: 1.4 };
let pts;
function setup() {
  createCanvas(1200, 1200);
  randomSeed(params.seed); noiseSeed(params.seed);
  background(12, 14, 20);
  pts = Array.from({ length: params.n }, () => createVector(random(width), random(height)));
}
function draw() {
  stroke(120, 200, 255, 28); strokeWeight(1);
  for (const p of pts) {
    const a = noise(p.x * params.echelle, p.y * params.echelle) * TAU * 2;
    const q = p.copy().add(cos(a) * params.pas, sin(a) * params.pas);
    line(p.x, p.y, q.x, q.y); p.set(q);
    if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) p.set(random(width), random(height));
  }
}
</script>
```
(Adapter : version p5 figée, jamais « latest ».)

## Livrable
Un seul fichier HTML autonome : le canevas, un panneau latéral discret (graine, curseurs de paramètres, boutons Régénérer et Réinitialiser, export PNG avec `saveCanvas`), le tout dans la direction artistique de la pièce. Une oeuvre = un algorithme et des paramètres uniques ; pas de gabarit réutilisé tel quel. Vérifier avec un navigateur sans écran (si présent sur le PC) que le rendu final est beau à plusieurs graines (3 ou 4 captures) avant de livrer.

## Variante vectorielle
Pour un tracé imprimable ou une animation vidéo, produire du SVG ou générer des images à rythme fixe puis les assembler (voir `gif-anime-leger` et, si installés, Manim ou Remotion).
