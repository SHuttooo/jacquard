---
name: ecrire-des-tests
description: Écrire des tests utiles (cas nominal, cas limites, erreurs, non-régression) avec le framework déjà présent dans le dépôt, et les faire tourner dans le bac à sable. À utiliser pour couvrir un code, reproduire un bug par un test ou prouver qu'une livraison marche.
roles: testeur, codeur, debogueur
mots: tests, unitaires, non-regression, couverture, pytest, node test, assertions
---

# Écrire des tests

1. **Trouver l'outillage du dépôt** : `package.json` (scripts test), `pytest.ini`/`pyproject.toml`, `scripts/test-*.mjs`, `Makefile`. Utilise ce qui existe ; n'ajoute pas de dépendance.
2. **Lister les cas avant d'écrire** (une ligne chacun) :
   - nominal : l'usage normal ;
   - limites : vide, zéro, un seul élément, très grand, caractères accentués ou spéciaux ;
   - erreurs : entrée invalide → erreur claire attendue ;
   - le bug à reproduire, s'il y en a un.
3. **Un test = un comportement**. Nom qui le dit (« refuse un nom vide »), données courtes, une assertion principale. Message d'échec qui aide (valeur attendue et obtenue).
4. **Indépendance** : pas de réseau, pas d'heure réelle (fixe-la), pas d'ordre entre tests, dossier temporaire nettoyé à la fin.
5. **Faire échouer d'abord** : pour un correctif, le test doit échouer sans le correctif. Sinon il ne prouve rien.
6. **Lancer** avec `executer_code` et rendre les chiffres exacts (« 18 réussis, 0 échec »).
7. **Un échec** : bug réel (garde le test, décris le bug) ou test faux (corrige le test). Ne supprime ni ne saute un test pour obtenir du vert.
