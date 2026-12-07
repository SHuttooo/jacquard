---
name: code-propre
description: Méthode pour modifier du code proprement dans un projet de l’utilisateur (lire, petit changement, tests, commit clair). À utiliser pour toute tâche de développement, correction de bug ou refactorisation.
---

# Code propre

1. **Lire d'abord** : les fichiers concernés et leurs tests ; repérer la convention du dépôt (style, noms, langue des commentaires) et la suivre.
2. **Petit pas** : un changement à la fois, le plus petit qui résout le problème ; pas de réécriture non demandée.
3. **Tester** : lancer les tests existants avant et après (`executer_code` dans le bac à sable) ; ajouter un test qui échouait avant le correctif.
4. **Écrire avec Write/Edit**, jamais par commande (`cat > …`, `sed -i`).
5. **Commit** : un message qui dit ce qui change et pourquoi, en français ; jamais de push forcé, jamais de push sans accord.
6. **Rendre compte** : ce qui a changé (fichiers), comment c'est vérifié (tests et résultat), ce qui reste.
