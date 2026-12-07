---
name: analyse-donnees
description: Analyser un fichier de données (CSV, tableur, mesures de TP, journaux) par un script reproductible - exploration, nettoyage, calculs, graphiques, conclusions chiffrées avec incertitudes. À utiliser dès qu'il faut tirer des chiffres ou des courbes de données.
roles: analyste-donnees, codeur
mots: donnees, csv, statistiques, graphique, mesures, pandas, python, courbes, incertitudes
---

# Analyse de données

1. **Explorer** : nombre de lignes et de colonnes, noms et unités, types, valeurs manquantes, minimum et maximum, valeurs aberrantes. Écris ces constats avant tout calcul.
2. **Un script, pas des calculs à la main** : `donnees/analyse-<sujet>.py` (ou `.mjs`), relançable avec `executer_code`. Il lit les données d'origine sans les modifier et écrit ses sorties à part.
3. **Nettoyer en le disant** : chaque ligne écartée ou corrigée l'est dans le script, avec la raison en commentaire, et compte dans le compte rendu.
4. **Calculer** ce qui répond à la question : moyennes et écarts-types, régressions avec leur coefficient de détermination, incertitudes de mesure quand elles sont connues. Garde les unités partout.
5. **Graphiques** : axes nommés avec unités, titre qui dit ce qu'on voit, légende si plusieurs séries, points de mesure visibles (pas seulement la courbe lissée). Fichiers PNG ou SVG dans `donnees/`.
6. **Conclure prudemment** : ce que les données montrent, ce qu'elles suggèrent, ce qu'elles ne permettent pas de dire. Compare aux valeurs attendues ou théoriques quand il y en a.
7. **Rendre** : réponse chiffrée, commande pour relancer, fichiers produits, données écartées.
