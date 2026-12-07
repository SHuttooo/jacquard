# Gabarit — audit de FONCTIONNEMENT

Modèle : donnees/audit-2026-11-26.md (fait depuis un fil de jacquard-next le 26/11). Légende obligatoire : [V] / [C] / [NV].

## Structure du rapport

```
# Audit de fonctionnement de Jacquard — AAAA-MM-JJ (lecture seule)
Fait par le rôle permanent Auditeur (jacquard-next, niveau Lecture). Rien n'a été modifié.
Légende : [V] vérifié · [C] lu dans le code · [NV] non vérifié.

## En bref
(3 à 5 puces : ce qui marche, ce qui est cassé, ce qui a changé depuis le dernier audit)

## 1. Version en service et copie next
| Point | Résultat | Statut |
(commit en service vs next d'après le fichier de faits, écarts, fichiers récents)

## 2. Santé et exploitation
| Point | Résultat | Statut |
(santé détaillée, modèles joignables ou bloqués, taux d'échec 7 j par cause, tâches bloquées, routines passées ou en retard,
processus orphelins du panneau En cours)

## 3. Ce que les agents peuvent réellement faire
| Droit attendu (code) | Constaté (journaux du garde, faits) | Cohérent ? |
(refus du garde de la semaine : vrais refus vs faux positifs ; droits par projet / rôle)

## 4. File « En attente de toi »
(combien d'éléments, les plus anciens, ceux qui pourraient se cocher tout seuls, doublons)

## 5. Écart avec l'audit précédent
| Point de l'audit précédent | Aujourd'hui |

## 6. Corrections proposées (par priorité)
(1 à 5 lignes ; les 3 premières déposées dans « En attente de toi » avec leur numéro Qn)

## Non vérifié dans cet audit
```

## Points à vérifier à chaque passage
- Le code en service et next : même commit ou écart connu ? Une fusion récente a-t-elle été suivie d'un redémarrage ?
- Les routines : chacune est-elle passée à son heure (fichier de faits › routines) ? Une routine en échec répété ?
- Taux d'échec : une cause domine-t-elle (quota, délai, garde, outil) ?
- Tâches bloquées ou en alerte depuis plus de 48 h.
- Garde : chaque refus de la semaine est-il justifié ? Repérer les faux positifs (commande de lecture refusée, etc.).
- Journaux (Brut/logs/jacquard) : erreurs répétées du serveur, trous dans la capture des conversations (santé des archives).
- Tests : derniers résultats disponibles (test/resultats, docs/rapport-tests-*) ; tests qui ne tournent plus.
