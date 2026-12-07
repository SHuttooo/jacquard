# Orchestration visible et bornée

Jacquard peut confier du travail à d'autres agents : des **fils** (vrais fils, dans un projet, qui gardent leur résultat)
et, à l'intérieur d'un tour, des **sous-agents** de Claude Code. Depuis le banc du 25/11 (axes A1 orchestration et
A2 visibilité), tout cela se voit et reste borné.

## Ce que tu vois

- **Sous le message** de Jacquard qui a lancé des fils : une ligne `╰` par fil, avec la machine et le moteur (petit
  ordinateur, pastille verte quand il travaille), le titre, le projet et l'état en direct : points animés (travaille),
  *en file*, *attend ton accord*, *à relire*, *fini*, *échec*, *arrêté*. Un clic ouvre le fil. Les fils lancés par un
  fil s'affichent en dessous, décalés. Sous les lignes, le compteur : `3/4 agents · profondeur 2/3 · budget 40 %`.
- **Manager** (barre latérale, ou `Alt+M`) : tous les agents et fils actifs (ou tout sur 24 h), en arbre
  parent → enfants : état, moteur et machine, profondeur, durée, jetons, coût, dernière action. Clic = ouvrir.
  En bas : les workflows du projet courant et l'historique de leurs exécutions.

## Raccourcis

| Touche | Effet |
|---|---|
| `Alt+J` | Ouvre le prochain agent qui attend ta réponse (file « En attente de toi », en boucle). |
| `Ctrl+K` | Met en avant la demande d'accord en tête (la même carte) ; `Ctrl+K` une 2e fois = Autoriser. Jamais pour une suppression (elle se confirme sur sa carte), ni un message, une question ou un workflow : `Ctrl+K` t'y emmène. Sans demande en attente : la palette. |
| `Ctrl+Maj+K` | La palette, toujours. |
| `Alt+M` | Vue Manager. |

## Les bornes (config/regles.yaml › orchestration)

| Réglage | Défaut | Effet |
|---|---|---|
| `profondeur_max` | 3 | Toi → fil (1) → sous-fil (2) → sous-sous-fil (3). Au-delà : refus clair à l'agent, alerte dans l'activité. |
| `fils_simultanes` | 4 | Fils au travail en même temps. Les suivants attendent dans une **file** (gardée en base) et démarrent seuls. |
| `budget_fil_usd` | 3 | Plafond d'un tour de fil délégué (équivalent API ; l'agent s'arrête de lui-même). |
| `budget_demande_usd` | 12 | Tout ce qui a été lancé depuis ton dernier message. Au-delà : plus de nouveau fil, **arrêt propre** des fils en cours et de la file, message dans ton fil. |

**Relais (comme les projets Claude).** Quand un fil finit ou échoue, son parent est réveillé avec le résultat (message
interne, replié dans l'interface) et la consigne d'écrire UN court relais pour toi : 1 à 3 phrases par fil, avec le lien
vers le fil, jamais de copie brute ni de progression (la progression reste dans les lignes `╰`). Les retours de fils
frères sont **regroupés** : envoi immédiat quand plus aucun frère ne travaille, sinon au plus `fenetre_relais_s`
(25 s) après le premier retour. Un sous-sous-fil remonte jusqu'en haut : le fil réveillé par ses propres fils fait
suivre sa nouvelle réponse à son parent. Quand un fil délégué **attend ton accord**, une question ou un message à
envoyer, une ligne « ⏸ Le fil … a besoin de toi : … » apparaît dans ton fil (sans appeler de modèle), avec le lien.

Un agent connaît ces bornes avec l'outil `limites_delegation`. Tous les fils (pas seulement les Pilotes) peuvent
maintenant lancer des fils : c'est le serveur qui borne, pas la consigne.

## Workflows rejouables

Un fichier `.agents/workflows/<nom>.yaml` dans le dossier du projet :

```yaml
description: Revue du lundi
etapes:
  - id: lire
    titre: Lire les notes
    consigne: Résume les notes de la semaine dans resume.md
    type: recherche
  - id: chiffres
    titre: Chiffres
    consigne: Relève les chiffres clés dans chiffres.md
  - titre: Rapport
    consigne: À partir des deux étapes, écris rapport.md
    apres: [lire, chiffres]
```

Les étapes sans `apres` partent en parallèle ; une étape reçoit les résultats de celles qu'elle attend. Tu le valides
**une fois** (Manager › Workflows › Relire et valider) ; ensuite « lance le workflow revue » le rejoue tel quel. Si le
fichier change, il n'est plus validé : l'agent qui veut le lancer te le demande (file « En attente de toi »). Chaque
exécution est gardée : état de chaque étape, lien vers son fil, durée.

Code : `server/orchestration.mjs`, `server/workflows.mjs` ; tests : `scripts/test-orchestration.mjs`.
