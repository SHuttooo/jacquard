---
name: debogage-methodique
description: Déboguer méthodiquement - reproduire, isoler, prouver la cause racine, corriger, empêcher le retour. À utiliser dès qu'un comportement est faux, qu'une erreur apparaît ou qu'un test échoue sans cause évidente.
roles: debogueur, codeur, testeur
mots: bug, erreur, panne, diagnostic, cause racine, stack trace, regression
---

# Débogage méthodique

## 1. Comprendre
- Lis le message d'erreur et la pile d'appels en entier : le premier fichier du projet dans la pile est souvent le bon point de départ.
- Écris en une ligne : attendu / observé / conditions (entrée, environnement, version).

## 2. Reproduire
- Le plus petit cas qui montre le bug : une commande, un test, une entrée. Sans reproduction, pas de preuve de correctif.
- Bug intermittent : note la fréquence ; cherche l'heure, l'ordre, la concurrence, le cache.

## 3. Hypothèses
- Liste 5 à 7 causes possibles, puis garde les 1 ou 2 plus probables.
- Causes fréquentes : valeur nulle ou de mauvais type ; état partagé modifié ailleurs ; promesse non attendue ; borne de boucle ; donnée en cache périmée ; différence d'environnement (chemin, droits, version).
- « Ça marchait avant » : `git log` et `git diff` sur la période ; une dichotomie sur les commits tranche vite.

## 4. Isoler et prouver
- Coupe le problème en deux à chaque étape : quel fichier, quelle fonction, quelle ligne, quelle entrée.
- Affiche les valeurs juste avant et après l'opération suspecte. Une cause est prouvée quand tu peux faire apparaître et disparaître le bug à volonté.

## 5. Corriger
- Corrige la cause, pas le symptôme ; le plus petit changement. Retire les traces de débogage.
- Le cas de reproduction devient un test de non-régression (échec avant, réussite après), puis toute la suite.

## 6. Rendre compte
Cause (avec preuve), correctif, preuve chiffrée, hypothèses écartées. Si tu ne trouves pas : ce qui est éliminé et la prochaine piste.
