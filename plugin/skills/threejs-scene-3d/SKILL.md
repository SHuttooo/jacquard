---
name: threejs-scene-3d
description: Créer une scène 3D dans le navigateur avec three.js (caméra, rendu, lumières, matériaux, environnement HDR, ombres, boucle d'animation, nettoyage). À utiliser pour toute demande de 3D web interactive, fond animé, visualiseur de modèle, visualisation de robot.
roles: designer, codeur
mots: three.js, threejs, 3d, webgl, scène, caméra, lumière, matériau, pbr, hdr, ombres, glb, gltf, navigateur
---

# Scène 3D avec three.js

Source : « threejs-skills » de CloudAI-X (dépôt CloudAI-X/threejs-skills, licence MIT), fichiers threejs-fundamentals, threejs-lighting, threejs-materials. Version de référence : three r186 (nov. 2026). Réécrit et condensé, API vérifiée dans la source.

## Mise en route (sans outil de build : ES modules + import map)
```html
<script type="importmap">
{ "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.186.0/build/three.module.js",
               "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.186.0/examples/jsm/" } }
</script>
<script type="module">
import * as THREE from "three";
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111318);
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 1.5, 5);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1));
const key = new THREE.DirectionalLight(0xffffff, 2); key.position.set(3, 4, 5); scene.add(key);
const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.35, metalness: 0.2 }));
scene.add(mesh);
const timer = new THREE.Timer(); timer.connect(document);
renderer.setAnimationLoop(() => { timer.update(); mesh.rotation.y += timer.getDelta() * 0.5; renderer.render(scene, camera); });
addEventListener("resize", () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
</script>
```
Pas de `build/three.min.js` (supprimé depuis r161). Importer les extensions via `three/addons/...` (jamais `three/examples/jsm/...`, que l'import map ne résout pas). `three/addons/controls/OrbitControls.js` pour la rotation à la souris.

## Les pièges d'API récents
- Boucle : `renderer.setAnimationLoop(fn)`, pas `requestAnimationFrame` (indispensable en WebXR, et sous WebGPU le rendu attend l'initialisation).
- Temps : `THREE.Timer` (appeler `timer.update()` en premier à chaque image) ; `THREE.Clock` est déprécié depuis r183.
- Ombres : `renderer.shadowMap.type = THREE.PCFShadowMap` (la variante « soft » est dépréciée et déjà douce).
- Couleur de sortie : `renderer.outputColorSpace = THREE.SRGBColorSpace` est déjà le défaut ; plus d'`outputEncoding`.
- Lumières : intensités en unités physiques. Une `PointLight` ou `SpotLight` est en candela avec décroissance en inverse du carré : `intensity` de plusieurs dizaines à centaines, pas 1. Plus de `physicallyCorrectLights`.
- Fond ou environnement HDR : charger avec `HDRLoader` (ex-RGBELoader, `three/addons/loaders/HDRLoader.js`), puis `texture.mapping = THREE.EquirectangularReflectionMapping; scene.background = texture; scene.environment = texture;`. Sans ce mapping, l'image se dessine à plat.
- Pas de classe `ContactShadows` dans three.js (c'est un composant drei) : un plan avec une texture de dégradé radial simule l'ombre de contact.
- `mesh.layers.enable(1)` ajoute un calque ; `layers.set(1)` retire du calque 0 où vivent caméra et lumières par défaut.

## Lumières qui rendent bien
- Trois points (objet) : clé forte `DirectionalLight` (≈ 2) en haut à droite devant, remplissage faible (≈ 0,5) à gauche, contre-jour (≈ 1) derrière pour détacher la silhouette.
- Extérieur : soleil (`DirectionalLight` chaud avec ombres) + `HemisphereLight` ciel/sol (≈ 0,5).
- Un environnement HDR donne les reflets réalistes aux matériaux métalliques ; baisser `scene.environmentIntensity` s'il écrase l'éclairage.
- Ombres directionnelles : régler la boîte de la caméra d'ombre au plus juste de la scène, `shadow.mapSize` 2048, `shadow.bias` petit négatif et `normalBias` pour supprimer l'acné.

## Matériaux
- `MeshStandardMaterial` (PBR : `roughness`, `metalness`, cartes) par défaut ; `MeshPhysicalMaterial` pour verre (`transmission`), vernis (`clearcoat`), tissu (`sheen`), irisation.
- `MeshToonMaterial` + `gradientMap` à 3 ou 4 tons pour un rendu cel-shading stylisé ; ajouter un contour (passe « outline » ou coque inversée légèrement agrandie).
- `MeshBasicMaterial` pour l'éclairage « cuit » ou l'interface ; `PointsMaterial` pour des particules.
- Textures de couleur en sRGB (`texture.colorSpace = THREE.SRGBColorSpace`), cartes de normales/rugosité en linéaire.

## Nettoyage (fuites mémoire)
`geometry.dispose()`, `material.dispose()` ET chaque texture du matériau (`texture.dispose()`) : `material.dispose()` ne libère pas les textures. Pour un modèle chargé, parcourir `gltf.scene.traverse`. Mesurer avec `renderer.info` (lu APRÈS `render()`).

## Direction artistique 3D
Palette restreinte (2 à 3 teintes + une couleur d'accent émissive), grand contraste de matière (mat contre brillant), un point focal éclairé, brume (`scene.fog`) pour la profondeur, grain ou vignettage en post-traitement léger. Voir `threejs-shaders-effets` pour le glow et les effets, `threejs-performance-et-modeles` avant de livrer. Pour un rendu photo ou une animation produite hors navigateur, voir le skill `blender-3d`.

## Contrôle
Capturer plusieurs images avec un navigateur sans écran (si présent sur le PC) à 2 ou 3 tailles de fenêtre ; vérifier l'absence d'erreurs de console et la fluidité (`renderer.info.render.calls`, triangles).
