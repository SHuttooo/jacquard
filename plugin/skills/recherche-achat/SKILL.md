---
name: recherche-achat
description: Trouver OÙ acheter un produit au meilleur prix (neuf, occasion, bon plan) chez de vrais marchands, avec prix exacts, photo, livraison et stock lus dans les pages, puis l'afficher en vitrine « Boutique » dans le chat. À lire pour « trouve-moi », « le moins cher », « pas cher », « où acheter », « bon plan », « idée de cadeau », « compare les prix ».
roles: chercheur, jacquard-principal, pilote, fil
mots: achat, acheter, prix, pas cher, moins cher, bon plan, promo, cadeau, noel, amazon, cdiscount, fnac, ldlc, materiel, topachat, grosbill, alternate, dealabs, idealo, ledenicheur, comparateur, marchand, occasion, livraison, boutique
categorie: recherche
---

# Recherche d'achat (version 2, 07/12/2026)

L’utilisateur veut « une sorte d'Amazon intégré » : il voit les produits en vitrine dans le chat, clique « Voir chez … » et
achète lui-même sur le site du marchand. **Jacquard n'achète jamais** : pas de panier, pas de compte, pas de paiement,
aucun formulaire. Méthode réécrite par nous à partir de ce que font les meilleurs agents d'achat (ChatGPT « shopping
research », Muse de Meta, Perplexity) : cadrer avec ce qu'on sait déjà, chercher sur deux voies en parallèle, vérifier
chaque prix dans la page du marchand, garder une courte liste, montrer en cartes, laisser l’utilisateur affiner.

## 1. Cadrer sans poser de questions (10 secondes)
- Lis ce qu'on sait déjà (profil, mémoire du projet) : son matériel actuel, son budget habituel, Montreuil 94800.
  Exemple : il a une RX 6800 XT 24 Go → une « carte graphique pas chère » n'est utile que pour un 2e PC ou un serveur ;
  dis-le en une ligne.
- Déduis budget, neuf/occasion, délai. Ce qui manque : choisis le plus raisonnable et écris-le en une ligne.
- Si la question est « quel modèle ? » plutôt que « où l'acheter ? », lis d'abord la skill `comparatif-achat`.

## 2. Deux voies en parallèle (3 à 6 recherches en tout)
**Outil de découverte web (conditionnel)** :
- **Si `chercher_web` est disponible** dans tes outils : utilise-le en priorité pour la découverte en lançant un seul
  appel groupé (`requetes: [...]`, 3 à 6 requêtes en parallèle : guide/comparateur + requêtes marchands ciblées, ex.
  `"<modèle> ldlc"`, `"<modèle> materiel.net"`, `"<modèle> topachat"`, `"<modèle> prix"`), puis ouvre les fiches
  marchands trouvées avec `lire_page`.
