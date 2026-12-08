---
name: comparatif-achat
description: Choisir QUEL modèle acheter (comparatif de produits : tests, caractéristiques, rapport qualité-prix) avant de chercher où l'acheter. À lire pour « quel … choisir », « meilleur … pour », « compare X et Y », « vaut-il le coup », « lequel prendre ».
roles: chercheur, jacquard-principal, pilote, fil
mots: comparatif, comparer, quel choisir, lequel, meilleur, vs, versus, test, avis, rapport qualite prix, vaut le coup, caracteristiques, benchmark
categorie: recherche
---

# Comparatif d'achat (07/12/2026)

But : une décision claire (« prends celui-là, pour telle raison ») et 3 à 6 modèles comparés sur les critères qui
comptent POUR l’utilisateur, puis les prix réels avec la skill `recherche-achat`. Méthode réécrite par nous (ChatGPT
« shopping research » : guide d'achat personnalisé ; Les Numériques : tests mesurés ; Muse : profil d'achat).

## 1. Ce qui compte pour lui
Pars de son profil et de la conversation (usage, matériel actuel, budget, goûts). Fixe 3 à 4 critères décisifs, pas
plus, et un critère éliminatoire s'il y en a un (ex. « 16 Go de VRAM minimum pour l'IA locale »). Écris-les en une ligne.

## 2. Sources, de la plus fiable à la moins fiable
1. Tests mesurés (Les Numériques, sites spécialisés du domaine) : mesures, pas d'impressions.
2. Fiches du fabricant : caractéristiques exactes.
3. Comparateurs de prix (GPU PRIX, idealo, LeDénicheur) : prix habituel et historique.
4. Avis d'acheteurs (note ET nombre d'avis ; moins de 20 avis = peu fiable) et forums pour les défauts récurrents.
Date de chaque source : un test de plus de 18 mois sur un produit qui a eu un successeur ne compte plus.

## 3. Comparer honnêtement
- Même grille pour tous les modèles (`valeurs` avec les mêmes clés), unités écrites.
- Rapport qualité-prix : performance ou critère principal divisé par le prix, quand c'est mesurable.
- Un défaut connu par modèle dans `points` ou `resume` (« bruyant », « pilotes instables », « garantie 1 an »).
- Pas de chiffre inventé : une valeur inconnue s'écrit « — ».

## 4. Prix et liens marchands vérifiés (obligatoire)
Avant d'écrire la vitrine, applique la skill `recherche-achat` pour trouver et **vérifier au moins une offre marchande
réelle par modèle retenu** avec `lire_page` (fiche produit chez un vrai marchand : LDLC, Materiel.net, Boulanger,
Easylounge, TopAchat, Grosbill, Alternate, Amazon, site du fabricant…).
- Le champ `lien` principal de chaque produit doit être **une fiche produit vérifiée chez un marchand** (jamais une page
  `/recherche/` ni un comparateur).
- **Interdit en `lien` principal** : les comparateurs, guides d'achat et sites de tests (`quechoisir.org`,
  `ledenicheur.fr`, `idealo.fr`, `meilleurtest.fr`, `lesnumeriques.com`, `rtings.com`, `gpuprix.com`,
  `comparateur-gamer.fr`, `frandroid.com`, `clubic.com`, `01net.com`…). Ils vont **uniquement dans `liens`**
  (ex. `{ "nom": "Test RTINGS", "url": … }`), dans `offres` ou dans le texte. Un comparateur mis en `lien` principal est
  automatiquement refusé / rétrogradé par le composant chat.
- Si aucun lien marchand vérifié n'a pu être trouvé pour un modèle : omet `lien`, place le test ou le comparateur dans
  `liens`, et écris explicitement « prix non vérifié chez un marchand » dans `prix_note` ou `resume`.

## 5. Montrer (bloc ```produits obligatoire dès 2 modèles)
Recommandation d'abord (2 phrases : le choix et pourquoi, l'alternative moins chère ou plus haut de gamme), puis **UN
bloc ```produits** (obligatoire dès 2 modèles, quel que soit le moteur) avec `criteres`, `choix` et pour chaque modèle
les champs de la skill `recherche-achat` (`nom`, `prix`, `lien` marchand vérifié, `image`, `vendeur`, `offres`, `liens`,
`valeurs`, `resume`, `points`). L’utilisateur passe en vue Tableau d'un clic pour comparer.
