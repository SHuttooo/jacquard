---
name: decoupage-delegation
description: Découper un travail en morceaux indépendants et les déléguer à des fils avec le bon rôle et un brief complet (but, contexte, critère de fin), puis suivre et faire la synthèse. À utiliser avant tout lancer_fil ou creer_tache, et dès qu'une demande mélange plusieurs spécialités.
roles: orchestrateur, pilote-projet, architecte
mots: delegation, brief, decoupage, sous-taches, coordination, parallele, roles
---

# Découper et déléguer

## Découper
- Un morceau = un résultat vérifiable, faisable seul par un fil. S'il faut une conversation pour l'expliquer, il est trop gros ou trop flou.
- Deux morceaux en parallèle ne touchent jamais les mêmes fichiers. Ce qui dépend d'un autre résultat attend ce résultat.
- Le bon rôle pour chaque morceau (outil `bibliotheque` pour la liste) : chercher → chercheur ; concevoir → architecte ; coder → codeur ; bug → debogueur ; tester → testeur ; écrire → redacteur ; mail → assistant-mails ; vérifier → relecteur (autre modèle).

## Le brief (le fil ne voit PAS ta conversation)
- **but** : le résultat attendu, vérifiable.
- **contexte** : décisions déjà prises, fichiers, contraintes, ce qui a déjà été essayé.
- **fini_quand** : comment savoir que c'est fini (test qui passe, fichier écrit, liste complète).
- **consigne** : les détails en plus (format, longueur, chemin du fichier).
- Une allocation adaptée (petit travail 0,05 à 0,2 % ; code ou document 0,5 à 1 % ; gros chantier 2 % et plus).

## Suivre
- Lance ce qui est parallèle dans le même tour, puis termine ton tour : chaque retour te réveille si tu as donné « suite ».
- À chaque retour : la preuve est-elle là ? Sinon, une relance précise, une seule fois ; ensuite, note l'échec.
- Un résultat qui part chez quelqu'un (code livré, texte envoyé) passe d'abord par un relecteur.

## Synthèse
Résultat d'abord, un lien par fil, ce qui reste. Jamais de copie brute des sorties.
