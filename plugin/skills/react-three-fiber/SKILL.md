---
name: react-three-fiber
description: Construire une scène 3D en React avec React Three Fiber et drei (Canvas, composants, useFrame, chargement de modèles, événements, performances). À utiliser pour de la 3D dans une application React ou Next.
roles: designer, codeur
mots: react three fiber, r3f, drei, react, 3d, three.js, canvas, useframe, usegltf, jsx
---

# React Three Fiber

Source : « threejs-skills » de CloudAI-X (CloudAI-X/threejs-skills, MIT), fichier threejs-react-three-fiber ; bibliothèques react-three-fiber et drei (pmndrs, MIT). Réécrit et condensé.

## Base
```jsx
import { Canvas, useFrame } from "@react-three/fiber";
import { OrbitControls, Environment, useGLTF } from "@react-three/drei";
import { useRef } from "react";

function Boite() {
  const ref = useRef();
  useFrame((_, delta) => { ref.current.rotation.y += delta * 0.5; });   // delta = secondes depuis l'image précédente
  return (
    <mesh ref={ref} position={[0, 0, 0]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#3a86ff" roughness={0.4} />
    </mesh>
  );
}
export default function Scene() {
  return (
    <Canvas camera={{ position: [0, 1.5, 5], fov: 50 }} dpr={[1, 2]}>
      <ambientLight intensity={0.4} />
      <directionalLight position={[3, 4, 5]} intensity={2} />
      <Boite />
      <Environment preset="city" />
      <OrbitControls enableDamping />
    </Canvas>
  );
}
```
Le `Canvas` crée renderer, scène, caméra et boucle de rendu. Les noms de balises sont les classes three.js en minuscule initiale, `args` = arguments du constructeur, les propriétés s'écrivent en props.

## Erreurs à éviter (vérifiées dans la source)
- Pas de `requestAnimationFrame` ni de `Clock` : tout passe par `useFrame((state, delta) => …)`. Utiliser `state.clock.elapsedTime`, pas `getElapsedTime()`.
- Animer avec `delta`, jamais avec un pas fixe (vitesse différente selon l'écran).
- Ne pas passer par l'état React pour une valeur changée à chaque image (re-rendu à chaque image) : modifier l'objet via une `ref`.
- `position={[1, 0, 0]}` (tableau), jamais `{{x:1,y:0,z:0}}` (erreur de propriété en lecture seule).
- Une priorité de rendu positive dans `useFrame` coupe le rendu automatique de Canvas : à éviter.
- Charger un modèle avec `useGLTF(url)` (suspension, cache, décodage Draco/meshopt), pas dans un `useEffect`. Cloner pour plusieurs copies avec `SkeletonUtils.clone` dans un `useMemo`. Afficher avec `<primitive object={scene} />`, pas `scene.add`.
- Importer les extensions three par `three/addons/...`.

## Outils drei qui font gagner du temps
`OrbitControls`, `Environment` (éclairage HDR sans fichier), `ContactShadows` (ombre de contact douce, ici c'est un vrai composant), `Float` (flottement), `Text` (texte 3D net), `Html` (étiquettes HTML ancrées), `Stage`, `Center`, `useTexture`, `PerformanceMonitor`, `AdaptiveDpr`, `Instances`, `Bvh`, `Preload`, `ScrollControls` (3D guidée par le défilement).

## Événements
`onClick`, `onPointerOver`, `onPointerOut` directement sur les maillages ; `e.stopPropagation()` pour que seul l'objet de devant réagisse.

## Performance
`frameloop="demand"` + `invalidate()` si la scène est statique ; `dpr` plafonné ; instances pour les répétitions ; `PerformanceMonitor` pour dégrader en douceur ; libérer les ressources (R3F le fait pour ce qu'il crée ; libérer à la main ce que vous créez impérativement).

## Bonne idée visuelle
Section « héros 3D » : un objet principal éclairé en trois points, `Environment`, mouvement lent piloté par le curseur (ressort, voir `animation-ui-sobre`), reste de la page en HTML net par-dessus. Éviter de bloquer le défilement ; prévoir une alternative image fixe si WebGL manque. Pour les shaders et le glow, voir `threejs-shaders-effets` ; pour le poids des modèles, `threejs-performance-et-modeles`.
