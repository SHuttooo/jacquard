---
name: recherche-achat
description: Trouver un produit à acheter (cadeau, appareil, occasion) sur les marketplaces et comparateurs (Amazon, Cdiscount, Fnac, Darty, Leboncoin, Vinted, eBay, AliExpress, Etsy, Back Market, idealo, LeDénicheur, Google Shopping) avec des prix EXACTS lus dans les pages, puis les montrer en carrousel façon Google. À lire pour « trouve-moi », « le moins cher », « idée de cadeau », « compare les prix », « où acheter ».
roles: chercheur, jacquard-principal, pilote, fil
mots: achat, acheter, prix, cadeau, noel, amazon, cdiscount, fnac, leboncoin, vinted, ebay, aliexpress, etsy, idealo, comparateur, marketplace, promo, occasion, livraison
categorie: recherche
---

# Recherche d'achat

Écrite le 03/12/2026 (L’utilisateur : « ça a du mal à bien voir les prix exactement », veut un rendu façon Google Shopping).
Lecture seule : jamais de panier, de compte ni de paiement.

## 1. Cadrer en une ligne (sans questions)
Budget, neuf ou occasion, livraison ou retrait (L’utilisateur habite Montreuil, 94800), délai (Noël ?). Ce qui manque : prends le plus raisonnable et dis-le en une ligne.

## 2. Trouver des candidats (rapide : 3 à 6 recherches en tout)
Essai réel du 03/12 depuis le NAS : les PAGES DE RECHERCHE des marketplaces refusent presque toutes le navigateur de Jacquard
(Cdiscount, Fnac, Leboncoin, eBay, Etsy, idealo, LeDénicheur : 403 ; Amazon, Google Shopping, Vinted : page vide). Les
PAGES PRODUIT, elles, se lisent bien (prix exacts). Donc :
- `search_web` pour trouver les pages produit, plusieurs sites à la fois : « kit bougie diy amazon.fr », « … cdiscount »,
  « … fnac », « … leboncoin », « … vinted », « … etsy », « … idealo » (la page idealo d'un modèle liste tous les marchands).
- `lire_page` sur la page de recherche seulement pour AliExpress (marche : `https://fr.aliexpress.com/w/wholesale-mots-cles.html`)
  ou si un essai précédent du fil a marché ; un refus (403, page vide) : site suivant, ne réessaie pas.
- Quand la réponse de `lire_page` contient **`produits`** ou **`offre`**, ce sont des données lues par Jacquard dans la page
  (prix exacts, port, stock, vendeur, avis) : utilise-les TELS QUELS.

## 3. Vérifier les 3 à 6 meilleurs
`lire_page` sur la page produit (ou la page idealo / LeDénicheur du modèle, qui liste tous les marchands) : `offre.prix`, `offre.port`, `offre.disponibilite`, `offre.vendeur`, `offre.note` / `nb_avis`, `offre.offres` (toutes les offres). Pas d'`offre` : lis le prix dans le texte et écris « prix lu dans le texte ». Jamais d'« environ » inventé, jamais un prix d'un extrait de recherche présenté comme vérifié.

## 4. Montrer : UN seul bloc ```produits (le carrousel s'affiche tout seul dès 5 produits)
Champs par produit : `nom`, `prix` (« 39,90 € »), `prix_barre` (si promo), `lien` (page produit : la vignette vient toute seule), `image` (si `offre.image`), `vendeur`, `port` (« 5,90 € » ou « gratuit »), `retrait` (« En magasin · 3,2 km » si connu), `stock`, `note` + `avis`, `resume` (une ligne), `valeurs` (2 à 4 critères, mêmes clés partout), `choix` (index du conseillé). Avant le bloc : la recommandation en deux phrases. Après : une ligne « prix relevés le JJ/MM à HHhMM, port vers 94800 à confirmer au panier si non affiché ». Pas de tableau ni de page HTML en plus.

## 5. Vite
L’utilisateur préfère 8 bonnes offres en 2 minutes que 20 en 10 minutes. Une page qui refuse (403, captcha) : passe au site suivant, ne réessaie pas.
