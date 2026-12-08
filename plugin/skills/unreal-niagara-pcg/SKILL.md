---
name: unreal-niagara-pcg
description: Méthode pour les effets Niagara et la génération procédurale PCG dans Unreal Engine 5 - paramètres exposés, graine fixe, budget de coût, lisibilité en mouvement, preuves pour le juge. À utiliser pour créer, régler ou relire des effets visuels ou des graphes de génération.
roles: artiste-technique, dev-unreal, testeur-jeu
mots: niagara, vfx, particules, effet, pcg, procedural, generation, graphe, graine, seed, foret, decor, cout gpu, performance
competences: unreal-niagara-pcg, assets-3d
---

# Effets Niagara et génération PCG

Sources (méthodes réécrites) : documentation d'Epic sur Niagara et PCG ; audit Codex 07/12 (graine fixe, coût, lisibilité en mouvement) ; audit Gemini 07/12.

## Niagara
- Un système par effet de jeu, réglé par quelques paramètres exposés (couleur, taille, intensité) au lieu de copies du système.
- L'effet sert le ressenti : il doit dire ce qui se passe (coup reçu, objet ramassé) en moins d'une demi-seconde, sans cacher le personnage ni l'interface.
- Budget : nombre de particules maximum et distance d'affichage fixés dès le départ ; réduire au loin. Préférer le calcul sur carte graphique pour les gros volumes.
- Preuve pour le juge : courte vidéo à taux fixe de l'effet en jeu, sur fond clair et sur fond sombre, plus 3 images clés.

## PCG
- Toujours une graine fixe pour les tests et les preuves, notée dans le contrat du lot : sans elle, deux lots ne se comparent pas.
- Le graphe produit des règles lisibles (densité, distance aux chemins, pente maximale), pas des valeurs magiques. Exposer ces règles en paramètres.
- Vérifier : rien au milieu des chemins ou des portes, rien qui flotte ou s'enfonce, pas de répétition visible depuis la caméra du joueur.
- Coût : mesurer le temps de génération et le nombre d'instances ; générer par zones plutôt que toute la carte.

## Contrôles avant le juge
Journaux sans erreur de matière ni d'asset manquant, captures aux caméras fixes du projet avec la même graine qu'au lot précédent, chiffres de coût dans le compte rendu.
