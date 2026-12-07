---
name: plan-de-projet
description: Écrire ou mettre à jour le plan d'un projet - objectif vérifiable, étapes ordonnées avec critère de fin, responsables, risques, décisions. À utiliser au démarrage d'un projet, avant un gros travail, ou quand un projet n'avance plus faute de plan clair.
roles: architecte, pilote-projet, orchestrateur
mots: plan, planification, etapes, jalons, roadmap, objectifs, risques, organisation
---

# Plan de projet

1. **Objectif** en une phrase vérifiable (« Rapport TP4 rendu le 12/12 avec les 3 manipulations analysées »), et ce qui est hors du projet.
2. **Point de départ** : ce qui existe déjà (fichiers, essais, décisions). Ne replanifie pas ce qui est fait.
3. **Étapes** numérotées, dans l'ordre, chacune avec :
   - un résultat concret (fichier, test qui passe, mail préparé) ;
   - son critère de fin ;
   - qui la fait (L’utilisateur, ou un rôle de Jacquard : chercheur, codeur, rédacteur…) ;
   - ce dont elle dépend.
   Une étape trop grosse pour un seul fil se découpe encore. Pas d'estimation de durée ; les échéances imposées, elles, sont écrites.
4. **Risques** (3 à 5) : ce qui peut bloquer, et la parade.
5. **Décisions** : tableau `Date | Décision | Raison`. Les décisions ouvertes sont posées à l’utilisateur avec une recommandation.
6. **Prochaine action** : une seule, tout en haut, toujours à jour.
7. Range le plan dans `donnees/plan.md` du projet (ou le fichier de plan existant) ; mets-le à jour à chaque étape finie plutôt que d'en créer un nouveau.
