---
name: threejs-shaders-effets
description: Écrire des shaders GLSL et des effets de post-traitement three.js (glow bloom, profondeur de champ, contours, fresnel, dissolution, déformation de sommets, rendu stylisé). À utiliser pour un look 3D web stylisé, des effets visuels ou un matériau sur mesure.
roles: designer, codeur
mots: shader, glsl, post-traitement, bloom, glow, fresnel, dissolve, effet, stylisé, tsl, webgpu, three.js, matériau
---

# Shaders et effets pour three.js

Source : « threejs-skills » de CloudAI-X (CloudAI-X/threejs-skills, MIT), fichiers threejs-shaders et threejs-postprocessing (three r186). Réécrit ; exemples reformulés.

## Matériau shader minimal (WebGLRenderer)
```js
const material = new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x66ccff) } },
  vertexShader: `
    varying vec3 vNormal; varying vec3 vView;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vNormal = normalize(normalMatrix * normal);
      vView = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform vec3 uColor; uniform float uTime;
    varying vec3 vNormal; varying vec3 vView;
    void main() {
      float fresnel = pow(1.0 - max(dot(vNormal, vView), 0.0), 3.0); // halo de bord
      gl_FragColor = vec4(uColor * (0.15 + fresnel * 1.6), 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
// à chaque image : material.uniforms.uTime.value = timer.getElapsed();
```
- Les deux `#include` finaux, chacun sur sa ligne, sont indispensables : sans eux, la sortie n'est pas encodée et les teintes moyennes paraissent plus sombres que sur les matériaux intégrés. Le chunk s'appelle `opaque_fragment` (pas `output_fragment`).
- Les couleurs envoyées en uniform sont linéaires ; `new THREE.Color(hex)` convertit correctement.
- `RawShaderMaterial` : plus rien n'est injecté (pas d'uniforms ni d'attributs prédéfinis).
- Pour garder l'éclairage standard et ajouter un effet, étendre un matériau intégré via `onBeforeCompile` et les chunks plutôt que tout réécrire.

## Motifs qui rendent bien
- **Fresnel** : halo au bord des objets, bulle, hologramme, rim light stylisé.
- **Dissolution** : bruit comparé à un seuil animé (`if (n < uThreshold) discard;`) avec une bordure émissive juste au-dessus du seuil.
- **Déformation de sommets** : décaler les positions par une somme de sinus ou un bruit pour vagues, drapeaux, respiration.
- **Instances** : `InstancedMesh` + attributs d'instance (couleur, phase) pour des milliers d'objets variés à coût minimal.
- **Cel-shading** : quantifier le produit scalaire lumière/normale en 3 ou 4 paliers.
Déboguer en affichant une variable comme couleur ; vérifier les erreurs de compilation dans la console.

## Post-traitement (composer)
```js
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 1.2, 0.4, 0.85)); // force, rayon, seuil
composer.addPass(new OutputPass());          // TOUJOURS en dernier : tone mapping + espace colorimétrique
renderer.setAnimationLoop(() => composer.render());   // pas renderer.render
```
- Bloom : seuls les pixels plus lumineux que `threshold` brillent ; pour un glow ciblé, matériau `emissive` fort (`emissiveIntensity` 2 et plus) sur ce qui doit briller, bloom « sélectif » pour le reste.
- Ordre : RenderPass, effets, `OutputPass` ; FXAAPass vient APRÈS `OutputPass` (il lui faut du sRGB), SMAAPass AVANT. Redimensionner le composer avec la fenêtre.
- Les signatures changent selon les versions (SMAAPass sans arguments, HalftonePass avec un seul objet d'options depuis r175) : vérifier dans les addons chargés.
- Autres passes utiles : profondeur de champ (Bokeh), occlusion ambiante, contour, film (grain), vignettage, aberration chromatique légère, pixelisation.
- Effets sans composer : tone mapping du renderer (`THREE.ACESFilmicToneMapping`, `renderer.toneMappingExposure`).

## WebGPU et TSL
Avec `WebGPURenderer`, `ShaderMaterial` et `onBeforeCompile` ne fonctionnent pas : utiliser les matériaux « Node » (`MeshBasicNodeMaterial`, `colorNode`, `positionNode = positionLocal.add(...)`) et le langage TSL. Si la cible est large (anciens navigateurs), rester en WebGL.

## Retenue
Un effet fort bien dosé vaut mieux que cinq moyens : glow léger, grain discret, une aberration à peine visible. Mesurer le coût (fill rate) : le post-traitement en plein écran sur mobile se paie en images par seconde. Voir `threejs-performance-et-modeles`.
