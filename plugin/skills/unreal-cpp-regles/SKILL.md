---
name: unreal-cpp-regles
description: Règles et pièges du C++ et du Python d'Unreal Engine 5 (réseau, durée de vie des objets, timers, build unity, assets, matières, import) tirés de projets réels. À relire avant d'écrire, de relire ou de livrer du code Unreal.
roles: dev-unreal, relecteur, debogueur, testeur-jeu
mots: unreal, ue5, c++, cpp, blueprint, replication, reseau, multijoueur, timer, uproperty, build, unity build, materiau, python unreal, cook
competences: unreal-cpp
---

# Règles du code Unreal (UE 5)

Sources : règles de propreté et pièges notés pendant Brumes et Astro Lab (projets de l’utilisateur, UE 5.6), réécrits en règles générales ; documentation d'Unreal sur la réplication et le ramasse-miettes.

## Réseau (multijoueur)
- Seul le serveur modifie un état durable (vie, inventaire, ouvert/fermé) ; l'état est une variable répliquée, les clients réagissent dans leur fonction OnRep. Un RPC seul ne porte jamais un état.
- Un Multicast ne fait que du cosmétique (son, particule, animation). Un Multicast fiable n'est jamais appelé à chaque image.
- Chaque variable répliquée a sa ligne DOREPLIFETIME. Les RPC serveur sont bornés (validation des arguments).
- Le GameMode n'existe que sur le serveur.
- Hasard partagé : un FRandomStream semé par une graine commune, jamais FMath::FRand (réservé au cosmétique local).

## Durée de vie
- Tout pointeur membre vers un UObject est un UPROPERTY() ou un TWeakObjectPtr, jamais nu.
- Timers et délégués : CreateWeakLambda(this, …) ou CreateUObject, jamais CreateLambda capturant this (un voyage entre cartes détruit les acteurs : plantage).
- Tout abonnement garde sa poignée et se retire dans EndPlay ou Deinitialize.

## Performance
- Pas de recherche dans tout le monde (itérateur d'acteurs) dans un Tick : minuteur de 0,5 s ou plus, ou liste tenue par un sous-système.
- Un acteur qui n'a rien à faire à chaque image n'a pas de Tick.

## Build unity (MSVC)
- Pas d'espace de noms anonyme ni de fonction d'aide au nom générique hors d'un espace nommé propre au fichier : deux fichiers du même bloc entrent en collision.
- Inclure chaque en-tête utilisé ; pas de variable locale qui porte le nom d'un membre hérité.
- Ajouter un UPROPERTY oblige à fermer l'éditeur (le Live Coding ne l'injecte pas) ; le Live Coding bloque aussi la compilation en ligne de commande.

## Données et design
- Aucun chiffre de design en dur : réglages de projet ou DataTables (sources CSV versionnées). Aucune couleur en dur dans un widget : style d'interface commun.
- Une nouvelle capacité du joueur est un composant à part, pas du code de plus dans la classe du personnage.

## Assets, matières, Python de l'éditeur
- Un asset chargé par chemin à l'exécution est invisible pour le cook : ajouter son dossier aux dossiers toujours cuits, sinon il manque dans la version empaquetée.
- Avant de modifier un .uasset suivi par Git LFS : le verrouiller, puis le libérer après l'envoi. Un .uasset ne se déplace pas à la main sur le disque.
- Si une sauvegarde d'asset ne tient pas : vérifier qu'aucun fichier n'est en lecture seule (Python peut annoncer « sauvegardé » sans rien écrire).
- Matière créée par Python : poser le mode de mélange AVANT le domaine. Ne jamais supprimer un asset chargé : le modifier sur place.
- Une matière lit au plus 2 collections de paramètres : au-delà elle tombe en silence sur la matière par défaut (damier gris). Toujours lire le journal de compilation des matières.
- Import FBX automatisé (Interchange) : les collisions UCX sont ignorées sans erreur ; les poser par script et vérifier leur nombre.
- Nanite ignore les matières de surbrillance (overlay) : désactiver Nanite sur un mesh qui doit s'allumer.

## Avant de livrer
Relire le diff contre ces règles (rôle relecteur, autre modèle) ; signatures .h et .cpp identiques, _Implementation et _Validate présents, aucun nom pris deux fois dans le même bloc unity.
