---
name: decision-architecture
description: Prendre et écrire une décision technique (choix d'outil, de bibliothèque, de structure, de format) sous forme de fiche de décision courte - contexte, options comparées, choix, conséquences. À utiliser quand plusieurs approches sont possibles et que le choix engage la suite du projet.
roles: architecte, pilote-projet, codeur
mots: adr, decision, choix technique, comparatif, architecture, compromis
---

# Fiche de décision technique

1. **Titre** : la décision en quelques mots (« Stockage des mesures en CSV plutôt qu'en SQLite »).
2. **Contexte** : le problème, les contraintes (matériel, délais, compétences, ce qui existe), ce qui déclenche la décision maintenant.
3. **Options** (2 à 4) : pour chacune, en quelques lignes, avantages, inconvénients, coût d'un retour en arrière. Inclure « ne rien changer » si c'est une vraie option.
4. **Critères** qui départagent, dans l'ordre d'importance (simplicité, fiabilité, coût, temps, compatibilité…). Un petit tableau options × critères aide.
5. **Décision** et sa raison principale, en une phrase. Ce qui ferait changer d'avis.
6. **Conséquences** : ce qu'il faut faire ensuite, ce qui devient plus difficile, ce qu'il faut surveiller.
7. **Statut** : proposée (à valider par l’utilisateur, carte `proposer_choix`), acceptée, remplacée par une autre fiche.
8. Range-la dans `donnees/decisions/AAAA-MM-JJ-<sujet>.md` et ajoute une ligne au tableau des décisions du plan.
