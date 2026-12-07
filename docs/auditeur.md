# Rôle permanent « Auditeur » (26/11/2026)

Un agent attaché pour de bon au projet **Jacquard — évolution** (`jacquard-next`), chargé des audits de fonctionnement de
Jacquard. Code : `server/roles-permanents.mjs` ; modèle de la définition : `prompts/roles/auditeur/`.

## Où le voir
- Vue **Architecture** : un bloc « Auditeur » avec le badge **rôle permanent**, en tête de la pile du projet Jacquard —
  évolution, toujours visible. Double-clic : sa conversation (comme les autres blocs, il se déplace). Bouton **Lancer un audit** : choix du sujet.
- Sa conversation : le fil « Auditeur » du projet (niveau Lecture). Chaque audit y tourne comme une tâche vérifiée.
- Ses rapports : `donnees/audits/audit-<sujet>-<date>.md` dans le dossier du projet (sur le NAS :
  `/app/data/jacquard-next/donnees/audits/`). Les faits que Jacquard lui a donnés : `donnees/audits/_faits/`.

## Lancer un audit
- Bouton **Lancer un audit** sur le bloc (sujets : `fonctionnement`, `securite`, `utilite`, ou un sujet libre).
- Dans la conversation avec Jacquard : « lance un audit de sécurité » → outil `lancer_audit` (Jacquard, pilotes, fils de code).
- API : `POST /api/roles-permanents/auditeur/audit` `{ "sujet": "securite", "precision": "…" }` ; état : `GET /api/roles-permanents`.
- Régulier : routine `role-auditeur`, par défaut **dimanche 11:00**, les sujets tournent chaque semaine
  (fonctionnement → sécurité → utilité). Elle apparaît dans la liste des routines.
- Un seul audit à la fois ; un deuxième audit du même sujet le même jour donne `-2`, `-3` (rien n'est écrasé).

## Modifier le rôle (sans redémarrage)
Fichier `donnees/roles/auditeur.yaml` du projet (copié au démarrage depuis le modèle s'il manque, jamais écrasé) :
consigne, fréquence (`regulier.quand`, `regulier.actif`, `regulier.sujets`), gabarits, audits de référence, spécialiste
(chaîne de modèles). Les gabarits sont dans `donnees/roles/auditeur/gabarits/`. Jacquard et ses agents de jacquard-next
peuvent les modifier. Si le fichier devient illisible, le modèle d'origine est utilisé et l'erreur est signalée.

## Ce qu'il peut faire (fixé dans le code, pas dans le fichier)
| | |
|---|---|
| Niveau | **Lecture**, même si quelqu'un remonte le niveau du fil (runner.mjs) |
| Outils Claude | Read, Glob, Grep, sous-agents ; **ni** Write, Edit, Bash, PowerShell, **ni** WebFetch/WebSearch, ni connecteurs |
| Réseau (garde) | `aucun` |
| Outils Jacquard (rôle MCP `auditeur`) | demander_a_utilisateur, fait_pour_utilisateur, lire_fait_prive (carte), chercher_conversations (N3 masqué), lire_fil, chercher_archive, lire_contexte_projet, lire_memoire, lire_profil, lire_skill, lire_boite, chercher_lecons, afficher_fichier, lister_taches, demandes_en_attente, etat_fournisseurs |
| Lecture | code de Jacquard, dossier du projet (dont donnees/), Suivi hors `_prive`, Brut/logs, Projets/jacquard/docs — comme un fil de jacquard-next |
| Jamais | Suivi/_prive, Brut/conversations, Brut/corpus/proprio (verrou du garde) ; le privé seulement par `lire_fait_prive` sur carte d'accord |
| Écriture | aucune : son dernier message est enregistré par **Jacquard** dans `donnees/audits/` |
| Corrections | proposées dans « En attente de toi » ; la commande éventuelle est retirée par le serveur (pas de bouton Exécuter) |

Ce que l'agent ne peut pas lire (base, panneau En cours, file « En attente de toi », santé détaillée, taux d'échec,
tâches bloquées, exécutions en échec, routines, refus du garde de la semaine) lui est donné par Jacquard dans le fichier
de faits de l'audit (projets sensibles exclus).

## Tests
`node --no-warnings scripts/test-auditeur.mjs` (dans `npm test`) : définition et réparation de la conversation,
lancement, faits, enregistrement du rapport, pas d'écrasement, carte, routine, droits réels de l'agent (vrai runner),
outils MCP par rôle.
