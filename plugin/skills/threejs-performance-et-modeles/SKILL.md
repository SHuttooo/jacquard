---
name: threejs-performance-et-modeles
description: Mesurer et accélérer une scène three.js, et alléger les modèles 3D glTF/GLB (compression Draco, meshopt, textures KTX2) avant de les charger dans le navigateur. À utiliser quand une scène 3D rame, chauffe, consomme trop de mémoire ou charge trop lentement.
roles: designer, codeur
mots: performance, draw calls, instancing, glb, gltf, draco, meshopt, ktx2, compression, gltf-transform, optimisation, 3d web
---

# Performance et modèles 3D pour le web

Source : « threejs-skills » de CloudAI-X (CloudAI-X/threejs-skills, MIT), fichiers threejs-performance et threejs-asset-pipeline (three r186). Réécrit et condensé.

## Mesurer d'abord
```js
renderer.render(scene, camera);
console.log(renderer.info.render.calls, renderer.info.render.triangles, renderer.info.memory.textures, renderer.info.memory.geometries);
```
Lire les compteurs APRÈS `render()` (ils se remettent à zéro au début). Sous WebGPURenderer, `render.calls` compte les passes ; le nombre d'appels de dessin est `render.drawCalls`.

## Les leviers, du plus rentable au moins
1. **Moins d'appels de dessin** : `InstancedMesh` pour les objets répétés ; fusionner les géométries statiques (`BufferGeometryUtils.mergeGeometries`, import via `three/addons/utils/BufferGeometryUtils.js`) ; partager matériaux et géométries ; `BatchedMesh` pour des formes variées ; niveaux de détail (`LOD`) pour les objets lointains. Viser quelques centaines d'appels, pas des milliers.
2. **Moins de pixels** : `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))` (1,5 sur mobile) ; la surdéfinition et le post-traitement plein écran coûtent le plus ; transparence et superpositions multiples = remplissage coûteux.
3. **Ombres** : peu de lumières qui projettent (1 ou 2), cartes d'ombre de 1024 à 2048, cadre d'ombre serré ; ombre de contact factice pour le reste.
4. **Mémoire GPU** : textures à la bonne taille (puissances de deux, pas 4K partout), compression KTX2, `dispose()` de tout ce qu'on retire (géométrie, matériau, ET chaque texture).
5. **Travail CPU dans la boucle** : pas d'allocation par image (réutiliser des `Vector3`), ne mettre à jour matrices que pour ce qui bouge (`matrixAutoUpdate = false` sur le statique), pas de `traverse` de toute la scène à chaque image.
6. **Compilation des shaders** : `await renderer.compileAsync(scene, camera)` avant la première image pour éviter le blocage au premier affichage.
7. **Rendu à la demande** : si rien ne bouge, ne rien redessiner (rendre seulement sur changement).
Particules massives : calcul GPU (WebGPU/TSL) ou `Points` avec shader, jamais des milliers de `Mesh`.

## Pipeline de modèles glTF (outil gltf-transform, à lancer sur le PC via `executer_sur_pc` si installé)
- Inspecter : `npx @gltf-transform/cli inspect model.glb` ; valider avant d'optimiser.
- Tout-en-un : `npx @gltf-transform/cli optimize model.glb out.glb --compress draco --texture-compress webp` (ou `--compress meshopt`, `--texture-compress ktx2` pour la VRAM). `--compress` accepte draco, meshopt, quantize ; les codecs de textures vont avec `--texture-compress`.
- Ordre si on enchaîne les commandes : la compression de géométrie (`draco`, `meshopt`) en DERNIER, car les autres commandes décompressent à la lecture.
- Réduire : suppression des doublons, `simplify` des maillages, redimensionnement des textures.

## Chargement côté navigateur : le décodeur qui correspond
```js
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
const loader = new GLTFLoader()
  .setDRACOLoader(new DRACOLoader().setDecoderPath("/draco/"))   // fichier Draco
  .setMeshoptDecoder(MeshoptDecoder)                              // fichier meshopt
  .setKTX2Loader(new KTX2Loader().setTranscoderPath("/basis/").detectSupport(renderer)); // textures KTX2
```
Sans le décodeur correspondant, le chargement échoue avec une erreur explicite. `detectSupport(renderer)` est obligatoire pour KTX2. En React : `useGLTF` (drei) gère le cache et Draco ; `gltfjsx` génère un composant à partir d'un modèle.

## Budgets indicatifs
Scène mobile : < 100 000 triangles visibles, < 100 appels de dessin, textures < 50 Mo en VRAM, fichier GLB < 5 Mo pour un chargement rapide. Bureau : environ dix fois plus. Toujours tester sur un appareil modeste.
