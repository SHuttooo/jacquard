---
name: revue-de-code
description: Relire un changement de code de façon structurée (justesse, régressions, sécurité, performance, lisibilité) et rendre des constats classés par gravité avec leur preuve. À utiliser pour relire un diff, un commit, une branche ou le travail d'un autre agent avant de le livrer.
roles: relecteur, codeur, auditeur
mots: review, revue, diff, relecture, qualite, pull request
---

# Revue de code

## 1. Cadrer
- Quel est le but du changement ? Relis la demande ou le brief : on juge le code contre ce but, pas contre tes goûts.
- Liste les fichiers modifiés et ceux qui en dépendent (appelants, tests). Note un fichier qui *aurait dû* changer et ne l'a pas été.

## 2. Passe « justesse »
- Suis les données dans chaque chemin modifié : valeurs nulles ou vides, bornes (0, 1, dernier élément), ordre, doublons.
- Erreurs : sont-elles attrapées, remontées avec un message utile, ou avalées en silence ?
- Asynchrone : promesse non attendue, course entre deux écritures, état partagé modifié ailleurs.

## 3. Passe « régressions »
- Qui appelle ce code ? Le contrat (arguments, valeur rendue, exceptions) a-t-il changé ?
- Les tests existants passent-ils encore ? Demande la sortie ou lance-les si tu en as le droit.

## 4. Passe « sécurité et données »
- Entrée extérieure (utilisateur, fichier, page web, mail) qui arrive dans une commande, un chemin, une requête : est-elle validée ?
- Secrets dans le code, les journaux ou les messages d'erreur. Droits : le code fait-il plus que ce qu'il devrait ?

## 5. Passe « performance et lisibilité »
- Boucle sans borne, lecture répétée d'un gros fichier, requête dans une boucle.
- Noms qui disent ce qu'ils font, commentaires qui expliquent le pourquoi, code mort.

## 6. Rendre
Verdict (CONFORME / À CORRIGER / BLOQUANT), puis chaque constat :
`[critique|majeur|mineur] fichier:ligne — constat — preuve — correction proposée`.
Termine par ce que tu n'as pas pu vérifier. Pas de compliments de remplissage ; un point bien fait et non évident peut être cité en une ligne.
