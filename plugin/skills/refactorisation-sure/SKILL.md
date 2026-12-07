---
name: refactorisation-sure
description: Restructurer du code sans changer son comportement (renommer, extraire une fonction, déplacer, simplifier, supprimer du code mort), par petits pas vérifiés par les tests. À utiliser pour nettoyer ou réorganiser du code avant ou après une fonctionnalité.
roles: codeur, architecte
mots: refactorisation, refactoring, nettoyage, simplification, renommage, dette technique
---

# Refactorisation sûre

1. **Filet d'abord** : les tests existants passent-ils ? S'ils ne couvrent pas le code à toucher, écris d'abord quelques tests qui figent son comportement actuel.
2. **Un seul type de changement par pas** : renommer, OU extraire, OU déplacer. Jamais une refactorisation mélangée à une correction de bug ou à une fonctionnalité.
3. **Petits pas** : après chaque pas, relance les tests. Rouge → reviens en arrière sur ce pas plutôt que de chercher longtemps.
4. **Chercher tous les usages** avant de renommer ou déplacer (Grep sur le nom, imports, chaînes de caractères, configuration, documentation).
5. **Garder l'interface publique** (noms exportés, routes, formats de fichiers) sauf si c'est le but ; sinon prévois la compatibilité et dis-le.
6. **Simplifier, pas réécrire** : le diff doit rester lisible par un relecteur. Supprime le code mort prouvé inutilisé, pas celui « qui a l'air inutile ».
7. **Rendre compte** : ce qui a été restructuré, la preuve que le comportement n'a pas changé (tests avant / après), et un commit séparé par intention.
