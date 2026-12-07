---
name: classeur-excel
description: Faire un classeur Excel (.xlsx) soigné, au niveau de Claude : budget, suivi, tableau de bord, comparatif, données d'analyse. Format classeur.yaml (onglets, vraies formules, formats, lignes alternées, vrais graphiques Excel), conversion par convertir_document, puis zéro erreur de formule, recalcul LibreOffice identique et contrôle de toutes les pages. À lire avant tout livrable Excel, xlsx, tableur ou tableau de calcul.
roles: analyste-donnees, redacteur, documentaliste, designer
mots: excel, xlsx, classeur, tableur, tableau, budget, suivi, tableau de bord, graphique, formule, calcul, ods, csv
---

# Classeur Excel soigné

Écrite le 01/12/2026. Méthode reprise de la skill « xlsx » d'Anthropic (des formules plutôt que des valeurs recopiées, zéro erreur de formule, recalcul vérifié, mise en forme sobre et constante), adaptée au moteur de Jacquard.

## L'outil

Tu écris **`nom.classeur.yaml`** (données longues : un CSV à côté, `donnees: fichier.csv`), puis `convertir_document({ source: 'nom.classeur.yaml', vers: 'xlsx' })`. Jacquard rend :
- `verification.recalcul_libreoffice` : LibreOffice recalcule tout et compare à Jacquard (`ok: true` attendu) ;
- `verification.erreurs_formules` : chaque cellule en #DIV/0!, #REF!, #NAME?, #VALUE! (**il en faut zéro**) ;
- `verification.planche` : toutes les pages imprimées, graphiques compris.

Ne dis jamais qu'Excel est impossible ; n'écris jamais de XML Office ni d'« Excel XML » à la main.

## 1. Concevoir avant d'écrire
1. **Un onglet par rôle** : `Données` (brutes), `Calculs`, `Synthèse` ou `Tableau de bord` (ce que l’utilisateur regarde en premier : mets-le en premier).
2. **Hypothèses à part** : taux, prix, objectifs dans des cellules nommées par un libellé à gauche, en **bleu** (`couleur: "0000FF"`), jamais écrites en dur dans une formule.
3. **Tout ce qui se calcule est une formule** (`=SOMME(B2:B13)`, `=B2*$F$1`) : si une donnée change, le classeur reste juste. Noms français ou anglais acceptés, `;` accepté.

## 2. Écrire le YAML

```yaml
feuilles:
  - nom: Ventes 2026
    entete: true            # 1re ligne en gras sur fond, volets figés
    bandes: true            # lignes alternées
    filtre: true            # filtres sur l'en-tête
    colonnes: [{ largeur: 14 }, { format: monnaie }, { format: monnaie }, { format: pourcent }]
    lignes:
      - [Mois, Ventes, Objectif, Taux]
      - [Janvier, 1200, 1400, "=B2/C2"]
      - [Total, { v: "=SOMME(B2:B13)", gras: true }, { v: "=SOMME(C2:C13)", gras: true }, { v: "=B14/C14", gras: true }]
    graphiques:
      - type: colonnes      # colonnes, barres, lignes, aires, secteurs, nuage
        titre: Ventes et objectif par mois
        categories: A2:A13
        series: [{ nom: B1, valeurs: B2:B13 }, { nom: C1, valeurs: C2:C13 }]
        position: F2        # à droite du tableau ; largeur 8 colonnes, hauteur 16 lignes par défaut
```

Cellule : nombre, texte, date ISO (`2026-12-01`), `"=FORMULE"`, ou `{ v, format, gras, italique, couleur, fond, aligne, retour, bordure }`. Formats : `monnaie`, `pourcent`, `date`, `mois`, `decimal`, `entier`, `milliers` ou un code Excel. Aussi `fusions: [A1:D1]`, `figer: B2`, `masquee: true`.

Graphiques : un graphique = un message (titre qui le dit). `secteurs` seulement pour des parts d'un tout (≤ 6 parts) ; une évolution dans le temps = `lignes` ; une comparaison = `colonnes` (ou `barres` si les libellés sont longs). Les graphiques sont de vrais graphiques Excel liés aux cellules.

## 3. Contrôler, corriger, livrer
- `erreurs_formules` vide et `recalcul_libreoffice.ok: true`, sinon corrige le YAML et reconvertis.
- Planche : en-têtes lisibles, colonnes assez larges (pas de ####), totaux en gras, graphiques entiers et lisibles, rien qui chevauche le tableau.
- Les montants s'affichent selon la langue de l'ordinateur : l'aperçu LibreOffice peut montrer « 1,200.00 € » là où Excel en français montre « 1 200,00 € » : ce n'est pas une erreur.
- Livre le .xlsx dans le dossier du sujet, résume en 2 lignes ce qu'il contient (onglets, chiffres clés) et montre la planche.

## Pièges connus
- Modifier un classeur existant de l’utilisateur : `convertir_document` vers `classeur.json`, modifie, reconvertis en **nouveau** fichier (jamais d'écrasement).
- Gros volume (> 50 000 lignes) : CSV + script d'analyse (skill `analyse-donnees`), et un classeur de synthèse seulement.
- Macros (.xlsm) : non. Dis-le et propose des formules.
