---
name: unreal-tests-auto
description: Tester un jeu Unreal automatiquement sans prendre l'écran - compilation, tests d'automatisation et fonctionnels lancés sans rendu, lecture des journaux, tests multijoueur, non-régression et comparaison de captures. À utiliser pour vérifier un lot Unreal avant le juge visuel ou avant de dire qu'il marche.
roles: testeur-jeu, dev-unreal, debogueur
mots: unreal, tests, automation, functional test, gauntlet, nullrhi, journal, log, regression, multijoueur, compilation, build
competences: unreal-tests
---

# Tests automatiques d'un jeu Unreal

Sources (méthodes réécrites) : audit Codex 07/12 (boucle première erreur puis build incrémental, CQTest pour des tests plus courts) ; documentation d'Unreal (cadre d'automatisation, tests fonctionnels posés dans une carte, Gauntlet pour les sessions complètes, comparaison de captures) ; GameXpert-Bench (les agents ratent surtout les défauts à l'exécution et les régressions) ; contrôles d'Astro Lab (zéro matière en échec dans les journaux, scripts après fusion qui s'arrêtent à la première erreur).

## L'ordre
1. **Compiler** éditeur fermé (cible éditeur, configuration Development). Une erreur = fin, retour au constructeur avec la PREMIÈRE erreur (outil de réflexion UHT, compilateur ou éditeur de liens), son fichier:ligne et 5 lignes de contexte, pas le journal entier. Le constructeur corrige celle-là, puis relance le même build incrémental. Après deux échecs sur la même erreur, il relit le journal brut au lieu du résumé.
2. **Tests sans rendu** : lancer les tests d'automatisation du projet en ligne de commande, sans rendu ni fenêtre, sans surveillance. Ils ne prennent pas l'écran mais restent lourds : pas pendant une partie de l’utilisateur.
3. **Journaux** : chercher les erreurs de compilation de matière, les assertions, les « accessed none », les références cassées, les assets introuvables. Une seule = lot rouge, même si les tests sont verts (une matière cassée est remplacée par la matière par défaut sans faire échouer de test).
4. **Multijoueur** : un serveur et au moins un client sans rendu ; vérifier que l'état durable est le même des deux côtés.
5. **Captures de non-régression** (si le projet en a) : comparer aux images de référence avec une tolérance ; une différence = à regarder par le juge, pas forcément un bug.

## Écrire un test
- Un test = un comportement, nommé par ce qu'il vérifie (« Inventaire.CinqPlaces.RefuseLaSixieme »).
- Logique pure : test d'automatisation simple. Comportement dans le monde : test fonctionnel posé dans une petite carte de test dédiée, avec une graine fixe.
- Pas de dépendance à l'heure, au réseau extérieur ni à l'ordre des tests. Un test lent ou instable est signalé, jamais désactivé en douce.
- Un bug corrigé reçoit son test de non-régression avant la correction (il doit échouer avant, passer après).

## Compte rendu
Commande lancée, résultat chiffré (réussis / échoués / ignorés), erreurs de journal comptées par type, et pour chaque échec : bug du jeu ou test à revoir, avec la preuve.