- **Sinon** (si `chercher_web` n'est pas disponible) : utilise `search_web` (ou la recherche web native du moteur) pour
  la découverte, en parallèle avec `lire_page` sur les pages marchandes et les flux RSS.

**Voie A, le marché (quoi et à quel prix normal)** : un comparateur ou un guide récent pour connaître les bons modèles
et le prix habituel (médiane, plus bas récent). Utile : Les Numériques (tests), GPU PRIX (cartes graphiques, médiane
3 mois), le flux Dealabs (bons plans du moment), les pages modèle d'idealo ou LeDénicheur quand la recherche web les donne.
Ces sites servent à JUGER un prix, **jamais** de lien d'achat principal.

**Voie B, les marchands et bons plans (où acheter)** : prix exacts, photo, stock, livraison. Essais réels du 07/12 depuis le NAS :

| Source | Marche ? | Comment |
|---|---|---|
| LDLC, Materiel.net | oui, recherche + fiche produit | `lire_page` sur `https://www.ldlc.com/recherche/<mots>/` ou `https://www.materiel.net/recherche/<mots>/` → `produits` (nom, prix, **lien de la fiche**, **image**), puis `lire_page` sur la fiche produit (`/fiche/…` ou `/produit/…`) si besoin de détails |
| TopAchat, Grosbill, Rue du Commerce, Alternate | oui, page produit | trouve la fiche avec `chercher_web` (si disponible, sinon `search_web` : « <modèle> topachat »), puis `lire_page` → `offre` (prix, stock, port, image) |
| Amazon | page produit (à confirmer) | `chercher_web` (si disponible, sinon `search_web`) « <modèle> amazon.fr » puis `lire_page` sur la fiche /dp/ |
| AliExpress | oui, page de recherche | `https://fr.aliexpress.com/w/wholesale-<mots>.html` ; attention aux accessoires et aux fiches trompeuses |
| Dealabs (bons plans) | **oui, flux RSS direct par `lire_page`** | appelle directement `lire_page` sur `https://www.dealabs.com/rss/hot` ou `https://www.dealabs.com/rss/groupe/<categorie>` (ex. `consoles`, `high-tech`, `informatique`, `jeux-video`) → `produits` (nom, prix, vendeur, lien, image, date, résumé). **Jamais** de commande shell (`curl`, script) ni de carte d'accord : `lire_page` lit le RSS nativement. |
| idealo, LeDénicheur, Cdiscount, Fnac, Amazon (recherche) | non (403, anti-robots) | ne pas réessayer ; passer par `chercher_web` (sinon `search_web`) pour une fiche produit, ou s'en passer |
| Google Shopping | non (refusé par le garde) | ne pas essayer |

Un refus (403, captcha, page vide) : site suivant, jamais deux fois le même.
Plus de 8 pages à lire : confie la lecture des pages à un sous-fil léger (type « extraction ») et garde la synthèse.

## 3. Vérifier chaque offre retenue (pas d'à-peu-près)
- Prix : `offre.prix` / `produits[].prix` de `lire_page` = prix EXACT, à reprendre tel quel. Sinon « prix lu dans le texte ».
  Jamais un prix d'extrait de recherche présenté comme vérifié, jamais d'« environ » inventé.
- Lien : toujours l'URL exacte de la **fiche produit** (ou du bon plan Dealabs) rendue par `lire_page`, **jamais** une
  page `/recherche/` ni un comparateur (`quechoisir.org`, `ledenicheur.fr`, `idealo.fr`, `meilleurtest.fr`, `gpuprix.com`,
  `comparateur-gamer.fr`…).
- Photo : renseigne systématiquement `image` avec `offre.image` ou `produits[].image` rendu par `lire_page`. Le serveur va
  chercher la photo et écarte les bannières et logos de site ; sans photo fiable, la carte affiche une vignette propre.
- Stock, port, vendeur (marketplace : nom du vendeur tiers), note et nombre d'avis s'ils sont dans la page.
- Même modèle chez plusieurs marchands : UNE carte, l'offre la moins chère en `lien`, les autres dans `offres`.

## 4. Juger le prix (ce qui fait la différence)
Compare au prix habituel trouvé en voie A : `verdict` « Bon prix » (au plus bas ou sous la médiane), « Prix normal »,
« Attendre » (nettement au-dessus de la médiane, ou soldes proches). Écris la référence dans `historique`
(ex. « médiane 3 mois : 511 € »). Pas de référence : pas de verdict.

## 5. Montrer : UN bloc ```produits (obligatoire dès 2 produits ou bons plans)
Quel que soit le moteur (Claude, Gemini, Codex), dès que tu présentes **2 produits ou bons plans ou plus** (y compris
une sélection Dealabs), affiche-les **obligatoirement** dans un bloc ```produits (vue Boutique automatique) — jamais en
simple liste à puces. Avant le bloc : la recommandation en 2 phrases maximum. Courte liste : 4 à 8 produits.
Champs par produit :
- `nom`, `prix` (« 389,99 € »), `prix_barre` (promo), `lien` = **fiche produit du marchand** (ou bon plan Dealabs ; jamais
  un comparateur ni une page `/recherche/` en lien principal : les comparateurs vont dans `liens`, ex.
  `{ "nom": "Historique du prix", "url": … }`, et sont rétrogradés automatiquement sinon)
- `image`, `vendeur`, `port` (« gratuit » ou « 5,90 € »), `stock`, `retrait`, `note`, `avis`
- `offres` : `[{ "vendeur", "prix", "port", "lien" }]` (autres marchands du même modèle)
- `verdict`, `historique`, `resume` (une ligne), `points` (2-3 atouts), `valeurs` (2 à 4 critères, mêmes clés partout)
- au niveau du bloc : `criteres`, `choix` (index du conseillé), `note` (« prix relevés le JJ/MM à HHhMM, livraison vers
  94800 à confirmer au panier »)
Pas de tableau ni de page HTML en plus : la vitrine a déjà le tri, les filtres, la vue tableau et le carrousel.

## 6. Affiner
L’utilisateur peut masquer une carte (« Pas intéressé ») ou demander « Plus comme ça » : repars de ses retours, garde ce qui
lui plaît, ne refais pas toute la recherche.

## 7. Vite et sobre
8 bonnes offres en 2 minutes valent mieux que 20 en 10 minutes. Un seul rendu final, pas de points d'étape répétés.
