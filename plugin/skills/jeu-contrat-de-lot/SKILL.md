---
name: jeu-contrat-de-lot
description: Écrire le contrat d'un lot de jeu vidéo avant de coder - des critères observables à l'écran ou mesurables, chacun avec la preuve attendue, relus par le juge. À utiliser au début de chaque lot d'un jeu, ou quand un critère est flou.
roles: directeur-jeu, pilote-projet, juge-visuel, dev-unreal
mots: contrat, critere, criteres d'acceptation, lot, sprint, jeu, preuve, definition of done
competences: game-design
---

# Contrat de lot

Sources (méthodes réécrites) : « sprint contract » de l'article d'Anthropic sur les harnais longs ; rubriques de comportements observables de PlaytestArena (Play2Code) ; workflow v4 d'Astro Lab (un numéro de todo par demande, preuve à l'écran).

## Forme
Fichier donnees/lots/<numéro>/contrat.md du projet :
- **But du lot** en une phrase, et le numéro de la demande de l’utilisateur.
- **Critères**, numérotés C1, C2… Pour chacun :
  - ce que l'on VOIT ou MESURE (« la torche éclaire à 8 m environ, le sol est lisible dans le cercle ») ;
  - la preuve attendue : capture (caméra nommée), vidéo courte, test automatique (nom), ligne de journal, chiffre ;
  - le seuil : « au moins », « jamais », « en moins de ».
- **Hors du lot** : ce qui ne sera pas fait, pour que personne ne l'ajoute en douce.
- **Qui juge** : juge-visuel (preuves à l'écran), testeur-jeu (tests et chiffres), l’utilisateur (ressenti en jeu).

## Un bon critère
- Observable sans lire le code. « La classe X existe » n'est pas un critère ; « l'ennemi recule quand il est touché » en est un.
- Un seul comportement par critère.
- Vérifiable de la même façon au lot suivant (non-régression) : mêmes caméras, même graine de carte, même scénario.
- Le ressenti (« la peur monte ») se découpe en signes visibles : lumière plus basse, son plus proche, ennemis plus nombreux à telle heure.
- Ce qu'aucune machine ne peut juger (une sensation au toucher) est marqué « jugé par l’utilisateur en jeu », jamais sauté.

## Relecture par le juge avant de coder
Le juge lit le contrat et répond pour chaque critère : jugeable, ou à réécrire (et comment). On ne commence pas tant qu'un critère reste injugeable.

## Fin du lot
Le contrat sert de grille : chaque critère reçoit conforme, non conforme ou non vérifiable, avec sa preuve. Rien n'est « fait » sans preuve.
