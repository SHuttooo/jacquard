---
name: gsap-animation
description: Écrire des animations web avec GSAP (tweens, timelines, ScrollTrigger, défilement animé, SVG, performance) en JavaScript pur ou avec React. À utiliser quand une animation demande une séquence, un contrôle (pause, inversion) ou un lien avec le défilement.
roles: designer, codeur
mots: gsap, greensock, timeline, scrolltrigger, scroll, parallax, animation, svg, stagger, react, matchmedia
---

# Animations avec GSAP

Source : skills officiels « gsap-skills » de GreenSock (dépôt greensock/gsap-skills, licence MIT), fichiers gsap-core, gsap-timeline, gsap-scrolltrigger, gsap-performance, gsap-react. Réécrit et condensé. La bibliothèque GSAP elle-même est gratuite (tous plugins compris) sous sa propre licence ; vérifier les conditions pour un usage commercial.

## Quand choisir GSAP
Séquences synchronisées, animation interruptible ou inversible, valeurs calculées en JavaScript, animation liée au défilement, morphing SVG. Pour une simple transition d'état, le CSS suffit.

## Tweens
- `gsap.to(cible, {…})` (de l'état actuel vers…), `gsap.from` (vers l'état actuel : entrées), `gsap.fromTo` (départ et arrivée explicites), `gsap.set` (immédiat).
- Propriétés en camelCase (`backgroundColor`, `rotationX`). `x` et `y` utilisent des transformations : à préférer à `left`/`top`.
- `duration` (0,5 s par défaut), `delay`, `ease` (`"power3.out"`, `"power3.inOut"`, `"back.out(1.7)"`, `"none"`), `stagger` (nombre ou objet : `{ each: 0.1, from: "center" }`), `overwrite: "auto"`.
- Utiliser `autoAlpha` plutôt que `opacity` pour masquer aussi la visibilité.

## Timelines
```js
const tl = gsap.timeline({ defaults: { duration: 0.6, ease: "power2.out" } });
tl.from(".titre", { y: 40, autoAlpha: 0 })
  .from(".visuel", { scale: 0.9, autoAlpha: 0 }, "<0.1")   // 0,1 s après le début du précédent
  .from(".bouton", { y: 20, autoAlpha: 0 }, "+=0.2");       // 0,2 s après la fin
```
- Position : nombre = absolu ; `"+=0.5"` / `"-=0.2"` relatif à la fin ; `"<"` même début que le précédent ; `">"` à la fin ; étiquettes avec `addLabel`.
- Mettre les durées et courbes communes dans `defaults`. Préférer une timeline à des `delay` enchaînés.
- Contrôle : `play`, `pause`, `reverse`, `restart`, `progress(0.5)`, `kill`. Timelines imbriquables.

## ScrollTrigger
```js
gsap.registerPlugin(ScrollTrigger);
gsap.to(".boite", { x: 500, scrollTrigger: { trigger: ".boite", start: "top center", end: "bottom center", scrub: 1 } });
```
- `start`/`end` : « position-du-déclencheur position-de-la-fenêtre » (`"top 80%"`). `scrub: true|nombre` lie l'animation au défilement (un nombre rattrape en douceur). `pin: true` fixe un élément : ne pas animer l'élément épinglé lui-même, animer ses enfants. `toggleActions` (quatre actions), `once`, `markers: true` pendant la mise au point seulement.
- Placer le ScrollTrigger sur la timeline ou le tween de plus haut niveau, pas sur ses enfants.
- `ScrollTrigger.refresh()` seulement quand la mise en page change réellement (images chargées), avec temporisation.

## Respect des préférences
```js
const mm = gsap.matchMedia();
mm.add("(prefers-reduced-motion: no-preference)", () => { /* animations complètes */ });
mm.add("(prefers-reduced-motion: reduce)", () => { /* état final immédiat */ });
```
Le même mécanisme gère les points de rupture de largeur ; le nettoyage est automatique.

## React
Utiliser le hook `useGSAP` (ou `gsap.context` dans un effet) avec `scope` sur un conteneur, et tout nettoyer au démontage : tweens et ScrollTriggers orphelins coûtent en performance et en justesse.

## Performance
Animer `transform` et `opacity` ; pas `width`, `height`, `top`, `left`. `gsap.quickTo` pour les valeurs mises à jour souvent (suiveur de souris). `will-change: transform` seulement sur ce qui bouge. Un `stagger` plutôt que des centaines de tweens séparés. Tuer les animations hors écran. Ne pas forcer `force3D` partout.

## Intégration Jacquard
Ces conseils s'appliquent aux pages produites dans un projet web ; charger GSAP depuis un CDN d'une version précise (jamais « latest »). Pour une animation exportée en vidéo, penser à Remotion ou Manim seulement s'ils sont installés.
