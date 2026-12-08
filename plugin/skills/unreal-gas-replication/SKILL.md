---
name: unreal-gas-replication
description: Méthode pour le Gameplay Ability System et la réplication dans Unreal Engine 5 - où ranger capacités, effets et attributs, qui a l'autorité, comment tester la prédiction et la correction côté client. À utiliser pour écrire ou relire des capacités, des attributs ou du code multijoueur.
roles: dev-unreal, relecteur, debogueur, testeur-jeu
mots: gas, gameplay ability system, ability, capacite, gameplay effect, attribut, attribute set, gameplay tag, replication, multijoueur, prediction, serveur, autorite, rpc
competences: unreal-gas-replication, unreal-cpp
---

# Capacités (GAS) et réplication

Sources (méthodes réécrites, rien de copié) : documentation d'Epic sur le Gameplay Ability System et la réplication ; documentation communautaire GASDocumentation de Tranek ; skills Unreal de quodsoler (méthode seulement) ; audits Codex et Gemini du 07/12.

## Où mettre quoi
- **Attributs** (vie, endurance, dégâts) : dans un ensemble d'attributs en C++. Les bornes (vie entre 0 et max) se font dans le code de l'ensemble, pas dans chaque capacité.
- **Effets** : toute modification d'attribut passe par un effet, jamais par une écriture directe. Un effet instantané pour un coup, à durée pour un bonus, infini pour un état.
- **Capacités** : une capacité = une action du joueur (sauter, tirer, se soigner). Coût et temps de recharge sont des effets.
- **Tags** : un tag dit un état (« Etat.Etourdi ») ou bloque une capacité. Liste des tags tenue dans un seul fichier, noms en arbre, jamais de tag écrit à la main au milieu du code.
- Le composant de capacités vit sur l'état du joueur quand le personnage peut mourir et réapparaître, sur le personnage sinon. Choisir une fois, l'écrire dans les notes du projet.

## Autorité
- Le serveur décide de tout ce qui compte (vie, inventaire, score, victoire). Le client prédit seulement ce qui doit être immédiat à l'écran (animation, son, petit déplacement).
- Une variable répliquée a une fonction de notification quand le client doit réagir (barre de vie). Le client ne modifie jamais lui-même une valeur répliquée.
- Un appel du client vers le serveur valide ses entrées côté serveur (distance, temps de recharge, munitions) : le client peut mentir.

## Tester
- Un scénario reproductible par règle : un serveur et deux clients sans rendu, latence simulée, perte de paquets simulée.
- Vérifier trois choses : le serveur a la bonne valeur ; chaque client finit avec la même valeur ; quand la prédiction du client était fausse, il est corrigé sans saccade visible (vidéo pour le juge).
- Une capacité refusée par le serveur doit annuler proprement l'animation prédite côté client.

## Pièges fréquents
- Effet appliqué deux fois (une fois prédit, une fois par le serveur) : regarder les doubles dégâts dans les journaux.
- Tag oublié à la fin d'une capacité annulée : le personnage reste bloqué.
- Valeur répliquée trop souvent (chaque image) : coût réseau, à regrouper.
