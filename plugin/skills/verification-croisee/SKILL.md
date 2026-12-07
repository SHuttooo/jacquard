---
name: verification-croisee
description: Vérifier le travail d'un autre agent ou une affirmation (« c'est fait », « c'est testé », « la source dit ») en confrontant chaque point à une preuve indépendante, sans se fier au compte rendu. À utiliser pour relire une livraison, contrôler un rapport ou départager deux réponses.
roles: relecteur, auditeur
mots: verification, controle, preuve, second avis, contre-expertise, fiabilite
---

# Vérification croisée

1. **Lister les affirmations** du travail à vérifier, une par ligne (« le test X passe », « le fichier Y contient Z », « la date limite est le … »).
2. **Pour chacune, chercher la preuve toi-même**, pas dans le compte rendu :
   - fichier → ouvre-le et lis la partie concernée ;
   - test → la sortie du test (dans le fil d'origine avec `lire_fil`, ou relancé si tu en as le droit) ;
   - fait extérieur → la source citée, à la bonne date ;
   - « rien d'autre n'a changé » → `git diff` ou la liste des fichiers modifiés.
3. **Marquer** chaque affirmation : conforme (avec la preuve), non conforme (avec ce qui est vrai), non vérifiable (avec ce qui manque).
4. **Chercher ce qui n'est pas dit** : cas oublié, exigence du brief non traitée, effet de bord.
5. **Indépendance** : un autre modèle que l'auteur relit mieux ; ne recopie pas son raisonnement, refais le tien.
6. **Rendre** : verdict (CONFORME / À CORRIGER / BLOQUANT), le tableau des affirmations, les corrections nécessaires classées par gravité.
